// Render acceptance in the browser: gas and lean back held, burst shots of the airborne phase,
// then the Crashed message, then the new ride with the best distance kept. Page errors fail the run.
// Air windows and the crash deadline come from a headless probe of the same timeline.
// The crash poll can miss on a key alignment that never crashes; the physics is chaotic.
// Usage: node scripts/render-check.mjs
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { KEY_STEP, probe } from './air-probe.ts';

const { airWindows, crashStep } = probe();
if (crashStep < 0) process.stderr.write('the probe finds no crash in the hold\n');
console.log(`probe: air windows ${airWindows.join(', ')}, crash step ${crashStep}`);

const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
const errors = [];
let shown = false;
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await page.waitForTimeout(300);
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowLeft');
  const start = Date.now();
  const at = async (ms, name) => {
    const wait = ms - (Date.now() - start);
    if (wait > 0) await page.waitForTimeout(wait);
    await page.screenshot({ path: `/tmp/${name}.png` });
    console.log(`${name} at ${((Date.now() - start) / 1000).toFixed(1)}s`);
  };
  // Airborne bursts at the probe windows of the seed 4 medium track.
  let n = 0;
  for (const step of airWindows) {
    await at(((step - KEY_STEP) / 120) * 1000, `air-${String.fromCharCode(97 + n)}`);
    n += 1;
  }
  // Poll the message band for the Crashed text.
  const darkOf = () =>
    page.evaluate(() => {
      const canvas = document.querySelector('#game');
      if (!canvas) return -1;
      const ctx = canvas.getContext('2d');
      const x0 = Math.round(canvas.width / 2 - 120);
      const y0 = Math.round(canvas.height / 5 - 20);
      const data = ctx.getImageData(x0, y0, 240, 40).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        const max = Math.max(data[i], data[i + 1], data[i + 2]);
        const min = Math.min(data[i], data[i + 1], data[i + 2]);
        // The message is black; the dark green band line reads (0, 99, 0) and must not count.
        if (max < 100 && max - min < 40) count++;
      }
      return count;
    });
  // The poll runs past the crash step of the probe, with a margin for the restart.
  const deadline = start + ((crashStep + 1200) / 120) * 1000;
  while (Date.now() < deadline && !shown) {
    await page.waitForTimeout(150);
    if ((await darkOf()) > 30) shown = true;
  }
  if (shown) {
    console.log(`crash-msg shown at ${((Date.now() - start) / 1000).toFixed(1)}s`);
    await page.screenshot({ path: '/tmp/crash-msg.png' });
    // The physics runs on one second after the crash, then the new ride starts.
    await page.waitForTimeout(1600);
    await page.screenshot({ path: '/tmp/restart-a.png' });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: '/tmp/restart-b.png' });
  } else {
    console.log('no crash message within the hold');
  }
  await page.keyboard.up('ArrowUp');
  await page.keyboard.up('ArrowLeft');
} finally {
  await browser.close();
  await server.close();
}
for (const error of errors) process.stderr.write(`page error: ${error}\n`);
process.exit(shown && errors.length === 0 ? 0 : 1);
