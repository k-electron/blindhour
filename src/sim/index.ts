/**
 * The simulation. `step()` advances one STEP (1/120 s); everything else reads `state`.
 *
 * Notes for render / audio / UI:
 * - `state.agents` is a fixed pool (index === car.id, 0 = player). Draw only `alive` ones, and re-check
 *   `model` / `paint` each frame because pooled slots are reused.
 * - `state.events` only accumulates: the consumer empties it (`events.length = 0`) once per frame.
 * - Besides `state`, the Sim exposes `drift` (live chain for the HUD), `spikes` (strips across the road,
 *   draw those with `active`), `helicopter` (pose plus searchlight ground point) and `roadblock`
 *   (the block's cars are ordinary agents). All are mutated in place.
 */

import { POLICE, TRAFFIC } from '../content/cars';
import {
  type CarInput,
  type CarSpec,
  type CarState,
  type EventDef,
  type GhostTrack,
  type Impact,
  type SimWorld,
  STEP,
} from '../contracts/sim';
import type { RoadEdge, World } from '../contracts/world';
import { clamp } from '../core/math';
import { rng } from '../core/rng';
import { collideCars, collideWorld } from './collide';
import { type Ctx, newAgent, newInput, newUnit, placeCar, setMode, type Unit } from './common';
import { createRecorder } from './ghost';
import { COP_MAX, createPolice, type Helicopter, type Roadblock, type SpikeStrip } from './police';
import { createRace, type EventOpts } from './race';
import { createRivals, RIVAL_MAX, type Rival } from './rivals';
import { lanePoint, laneWidth, newHit, newPose, RoadNet } from './roadnet';
import { sampleRoute } from './route';
import { createScore, type DriftState } from './score';
import { createLanes, createTraffic, TRAFFIC_MAX } from './traffic';
import { stepCar } from './vehicle';

export type { Helicopter, Roadblock, SpikeStrip } from './police';
export type { EventOpts } from './race';
export type { DriftState } from './score';

export interface SimOptions {
  seed: number;
  player: { spec: CarSpec; model: string; paint: number; name: string };
  x: number;
  y: number;
  z: number;
  heading: number;
}

export interface Sim {
  state: SimWorld;
  drift: DriftState;
  spikes: SpikeStrip[];
  helicopter: Helicopter;
  roadblock: Roadblock;
  step(input: CarInput): void;
  startEvent(def: EventDef, opts: EventOpts): boolean;
  abortEvent(): void;
  teleport(x: number, y: number, z: number, heading: number): void;
  resetToRoad(): void;
  setPlayerSpec(spec: CarSpec, model: string, paint: number): void;
  setHeat(level: number, reason: string): void;
  clearPursuit(): void;
  recording(): GhostTrack | null;
}

/** Cars closer than this to the player run at the full 120 Hz. */
const NEAR = 75;

