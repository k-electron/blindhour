/** The real game with a silent, invisible front end, for fast playthroughs in node. */
import type { GameAudio, GameRenderer } from '../../src/contracts/render';
import { Game } from '../../src/game';
import type { Input } from '../../src/ui/bindings';
import { createStore } from '../../src/ui/store';
import { createWorld } from '../../src/world';

export const DT = 1 / 30;

const memory = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => memory.set(k, v),
    removeItem: (k: string) => memory.delete(k),
  },
});

const noop = () => undefined;
const renderer: GameRenderer = {
  init: async () => undefined,
  setAtmosphere: noop,
  applySettings: noop,
  resize: noop,
  render: noop,
  stats: () => ({ backend: 'webgpu', calls: 0, triangles: 0, tier: 'low', pixelRatio: 1 }),
  dispose: noop,
};
const audio: GameAudio = {
  unlock: async () => undefined,
  applySettings: noop,
  update: noop,
  setMood: noop,
  ui: noop,
  speak: async () => undefined,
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

export function headless() {
  const store = createStore();
  store.settings.value = { ...store.settings.value, difficulty: 'easy', tips: false };
  const game = new Game({ store, world: createWorld(), renderer, audio, input, save: null });
  game.autopilotOn = true;
  return { game, store };
}
