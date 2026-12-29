/** Night Division: patrols, pursuit state, tactics, roadblocks, spike strips, air support and breakers. */

import type { CarDef } from '../contracts/game';
import type { AgentKind, CarSpec, Impact } from '../contracts/sim';
import type { PursuitBreaker, RoadClass, RoadEdge } from '../contracts/world';
import { clamp, clamp01, damp, wrapAngle } from '../core/math';
import { range } from '../core/rng';
import { type Ctx, dist2, placeCar, setMode, type Unit } from './common';
import { drive, hold, newUnstick, type Unstick, unstick } from './driver';
import { DISTRICT_NAME, type RadioKind, radioLine } from './radio';
import { lanePoint, newHit, newPose, SPEED_LIMIT } from './roadnet';
import { findSpawn, headingFrom, type Lanes, newSpawn } from './traffic';

export const COP_MAX = 10;
const UNITS_AT = [0, 2, 3, 4, 5, 6];
const SPEED_AT = [0.9, 0.86, 0.91, 0.99, 1.04, 1.1];

export interface SpikeStrip {
  active: boolean;
  x: number;
  y: number;
  z: number;
  /** Heading of the road; the strip lies across it. */
  heading: number;
  halfWidth: number;
}
export interface Helicopter {
  active: boolean;
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Where the searchlight hits the ground. */
  lightX: number;
  lightY: number;
  lightZ: number;
}
export interface Roadblock {
  active: boolean;
  x: number;
  y: number;
  z: number;
  /** Direction of travel the block faces. */
  heading: number;
  /** Signed lateral offset (+ right of `heading`) of the gap's centre. */
  gap: number;
}

type Task = 'patrol' | 'chase' | 'block' | 'out';
type Tactic = 'follow' | 'pit' | 'front' | 'left' | 'right';

interface Cop {
  u: Unit;
  task: Task;
  tactic: Tactic;
  path: Int32Array;
  pathLen: number;
  pathI: number;
  repath: number;
  firstEdge: number;
  sees: boolean;
  direct: boolean;
  tx: number;
  tz: number;
  vt: number;
  stuck: Unstick;
  outFor: number;
}

