// Render-02 acceptance in the browser: rest, lean forward, lean back and air shots,
// plus a pixel check that the rider moves forward with lean forward and back with lean back.
// The blue suit is the only blue on the page, so its pixel centroid states the rider place.
// Air shots land on windows a headless physics probe finds with the same seed and controls.
// Usage: node scripts/bike-check.mjs
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { KEY_STEP, probe } from './air-probe.ts';

const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
const errors = [];
let pass = true;
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await page.waitForTimeout(300);
  const blue = () =>
    page.evaluate(() => {
      const canvas = document.querySelector('#game');
      if (!canvas) return { count: 0, x: 0 };
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        if (b > 120 && b - r > 60 && b - g > 40) {
          count += 1;
          sum += (i / 4) % canvas.width;
        }
      }
      return { count, x: count ? sum / count : 0 };
    });
  const shot = (name) => page.screenshot({ path: `/tmp/${name}.png` });
  await page.waitForTimeout(2200);
  await shot('bike-rest');
  const rest = await blue();
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(2000);
  await shot('bike-lean-forward');
  const forward = await blue();
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(1500);
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(2000);
  await shot('bike-lean-back');
  const back = await blue();
  await page.keyboard.up('ArrowLeft');
  // Air phase: a new ride on the same track, gas and lean back held, shots at the probe windows.
  // 20000 steps hold three air windows at this seed and skip the long crash walk.
  const windows = probe(20000).airWindows;
  if (windows.length < 2) {
    console.log('no air windows found by the probe');
    pass = false;
  }
  console.log(`air windows at steps ${windows.join(', ')}`);
  await page.keyboard.press('KeyR');
  await page.waitForTimeout(300);
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowLeft');
  const start = Date.now();
  const at = async (ms, name) => {
    const wait = ms - (Date.now() - start);
    if (wait > 0) await page.waitForTimeout(wait);
    await shot(name);
    const seen = await blue();
    console.log(`${name}: blue ${seen.count} at x ${seen.x.toFixed(1)}`);
    if (seen.count < 20) pass = false;
  };
  let n = 0;
  for (const step of windows) {
    await at(((step - KEY_STEP) / 120) * 1000, `bike-air-${String(n).padStart(2, '0')}`);
    n += 1;
  }
  await page.keyboard.up('ArrowUp');
  await page.keyboard.up('ArrowLeft');
  console.log(`rest blue ${rest.count} at x ${rest.x.toFixed(1)}`);
  console.log(`forward blue ${forward.count} at x ${forward.x.toFixed(1)}`);
  console.log(`back blue ${back.count} at x ${back.x.toFixed(1)}`);
  if (rest.count < 20 || forward.count < 20 || back.count < 20) pass = false;
  // The rider moves forward with lean forward and back with lean back.
  if (!(forward.x > back.x + 6)) pass = false;
} finally {
  await browser.close();
  await server.close();
}
for (const error of errors) process.stderr.write(`page error: ${error}\n`);
console.log(pass && errors.length === 0 ? 'bike-check pass' : 'bike-check fail');
process.exit(pass && errors.length === 0 ? 0 : 1);
