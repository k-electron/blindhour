/** GAME CONTRACT — save data, content shapes, UI <-> game boundary. */
import type { CarSpec, EventDef, EventResult } from './sim';
import type { DistrictId } from './world';

export type UpgradeSlot = 'engine' | 'tyres' | 'brakes' | 'chassis' | 'nitro';
export const UPGRADE_SLOTS: UpgradeSlot[] = ['engine', 'tyres', 'brakes', 'chassis', 'nitro'];
export const MAX_UPGRADE = 4;

export interface CarLook {
  paint: number;
  finish: 'gloss' | 'metallic' | 'matte' | 'pearl' | 'chrome';
  accent: number;
  livery: number; // 0 none, 1..n
  rims: number;
  rimColor: number;
  spoiler: number; // 0 none, 1..n
  kit: number; // 0 stock, 1..n
  underglow: number; // hex, 0 = off
  tint: number; // 0..1
  plate: string;
}

export interface CarDef {
  id: string;
  /** Invented make + model. Never a real brand. */
  make: string;
  model: string;
  cls: 'D' | 'C' | 'B' | 'A' | 'S';
  body: BodyStyle;
  price: number;
  unlockLevel: number;
  /** true = only via story */
  storyOnly?: boolean;
  spec: CarSpec;
  look: CarLook;
  blurb: string;
  /** Audio character. */
  engine: {
    cylinders: number;
    character: 'i4' | 'i6' | 'v6' | 'v8' | 'flat6' | 'v10' | 'v12' | 'rotary' | 'ev';
    turbo: number;
  };
}
export type BodyStyle =
  | 'hatch'
  | 'coupe'
  | 'muscle'
  | 'sedan'
  | 'super'
  | 'hyper'
  | 'wagon'
  | 'van'
  | 'suv'
  | 'truck'
  | 'bus'
  | 'taxi'
  | 'police'
  | 'policesuv';

export interface OwnedCar {
  carId: string;
  look: CarLook;
  upgrades: Record<UpgradeSlot, number>;
}

export interface Settings {
  quality: 'auto' | 'low' | 'medium' | 'high' | 'ultra';
  master: number;
  music: number;
  sfx: number;
  voice: number;
  units: 'kmh' | 'mph';
  camera: 'close' | 'far' | 'hood' | 'bumper';
  shake: number;
  motionBlur: boolean;
  steerAssist: number; // 0..1
  autoThrottle: boolean; // touch: auto-accelerate
  touchSteer: 'buttons' | 'slider' | 'tilt';
  touchScale: number;
  vibration: boolean;
  difficulty: 'easy' | 'normal' | 'hard';
  tips: boolean;
  subtitles: boolean;
  reduceFlashing: boolean;
  bindings: Record<string, string[]>;
}

export interface SaveGame {
  version: number;
  created: number;
  updated: number;
  playTime: number;
  playerName: string;
  cash: number;
  /** Banked rep. */
  rep: number;
  level: number;
  /** Unbanked rep at risk this night. */
  nightRep: number;
  chapter: number;
  /** Completed story beats. */
  beats: string[];
  medals: Record<string, 0 | 1 | 2 | 3>;
  bestTimes: Record<string, number>;
  cars: OwnedCar[];
  activeCar: number;
  /** Poi ids found. */
  found: string[];
  discoveredTips: string[];
  codexRead: string[];
  tutorialStep: number; // -1 done
  stats: Record<string, number>;
  x: number;
  y: number;
  z: number;
  heading: number;
  timeOfDay: TimeOfDay;
}

export type TimeOfDay = 'dusk' | 'blindhour' | 'dawn';
export type Weather = 'clear' | 'rain' | 'fog';

