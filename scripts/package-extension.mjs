// Creates a Chrome/Edge extension zip in release/ without extra dependencies.
// Uses Python's standard zipfile module, which is available on most systems.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'tracker-extension/manifest.json'), 'utf8'));
const releaseDir = path.join(root, 'release');
fs.mkdirSync(releaseDir, { recursive: true });
const output = path.join(releaseDir, `wthme-tracker-extension-${manifest.version}.zip`);
fs.rmSync(output, { force: true });

const python = process.platform === 'win32' ? 'python' : 'python3';
execFileSync(
  python,
  [
    '-c',
    'import os,sys,zipfile; src=sys.argv[1]; out=sys.argv[2]; z=zipfile.ZipFile(out,"w",zipfile.ZIP_DEFLATED); [z.write(os.path.join(dp,f), os.path.relpath(os.path.join(dp,f), src)) for dp,_,files in os.walk(src) for f in files]; z.close()',
    path.join(root, 'tracker-extension'),
    output,
  ],
  { stdio: 'inherit' },
);
console.log(`Extension package written: ${output}`);
