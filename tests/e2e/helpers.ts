/*
 * What the e2e suite and tools/shots.mjs expect from the game. src/game provides it.
 *
 * When the URL has `?debug`, set `window.__game` as early as possible:
 *
 *   window.__game = {
 *     ready: Promise<void>,             // resolves once loaded: renderer up, screen past 'boot'
 *     screen(): Screen,                 // current UI screen
 *     get hud(): HudState,
 *     get sim(): SimWorld,              // live getter (never a stale sim); valid once screen is 'drive'
 *     actions: GameActions,
 *     stats(): ReturnType<GameRenderer['stats']>,
 *     events(): EventDef[],             // events the player may start right now
 *     save(): SaveGame | null,          // current in-memory save
 *     tick(seconds): void,              // run fixed sim steps now, without rendering, with the current
 *                                       // input/autopilot, through the same SimEvent handling as a frame
 *                                       // (so finishing, payout, story and screen changes happen)
 *     autopilot(on): void,              // drive the player along the event route; good for top 3 on easy
 *     place(x, z, heading): void,       // teleport the player onto the ground there, at rest
 *     atmosphere(time, weather): void,  // force time of day and weather, instantly
 *   }
 *
 * Game behaviour relied on:
 * - Title has a button named "New game" (or "New career"), and "Continue" when a save exists.
 * - 'newgame' has an optional textbox for the name and a button named Start / Begin / Confirm / Drive.
 * - Buttons are real <button>s: focusable, Enter and tap activate them.
 * - Escape skips a cutscene (on touch a "Skip" button). Any key or tap leaves 'boot' if it waits for one.
 * - 'prerace' (if used) has a button named Start / Race / Go.
 * - Keyboard: ArrowUp throttle, ArrowRight steer right.
 * - Touch controls carry data-touch="throttle" | "brake" | "left" | "right".
 * - The portrait gate has data-orientation-gate, or text mentioning rotate / landscape / widen / stretch.
 *   Sim time stands still while it shows and runs again, with no extra input, once it goes.
 * - A new game is saved immediately; a payout is saved before the results screen shows.
 */
import { expect, type Page } from '@playwright/test';
import type { GameActions, HudState, SaveGame, Screen, TimeOfDay, Weather } from '../../src/contracts/game';
import type { GameRenderer } from '../../src/contracts/render';
import type { EventDef, SimWorld } from '../../src/contracts/sim';

export interface GameDebug {
  ready: Promise<void>;
  screen(): Screen;
  readonly hud: HudState;
  readonly sim: SimWorld;
  actions: GameActions;
  stats(): ReturnType<GameRenderer['stats']>;
  events(): EventDef[];
  save(): SaveGame | null;
  tick(seconds: number): void;
  autopilot(on: boolean): void;
  place(x: number, z: number, heading: number): void;
  atmosphere(time: TimeOfDay, weather: Weather): void;
}

export type DebugWindow = Window & { __game: GameDebug };

/** Console errors and uncaught exceptions. Call before boot(). */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()} ${m.location().url}`);
  });
  return errors;
}

export const screenOf = (page: Page) => page.evaluate(() => (window as unknown as DebugWindow).__game.screen());

/** Snapshot of the player car and sim clock. */
export const carOf = (page: Page) =>
  page.evaluate(() => {
    const { sim } = (window as unknown as DebugWindow).__game;
    const c = sim.player.car;
    return { x: c.x, z: c.z, heading: c.heading, speed: c.speed, time: sim.time };
  });

/** Signed angle from a to b in (-PI, PI]. Negative is a right turn. */
export const turned = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

export async function waitForGame(page: Page): Promise<void> {
  await page.waitForFunction(() => 'ready' in ((window as { __game?: object }).__game ?? {}), undefined, {
    timeout: 120_000,
  });
  await page.evaluate(() => (window as unknown as DebugWindow).__game.ready);
}

export async function boot(page: Page): Promise<void> {
  // Lowest quality unless the test already saved its own settings.
  await page.addInitScript(() => {
    if (!localStorage.getItem('blindhour.settings')) {
      localStorage.setItem('blindhour.settings', JSON.stringify({ quality: 'low' }));
    }
  });
  await page.goto('/?debug');
  await waitForGame(page);
}

const isTouch = (page: Page) => page.evaluate(() => navigator.maxTouchPoints > 0);

/** Press a button the way the player would: tap on touch screens, focus + Enter otherwise. */
export async function activate(page: Page, name: RegExp): Promise<void> {
  const button = page.getByRole('button', { name }).first();
  if (await isTouch(page)) {
    await button.tap();
  } else {
    await button.focus();
    await page.keyboard.press('Enter');
  }
}

async function skipCutscene(page: Page): Promise<void> {
  const skip = page.getByRole('button', { name: /skip/i }).first();
  if ((await isTouch(page)) && (await skip.isVisible())) await skip.tap();
  else await page.keyboard.press('Escape');
}

/** Walk the menus with real input until the player is driving. */
export async function reachDrive(page: Page, from: 'new' | 'continue' = 'new', name = 'Tester'): Promise<void> {
  const title = from === 'new' ? /new (game|career)/i : /continue/i;
  await expect
    .poll(
      async () => {
        const screen = await screenOf(page);
        if (screen === 'boot') await page.keyboard.press('Enter');
        else if (screen === 'title') await activate(page, title);
        else if (screen === 'newgame') {
          const box = page.getByRole('textbox').first();
          if (await box.isVisible()) await box.fill(name);
          await activate(page, /^\W*(start|begin|confirm|drive)\b/i);
        } else if (screen === 'cutscene') await skipCutscene(page);
        return screen;
      },
      { timeout: 120_000, intervals: [750], message: `reach 'drive' via ${from} game` },
    )
    .toBe('drive');
}

/** Start an event and get through any briefing until it is running. */
export async function enterEvent(page: Page, id: string): Promise<void> {
  await page.evaluate((id) => (window as unknown as DebugWindow).__game.actions.startEvent(id), id);
  await expect
    .poll(
      async () => {
        const screen = await screenOf(page);
        if (screen === 'prerace') await activate(page, /^\W*(start|race|go)\b/i);
        else if (screen === 'cutscene') await skipCutscene(page);
        const run = await page.evaluate(() => (window as unknown as DebugWindow).__game.sim.run?.def.id ?? null);
        return `${screen}:${run}`;
      },
      { intervals: [750] },
    )
    .toBe(`drive:${id}`);
}
