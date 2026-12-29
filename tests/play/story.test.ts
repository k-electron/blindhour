/**
 * Plays the whole story through the real game class, headless: every cutscene, call, event and garage visit,
 * on normal difficulty. Local only (`pnpm play`): it simulates hours of driving in a few minutes.
 */
import { expect, test } from 'vitest';
import { CARS, carById, tunedSpec } from '../../src/content/cars';
import { eventById, GHOST_SOURCES } from '../../src/content/events';
import { BEATS } from '../../src/content/story';
import { MAX_UPGRADE, type Settings, UPGRADE_SLOTS } from '../../src/contracts/game';
import type { CarSpec } from '../../src/contracts/sim';
import { hasWon } from '../../src/game/director';
import { sampleGhost } from '../../src/sim/ghost';
import { DT, ghosts, headless, settle } from './headless';

const pace = (s: CarSpec) => s.topSpeed + s.accel * 5 + s.grip * 25;

test('a new driver can finish the story', { timeout: 1_800_000 }, async () => {
  const { game, store } = headless((process.env.PLAY_DIFFICULTY ?? 'normal') as Settings['difficulty']);
  const log: string[] = [];
  const beats: Array<{ id: string; at: number; stacked: boolean }> = [];
  let clock = 0;
  const watchBeats = () => {
    const seen = game.currentSave()!.beats;
    while (beats.length < seen.length) {
      const id = seen[beats.length]!;
      const talking = store.call.value?.beat && store.call.value.beat.id !== id;
      beats.push({ id, at: clock, stacked: !!talking });
    }
  };
  const run = (seconds: number, until?: () => boolean): boolean => {
    for (let t = 0; t < seconds; t += DT) {
      if (store.screen.value === 'cutscene') game.skipCutscene();
      if (store.screen.value === 'credits') game.go('drive');
      if (until?.()) return true;
      if (store.screen.value === 'busted') game.go('drive');
      if (store.screen.value === 'drive') game.advance(DT);
      game.narrator.update(DT);
      clock += DT;
      watchBeats();
    }
    return until?.() ?? false;
  };

  /**
   * Drive the car owned that can be made the quickest (a player handed a better car takes it, upgrades or not),
   * or a clearly quicker dealer car, and put the spare cash into it.
   */
  const full = Object.fromEntries(UPGRADE_SLOTS.map((slot) => [slot, MAX_UPGRADE]));
  const ceiling = (id: string) => pace(tunedSpec(carById(id), full));
  const shop = () => {
    const save = game.currentSave()!;
    const rate = (i: number) => ceiling(save.cars[i]!.carId);
    let best = 0;
    for (let i = 1; i < save.cars.length; i++) if (rate(i) > rate(best)) best = i;
    // A dealer car worth having: clearly quicker than what we drive, with money left for parts.
    const buy = CARS.filter(
      (c) =>
        !c.storyOnly &&
        c.price <= save.cash * 0.8 &&
        c.unlockLevel <= save.level &&
        pace(c.spec) > pace(tunedSpec(carById(save.cars[best]!.carId), save.cars[best]!.upgrades)) + 8 &&
        ceiling(c.id) > rate(best) &&
        !save.cars.some((o) => o.carId === c.id),
    ).sort((a, b) => pace(b.spec) - pace(a.spec))[0];
    if (buy) game.buyCar(buy.id);
    else if (best !== save.activeCar) game.selectCar(best);
    for (let level = 0; level < MAX_UPGRADE; level++)
      for (const slot of UPGRADE_SLOTS)
        if (game.currentSave()!.cars[game.currentSave()!.activeCar]!.upgrades[slot] === level) game.buyUpgrade(slot);
  };

  /** Start an event and let its cutscene and ghost loading finish. */
  const start = async (id: string) => {
    game.startEvent(id);
    if (store.screen.value === 'cutscene') game.skipCutscene();
    await settle();
  };

  game.newGame('Ada');
  await settle();
  const tries: Record<string, number> = {};
  const fails: Record<string, number> = {};
  interface Tally {
    events: number;
    lost: number;
    minutes: number;
    /** Money made and spent during the chapter, then what was left and what one more upgrade or car would cost. */
    earned: number;
    spent: number;
    cash: number;
    level: number;
  }
  const chapters: Record<number, Tally> = {};
  let purse = game.currentSave()!.cash;
  /** The car and upgrade levels (engine, tyres, brakes, chassis, nitro) an event was driven with. */
  const ride = () => {
    const s = game.currentSave()!;
    const c = s.cars[s.activeCar]!;
    return `${c.carId}/${UPGRADE_SLOTS.map((slot) => c.upgrades[slot]).join('')}`;
  };
  const limit = Number(process.env.PLAY_EVENTS ?? 140);
  let paleChecked = false;
  let idle = 0;
  let paleDrift = Number.POSITIVE_INFINITY;

  for (let turn = 1; turn <= limit && !hasWon(game.currentSave()!, 'final-pale'); turn++) {
    const before = clock;
    // Drive about until the phone goes quiet and nobody is after us.
    const quiet = () =>
      !game.narrator.busy && store.screen.value === 'drive' && game.sim.state.pursuit.phase === 'none';
    run(5);
    run(180, quiet);
    run(5);
    run(180, quiet);
    const save = game.currentSave()!;
    const chapter = save.chapter;
    // Follow the on-screen objective; after repeated failures go and do something else first.
    const open = store.available.value
      .filter((e) => !hasWon(save, e) && !eventById(e)?.boss)
      .sort((a, b) => (tries[a] ?? 0) - (tries[b] ?? 0));
    const goal = store.objective.value?.eventId;
    const elsewhere = open[0] !== undefined && (tries[open[0]] ?? 0) < 4;
    const id = goal && ((tries[goal] ?? 0) % 6 !== 5 || !elsewhere) ? goal : (open[0] ?? goal);
    if (!id) {
      // "The crew will call": keep driving until they do.
      run(30);
      if (++idle < 10) continue;
      log.push(`Nothing to do in chapter ${chapter}: ${store.objective.value?.text}`);
      break;
    }
    idle = 0;

    // The first time the final is offered: is the Pale Car really replaying the line this player recorded?
    if (id === 'final-pale' && !paleChecked) {
      paleChecked = true;
      await start(id);
      run(20, () => (game.sim.state.run?.time ?? 0) > 8);
      const track = GHOST_SOURCES.map((s) => ghosts.get(s)).find(Boolean);
      const pale = game.sim.state.agents.find((a) => a.alive && a.kind === 'rival');
      if (track && pale) {
        // The replay runs a shade faster or slower with difficulty: compare against the path, not the clock.
        const time = game.sim.state.run?.time ?? 0;
        const at = { x: 0, y: 0, z: 0, heading: 0, speed: 0, done: false };
        for (let t = time * 0.9; t < time * 1.1; t += 0.02) {
          sampleGhost(track, t, 0, at);
          paleDrift = Math.min(paleDrift, Math.hypot(at.x - pale.car.x, at.z - pale.car.z));
        }
      }
      game.quitEvent();
      run(4);
    }

    tries[id] = (tries[id] ?? 0) + 1;
    const driven = ride();
    await start(id);
    const done = run(900, () => store.screen.value === 'results' || store.screen.value === 'busted');
    await settle();
    const r = store.screen.value === 'results' ? store.results.value?.result : undefined;
    const outcome = r
      ? `P${r.position} medal${r.medal} ${r.time.toFixed(0)}s score ${r.score}`
      : done
        ? 'BUSTED'
        : 'TIMEOUT';
    if (!r?.won) fails[id] = (fails[id] ?? 0) + 1;
    log.push(
      `${turn} ch${chapter} L${save.level} ${id} ${eventById(id)?.type} ${outcome} $${save.cash} rep ${Math.round(save.rep)}+${Math.round(save.nightRep)} ${driven}`,
    );
    if (store.screen.value === 'busted') game.go('drive');
    else if (r) game.back();
    else game.quitEvent();
    await settle();
    run(4);
    // Bank and spend like a sensible player.
    const garage = game.world.pois.find((p) => p.kind === 'garage')!;
    game.sim.clearPursuit();
    game.sim.teleport(garage.x, garage.y, garage.z, 0);
    run(0.6);
    game.interact();
    if (store.screen.value === 'cutscene') run(1);
    chapters[chapter] ??= { events: 0, lost: 0, minutes: 0, earned: 0, spent: 0, cash: 0, level: 1 };
    const c = chapters[chapter];
    c.earned += save.cash - purse;
    if (store.screen.value === 'garage') {
      const before = save.cash;
      shop();
      c.spent += before - save.cash;
      game.go('drive');
    } else log.push(`  garage did not open: ${store.screen.value}`);
    purse = save.cash;
    c.events++;
    if (!r?.won) c.lost++;
    c.minutes = Math.round((c.minutes + (clock - before) / 60) * 10) / 10;
    c.cash = save.cash;
    c.level = save.level;
  }

  const save = game.currentSave()!;
  const list = (items: string[]) => items.join(', ') || 'none';
  log.push(
    'chapter events lost minutes earned spent cash level',
    ...Object.entries(chapters).map(
      ([n, c]) => `${n} ${c.events} ${c.lost} ${c.minutes} ${c.earned} ${c.spent} ${c.cash} ${c.level}`,
    ),
    // Three goes at anything is fine, five at a Keeper duel.
    `more tries than wanted: ${list(Object.entries(fails).flatMap(([k, n]) => (n + 1 > (eventById(k)?.boss ? 5 : 3) ? [`${k} x${n + 1}`] : [])))}`,
    `never fired: ${list(BEATS.filter((b) => !save.beats.includes(b.id)).map((b) => b.id))}`,
    `beats within 2 s of the last or over another: ${list(beats.flatMap((b, i) => (b.stacked || (i > 0 && b.at - beats[i - 1]!.at < 2) ? [`${b.id}@${Math.round(b.at)}`] : [])))}`,
    `total ${(clock / 60).toFixed(0)} sim min, chapter ${save.chapter}, level ${save.level}, $${save.cash}, cars ${save.cars.map((c) => c.carId).join(' ')}, ghost gap ${paleDrift.toFixed(1)} m`,
  );
  console.log(log.join('\n'));
  expect(save.chapter, 'story stalled').toBe(6);
  expect(hasWon(save, 'final-pale'), 'never beat the Pale Car').toBe(true);
  expect(paleDrift, 'the Pale Car is not on the recorded line').toBeLessThan(6);
});