/** ---------- STORY ---------- */
export interface Character {
  id: string;
  name: string;
  handle: string;
  role: string;
  color: string; // css
  bio: string;
  /** Voice id for generated speech. */
  voice: string;
}
export interface DialogueLine {
  id: string; // unique, also the audio file name: /voice/<id>.ogg
  who: string; // character id, or 'player' | 'narrator'
  text: string;
  /** Camera shot for in-engine cutscenes. */
  shot?: 'orbit' | 'low-front' | 'low-rear' | 'side-track' | 'crane' | 'wide' | 'driver' | 'aerial' | 'rival';
}
export interface StoryBeat {
  id: string;
  chapter: number;
  title: string;
  /** cutscene = full takeover; call = phone call overlay while driving; text = message. */
  kind: 'cutscene' | 'call' | 'text';
  /** Fires when all conditions hold. */
  when: {
    beats?: string[];
    /** Event ids that must be won. */
    wins?: string[];
    /** At least n wins among events of this chapter. */
    chapterWins?: number;
    level?: number;
    trigger?:
      | 'new-game'
      | 'enter-garage'
      | 'roam'
      | 'first-pursuit'
      | 'first-escape'
      | 'first-busted'
      | 'pre-event'
      | 'post-event';
    eventId?: string;
  };
  lines: DialogueLine[];
  /** Side effects, applied after the beat. */
  effects?: Array<
    | { type: 'chapter'; chapter: number }
    | { type: 'car'; carId: string }
    | { type: 'cash'; amount: number }
    | { type: 'unlock-event'; eventId: string }
    | { type: 'objective'; text: string; poi?: string; eventId?: string }
    | { type: 'time'; time: TimeOfDay }
    | { type: 'ending' }
  >;
}
export interface Chapter {
  n: number;
  title: string;
  district: DistrictId;
  boss: string; // character id
  bossEvent: string;
  /** Wins in this chapter needed to call out the boss. */
  winsNeeded: number;
  summary: string;
}
export interface CodexEntry {
  id: string;
  section: 'basics' | 'driving' | 'events' | 'police' | 'garage' | 'city' | 'people' | 'lore';
  title: string;
  /** Tiny markdown: paragraphs, **bold**, - lists, [[key:nitro]] renders the current binding. */
  body: string;
  /** Locked until this beat has played. */
  unlock?: string;
}
export interface Tip {
  id: string;
  text: string;
  /** Contextual trigger evaluated by the advisor. */
  when: string;
  priority: number;
  codex?: string;
}

/** ---------- UI BOUNDARY ---------- */
export type Screen =
  | 'boot'
  | 'title'
  | 'newgame'
  | 'cutscene'
  | 'drive'
  | 'pause'
  | 'map'
  | 'garage'
  | 'dealer'
  | 'codex'
  | 'settings'
  | 'prerace'
  | 'results'
  | 'busted'
  | 'escaped'
  | 'credits';

/** Mutated in place every frame by the game; HUD reads it in its own rAF. */
export interface HudState {
  kmh: number;
  rpm: number; // 0..1
  gear: number;
  nitro: number;
  nitroOn: boolean;
  drifting: boolean;
  driftScore: number;
  driftMult: number;
  combo: string;
  heat: number;
  pursuit: 'none' | 'chase' | 'search' | 'busted' | 'escaped';
  busted: number;
  evade: number;
  units: number;
  bounty: number;
  position: number;
  racers: number;
  lap: number;
  laps: number;
  time: number;
  timeLeft: number;
  score: number;
  target: number;
  progress: number;
  wrongWay: boolean;
  /** Next corner of the race route: signed angle (+ right, radians) and metres to it. dist -1 when there is none near. */
  turnAngle: number;
  turnDist: number;
  /** Seconds the player has been off the race route, 0 while on it. */
  offRoute: number;
  countdown: number; // 3,2,1,0=GO,-1 none
  nightRep: number;
  repMult: number;
  street: string;
  district: string;
  objective: string;
  /** Prompt such as "Enter garage". */
  prompt: string;
  promptAction: string;
  x: number;
  z: number;
  heading: number;
  /** GPS polyline [x,z,...] */
  gps: number[];
  blips: Array<{ x: number; z: number; kind: string; heading?: number; color?: string }>;
  fps: number;
}

export interface Toast {
  id: number;
  kind: 'info' | 'reward' | 'tip' | 'warn' | 'unlock' | 'radio' | 'call';
  title: string;
  body?: string;
  who?: string;
  ttl: number;
  codex?: string;
}

/** Everything the UI may ask the game to do. Implemented by src/game. */
export interface GameActions {
  start(): void;
  newGame(name: string): void;
  continueGame(): void;
  go(screen: Screen): void;
  back(): void;
  startEvent(id: string): void;
  restartEvent(): void;
  quitEvent(): void;
  setGps(x: number, z: number): void;
  clearGps(): void;
  fastTravel(poiId: string): void;
  buyCar(id: string): boolean;
  selectCar(index: number): void;
  buyUpgrade(slot: UpgradeSlot): boolean;
  setLook(patch: Partial<CarLook>, commit: boolean): void;
  setTime(t: TimeOfDay): void;
  advanceDialogue(): void;
  skipCutscene(): void;
  resetCar(): void;
  updateSettings(patch: Partial<Settings>): void;
  wipeSave(): void;
  interact(): void;
  /** Play a found tape (0-based) from the Codex. */
  playTape(index: number): void;
}
export type { EventDef, EventResult };
