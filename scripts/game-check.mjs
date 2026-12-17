// Browser acceptance checks for game-01. Run: node scripts/game-check.mjs
// The script drives the page with selector clicks and ride keys, reads the
// selector DOM, the canvas pixels and the read-only page hook. Shots land in
// a temp folder.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const OUT_DIR = join(tmpdir(), 'gravity-game-check');

// Helpers live in the page: they read the selector DOM and the canvas only.
const PAGE_HELPERS = () => {
  // Selector rows: names, button texts, selected flags, and the menu rect.
  window.__sel = () => {
    const rows = [...document.querySelectorAll('#menu .setting-row')].map((row) => ({
      name: row.querySelector('.setting-name')?.textContent ?? '',
      buttons: [...row.querySelectorAll('button')].map((b) => ({
        text: b.textContent ?? '',
        selected: b.classList.contains('selected'),
      })),
    }));
    const rect = document.querySelector('#menu')?.getBoundingClientRect();
    return {
      rows,
      rect: rect ? { top: rect.top, left: rect.left, right: rect.right, bottom: rect.bottom } : null,
      active: document.activeElement?.tagName ?? '',
    };
  };
  const canvasOf = () => document.querySelector('#game');
  const dataOf = () => {
    const c = canvasOf();
    return { img: c.getContext('2d').getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
  };
  // Dark pixels in the message band at one fifth of the height.
  window.__msgDark = () => {
    const { img, w, h } = dataOf();
    const y0 = Math.floor(h * 0.13);
    const y1 = Math.floor(h * 0.27);
    let n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (img[i] < 80 && img[i + 1] < 80 && img[i + 2] < 80) n++;
      }
    }
    return n;
  };
  window.__grab = () => {
    window.__prev = dataOf().img;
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

const selectedOf = (rows, rowIndex) => rows[rowIndex]?.buttons.filter((b) => b.selected).map((b) => b.text) ?? [];
const PAGE_SELECTION = [['Medium'], ['175cc'], ['1G']];
const selections = (state) => state.rows.map((_, i) => selectedOf(state.rows, i));
const assertSelection = (state, expected, where) =>
  assert.deepEqual(selections(state), expected, `${where} selection: ${JSON.stringify(selections(state))}`);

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
  await page.evaluate(PAGE_HELPERS);
  const shot = (name) => page.screenshot({ path: join(OUT_DIR, name) });
  const wait = (ms) => page.waitForTimeout(ms);
  const sel = () => page.evaluate(() => window.__sel());
  const ride = () => page.evaluate(() => window.__game.ride());
  const settings = () => page.evaluate(() => window.__game.settings());
  const track = () => page.evaluate(() => window.__game.track());
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const msgDark = () => page.evaluate(() => window.__msgDark());
  const grab = () => page.evaluate(() => window.__grab());
  const diff = (y0f, y1f) => page.evaluate(([a, b]) => window.__diff(a, b), [y0f, y1f]);
  // Brake to a stop, so the distance and the best stay still.
  const settle = async () => {
    await page.keyboard.down('ArrowDown');
    let prev = -1;
    let stable = 0;
    for (let i = 0; i < 60 && stable < 2; i++) {
      await wait(250);
      const d = (await ride()).distance;
      stable = d === prev ? stable + 1 : 0;
      prev = d;
    }
    await page.keyboard.up('ArrowDown');
    await wait(300);
  };

  // At the start: the selector shows three rows with the page settings selected.
  await wait(1200);
  const start = await sel();
  assert.equal(start.rows.length, 3, `the selector has ${start.rows.length} rows`);
  assert.deepEqual(
    start.rows.map((r) => r.name),
    ['Difficulty', 'League', 'Gravity'],
    `the selector rows are ${JSON.stringify(start.rows.map((r) => r.name))}`,
  );
  assert.deepEqual(
    start.rows.map((r) => r.buttons.length),
    [3, 4, 5],
    `the selector rows hold ${JSON.stringify(start.rows.map((r) => r.buttons.length))} buttons`,
  );
  assertSelection(start, PAGE_SELECTION, 'the start');
  assert.deepEqual(
    await settings(),
    { difficulty: 'medium', league: '175cc', gravityLevel: 1 },
    'the page does not open on the page settings',
  );
  // The selector sits at the top right, clear of the distance display and the message.
  const rect = start.rect;
  assert.ok(rect, 'the selector has no rect');
  assert.ok(rect.top <= 40, `the selector sits at top ${rect.top}`);
  assert.ok(rect.right >= 960 - 40, `the selector sits at right ${rect.right}`);
  assert.ok(rect.left >= 960 * 0.55, `the selector overlaps the distance display at left ${rect.left}`);
  assert.ok(rect.bottom <= 540 * 0.5, `the selector reaches the message at bottom ${rect.bottom}`);
  await shot('selector-start.png');

  const trackMedium = JSON.stringify(await track());

  // During a ride: gas moves the bike and the scene, the selector stays.
  await grab();
  await page.keyboard.down('ArrowUp');
  await wait(900);
  const gasRide = await ride();
  assert.ok(gasRide.distance > 0, `gas did not move the bike: ${JSON.stringify(gasRide)}`);
  const gasScene = await diff(0.3, 1.0);
  assert.ok(gasScene > 3000, `the gas scene did not move: ${gasScene} pixels`);
  const duringRide = await sel();
  assert.equal(duringRide.rows.length, 3, 'the selector vanishes during a ride');
  assertSelection(duringRide, PAGE_SELECTION, 'the ride');
  await page.keyboard.up('ArrowUp');
  await settle();
  const best1 = (await ride()).best;
  assert.ok(best1 > 0, `the best distance did not grow: ${JSON.stringify(await ride())}`);
  await shot('selector-ride.png');

  // A click on a level selects it and starts a new ride with no focus.
  await click('Hard');
  await wait(150);
  const afterHard = await sel();
  assert.deepEqual(selectedOf(afterHard.rows, 0), ['Hard'], 'the click did not select Hard');
  assert.equal(afterHard.active, 'BODY', `the click kept the focus on ${afterHard.active}`);
  const hardRide = await ride();
  assert.equal(hardRide.distance, 0, `the click did not start a new ride: ${JSON.stringify(hardRide)}`);
  assert.equal(hardRide.best, 0, `the new set of settings keeps a best: ${JSON.stringify(hardRide)}`);
  const trackHard = JSON.stringify(await track());
  assert.notEqual(trackHard, trackMedium, 'the difficulty change kept the track');
  // The ride keys then move the bike.
  await page.keyboard.down('ArrowUp');
  await wait(900);
  const hardGas = await ride();
  assert.ok(hardGas.distance > 0, `the ride keys do not move the bike: ${JSON.stringify(hardGas)}`);
  await page.keyboard.up('ArrowUp');
  await settle();
  const best2 = (await ride()).best;
  assert.ok(best2 > 0, `the hard ride kept no best: ${JSON.stringify(await ride())}`);
  await shot('selector-hard.png');

  // The track points change with the difficulty setting only.
  await click('325cc');
  await wait(150);
  assert.equal(JSON.stringify(await track()), trackHard, 'the league change changed the track');
  await click('1.5G');
  await wait(150);
  assert.equal(JSON.stringify(await track()), trackHard, 'the gravity change changed the track');
  await click('1G');
  await wait(150);
  await click('Medium');
  await wait(150);
  assert.notEqual(JSON.stringify(await track()), trackHard, 'the difficulty change kept the track');
  // Back to the page settings: one best distance per set of settings.
  await click('175cc');
  await wait(150);
  assert.equal(JSON.stringify(await track()), trackMedium, 'the track did not return to the page track');
  const back = await ride();
  assert.equal(back.best, best1, `the best distance did not return: ${JSON.stringify(back)}`);
  assert.equal(back.distance, 0, `the return did not start a new ride: ${JSON.stringify(back)}`);

  // After a crash: gas with lean back flips the bike into a head crash.
  await page.keyboard.down('ArrowUp');
  await wait(1000);
  await page.keyboard.down('ArrowLeft');
  let crashed = false;
  let dark = 0;
  for (let i = 0; i < 100; i++) {
    await wait(150);
    dark = await msgDark();
    if (dark > 30) {
      crashed = true;
      break;
    }
  }
  assert.ok(crashed, `the crash never showed a message: ${dark} dark pixels`);
  const afterCrash = await sel();
  assert.equal(afterCrash.rows.length, 3, 'the selector vanishes after a crash');
  assertSelection(afterCrash, PAGE_SELECTION, 'the crash');
  await shot('selector-crash.png');

  // The crash restart keeps the best distance of the settings.
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.up('ArrowUp');
  await wait(1800);
  const afterRestart = await ride();
  assert.ok(afterRestart.best >= best1, `the crash restart lost the best: ${JSON.stringify(afterRestart)}`);
  assert.equal(afterRestart.distance, 0, `the crash restart did not start a new ride: ${JSON.stringify(afterRestart)}`);

  assert.deepEqual(errors, [], 'the page logged errors');
  console.log('game-01 checks passed');
  console.log(`shots in ${OUT_DIR}`);
} finally {
  await browser.close();
  await server.close();
}
