/**
 * Levels, money and payouts.
 *
 * The game applies the time of day on top of `medalPayout`:
 * Dusk pays cash x1.5 and rep x0.5, banked at once.
 * Blindhour pays cash x1 and rep x `nightMultiplier`, at risk until a garage.
 */
import type { EventDef } from '../contracts/sim';
import { clamp } from '../core/math';

export const MAX_LEVEL = 30;
export const START_CASH = 2500;

/** Total banked rep needed to hold `level`. Level 1 is free. */
export function repForLevel(level: number): number {
  const n = clamp(Math.floor(level), 1, MAX_LEVEL) - 1;
  // Past level 11 each step grows faster, so the cap arrives in the last chapter and not halfway.
  const late = Math.max(0, n - 10);
  return Math.round((200 * n + 30 * n * n + 50 * late * late) / 50) * 50;
}

export function levelForRep(rep: number): number {
  let level = 1;
  while (level < MAX_LEVEL && rep >= repForLevel(level + 1)) level++;
  return level;
}

/** Rep multiplier for a night that has gone `minutesSinceLastBank` without reaching a garage. */
export function nightMultiplier(minutesSinceLastBank: number): number {
  return 1 + 2 * clamp(minutesSinceLastBank / 18, 0, 1);
}

/** Share of the listed reward for no medal, bronze, silver and gold. */
const MEDAL_SHARE = [0, 0.45, 0.65, 1] as const;

export function medalPayout(def: EventDef, medal: 0 | 1 | 2 | 3): { cash: number; rep: number } {
  const share = MEDAL_SHARE[medal];
  return { cash: Math.round(def.cash * share), rep: Math.round(def.rep * share) };
}
