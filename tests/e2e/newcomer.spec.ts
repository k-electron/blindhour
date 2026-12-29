import { expect, type Page, test } from '@playwright/test';
import { boot, type DebugWindow, enterEvent, reachDrive, screenOf, turned, watchErrors } from './helpers';

const cashOf = (page: Page) => page.evaluate(() => (window as unknown as DebugWindow).__game.save()?.cash ?? -1);

/** A sprint or circuit open in a new game, easiest first. */
const firstRace = (page: Page) =>
  page.evaluate(() => {
    const races = (window as unknown as DebugWindow).__game
      .events()
      .filter((e) => !e.boss && (e.type === 'sprint' || e.type === 'circuit'));
    return races.sort((a, b) => a.heat - b.heat || a.difficulty - b.difficulty)[0]!.id;
  });

test('a new driver is shown the way to the first event without opening the map', { tag: '@touch' }, async ({
  page,
}) => {
  const errors = watchErrors(page);
  await boot(page);
  await reachDrive(page);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as DebugWindow).__game.hud.gps.length))
    .toBeGreaterThan(3);
  expect(errors).toEqual([]);
});

test('nothing on the phone HUD covers the car or the road ahead', { tag: '@phone' }, async ({ page }) => {
  await boot(page);
  await reachDrive(page);
  await expect(page.locator('.tutorial')).toBeVisible();
  const { width, height } = page.viewportSize()!;
  // The middle of the screen, where the chase camera keeps the car and the road in front of it.
  const clear = { left: width * 0.3, right: width * 0.7, top: height * 0.32, bottom: height * 0.82 };
  for (const part of await page.locator('.hud :is(.mapbox, .speedo, .topmid > *, .pad, .sysbar)').all()) {
    const box = await part.boundingBox();
    if (!box?.width || !box.height) continue;
    const overlaps =
      box.x < clear.right && box.x + box.width > clear.left && box.y < clear.bottom && box.y + box.height > clear.top;
    expect(overlaps, `${await part.getAttribute('class')} at ${JSON.stringify(box)}`).toBe(false);
  }
});

test('a part is bought with the Buy button, not by tapping its row', { tag: '@phone' }, async ({ page }) => {
  await boot(page);
  await reachDrive(page);
  await page.evaluate(() => (window as unknown as DebugWindow).__game.actions.go('garage'));
  const cash = await cashOf(page);
  await page.getByRole('button', { name: /^engine, level 0/i }).tap();
  expect(await cashOf(page)).toBe(cash);
  await page.getByRole('button', { name: /^buy engine/i }).tap();
  await expect.poll(() => cashOf(page)).toBeLessThan(cash);
  await expect(page.getByRole('button', { name: /drive out/i })).toBeInViewport();
});

test('a thumb still down when a menu appears presses nothing in it', { tag: '@phone' }, async ({ page, context }) => {
  await boot(page);
  await reachDrive(page);
  const go = (screen: 'pause' | 'drive') =>
    page.evaluate((s) => (window as unknown as DebugWindow).__game.actions.go(s), screen);
  // Find where a menu button will appear, then hold a finger on that spot while driving.
  await go('pause');
  const box = (await page.getByRole('button', { name: /quit to title/i }).boundingBox())!;
  await go('drive');
  const cdp = await context.newCDPSession(page);
  const point = { x: box.x + 40, y: box.y + box.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await go('pause');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(500);
  expect(await screenOf(page)).toBe('pause');
});

test('the race corner call points the way the road actually turns', async ({ page }) => {
  await boot(page);
  await reachDrive(page);
  await enterEvent(page, await firstRace(page));
  await page.evaluate(() => (window as unknown as DebugWindow).__game.autopilot(true));
  // The HUD is written by real frames, so steer the fast-forward by the sim and then read the screen.
  const before = await page.evaluate(() => {
    const game = (window as unknown as DebugWindow).__game;
    const run = game.sim.run!;
    const ahead = () => run.turns.find((t) => t.s - run.routeS > 30 && t.s - run.routeS < 120);
    for (let i = 0; i < 1200 && !ahead(); i++) game.tick(0.25);
    return { heading: game.sim.player.car.heading, apex: ahead()!.s };
  });
  await expect(page.locator('.turn')).toBeVisible();
  const dir = await page.locator('.turn').getAttribute('data-dir');
  const heading = await page.evaluate((apex) => {
    const game = (window as unknown as DebugWindow).__game;
    for (let i = 0; i < 400 && game.sim.run!.routeS < apex + 35; i++) game.tick(0.25);
    return game.sim.player.car.heading;
  }, before.apex);
  // Heading decreases when turning right (see contracts/world.ts).
  expect(dir).toBe(turned(before.heading, heading) < 0 ? 'right' : 'left');
});
