/**
 * Twenty minutes of a restless player: pursuits, garage visits, screens opened in odd orders, events
 * abandoned half way, busts and reloads. The game must always come back to the road, never go NaN and
 * never take back progress that was banked.
 */
import { expect, test } from 'vitest';
import type { SaveGame, Screen } from '../../src/contracts/game';
import { pick, range, rng } from '../../src/core/rng';
import { boot, DT, headless, settle } from './headless';

const MINUTES = 20;

/** Everything in the save that a player would be furious to see go backwards. */
const banked = (s: SaveGame): Record<string, number> => ({
  rep: s.rep,
  level: s.level,
  chapter: s.chapter,
  beats: s.beats.length,
  cars: s.cars.length,
  places: s.found.length,
  ...Object.fromEntries(Object.entries(s.medals).map(([k, v]) => [`medal ${k}`, v])),
  ...Object.fromEntries(s.cars.flatMap((c) => Object.entries(c.upgrades).map(([k, v]) => [`${c.carId} ${k}`, v]))),
});

function notFinite(value: unknown, path: string): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? null : path;
  if (!value || typeof value !== 'object') return null;
  for (const [k, v] of Object.entries(value)) {
    const bad = notFinite(v, `${path}.${k}`);
    if (bad) return bad;
  }
  return null;
}

