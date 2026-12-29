/** Story director: decides which beat plays next and applies what it changes. Pure logic. */
import type { Chapter, SaveGame, StoryBeat } from '../contracts/game';
import type { EventDef } from '../contracts/sim';

export type Trigger = NonNullable<StoryBeat['when']['trigger']>;

export const hasWon = (save: SaveGame, id: string) => (save.medals[id] ?? 0) > 0;

export function chapterWins(save: SaveGame, events: EventDef[], chapter: number): number {
  let n = 0;
  for (const e of events) if (e.chapter === chapter && !e.boss && hasWon(save, e.id)) n++;
  return n;
}

export function nextBeat(
  save: SaveGame,
  beats: StoryBeat[],
  events: EventDef[],
  trigger: Trigger,
  eventId?: string,
): StoryBeat | null {
  for (const b of beats) {
    if (save.beats.includes(b.id)) continue;
    const w = b.when;
    if (b.chapter > save.chapter) continue;
    // A post-event beat missed on the results screen (closed tab) plays later while roaming.
    const missed =
      trigger === 'roam' &&
      w.trigger === 'post-event' &&
      !!(w.eventId || w.wins) &&
      (!w.eventId || hasWon(save, w.eventId));
    if (!missed) {
      if ((w.trigger ?? 'roam') !== trigger) continue;
      if (w.eventId && w.eventId !== eventId) continue;
    }
    if (w.level && save.level < w.level) continue;
    if (w.beats?.some((id) => !save.beats.includes(id))) continue;
    if (w.wins?.some((id) => !hasWon(save, id))) continue;
    if (w.chapterWins && chapterWins(save, events, b.chapter) < w.chapterWins) continue;
    return b;
  }
  return null;
}

/** Events the player may start now. Boss duels need enough wins in their chapter. */
export function availableEvents(save: SaveGame, events: EventDef[], chapters: Chapter[], unlocked: string[]): string[] {
  const out: string[] = [];
  for (const e of events) {
    if ((e.chapter ?? 1) > save.chapter) continue;
    if (e.boss) {
      const c = chapters.find((x) => x.bossEvent === e.id);
      if (c && !unlocked.includes(e.id) && chapterWins(save, events, c.n) < c.winsNeeded) continue;
    } else if (save.level < e.unlockLevel && !unlocked.includes(e.id)) continue;
    out.push(e.id);
  }
  return out;
}

/** What the player should do next, in one sentence. Never empty. */
export function objectiveFor(
  save: SaveGame,
  events: EventDef[],
  chapters: Chapter[],
  beats: StoryBeat[],
  available: string[],
  bossName: (id: string) => string,
): { text: string; eventId?: string } {
  const c = chapters.find((x) => x.n === save.chapter);
  if (!c) return { text: 'The city is yours. Drive.' };
  const boss = events.find((e) => e.id === c.bossEvent);
  if (boss && hasWon(save, boss.id) && save.chapter < chapters.length) {
    // Something besides the boss still gates the next chapter.
    const gate = beats
      .filter((b) => b.effects?.some((e) => e.type === 'chapter' && e.chapter === save.chapter + 1))
      .flatMap((b) => b.when.wins ?? [])
      .find((id) => !hasWon(save, id));
    const e = events.find((x) => x.id === gate);
    if (e) return { text: `One more before the end: ${e.name}`, eventId: e.id };
    return { text: 'Keep driving. The crew will call.' };
  }
  if (boss && hasWon(save, boss.id))
    return { text: 'The city is yours. Beat your best times or find the last of the tapes.' };
  if (boss && available.includes(boss.id))
    return { text: `Call out ${bossName(c.boss)}: ${boss.name}`, eventId: boss.id };
  const lost = (id: string) => save.stats[`lost:${id}`] ?? 0;
  const pointsTo = (b: StoryBeat) => b.effects?.find((e) => e.type === 'objective');
  // The story sent the player somewhere: keep pointing there until it is done, or it has beaten them three times.
  for (let i = save.beats.length - 1; i >= 0; i--) {
    const beat = beats.find((b) => b.id === save.beats[i]);
    const goal = beat && pointsTo(beat);
    if (goal?.type !== 'objective' || !goal.eventId) continue;
    if (available.includes(goal.eventId) && !hasWon(save, goal.eventId) && lost(goal.eventId) < 3)
      return { text: goal.text, eventId: goal.eventId };
  }
  // Otherwise the easiest one left, saving events a later call will send them to, and ones that keep beating them.
  const later = new Set(
    beats.flatMap((b) => {
      const goal = !save.beats.includes(b.id) && pointsTo(b);
      return goal && goal.type === 'objective' && goal.eventId ? [goal.eventId] : [];
    }),
  );
  // Each three losses sends an event to the back of the queue, so the advice rotates.
  const rank = (e: EventDef) => (later.has(e.id) ? 100 : 0) + Math.floor(lost(e.id) / 3) + e.difficulty / 2;
  const left = c.winsNeeded - chapterWins(save, events, c.n);
  let best: EventDef | undefined;
  for (const e of events) {
    if (e.chapter !== c.n || e.boss || hasWon(save, e.id) || !available.includes(e.id)) continue;
    if (!best || rank(e) < rank(best)) best = e;
  }
  const n = `${left} more event${left === 1 ? '' : 's'}`;
  if (best) return { text: `Win ${n} to reach ${bossName(c.boss)}`, eventId: best.id };
  // Everything open here is won and the rest is locked: any other unwon event still pays rep.
  const other = events.find((e) => !e.boss && available.includes(e.id) && !hasWon(save, e.id));
  return other
    ? { text: `Earn rep to unlock more events: try ${other.name}`, eventId: other.id }
    : { text: 'Earn rep to unlock more events: replay any race' };
}
