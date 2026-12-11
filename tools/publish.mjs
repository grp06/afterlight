import { randomBytes, pbkdf2Sync, createCipheriv } from 'node:crypto';
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { bundle } from './build.mjs';

const password = process.env.AFTERLIGHT_PASSWORD;
if (!password) throw Error('Set AFTERLIGHT_PASSWORD before deploying.');
await bundle();
const salt = randomBytes(16),
  iv = randomBytes(12);
const key = pbkdf2Sync(password, salt, 600000, 32, 'sha256');
const cipher = createCipheriv('aes-256-gcm', key, iv);
const bytes = cipher.update(await readFile('dist/index.html'));
const payload = Buffer.concat([salt, iv, bytes, cipher.final(), cipher.getAuthTag()]);
await mkdir('protected', { recursive: true });
await copyFile('tools/cover.jpg', 'protected/cover.jpg');
await copyFile('tools/entry.html', 'protected/index.html');
await writeFile('protected/flight.bin', payload);
