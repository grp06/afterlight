import { scoreKey } from './score-key.mjs';
import { build } from 'esbuild';
import { copyFile, readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function bundle(web = false) {
  const out = web ? 'web' : 'dist';
  await mkdir(out, { recursive: true });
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
    Promise.all(
      ['LICENSE', 'THIRD-PARTY-NOTICES.md', 'fuentes/OFL.txt', 'src/fluid/LICENSE'].map(read),
    ),
  ]);
  let template = source;
  if (web) {
    await copyFile('public/afterlight-flight.jpg', out + '/afterlight-flight.jpg');
    const id = await scoreKey();
    const mp3 = 'perihelion-' + id + '.mp3';
    await writeFile(out + '/' + mp3, song);
    const score = await readFile('public/audio/' + id + '.score').catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (score) await writeFile(out + '/' + id + '.score', score);
    else console.warn('Score is stale. Using live analysis. Run npm run score to regenerate.');
    template = template.replace(
      'id="song"',
      'id="song" data-audio="/' + mp3 + '"' + (score ? ' data-score="/' + id + '.score"' : ''),
    );
  }
  const page = template
    .replace('/*STYLE*/', () => css.replace('@FONT@', font.toString('base64')))
    .replace('/*SONG*/', () => (web ? '' : song.toString('base64')))
    .replace('/*BUNDLE*/', () => app.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'))
    .replace(
      '<!--LICENSES-->',
      () => '<!--\n' + notices.join('\n').replaceAll('--', '- -') + '\n-->',
    );

  const temp = out + '/.build-' + process.pid;
  await writeFile(temp, page);
  await rename(temp, out + '/index.html');
  console.log('Afterlight | ' + Math.round(page.length / 1024) + ' KiB, ' + out);
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await bundle(process.argv.includes('--web'));
