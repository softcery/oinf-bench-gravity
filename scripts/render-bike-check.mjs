// Browser acceptance checks for render-02. Run: node scripts/render-bike-check.mjs
// The script drives the ride keys and reads canvas pixels: the bike art and
// the shadow show at rest, the rider shifts with the lean axis, and the rider
// still draws in the air. Shots land in a temp folder.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const OUT_DIR = join(tmpdir(), 'gravity-render-bike-check');

// Pixel helpers live in the page: they read the canvas only.
const PIXEL_HELPERS = () => {
  const canvasOf = () => document.querySelector('#game');
  const dataOf = () => {
    const c = canvasOf();
    return { img: c.getContext('2d').getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
  };
  // Color counts and blue-suit centroid x inside the bike band.
  window.__art = () => {
    const { img, w, h } = dataOf();
    const x0 = Math.floor(w * 0.25);
    const x1 = Math.floor(w * 0.75);
    const y0 = Math.floor(h * 0.2);
    const y1 = Math.floor(h * 0.9);
    let red = 0;
    let blue = 0;
    let yellow = 0;
    let dark = 0;
    let blueX = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * w + x) * 4;
        const r = img[i];
        const g = img[i + 1];
        const b = img[i + 2];
        if (r > 160 && g < 70 && b < 70) red++;
        if (b > 150 && r < 90 && g < 130) {
          blue++;
          blueX += x;
        }
        if (r > 200 && g > 150 && b < 90) yellow++;
        if (r < 80 && g < 80 && b < 80) dark++;
      }
    }
    return { red, blue, yellow, dark, blueCx: blue > 0 ? blueX / blue : -1 };
  };
  // Grey shadow pixels above the lowest green pixel in the bike band.
  window.__shadow = () => {
    const { img, w, h } = dataOf();
    const x0 = Math.floor(w * 0.3);
    const x1 = Math.floor(w * 0.7);
    const y0 = Math.floor(h * 0.25);
    const y1 = Math.floor(h * 0.85);
    let greenMaxY = -1;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * w + x) * 4;
        const r = img[i];
        const g = img[i + 1];
        const b = img[i + 2];
        if (g > 100 && r < 100 && b < 100 && y > greenMaxY) greenMaxY = y;
      }
    }
    if (greenMaxY < 0) return -1;
    let grey = 0;
    for (let y = greenMaxY - 4; y <= greenMaxY - 1 && y >= 0; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * w + x) * 4;
        const r = img[i];
        const g = img[i + 1];
        const b = img[i + 2];
        if (r > 140 && r < 210 && Math.abs(r - g) < 8 && Math.abs(g - b) < 8) grey++;
      }
    }
    return grey;
  };
  // Gap in pixels between the lowest bike pixel and the track line.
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
  const art = () => page.evaluate(() => window.__art());
  const gap = () => page.evaluate(() => window.__wheelGap());

  // At rest: red tank, dark frame lines, blue suit and yellow helmet show.
  await wait(1200);
  const rest = await art();
  assert.ok(rest.red > 15, `no red tank at rest: ${JSON.stringify(rest)}`);
  assert.ok(rest.blue > 15, `no blue rider at rest: ${JSON.stringify(rest)}`);
  assert.ok(rest.yellow > 4, `no yellow helmet at rest: ${JSON.stringify(rest)}`);
  assert.ok(rest.dark > 50, `no dark frame lines at rest: ${JSON.stringify(rest)}`);
  const restGap = await gap();
  assert.ok(restGap >= 0 && restGap <= 6, `the wheels do not touch the line at rest: ${restGap}`);
  // The shadow is dark while the wheels touch the ground.
  const shadow = await page.evaluate(() => window.__shadow());
  assert.ok(shadow > 30, `the shadow is not dark at rest: ${shadow}`);
  await shot('rest.png');
  const c0 = rest.blueCx;

  // Lean forward: the rider body shifts forward.
  await page.keyboard.down('ArrowRight');
  await wait(800);
  const forward = await art();
  assert.ok(forward.blueCx > c0 + 3, `the rider did not move forward: ${c0} -> ${forward.blueCx}`);
  await shot('lean-forward.png');

  // Lean back: the rider body shifts back. The hold stays short and the ride
  // restarts after it, so the wheelie slide cannot take the bike off the
  // left track end.
  await page.keyboard.up('ArrowRight');
  await wait(1300);
  await page.keyboard.down('ArrowLeft');
  await wait(450);
  const back = await art();
  assert.ok(back.blueCx < c0 - 3, `the rider did not move back: ${c0} -> ${back.blueCx}`);
  await shot('lean-back.png');

  // In the air: a new ride, then gas lifts the wheels and the rider draws.
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.press('r');
  await wait(1200);
  await page.keyboard.down('ArrowUp');
  let airGap = -1;
  for (let i = 0; i < 900; i++) {
    await wait(50);
    airGap = await gap();
    if (airGap >= 8) break;
  }
  assert.ok(airGap >= 8, `the ride never left the ground, gap ${airGap}`);
  const air = await art();
  assert.ok(air.blue > 10, `the rider does not draw in the air: ${JSON.stringify(air)}`);
  await shot('air.png');
  await page.keyboard.up('ArrowUp');

  assert.deepEqual(errors, [], 'the page logged errors');
  console.log('render-02 checks passed');
  console.log(
    `rest cx ${c0.toFixed(1)} -> forward ${forward.blueCx.toFixed(1)}, back ${back.blueCx.toFixed(1)}; ` +
      `air gap ${airGap} px; shots in ${OUT_DIR}`,
  );
} finally {
  await browser.close();
  await server.close();
}
