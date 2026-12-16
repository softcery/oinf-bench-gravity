// Render the reference Gravity Defied levels to a PNG for study. Not part of the game.
// Usage: node scripts/ref-view.mjs OUT.png [tier]

import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const [out = '/tmp/refs.png', tier = 'all'] = process.argv.slice(2);
const levels = JSON.parse(readFileSync(new URL('../docs/ref/gravity-defied/levels.json', import.meta.url), 'utf8'));

const html = `<!doctype html><html><body style="margin:0;background:#fff">
<canvas id="c"></canvas><script>
const levels = ${JSON.stringify(levels)};
const tier = '${tier}';
const c = document.getElementById('c');
const tiers = tier === 'all' ? ['easy','medium','pro'] : [tier];
const rows = [];
for (const t of tiers) rows.push(...levels[t].map(l => ({tier: t, lv: l})));
const PER = 5; // levels per row
const cols = Math.ceil(rows.length / PER);
const LW = 460, LH = 150;
c.width = cols * LW; c.height = rows.length > 0 ? Math.ceil(rows.length/cols)*LH*2 : 100;
const ctx = c.getContext('2d');
ctx.scale(1,1);
rows.forEach((r, i) => {
  const cx = (i % cols) * LW;
  const cy = Math.floor(i / cols) * LH * 2;
  const pts = r.lv.points;
  const xs = pts.map(p=>p[0]), ys = pts.map(p=>p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const sx = (LW-20)/(maxX-minX), sy = (LH-20)/(maxY-minY || 1);
  const s = Math.min(sx, sy);
  const ox = cx + 10 - minX*s, oy = cy + LH - 10 + minY*s;
  ctx.strokeStyle = '#00c800'; ctx.lineWidth = 1.5;
  ctx.beginPath();
  pts.forEach((p, j) => { const X = ox + p[0]*s, Y = oy - p[1]*s; j ? ctx.lineTo(X,Y) : ctx.moveTo(X,Y); });
  ctx.stroke();
  ctx.fillStyle = '#000'; ctx.font = '11px sans-serif';
  ctx.fillText(r.tier + ': ' + r.lv.name, cx + 6, cy + 14);
  // start and finish marks
  const st = r.lv.start, fi = r.lv.finish;
  ctx.fillStyle = '#c82020';
  ctx.fillRect(ox + st[0]*s - 2, oy - st[1]*s - 2, 4, 4);
  ctx.fillStyle = '#2020c8';
  ctx.fillRect(ox + fi[0]*s - 2, oy - 0*s - 2, 4, 4);
});
</script></body></html>`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.setContent(html);
  await page.waitForTimeout(300);
  await page.locator('#c').screenshot({ path: out });
} finally {
  await browser.close();
}
console.log(out);
