import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// Invalidate the score if either the reference recording or its analyzer changes.
export async function scoreKey() {
  const hash = createHash('sha256');
  for (const name of [
    'public/audio/perihelion.mp3',
    'src/audio/file.js',
    'src/audio/analyzer.js',
    'src/conductor.js',
    'src/genome.js',
  ])
    hash.update(await readFile(name));
  return hash.digest('hex').slice(0, 16);
}
