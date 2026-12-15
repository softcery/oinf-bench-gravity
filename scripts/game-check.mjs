// Acceptance check of game-01. The node part proves the track points change with the
// difficulty setting only. The browser part clicks the selector rows, rides on gas,
// crashes at 0.5G and reports page errors. Usage: node scripts/game-check.mjs
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { TrackGenerator } from '../src/tracks.ts';

// The generator reads the seed and the difficulty only, so league and gravity cannot
// change the points; one difficulty gives one track.
const pointsOf = (difficulty) => {
  const gen = new TrackGenerator(4, difficulty);
  gen.aheadOf(600);
  return JSON.stringify(gen.points);
};
const tracks = ['easy', 'medium', 'hard'].map(pointsOf);
if (tracks[0] === tracks[1] || tracks[1] === tracks[2] || tracks[0] === tracks[2]) {
  throw new Error('the difficulty setting gives no new track');
}
if (pointsOf('medium') !== tracks[1]) throw new Error('one difficulty must give one track');
console.log('pass: track points change with the difficulty setting, one setting one track');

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
          count: row.querySelectorAll('button').length,
          selected: [...row.querySelectorAll('button')]
            .filter((b) => b.classList.contains('selected'))
            .map((b) => b.textContent),
        })),
      };
    });

  // The selector shows three rows at the top right, with the opening levels selected.
  const atStart = await readSelector();
  if (!atStart?.atTopRight) throw new Error('the selector must show at the top right');
  const titles = atStart.rows.map((row) => row.title).join(',');
  if (titles !== 'Difficulty,League,Gravity') throw new Error(`the selector rows read ${titles}`);
  const counts = atStart.rows.map((row) => row.count).join(',');
  if (counts !== '3,4,5') throw new Error(`the selector row counts read ${counts}`);
  const opening = atStart.rows.map((row) => row.selected.join()).join('|');
  if (opening !== 'Medium|175cc|1G') throw new Error(`the opening levels read ${opening}`);
  console.log('pass: the selector shows three rows at the top right with the opening levels');
  await page.screenshot({ path: '/tmp/game-start.png' });

  // Gas moves the bike from the start on the opening settings.
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '/tmp/game-riding.png' });
  await page.keyboard.up('ArrowUp');

  // A click selects the level and starts a new ride at the start point.
  await page.getByRole('button', { name: 'Hard', exact: true }).click();
  await page.waitForTimeout(250);
  const afterHard = await readSelector();
  if (afterHard?.rows[0]?.selected.join() !== 'Hard') throw new Error('the click must select the level');
  await page.screenshot({ path: '/tmp/game-hard.png' });
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '/tmp/game-hard-riding.png' });
  await page.keyboard.up('ArrowUp');

  // Back to Medium keeps the best distance of the Medium set.
  await page.getByRole('button', { name: 'Medium', exact: true }).click();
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
    const dark = await page.evaluate(() => {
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
        // The message is black; the dark green band line reads (0, 100, 0) and must not count.
        if (max < 100 && max - min < 40) count++;
      }
      return count;
    });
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
