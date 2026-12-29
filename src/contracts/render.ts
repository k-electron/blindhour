/** RENDER / AUDIO CONTRACTS — what src/game calls each frame. */
import type { CarLook, Settings, TimeOfDay, Weather } from './game';
import type { CarState, SimEvent, SimWorld } from './sim';
import type { World } from './world';

export type Tier = 'low' | 'medium' | 'high' | 'ultra';

export interface CameraRequest {
  mode: 'chase' | 'hood' | 'bumper' | 'garage' | 'title' | 'cutscene' | 'photo' | 'results';
  /** Cutscene shot name when mode === 'cutscene'. */
  shot?: string;
  /** Garage orbit angles from UI drag. */
  yaw?: number;
  pitch?: number;
  zoom?: number;
  lookBack?: boolean;
}

export interface RenderFrame {
  sim: SimWorld;
  /** Interpolation factor between previous and current sim pose, 0..1. */
  alpha: number;
  dt: number;
  time: number;
  camera: CameraRequest;
  /** SimEvents since the last rendered frame. */
  events: SimEvent[];
  /** Look of the player's car and special agents by agent id. */
  looks: Map<number, CarLook>;
  extras: SceneExtras;
}

/** World-space things to draw that aren't cars. Mutated in place; `count`-style limits are array lengths. */
export interface SceneExtras {
  spikes: readonly import('../sim/police').SpikeStrip[];
  helicopter: import('../sim/police').Helicopter;
  /** Beacons in the world: event starts, garages, shops, collectibles near the player. */
  markers: Array<{
    x: number;
    y: number;
    z: number;
    kind: 'event' | 'boss' | 'garage' | 'shop' | 'shard' | 'billboard';
  }>;
  /** Remaining GPS line [x,z,...] or empty. */
  gps: readonly number[];
}

export interface GameRenderer {
  init(
    canvas: HTMLCanvasElement,
    world: World,
    settings: Settings,
    onProgress: (p: number, label: string) => void,
  ): Promise<void>;
  setAtmosphere(time: TimeOfDay, weather: Weather, instant: boolean): void;
  applySettings(settings: Settings): void;
  resize(w: number, h: number, dpr: number): void;
  /** Must not allocate per frame. */
  render(frame: RenderFrame): void;
  /** Draw calls / tris / backend for the perf overlay and tests. */
  stats(): {
    backend: 'webgpu' | 'webgl2';
    calls: number;
    triangles: number;
    tier: Tier;
    pixelRatio: number;
    /** Width over height the lens is drawing for. Anything but the canvas's own shape looks squashed. */
    aspect: number;
  };
  dispose(): void;
}

export interface AudioFrame {
  player: CarState;
  engine: { cylinders: number; character: string; turbo: number };
  sim: SimWorld;
  events: SimEvent[];
  dt: number;
  listener: { x: number; y: number; z: number; heading: number };
  paused: boolean;
}
export type MusicMood = 'title' | 'cruise' | 'race' | 'pursuit' | 'garage' | 'story' | 'boss' | 'silence';
export interface GameAudio {
  /** Call from a user gesture. */
  unlock(): Promise<void>;
  applySettings(settings: Settings): void;
  update(frame: AudioFrame): void;
  setMood(mood: MusicMood, intensity: number): void;
  ui(sound: 'move' | 'select' | 'back' | 'buy' | 'deny' | 'reward' | 'call' | 'levelup'): void;
  /** Resolves when the line ends; resolves immediately if there is no file. */
  speak(lineId: string): Promise<void>;
  stopSpeech(): void;
}
