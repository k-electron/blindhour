/**
 * Civilian traffic. Cars ride the lane graph kinematically (cheap) until something hits them, then they
 * become ordinary physics bodies. The lane follower is shared with patrolling police.
 */

import type { CarDef } from '../contracts/game';
import type { RoadClass, RoadEdge } from '../contracts/world';
import { clamp, moveTowards, wrapAngle } from '../core/math';
import { pick, range } from '../core/rng';
import { type Ctx, dist2, placeCar, setMode, type Unit } from './common';
import { lanePoint, laneWidth, newHit, newPose, SPEED_LIMIT } from './roadnet';

export const TRAFFIC_MAX = 40;
const PAINTS = [0xd9dde2, 0x20242c, 0x8b1e2d, 0x1f4e79, 0xb9a46a, 0x3f5d4a, 0x6c6f75, 0xc4622d];
const SIGNAL_PERIOD = 9;

const pose = newPose();
const ahead = newPose();
const hit = newHit();

export function headingFrom(e: RoadEdge, node: number): number {
  lanePoint(e, e.a === node ? 1 : -1, Math.min(8, e.length * 0.3), 0, pose);
  const h = pose.h;
  return h;
}

const offsetOf = (e: RoadEdge, lane: number) => laneWidth(e) * (Math.min(lane, e.lanes - 1) + 0.5);
const turnRadius = (e: RoadEdge, pad: number) => Math.min(Math.max(pad + 1.5, 5), e.length * 0.45);

