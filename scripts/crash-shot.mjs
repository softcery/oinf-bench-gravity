// Crash screenshot: holds the ride keys, polls the canvas for the Crashed message and
// saves the PNG the moment the message shows. A long ride diverges between engines, so the
// crash time is not predicted; the message is watched live. Usage: node scripts/crash-shot.mjs OUT.png [holdMs=240000]
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const [out = '/tmp/crash.png', holdMs = '240000'] = process.argv.slice(2);
const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await page.waitForTimeout(300);
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowLeft');
  const deadline = Date.now() + Number(holdMs);
  let shown = false;
  while (Date.now() < deadline && !shown) {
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
        // The message is black; the dark green band line reads (0, 99, 0) and must not count.
        if (max < 100 && max - min < 40) count++;
      }
      return count;
    });
    if (dark > 30) shown = true;
  }
  await page.keyboard.up('ArrowUp');
  await page.keyboard.up('ArrowLeft');
  await page.screenshot({ path: out });
  if (!shown) process.stderr.write('no crash message within the hold\n');
  for (const error of errors) process.stderr.write(`page error: ${error}\n`);
  process.stdout.write(`${out}\n`);
  process.exit(shown && errors.length === 0 ? 0 : 1);
} finally {
  await browser.close();
  await server.close();
}
