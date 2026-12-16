// Headless check of the game-01 acceptance: the selector at the top right with the current
// levels selected, the click that selects a level and starts a new ride, the track points
// with the difficulty only, the best distance per set of settings, no page error.
// Usage: node scripts/game-check.mjs OUTDIR
// Starts the Vite dev server, drives the page in Chromium, saves the scene PNGs to OUTDIR.

import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const out = process.argv[2] ?? '/tmp/game-check';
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

const ride = () => page.evaluate(() => ({ ...window.__ride, settings: { ...window.__ride.settings } }));
const selected = () => page.evaluate(() => [...document.querySelectorAll('#menu button.on')].map((b) => b.textContent));
const topRight = () =>
  page.evaluate(() => {
    const rect = document.getElementById('menu').getBoundingClientRect();
    return rect.top < 40 && window.innerWidth - rect.right < 40;
  });
const menuInfo = () =>
  page.evaluate(() => {
    const rect = document.getElementById('menu').getBoundingClientRect();
    return {
      rows: document.getElementById('menu').children.length,
      count: document.querySelectorAll('#menu button').length,
      top: rect.top,
      left: rect.left,
      right: rect.right,
      width: window.innerWidth,
    };
  });
const clickLevel = async (name) => {
  await page.locator(`#menu button:text-is("${name}")`).click();
  await page.waitForTimeout(200);
};
const sig = () =>
  page.evaluate(() => {
    const pts = window.__ride.trackPoints();
    let a = 0;
    let b = 0;
    for (const [x, y] of pts) {
      a = (a * 131 + Math.round(x * 1000)) % 2147483647;
      b = (b * 131 + Math.round(y * 1000) + 1) % 2147483647;
    }
    return `${pts.length}.${a}.${b}`;
  });
const extendTo = async (x) => {
  await page.evaluate((v) => window.__ride.extendTo(v), x);
  await page.waitForTimeout(100);
};
const waitedRestart = () =>
  page.waitForFunction(() => window.__ride.message === '' && window.__ride.crash === null, null, { timeout: 4000 });
const expectSelected = (name, want, got) => check(name, got.join(',') === want, got.join(','));

try {
  // 1. At the start: the selector at the top right, the current levels selected.
  await freshPage();
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${out}/01-start.png` });
  const m = await menuInfo();
  check('start: one row per setting', m.rows === 3, `rows ${m.rows}`);
  check('start: all level buttons shown', m.count === 12, `count ${m.count}`);
  check(
    'start: selector at the top right',
    m.top < 40 && m.width - m.right < 40,
    `top ${m.top}, right gap ${m.width - m.right}`,
  );
  check('start: clear of the distance display', m.left > m.width * 0.25, `left ${m.left}`);
  expectSelected('start: Medium, 175cc, 1G selected', 'Medium,175cc,1G', await selected());
  let r = await ride();
  check(
    'start: settings Medium, 175cc, 1G',
    r.settings.difficulty === 'medium' && r.settings.league === '175cc' && r.settings.gravity === 1,
    JSON.stringify(r.settings),
  );
  check('start: ride at distance zero', r.distance === 0 && r.best === 0, `distance ${r.distance}, best ${r.best}`);

  // 2. During a ride: the selector stays with the current levels selected.
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${out}/02-ride.png` });
  r = await ride();
  check('ride: distance grew', r.distance > 0, `distance ${r.distance}`);
  check('ride: selector at the top right', (await topRight()) === true);
  expectSelected('ride: selector still selected', 'Medium,175cc,1G', await selected());
  await page.keyboard.up('ArrowUp');
  await page.waitForTimeout(200);
  const best1 = (await ride()).best;
  check('ride: best built up', best1 > 0, `best ${best1}`);

  // 3. After a crash: the selector stays, the best is kept through the restart.
  await page.evaluate(() => window.__ride.forceCrash());
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/03-crashed.png` });
  r = await ride();
  check('crash: message Crashed', r.message === 'Crashed', r.message);
  check('crash: selector at the top right', (await topRight()) === true);
  expectSelected('crash: selector still selected', 'Medium,175cc,1G', await selected());
  await waitedRestart();
  // The physics runs on for one second, so the best may grow, never shrink.
  const best2 = (await ride()).best;
  check('crash: best kept through the restart', best2 >= best1, `best ${best2}, was ${best1}`);

  // 4. A click on a level selects it and starts a new ride, the ride keys then move the bike.
  await clickLevel('325cc');
  expectSelected('click: 325cc selected', 'Medium,325cc,1G', await selected());
  r = await ride();
  check('click: new ride at distance zero', r.distance === 0, `distance ${r.distance}`);
  check('click: best of the new set is zero', r.best === 0, `best ${r.best}`);
  const active = await page.evaluate(() => document.activeElement?.tagName ?? 'none');
  check('click: the click keeps no focus', active !== 'BUTTON', `activeElement ${active}`);
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${out}/04-clicked-ride.png` });
  r = await ride();
  check('click: the ride keys move the bike', r.distance > 0, `distance ${r.distance}`);
  await page.keyboard.up('ArrowUp');
  await page.waitForTimeout(200);

  // 5. The best distance, one for each set of settings, kept for the session.
  await clickLevel('175cc');
  r = await ride();
  check('best: the set returns with its best', r.best === best2, `best ${r.best}, was ${best2}`);
  await clickLevel('100cc');
  r = await ride();
  check('best: another set starts at zero', r.best === 0, `best ${r.best}`);
  expectSelected('best: 100cc selected', 'Medium,100cc,1G', await selected());
  await clickLevel('175cc');

  // 6. The track points change with the difficulty setting only.
  await extendTo(700);
  const s0 = await sig();
  await clickLevel('325cc');
  await extendTo(700);
  check('track: the league keeps the points', (await sig()) === s0);
  await clickLevel('1.5G');
  await extendTo(700);
  check('track: the gravity keeps the points', (await sig()) === s0);
  await clickLevel('Hard');
  await extendTo(700);
  const sHard = await sig();
  check('track: the difficulty changes the points', sHard !== s0, `was ${s0}, now ${sHard}`);
  expectSelected('track: Hard selected', 'Hard,325cc,1.5G', await selected());
  r = await ride();
  check('track: Hard ride at distance zero', r.distance === 0, `distance ${r.distance}`);
  // A crash restart keeps the track of the same difficulty.
  await page.evaluate(() => window.__ride.forceCrash());
  await waitedRestart();
  check('track: the restart keeps the points', (await sig()) === sHard);
  await page.screenshot({ path: `${out}/05-hard-restart.png` });

  check('no page error', errors.length === 0, errors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  await server.close();
}
for (const error of errors) console.error(`page error: ${error}`);
for (const name of failed) console.error(`failed: ${name}`);
console.log(`screenshots in ${out}`);
process.exit(failed.length ? 1 : 0);
