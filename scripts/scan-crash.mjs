// Temporary: scan browser rides for a crash. Four pages, four key policies, one server.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5173/';

const policies = [
  { name: 'gas', keys: ['ArrowUp'] },
  { name: 'gas+back', keys: ['ArrowUp', 'ArrowLeft'] },
  { name: 'gas+fwd', keys: ['ArrowUp', 'ArrowRight'] },
  { name: 'pulse-back', keys: ['ArrowUp'], pulse: 'ArrowLeft' },
];

const capMs = Number(process.argv[2] ?? '300000');
const start = Date.now();
const pages = [];
for (const policy of policies) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => console.log(`${policy.name}: page error ${error.message}`));
  await page.goto(url);
  await page.waitForTimeout(200);
  for (const key of policy.keys) await page.keyboard.down(key);
  pages.push({ policy, page, shown: false, shot: false });
}

const darkOf = (page) =>
  page.evaluate(() => {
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

while (Date.now() - start < capMs) {
  await new Promise((r) => setTimeout(r, 150));
  if (Date.now() - start > capMs) break;
  for (let i = 0; i < pages.length; i++) {
    const entry = pages[i];
    if (!entry || entry.shot) continue;
    const dark = await darkOf(entry.page);
    if (dark > 30 && !entry.shot) {
      entry.shot = true;
      const out = `/tmp/scan-${entry.policy.name.replace('+', '-').replace('-', '_')}.png`;
      await entry.page.screenshot({ path: out });
      console.log(`${entry.policy.name}: CRASH SHOWN at ${((Date.now() - start) / 1000).toFixed(1)}s -> ${out}`);
    }
  }
  // pulse-back: toggle the pulse key every 800 ms on / 400 ms off
  const pulse = pages.find((p) => p.policy.pulse && !p.shot);
  if (pulse && Date.now() - start > (pulse.nextToggle ?? 0)) {
    const on = (Date.now() - start) % 1200 < 800;
    await (on ? pulse.page.keyboard.down(pulse.policy.pulse) : pulse.page.keyboard.up(pulse.policy.pulse));
    pulse.nextToggle = Date.now() + 400;
  }
  if (pages.every((p) => p.shot)) break;
}
for (const entry of pages) {
  if (!entry.shot) console.log(`${entry.policy.name}: no crash`);
  await entry.page.close();
}
await browser.close();
await server.close();
