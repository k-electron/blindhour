import { expect, type Page, test } from '@playwright/test';
import { boot, type DebugWindow, enterEvent, reachDrive, waitForGame, watchErrors } from './helpers';

const cashOf = (page: Page) => page.evaluate(() => (window as unknown as DebugWindow).__game.save()?.cash ?? -1);

test('finishing a race pays out and the money survives a reload', async ({ page }) => {
  const errors = watchErrors(page);
  await boot(page);
  await reachDrive(page);

  const id = await page.evaluate(() => {
    const game = (window as unknown as DebugWindow).__game;
    game.actions.updateSettings({ difficulty: 'easy' });
    const races = game.events().filter((e) => !e.boss && (e.type === 'sprint' || e.type === 'circuit'));
    races.sort((a, b) => a.heat - b.heat || a.difficulty - b.difficulty);
    return races[0]?.id ?? null;
  });
  expect(id, 'a sprint or circuit is open in a new game').not.toBeNull();

  const before = await cashOf(page);
  await enterEvent(page, id!);
  await page.evaluate(() => (window as unknown as DebugWindow).__game.autopilot(true));

  // Fast-forward in slices, up to 15 simulated minutes.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const game = (window as unknown as DebugWindow).__game;
          if (game.screen() !== 'results' && !game.sim.run?.result) game.tick(10);
          return game.screen() === 'results' || !!game.sim.run?.result;
        }),
      { timeout: 180_000, intervals: [50], message: 'event finishes' },
    )
    .toBe(true);
  await expect.poll(() => cashOf(page), { message: 'payout' }).toBeGreaterThan(before);
  const paid = await cashOf(page);

  await page.reload();
  await waitForGame(page);
  await reachDrive(page, 'continue');
  expect(await cashOf(page)).toBeGreaterThanOrEqual(paid);
  expect(await page.evaluate(() => (window as unknown as DebugWindow).__game.save()?.playerName)).toBe('Tester');
  expect(errors).toEqual([]);
});
