// Headless check of the render-02 acceptance: the bike and the rider at rest,
// with lean forward, with lean back and in the air. The rider pose follows the lean axis.
// Usage: node scripts/bike-check.mjs OUTDIR

import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const out = process.argv[2] ?? '/tmp/bike-check';
mkdirSync(out, { recursive: true });

const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });

const errors = [];
const failed = [];
let page;

function check(name, ok, detail = '') {
  if (!ok) failed.push(name);
  console.log(`${ok ? 'pass' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
}

async function freshPage() {
  if (page) await page.close();
  page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await page.waitForFunction(() => window.__ride !== undefined, null, { timeout: 10000 });
}

const ride = () => page.evaluate(() => ({ ...window.__ride }));

try {
  // 1. At rest: the bike and the rider, the pose neutral.
  await freshPage();
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${out}/01-rest.png` });
  let r = await ride();
  check('rest: rider neutral', Math.abs(r.riderPose) < 0.05, `pose ${r.riderPose}`);

  // 2. Lean forward, the nose down: the rider moves forward.
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/02-lean-forward.png` });
  r = await ride();
  check('lean forward: rider forward', r.riderPose > 0.7, `pose ${r.riderPose}`);
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(800);

  // 3. Lean back, the nose up: the rider moves back.
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/03-lean-back.png` });
  r = await ride();
  check('lean back: rider back', r.riderPose < -0.7, `pose ${r.riderPose}`);
  await page.keyboard.up('ArrowLeft');
  await page.waitForTimeout(800);

  // 4. In the air: the bike and the rider over the first feature.
  await page.keyboard.down('ArrowUp');
  let streak = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < 45000) {
    streak = (await page.evaluate(() => window.__ride.airborne)) ? streak + 1 : 0;
    if (streak >= 3) break;
    await page.waitForTimeout(8);
  }
  await page.screenshot({ path: `${out}/04-air.png` });
  await page.keyboard.up('ArrowUp');
  check('air: bike in the air', streak >= 3, `after ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  check('no page error', errors.length === 0, errors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  await server.close();
}
for (const error of errors) console.error(`page error: ${error}`);
for (const name of failed) console.error(`failed: ${name}`);
console.log(`screenshots in ${out}`);
process.exit(failed.length ? 1 : 0);
