// Acceptance run of the render and shell tasks: drives the ride keys, saves a
// screenshot of each scene and fails on any page error.
// Usage: node scripts/render-check.mjs [outDir]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const outDir = process.argv[2] ?? '.cache/render-check';
mkdirSync(outDir, { recursive: true });

const server = await createServer({ logLevel: 'error', server: { port: 0 } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium-browser' });
const errors = [];

try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5173/');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${outDir}/01-rest.png` });

  // Lean forward and lean back hold the rider pose over the ground.
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${outDir}/06-lean-forward.png` });
  await page.keyboard.up('ArrowRight');

  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${outDir}/07-lean-back.png` });
  await page.keyboard.up('ArrowLeft');

  // Gas with lean back from rest: wheelie into the head crash near 1.2 s.
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 6; i += 1) {
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${outDir}/02-flight-${i}.png` });
  }
  await page.keyboard.up('ArrowUp');
  await page.keyboard.up('ArrowLeft');

  // One second of physics after the crash, then the new ride.
  await page.waitForTimeout(1300);
  await page.screenshot({ path: `${outDir}/03-new-ride.png` });

  // Gas on the new ride: distance grows, best stays.
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(1600);
  await page.screenshot({ path: `${outDir}/04-gas.png` });
  await page.keyboard.up('ArrowUp');

  // R starts a new ride at each moment.
  await page.keyboard.press('KeyR');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${outDir}/05-r-restart.png` });
} finally {
  await browser.close();
  await server.close();
}

for (const error of errors) process.stderr.write(`page error: ${error}\n`);
process.stdout.write(`${errors.length === 0 ? 'no page errors' : `${errors.length} page error(s)`}\n`);
process.exit(errors.length ? 1 : 0);
