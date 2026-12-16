import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
const errors = [];

function report(name, ok, detail) {
  process.stdout.write(`${ok ? 'ok' : 'FAIL'} ${name}: ${detail}\n`);
  if (!ok) process.exitCode = 1;
}

async function state(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('#game');
    return {
      distance: Number(canvas.dataset.distance ?? 0),
      best: Number(canvas.dataset.best ?? 0),
      message: canvas.dataset.message ?? '',
      crash: canvas.dataset.crash ?? 'none',
    };
  });
}

async function pressed(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('#menu button[aria-pressed="true"]')].map((button) => button.textContent),
  );
}

async function difficultyValue(page) {
  return page.evaluate(() => Number(document.querySelector('#menu input[type="range"]').value));
}

async function setDifficulty(page, value) {
  await page.evaluate((next) => {
    const slider = document.querySelector('#menu input[type="range"]');
    slider.value = String(next);
    slider.dispatchEvent(new Event('input'));
    slider.dispatchEvent(new Event('change'));
  }, value);
  await page.waitForTimeout(60);
}

async function clickLevel(page, label) {
  await page.evaluate((name) => {
    const button = [...document.querySelectorAll('#menu button')].find((candidate) => candidate.textContent === name);
    if (!button) throw new Error(`no ${name} button`);
    button.click();
  }, label);
  await page.waitForTimeout(60);
}

