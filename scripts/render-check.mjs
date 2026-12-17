// Browser acceptance checks for render-01. Run: node scripts/render-check.mjs
// The script drives the page with the ride keys, reads canvas pixels and saves
// the shots. Air comes from polling the gap between the wheels and the track
// line, so the shot lands on a real hop at any speed.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const OUT_DIR = join(tmpdir(), 'gravity-render-check');

// Pixel helpers live in the page: they read the canvas only.
const PIXEL_HELPERS = () => {
  const canvasOf = () => document.querySelector('#game');
  const dataOf = () => {
    const c = canvasOf();
    return { img: c.getContext('2d').getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
  };
  window.__stats = () => {
    const { img, w, h } = dataOf();
    const msgY0 = Math.floor(h * 0.13);
    const msgY1 = Math.floor(h * 0.27);
    let dark = 0;
    let green = 0;
    let white = 0;
    let msgDark = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const r = img[i];
        const g = img[i + 1];
        const b = img[i + 2];
        if (r < 80 && g < 80 && b < 80) dark++;
        if (g > 100 && r < 100 && b < 100) green++;
        if (r > 240 && g > 240 && b > 240) white++;
        if (y >= msgY0 && y < msgY1 && r < 80 && g < 80 && b < 80) msgDark++;
      }
    }
    return { dark, green, white, msgDark };
  };
  // Gap in pixels between the lowest bike pixel and the track line, in the
  // band around the bike. At rest the wheels touch the line, so the gap is
  // near zero; over a hop the gap grows.
  window.__wheelGap = () => {
    const { img, w, h } = dataOf();
    const x0 = Math.floor(w * 0.3);
    const x1 = Math.floor(w * 0.7);
    const y0 = Math.floor(h * 0.25);
    const y1 = Math.floor(h * 0.85);
    let blackY = -1;
    let greenY = -1;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * w + x) * 4;
        const r = img[i];
        const g = img[i + 1];
        const b = img[i + 2];
        if (r < 80 && g < 80 && b < 80) {
          if (y > blackY) blackY = y;
        } else if (g > 100 && r < 100 && b < 100) {
          if (y > greenY) greenY = y;
        }
      }
    }
    if (blackY < 0 || greenY < 0) return -1;
    return greenY - blackY;
  };
  window.__grab = () => {
    const { img } = dataOf();
    window.__prev = img;
  };
  // Counted pixels that changed between the grab and now, in a height band.
  window.__diff = (y0f, y1f) => {
    const { img, w, h } = dataOf();
    const prev = window.__prev;
    if (!prev) return -1;
    const y0 = Math.floor(h * y0f);
    const y1 = Math.floor(h * y1f);
    let n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (
          Math.abs(img[i] - prev[i]) > 40 ||
          Math.abs(img[i + 1] - prev[i + 1]) > 40 ||
          Math.abs(img[i + 2] - prev[i + 2]) > 40
        ) {
          n++;
        }
      }
    }
    return n;
  };
};

// --- Run ---

mkdirSync(OUT_DIR, { recursive: true });
const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await page.evaluate(PIXEL_HELPERS);
  const shot = (name) => page.screenshot({ path: join(OUT_DIR, name) });
  const wait = (ms) => page.waitForTimeout(ms);
  const stats = () => page.evaluate(() => window.__stats());
  const gap = () => page.evaluate(() => window.__wheelGap());
  const diff = (y0f, y1f) => page.evaluate(([a, b]) => window.__diff(a, b), [y0f, y1f]);

  // At rest: the scene draws with bike, terrain, flag and display.
  await wait(1200);
  const rest = await stats();
  assert.ok(rest.dark > 50, `the rest scene has no dark pixels: ${JSON.stringify(rest)}`);
  assert.ok(rest.green > 300, `the rest scene has no terrain: ${JSON.stringify(rest)}`);
  assert.ok(rest.white > 200000, `the rest scene is not on white: ${JSON.stringify(rest)}`);
  assert.ok(rest.msgDark < 5, `a message shows at rest: ${JSON.stringify(rest)}`);
  const restGap = await gap();
  assert.ok(restGap >= 0 && restGap <= 6, `the wheels do not touch the line at rest: ${restGap}`);
  await page.evaluate(() => window.__grab());
  await shot('rest.png');

  // On gas: the bike leaves the start and the scene moves.
  await page.keyboard.down('ArrowUp');
  await wait(1000);
  await shot('gas.png');
  const gasScene = await diff(0.3, 1.0);
  assert.ok(gasScene > 3000, `the gas scene did not move: ${gasScene} pixels`);

  // In the air: poll the wheel gap until a hop lifts the wheels clear.
  let airGap = -1;
  for (let i = 0; i < 900; i++) {
    await wait(50);
    airGap = await gap();
    if (airGap >= 8) break;
  }
  assert.ok(airGap >= 8, `the ride never left the ground, gap ${airGap}`);
  await shot('air.png');

  // Crash: gas with lean back flips the bike into a head crash.
  await page.keyboard.down('ArrowLeft');
  let crashed = false;
  let msg = null;
  for (let i = 0; i < 100; i++) {
    await wait(150);
    msg = await stats();
    if (msg.msgDark > 30) {
      crashed = true;
      break;
    }
  }
  assert.ok(crashed, `the crash never showed a message: ${JSON.stringify(msg)}`);
  await shot('crash.png');

  // Restart: a new ride on the same track, the best distance kept.
  await wait(700);
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.up('ArrowUp');
  await wait(1500);
  const restart = await stats();
  assert.ok(restart.msgDark < 5, `the message persists into the new ride: ${JSON.stringify(restart)}`);
  const restartScene = await diff(0.3, 1.0);
  assert.ok(restartScene < 3000, `the new ride is not the start scene: ${restartScene} pixels`);
  const restartHud = await diff(0.0, 0.1);
  assert.ok(restartHud > 10, `the best distance did not change: ${restartHud} pixels`);
  await page.evaluate(() => window.__grab());
  await shot('restart.png');

  // R starts a new ride at each moment.
  await page.keyboard.press('r');
  await wait(1500);
  const rScene = await diff(0.3, 1.0);
  assert.ok(rScene < 4000, `R did not return the ride to the start: ${rScene} pixels`);
  await shot('restart-r.png');

  assert.deepEqual(errors, [], 'the page logged errors');
  console.log('render-01 checks passed');
  console.log(`air gap ${airGap} px; shots in ${OUT_DIR}`);
} finally {
  await browser.close();
  await server.close();
}
