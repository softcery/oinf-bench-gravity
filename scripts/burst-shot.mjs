// Temporary: holds the ride keys and saves a screenshot at each time in a list.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const [outPrefix = '/tmp/burst', ...timesMs] = process.argv.slice(2);
const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
await page.waitForTimeout(300);
await page.keyboard.down('ArrowUp');
await page.keyboard.down('ArrowLeft');
const start = Date.now();
for (const ms of timesMs) {
  const wait = Number(ms) - (Date.now() - start);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  await page.screenshot({ path: `${outPrefix}-${ms}.png` });
  console.log(`${outPrefix}-${ms}.png`);
}
await browser.close();
await server.close();
