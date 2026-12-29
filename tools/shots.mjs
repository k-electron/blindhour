#!/usr/bin/env node
// Screenshot the running game through its ?debug handle (shape: tests/e2e/helpers.ts).
//   node tools/shots.mjs --url http://127.0.0.1:4173 --out /tmp/shots --at 0,0,1.57 --at 200,-300,0 \
//     --time blindhour --weather rain --size 1280x720 --screen drive
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';

const { values: opt } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://127.0.0.1:4173' },
    out: { type: 'string', default: 'shots' },
    at: { type: 'string', multiple: true }, // x,z,heading(radians)
    time: { type: 'string' }, // dusk | blindhour | dawn
    weather: { type: 'string' }, // clear | rain | fog
    size: { type: 'string', default: '1280x720' },
    screen: { type: 'string', default: 'drive' },
    quality: { type: 'string', default: 'medium' },
    settle: { type: 'string', default: '1' }, // sim seconds before each shot
    wait: { type: 'string', default: '1500' }, // real ms for rendering to catch up
    help: { type: 'boolean', short: 'h' },
  },
});

if (opt.help) {
  console.log(
    'shots.mjs [--url U] [--out DIR] [--at x,z,heading]... [--time T] [--weather W] [--size WxH]\n' +
      '          [--screen drive|title|map|garage|...] [--quality low|medium|high|ultra] [--settle S] [--wait MS]',
  );
  process.exit(0);
}

const fail = (message) => {
  console.error(message);
  process.exit(2);
};
const size = /^(\d+)x(\d+)$/.exec(opt.size) ?? fail(`bad --size ${opt.size}`);
const places = (opt.at ?? []).map((s) => {
  const p = s.split(',').map(Number);
  return p.length === 3 && p.every(Number.isFinite) ? p : fail(`bad --at ${s}, expected x,z,heading`);
});

const url = new URL(opt.url);
url.searchParams.set('debug', '');
mkdirSync(opt.out, { recursive: true });

const browser = await chromium.launch({
  channel: 'chromium',
  args: [
    '--enable-unsafe-webgpu',
    '--enable-features=Vulkan',
    '--use-webgpu-adapter=swiftshader',
    '--use-angle=vulkan',
    '--use-vulkan=swiftshader',
  ],
});
try {
  const page = await browser.newPage({ viewport: { width: Number(size[1]), height: Number(size[2]) } });
  page.setDefaultTimeout(180_000);
  page.on('pageerror', (e) => console.error(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && console.error(`console: ${m.text()}`));
  await page.addInitScript((quality) => {
    localStorage.setItem('blindhour.settings', JSON.stringify({ quality, tips: false }));
  }, opt.quality);
  await page.goto(url.href);
  await page.waitForFunction(() => window.__game?.ready);
  await page.evaluate(() => window.__game.ready);

  const screen = () => page.evaluate(() => window.__game.screen());
  if (opt.screen !== 'title') {
    await page.evaluate(() => window.__game.actions.newGame('Shots'));
    for (let i = 0; (await screen()) !== 'drive'; i++) {
      if (i === 60) throw new Error(`stuck on screen '${await screen()}'`);
      await page.evaluate(() => window.__game.screen() === 'cutscene' && window.__game.actions.skipCutscene());
      await page.waitForTimeout(500);
    }
    if (opt.screen !== 'drive') await page.evaluate((s) => window.__game.actions.go(s), opt.screen);
  }

  if (opt.time || opt.weather) {
    await page.evaluate(([t, w]) => window.__game.atmosphere(t, w), [opt.time ?? 'blindhour', opt.weather ?? 'clear']);
  }

  for (const place of places.length ? places : [null]) {
    if (place) await page.evaluate(([x, z, h]) => window.__game.place(x, z, h), place);
    if (opt.screen === 'drive') await page.evaluate((s) => window.__game.tick(s), Number(opt.settle));
    await page.waitForTimeout(Number(opt.wait));
    const name = [opt.screen, opt.time, opt.weather, place?.join('_'), opt.size].filter(Boolean).join('-');
    const file = resolve(opt.out, `${name}.png`);
    await page.screenshot({ path: file });
    console.log(file, JSON.stringify(await page.evaluate(() => window.__game.stats())));
  }
} finally {
  await browser.close();
}