export function createLanes(ctx: Ctx) {
  const n = ctx.world.nodes.length;
  const holder = new Int32Array(n).fill(-1);
  const until = new Float64Array(n);

  /** Choose where to go at the end of the current edge; straight on is most likely. */
  function chooseNext(u: Unit): void {
    const l = u.lane;
    const e = ctx.world.edges[l.edge] as RoadEdge;
    const nodeId = l.dir === 1 ? e.b : e.a;
    const node = ctx.world.nodes[nodeId];
    l.next = l.edge;
    l.nextDir = l.dir === 1 ? -1 : 1;
    if (!node || node.edges.length < 2) return;
    lanePoint(e, l.dir, e.length - 1, 0, pose);
    const inH = pose.h;
    let total = 0;
    for (let pass = 0; pass < 2; pass++) {
      let roll = pass === 1 ? ctx.rng() * total : 0;
      for (let i = 0; i < node.edges.length; i++) {
        const id = node.edges[i] as number;
        const o = ctx.world.edges[id];
        if (!o || id === l.edge) continue;
        const turn = Math.abs(wrapAngle(headingFrom(o, nodeId) - inH));
        let w = turn < 0.5 ? 4 : turn < 2.1 ? 1 : 0.05;
        if (o.cls === 'alley' || o.cls === 'dirt') w *= 0.12;
        if (pass === 0) total += w;
        else {
          roll -= w;
          l.next = id;
          l.nextDir = o.a === nodeId ? 1 : -1;
          if (roll <= 0) return;
        }
      }
    }
  }

  function enter(u: Unit, edge: number, dir: 1 | -1, s: number, lane: number): void {
    const l = u.lane;
    const e = ctx.world.edges[edge] as RoadEdge;
    l.edge = edge;
    l.dir = dir;
    l.s = s;
    l.lane = Math.min(lane, Math.max(0, e.lanes - 1));
    l.turning = false;
    chooseNext(u);
  }

  function release(u: Unit): void {
    const node = u.lane.node;
    if (node >= 0 && holder[node] === u.agent.car.id) holder[node] = -1;
    u.lane.node = -1;
  }

  function startTurn(u: Unit): void {
    const l = u.lane;
    const e = ctx.world.edges[l.edge] as RoadEdge;
    const o = ctx.world.edges[l.next] as RoadEdge;
    const nodeId = l.dir === 1 ? e.b : e.a;
    const pad = ctx.world.nodes[nodeId]?.pad ?? 0;
    lanePoint(e, l.dir, l.s, offsetOf(e, l.lane) + l.swerve, pose);
    l.exitS = turnRadius(o, pad);
    lanePoint(o, l.nextDir, l.exitS, offsetOf(o, l.lane), ahead);
    l.x0 = pose.x;
    l.y0 = pose.y;
    l.z0 = pose.z;
    l.x2 = ahead.x;
    l.y2 = ahead.y;
    l.z2 = ahead.z;
    const d = Math.hypot(ahead.x - pose.x, ahead.z - pose.z);
    // Control point where the entry and exit tangents meet, so the arc leaves and joins smoothly.
    const ax = Math.sin(pose.h);
    const az = Math.cos(pose.h);
    const bx = Math.sin(ahead.h);
    const bz = Math.cos(ahead.h);
    const den = ax * bz - az * bx;
    let k = Math.abs(den) > 0.2 ? ((ahead.x - pose.x) * bz - (ahead.z - pose.z) * bx) / den : d / 2;
    if (l.next === l.edge) k = d * 0.9;
    k = clamp(k, 0, d * 1.2);
    l.cx = pose.x + ax * k;
    l.cz = pose.z + az * k;
    l.len = Math.max(1, (d + Math.hypot(l.cx - l.x0, l.cz - l.z0) + Math.hypot(l.x2 - l.cx, l.z2 - l.cz)) / 2);
    l.t = 0;
    l.turning = true;
  }

  /** Write the car's pose from its lane state. */
  function applyPose(u: Unit, dt: number): void {
    const l = u.lane;
    const car = u.agent.car;
    let x: number;
    let y: number;
    let z: number;
    let h: number;
    if (l.turning) {
      const t = l.t;
      const m = 1 - t;
      x = m * m * l.x0 + 2 * m * t * l.cx + t * t * l.x2;
      z = m * m * l.z0 + 2 * m * t * l.cz + t * t * l.z2;
      y = l.y0 + (l.y2 - l.y0) * t;
      const dx = m * (l.cx - l.x0) + t * (l.x2 - l.cx);
      const dz = m * (l.cz - l.z0) + t * (l.z2 - l.cz);
      h = Math.abs(dx) + Math.abs(dz) > 1e-4 ? Math.atan2(dx, dz) : car.heading;
    } else {
      const e = ctx.world.edges[l.edge] as RoadEdge;
      lanePoint(e, l.dir, l.s, offsetOf(e, l.lane) + l.swerve, pose);
      x = pose.x;
      y = pose.y;
      z = pose.z;
      h = pose.h;
    }
    const dh = wrapAngle(h - car.heading);
    car.yawRate = dt > 0 ? dh / dt : 0;
    car.steer = l.v > 1 ? clamp((-car.yawRate * car.spec.wheelBase) / l.v, -0.5, 0.5) : 0;
    // Nose up on climbs (pitch > 0 is nose down).
    if (l.v > 0.5 && dt > 0) car.pitch = -Math.atan2(y - car.y, l.v * dt);
    car.roll = 0;
    car.x = x;
    car.y = y;
    car.z = z;
    car.heading = h;
    car.speed = l.v;
    car.vx = Math.sin(h) * l.v;
    car.vy = 0;
    car.vz = Math.cos(h) * l.v;
    car.wheelSpin += (l.v * dt) / car.spec.wheelRadius;
    car.rpm = car.spec.idleRpm + (car.spec.redline - car.spec.idleRpm) * clamp(l.v / 30, 0, 0.6);
    car.gear = l.v < 0.5 ? 0 : 1 + Math.min(car.spec.gears - 1, Math.floor(l.v / 9));
    car.onRoad = true;
    car.surface = 'asphalt';
  }

  function move(u: Unit, dt: number): void {
    const l = u.lane;
    const braking = l.want < l.v - 0.5;
    l.v = moveTowards(l.v, l.want, (braking ? 9 : 3) * dt);
    u.agent.car.braking = braking;
    u.agent.car.throttle = braking ? 0 : 0.35;
    l.stopped = l.v < 0.3 ? l.stopped + dt : 0;
    l.swerve = moveTowards(l.swerve, l.swerveGoal, 1.6 * dt);
    let step = l.v * dt;
    if (l.turning) {
      l.t += step / l.len;
      if (l.t >= 1) {
        const over = (l.t - 1) * l.len;
        enter(u, l.next, l.nextDir, l.exitS + over, l.lane);
      }
    } else {
      const e = ctx.world.edges[l.edge] as RoadEdge;
      const nodeId = l.dir === 1 ? e.b : e.a;
      const r = turnRadius(e, ctx.world.nodes[nodeId]?.pad ?? 0);
      const end = e.length - r;
      if (l.s + step >= end) {
        step = Math.max(0, end - l.s);
        l.s += step;
        startTurn(u);
      } else l.s += step;
      if (l.node >= 0 && l.node !== nodeId && l.s > 12) release(u);
    }
    applyPose(u, dt);
  }

  /** Decide the target speed: road limit, the car in front, red lights and busy junctions. */
  function think(u: Unit, pace: number): void {
    const l = u.lane;
    const car = u.agent.car;
    const e = ctx.world.edges[l.edge] as RoadEdge;
    let want = SPEED_LIMIT[e.cls] * pace;
    const fx = Math.sin(car.heading);
    const fz = Math.cos(car.heading);
    const agents = ctx.state.agents;
    // Waiting this long means a standoff: creep past cross traffic instead of locking the junction.
    const fedUp = l.stopped > 6;
    let near = Number.POSITIVE_INFINITY;
    let detour = 0;
    let detourFor = false;
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      if (!a?.alive || a === u.agent) continue;
      const dx = a.car.x - car.x;
      const dz = a.car.z - car.z;
      const f = dx * fx + dz * fz;
      if (f <= 0 || f > 45 || Math.abs(a.car.y - car.y) > 3) continue;
      const side = -dx * fz + dz * fx;
      const width = car.spec.hx + a.car.spec.hx + 0.5;
      // Keep watching a parked obstacle while alongside, so the car does not cut back into it.
      const parked = Math.abs(a.car.speed) < 0.5 && (i === 0 || ctx.units[i - 1]?.mode !== 'lane');
      if (parked && f < 14 && l.swerveGoal !== 0 && Math.abs(side - l.swerveGoal + l.swerve) < width + 0.5)
        detourFor = true;
      if (Math.abs(side) > width) continue;
      if (parked && f < 16 && l.stopped > 2.5) {
        const need = width + 0.4;
        detour = side > 0 ? side - need : side + need;
        continue;
      }
      if (fedUp && !parked && Math.sin(a.car.heading) * fx + Math.cos(a.car.heading) * fz < 0.5) continue;
      const gap = f - car.spec.hz - a.car.spec.hz - 2.5;
      const lead = Math.max(0, a.car.vx * fx + a.car.vz * fz);
      const limit = gap <= 0 ? 0 : lead + Math.sqrt(2 * 4 * gap);
      if (limit < near) near = limit;
    }
    want = Math.min(want, near);
    if (detour !== 0) {
      const lw = laneWidth(e);
      l.swerveGoal = clamp(l.swerve + detour, -lw * 2.2, lw * 0.9);
    } else if (!detourFor) l.swerveGoal = 0;
    if (l.swerve !== 0 || l.swerveGoal !== 0) want = Math.min(want, 5);
    if (!l.turning) {
      const nodeId = l.dir === 1 ? e.b : e.a;
      const node = ctx.world.nodes[nodeId];
      const r = turnRadius(e, node?.pad ?? 0);
      const d = e.length - r - l.s;
      if (d < 30) {
        // Slow for the corner itself.
        lanePoint(e, l.dir, e.length - 1, 0, pose);
        const next = ctx.world.edges[l.next] as RoadEdge;
        const turn = Math.abs(wrapAngle(headingFrom(next, nodeId) - pose.h));
        if (turn > 0.5) want = Math.min(want, 7 + Math.max(0, d) * 0.35);
      }
      if (node && node.pad > 0 && d < 32) {
        const line = Math.max(0, d - 1);
        let stop = false;
        if (node.signal) {
          const axis = Math.abs(Math.sin(car.heading)) > 0.7 ? 1 : 0;
          const green = (Math.floor((ctx.state.time + nodeId * 3.7) / SIGNAL_PERIOD) & 1) === axis;
          // Loose rule: a driver too close to stop just carries on.
          stop = !green && l.v * l.v < 2 * 7 * Math.max(line, 0.5) && l.node !== nodeId;
        }
        // Only the car that can actually go claims the junction, or a queued one would deadlock it.
        const blocked = near < 1.5 && d > 1.5;
        if (blocked && l.node === nodeId) release(u);
        if (!stop && !blocked && d < 12) {
          const h = holder[nodeId] as number;
          if (!fedUp && h >= 0 && h !== car.id && (until[nodeId] as number) > ctx.state.time) stop = true;
          else if (l.node !== nodeId || l.v > 0.3) {
            if (l.node !== nodeId) release(u);
            holder[nodeId] = car.id;
            until[nodeId] = ctx.state.time + 4;
            l.node = nodeId;
          }
        }
        if (stop) want = Math.min(want, Math.sqrt(2 * 5 * line));
      }
    }
    l.want = want < 0.4 ? 0 : want;
  }

  /** Put a unit on the road at a hit found by nearestRoad. */
  function place(u: Unit, def: CarDef, edge: number, dir: 1 | -1, s: number, lane: number): void {
    const l = u.lane;
    const e = ctx.world.edges[edge] as RoadEdge;
    l.node = -1;
    enter(u, edge, dir, s, lane);
    l.v = SPEED_LIMIT[e.cls] * l.pace * 0.9;
    l.want = l.v;
    l.stopped = 0;
    l.swerve = l.swerveGoal = 0;
    lanePoint(e, dir, s, offsetOf(e, l.lane), pose);
    placeCar(u.agent, def.spec, pose.x, pose.y, pose.z, pose.h, l.v);
    setMode(u, 'lane');
  }

  return { move, think, place, release };
}
export type Lanes = ReturnType<typeof createLanes>;

