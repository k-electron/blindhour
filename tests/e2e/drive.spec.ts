import { expect, test } from '@playwright/test';
import { boot, carOf, reachDrive, turned, watchErrors } from './helpers';

test('new game by keyboard, throttle moves the car and right steers right', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await reachDrive(page);

  const start = await carOf(page);
  await page.keyboard.down('ArrowUp');
  await expect.poll(async () => (await carOf(page)).speed).toBeGreaterThan(8);
  const rolling = await carOf(page);
  expect(Math.hypot(rolling.x - start.x, rolling.z - start.z)).toBeGreaterThan(3);

  await page.keyboard.down('ArrowRight');
  // Heading decreases when turning right (see contracts/world.ts).
  await expect.poll(async () => turned(rolling.heading, (await carOf(page)).heading)).toBeLessThan(-0.15);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.up('ArrowUp');
  expect(errors).toEqual([]);
});