try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await page.waitForTimeout(400);
  const restShot = join(tmpdir(), 'game-rest.png');
  await page.screenshot({ path: restShot });

  const rows = await page.locator('#menu .row').count();
  const startSelected = await pressed(page);
  const startDifficulty = await difficultyValue(page);
  report('selector rows', rows === 3, `${rows} rows`);
  report('selector start', startSelected.join(',') === '175cc,1G', `selected ${startSelected.join(', ')}`);
  report('slider start', startDifficulty === 50, `difficulty ${startDifficulty}`);

  await page.keyboard.down('ArrowUp');
  await page.waitForFunction(() => Number(document.querySelector('#game').dataset.distance) > 1, null, {
    timeout: 5000,
  });
  await page.keyboard.up('ArrowUp');
  const ridden = await state(page);
  report('gas moves the bike', ridden.distance > 1, `${ridden.distance} m`);
  report('best distance follows the ride', ridden.best >= ridden.distance, `best ${ridden.best} m`);

  await clickLevel(page, '220cc');
  const changedLeague = await state(page);
  const leagueSelected = await pressed(page);
  report(
    'click starts a new ride',
    changedLeague.distance === 0 && leagueSelected.includes('220cc'),
    `distance ${changedLeague.distance} m, selected ${leagueSelected.join(', ')}`,
  );
  report('best distance is per setting', changedLeague.best === 0, `best ${changedLeague.best} m`);

  await clickLevel(page, '175cc');
  const restored = await state(page);
  report('best distance returns', restored.best === ridden.best, `best ${restored.best} m`);

  await setDifficulty(page, 80);
  const changedDifficulty = await state(page);
  const difficultyNow = await difficultyValue(page);
  report(
    'slider starts a new ride',
    difficultyNow === 80 && changedDifficulty.distance === 0,
    `difficulty ${difficultyNow}, distance ${changedDifficulty.distance} m`,
  );
  report('best distance is per slider value', changedDifficulty.best === 0, `best ${changedDifficulty.best} m`);
  await setDifficulty(page, 50);
  const sliderRestored = await state(page);
  report('slider best distance returns', sliderRestored.best === ridden.best, `best ${sliderRestored.best} m`);

  await page.locator('#menu input[type="range"]').focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(60);
  const keyed = await page.evaluate(() => ({
    value: document.querySelector('#menu input[type="range"]').value,
    difficulty: document.querySelector('#game').dataset.difficulty,
    distance: document.querySelector('#game').dataset.distance,
    focus: document.activeElement?.tagName ?? '',
  }));
  report(
    'slider arrow keys',
    keyed.value === '51' && keyed.difficulty === '51' && keyed.distance === '0' && keyed.focus !== 'INPUT',
    `value ${keyed.value}, difficulty ${keyed.difficulty}, distance ${keyed.distance} m`,
  );
  await setDifficulty(page, 50);

  await page.keyboard.down('ArrowUp');
  await page.waitForFunction(() => Number(document.querySelector('#game').dataset.distance) > 1, null, {
    timeout: 5000,
  });
  await page.keyboard.up('ArrowUp');
  const afterSlider = await state(page);
  report('ride keys work after the slider', afterSlider.distance > 1, `distance ${afterSlider.distance} m`);

  await clickLevel(page, '325cc');
  await clickLevel(page, '0.5G');
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowLeft');
  await page.waitForFunction(() => document.querySelector('#game').dataset.message === 'Crashed', null, {
    timeout: 8000,
    polling: 50,
  });
  const crashShot = join(tmpdir(), 'game-crash.png');
  await page.screenshot({ path: crashShot });
  const crashed = await state(page);
  await page.waitForTimeout(300);
  const held = await state(page);
  await page.keyboard.up('ArrowUp');
  await page.keyboard.up('ArrowLeft');
  report(
    'crash freezes the distance',
    crashed.distance === held.distance,
    `distance ${crashed.distance} m then ${held.distance}`,
  );
  report('crash freezes the best', crashed.best === held.best, `best ${crashed.best} m then ${held.best}`);
  await page.waitForFunction(
    () =>
      document.querySelector('#game').dataset.message === '' &&
      Number(document.querySelector('#game').dataset.distance) === 0,
    null,
    { timeout: 3000, polling: 50 },
  );
  const restarted = await state(page);
  report(
    'crash restarts the ride',
    restarted.message === '' && restarted.distance === 0,
    `distance ${restarted.distance} m`,
  );
  report('selector stays selected', (await pressed(page)).join(',') === '325cc,0.5G', (await pressed(page)).join(', '));

  await clickLevel(page, '175cc');
  await clickLevel(page, '1G');
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(700);
  const leanShot = join(tmpdir(), 'game-lean.png');
  await page.screenshot({ path: leanShot });
  const lean = await page.evaluate(() => document.querySelector('#game').dataset.lean);
  await page.keyboard.up('ArrowUp');
  await page.keyboard.up('ArrowLeft');
  report('lean scene', lean === '-1', `lean axis ${lean}, shot ${leanShot}`);

  await clickLevel(page, '325cc');
  await setDifficulty(page, 100);
  await page.keyboard.down('ArrowUp');
  const air = await page
    .waitForFunction(() => document.querySelector('#game').dataset.air === 'true', null, {
      timeout: 10000,
      polling: 20,
    })
    .then(() => true)
    .catch(() => false);
  const airShot = join(tmpdir(), 'game-air.png');
  if (air) await page.screenshot({ path: airShot });
  await page.keyboard.up('ArrowUp');
  report('air scene', air, air ? `shot ${airShot}` : 'no air within 10 s');

  const narrow = await browser.newPage({ viewport: { width: 480, height: 320 } });
  narrow.on('pageerror', (error) => errors.push(error.message));
  narrow.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await narrow.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await narrow.waitForTimeout(400);
  const layout = await narrow.evaluate(() => {
    const menu = document.querySelector('#menu');
    const rect = menu?.getBoundingClientRect() ?? { bottom: 0 };
    return { bottom: rect.bottom, height: window.innerHeight, width: window.innerWidth };
  });
  const messageCenter = layout.height / 3;
  const messageHalf = Math.max(12, layout.height * 0.034) * 1.45 * 0.5;
  const shot = join(tmpdir(), 'game-narrow.png');
  await narrow.screenshot({ path: shot });
  report(
    'message clear of the selector',
    layout.bottom < messageCenter - messageHalf,
    `selector ${layout.bottom.toFixed(1)} px, message ${messageCenter.toFixed(1)} px, shot ${shot}`,
  );
  report('narrow viewport', layout.width === 480 && layout.height === 320, `${layout.width} by ${layout.height}`);
  report('scene shots', true, `rest ${restShot}, crash ${crashShot}`);
  await narrow.close();
  await page.close();
} finally {
  await browser.close();
  await server.close();
}

for (const error of errors) process.stderr.write(`page error: ${error}\n`);
report('browser page errors', errors.length === 0, `${errors.length} page errors`);
