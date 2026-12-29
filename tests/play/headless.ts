/** The real game with a silent, invisible front end, for fast playthroughs in node. */
import type { Settings } from '../../src/contracts/game';
import type { GameAudio, GameRenderer } from '../../src/contracts/render';
import type { GhostTrack } from '../../src/contracts/sim';
import { Game } from '../../src/game';
import { readSave } from '../../src/game/save';
import type { Input } from '../../src/ui/bindings';
import { createStore } from '../../src/ui/store';
import { createWorld } from '../../src/world';

export const DT = 1 / 30;

const memory = new Map<string, string>();

/** Just enough IndexedDB for game/ghosts.ts, held in memory, so the Pale Car has lines to drive back. */
export const ghosts = new Map<string, GhostTrack>();
const request = <T>(result: () => T) => {
  const r = { result: undefined as T, error: null, onsuccess: noop, onerror: noop, onupgradeneeded: noop };
  queueMicrotask(() => {
    r.result = result();
    r.onsuccess();
  });
  return r;
};
const objectStore = {
  get: (k: string) => request(() => ghosts.get(k)),
  put: (v: GhostTrack, k: string) => request(() => void ghosts.set(k, structuredClone(v))),
  clear: () => request(() => ghosts.clear()),
};
const db = { createObjectStore: () => objectStore, transaction: () => ({ objectStore: () => objectStore }) };

Object.assign(globalThis, {
  indexedDB: { open: () => request(() => db) },
  localStorage: {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => memory.set(k, v),
    removeItem: (k: string) => memory.delete(k),
  },
});

function noop(): void {}
/** Let ghost loading and saving finish: the game awaits them. */
export const settle = () => new Promise<void>((done) => setImmediate(done));

const renderer: GameRenderer = {
  init: async () => undefined,
  setAtmosphere: noop,
  applySettings: noop,
  resize: noop,
  render: noop,
  stats: () => ({ backend: 'webgpu', calls: 0, triangles: 0, tier: 'low', pixelRatio: 1, aspect: 16 / 9 }),
  dispose: noop,
};
const audio: GameAudio = {
  unlock: async () => undefined,
  applySettings: noop,
  update: noop,
  setMood: noop,
  ui: noop,
  // Resolved on the spot: a real promise would not settle inside a synchronous run of frames, and no call would end.
  // biome-ignore lint/suspicious/noThenProperty: a thenable that resolves synchronously is the point.
  speak: () => ({ then: (done: () => void) => done() }) as unknown as Promise<void>,
  stopSpeech: noop,
};
const input = {
  read: noop,
  onAction: () => noop,
  label: () => '',
  rumble: noop,
  setEnabled: noop,
  dispose: noop,
} as unknown as Input;

const world = createWorld();

export function headless(difficulty: Settings['difficulty'] = 'normal') {
  memory.clear();
  ghosts.clear();
  return boot(difficulty);
}

/** What opening the page again does: a new game object over whatever is in storage. */
export function boot(difficulty: Settings['difficulty'] = 'normal') {
  const store = createStore();
  store.settings.value = { ...store.settings.value, difficulty, tips: false };
  const game = new Game({ store, world, renderer, audio, input, save: readSave(localStorage) });
  game.autopilotOn = true;
  return { game, store };
}
