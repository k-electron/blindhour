import { defineConfig } from 'vitest/config';

/** Long playthroughs. Local only, never in CI. */
export default defineConfig({ test: { include: ['tests/play/**/*.test.ts'], environment: 'node' } });
