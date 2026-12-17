// Downloads the 30 built-in levels of Gravity Defied and decodes them. The files stay out of git: GPL-2.0 upstream.
// Usage: node scripts/gravity-defied-levels.mjs [outDir=docs/ref/gravity-defied]   Writes levels.mrg and levels.json.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const COMMIT = 'ee26c95fddff87826cfba7bfcdda6bac156c8741';
const URL = `https://raw.githubusercontent.com/evgenyzinoviev/gravitydefied/${COMMIT}/assets/levels.mrg`;
const SHA256 = 'd8eb402f0bcfc4c09610104c300bd72a8c3b685d372d9328d0734807cae8e0cd';
const TIERS = ['easy', 'medium', 'pro'];

const outDir = process.argv[2] ?? 'docs/ref/gravity-defied';

const response = await fetch(URL);
if (!response.ok) throw new Error(`${URL}: HTTP ${response.status}`);
const mrg = Buffer.from(await response.arrayBuffer());
const sha = createHash('sha256').update(mrg).digest('hex');
if (sha !== SHA256) throw new Error(`levels.mrg: sha256 ${sha}, expected ${SHA256}`);

const cp1251 = new TextDecoder('windows-1251');
let at = 0;
const headers = TIERS.map(() => {
  const count = mrg.readInt32BE(at);
  at += 4;
  return Array.from({ length: count }, () => {
    const offset = mrg.readInt32BE(at);
    const end = mrg.indexOf(0, at + 4);
    const name = cp1251.decode(mrg.subarray(at + 4, end)).replaceAll('_', ' ');
    at = end + 1;
    return { offset, name };
  });
});

function level({ offset, name }) {
  let p = offset + (mrg.readInt8(offset) === 50 ? 21 : 1);
  const int32 = () => {
    p += 4;
    return mrg.readInt32BE(p - 4);
  };
  const int8 = () => mrg.readInt8(p++);
  const [startX, startY, finishX, finishY] = [int32(), int32(), int32(), int32()].map((v) => v / (1 << 13));
  const n = mrg.readInt16BE(p);
  p += 2;
  let last = [int32(), int32()];
  const points = [last];
  for (let i = 1; i < n; i++) {
    const dx = int8();
    const next = dx === -1 ? [int32(), int32()] : [last[0] + dx, last[1] + int8()];
    if (next[0] > points[points.length - 1][0]) points.push(next);
    last = next;
  }
  return { name, start: [startX, startY], finish: [finishX, finishY], points };
}

const levels = Object.fromEntries(TIERS.map((tier, i) => [tier, headers[i].map(level)]));
await mkdir(outDir, { recursive: true });
await writeFile(join(outDir, 'levels.mrg'), mrg);
const tiers = TIERS.map((t) => `  "${t}": [\n${levels[t].map((l) => `    ${JSON.stringify(l)}`).join(',\n')}\n  ]`);
await writeFile(join(outDir, 'levels.json'), `{\n${tiers.join(',\n')}\n}\n`);
process.stdout.write(`${join(outDir, 'levels.json')}: ${TIERS.map((t) => `${levels[t].length} ${t}`).join(', ')}\n`);
