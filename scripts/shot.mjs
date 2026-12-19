// Screenshot of the game in the swarm image: starts the Vite dev server, opens the page in Chromium, holds keys, clicks
// selector levels, saves a PNG.
// Usage: node scripts/shot.mjs OUT.png [waitMs=1000] [Key:holdMs | Click:label:waitMs | Down:key:waitMs | Up:key:waitMs ...]
// Example: node scripts/shot.mjs gas.png 500 Enter:100 ArrowUp:2000 Click:Hard:200 Down:ArrowUp:500
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const [out, wait = '1000', ...holds] = process.argv.slice(2);
if (!out) {
  process.stderr.write(
    'usage: node scripts/shot.mjs OUT.png [waitMs] [Key:holdMs | Click:label:waitMs | Down:key:waitMs | Up:key:waitMs ...]\n',
  );
  process.exit(1);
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
  await page.waitForTimeout(Number(wait));
  for (const hold of holds) {
    const [key, arg = '100', ms = '100'] = hold.split(':');
    if (key === 'Click') {
      await page.click(`text="${arg}"`);
      await page.waitForTimeout(Number(ms));
      continue;
    }
    if (key === 'Slide') {
      // Slide:<0..1>:<waitMs> moves the difficulty slider and restarts the ride.
      await page.$eval(
        'input[type=range]',
        (el, v) => {
          el.value = v;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        },
        arg,
      );
      await page.waitForTimeout(Number(ms));
      continue;
    }
    if (key === 'Down') {
      await page.keyboard.down(arg);
      await page.waitForTimeout(Number(ms));
      continue;
    }
    if (key === 'Up') {
      await page.keyboard.up(arg);
      await page.waitForTimeout(Number(ms));
      continue;
    }
    await page.keyboard.down(key);
    await page.waitForTimeout(Number(arg));
    await page.keyboard.up(key);
  }
  await page.screenshot({ path: out });
} finally {
  await browser.close();
  await server.close();
}
for (const error of errors) process.stderr.write(`page error: ${error}\n`);
process.stdout.write(`${out}\n`);
process.exit(errors.length ? 1 : 0);
