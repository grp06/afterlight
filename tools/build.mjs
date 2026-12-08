import { build } from 'esbuild';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function bundle() {
  const read = (path) => readFile(path, 'utf8');
  const [app, css, source, song, font, notices] = await Promise.all([
    build({
      entryPoints: ['src/main.js'],
      write: false,
      bundle: true,
      format: 'iife',
      target: 'es2022',
      minify: true,
      loader: { '.wgsl': 'text' },
      legalComments: 'inline',
    }),
    read('style.css'),
    read('index.html'),
    readFile('public/audio/perihelion.mp3'),
    readFile('fuentes/GeistMono.ttf'),
    Promise.all(['LICENSE', 'THIRD-PARTY-NOTICES.md', 'fuentes/OFL.txt', 'src/fluid/LICENSE'].map(read)),
  ]);
  const page = source
    .replace('/*STYLE*/', () => css.replace('@FONT@', font.toString('base64')))
    .replace('/*SONG*/', () => song.toString('base64'))
    .replace('/*BUNDLE*/', () => app.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'))
    .replace('<!--LICENSES-->', () => '<!--\n' + notices.join('\n').replaceAll('--', '- -') + '\n-->');
  await mkdir('dist', { recursive: true });
  const temp = 'dist/.build-' + process.pid;
  await writeFile(temp, page);
  await rename(temp, 'dist/index.html');
  console.log('Afterlight | ' + Math.round(page.length / 1024) + ' KiB, standalone');
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await bundle();
