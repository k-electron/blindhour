import { createAudio } from './audio';
import { EVENTS } from './content/events';
import type { TimeOfDay, Weather } from './contracts/game';
import type { GameRenderer } from './contracts/render';
import { Game } from './game';
import { createInput } from './game/input';
import { readSave, readSettings } from './game/save';
import { createRenderer } from './render';
import { mountUI } from './ui';
import { createStore, DEFAULT_SETTINGS } from './ui/store';
import { createWorld } from './world';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const root = document.getElementById('ui') as HTMLElement;
const params = new URLSearchParams(location.search);
const debug = params.has('debug');

const store = createStore();
store.settings.value = readSettings(localStorage, DEFAULT_SETTINGS);
const input = createInput(store.settings, root);
const audio = createAudio();

let game: Game | null = null;
let ready!: () => void;
const whenReady = new Promise<void>((ok) => {
  ready = ok;
});

// The UI mounts before the game exists so the loading screen can show. Calls go to the game once it's up.
const actions = new Proxy({} as Game, {
  get: (_t, key: keyof Game) => {
    const target = game?.[key];
    return typeof target === 'function' ? (target as (...a: unknown[]) => unknown).bind(game) : () => undefined;
  },
});

const report = (p: number, label: string) => {
  store.loading.value = { p, label, done: p >= 1 };
};
const breathe = () => new Promise((ok) => setTimeout(ok, 0));

async function boot(): Promise<void> {
  mountUI(root, store, actions, input);
  report(0.02, 'Mapping Port Solace');
  await breathe();
  const world = createWorld();
  store.roads.value = world;
  report(0.15, 'Waking the grid');
  await breathe();
  const renderer: GameRenderer = createRenderer();
  await renderer.init(canvas, world, store.settings.value, (p, label) => report(0.15 + p * 0.83, label));
  // Measured from the canvas on screen: phones report stale window sizes while turning or going full screen.
  let shape = '';
  const fit = () => {
    const box = document.getElementById('view')!;
    const w = box.clientWidth;
    const h = box.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    const now = `${w}x${h}@${dpr}`;
    if (!w || !h || now === shape) return;
    shape = now;
    renderer.resize(w, h, dpr);
  };
  window.addEventListener('resize', fit);
  // Not every change of shape fires an event, so look now and then too.
  window.setInterval(fit, 500);
  fit();

  const g = new Game({ store, world, renderer, audio, input, save: readSave(localStorage) });
  game = g;
  let last = performance.now();
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    if (document.hidden) {
      last = now;
      return;
    }
    g.frame((now - last) / 1000);
    last = now;
  };
  document.addEventListener('visibilitychange', () => {
    last = performance.now();
    if (!document.hidden) return;
    g.persist();
    if (store.screen.value === 'drive') g.go('pause');
  });
  window.addEventListener('pagehide', () => g.persist());
  // The picture is gone while the renderer rebuilds: don't let the car drive on blind.
  window.addEventListener('bh-graphics', () => {
    g.persist();
    if (store.screen.value === 'drive') g.go('pause');
  });

  window.addEventListener('bh-sound', (e) => audio.ui((e as CustomEvent<Parameters<typeof audio.ui>[0]>).detail));

  if (debug) expose(g);
  requestAnimationFrame(loop);
  report(1, 'Ready');
  // Leaves 'boot' on its own; sound waits for the first click, tap or key.
  store.screen.value = 'title';
  const wake = () => {
    void audio.unlock();
    audio.applySettings(store.settings.value);
  };
  window.addEventListener('pointerdown', wake, { once: true });
  window.addEventListener('keydown', wake, { once: true });
  ready();
}

function expose(g: Game): void {
  (window as unknown as { __game: unknown }).__game = {
    ready: whenReady,
    screen: () => store.screen.value,
    hud: store.hud,
    get sim() {
      return g.sim.state;
    },
    game: g,
    actions: g,
    stats: () => g.renderer.stats(),
    events: () => EVENTS.filter((e) => store.available.value.includes(e.id)),
    save: () => g.currentSave(),
    tick: (seconds: number) => {
      for (let t = 0; t < seconds; t += 1 / 30) {
        g.advance(1 / 30);
        g.narrator.update(1 / 30);
      }
    },
    autopilot: (on: boolean) => {
      g.autopilotOn = on;
    },
    place: (x: number, z: number, heading: number) => {
      const y = g.world.ground(x, z, 400, { y: 0, nx: 0, ny: 1, nz: 0, surface: 'asphalt', edge: -1 }).y;
      g.sim.teleport(x, y, z, heading);
    },
    atmosphere: (t: TimeOfDay, w: Weather) => g.atmosphere(t, w, true),
  };
}

boot().catch((e: unknown) => {
  console.error(e);
  report(0, 'This browser could not start the game. Update Chrome and turn on hardware acceleration, then reload.');
});
