/** Referential integrity: a broken id, road or story condition would strand or silence a player. */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { CARS, RIVALS } from '../../src/content/cars';
import { CODEX, TIPS, TUTORIAL } from '../../src/content/codex';
import { EVENTS, eventById, GHOST_SOURCES } from '../../src/content/events';
import { levelForRep, medalPayout } from '../../src/content/progression';
import { BARKS, BEATS, CHAPTERS, CHARACTERS, WICK_TAPES } from '../../src/content/story';
import type { SaveGame, StoryBeat } from '../../src/contracts/game';
import type { World } from '../../src/contracts/world';
import { availableEvents, nextBeat, type Trigger } from '../../src/game/director';
import { createWorld } from '../../src/world/index';

const ids = (list: Array<{ id: string }>) => new Set(list.map((x) => x.id));
const duplicates = (list: string[]) => list.filter((x, i) => list.indexOf(x) !== i);

const events = ids(EVENTS);
const cars = ids(CARS);
const beats = ids(BEATS);
const people = ids(CHARACTERS);
const barks = Object.values(BARKS).flat();
const lines = [...BEATS.flatMap((b) => b.lines), ...WICK_TAPES.flatMap((t) => t.lines), ...barks];

describe('content references', () => {
  it('has unique ids', () => {
    for (const list of [EVENTS, CARS, BEATS, lines, CODEX, TIPS, TUTORIAL, WICK_TAPES])
      expect(duplicates(list.map((x) => x.id))).toEqual([]);
  });

  it('resolves everything the story, events and help point at', () => {
    const missing: string[] = [];
    const need = (set: Set<string>, id: string | undefined, from: string) => {
      if (id !== undefined && !set.has(id)) missing.push(`${from} -> ${id}`);
    };
    for (const l of lines) need(people, l.who, l.id);
    for (const b of BEATS) {
      need(events, b.when.eventId, b.id);
      for (const id of b.when.wins ?? []) need(events, id, b.id);
      for (const id of b.when.beats ?? []) need(beats, id, b.id);
      for (const e of b.effects ?? []) {
        if (e.type === 'car') need(cars, e.carId, b.id);
        if (e.type === 'unlock-event' || e.type === 'objective') need(events, e.eventId, b.id);
      }
    }
    for (const c of CHAPTERS) need(events, c.bossEvent, `chapter ${c.n}`);
    for (const e of EVENTS) if (e.boss) need(cars, `${e.boss}-car`, e.id);
    for (const r of RIVALS) need(cars, r.carId, r.name);
    for (const c of CODEX) need(beats, c.unlock, c.id);
    for (const t of TIPS) need(ids(CODEX), t.codex, t.id);
    expect(missing).toEqual([]);
  });

  it('has audio for every spoken line', () => {
    const texted = new Set(BEATS.filter((b) => b.kind === 'text').flatMap((b) => b.lines.map((l) => l.id)));
    const silent = lines
      .filter((l) => l.who !== 'hush' && !texted.has(l.id))
      .filter((l) => !existsSync(fileURLToPath(new URL(`../../public/voice/${l.id}.ogg`, import.meta.url))))
      .map((l) => l.id);
    expect(silent).toEqual([]);
  });

  it('gives every score and time event medals in the right order', () => {
    const lowerWins = new Set(['timeattack', 'escape']);
    const scored = new Set(['timeattack', 'escape', 'drift', 'speedtrap', 'outlaw', 'delivery']);
    const bad = EVENTS.filter((e) => scored.has(e.type)).filter((e) => {
      const [bronze, silver, gold] = e.targets ?? [0, 0, 0];
      return lowerWins.has(e.type) ? !(bronze > silver && silver > gold) : !(bronze < silver && silver < gold);
    });
    expect(bad.map((e) => e.id)).toEqual([]);
  });

  it('races the final ghost over a route the player has already driven', () => {
    const route = (id: string) => eventById(id)?.waypoints;
    for (const id of GHOST_SOURCES) expect(route(id)).toEqual(route('final-pale'));
  });
});

describe('event routes', () => {
  let world: World;
  beforeAll(() => {
    world = createWorld(1);
  }, 60_000);

  it('can be driven and pass through every checkpoint', () => {
    const bad: string[] = [];
    for (const e of EVENTS) {
      const closed = e.type === 'circuit' || e.type === 'knockout' || e.laps > 1;
      const r = world.route(e.waypoints, closed);
      if (!r || r.length < 500) {
        bad.push(`${e.id}: no usable route`);
        continue;
      }
      for (const [k, p] of e.waypoints.entries()) {
        let near = Number.POSITIVE_INFINITY;
        for (let i = 0; i < r.pts.length; i += 3)
          near = Math.min(near, Math.hypot((r.pts[i] as number) - p.x, (r.pts[i + 2] as number) - p.z));
        if (near > 40) bad.push(`${e.id}: checkpoint ${k} is ${Math.round(near)} m off the route`);
      }
    }
    expect(bad).toEqual([]);
  }, 60_000);
});

/**
 * Plays the story with the game's own director. The worst case for levels: bronze pay, at dusk.
 * `everything` wins every event; otherwise the player heads for each Keeper as soon as possible.
 */
function play(everything: boolean): SaveGame {
  const save = { chapter: 1, level: 1, medals: {}, beats: [] } as unknown as SaveGame;
  const unlocked: string[] = [];
  let rep = 0;
  const fire = (trigger: Trigger, eventId?: string): StoryBeat | null => {
    const beat = nextBeat(save, BEATS, EVENTS, trigger, eventId);
    if (!beat) return null;
    save.beats.push(beat.id);
    for (const e of beat.effects ?? []) {
      if (e.type === 'chapter') save.chapter = Math.max(save.chapter, e.chapter);
      if (e.type === 'unlock-event') unlocked.push(e.eventId);
    }
    return beat;
  };
  fire('new-game');
  for (const t of ['first-pursuit', 'first-escape', 'first-busted'] as const) fire(t);
  for (;;) {
    while (fire('roam'));
    const open = availableEvents(save, EVENTS, CHAPTERS, unlocked)
      .filter((id) => !save.medals[id])
      .map((id) => eventById(id)!);
    const chapter = CHAPTERS.find((c) => c.n === save.chapter)!;
    const next = everything
      ? open[0]
      : (open.find((e) => e.id === chapter.bossEvent) ??
        // With the Keeper beaten, the only thing left is what the story still asks for.
        (save.medals[chapter.bossEvent]
          ? open.find((e) => e.id === GHOST_SOURCES[0])
          : open.filter((e) => e.chapter === chapter.n).sort((a, b) => a.difficulty - b.difficulty)[0]));
    if (!next) return save;
    fire('pre-event', next.id);
    save.medals[next.id] = 1;
    rep += medalPayout(next, 1).rep * 0.5;
    save.level = levelForRep(rep);
    fire('post-event', next.id);
    fire('enter-garage');
  }
}

describe('story', () => {
  it('can be finished by a player who only does what is needed', () => {
    const save = play(false);
    expect(save.medals['final-pale']).toBe(1);
    expect(save.beats).toContain('b6_ending');
  });

  it('has no beat that can never play', () => {
    const seen = new Set(play(true).beats);
    expect(BEATS.filter((b) => !seen.has(b.id)).map((b) => b.id)).toEqual([]);
  });
});