test.each([1, 2])('twenty restless minutes, seed %i', { timeout: 600_000 }, async (seed) => {
  const random = rng(seed);
  let { game, store } = headless();
  game.newGame('Ada');
  game.skipCutscene();
  await settle();
  Object.assign(game.currentSave()!, { tutorialStep: -1, chapter: 3, cash: 60_000 });
  game.persist();
  game.continueGame();

  let clock = 0;
  let doing = 'start';
  let best = banked(game.currentSave()!);
  let still = 0;
  let from = { x: 0, z: 0 };
  const seen: Record<string, number> = {};

  const fail = (what: string) => {
    throw new Error(`${what} (seed ${seed}, ${doing}, ${(clock / 60).toFixed(1)} min, screen ${store.screen.value})`);
  };
  const check = () => {
    const save = game.currentSave()!;
    const car = game.sim.state.player.car;
    const bad = notFinite(save, 'save') ?? notFinite({ ...car, spec: null }, 'car') ?? notFinite(store.hud, 'hud');
    if (bad) fail(`${bad} is not a number`);
    if (save.cash < 0 || save.nightRep < 0) fail('negative money or rep');
    const now = banked(save);
    for (const [k, v] of Object.entries(best)) if ((now[k] ?? 0) < v) fail(`lost ${k}: ${v} -> ${now[k]}`);
    best = now;
    if (store.screen.value === 'drive' && game.sim.state.run?.phase === 'done') fail('event over but no results');
  };
  /** Play on for a while, exactly as the page's frame loop would. */
  const play = (seconds: number, until?: () => boolean) => {
    for (let t = 0; t < seconds && !until?.(); t += DT) {
      game.frame(DT);
      clock += DT;
      const car = game.sim.state.player.car;
      const roaming = store.screen.value === 'drive' && !game.sim.state.run;
      if (!roaming || Math.hypot(car.x - from.x, car.z - from.z) > 15) {
        still = 0;
        from = { x: car.x, z: car.z };
      } else still += DT;
      // Long enough to back out of anything.
      if (still > 45) fail('the car is stuck');
      if (Math.round(clock / DT) % 30 === 0) check();
    }
    check();
  };
  /** Leave whatever is on screen the way its buttons do. */
  const home = () => {
    for (let i = 0; i < 40 && store.screen.value !== 'drive'; i++) {
      const s = store.screen.value;
      if (s === 'cutscene') game.skipCutscene();
      else if (s === 'busted' || s === 'credits' || s === 'escaped') game.go('drive');
      else if (s === 'title') game.continueGame();
      else game.back();
      play(0.2);
    }
    if (store.screen.value !== 'drive') fail('no way back to the road');
  };
  const overlay = () => {
    game.go(pick(random, ['pause', 'map', 'codex', 'settings'] as Screen[]));
    play(range(random, 0.2, 2));
    if (random() < 0.4) {
      game.go(pick(random, ['settings', 'codex', 'map'] as Screen[]));
      play(range(random, 0.2, 1));
    }
  };
  const chase = () => game.sim.setHeat(1 + Math.floor(random() * 5), 'trouble');
  const bust = () => {
    chase();
    play(1);
    game.sim.state.pursuit.busted = 2;
    play(1);
  };
  const startEvent = async () => {
    const open = store.available.value;
    if (!open.length) return;
    game.startEvent(pick(random, open));
    await settle();
    play(0.5);
  };

  const actions: Record<string, () => void | Promise<void>> = {
    roam: () => play(range(random, 5, 25)),
    pursuit: () => {
      chase();
      play(range(random, 10, 60));
    },
    'bust while roaming': bust,
    'pause on the grid': async () => {
      await startEvent();
      overlay();
      home();
      play(range(random, 1, 10));
    },
    'quit an event': async () => {
      await startEvent();
      play(range(random, 0, 30));
      game.go('pause');
      play(0.5);
      game.quitEvent();
      await settle();
    },
    'bust during an event': async () => {
      await startEvent();
      play(6);
      bust();
    },
    'finish an event': async () => {
      await startEvent();
      play(400, () => store.screen.value === 'results' || store.screen.value === 'busted');
      await settle();
      if (store.screen.value !== 'results') return;
      const then = random();
      if (then < 0.6) game.back();
      else if (then < 0.8) game.restartEvent();
      else game.go('title');
      await settle();
      play(3);
    },
    garage: () => {
      const garage = pick(
        random,
        game.world.pois.filter((p) => p.kind === 'garage'),
      );
      game.sim.clearPursuit();
      game.sim.abortEvent();
      game.sim.teleport(garage.x, garage.y, garage.z, 0);
      play(0.6);
      game.interact();
      play(1);
      if (store.screen.value !== 'garage') return;
      game.buyUpgrade(pick(random, ['engine', 'tyres', 'brakes', 'chassis', 'nitro'] as const));
      game.selectCar(Math.floor(random() * game.currentSave()!.cars.length));
      if (random() < 0.5) game.setTime(random() < 0.5 ? 'dusk' : 'blindhour');
      if (random() < 0.3) {
        game.go('settings');
        play(0.5);
        game.back();
      }
      play(1);
    },
    screens: overlay,
    'map during a call': () => {
      chase();
      play(8, () => store.call.value !== null);
      game.go('map');
      play(range(random, 2, 15));
    },
    'fast travel and reset': () => {
      game.sim.clearPursuit();
      const found = game.currentSave()!.found;
      if (found.length) game.fastTravel(pick(random, found));
      play(1);
      game.resetCar();
      play(3);
    },
    'title and back': () => {
      game.go('title');
      play(range(random, 1, 8));
    },
    reload: async () => {
      // Sometimes in the middle of an event, as closing the tab would.
      if (random() < 0.4) {
        await startEvent();
        play(range(random, 1, 15));
      }
      game.persist();
      ({ game, store } = boot());
      game.continueGame();
      await settle();
      play(2);
    },
  };

  const names = Object.keys(actions);
  // Every kind of trouble once, then whatever comes to mind.
  for (let n = 0; clock < MINUTES * 60 || n < names.length; n++) {
    doing = n < names.length ? names[n]! : pick(random, names);
    seen[doing] = (seen[doing] ?? 0) + 1;
    await actions[doing]!();
    await settle();
    home();
    play(1);
  }
  const save = game.currentSave()!;
  console.log(
    `seed ${seed}: ${(clock / 60).toFixed(0)} min, ${Object.values(seen).reduce((a, b) => a + b)} actions, busts ${save.stats.busts ?? 0}, escapes ${save.stats.escapes ?? 0}, events won ${save.stats.wins ?? 0}, rep ${Math.round(save.rep)}`,
  );
  expect(save.stats.busts).toBeGreaterThan(0);
});