/** How far along (in travel direction) and which way a random road near a ring point is. */
export function findSpawn(
  ctx: Ctx,
  rMin: number,
  rMax: number,
  rearMin: number,
  skip: (cls: RoadClass) => boolean,
  out: { edge: number; dir: 1 | -1; s: number; lane: number; x: number; y: number; z: number },
): boolean {
  const p = ctx.state.player.car;
  const fx = Math.sin(p.heading);
  const fz = Math.cos(p.heading);
  // Ahead-biased: most of the ring a driver will reach is in front.
  const ang = p.heading + (ctx.rng() < 0.7 ? range(ctx.rng, -1.6, 1.6) : range(ctx.rng, 1.6, 4.7));
  const r = range(ctx.rng, rMin, rMax);
  const x = p.x + Math.sin(ang) * r;
  const z = p.z + Math.cos(ang) * r;
  if (!ctx.world.nearestRoad(x, z, p.y, 70, hit)) return false;
  const e = ctx.world.edges[hit.edge] as RoadEdge;
  if (skip(e.cls) || e.length < 16) return false;
  const dir: 1 | -1 = ctx.rng() < 0.5 ? 1 : -1;
  const s = clamp(dir === 1 ? hit.s : e.length - hit.s, 7, e.length - 8);
  const lane = Math.floor(ctx.rng() * e.lanes);
  lanePoint(e, dir, s, offsetOf(e, lane), pose);
  const dx = pose.x - p.x;
  const dz = pose.z - p.z;
  const d = Math.hypot(dx, dz);
  if (d > rMax + 40) return false;
  // Never in plain view: straight ahead needs real distance, elsewhere a bit less.
  const front = (dx * fx + dz * fz) / (d || 1);
  if (d < (front > 0.75 ? rMin : rearMin)) return false;
  const agents = ctx.state.agents;
  for (let i = 0; i < agents.length; i++) {
    const a = agents[i];
    if (a?.alive && dist2(a.car.x, a.car.z, pose.x, pose.z) < 16 * 16) return false;
  }
  out.edge = hit.edge;
  out.dir = dir;
  out.s = s;
  out.lane = lane;
  out.x = pose.x;
  out.y = pose.y;
  out.z = pose.z;
  return true;
}
export const newSpawn = () => ({ edge: 0, dir: 1 as 1 | -1, s: 0, lane: 0, x: 0, y: 0, z: 0 });

