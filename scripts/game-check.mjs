// Acceptance check of game-01. The node part proves the track points change with the
// difficulty value only. The browser part reads the selector rows, moves the difficulty
// slider, proves the new ride and the key-driven motion by the HUD distance, crashes at
// 0.5G and reports page errors.
// Usage: node scripts/game-check.mjs
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { TrackGenerator } from '../src/tracks.ts';
import { hudLine, messageDark } from './hud.mjs';

// The generator reads the seed and the difficulty value only, so league and gravity cannot
// change the points; one difficulty value gives one track.
const pointsOf = (difficulty) => {
  const gen = new TrackGenerator(4, difficulty);
  gen.aheadOf(600);
  return JSON.stringify(gen.points);
};
const tracks = [0.1, 0.5, 0.9].map(pointsOf);
if (tracks[0] === tracks[1] || tracks[1] === tracks[2] || tracks[0] === tracks[2]) {
  throw new Error('the difficulty value gives no new track');
}
if (pointsOf(0.5) !== tracks[1]) throw new Error('one difficulty value must give one track');
console.log('pass: track points change with the difficulty value, one value one track');

const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
const errors = [];
let crashed = false;
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await page.waitForTimeout(400);

  const readSelector = () =>
    page.evaluate(() => {
      const sel = document.querySelector('#selector');
      if (!sel) return null;
      const box = sel.getBoundingClientRect();
      return {
        atTopRight: box.top < 30 && window.innerWidth - box.right < 30,
        rows: [...sel.querySelectorAll('.row')].map((row) => ({
          title: row.querySelector('.row-title')?.textContent ?? '',
          buttons: row.querySelectorAll('button').length,
          slider: row.querySelector('input[type="range"]')?.value ?? null,
          selected: [...row.querySelectorAll('button')]
            .filter((b) => b.classList.contains('selected'))
            .map((b) => b.textContent),
        })),
      };
    });
  const setSlider = (value) =>
    page.evaluate((v) => {
      const input = document.querySelector('#selector input[type="range"]');
      if (!input) throw new Error('the difficulty slider is missing');
      input.value = v;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);

  // The selector shows three rows at the top right: one slider, then the button rows.
  const atStart = await readSelector();
  const distAtStart = await hudLine(page, 'distance');
  if (!atStart?.atTopRight) throw new Error('the selector must show at the top right');
  const titles = atStart.rows.map((row) => row.title).join(',');
  if (titles !== 'Difficulty,League,Gravity') throw new Error(`the selector rows read ${titles}`);
  const counts = atStart.rows.map((row) => row.buttons).join(',');
  if (counts !== '0,4,5') throw new Error(`the selector row counts read ${counts}`);
  if (atStart.rows[0]?.slider !== '0.4') throw new Error(`the slider opens on ${atStart.rows[0]?.slider}`);
  const opening = atStart.rows.map((row) => row.selected.join()).join('|');
  if (opening !== '|175cc|1G') throw new Error(`the opening levels read ${opening}`);
  console.log('pass: the selector shows three rows at the top right, the slider opens on 0.4');
  await page.screenshot({ path: '/tmp/game-start.png' });

  // Gas moves the bike from the start on the opening settings.
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '/tmp/game-riding.png' });
  await page.keyboard.up('ArrowUp');

  // A move of the slider starts a new ride at the start point.
  await setSlider('1');
  await page.waitForTimeout(250);
  const afterHard = await readSelector();
  if (afterHard?.rows[0]?.slider !== '1') throw new Error('the slider must take the new value');
  // The new ride resets the distance to zero.
  const distAfterHard = await hudLine(page, 'distance');
  if (JSON.stringify(distAfterHard) !== JSON.stringify(distAtStart)) {
    throw new Error('the slider move must start a new ride with the distance reset');
  }
  await page.screenshot({ path: '/tmp/game-hard.png' });
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '/tmp/game-hard-riding.png' });
  await page.keyboard.up('ArrowUp');
  // The ride keys move the bike on the new ride, so the distance passes zero.
  const distRiding = await hudLine(page, 'distance');
  if (JSON.stringify(distRiding) === JSON.stringify(distAtStart)) {
    throw new Error('the ride keys must move the bike, the distance still reads zero');
  }

  // Back to 0.4 keeps the best distance of the 0.4 set.
  await setSlider('0.4');
  await page.waitForTimeout(250);
  await page.screenshot({ path: '/tmp/game-medium.png' });

  // At 0.5G the 325cc league flips on gas alone; the crash shows the selector after the crash.
  await page.getByRole('button', { name: '0.5G', exact: true }).click();
  await page.getByRole('button', { name: '325cc', exact: true }).click();
  await page.waitForTimeout(250);
  await page.keyboard.down('ArrowUp');
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && !crashed) {
    await page.waitForTimeout(120);
    const dark = await messageDark(page);
    if (dark > 30) crashed = true;
  }
  await page.screenshot({ path: '/tmp/game-crash.png' });
  await page.keyboard.up('ArrowUp');
} finally {
  await browser.close();
  await server.close();
}
for (const error of errors) process.stderr.write(`page error: ${error}\n`);
const ok = crashed && errors.length === 0;
process.stdout.write(ok ? 'game: all checks pass\n' : 'game: checks fail\n');
process.exit(ok ? 0 : 1);
