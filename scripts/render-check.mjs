// Headless check of the render-01 acceptance: the scenes, the crash restart, no page error.
// Usage: node scripts/render-check.mjs OUTDIR
// Starts the Vite dev server, drives the page in Chromium, saves the scene PNGs to OUTDIR.

import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const out = process.argv[2] ?? '/tmp/render-check';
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
  // 1. At rest: the scene, the start flag, the display.
  await freshPage();
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${out}/01-rest.png` });
  let r = await ride();
  check('rest: distance 0', r.distance === 0, `distance ${r.distance}`);
  check('rest: best 0', r.best === 0, `best ${r.best}`);
  check('rest: no message', r.message === '', r.message);
  check('rest: no crash', r.crash === null, String(r.crash));

  // 2. On gas: the bike moves, the distance grows.
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(3000);
  await page.keyboard.up('ArrowUp');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/02-gas.png` });
  r = await ride();
  check('gas: distance grew', r.distance > 0, `distance ${r.distance}`);

  // 3. In the air: the bike leaves the line over the first feature.
  await freshPage();
  await page.keyboard.down('ArrowUp');
  let streak = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < 45000) {
    streak = (await page.evaluate(() => window.__ride.airborne)) ? streak + 1 : 0;
    if (streak >= 3) break;
    await page.waitForTimeout(8);
  }
  await page.screenshot({ path: `${out}/03-air.png` });
  await page.keyboard.up('ArrowUp');
  check('air: bike in the air', streak >= 3, `after ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  // 4. Crash: the message, then the restart with the best distance kept.
  await freshPage();
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(4000);
  await page.keyboard.up('ArrowUp');
  await page.waitForTimeout(300);
  const bestBefore = (await ride()).best;
  check('crash: best built up', bestBefore > 0, `best ${bestBefore}`);
  await page.evaluate(() => window.__ride.forceCrash());
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/04-crashed.png` });
  r = await ride();
  check('crashed: message Crashed', r.message === 'Crashed', r.message);
  check('crashed: crash head', r.crash === 'head', String(r.crash));
  await page.waitForFunction(() => window.__ride.message === '' && window.__ride.crash === null, null, {
    timeout: 4000,
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/05-restart.png` });
  r = await ride();
  check('restart: ride reset', r.distance === 0, `distance ${r.distance}`);
  check('restart: best kept', r.best >= bestBefore, `best ${r.best}, was ${bestBefore}`);

  // 5. R starts a new ride at each moment, with the best kept.
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(2500);
  await page.keyboard.up('ArrowUp');
  const bestBeforeR = (await ride()).best;
  await page.keyboard.press('KeyR');
  await page.waitForTimeout(300);
  r = await ride();
  check('R: ride reset', r.distance === 0, `distance ${r.distance}`);
  check('R: best kept', r.best >= bestBeforeR, `best ${r.best}, was ${bestBeforeR}`);

  // 6. Page hidden stops the loop. Page shown starts it with an empty accumulator.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(200);
  await page.keyboard.down('ArrowUp');
  const d1 = (await ride()).distance;
  await page.waitForTimeout(1000);
  const d2 = (await ride()).distance;
  check('pause: loop stops while hidden', d2 === d1, `distance ${d1} to ${d2}`);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(600);
  const d3 = (await ride()).distance;
  check('pause: loop resumes when shown', d3 > d2, `distance ${d2} to ${d3}`);
  await page.keyboard.up('ArrowUp');

  check('no page error', errors.length === 0, errors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  await server.close();
}
for (const error of errors) console.error(`page error: ${error}`);
for (const name of failed) console.error(`failed: ${name}`);
console.log(`screenshots in ${out}`);
process.exit(failed.length ? 1 : 0);