export function createTraffic(ctx: Ctx, lanes: Lanes, units: Unit[], defs: CarDef[]) {
  const spawn = newSpawn();
  const skip = (c: RoadClass) => c === 'dirt' || (c === 'alley' && ctx.rng() < 0.85);
  const trucks = (d: CarDef) => d.id === 'truck' || d.id === 'bus';

  function add(rMin: number, rMax: number, rearMin: number): boolean {
    const u = units.find(isOff);
    if (!u || !findSpawn(ctx, rMin, rMax, rearMin, skip, spawn)) return false;
    let def = pick(ctx.rng, defs);
    const cls = (ctx.world.edges[spawn.edge] as RoadEdge).cls;
    // Heavy vehicles are the exception, and keep off the narrow and twisty roads.
    if (trucks(def) && (ctx.rng() < 0.65 || cls === 'alley' || cls === 'mountain'))
      def = defs.find((d) => d.id === (ctx.rng() < 0.5 ? 'sedan' : 'hatch')) ?? def;
    u.agent.model = def.id;
    u.agent.name = def.model;
    u.agent.paint = def.id === 'taxi' || def.id === 'bus' ? def.look.paint : pick(ctx.rng, PAINTS);
    u.lane.pace = range(ctx.rng, 0.82, 1.08) * (trucks(def) ? 0.85 : 1);
    lanes.place(u, def, spawn.edge, spawn.dir, spawn.s, spawn.lane);
    return true;
  }
  const isOff = (u: Unit) => u.mode === 'off';

  function remove(u: Unit): void {
    lanes.release(u);
    setMode(u, 'off');
  }

  /** Population control, run at 10 Hz. */
  function manage(factor: number): void {
    const p = ctx.state.player.car;
    const want = Math.round(TRAFFIC_MAX * clamp(ctx.state.trafficDensity, 0, 1) * factor);
    const fx = Math.sin(p.heading);
    const fz = Math.cos(p.heading);
    let live = 0;
    for (let i = 0; i < units.length; i++) {
      const u = units[i] as Unit;
      if (u.mode === 'off') continue;
      const car = u.agent.car;
      const dx = car.x - p.x;
      const dz = car.z - p.z;
      const d2 = dx * dx + dz * dz;
      const behind = dx * fx + dz * fz < 0;
      const gone = d2 > 340 * 340 || (behind && d2 > 200 * 200);
      const wreck = u.mode !== 'lane' && u.still > 4 && (d2 > 90 * 90 || (behind && d2 > 35 * 35));
      const jammed = u.mode === 'lane' && u.lane.stopped > 9 && (d2 > 90 * 90 || (behind && d2 > 45 * 45));
      // A queue that will never move is cleared from behind the camera.
      const stale = u.mode === 'lane' && u.lane.stopped > 16 && d2 > 22 * 22 && dx * fx + dz * fz < 0.5 * Math.sqrt(d2);
      if (gone || wreck || jammed || stale || (live >= want && d2 > 150 * 150)) remove(u);
      else live++;
    }
    for (let tries = 0; tries < 6 && live < want; tries++) if (add(190, 300, 120)) live++;
  }

  /** Fill the streets around a new position (game start, teleport). */
  function populate(): void {
    for (const u of units) if (u.mode !== 'off') remove(u);
    const want = Math.round(TRAFFIC_MAX * clamp(ctx.state.trafficDensity, 0, 1));
    let live = 0;
    for (let tries = 0; tries < 400 && live < want; tries++) if (add(30, 300, 30)) live++;
  }

  function clearAround(x: number, z: number, r: number): void {
    for (const u of units) if (u.mode !== 'off' && dist2(u.agent.car.x, u.agent.car.z, x, z) < r * r) remove(u);
  }

  return { manage, populate, clearAround, remove };
}
