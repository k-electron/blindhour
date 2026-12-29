/** SIM CONTRACT — deterministic, fixed-step, no three.js / DOM / Math.random (use core/rng). */
import type { Route, World } from './world';

export const STEP = 1 / 120;

export interface CarInput {
  throttle: number; // 0..1
  brake: number; // 0..1 (reverses when stopped)
  steer: number; // -1 left .. +1 right
  handbrake: boolean;
  nitro: boolean;
}

/** Physical description after upgrades. Produced by content/cars + tuning. */
export interface CarSpec {
  id: string;
  mass: number; // kg
  topSpeed: number; // m/s, without nitro
  /** Peak acceleration m/s² at low speed, fades towards topSpeed. */
  accel: number;
  brake: number; // m/s²
  /** Lateral grip in g on dry asphalt. */
  grip: number;
  /** 0 = planted, 1 = loves to slide. */
  drift: number;
  /** Steering responsiveness multiplier ~0.8..1.2. */
  handling: number;
  /** Nitro accel bonus m/s² and tank seconds. */
  nitroPower: number;
  nitroTank: number;
  gears: number;
  idleRpm: number;
  redline: number;
  /** Half extents for collision. */
  hx: number;
  hy: number;
  hz: number;
  wheelBase: number;
  track: number;
  wheelRadius: number;
}

export interface CarState {
  id: number;
  spec: CarSpec;
  x: number;
  y: number;
  z: number;
  /** Previous-step pose for render interpolation. */
  px: number;
  py: number;
  pz: number;
  ph: number;
  heading: number;
  /** Visual body attitude from ground normal + suspension. */
  pitch: number;
  roll: number;
  vx: number;
  vy: number;
  vz: number;
  yawRate: number;
  /** Signed forward speed m/s. */
  speed: number;
  /** Slip angle in radians (signed). |slip| > ~0.25 while drifting. */
  slip: number;
  drifting: boolean;
  airborne: boolean;
  /** Seconds in the air on the current/last jump. */
  airTime: number;
  steer: number; // smoothed front wheel angle, rad, + = right
  wheelSpin: number; // accumulated wheel rotation, rad
  gear: number; // -1 R, 0 N, 1..n
  rpm: number;
  throttle: number;
  braking: boolean;
  nitro: number; // 0..1 of tank
  nitroOn: boolean;
  /** 0..1 damage. Visual for player, functional for cops / rivals in pursuits. */
  damage: number;
  /** Seconds of remaining disable (spike strip, breaker, takedown). */
  disabled: number;
  /** Tyres popped: grip and speed capped until repaired. */
  spiked: boolean;
  onRoad: boolean;
  surface: import('./world').Surface;
}

export interface Impact {
  a: number;
  /** Other car id, or -1 for the world. */
  b: number;
  x: number;
  y: number;
  z: number;
  /** Relative normal speed m/s. */
  force: number;
  kind: 'car' | 'wall' | 'prop' | 'land';
  propIndex: number;
}

export type AgentKind = 'player' | 'rival' | 'traffic' | 'cop' | 'swat' | 'interceptor';

export interface Agent {
  car: CarState;
  kind: AgentKind;
  /** content car id for rendering */
  model: string;
  paint: number; // hex colour
  name: string;
  /** Siren active. */
  siren: boolean;
  alive: boolean;
}

export type EventType =
  | 'circuit'
  | 'sprint'
  | 'drag'
  | 'drift'
  | 'timeattack'
  | 'speedtrap'
  | 'knockout'
  | 'escape'
  | 'outlaw'
  | 'duel'
  | 'touge'
  | 'delivery';

export interface EventDef {
  id: string;
  type: EventType;
  name: string;
  district: import('./world').DistrictId;
  /** Waypoints (x,z). Route is snapped to roads. First = start line. Closed for circuit/knockout/drift circuits. */
  waypoints: Array<{ x: number; z: number }>;
  laps: number;
  rivals: number;
  /** 0..1 */
  difficulty: number;
  /** Target for drift score, time attack seconds, speedtrap total km/h, outlaw damage, etc. [bronze, silver, gold] */
  targets?: [number, number, number];
  cash: number;
  rep: number;
  /** Rep level needed. */
  unlockLevel: number;
  /** Heat the event starts with, 0 = none. */
  heat: number;
  chapter?: number;
  boss?: string;
  blurb: string;
}

export interface RacerProgress {
  agent: number;
  name: string;
  /** Metres along the route, including laps. */
  dist: number;
  lap: number;
  position: number;
  finished: boolean;
  time: number;
  eliminated: boolean;
  /** Score for drift/speedtrap. */
  score: number;
}

