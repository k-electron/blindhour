import type { Agent, AgentKind, CarInput, CarSpec, SimEvent, SimWorld, STEP } from '../contracts/sim';
import type { World } from '../contracts/world';
import type { Rng } from '../core/rng';
import type { RoadNet } from './roadnet';
import { createCar, resetCarDynamics } from './vehicle';

export type Dt = typeof STEP | number;

/**
 * off: in the pool. lane: kinematic lane follower. drive: physics car with an AI driver.
 * loose: physics car nobody is driving. rest: parked, only reacts when hit. ghost: replays a track.
 */
export type Mode = 'off' | 'lane' | 'drive' | 'loose' | 'rest' | 'ghost';

/** Lane-following state (traffic and patrol cars). */
export interface Lane {
  edge: number;
  dir: 1 | -1;
  /** Distance travelled along the edge in the travel direction. */
  s: number;
  lane: number;
  next: number;
  nextDir: 1 | -1;
  turning: boolean;
  /** Quadratic bezier through a junction. */
  x0: number;
  y0: number;
  z0: number;
  cx: number;
  cz: number;
  x2: number;
  y2: number;
  z2: number;
  t: number;
  len: number;
  exitS: number;
  /** Node currently reserved by this car, -1 none. */
  node: number;
  v: number;
  want: number;
  /** Personal pace multiplier. */
  pace: number;
  stopped: number;
  /** Sideways detour (+ = right) around something parked in the lane. */
  swerve: number;
  swerveGoal: number;
}

export interface Unit {
  agent: Agent;
  input: CarInput;
  mode: Mode;
  lane: Lane;
  /** Seconds in the current mode. */
  age: number;
  /** Seconds a loose car has been nearly still. */
  still: number;
}

export interface Ctx {
  world: World;
  state: SimWorld;
  net: RoadNet;
  rng: Rng;
  tick: number;
  /** All non-player units, index = agent id - 1. */
  units: Unit[];
  emit(e: SimEvent): void;
}

export const newInput = (): CarInput => ({ throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false });

const newLane = (): Lane => ({
  edge: 0,
  dir: 1,
  s: 0,
  lane: 0,
  next: -1,
  nextDir: 1,
  turning: false,
  x0: 0,
  y0: 0,
  z0: 0,
  cx: 0,
  cz: 0,
  x2: 0,
  y2: 0,
  z2: 0,
  t: 0,
  len: 1,
  exitS: 0,
  node: -1,
  v: 0,
  want: 0,
  pace: 1,
  stopped: 0,
  swerve: 0,
  swerveGoal: 0,
});

export function newAgent(id: number, kind: AgentKind, spec: CarSpec, model: string): Agent {
  return {
    car: createCar(id, spec, 0, 0, 0, 0),
    kind,
    model,
    paint: 0x888888,
    name: '',
    siren: false,
    alive: false,
  };
}

export function newUnit(id: number, kind: AgentKind, spec: CarSpec, model: string): Unit {
  return { agent: newAgent(id, kind, spec, model), input: newInput(), mode: 'off', lane: newLane(), age: 0, still: 0 };
}

/** Bring a pooled car back fresh at a pose. Spawns are rare, so the temporary CarState is fine. */
export function placeCar(
  agent: Agent,
  spec: CarSpec,
  x: number,
  y: number,
  z: number,
  heading: number,
  speed = 0,
): void {
  const car = agent.car;
  Object.assign(car, createCar(car.id, spec, x, y, z, heading));
  resetCarDynamics(car);
  car.px = x;
  car.py = y;
  car.pz = z;
  car.ph = heading;
  car.speed = speed;
  car.vx = Math.sin(heading) * speed;
  car.vz = Math.cos(heading) * speed;
}

export function setMode(u: Unit, mode: Mode): void {
  u.mode = mode;
  u.age = 0;
  u.still = 0;
  u.agent.alive = mode !== 'off';
  if (mode === 'off') {
    u.agent.siren = false;
    u.lane.node = -1;
  }
}

export const dist2 = (ax: number, az: number, bx: number, bz: number) => (ax - bx) ** 2 + (az - bz) ** 2;
