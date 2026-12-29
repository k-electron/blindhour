import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { boot, type DebugWindow, screenOf, watchErrors } from './helpers';

/** The CSP Render will send, so a violation shows up here and not only in production. */
const csp = /name: Content-Security-Policy\s+value: "([^"]+)"/.exec(readFileSync('render.yaml', 'utf8'))?.[1];

test('boots to the title screen with no errors', { tag: '@touch' }, async ({ page }) => {
  expect(csp, 'CSP found in render.yaml').toBeTruthy();
  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp! } });
    },
  );
  const errors = watchErrors(page);
  await boot(page);
  if ((await screenOf(page)) === 'boot') await page.keyboard.press('Enter');
  await expect.poll(() => screenOf(page)).toBe('title');
  await expect(page.getByRole('button', { name: /new (game|career)/i })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as DebugWindow).__game.stats().calls))
    .toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