export interface EventResult {
  eventId: string;
  won: boolean;
  /** 0 = failed, 1 bronze, 2 silver, 3 gold (races: 3rd/2nd/1st). */
  medal: 0 | 1 | 2 | 3;
  position: number;
  time: number;
  score: number;
  cash: number;
  rep: number;
  standings: RacerProgress[];
  bestLap: number;
}

/** A corner on a race route that the driver must be told about: a turn at a junction, or a sharp bend. */
export interface RouteTurn {
  /** Metres along one lap of the route, at the apex. */
  s: number;
  x: number;
  y: number;
  z: number;
  /** Heading on the way in, before the turn. */
  heading: number;
  /** Heading change, radians. Positive turns right (heading decreases), negative turns left. */
  angle: number;
  /** Road width at the apex. */
  width: number;
}

/** A barrier across the mouth of a road that is not on the route. Solid for racers; police and traffic pass. */
export interface RouteBarrier {
  /** Metres along one lap of the route at the junction. */
  s: number;
  /** Centre of the barrier, on the road surface. */
  x: number;
  y: number;
  z: number;
  /** Direction the barrier faces: out of the closed road, towards the junction. */
  heading: number;
  width: number;
  /** Which way its arrows point, as read by a driver facing it from the junction: 1 right, -1 left. */
  point: 1 | -1;
}

export interface EventRun {
  def: EventDef;
  route: Route;
  phase: 'grid' | 'countdown' | 'live' | 'done';
  /** Seconds left in countdown. */
  countdown: number;
  time: number;
  racers: RacerProgress[];
  /** Index of the next checkpoint in `checkpoints`. */
  nextCheckpoint: number;
  checkpoints: Array<{ x: number; y: number; z: number; heading: number; width: number }>;
  /** Time left for timed types, else -1. */
  timeLeft: number;
  score: number;
  wrongWay: boolean;
  /** Corners in route order. Empty for events without a fixed route (escape, outlaw). */
  turns: RouteTurn[];
  /** Closed side roads in route order. Empty for escape and outlaw. */
  barriers: RouteBarrier[];
  /** Metres along the current lap of the route, for the player. */
  routeS: number;
  /** Seconds the player has been away from the route, 0 while on it. */
  offRoute: number;
  result: EventResult | null;
}

export type PursuitPhase = 'none' | 'chase' | 'search' | 'busted' | 'escaped';

export interface PursuitState {
  phase: PursuitPhase;
  heat: number; // 0..5 (float; integer part = level)
  /** 0..1 busted meter. */
  busted: number;
  /** 0..1 evade progress while in 'search'. */
  evade: number;
  units: number;
  wrecked: number;
  time: number;
  /** Cost to state in $; feeds rep. */
  bounty: number;
  lastSeen: { x: number; z: number };
}

/** Everything that happened during a step; consumers (audio, fx, ui, progression) read it, then it's cleared. */
export type SimEvent =
  | { t: 'impact'; impact: Impact }
  | { t: 'nearmiss'; agent: number; gap: number }
  | { t: 'drift-end'; points: number; time: number }
  | { t: 'jump'; time: number; dist: number }
  | { t: 'gear'; agent: number; gear: number }
  | { t: 'nitro'; agent: number; on: boolean }
  | { t: 'checkpoint'; index: number; split: number }
  | { t: 'lap'; lap: number; time: number }
  | { t: 'countdown'; n: number }
  | { t: 'position'; from: number; to: number }
  | { t: 'eliminated'; agent: number }
  | { t: 'event-end'; result: EventResult }
  | { t: 'pursuit-start'; reason: string }
  | { t: 'heat'; level: number }
  | { t: 'cop-wrecked'; agent: number }
  | { t: 'breaker'; id: number }
  | { t: 'spike'; agent: number }
  | { t: 'roadblock'; x: number; z: number }
  | { t: 'escaped'; heat: number; bounty: number }
  | { t: 'busted'; heat: number; bounty: number }
  | { t: 'radio'; line: string }
  | { t: 'poi'; id: string }
  | { t: 'speedcam'; id: string; kmh: number };

export interface SimWorld {
  world: World;
  agents: Agent[];
  /** agents[playerIndex] is the player; always 0. */
  player: Agent;
  run: EventRun | null;
  pursuit: PursuitState;
  events: SimEvent[];
  time: number;
  /** Tyre grip multiplier: 1 dry, ~0.88 soaked. */
  wetness: number;
  trafficDensity: number;
  copsEnabled: boolean;
  /** Player-set forgiveness: >1 makes busting slower and escaping quicker, <1 the opposite. */
  copEase: number;
  brokenProps: Set<number>;
  usedBreakers: Set<number>;
}

/** Telemetry sample recorded at 10 Hz: the final rival is driven by the player's own recorded lines. */
export interface GhostTrack {
  eventId: string;
  time: number;
  /** [t, x, y, z, heading, speed] * n */
  data: number[];
}
