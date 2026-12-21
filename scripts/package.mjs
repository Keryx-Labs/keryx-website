import { relative, join, sep } from 'node:path';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { zipSync, unzipSync } from 'fflate';
import assert from 'node:assert/strict';

const files = {};
for (const entry of readdirSync('dist', { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const file = relative('dist', join(entry.parentPath, entry.name)).split(sep).join('/');
  files[file] = readFileSync('dist/' + file);
}
const archive = zipSync(files, { level: 6, mtime: new Date(2026, 0, 1) });
const unpacked = unzipSync(archive);
for (const path of [
  'index.html',
  '.htaccess',
  'assets/optics.js',
  'assets/three-LICENSE.txt',
  'compare/index.html',
]) {
  assert.ok(unpacked[path]?.length, 'Missing ' + path);
}
for (const [file, bytes] of Object.entries(files)) assert.ok(bytes.equals(unpacked[file]), file);
mkdirSync('artifacts', { recursive: true });
writeFileSync('artifacts/Keryx-V6-Hostinger.zip', archive);
console.log('Verified ' + Object.keys(files).length + ' files in artifacts/Keryx-V6-Hostinger.zip');
