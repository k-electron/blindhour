import { expect, type Page, test } from '@playwright/test';
import { boot, type DebugWindow, reachDrive, screenOf, watchErrors } from './helpers';

const cashOf = (page: Page) => page.evaluate(() => (window as unknown as DebugWindow).__game.save()?.cash ?? -1);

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
