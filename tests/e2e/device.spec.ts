import { type CDPSession, expect, type Page, test } from '@playwright/test';
import { boot, carOf, type DebugWindow, reachDrive, turned, watchErrors } from './helpers';

test('portrait pauses behind the gate and landscape resumes', { tag: '@touch' }, async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await reachDrive(page);
  const landscape = page.viewportSize()!;
  const gate = page
    .locator('[data-orientation-gate]')
    .or(page.getByText(/rotate|landscape|widen|wider|stretch/i))
    .first();

  await page.setViewportSize({ width: landscape.height, height: landscape.width });
  await expect(gate).toBeVisible();
  const paused = (await carOf(page)).time;
  await page.waitForTimeout(1500);
  expect((await carOf(page)).time).toBe(paused);

  await page.setViewportSize(landscape);
  await expect(gate).toBeHidden();
  await expect.poll(async () => (await carOf(page)).time).toBeGreaterThan(paused + 0.2);
  expect(errors).toEqual([]);
});

/** 1 when the picture has the shape of the canvas it is shown on; 2 means twice as wide as it should be. */
const stretch = (page: Page) =>
  page.evaluate(() => {
    const box = document.getElementById('view')!.getBoundingClientRect();
    return box.width / box.height / (window as unknown as DebugWindow).__game.stats().aspect;
  });

test('the picture is never stretched: title, driving, garage, after turning the phone', { tag: '@touch' }, async ({
  page,
}) => {
  await boot(page);
  await expect.poll(() => stretch(page)).toBeCloseTo(1, 1);
  await reachDrive(page);
  await expect.poll(() => stretch(page)).toBeCloseTo(1, 1);
  await page.evaluate(() => (window as unknown as DebugWindow).__game.actions.go('garage'));
  await page.waitForTimeout(1500);
  await expect.poll(() => stretch(page)).toBeCloseTo(1, 1);
  await page.evaluate(() => (window as unknown as DebugWindow).__game.actions.go('drive'));
  await page.waitForTimeout(1500);
  await expect.poll(() => stretch(page)).toBeCloseTo(1, 1);
  const { width, height } = page.viewportSize()!;
  await page.setViewportSize({ width: height, height: width });
  await page.waitForTimeout(700);
  await page.setViewportSize({ width, height: Math.round(height * 0.82) });
  await expect.poll(() => stretch(page)).toBeCloseTo(1, 1);
});

async function centre(page: Page, control: string): Promise<{ x: number; y: number }> {
  const target = page.locator(`[data-touch="${control}"]`);
  await expect(target).toBeInViewport();
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Playwright only taps; holding and multi-finger need the protocol. */
const touch = (cdp: CDPSession, type: 'touchStart' | 'touchEnd', points: Array<{ x: number; y: number }>) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, id) => ({ ...p, id })) });

test('touch controls accelerate and steer', { tag: '@phone' }, async ({ page, context }) => {
  const errors = watchErrors(page);
  await boot(page);
  await reachDrive(page);
  await page.evaluate(() =>
    (window as unknown as DebugWindow).__game.actions.updateSettings({ autoThrottle: false, touchSteer: 'buttons' }),
  );
  const cdp = await context.newCDPSession(page);
  const throttle = await centre(page, 'throttle');
  const right = await centre(page, 'right');

  await touch(cdp, 'touchStart', [throttle]);
  await expect.poll(async () => (await carOf(page)).speed).toBeGreaterThan(8);
  const { heading } = await carOf(page);
  await touch(cdp, 'touchStart', [throttle, right]);
  await expect.poll(async () => turned(heading, (await carOf(page)).heading)).toBeLessThan(-0.1);
  await touch(cdp, 'touchEnd', []);
  expect(errors).toEqual([]);
});
