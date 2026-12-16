// Headless check of the game-01 acceptance: the selector at the top right with the
// current settings, the slider that sets the difficulty and starts a new ride, the
// track points with the difficulty only, the best distance per set of settings,
// no page error.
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
const selected = () =>
  page.evaluate(() => ({
    diff: document.getElementById('difficulty-value').textContent,
    buttons: [...document.querySelectorAll('#menu button.on')].map((b) => b.textContent),
  }));
const topRight = () =>
  page.evaluate(() => {
    const rect = document.getElementById('menu').getBoundingClientRect();
    return rect.top < 40 && window.innerWidth - rect.right < 40;
  });
const menuInfo = () =>
  page.evaluate(() => {
    const rect = document.getElementById('menu').getBoundingClientRect();
    const slider = document.getElementById('difficulty');
    return {
      rows: document.getElementById('menu').children.length,
      buttons: document.querySelectorAll('#menu button').length,
      slider: slider !== null && slider.type === 'range' && slider.min === '0' && slider.max === '100',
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
// Set the slider to a value 0..100 and fire the input event the shell listens to.
const setDifficulty = async (value) => {
  await page.evaluate((v) => {
    const s = document.getElementById('difficulty');
    s.value = String(v);
    s.dispatchEvent(new Event('input'));
  }, value);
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
const expectSelected = (name, diff, buttons, got) =>
  check(
    name,
    got.diff === String(diff) && got.buttons.join(',') === buttons,
    `diff ${got.diff}, buttons ${got.buttons.join(',')}`,
  );

try {
  // 1. At the start: the selector at the top right with the slider and the
  // current settings selected.
  await freshPage();
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${out}/01-start.png` });
  const m = await menuInfo();
  check('start: the slider row and two button rows', m.rows === 3, `rows ${m.rows}`);
  check('start: the league and gravity buttons', m.buttons === 9, `buttons ${m.buttons}`);
  check('start: the difficulty is a 0..100 slider', m.slider === true);
  check(
    'start: selector at the top right',
    m.top < 40 && m.width - m.right < 40,
    `top ${m.top}, right gap ${m.width - m.right}`,
  );
  check('start: clear of the distance display', m.left > m.width * 0.25, `left ${m.left}`);
  let sel = await selected();
  expectSelected('start: difficulty 50, 175cc, 1G selected', 50, '175cc,1G', sel);
  let r = await ride();
  check(
    'start: settings 0.5, 175cc, 1G',
    r.settings.difficulty === 0.5 && r.settings.league === '175cc' && r.settings.gravity === 1,
    JSON.stringify(r.settings),
  );
  check('start: ride at distance zero', r.distance === 0 && r.best === 0, `distance ${r.distance}, best ${r.best}`);

  // 2. During a ride: the selector stays with the current settings.
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${out}/02-ride.png` });
  r = await ride();
  check('ride: distance grew', r.distance > 0, `distance ${r.distance}`);
  check('ride: selector at the top right', (await topRight()) === true);
  expectSelected('ride: selector still selected', 50, '175cc,1G', await selected());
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
  expectSelected('crash: selector still selected', 50, '175cc,1G', await selected());
  await waitedRestart();
  // The physics runs on for one second, so the best may grow, never shrink.
  const best2 = (await ride()).best;
  check('crash: best kept through the restart', best2 >= best1, `best ${best2}, was ${best1}`);

  // 4. A click on a league selects it and starts a new ride, the ride keys
  // then move the bike.
  await clickLevel('325cc');
  expectSelected('click: 325cc selected', 50, '325cc,1G', await selected());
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

  // 5. The slider sets the difficulty and starts a new ride.
  await setDifficulty(80);
  sel = await selected();
  expectSelected('slider: difficulty 80 selected', 80, '325cc,1G', sel);
  r = await ride();
  check('slider: the difficulty setting', r.settings.difficulty === 0.8, JSON.stringify(r.settings));
  check('slider: new ride at distance zero', r.distance === 0, `distance ${r.distance}`);
  check('slider: best of the new set is zero', r.best === 0, `best ${r.best}`);
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/05-slider-ride.png` });
  r = await ride();
  check('slider: the ride keys move the bike', r.distance > 0, `distance ${r.distance}`);
  await page.keyboard.up('ArrowUp');
  await page.waitForTimeout(200);

  // 6. The best distance, one for each set of settings, kept for the session.
  await setDifficulty(50);
  r = await ride();
  check('best: the 325cc set returns with its best', r.best >= 11, `best ${r.best}, was >= 11`);
  await clickLevel('175cc');
  r = await ride();
  check('best: the 175cc set returns with its best', r.best === best2, `best ${r.best}, was ${best2}`);
  await clickLevel('100cc');
  r = await ride();
  check('best: another set starts at zero', r.best === 0, `best ${r.best}`);
  expectSelected('best: 100cc selected', 50, '100cc,1G', await selected());

  // 7. The track points change with the difficulty setting only.
  await extendTo(700);
  const s0 = await sig();
  await clickLevel('325cc');
  await extendTo(700);
  check('track: the league keeps the points', (await sig()) === s0);
  await clickLevel('1.5G');
  await extendTo(700);
  check('track: the gravity keeps the points', (await sig()) === s0);
  await setDifficulty(90);
  await extendTo(700);
  const sHigh = await sig();
  check('track: the difficulty changes the points', sHigh !== s0, `was ${s0}, now ${sHigh}`);
  expectSelected('track: difficulty 90 selected', 90, '325cc,1.5G', await selected());
  r = await ride();
  check('track: the new difficulty ride at distance zero', r.distance === 0, `distance ${r.distance}`);
  // A crash restart keeps the track of the same difficulty.
  await page.evaluate(() => window.__ride.forceCrash());
  await waitedRestart();
  check('track: the restart keeps the points', (await sig()) === sHigh);
  await page.screenshot({ path: `${out}/06-high-restart.png` });

  check('no page error', errors.length === 0, errors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  await server.close();
}
for (const error of errors) console.error(`page error: ${error}`);
for (const name of failed) console.error(`failed: ${name}`);
console.log(`screenshots in ${out}`);
process.exit(failed.length ? 1 : 0);
