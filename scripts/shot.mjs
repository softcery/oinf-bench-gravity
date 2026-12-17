// Screenshot of the game in the swarm image: starts the Vite dev server, opens the page in Chromium, holds keys, saves a PNG.
// Usage: node scripts/shot.mjs OUT.png [waitMs=1000] [Key:holdMs ...]   Example: node scripts/shot.mjs gas.png 500 Enter:100 ArrowUp:2000
// A hold whose ms ends in ! stays held while the shot runs, so a pose shows at full strength: ArrowUp:2000!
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
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await page.waitForTimeout(Number(wait));
  for (const hold of holds) {
    const [key, msRaw = '100'] = hold.split(':');
    const keep = msRaw.endsWith('!');
    await page.keyboard.down(key);
    await page.waitForTimeout(Number(keep ? msRaw.slice(0, -1) : msRaw));
    if (!keep) await page.keyboard.up(key);
  }
  await page.screenshot({ path: out });
} finally {
  await browser.close();
  await server.close();
}
for (const error of errors) process.stderr.write(`page error: ${error}\n`);
process.stdout.write(`${out}\n`);
process.exit(errors.length ? 1 : 0);
