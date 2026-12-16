// Headless browser checks for the selector, focus, best distances and crash restart.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const lines = [];
let failures = 0;
function record(label, ok, detail = '') {
  lines.push(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? `: ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await page.waitForFunction(() => document.querySelector('#game')?.dataset.distance !== undefined);

  const readData = () => page.$eval('#game', (element) => ({ ...element.dataset }));
  const waitFor = async (predicate, timeout = 4000) => {
    const started = Date.now();
    let data = await readData();
    while (!predicate(data)) {
      if (Date.now() - started > timeout) throw new Error(`timeout with state ${JSON.stringify(data)}`);
      await page.waitForTimeout(40);
      data = await readData();
    }
    return data;
  };
  const selected = () =>
    page.$$eval('.setting-row', (rows) =>
      rows.map((row) => [
        row.querySelector('.setting-title')?.textContent ?? '',
        row.querySelector('.setting-button.selected')?.textContent ?? row.querySelector('.setting-slider')?.value ?? '',
      ]),
    );
  const clickSetting = async (title, label) => {
    const row = page.locator('.setting-row').filter({ hasText: title });
    await row.getByRole('button', { name: label, exact: true }).click();
    await page.waitForTimeout(60);
  };
  const selectedMap = async () => Object.fromEntries(await selected());
  const setDifficulty = async (value) => {
    await page.locator('.setting-slider').evaluate((element, next) => {
      element.value = String(next);
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
    await page.waitForTimeout(60);
  };

  let levels = await selectedMap();
  let data = await readData();
  record(
    'the selector opens on difficulty 50, 175cc and 1G',
    levels.Difficulty === '50' && levels.League === '175cc' && levels.Gravity === '1G' && data.difficulty === '50',
    JSON.stringify(levels),
  );

  data = await waitFor((state) => state.distance === '0' && state.best === '0');
  record(
    'the ride opens with distance 0 and best 0',
    data.distance === '0' && data.best === '0',
    `distance ${data.distance}, best ${data.best}`,
  );

  await setDifficulty(80);
  levels = await selectedMap();
  const activeAfterSlider = await page.evaluate(() => document.activeElement?.tagName ?? '');
  data = await readData();
  record(
    'the difficulty slider selects 80 and starts a new ride without keeping focus',
    levels.Difficulty === '80' &&
      data.difficulty === '80' &&
      data.distance === '0' &&
      data.best === '0' &&
      activeAfterSlider !== 'INPUT',
    `difficulty ${levels.Difficulty}, focus ${activeAfterSlider}`,
  );

  await clickSetting('Gravity', '0.75G');
  levels = await selectedMap();
  const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? '');
  record(
    'a click selects the level and releases the focus',
    levels.Gravity === '0.75G' && activeTag !== 'BUTTON',
    `gravity ${levels.Gravity}, focus ${activeTag}`,
  );

  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(1600);
  await page.keyboard.up('ArrowUp');
  data = await waitFor((state) => Number(state.distance) > 0 && Number(state.best) > 0);
  const firstBest = Number(data.best);
  record(
    'ride keys move the bike after a selector click',
    Number(data.distance) > 0 && firstBest > 0,
    `distance ${data.distance}, best ${data.best}`,
  );

  await page.keyboard.press('r');
  data = await waitFor((state) => Number(state.distance) === 0 && Number(state.best) === firstBest);
  record(
    'R starts a new ride and keeps the best distance',
    Number(data.distance) === 0 && Number(data.best) === firstBest,
    `best ${data.best}`,
  );

  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(80);
  await page.keyboard.press('r');
  await page.waitForTimeout(900);
  data = await readData();
  await page.keyboard.up('ArrowUp');
  record(
    'a new ride clears a held ride key',
    Number(data.distance) === 0 && data.crash === '',
    `distance ${data.distance}`,
  );

  await clickSetting('League', '220cc');
  data = await waitFor((state) => Number(state.best) === 0 && Number(state.distance) === 0);
  record('a new league starts with a separate best distance', Number(data.best) === 0, `best ${data.best}`);
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(1200);
  await page.keyboard.up('ArrowUp');
  data = await waitFor((state) => Number(state.best) > 0);
  const secondBest = Number(data.best);
  await clickSetting('League', '175cc');
  data = await waitFor((state) => Number(state.best) === firstBest);
  record(
    'each set of settings keeps its own best distance',
    secondBest > 0 && Number(data.best) === firstBest,
    `175cc ${data.best}, 220cc ${secondBest}`,
  );

  await setDifficulty(50);
  data = await waitFor((state) => Number(state.best) === 0 && state.difficulty === '50');
  await setDifficulty(80);
  data = await waitFor((state) => Number(state.best) === firstBest && state.difficulty === '80');
  record(
    'each difficulty slider value keeps its own best distance',
    Number(data.best) === firstBest,
    `difficulty ${data.difficulty}, best ${data.best}`,
  );

  await setDifficulty(50);
  await clickSetting('Gravity', '1G');
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowLeft');
  const crashStarted = Date.now();
  data = await waitFor((state) => state.crash === 'head', 5000);
  const crashTime = (Date.now() - crashStarted) / 1000;
  await page.keyboard.up('ArrowUp');
  await page.keyboard.up('ArrowLeft');
  const crashMessage = data.message;
  record(
    'gas with lean back crashes and shows the message in under 5 s',
    crashMessage === 'Crashed' && crashTime < 5,
    `crash ${crashMessage}, time ${crashTime.toFixed(2)} s`,
  );
  const bestBeforeRestart = Number(data.best);
  data = await waitFor((state) => state.crash === '' && state.message === '' && Number(state.distance) === 0, 3000);
  levels = await selectedMap();
  record(
    'the ride restarts on the same track with the best distance and the selected levels',
    Number(data.best) >= bestBeforeRestart &&
      levels.Difficulty === '50' &&
      levels.League === '175cc' &&
      levels.Gravity === '1G',
    `best ${data.best}, levels ${JSON.stringify(levels)}`,
  );

  await page.keyboard.press('r');
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'docs/evidence/render-rest.png' });
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'docs/evidence/render-lean-forward.png' });
  await page.keyboard.up('ArrowRight');
  await page.keyboard.press('r');
  await page.waitForTimeout(500);
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'docs/evidence/render-lean-back.png' });
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.press('r');
  await page.waitForTimeout(300);
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(350);
  await page.screenshot({ path: 'docs/evidence/render-air.png' });
  await page.keyboard.up('ArrowUp');
  await page.keyboard.up('ArrowLeft');
} finally {
  await browser.close();
  await server.close();
}

record('the page logs no error', errors.length === 0, errors.join(' | '));
for (const line of lines) process.stdout.write(`${line}\n`);
process.stdout.write(`${failures} failures\n`);
process.exit(failures > 0 ? 1 : 0);
