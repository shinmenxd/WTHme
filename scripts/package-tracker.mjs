// Creates a Windows PC tracker zip in release/ without local config or queues.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const releaseDir = path.join(root, 'release');
fs.mkdirSync(releaseDir, { recursive: true });
const output = path.join(releaseDir, `wthme-pc-tracker-${pkg.version}.zip`);
fs.rmSync(output, { force: true });

const python = process.platform === 'win32' ? 'python' : 'python3';
execFileSync(
  python,
  [
    '-c',
    [
      'import os,sys,zipfile',
      'src=sys.argv[1]; out=sys.argv[2]',
      'skip={"config.json","queue.json","pause.flag","exclude.txt","start-tracker.log"}',
      'z=zipfile.ZipFile(out,"w",zipfile.ZIP_DEFLATED)',
      'for dp,_,files in os.walk(src):',
      '    for f in files:',
      '        if f in skip: continue',
      '        full=os.path.join(dp,f)',
      '        z.write(full, os.path.join("pc-tracker", os.path.relpath(full, src)))',
      'z.close()',
    ].join('\n'),
    path.join(root, 'pc-tracker'),
    output,
  ],
  { stdio: 'inherit' },
);
console.log(`PC tracker package written: ${output}`);
