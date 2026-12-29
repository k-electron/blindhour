import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 4173);

/** Phones in landscape (CSS px). Scale factor 1: software rendering is slow and layout does not depend on it. */
const phone = (width: number, height: number) => ({
  grep: /@touch|@phone/,
  use: { viewport: { width, height }, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
});

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  reporter: 'list',
  workers: Math.min(2, Number(process.env.E2E_WORKERS ?? 2)),
  // Headless Chrome here renders in software: generous limits, no fps assumptions.
  timeout: 300_000,
  expect: { timeout: 60_000 },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: 'chromium',
    launchOptions: {
      args: [
        '--enable-unsafe-webgpu',
        '--enable-features=Vulkan',
        '--use-webgpu-adapter=swiftshader',
        // without these two the software WebGPU device is destroyed right after it is created
        '--use-angle=vulkan',
        '--use-vulkan=swiftshader',
      ],
    },
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', grepInvert: /@phone/, use: { viewport: { width: 1440, height: 900 } } },
    { name: 'iphone-17-pro', ...phone(874, 402) },
    { name: 'galaxy-s25', ...phone(780, 360) },
    { name: 'pixel-10-pro-xl', ...phone(1005, 445) },
  ],
  webServer: {
    command: `pnpm build && pnpm preview --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
