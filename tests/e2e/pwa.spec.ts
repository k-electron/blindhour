import { expect, test } from '@playwright/test';
import { boot, screenOf, waitForGame, watchErrors } from './helpers';

test('installable, and reloads with no network', async ({ page, context }) => {
  await boot(page);

  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifest = await (await page.request.get(href!)).json();
  expect(manifest.name).toBe('Blindhour');
  expect(manifest.orientation).toBe('landscape');
  for (const size of ['192x192', '512x512']) {
    const icon = manifest.icons.find((i: { sizes: string }) => i.sizes === size);
    const response = await page.request.get(icon.src);
    expect(response.headers()['content-type'], icon.src).toBe('image/png');
  }

  // Active worker controlling the page means the precache finished.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 120_000 });
  await context.setOffline(true);
  const errors = watchErrors(page);
  await page.reload();
  await waitForGame(page);
  await expect.poll(() => screenOf(page)).toMatch(/^(boot|title)$/);
  expect(errors).toEqual([]);
});