export function createPolice(ctx: Ctx, lanes: Lanes, units: Unit[], defs: CarDef[]) {
  const byId = (id: string) => defs.find((d) => d.id === id) ?? (defs[0] as CarDef);
  const DEF: Record<'cop' | 'swat' | 'interceptor', CarDef> = {
    cop: byId('police'),
    swat: byId('policesuv'),
    interceptor: byId('interceptor'),
  };
  const cops: Cop[] = units.map((u) => ({
    u,
    task: 'out',
    tactic: 'follow',
    path: new Int32Array(96),
    pathLen: 0,
    pathI: 0,
    repath: 0,
    firstEdge: 0,
    sees: false,
    direct: false,
    tx: 0,
    tz: 0,
    vt: 0,
    stuck: newUnstick(),
    outFor: 0,
  }));
  const spikes: SpikeStrip[] = [0, 1, 2, 3].map(() => ({
    active: false,
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    halfWidth: 3,
  }));
  const heli: Helicopter = { active: false, x: 0, y: 0, z: 0, heading: 0, lightX: 0, lightY: 0, lightZ: 0 };
  const block: Roadblock = { active: false, x: 0, y: 0, z: 0, heading: 0, gap: 0 };
  const pose = newPose();
  const hit = newHit();
  const goal = newHit();
  const spawn = newSpawn();
  const breakerAt = new Float64Array(ctx.world.breakers.length).fill(-100);

  const st = {
    lostFor: 0,
    /** A unit has actually laid eyes on the player during this pursuit. */
    contact: false,
    spawnIn: 0,
    blockIn: 20,
    spikeIn: 30,
    heliFor: 0,
    calm: 0,
    phaseFor: 0,
    radioIn: 0,
    crash: -100,
    level: 0,
    blockSide: 0,
    playerClass: 'street' as RoadClass,
    covered: false,
    /** Above 1 after losing the running event: the police are slower to close it out. */
    ease: 1,
  };
  const pursuit = () => ctx.state.pursuit;
  const active = () => pursuit().phase === 'chase' || pursuit().phase === 'search';
  const player = () => ctx.state.player.car;
  const level = () => clamp(Math.floor(pursuit().heat), 0, 5);

  function place(): string {
    const p = player();
    if (ctx.world.nearestRoad(p.x, p.z, p.y, 40, hit) && ctx.rng() < 0.55) {
      const name = (ctx.world.edges[hit.edge] as RoadEdge).name;
      if (name) return name;
    }
    return DISTRICT_NAME[ctx.world.district(p.x, p.z)];
  }

  function radio(kind: RadioKind, force = false): void {
    if (!force && st.radioIn > 0) return;
    st.radioIn = 3.5;
    ctx.emit({ t: 'radio', line: radioLine(ctx.rng, kind, place()) });
  }

  function remove(c: Cop): void {
    lanes.release(c.u);
    c.task = 'out';
    setMode(c.u, 'off');
  }

  function outfit(c: Cop, kind: 'cop' | 'swat' | 'interceptor'): CarDef {
    const def = DEF[kind];
    const a = c.u.agent;
    a.kind = kind as AgentKind;
    a.model = def.id;
    a.name = def.model;
    a.paint = def.look.paint;
    c.pathLen = 0;
    c.repath = 0;
    c.sees = false;
    c.direct = false;
    c.outFor = 0;
    c.stuck.slow = c.stuck.reverse = c.stuck.total = 0;
    return def;
  }

  const skipPatrol = (cls: RoadClass) => cls === 'dirt' || cls === 'alley';

  function addPatrol(rMin: number, rMax: number): boolean {
    const c = cops.find((k) => k.task === 'out');
    if (!c || !findSpawn(ctx, rMin, rMax, Math.min(rMin, 130), skipPatrol, spawn)) return false;
    const def = outfit(c, 'cop');
    c.u.lane.pace = 0.85;
    lanes.place(c.u, def, spawn.edge, spawn.dir, spawn.s, spawn.lane);
    c.task = 'patrol';
    return true;
  }

  function startChase(c: Cop): void {
    lanes.release(c.u);
    c.task = 'chase';
    c.tactic = 'follow';
    c.pathLen = 0;
    c.repath = 0;
    c.u.agent.siren = true;
    setMode(c.u, 'drive');
    c.sees = true;
  }

  function addChaser(): boolean {
    const c = cops.find((k) => k.task === 'out');
    if (!c) return false;
    const lvl = level();
    const behindOnly = lvl < 3;
    const p = player();
    for (let tries = 0; tries < 6; tries++) {
      if (!findSpawn(ctx, 110, 190, 85, skipPatrol, spawn)) continue;
      const rel = (spawn.x - p.x) * Math.sin(p.heading) + (spawn.z - p.z) * Math.cos(p.heading);
      if (behindOnly && rel > 40) continue;
      const roll = ctx.rng();
      const def = outfit(c, lvl >= 5 && roll < 0.55 ? 'interceptor' : lvl >= 3 && roll < 0.8 ? 'swat' : 'cop');
      // Arrive facing the chase.
      const e = ctx.world.edges[spawn.edge] as RoadEdge;
      lanePoint(e, spawn.dir, spawn.s, 0, pose);
      const towards = (p.x - pose.x) * Math.sin(pose.h) + (p.z - pose.z) * Math.cos(pose.h) > 0;
      const heading = towards ? pose.h : wrapAngle(pose.h + Math.PI);
      placeCar(c.u.agent, def.spec, spawn.x, spawn.y, spawn.z, heading, 16);
      startChase(c);
      c.sees = false;
      return true;
    }
    return false;
  }

  function setLevel(): void {
    const l = level();
    if (l === st.level) return;
    if (l > st.level) {
      ctx.emit({ t: 'heat', level: l });
      if (l >= 2) radio(`heat${l}` as RadioKind, true);
    }
    st.level = l;
  }

  /** Two units already on the player's tail: for chases that begin with no patrol in sight. */
  function ambush(heat: number): void {
    const p = player();
    for (let k = 0; k < (heat >= 2 ? 2 : 1); k++) {
      const c = cops.find((q) => q.task === 'out' && q.u.mode === 'off');
      if (!c) return;
      const back = 55 + k * 18;
      if (!ctx.world.nearestRoad(p.x - Math.sin(p.heading) * back, p.z - Math.cos(p.heading) * back, p.y, 16, hit))
        continue;
      const def = outfit(c, heat >= 3 && k === 1 ? 'swat' : 'cop');
      placeCar(c.u.agent, def.spec, hit.x, hit.y, hit.z, p.heading, Math.max(0, p.speed * 0.8));
      startChase(c);
    }
  }

  function start(reason: string, heat: number): void {
    const s = pursuit();
    const fresh = !active();
    if (fresh) {
      s.busted = 0;
      s.evade = 0;
      s.wrecked = 0;
      s.time = 0;
      s.bounty = 0;
      st.level = 0;
      st.lostFor = 0;
      st.contact = false;
      st.spawnIn = 0.2;
      st.blockIn = 14;
      st.spikeIn = 24;
      st.heliFor = 0;
    }
    s.phase = 'chase';
    s.heat = clamp(heat, 1, 5);
    s.lastSeen.x = player().x;
    s.lastSeen.z = player().z;
    st.phaseFor = 0;
    st.lostFor = 0;
    if (fresh) {
      ctx.emit({ t: 'pursuit-start', reason });
      radio('start', true);
      for (const c of cops) {
        if (c.task === 'patrol' && dist2(c.u.agent.car.x, c.u.agent.car.z, player().x, player().z) < 180 * 180)
          startChase(c);
      }
      if (!cops.some((c) => c.task === 'chase')) ambush(s.heat);
    }
    setLevel();
  }

  /** Everyone stands down; cars stay where they are until nobody is looking. */
  function standDown(): void {
    for (const c of cops) {
      if (c.task === 'out' || c.task === 'patrol') continue;
      c.task = 'out';
      c.u.agent.siren = false;
      setMode(c.u, 'loose');
    }
    for (const s of spikes) s.active = false;
    block.active = false;
    heli.active = false;
    pursuit().units = 0;
  }

  function end(phase: 'escaped' | 'busted'): void {
    const s = pursuit();
    const l = level();
    s.phase = phase;
    st.phaseFor = 0;
    ctx.emit({ t: phase, heat: l, bounty: Math.round(s.bounty) });
    radio(phase, true);
    player().spiked = false;
    standDown();
  }

  function clear(): void {
    const s = pursuit();
    standDown();
    s.phase = 'none';
    s.heat = 0;
    s.busted = 0;
    s.evade = 0;
    s.time = 0;
    st.level = 0;
    st.calm = 8;
    st.ease = 1;
    ctx.state.usedBreakers.clear();
    breakerAt.fill(-100);
    player().spiked = false;
  }

  function wreck(c: Cop): void {
    const a = c.u.agent;
    if (c.task === 'out') return;
    const s = pursuit();
    c.task = 'out';
    a.siren = false;
    a.car.damage = 1;
    a.car.disabled = 600;
    setMode(c.u, 'loose');
    ctx.emit({ t: 'cop-wrecked', agent: a.car.id });
    if (active()) {
      s.wrecked++;
      s.bounty += 5000;
      s.heat = Math.min(5, s.heat + 0.2);
      st.spawnIn = Math.max(st.spawnIn, 3);
      radio('wrecked');
    }
  }

  /** Called by the sim for every collision. */
  function onImpact(i: Impact): void {
    if (i.kind === 'land') return;
    const pid = ctx.state.player.car.id;
    const a = ctx.state.agents[i.a];
    const b = i.b >= 0 ? ctx.state.agents[i.b] : undefined;
    const isPlayer = i.a === pid || i.b === pid;
    if (isPlayer && i.force > 4) st.crash = ctx.state.time;
    for (let k = 0; k < 2; k++) {
      const me = k === 0 ? a : b;
      const other = k === 0 ? b : a;
      if (!me || (me.kind !== 'cop' && me.kind !== 'swat' && me.kind !== 'interceptor')) continue;
      const c = cops.find((q) => q.u.agent === me);
      if (!c) continue;
      const byPlayer = other?.kind === 'player';
      const tough = me.kind === 'swat' ? 0.55 : 1;
      // Police take down cars by ramming: their own scrapes barely count.
      const threshold = byPlayer ? 5 : 14;
      if (i.force > threshold) me.car.damage += (i.force - threshold) * (byPlayer ? 0.042 : 0.012) * tough;
      if (byPlayer && i.force > 3) {
        if (!active() && pursuit().phase === 'none' && ctx.state.copsEnabled && c.task === 'patrol')
          start('Rammed a patrol car', 1);
        if (active()) {
          pursuit().bounty += 500;
          pursuit().heat = Math.min(5, pursuit().heat + 0.04);
        }
        if (c.task === 'block') setMode(c.u, 'loose');
      }
      if (me.car.damage >= 1) wreck(c);
    }
  }

  /* ---------- tactics ---------- */

  /** Follow the road graph towards a point; writes the steering target and speed into the cop. */
  function roadTarget(c: Cop, gx: number, gy: number, gz: number, vmax: number, dt: number): void {
    const car = c.u.agent.car;
    const { nodes, edges } = ctx.world;
    c.repath -= dt;
    c.tx = gx;
    c.tz = gz;
    c.vt = vmax;
    if (c.repath <= 0 || c.pathI >= c.pathLen) {
      c.repath = range(ctx.rng, 1, 1.5);
      c.pathLen = 0;
      c.pathI = 0;
      if (!ctx.world.nearestRoad(car.x, car.z, car.y, 80, hit)) return;
      c.firstEdge = hit.edge;
      if (!ctx.world.nearestRoad(gx, gz, gy, 120, goal)) return;
      const g = edges[goal.edge] as RoadEdge;
      const node = goal.s < g.length / 2 ? g.a : g.b;
      c.pathLen = ctx.net.path(hit.edge, car.x, car.z, node, c.path);
    }
    if (c.pathI >= c.pathLen) return;
    let id = c.path[c.pathI] as number;
    let node = nodes[id];
    if (!node) return;
    if (dist2(car.x, car.z, node.x, node.z) < (node.pad + 11) ** 2) {
      c.pathI++;
      if (c.pathI >= c.pathLen) return;
      id = c.path[c.pathI] as number;
      node = nodes[id];
      if (!node) return;
    }
    const edgeId = c.pathI > 0 ? ctx.net.edgeBetween(c.path[c.pathI - 1] as number, id) : c.firstEdge;
    const e = edges[edgeId] as RoadEdge | undefined;
    if (!e) return;
    const dir: 1 | -1 = e.b === id ? 1 : -1;
    // Where we are along this edge, then look ahead.
    let best = 0;
    let bestD = Number.POSITIVE_INFINITY;
    for (let i = 0; i < e.pts.length; i += 3) {
      const d = dist2(car.x, car.z, e.pts[i] as number, e.pts[i + 2] as number);
      if (d < bestD) {
        bestD = d;
        best = i / 3;
      }
    }
    const along = dir === 1 ? (e.cum[best] as number) : e.length - (e.cum[best] as number);
    const look = 10 + Math.abs(car.speed) * 0.55;
    const nextId = c.pathI + 1 < c.pathLen ? (c.path[c.pathI + 1] as number) : -1;
    const nextEdge = nextId >= 0 ? (edges[ctx.net.edgeBetween(id, nextId)] as RoadEdge | undefined) : undefined;
    const remaining = e.length - along;
    if (look > remaining && nextEdge) {
      lanePoint(nextEdge, nextEdge.a === id ? 1 : -1, Math.min(look - remaining, nextEdge.length), 1.6, pose);
    } else lanePoint(e, dir, Math.min(e.length, along + look), 1.6, pose);
    c.tx = pose.x;
    c.tz = pose.z;
    if (nextEdge) {
      lanePoint(e, dir, e.length - 1, 0, pose);
      const turn = Math.abs(wrapAngle(headingFrom(nextEdge, id) - pose.h));
      if (turn > 0.45) {
        const corner = clamp(20 - turn * 6, 8, 18);
        c.vt = Math.min(c.vt, Math.sqrt(corner * corner + 2 * 7 * Math.max(0, remaining - 8)));
      }
    }
  }

  function think(c: Cop, dt: number): void {
    const car = c.u.agent.car;
    const p = player();
    const s = pursuit();
    const d = Math.hypot(p.x - car.x, p.z - car.z);
    c.sees = d < 16 || (d < 120 && ctx.net.los(car.x, car.y, car.z, p.x, p.y, p.z));
    let cap = Math.min(car.spec.topSpeed, ctx.state.player.car.spec.topSpeed * (SPEED_AT[level()] as number));
    if (c.u.agent.kind === 'interceptor') cap *= 1.05;
    // Catch up out of sight, never in front of the player's eyes.
    if (d > 110 && !c.sees) cap = Math.min(car.spec.topSpeed, cap * 1.25);
    const seeking = s.phase === 'search';
    c.direct = !seeking && d < 70 && c.sees;
    if (seeking) {
      const near = dist2(car.x, car.z, s.lastSeen.x, s.lastSeen.z) < 45 * 45;
      if (!near) roadTarget(c, s.lastSeen.x, p.y, s.lastSeen.z, Math.min(cap, 30), dt);
      else {
        // Cruise the blocks around the last sighting.
        if (c.pathI >= c.pathLen) {
          const a = ctx.rng() * Math.PI * 2;
          roadTarget(c, s.lastSeen.x + Math.sin(a) * 110, p.y, s.lastSeen.z + Math.cos(a) * 110, 13, dt);
        } else roadTarget(c, car.x, car.y, car.z, 13, 0);
        c.repath = Math.max(c.repath, 1);
      }
    } else if (!c.direct) {
      const lead = clamp(d / 60, 0, 2);
      roadTarget(c, p.x + p.vx * lead, p.y, p.z + p.vz * lead, cap, dt);
    } else c.vt = cap;
  }

  /** Close-quarters targets, recomputed every physics step so they stay smooth. */
  function engage(c: Cop): void {
    const car = c.u.agent.car;
    const p = player();
    const fx = Math.sin(p.heading);
    const fz = Math.cos(p.heading);
    const rx = -fz;
    const rz = fx;
    const dx = car.x - p.x;
    const dz = car.z - p.z;
    const f = dx * fx + dz * fz;
    const r = dx * rx + dz * rz;
    const d = Math.hypot(dx, dz);
    const lvl = level();
    const v = Math.max(0, p.speed);
    let tf = -7;
    let tr = 0;
    let vt = v + clamp((d - 8) * 0.6, -3, 14);
    if (v < 6) {
      // The player has stopped or is crawling: close in and pin without ramming.
      tf = f > 0 ? 6 : -6;
      tr = r > 0 ? 2.4 : -2.4;
      vt = clamp((d - 5.5) * 1.4, 0, 14);
    } else if (lvl >= 2 && c.tactic === 'pit' && f > -10 && f < 1) {
      tf = 1;
      tr = r > 0 ? 0.4 : -0.4;
      vt = v + 5;
    } else if (lvl >= 2 && c.tactic === 'front') {
      if (f > 5) {
        tf = f + 12;
        tr = r * 0.3;
        vt = Math.max(0, v - 8);
      } else {
        tf = 18;
        tr = r > 0 ? 4 : -4;
        vt = v + 9;
      }
    } else if (lvl >= 2 && (c.tactic === 'left' || c.tactic === 'right')) {
      const side = c.tactic === 'left' ? -1 : 1;
      tf = clamp(f + 9, -2, 8);
      tr = side * 2.6;
      vt = v + clamp(-f * 0.8, -4, 10);
    } else if (lvl === 1) {
      // Patrol only shadows: a newcomer can simply turn away.
      tf = -9;
      vt = v + clamp((d - 12) * 0.45, -5, 9);
    }
    c.tx = p.x + fx * tf + rx * tr;
    c.tz = p.z + fz * tf + rz * tr;
    // Aim further ahead at speed, or the car saws at the wheel.
    if (d > 14) {
      c.tx += p.vx * 0.3;
      c.tz += p.vz * 0.3;
    }
    c.vt = clamp(vt, 0, c.vt > 0 ? Math.max(c.vt, 8) : 40);
  }

  function assignTactics(): void {
    const lvl = level();
    const p = player();
    let slot = 0;
    for (const c of cops) {
      if (c.task !== 'chase') continue;
      const car = c.u.agent.car;
      if (lvl < 2 || dist2(car.x, car.z, p.x, p.z) > 45 * 45) {
        c.tactic = 'follow';
        continue;
      }
      const order: Tactic[] = p.speed < 30 ? BOX : RAM;
      c.tactic = order[slot++ % order.length] as Tactic;
    }
  }
  const BOX: Tactic[] = ['pit', 'left', 'front', 'right', 'follow'];
  const RAM: Tactic[] = ['pit', 'follow', 'front', 'left', 'follow'];

  function control(c: Cop, dt: number): void {
    const car = c.u.agent.car;
    const input = c.u.input;
    if (ctx.state.run?.phase === 'countdown' || ctx.state.run?.phase === 'grid') {
      hold(car, input);
      return;
    }
    if (c.direct && pursuit().phase === 'chase') engage(c);
    drive(car, c.tx, c.tz, c.vt, input);
    input.nitro = level() >= 4 && c.vt > car.speed + 12 && Math.abs(input.steer) < 0.2;
    if (c.vt < 1) hold(car, input);
    unstick(car, input, c.stuck, c.vt, dt);
  }

  /* ---------- road blocks, spikes, air ---------- */

  /** Walk the road ahead of the player, going straightest at junctions. Leaves the point in `pose`. */
  function roadAhead(distance: number): RoadEdge | null {
    const p = player();
    if (!ctx.world.nearestRoad(p.x, p.z, p.y, 25, hit)) return null;
    const { nodes, edges } = ctx.world;
    let id = hit.edge;
    let e = edges[id] as RoadEdge;
    let dir: 1 | -1 = Math.cos(wrapAngle(hit.heading - p.heading)) >= 0 ? 1 : -1;
    let s = dir === 1 ? hit.s : e.length - hit.s;
    let left = distance;
    for (let hops = 0; hops < 30; hops++) {
      if (s + left <= e.length - 10) {
        lanePoint(e, dir, s + left, 0, pose);
        return e;
      }
      left = Math.max(0, left - (e.length - s));
      const nodeId = dir === 1 ? e.b : e.a;
      const node = nodes[nodeId];
      if (!node) return null;
      lanePoint(e, dir, e.length - 1, 0, pose);
      const h = pose.h;
      let best = -1;
      let bestTurn = 2.4;
      for (let i = 0; i < node.edges.length; i++) {
        const o = node.edges[i] as number;
        if (o === id) continue;
        const turn = Math.abs(wrapAngle(headingFrom(edges[o] as RoadEdge, nodeId) - h));
        if (turn < bestTurn) {
          bestTurn = turn;
          best = o;
        }
      }
      if (best < 0) return null;
      id = best;
      e = edges[id] as RoadEdge;
      dir = e.a === nodeId ? 1 : -1;
      s = 0;
      left = Math.max(left, 10);
    }
    return null;
  }

  function addSpike(x: number, y: number, z: number, heading: number, lateral: number, halfWidth: number): void {
    const s = spikes.find((k) => !k.active) ?? (spikes[0] as SpikeStrip);
    s.active = true;
    s.x = x - Math.cos(heading) * lateral;
    s.y = y;
    s.z = z + Math.sin(heading) * lateral;
    s.heading = heading;
    s.halfWidth = halfWidth;
  }

  function addRoadblock(): boolean {
    const p = player();
    const e = roadAhead(150 + p.speed * 2);
    if (!e || dist2(pose.x, pose.z, p.x, p.z) < 110 * 110) return false;
    const { x, y, z, h } = pose;
    let free = 0;
    for (const c of cops) if (c.task === 'out' && c.u.mode === 'off') free++;
    const gapWidth = level() >= 5 ? 4.2 : 5;
    const cover = e.width - gapWidth;
    const n = Math.min(clamp(Math.round(cover / 3.8), 2, 4), free);
    if (n < 2) return false;
    const side = ctx.rng() < 0.5 ? -1 : 1;
    const each = cover / n;
    const angle = Math.asin(clamp(each / 4.8, 0.3, 1));
    for (let i = 0, placed = 0; i < cops.length && placed < n; i++) {
      const c = cops[i] as Cop;
      if (c.task !== 'out' || c.u.mode !== 'off') continue;
      const lat = side * (-e.width / 2 + (placed + 0.5) * each);
      const def = outfit(c, placed % 2 === 0 ? 'swat' : 'cop');
      placeCar(c.u.agent, def.spec, x - Math.cos(h) * lat, y, z + Math.sin(h) * lat, wrapAngle(h + side * angle));
      c.u.agent.siren = true;
      c.task = 'block';
      setMode(c.u, 'rest');
      placed++;
    }
    block.active = true;
    block.x = x;
    block.y = y;
    block.z = z;
    block.heading = h;
    block.gap = side * (e.width / 2 - gapWidth / 2);
    st.blockSide = -1;
    ctx.emit({ t: 'roadblock', x, z });
    radio('roadblock', true);
    if (level() >= 4 && ctx.rng() < 0.6) {
      // Spikes on the blocked side shortly before it: line up for the gap early.
      const back = 28;
      addSpike(x - Math.sin(h) * back, y, z - Math.cos(h) * back, h, -block.gap * 0.7, e.width / 4);
    }
    return true;
  }

  function addSpikeAhead(): void {
    const e = roadAhead(120 + player().speed * 1.6);
    if (!e || dist2(pose.x, pose.z, player().x, player().z) < 90 * 90) return;
    const side = ctx.rng() < 0.5 ? -1 : 1;
    addSpike(pose.x, pose.y, pose.z, pose.h, (side * e.width) / 4, e.width / 4);
  }

  function updateBlocks(dt: number): void {
    const p = player();
    if (block.active) {
      const dx = p.x - block.x;
      const dz = p.z - block.z;
      const rel = dx * Math.sin(block.heading) + dz * Math.cos(block.heading);
      const d2 = dx * dx + dz * dz;
      const side = rel > 0 ? 1 : -1;
      if (d2 < 35 * 35) {
        if (st.blockSide === -1 && side === 1 && active()) {
          pursuit().heat = Math.min(5, pursuit().heat + 0.15);
          pursuit().bounty += 1000;
          radio('through', true);
        }
        st.blockSide = side;
      }
      if (rel > 150 || d2 > 380 * 380 || (!active() && d2 > 80 * 80)) {
        block.active = false;
        for (const c of cops) if (c.task === 'block') remove(c);
      }
    }
    for (const s of spikes) {
      if (!s.active) continue;
      const dx = p.x - s.x;
      const dz = p.z - s.z;
      if (dx * dx + dz * dz > 380 * 380) {
        s.active = false;
        continue;
      }
      const along = dx * Math.sin(s.heading) + dz * Math.cos(s.heading);
      const lat = -dx * Math.cos(s.heading) + dz * Math.sin(s.heading);
      if (Math.abs(along) < Math.max(1.4, Math.abs(p.speed) * dt * 2) && Math.abs(lat) < s.halfWidth + 0.5) {
        if (p.airborne || Math.abs(p.y - s.y) > 2) continue;
        s.active = false;
        p.spiked = true;
        ctx.emit({ t: 'spike', agent: p.id });
        radio('spike', true);
      }
    }
  }

  /** Is the player hidden from above: in a tunnel or under a deck. */
  function covered(): boolean {
    const p = player();
    if (!ctx.world.nearestRoad(p.x, p.z, p.y, 20, hit)) return false;
    if ((ctx.world.edges[hit.edge] as RoadEdge).tunnel) return true;
    ctx.world.ground(p.x, p.z, p.y + 12, ground);
    return ground.y > p.y + 3;
  }
  const ground = { y: 0, nx: 0, ny: 1, nz: 0, surface: 'asphalt' as const, edge: -1 };

  function updateHeli(dt: number): boolean {
    const p = player();
    const s = pursuit();
    if (level() < 4 || !active()) {
      heli.active = false;
      st.heliFor = 0;
      return false;
    }
    st.heliFor += dt;
    // 40 s on station, 25 s refuelling: there is always a window.
    const cycle = st.heliFor % 65;
    const up = cycle < 40;
    if (up && !heli.active) {
      const a = ctx.rng() * Math.PI * 2;
      heli.active = true;
      heli.x = p.x + Math.sin(a) * 260;
      heli.z = p.z + Math.cos(a) * 260;
      heli.y = p.y + 55;
      heli.lightX = p.x;
      heli.lightZ = p.z;
    } else if (!up && heli.active) {
      heli.active = false;
      radio('airout', true);
    }
    if (!heli.active) return false;
    const chase = s.phase === 'chase' && !st.covered;
    const orbit = ctx.state.time * 0.45;
    const gx = chase ? p.x : s.lastSeen.x + Math.sin(orbit) * 45;
    const gz = chase ? p.z : s.lastSeen.z + Math.cos(orbit) * 45;
    const dx = gx + Math.sin(orbit) * 18 - heli.x;
    const dz = gz + Math.cos(orbit) * 18 - heli.z;
    const d = Math.hypot(dx, dz) || 1;
    const step = Math.min(d, Math.min(62, d * 1.2) * dt);
    heli.x += (dx / d) * step;
    heli.z += (dz / d) * step;
    heli.y = damp(heli.y, p.y + 48, 0.8, dt);
    if (d > 3) heli.heading = Math.atan2(dx, dz);
    heli.lightX = damp(heli.lightX, gx, 2.2, dt);
    heli.lightZ = damp(heli.lightZ, gz, 2.2, dt);
    heli.lightY = p.y;
    return !st.covered && dist2(heli.lightX, heli.lightZ, p.x, p.z) < 26 * 26;
  }

  /* ---------- breakers ---------- */
  function updateBreakers(): void {
    const p = player();
    const list = ctx.world.breakers;
    for (let i = 0; i < list.length; i++) {
      const b = list[i] as PursuitBreaker;
      const used = ctx.state.usedBreakers.has(b.id);
      const since = ctx.state.time - (breakerAt[i] as number);
      if (!used) {
        if (Math.abs(p.y - b.y) < 6 && Math.abs(p.speed) > 8 && dist2(p.x, p.z, b.x, b.z) < b.trigger * b.trigger) {
          ctx.state.usedBreakers.add(b.id);
          breakerAt[i] = ctx.state.time;
          ctx.emit({ t: 'breaker', id: b.id });
          if (active()) radio('breaker', true);
        }
      } else if (since < 4) {
        // Debris keeps falling for a few seconds: whoever follows drives into it.
        if (since > 0.35) {
          for (const c of cops) {
            if (c.task === 'out') continue;
            const car = c.u.agent.car;
            if (dist2(car.x, car.z, b.x, b.z) < b.killRadius * b.killRadius) wreck(c);
          }
        }
      } else if (since > 90 && dist2(p.x, p.z, b.x, b.z) > 250 * 250) ctx.state.usedBreakers.delete(b.id);
    }
  }

  /* ---------- per tick ---------- */
  let pathBudget = 0;

  function update(dt: number): void {
    const s = pursuit();
    const p = player();
    const tick = ctx.tick;
    st.radioIn -= dt;
    st.calm = Math.max(0, st.calm - dt);
    st.phaseFor += dt;
    pathBudget = 1;

    if (tick % 60 === 0) {
      st.playerClass = ctx.world.nearestRoad(p.x, p.z, p.y, 30, hit)
        ? (ctx.world.edges[hit.edge] as RoadEdge).cls
        : 'street';
      st.covered = active() && covered();
    }

    // Patrol population and spotting.
    if (tick % 30 === 7) {
      let patrols = 0;
      for (const c of cops) {
        const car = c.u.agent.car;
        const d2 = dist2(car.x, car.z, p.x, p.z);
        if (c.task === 'patrol') {
          if (d2 > 380 * 380 || !ctx.state.copsEnabled) remove(c);
          else patrols++;
        } else if (c.task === 'out' && c.u.mode !== 'off') {
          if (d2 > 160 * 160 || (c.u.still > 6 && d2 > 80 * 80)) setMode(c.u, 'off');
        } else if (c.task === 'chase' && d2 > 340 * 340) remove(c);
      }
      const wantPatrols = ctx.state.copsEnabled && !ctx.state.run && !active() ? 2 : 0;
      if (patrols < wantPatrols) addPatrol(170, 320);
    }

    if (s.phase === 'none' && ctx.state.copsEnabled && st.calm <= 0 && tick % 24 === 3) {
      const limit = SPEED_LIMIT[st.playerClass];
      for (const c of cops) {
        if (c.task !== 'patrol') continue;
        const car = c.u.agent.car;
        const d2 = dist2(car.x, car.z, p.x, p.z);
        if (d2 > 75 * 75) continue;
        const speeding = Math.abs(p.speed) > limit * 1.45 + 2;
        const crashed = ctx.state.time - st.crash < 1;
        const racing = ctx.state.run?.phase === 'live';
        if (!speeding && !crashed && !racing) continue;
        if (d2 > 18 * 18 && !ctx.net.los(car.x, car.y, car.z, p.x, p.y, p.z)) continue;
        start(speeding ? 'Speeding' : crashed ? 'Reckless driving' : 'Street racing', 1);
        break;
      }
    }

    updateBreakers();
    updateBlocks(dt);
    const airSees = updateHeli(dt);

    if (s.phase === 'escaped' || s.phase === 'busted') {
      if (st.phaseFor > 4) {
        s.phase = 'none';
        s.heat = 0;
        s.busted = 0;
        s.evade = 0;
        st.level = 0;
        st.calm = 8;
      }
      return;
    }
    if (!active()) return;

    s.time += dt;
    let seen = airSees;
    let close = 0;
    let chasing = 0;
    let blocking = 0;
    for (let i = 0; i < cops.length; i++) {
      const c = cops[i] as Cop;
      if (c.task !== 'chase' && c.task !== 'block') continue;
      const car = c.u.agent.car;
      const d2 = dist2(car.x, car.z, p.x, p.z);
      if (d2 < 9.5 * 9.5 && Math.abs(car.y - p.y) < 3) close++;
      if (c.task === 'block') {
        blocking++;
        if (d2 < 60 * 60 && tick % 24 === i) c.sees = ctx.net.los(car.x, car.y, car.z, p.x, p.y, p.z);
        if (c.sees && d2 < 60 * 60) seen = true;
        continue;
      }
      chasing++;
      // Stagger thinking; at most one new path search per tick.
      if ((tick + i * 5) % 12 === 0) {
        if (pathBudget > 0 || c.repath > dt * 12) {
          if (c.repath <= dt * 12) pathBudget--;
          think(c, dt * 12);
        }
      }
      if (c.sees && d2 < 120 * 120) seen = true;
      if (c.stuck.total > 5 && d2 > 70 * 70) remove(c);
    }
    s.units = chasing + blocking;
    if (tick % 90 === 0) assignTactics();

    // An outlaw run is a brawl: the units never lose track.
    const relentless = ctx.state.run?.phase === 'live' && ctx.state.run.def.type === 'outlaw';
    if (seen) st.contact = true;
    if (relentless) seen = true;

    if (s.phase === 'chase') {
      if (seen) {
        st.lostFor = 0;
        s.lastSeen.x = p.x;
        s.lastSeen.z = p.z;
        s.heat = Math.min(5, s.heat + dt * 0.006);
        s.bounty += dt * 90 * s.heat;
      } else if (st.contact || s.time > 25) {
        st.lostFor += dt;
        if (st.lostFor > 2.5) {
          s.phase = 'search';
          s.evade = 0;
          st.phaseFor = 0;
          radio('lost', true);
        }
      }
    } else if (seen) {
      s.phase = 'chase';
      s.evade = 0;
      st.lostFor = 0;
      st.phaseFor = 0;
      radio('found', true);
    } else {
      const away = Math.hypot(p.x - s.lastSeen.x, p.z - s.lastSeen.z);
      const rate = (1 + clamp01((away - 60) / 160)) / (9 + 2.4 * level());
      s.evade = Math.min(1, s.evade + rate * ctx.state.copEase * st.ease * dt);
      if (s.evade >= 1) {
        end('escaped');
        return;
      }
    }

    // Busted: stopped with a unit on top of you.
    const live = !ctx.state.run || ctx.state.run.phase !== 'countdown';
    if (live && close > 0 && Math.abs(p.speed) < 4) {
      // Outlaw asks the player to ram police, which leaves them slow and surrounded. Any police event
      // gives a moment longer than the open street: being stopped once should not be the whole attempt.
      const event = ctx.state.run?.phase === 'live' ? ctx.state.run.def.type : null;
      const grace = event === 'outlaw' ? 3 : event === 'escape' ? 1.6 : 1;
      s.busted += (dt / ((4.6 - 0.5 * level()) * ctx.state.copEase * st.ease * grace)) * (1 + 0.3 * (close - 1));
    } else if (close === 0 || Math.abs(p.speed) > 7) s.busted -= dt * 0.7;
    s.busted = clamp01(s.busted);
    if (s.busted >= 1) {
      end('busted');
      return;
    }

    setLevel();
    const lvl = level();
    st.spawnIn -= dt;
    if (s.phase === 'chase' && chasing < (UNITS_AT[lvl] as number) && st.spawnIn <= 0) {
      st.spawnIn = addChaser() ? 4.5 - lvl * 0.5 : 0.5;
    }
    if (s.phase === 'chase' && Math.abs(p.speed) > 14) {
      if (lvl >= 3 && !block.active) {
        st.blockIn -= dt;
        if (st.blockIn <= 0) st.blockIn = addRoadblock() ? 34 - 3 * lvl : 2;
      }
      if (lvl >= 4) {
        st.spikeIn -= dt;
        if (st.spikeIn <= 0) {
          addSpikeAhead();
          st.spikeIn = 34 - 3 * lvl;
        }
      }
    }
  }

  return {
    cops,
    spikes,
    helicopter: heli,
    roadblock: block,
    update,
    control,
    onImpact,
    clear,
    standDown,
    remove,
    addPatrol,
    start,
    setLevel,
    /** The running event's share of the mercy rule: 1 is as listed. Cleared with the pursuit. */
    setEase(ease: number): void {
      st.ease = ease;
    },
    /** Change the heat of a running chase or begin one. */
    setHeat(lvl: number, reason: string): void {
      if (lvl <= 0) clear();
      else if (active()) {
        pursuit().heat = clamp(lvl, 1, 5);
        setLevel();
      } else start(reason, lvl);
    },
    removeAll(): void {
      for (const c of cops) if (c.u.mode !== 'off') remove(c);
    },
    spec: (kind: 'cop' | 'swat' | 'interceptor'): CarSpec => DEF[kind].spec,
  };
}
export type Police = ReturnType<typeof createPolice>;
