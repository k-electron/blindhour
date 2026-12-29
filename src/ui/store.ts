/** Everything the UI shows. The game writes these signals; `hud` is mutated in place every frame. */
import { type Signal, signal } from '@preact/signals';
import type { CarLook, DialogueLine, HudState, SaveGame, Screen, Settings, StoryBeat, Toast } from '../contracts/game';
import type { EventDef, EventResult } from '../contracts/sim';
import type { World } from '../contracts/world';
import { type Device, device } from './bindings';

export { DEFAULT_BINDINGS } from './bindings';

export interface DialogueState {
  beat: StoryBeat;
  index: number;
  line: DialogueLine;
}
export interface CallState {
  beat: StoryBeat | null;
  index: number;
  line: DialogueLine;
  kind: 'call' | 'text' | 'radio';
}
export interface ResultsState {
  result: EventResult;
  def: EventDef;
  cashBefore: number;
  repBefore: number;
  levelBefore: number;
  levelAfter: number;
  newBest: boolean;
  /** Human-readable names of things this result unlocked. */
  unlocked: string[];
}
export interface OutcomeState {
  kind: 'busted' | 'escaped';
  heat: number;
  bounty: number;
  repLost: number;
  fine: number;
  repGained: number;
}
export interface TutorialState {
  id: string;
  text: string;
  touchText: string;
  padText: string;
  goal: string;
}

export interface UiStore {
  screen: Signal<Screen>;
  save: Signal<SaveGame | null>;
  hasSave: Signal<boolean>;
  settings: Signal<Settings>;
  loading: Signal<{ p: number; label: string; done: boolean }>;
  toasts: Signal<Toast[]>;
  /** Full-screen cutscene line. */
  dialogue: Signal<DialogueState | null>;
  /** Overlay while driving. */
  call: Signal<CallState | null>;
  prerace: Signal<EventDef | null>;
  results: Signal<ResultsState | null>;
  outcome: Signal<OutcomeState | null>;
  objective: Signal<{ text: string; eventId?: string; poi?: string } | null>;
  /** Unlocked event ids. */
  available: Signal<string[]>;
  tutorial: Signal<TutorialState | null>;
  /** Set by the UI while the window is not wider than tall; the game pauses while true. */
  gate: Signal<boolean>;
  /** Dealer / garage car on stage. */
  preview: Signal<{ carId: string; look: CarLook } | null>;
  /** Mutable: UI drag writes, renderer reads. */
  orbit: { yaw: number; pitch: number; zoom: number };
  inputKind: Signal<Device>;
  /** Set once the world exists, for map drawing. */
  roads: Signal<World | null>;
  hud: HudState;
}

const usUnits = typeof navigator !== 'undefined' && /^en-(US|GB)/.test(navigator.language);
const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const DEFAULT_SETTINGS: Settings = {
  quality: 'auto',
  master: 0.9,
  music: 0.6,
  sfx: 0.8,
  voice: 0.9,
  units: usUnits ? 'mph' : 'kmh',
  camera: 'close',
  shake: reducedMotion ? 0 : 0.7,
  motionBlur: !reducedMotion,
  steerAssist: 1,
  autoThrottle: true,
  touchSteer: 'buttons',
  touchScale: 1,
  vibration: true,
  difficulty: 'normal',
  tips: true,
  subtitles: true,
  reduceFlashing: reducedMotion,
  bindings: {},
};

export function createHud(): HudState {
  return {
    kmh: 0,
    rpm: 0,
    gear: 1,
    nitro: 1,
    nitroOn: false,
    drifting: false,
    driftScore: 0,
    driftMult: 1,
    combo: '',
    heat: 0,
    pursuit: 'none',
    busted: 0,
    evade: 0,
    units: 0,
    bounty: 0,
    position: 0,
    racers: 0,
    lap: 0,
    laps: 0,
    time: 0,
    timeLeft: -1,
    score: 0,
    target: 0,
    progress: 0,
    wrongWay: false,
    turnAngle: 0,
    turnDist: -1,
    offRoute: 0,
    countdown: -1,
    nightRep: 0,
    repMult: 1,
    street: '',
    district: '',
    objective: '',
    prompt: '',
    promptAction: '',
    x: 0,
    z: 0,
    heading: 0,
    gps: [],
    blips: [],
    fps: 0,
  };
}

export function createStore(): UiStore {
  return {
    screen: signal<Screen>('boot'),
    save: signal<SaveGame | null>(null),
    hasSave: signal(false),
    settings: signal<Settings>({ ...DEFAULT_SETTINGS, bindings: {} }),
    loading: signal({ p: 0, label: '', done: false }),
    toasts: signal<Toast[]>([]),
    dialogue: signal<DialogueState | null>(null),
    call: signal<CallState | null>(null),
    prerace: signal<EventDef | null>(null),
    results: signal<ResultsState | null>(null),
    outcome: signal<OutcomeState | null>(null),
    objective: signal<{ text: string; eventId?: string; poi?: string } | null>(null),
    available: signal<string[]>([]),
    tutorial: signal<TutorialState | null>(null),
    gate: signal(false),
    preview: signal<{ carId: string; look: CarLook } | null>(null),
    orbit: { yaw: 0.6, pitch: 0.18, zoom: 1 },
    inputKind: device,
    roads: signal<World | null>(null),
    hud: createHud(),
  };
}