export function createSim(world: World, opts: SimOptions): Sim {
  const player = newAgent(0, 'player', opts.player.spec, opts.player.model);
  player.paint = opts.player.paint;
  player.name = opts.player.name;
  player.alive = true;
  placeCar(player, opts.player.spec, opts.x, opts.y, opts.z, opts.heading);

  const first = (TRAFFIC[0] as (typeof TRAFFIC)[number]).spec;
  let id = 1;
  const rivalUnits: Unit[] = [];
  const copUnits: Unit[] = [];
  const trafficUnits: Unit[] = [];
  for (let i = 0; i < RIVAL_MAX; i++) rivalUnits.push(newUnit(id++, 'rival', opts.player.spec, opts.player.model));
  for (let i = 0; i < COP_MAX; i++) copUnits.push(newUnit(id++, 'cop', first, 'police'));
  for (let i = 0; i < TRAFFIC_MAX; i++) trafficUnits.push(newUnit(id++, 'traffic', first, 'sedan'));
  const units = [...rivalUnits, ...copUnits, ...trafficUnits];

  const state: SimWorld = {
    world,
    agents: [player, ...units.map((u) => u.agent)],
    player,
    run: null,
    pursuit: {
      phase: 'none',
      heat: 0,
      busted: 0,
      evade: 0,
      units: 0,
      wrecked: 0,
      time: 0,
      bounty: 0,
      lastSeen: { x: 0, z: 0 },
    },
    events: [],
    time: 0,
    wetness: 1,
    trafficDensity: 1,
    copsEnabled: true,
    copEase: 1,
    brokenProps: new Set(),
    usedBreakers: new Set(),
  };

  const ctx: Ctx = {
    world,
    state,
    net: new RoadNet(world),
    rng: rng(opts.seed),
    tick: 0,
    units,
    emit(e) {
      // Guard against a consumer that never drains the queue.
      if (state.events.length > 500) state.events.splice(0, 250);
      state.events.push(e);
    },
  };

  const lanes = createLanes(ctx);
  const traffic = createTraffic(ctx, lanes, trafficUnits, TRAFFIC);
  const police = createPolice(ctx, lanes, copUnits, POLICE);
  const rivals = createRivals(ctx, rivalUnits);
  const score = createScore(ctx);
  const recorder = createRecorder();
  const race = createRace(ctx, rivals, police, score, recorder, traffic.clearAround);

  const env = { world, wetness: 1 };
  const impacts: Impact[] = [];
  const cars = state.agents.map((a) => a.car);
  const solid = state.agents.map((a) => a.car);
  const ghostPair = [player.car, player.car];
  /** Which units moved under physics this tick. */
  const moved = new Uint8Array(units.length);
  const gridInput = newInput();
  const looseInput = newInput();
  const hit = newHit();
  const pose = newPose();
  let lastGear = 1;
  let lastNitro = false;

  const rivalOf = (i: number) => rivals.list[i] as Rival;

  function stepPlayer(input: CarInput): void {
    const car = player.car;
    if (race.held()) {
      const { x, y, z, heading } = car;
      gridInput.throttle = input.throttle;
      gridInput.steer = input.steer;
      gridInput.handbrake = true;
      stepCar(car, gridInput, env, STEP);
      car.x = car.px = x;
      car.y = car.py = y;
      car.z = car.pz = z;
      car.heading = car.ph = heading;
      car.vx = car.vy = car.vz = car.speed = car.yawRate = 0;
      return;
    }
    stepCar(car, input, env, STEP);
  }

  function stepUnits(): void {
    const p = player.car;
    const run = state.run;
    const tick = ctx.tick;
    for (let i = 0; i < units.length; i++) {
      const u = units[i] as Unit;
      moved[i] = 0;
      const mode = u.mode;
      if (mode === 'off') continue;
      const car = u.agent.car;
      car.px = car.x;
      car.py = car.y;
      car.pz = car.z;
      car.ph = car.heading;
      u.age += STEP;
      if (mode === 'rest') {
        u.still += STEP;
        continue;
      }
      if (mode === 'ghost') {
        const r = rivalOf(i);
        if (run && run.phase !== 'grid' && run.phase !== 'countdown') rivals.playGhost(r, run.time, STEP);
        rivals.locate(r);
        continue;
      }
      // Near cars get every step, the rest every other one.
      const dx = car.x - p.x;
      const dz = car.z - p.z;
      let dt = STEP;
      if (dx * dx + dz * dz > NEAR * NEAR) {
        if ((tick + i) & 1) continue;
        dt = STEP * 2;
      }
      if (mode === 'lane') {
        if ((tick + i * 7) % 12 < 2 && (dt > STEP || (tick + i * 7) % 12 === 0)) lanes.think(u, u.lane.pace);
        lanes.move(u, dt);
        continue;
      }
      moved[i] = 1;
      if (mode === 'drive') {
        if (i < RIVAL_MAX) {
          const r = rivalOf(i);
          if (race.held()) {
            rivals.locate(r);
            moved[i] = 0;
            car.rpm =
              car.spec.idleRpm +
              (car.spec.redline - car.spec.idleRpm) * (0.2 + 0.5 * Math.abs(Math.sin(state.time * 5 + i * 2)));
            continue;
          }
          rivals.control(r, dt, race.gapTo(r), (tick + i) % 12 < 2);
        } else police.control(police.cops[i - RIVAL_MAX] as (typeof police.cops)[number], dt);
        stepCar(car, u.input, env, dt);
      } else {
        const still = Math.abs(car.speed) < 0.5 && !car.airborne;
        u.still = still ? u.still + dt : 0;
        looseInput.brake = car.speed > 2 ? 0.45 : 0;
        looseInput.handbrake = car.speed <= 2;
        stepCar(car, looseInput, env, dt);
        if (u.still > 1.5) {
          u.mode = 'rest';
          car.vx = car.vz = car.speed = car.yawRate = 0;
        }
      }
    }
  }

  function jolt(u: Unit): void {
    if (u.mode === 'ghost') return;
    if (u.mode === 'lane') lanes.release(u);
    else if (u.mode !== 'rest') return;
    setMode(u, 'loose');
  }

  function collide(): void {
    impacts.length = 0;
    // A race's closed roads stop the cars racing in it; police and traffic drive through.
    const closed = race.walls();
    collideWorld(player.car, world, state.brokenProps, impacts, closed);
    let n = 0;
    solid[n++] = player.car;
    for (let i = 0; i < units.length; i++) {
      const u = units[i] as Unit;
      if (u.mode === 'off' || u.mode === 'lane' || u.mode === 'ghost') continue;
      if (moved[i]) collideWorld(u.agent.car, world, state.brokenProps, impacts, i < RIVAL_MAX ? closed : undefined);
      solid[n++] = u.agent.car;
    }
    const movers = n;
    // A car on rails only matters if something solid is close to it.
    for (let i = 0; i < units.length; i++) {
      const u = units[i] as Unit;
      if (u.mode !== 'lane') continue;
      const c = u.agent.car;
      for (let k = 0; k < movers; k++) {
        const o = solid[k] as (typeof solid)[number];
        const dx = o.x - c.x;
        const dz = o.z - c.z;
        if (dx * dx + dz * dz < 144) {
          solid[n++] = c;
          break;
        }
      }
    }
    cars.length = n;
    for (let i = 0; i < n; i++) cars[i] = solid[i] as (typeof solid)[number];
    collideCars(cars, impacts);
    for (let i = 0; i < RIVAL_MAX; i++) {
      const u = units[i] as Unit;
      if (u.mode === 'ghost') nudge(u.agent.car);
    }
  }

  /**
   * The replayed car is solid, but it cannot give way, and it drives the player's own line: so a
   * touch shoves the player aside instead of launching them.
   */
  function nudge(ghost: CarState): void {
    const car = player.car;
    const { x, z, vx, vz, yawRate } = car;
    const first = impacts.length;
    ghostPair[0] = car;
    ghostPair[1] = ghost;
    collideCars(ghostPair, impacts);
    const push = Math.hypot(car.x - x, car.z - z);
    if (push > 0.08) {
      car.x = x + ((car.x - x) * 0.08) / push;
      car.z = z + ((car.z - z) * 0.08) / push;
    }
    const kick = Math.hypot(car.vx - vx, car.vz - vz);
    if (kick > 0.6) {
      car.vx = vx + ((car.vx - vx) * 0.6) / kick;
      car.vz = vz + ((car.vz - vz) * 0.6) / kick;
      car.speed = car.vx * Math.sin(car.heading) + car.vz * Math.cos(car.heading);
    }
    car.yawRate = yawRate + clamp(car.yawRate - yawRate, -0.15, 0.15);
    for (let k = first; k < impacts.length; k++) {
      const hit = impacts[k] as Impact;
      hit.force = Math.min(hit.force, 4);
    }
  }

  function resolveImpacts(): void {
    for (let k = 0; k < impacts.length; k++) {
      const i = impacts[k] as Impact;
      const ua = i.a > 0 ? (units[i.a - 1] as Unit) : null;
      const ub = i.b > 0 ? (units[i.b - 1] as Unit) : null;
      // Two cars on rails brushing at a junction is not a crash.
      if (ua?.mode === 'lane' && ub?.mode === 'lane') continue;
      if (i.kind === 'car') {
        // Civilians nudging each other stay on their lanes, or one shunt would cascade into a pile-up.
        const civil = ua?.agent.kind === 'traffic' && ub?.agent.kind === 'traffic' && i.force < 6;
        if (ua && !civil) jolt(ua);
        if (ub && !civil) jolt(ub);
        if (i.force > 3) {
          const a = state.agents[i.a];
          const b = state.agents[i.b];
          if (a)
            a.car.damage = Math.min(
              a.kind === 'player' || a.kind === 'rival' ? 1 : 0.99,
              a.car.damage + (i.force - 3) * 0.006,
            );
          if (b)
            b.car.damage = Math.min(
              b.kind === 'player' || b.kind === 'rival' ? 1 : 0.99,
              b.car.damage + (i.force - 3) * 0.006,
            );
        }
      } else if (i.kind === 'wall' && i.force > 6) {
        const a = state.agents[i.a];
        if (a && (a.kind === 'player' || a.kind === 'rival'))
          a.car.damage = Math.min(1, a.car.damage + (i.force - 6) * 0.006);
      }
      score.onImpact(i);
      race.onImpact(i);
      police.onImpact(i);
      // Only report what a player could hear or see.
      if (i.a === 0 || i.b === 0 || (i.force > 3 && (i.x - player.car.x) ** 2 + (i.z - player.car.z) ** 2 < 120 * 120))
        ctx.emit({ t: 'impact', impact: i });
    }
  }

  function step(input: CarInput): void {
    ctx.tick++;
    state.time += STEP;
    env.wetness = state.wetness;

    stepPlayer(input);
    stepUnits();
    police.update(STEP);
    collide();
    resolveImpacts();
    race.update(STEP);
    score.update(STEP);

    if (ctx.tick % 12 === 5) {
      const run = state.run;
      const factor = !run || run.phase === 'done' ? 1 : run.def.type === 'drag' ? 0 : 0.35;
      traffic.manage(factor);
    }

    const car = player.car;
    if (car.gear !== lastGear) {
      lastGear = car.gear;
      ctx.emit({ t: 'gear', agent: car.id, gear: car.gear });
    }
    if (car.nitroOn !== lastNitro) {
      lastNitro = car.nitroOn;
      ctx.emit({ t: 'nitro', agent: car.id, on: car.nitroOn });
    }
  }

  function teleport(x: number, y: number, z: number, heading: number): void {
    const car = player.car;
    const far = (x - car.x) ** 2 + (z - car.z) ** 2 > 200 * 200;
    const { damage, nitro } = car;
    placeCar(player, car.spec, x, y, z, heading);
    car.damage = damage;
    car.nitro = nitro;
    if (far) {
      if (state.pursuit.phase !== 'none') police.clear();
      police.removeAll();
      traffic.populate();
    } else traffic.clearAround(x, z, 12);
  }

  function resetToRoad(): void {
    const car = player.car;
    const run = state.run;
    const { damage, nitro, spiked } = car;
    if (run && run.phase === 'live' && run.def.type !== 'escape' && run.def.type !== 'outlaw') {
      sampleRoute(run.route, race.rejoin(), pose);
    } else {
      if (!world.nearestRoad(car.x, car.z, car.y, 600, hit)) return;
      const e = world.edges[hit.edge] as RoadEdge;
      const dir: 1 | -1 = Math.cos(hit.heading - car.heading) >= 0 ? 1 : -1;
      const s = clamp(dir === 1 ? hit.s : e.length - hit.s, 3, e.length - 3);
      lanePoint(e, dir, s, laneWidth(e) * 0.5, pose);
    }
    placeCar(player, car.spec, pose.x, pose.y, pose.z, pose.h);
    car.damage = damage;
    car.nitro = nitro;
    car.spiked = spiked;
    traffic.clearAround(pose.x, pose.z, 14);
  }

  traffic.populate();

  return {
    state,
    drift: score.drift,
    spikes: police.spikes,
    helicopter: police.helicopter,
    roadblock: police.roadblock,
    step,
    startEvent: race.start,
    abortEvent: race.abort,
    teleport,
    resetToRoad,
    setPlayerSpec(spec, model, paint) {
      player.car.spec = spec;
      player.model = model;
      player.paint = paint;
    },
    setHeat: police.setHeat,
    clearPursuit: police.clear,
    recording: recorder.track,
  };
}
