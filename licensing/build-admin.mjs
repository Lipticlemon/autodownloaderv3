import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const workerPath = path.join(here, 'worker.mjs');
const worker = await readFile(workerPath, 'utf8');
const marker = 'const ADMIN_HTML=';
const index = worker.indexOf(marker);
if (index < 0) throw new Error('Admin source marker is missing.');
const names = [['ADMIN_HTML', 'admin.html'], ['ADMIN_CSS', 'admin.css'], ['ADMIN_JS', 'admin.js']];
const definitions = [];
for (const [name, file] of names) {
  const content = await readFile(path.join(here, 'ui-src', file), 'utf8');
  definitions.push('const ' + name + '=' + JSON.stringify(content) + ';');
}
await writeFile(workerPath, worker.slice(0, index) + definitions.join('\n') + '\n', 'utf8');
console.log('Admin assets embedded in worker.mjs.');
