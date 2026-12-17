// Acceptance run of the game task: clicks each selector level, drives the ride
// keys, checks the best distance of each setting set, saves screenshots and
// fails on any page error or failed check.
// Usage: node scripts/game-check.mjs [outDir]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const outDir = process.argv[2] ?? '.cache/game-check';
mkdirSync(outDir, { recursive: true });

const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
const errors = [];
const failures = [];

function check(name, ok, detail = '') {
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await page.waitForTimeout(900);

  const settings = () => page.evaluate(() => window.game.settings());
  const state = () => page.evaluate(() => window.game.state());
  const trackHash = () => page.evaluate(() => window.game.trackHash());
  const click = async (label) => {
    await page.locator(`#selector button:text-is("${label}")`).click();
    await page.waitForTimeout(600);
  };
  const isSelected = (label) =>
    page.locator(`#selector button:text-is("${label}")`).evaluate((button) => button.classList.contains('selected'));

  // The selector shows at the top right with the current levels selected.
  const box = await page.locator('#selector').boundingBox();
  const viewport = page.viewportSize();
  check('selector visible', box !== null);
  if (box && viewport) {
    check('selector at the top', box.y < 40, `y=${box.y}`);
    check('selector at the right', box.x + box.width > viewport.width - 60, `right edge=${box.x + box.width}`);
  }
  const initial = await page.evaluate(() =>
    [...document.querySelectorAll('#selector .row')].map((row) => ({
      name: row.querySelector('span')?.textContent ?? '',
      selected: [...row.querySelectorAll('button')]
        .filter((button) => button.classList.contains('selected'))
        .map((button) => button.textContent),
    })),
  );
  check(
    'initial selection',
    JSON.stringify(initial) ===
      JSON.stringify([
        { name: 'Difficulty', selected: ['Medium'] },
        { name: 'League', selected: ['175cc'] },
        { name: 'Gravity', selected: ['1G'] },
      ]),
    JSON.stringify(initial),
  );
  check(
    'initial settings',
    JSON.stringify(await settings()) === '{"difficulty":"medium","league":"175cc","gravity":1}',
  );
  await page.screenshot({ path: `${outDir}/01-start.png` });

  // The track points change with the difficulty setting only.
  const hashStart = await trackHash();
  await click('Hard');
  check('Hard selected', await isSelected('Hard'));
  check('difficulty setting', (await settings()).difficulty === 'hard');
  const hashHard = await trackHash();
  check('track changes with difficulty', hashHard !== hashStart, `hard=${hashHard} medium=${hashStart}`);
  await page.screenshot({ path: `${outDir}/02-hard.png` });
  await click('100cc');
  check('100cc selected', await isSelected('100cc'));
  check('league setting', (await settings()).league === '100cc');
  check('track unchanged by league', (await trackHash()) === hashHard);
  await click('0.5G');
  check('0.5G selected', await isSelected('0.5G'));
  check('gravity setting', (await settings()).gravity === 0.5);
  check('track unchanged by gravity', (await trackHash()) === hashHard);
  await click('Medium');
  check('Medium selected', await isSelected('Medium'));
  check('track back with difficulty', (await trackHash()) === hashStart);

  // A click starts a new ride and the ride keys then move the bike.
  check('click starts a new ride', (await state()).distance === 0);
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(1400);
  await page.keyboard.up('ArrowUp');
  const ridden = await state();
  check('ride keys move the bike', ridden.distance > 0, `distance=${ridden.distance}`);
  check('selector during the ride', (await page.locator('#selector').isVisible()) === true);
  await page.screenshot({ path: `${outDir}/03-gas.png` });

  // The best distance keeps one value for each set of settings.
  const bestSet = ridden.best;
  check('best grows with the ride', bestSet > 0, `best=${bestSet}`);
  await click('175cc');
  check('best resets on league change', (await state()).best === 0);
  await click('1G');
  check('best resets on gravity change', (await state()).best === 0);
  await click('100cc');
  check('best resets with gravity only', (await state()).best === 0);
  await click('0.5G');
  const back = await state();
  check('best returns with the set', back.best >= bestSet, `best=${back.best} expected=${bestSet}`);

  // A crash shows Crashed, the new ride keeps the best and the selector stays.
  await click('175cc');
  await click('1G');
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(1200);
  await page.keyboard.up('ArrowUp');
  const bestCrashSet = (await state()).best;
  check('best grows before the crash', bestCrashSet > 0, `best=${bestCrashSet}`);

  // R starts a new ride; the wheelie from rest crashes into the head.
  await page.keyboard.press('KeyR');
  await page.waitForTimeout(400);
  check('R starts a new ride', (await state()).distance === 0);
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowLeft');
  let crashed = false;
  for (let i = 0; i < 30; i += 1) {
    await page.waitForTimeout(100);
    if ((await state()).message === 'Crashed') {
      crashed = true;
      break;
    }
  }
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.up('ArrowUp');
  check('crash shows the message', crashed);
  check('selector after the crash', (await page.locator('#selector').isVisible()) === true);
  await page.screenshot({ path: `${outDir}/04-crash.png` });

  // One second of physics after the crash, then the new ride on the same track.
  await page.waitForTimeout(1400);
  const after = await state();
  check('new ride after the crash', after.distance === 0 && after.message === null, JSON.stringify(after));
  check('best keeps after the crash', after.best >= bestCrashSet, `best=${after.best} expected=${bestCrashSet}`);
  await page.screenshot({ path: `${outDir}/05-after-crash.png` });
} finally {
  await browser.close();
  await server.close();
}

for (const error of errors) process.stderr.write(`page error: ${error}\n`);
for (const failure of failures) process.stderr.write(`check failed: ${failure}\n`);
process.stdout.write(
  `${errors.length + failures.length === 0 ? 'all checks passed' : `${errors.length + failures.length} failure(s)`}\n`,
);
process.exit(errors.length + failures.length ? 1 : 0);
