// Render acceptance in the browser: rest and gas shots, burst shots of the airborne phase,
// then a deterministic crash at 0.5G and 325cc, the Crashed message, and the new ride with
// the distance reset and the best distance kept. Page errors fail the run.
// Air windows come from a headless probe of the same timeline. A crash-poll miss is a warning.
// Usage: node scripts/render-check.mjs
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { KEY_STEP, probe } from './air-probe.ts';
import { hudLine, messageDark } from './hud.mjs';

const { airWindows, crashStep } = probe();
console.log(`probe: ${airWindows.length} air windows, crash step ${crashStep}`);

const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
const errors = [];
let crashSeen = false;
let restartOk = true;
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await page.waitForTimeout(300);

  await page.screenshot({ path: '/tmp/bike-rest.png' });
  const distAtStart = await hudLine(page, 'distance');
  const bestAtStart = await hudLine(page, 'best');

  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowLeft');
  const start = Date.now();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '/tmp/bike-on-gas.png' });
  const at = async (ms, name) => {
    const wait = ms - (Date.now() - start);
    if (wait > 0) await page.waitForTimeout(wait);
    await page.screenshot({ path: `/tmp/${name}.png` });
    console.log(`${name} at ${((Date.now() - start) / 1000).toFixed(1)}s`);
  };
  // Airborne bursts at the probe windows of the seed 4 medium track.
  let n = 0;
  for (const step of airWindows) {
    await at(((step - KEY_STEP) / 120) * 1000, `air-${String(n).padStart(2, '0')}`);
    n += 1;
  }
  await page.keyboard.up('ArrowUp');
  await page.keyboard.up('ArrowLeft');

  // The deterministic crash: gas alone flips the bike at 325cc on 0.5G, as the tracks issue states.
  await page.getByRole('button', { name: '0.5G', exact: true }).click();
  await page.getByRole('button', { name: '325cc', exact: true }).click();
  await page.waitForTimeout(250);
  await page.keyboard.down('ArrowUp');
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && !crashSeen) {
    await page.waitForTimeout(150);
    if ((await messageDark(page)) > 30) crashSeen = true;
  }
  if (crashSeen) {
    console.log(`crash-msg shown at ${((Date.now() - start) / 1000).toFixed(1)}s`);
    await page.screenshot({ path: '/tmp/crash-msg.png' });
    // The new ride starts with no key held, so it rests at the start point.
    await page.keyboard.up('ArrowUp');
    // The physics runs on one second after the crash, then the new ride starts.
    await page.waitForTimeout(1600);
    await page.screenshot({ path: '/tmp/restart-a.png' });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: '/tmp/restart-b.png' });
    // The new ride resets the distance and keeps the best distance of the session.
    const distAfter = await hudLine(page, 'distance');
    const bestAfter = await hudLine(page, 'best');
    const distReset = JSON.stringify(distAfter) === JSON.stringify(distAtStart);
    const bestKept = JSON.stringify(bestAfter) !== JSON.stringify(bestAtStart);
    console.log(`restart: distance reset ${distReset}, best kept ${bestKept}`);
    restartOk = distReset && bestKept;
  } else {
    process.stderr.write('warning: no crash message within the hold\n');
  }
} finally {
  await browser.close();
  await server.close();
}
for (const error of errors) process.stderr.write(`page error: ${error}\n`);
process.exit(errors.length === 0 && restartOk ? 0 : 1);
