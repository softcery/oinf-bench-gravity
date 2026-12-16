// Screenshot of the game in the swarm image: starts the Vite dev server, opens the page in Chromium, holds keys, saves a PNG.
// Usage: node scripts/shot.mjs OUT.png [waitMs=1000] [Key:holdMs ...]   Example: node scripts/shot.mjs gas.png 500 Enter:100 ArrowUp:2000
// Key+Key:holdMs holds keys together. -:waitMs waits with no key. A trailing ! keeps the keys down for the shot.
// @Text clicks the selector button with that text, e.g. @325cc @0.5G. =N sets the difficulty slider to N, e.g. =80.
// SHOT_ZOOM=n renders at n device pixels per CSS pixel and keeps the centre 1/n of the page.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const [out, wait = '1000', ...holds] = process.argv.slice(2);
if (!out) {
  process.stderr.write('usage: node scripts/shot.mjs OUT.png [waitMs] [Key:holdMs ...]\n');
  process.exit(1);
}

const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
const errors = [];
try {
  const zoom = Number(process.env.SHOT_ZOOM ?? 1);
  const viewport = { width: 960, height: 540 };
  const page = await browser.newPage({ viewport, deviceScaleFactor: zoom });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await page.waitForTimeout(Number(wait));
  for (const hold of holds) {
    if (hold.startsWith('=')) {
      const slider = page.locator('#selector input[type=range]');
      await slider.fill(hold.slice(1));
      await slider.blur();
      continue;
    }
    if (hold.startsWith('@')) {
      await page.getByRole('button', { name: hold.slice(1), exact: true }).click();
      continue;
    }
    const [combo = '', time = '100'] = hold.split(':');
    const keep = time.endsWith('!');
    const keys = combo === '-' ? [] : combo.split('+');
    for (const key of keys) await page.keyboard.down(key);
    await page.waitForTimeout(Number(keep ? time.slice(0, -1) : time));
    if (!keep) for (const key of keys) await page.keyboard.up(key);
  }
  const width = viewport.width / zoom;
  const height = viewport.height / zoom;
  const clip = { x: (viewport.width - width) / 2, y: (viewport.height - height) / 2, width, height };
  await page.screenshot({ path: out, clip });
} finally {
  await browser.close();
  await server.close();
}
for (const error of errors) process.stderr.write(`page error: ${error}\n`);
process.stdout.write(`${out}\n`);
process.exit(errors.length ? 1 : 0);
