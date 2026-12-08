import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { zipSync, unzipSync } from 'fflate';
import { checkRelease, projectRoot } from './check-release.mjs';

const { report, files, names } = checkRelease();
// ZIP stores local wall-clock fields, so use the same local fields in every timezone.
const entries = Object.fromEntries(files.map((file, index) => [names[index], [new Uint8Array(fs.readFileSync(file)), { mtime: new Date(2020, 0, 1, 0, 0, 0) }]]));
const zip = zipSync(entries, { level: 9 });
const decoded = unzipSync(zip);
if (Object.keys(decoded).sort().join('\n') !== [...names].sort().join('\n') || !decoded['manifest.json']) throw new Error('ZIP contents do not match the validated extension');
for (let i = 0; i < files.length; i++) if (!Buffer.from(decoded[names[i]]).equals(fs.readFileSync(files[i]))) throw new Error(`ZIP round-trip mismatch: ${names[i]}`);
const output = path.join(projectRoot, 'release');
fs.mkdirSync(output, { recursive: true });
const filename = `goooslate-${report.version}.zip`;
fs.writeFileSync(path.join(output, filename), zip);
const digest = createHash('sha256').update(zip).digest('hex');
fs.writeFileSync(path.join(output, `${filename}.sha256`), `${digest}  ${filename}\n`);
fs.writeFileSync(path.join(output, `goooslate-${report.version}-checks.json`), `${JSON.stringify({ ...report, zipBytes: zip.length, sha256: digest }, null, 2)}\n`);
console.log(`[package] release/${filename} (${zip.length} bytes)\n[sha256] ${digest}`);
