/** Event rules: grid, countdown, gates, laps, standings, eliminations, timers, medals and the result. */

import type {
  CarSpec,
  CarState,
  EventDef,
  EventResult,
  EventRun,
  GhostTrack,
  Impact,
  RacerProgress,
} from '../contracts/sim';
import type { Route, Wall } from '../contracts/world';
import { clamp, wrapAngle } from '../core/math';
import { type Ctx, dist2, placeCar, setMode } from './common';
import { buildCourse } from './course';
import type { createRecorder } from './ghost';
import type { Police } from './police';
import type { Rival, Rivals } from './rivals';
import { newPose, segmentAt } from './roadnet';
import { analyse, newProjection, newStretch, project, sampleRoute, widthAt, wrapS } from './route';
import type { Score } from './score';

export interface EventOpts {
  /** 0..1 */
  difficulty: number;
  ghost?: GhostTrack;
  rivals: Array<{ name: string; model: string; spec: CarSpec; paint: number }>;
}

/** Share of the usual traffic left on the streets during an event. */
const COURSE_TRAFFIC = 0.4;
const RACE_TYPES = new Set(['circuit', 'sprint', 'drag', 'knockout', 'duel', 'touge']);
const PAYOUT = [0, 0.35, 0.6, 1] as const;
const GATE_SPACING = 190;
/** Metres past the kerb at which the player counts as having left the route, and as being back on it. */
const LEAVE = 14;
const REJOIN = 6;
const NO_WALLS: Wall[] = [];

interface Entry {
  progress: RacerProgress;
  rival: Rival | null;
  gate: number;
  lapStart: number;
  /** Order of elimination, higher = lasted longer. */
  out: number;
}

export function createRace(
  ctx: Ctx,
  rivals: Rivals,
  police: Police,
  score: Score,
  recorder: ReturnType<typeof createRecorder>,
  clearTraffic: (x: number, z: number, r: number) => void,
) {
  const pose = newPose();
  const proj = newProjection();
  const entries: Entry[] = [];
  let gates: number[] = [];
  let traps: boolean[] = [];
  let order: Entry[] = [];
  let playerHint = 0;
  /** Where on the course the player was last on it: a reset puts them back there. */
  let onCourseS = 0;
  let away = false;
  let closedRoads: Wall[] = NO_WALLS;
  let wrongFor = 0;
  let hold = 0;
  let doneFor = 0;
  let leaveFor = 0;
  let bestLap = 0;
  let eliminateAt = 0;
  let eliminateStep = 0;
  let eliminations = 0;
  let density: number | null = null;
  let health = 100;
  const spot = { x: 0, y: 0, z: 0, h: 0 };
  const playerStretch = newStretch();

  const run = () => ctx.state.run;
  const me = () => entries[0] as Entry;

  function buildGates(route: Route, def: EventDef): void {
    const L = route.length;
    const marks: Array<{ s: number; trap: boolean }> = [];
    let from = 0;
    for (let w = 1; w < def.waypoints.length; w++) {
      const p = def.waypoints[w] as { x: number; z: number };
      // Waypoints are visited in order, so only look forward of the previous one.
      let best = Number.POSITIVE_INFINITY;
      let at = from;
      for (let i = 0; i < route.cum.length; i++) {
        const s = route.cum[i] as number;
        if (s < from) continue;
        const d = dist2(p.x, p.z, route.pts[i * 3] as number, route.pts[i * 3 + 2] as number);
        if (d < best) {
          best = d;
          at = s;
        }
      }
      from = at;
      if (at > 40 && at < L - 40) marks.push({ s: at, trap: true });
    }
    marks.push({ s: L, trap: true });
    gates = [];
    traps = [];
    let prev = 0;
    for (const m of marks) {
      const span = m.s - prev;
      const parts = Math.max(1, Math.ceil(span / GATE_SPACING), marks.length < 3 ? 3 : 1);
      for (let k = 1; k <= parts; k++) {
        gates.push(prev + (span * k) / parts);
        traps.push(k === parts && m.trap);
      }
      prev = m.s;
    }
  }

  function checkpointsOf(route: Route): EventRun['checkpoints'] {
    return gates.map((s) => {
      sampleRoute(route, s, pose);
      return { x: pose.x, y: pose.y, z: pose.z, heading: pose.h, width: widthAt(route, s) };
    });
  }

  function gridSpot(route: Route, slot: number, count: number, drag: boolean): void {
    const rows = drag ? 1 : Math.ceil(count / 2);
    const depth = 8 + (rows - 1) * 8;
    const s = drag ? 8 : depth - Math.floor(slot / 2) * 8 - (slot % 2) * 2;
    sampleRoute(route, s, pose);
    const width = widthAt(route, s);
    const lat = drag
      ? (slot - (count - 1) / 2) * Math.min(3.6, (width - 2.4) / Math.max(1, count - 1))
      : count === 1
        ? Math.min(2, width / 5)
        : (slot % 2 === 0 ? -1 : 1) * Math.min(2.4, width / 4);
    spot.x = pose.x - Math.cos(pose.h) * lat;
    spot.y = pose.y;
    spot.z = pose.z + Math.sin(pose.h) * lat;
    spot.h = pose.h;
  }

  function newEntry(agent: number, name: string, rival: Rival | null): Entry {
    return {
      progress: { agent, name, dist: 0, lap: 1, position: 1, finished: false, time: 0, eliminated: false, score: 0 },
      rival,
      gate: 0,
      lapStart: 0,
      out: 0,
    };
  }

  function removeRivals(): void {
    for (const r of rivals.list) if (r.u.mode !== 'off') setMode(r.u, 'off');
  }

  function start(def: EventDef, opts: EventOpts): boolean {
    const closed = def.type === 'circuit' || def.type === 'knockout' || def.laps > 1;
    const route = ctx.world.route(def.waypoints, closed);
    if (!route || route.length < 60) return false;
    abort();
    police.clear();
    police.removeAll();
    // Difficulty below the event's own means it has been lost before (or Easy): the police ease off with the rivals.
    police.setEase(1 / clamp(opts.difficulty / Math.max(def.difficulty, 0.01), 0.5, 1));
    removeRivals();
    const drag = def.type === 'drag';
    buildGates(route, def);
    const info = analyse(route);
    rivals.setup(info, opts.difficulty, drag);
    // Courses run on quieter streets: a race is against the rivals, not the night bus.
    const fixed = def.type !== 'escape' && def.type !== 'outlaw';
    if (fixed) {
      density = ctx.state.trafficDensity;
      ctx.state.trafficDensity = density * COURSE_TRAFFIC;
    }

    const list = opts.rivals.slice(0, rivals.list.length);
    const count = list.length + 1;
    sampleRoute(route, 10, pose);
    clearTraffic(pose.x, pose.z, 160);
    // A drag strip is closed: nothing may be sitting further down it.
    if (drag)
      for (let s = 60; s < route.length + 60; s += 60) {
        sampleRoute(route, s, pose);
        clearTraffic(pose.x, pose.z, 45);
      }

    const player = ctx.state.player;
    gridSpot(route, count - 1, count, drag);
    placeCar(player, player.car.spec, spot.x, spot.y, spot.z, spot.h);
    entries.length = 0;
    entries.push(newEntry(player.car.id, player.name, null));

    let ghostAt = -1;
    const ghost = opts.ghost;
    if (ghost && ghost.data.length >= 12 && list.length > 0) {
      const d = ghost.data;
      const n = d.length;
      // Only replay a line that was actually driven on this course.
      project(route, d[1] as number, d[3] as number, -1, proj);
      const startOk = proj.d2 < 90 * 90;
      project(route, d[n - 5] as number, d[n - 3] as number, -1, proj);
      if (startOk && proj.d2 < 90 * 90)
        ghostAt = Math.max(
          0,
          list.findIndex((r) => /pale/i.test(r.name)),
        );
    }
    for (let k = 0; k < list.length; k++) {
      const r = rivals.list[k] as Rival;
      const cfg = list[k] as EventOpts['rivals'][number];
      const a = r.u.agent;
      gridSpot(route, k, count, drag);
      // Whatever their badge says, nobody turns up in a car that outclasses the player's.
      const mine = player.car.spec;
      const spec = {
        ...cfg.spec,
        topSpeed: Math.min(cfg.spec.topSpeed, mine.topSpeed),
        accel: Math.min(cfg.spec.accel, mine.accel),
        grip: Math.min(cfg.spec.grip, mine.grip),
      };
      placeCar(a, spec, spot.x, spot.y, spot.z, spot.h);
      a.model = cfg.model;
      a.name = cfg.name;
      a.paint = cfg.paint;
      setMode(r.u, 'drive');
      rivals.prepare(r, k);
      if (k === ghostAt) rivals.useGhost(r, ghost as GhostTrack);
      entries.push(newEntry(a.car.id, cfg.name, r));
    }
    order = entries.slice();

    // Events with a fixed route say where its corners are and close every road that leaves it.
    const course = fixed ? buildCourse(ctx.world, route) : { turns: [], barriers: [] };
    closedRoads = course.barriers.map((b) => {
      const dx = (Math.cos(b.heading) * b.width) / 2;
      const dz = (-Math.sin(b.heading) * b.width) / 2;
      const ends = { ax: b.x - dx, az: b.z - dz, bx: b.x + dx, bz: b.z + dz };
      return { ...ends, yMin: b.y - 1, yMax: b.y + 3, kind: 'barrier' };
    });
    project(route, player.car.x, player.car.z, -1, proj, { from: 0, span: 200 });
    playerHint = proj.i;
    onCourseS = proj.s;
    away = false;

    ctx.state.run = {
      def,
      route,
      phase: 'grid',
      countdown: 3.6,
      time: 0,
      racers: entries.map((e) => e.progress),
      nextCheckpoint: 0,
      checkpoints: checkpointsOf(route),
      timeLeft: timeLimit(def, route),
      score: def.type === 'delivery' ? 100 : 0,
      wrongWay: false,
      turns: course.turns,
      barriers: course.barriers,
      routeS: onCourseS,
      offRoute: 0,
      result: null,
    };
    playerStretch.from = -40;
    playerStretch.span = 260;
    wrongFor = 0;
    hold = 0;
    doneFor = 0;
    bestLap = 0;
    health = 100;
    eliminations = 0;
    const perLap = def.laps >= count - 1;
    const total = route.length * Math.max(1, def.laps);
    // The player starts last, so the first cut waits until there has been a chance to pass someone.
    eliminateAt = perLap ? route.length : clamp(700, total / count, total * 0.4);
    eliminateStep = perLap ? route.length : (total - eliminateAt) / Math.max(1, count - 1);
    score.begin();
    recorder.begin(def.id);
    updateStandings(false);
    return true;
  }

  function timeLimit(def: EventDef, route: Route): number {
    const t = def.targets;
    switch (def.type) {
      case 'timeattack':
        return t ? Math.max(...t) : (route.length * Math.max(1, def.laps)) / 20 + 20;
      case 'outlaw':
        return 150;
      case 'delivery':
        return t && Math.max(...t) > 100 ? Math.max(...t) : (route.length * Math.max(1, def.laps)) / 15 + 30;
      case 'escape':
        return t ? Math.max(...t) : -1;
      default:
        return -1;
    }
  }

  function medalFromTargets(value: number, t: [number, number, number]): 0 | 1 | 2 | 3 {
    // Targets are [bronze, silver, gold]; times count down, scores count up.
    const lower = t[2] < t[0];
    for (let m = 3; m >= 1; m--) {
      const goal = t[m - 1] as number;
      if (lower ? value <= goal : value >= goal) return m as 1 | 2 | 3;
    }
    return 0;
  }

  function byPosition(position: number): 0 | 1 | 2 | 3 {
    return position === 1 ? 3 : position === 2 ? 2 : position === 3 ? 1 : 0;
  }

  const key = (e: Entry) => {
    const p = e.progress;
    if (p.eliminated) return -1e9 + e.out;
    const type = run()?.def.type;
    if (type === 'speedtrap' || type === 'drift') return p.score + p.dist * 1e-6;
    return p.finished ? 1e9 - p.time : p.dist;
  };

  function updateStandings(announce: boolean): void {
    for (let i = 1; i < order.length; i++) {
      const e = order[i] as Entry;
      const k = key(e);
      let j = i - 1;
      while (j >= 0 && key(order[j] as Entry) < k) {
        order[j + 1] = order[j] as Entry;
        j--;
      }
      order[j + 1] = e;
    }
    for (let i = 0; i < order.length; i++) {
      const p = (order[i] as Entry).progress;
      if (announce && p === me().progress && p.position !== i + 1)
        ctx.emit({ t: 'position', from: p.position, to: i + 1 });
      p.position = i + 1;
    }
  }

  function finish(failed: boolean): void {
    const r = run();
    if (!r || r.phase === 'done') return;
    const def = r.def;
    const mine = me().progress;
    if (!failed && RACE_TYPES.has(def.type)) {
      mine.finished = true;
      mine.time = r.time;
    }
    updateStandings(false);
    const position = mine.position;
    const t = def.targets;
    let medal: 0 | 1 | 2 | 3 = 0;
    if (!failed) {
      switch (def.type) {
        case 'timeattack':
          medal = t ? medalFromTargets(r.time, t) : 3;
          break;
        case 'drift':
        case 'speedtrap':
          medal = t ? medalFromTargets(r.score, t) : byPosition(position);
          break;
        case 'outlaw':
          medal = t ? medalFromTargets(r.score, t) : r.score > 0 ? 3 : 0;
          break;
        case 'escape':
          medal = t ? medalFromTargets(r.time, t) : 3;
          break;
        case 'delivery':
          medal = t
            ? medalFromTargets(Math.max(...t) > 100 ? r.time : health, t)
            : health > 75
              ? 3
              : health > 40
                ? 2
                : 1;
          break;
        case 'duel':
        case 'touge':
          medal = position === 1 ? 3 : 0;
          break;
        default:
          medal = byPosition(position);
      }
    }
    const won = !failed && (RACE_TYPES.has(def.type) ? position === 1 : medal >= 1);
    // Estimate times for everyone still on the road.
    const total = r.route.length * Math.max(1, def.laps);
    const pace = Math.max(15, mine.dist / Math.max(1, r.time));
    for (const e of entries) {
      const p = e.progress;
      if (!p.finished && !p.eliminated) p.time = r.time + Math.max(0, total - p.dist) / pace;
    }
    const result: EventResult = {
      eventId: def.id,
      won,
      medal,
      position,
      time: r.time,
      score: Math.round(r.score),
      cash: Math.round(def.cash * PAYOUT[medal]),
      rep: Math.round(def.rep * PAYOUT[medal]),
      standings: order.map((e) => ({ ...e.progress })),
      bestLap,
    };
    r.result = result;
    r.phase = 'done';
    r.wrongWay = false;
    r.offRoute = 0;
    doneFor = 0;
    for (const e of entries) if (e.rival) retire(e.rival);
    ctx.emit({ t: 'event-end', result });
  }

  function abort(): void {
    const r = run();
    if (!r) return;
    if (r.def.heat > 0 || r.def.type === 'escape' || r.def.type === 'outlaw') police.clear();
    ctx.state.run = null;
    closedRoads = NO_WALLS;
    if (density !== null) ctx.state.trafficDensity = density;
    density = null;
    removeRivals();
    entries.length = 0;
    order = [];
    leaveFor = 0;
  }

  /** Out of the running: free to drive on anywhere along the course. */
  function retire(rv: Rival): void {
    rv.done = true;
    rv.stretch.span = Number.POSITIVE_INFINITY;
  }

  /** True while cars are held on the grid. */
  const held = () => {
    const p = run()?.phase;
    return p === 'grid' || p === 'countdown';
  };

  function countdown(r: EventRun, dt: number): void {
    r.countdown -= dt;
    if (r.phase === 'grid') {
      if (r.countdown <= 3) {
        r.phase = 'countdown';
        r.countdown = 3;
        ctx.emit({ t: 'countdown', n: 3 });
        hold = 3;
      }
      return;
    }
    const n = Math.ceil(r.countdown);
    if (n < hold) {
      hold = n;
      ctx.emit({ t: 'countdown', n: Math.max(0, n) });
    }
    if (r.countdown <= 0) {
      r.countdown = 0;
      r.phase = 'live';
      const heat = r.def.heat || (r.def.type === 'escape' ? 2 : r.def.type === 'outlaw' ? 3 : 0);
      if (heat > 0) police.start(r.def.name, heat);
    }
  }

  /** Gate passing and distance along the course for one racer. */
  function advance(e: Entry, x: number, z: number, s: number, offRoute2: number): void {
    const r = run() as EventRun;
    const p = e.progress;
    if (p.finished || p.eliminated) return;
    const L = r.route.length;
    const closed = r.route.closed;
    const cp = r.checkpoints[e.gate] as EventRun['checkpoints'][number];
    const gateS = gates[e.gate] as number;
    let past = s - wrapS(r.route, gateS);
    if (closed) past = ((((past + L / 2) % L) + L) % L) - L / 2;
    const reach = Math.max(17, cp.width);
    const onCourse = offRoute2 < (cp.width / 2 + 9) ** 2;
    if (dist2(x, z, cp.x, cp.z) < reach * reach || (onCourse && past > -4 && past < 70)) {
      if (e === me()) {
        ctx.emit({ t: 'checkpoint', index: e.gate, split: r.time });
        if (r.def.type === 'speedtrap' && traps[e.gate]) {
          const kmh = Math.abs(ctx.state.player.car.speed) * 3.6;
          p.score += kmh;
          ctx.emit({ t: 'speedcam', id: `${r.def.id}:${p.lap}:${e.gate}`, kmh });
        }
      } else if (r.def.type === 'speedtrap' && traps[e.gate] && e.rival) {
        p.score += Math.abs(e.rival.u.agent.car.speed) * 3.6;
      }
      e.gate++;
      if (e.gate >= gates.length) {
        e.gate = 0;
        const lapTime = r.time - e.lapStart;
        e.lapStart = r.time;
        if (e === me()) {
          if (!bestLap || lapTime < bestLap) bestLap = lapTime;
          ctx.emit({ t: 'lap', lap: p.lap, time: lapTime });
        }
        p.lap++;
        if (p.lap > Math.max(1, r.def.laps)) {
          p.lap = Math.max(1, r.def.laps);
          p.finished = true;
          p.time = r.time;
          p.dist = L * Math.max(1, r.def.laps);
          if (e.rival) retire(e.rival);
        }
      }
      if (e === me()) r.nextCheckpoint = e.gate;
    }
    if (p.finished) return;
    const prev = e.gate === 0 ? 0 : (gates[e.gate - 1] as number);
    const next = gates[e.gate] as number;
    let rel = s - prev;
    if (closed) rel = ((((rel + L / 2) % L) + L) % L) - L / 2;
    const stretch = e.rival ? e.rival.stretch : playerStretch;
    stretch.from = prev - 40;
    stretch.span = next - prev + 110;
    p.dist = (p.lap - 1) * L + prev + Math.max(-60, Math.min(rel, next - prev));
  }

  /** Time away from the route corridor. A shortcut that reaches the next checkpoint counts as being on it. */
  function stayOnCourse(r: EventRun, car: CarState, gate: boolean, dt: number): void {
    sampleRoute(r.route, proj.s, pose);
    const half = widthAt(r.route, proj.s) / 2;
    const level = car.airborne || Math.abs(car.y - pose.y) < 5;
    if (gate) away = false;
    else if (away ? level && proj.d2 < (half + REJOIN) ** 2 : !level || proj.d2 > (half + LEAVE) ** 2) away = !away;
    r.offRoute = away ? r.offRoute + dt : 0;
    if (!away) onCourseS = proj.s;
  }

  function eliminate(r: EventRun): void {
    let last: Entry | null = null;
    let leader = 0;
    let alive = 0;
    for (const e of entries) {
      const p = e.progress;
      if (p.eliminated) continue;
      alive++;
      leader = Math.max(leader, p.dist);
      if (!p.finished && (!last || p.dist < last.progress.dist)) last = e;
    }
    if (alive <= 1 || !last || leader < eliminateAt || r.time < 35) return;
    // A cut held back by the clock must not be followed at once by the next one.
    eliminateAt = Math.max(eliminateAt + eliminateStep, leader + eliminateStep * 0.6);
    last.progress.eliminated = true;
    last.progress.time = r.time;
    last.out = ++eliminations;
    ctx.emit({ t: 'eliminated', agent: last.progress.agent });
    if (last === me()) {
      updateStandings(false);
      finish(false);
      return;
    }
    if (last.rival) retire(last.rival);
    if (alive === 2) finish(false);
  }

  function live(r: EventRun, dt: number): void {
    r.time += dt;
    const car = ctx.state.player.car;
    const mine = me().progress;
    recorder.sample(r.time, car);
    project(r.route, car.x, car.z, playerHint, proj, playerStretch);
    playerHint = proj.i;
    r.routeS = proj.s;
    const type = r.def.type;

    if (type === 'escape' || type === 'outlaw') onCourseS = proj.s;
    else {
      const gate = me().gate;
      advance(me(), car.x, car.z, proj.s, proj.d2);
      stayOnCourse(r, car, me().gate !== gate, dt);
      // Wrong way: facing back down the course and moving.
      sampleRoute(r.route, proj.s, pose);
      const against = Math.abs(wrapAngle(car.heading - pose.h)) > 1.95 && car.speed > 4 && proj.d2 < 30 * 30;
      wrongFor = against ? wrongFor + dt : 0;
      r.wrongWay = wrongFor > 1.2;
    }
    for (let k = 1; k < entries.length; k++) {
      const e = entries[k] as Entry;
      const rv = e.rival as Rival;
      const c = rv.u.agent.car;
      if (rv.u.mode === 'off') continue;
      // Knocked-out cars leave the course once they are out of sight.
      if (e.progress.eliminated && ctx.tick % 30 === 11 && unseen(c.x, c.z)) setMode(rv.u, 'off');
      advance(e, c.x, c.z, rv.s, 0);
      if (type === 'drift' && c.drifting && !e.progress.finished)
        e.progress.score += Math.min(0.8, Math.abs(c.slip)) * c.speed * dt * 14;
    }

    if (type === 'drift') {
      r.score = score.total();
      mine.score = r.score;
    } else if (type === 'speedtrap') r.score = mine.score;
    else if (type === 'outlaw') {
      const t = r.def.targets;
      const s = ctx.state.pursuit;
      r.score = t && Math.max(...t) > 60 ? s.wrecked * 5000 : s.wrecked;
      mine.score = r.score;
    } else if (type === 'delivery') r.score = health;

    if (ctx.tick % 12 === 0) updateStandings(true);
    if (type === 'knockout') eliminate(r);
    if (r.phase !== 'live') return;

    if (r.timeLeft >= 0) r.timeLeft = Math.max(0, r.timeLeft - dt);
    const s = ctx.state.pursuit;
    if (s.phase === 'busted') return finish(true);
    if (type === 'escape') {
      if (s.phase === 'escaped') return finish(false);
    } else if (type === 'outlaw') {
      const gold = r.def.targets ? Math.max(...r.def.targets) : Number.POSITIVE_INFINITY;
      if (r.score >= gold) return finish(false);
      // The heat does not go away while the event is on.
      if (s.phase === 'escaped' || s.phase === 'none') police.start(r.def.name, r.def.heat || 3);
      if (r.timeLeft === 0) return finish(false);
      return;
    } else if (mine.finished) return finish(false);
    if (type === 'delivery' && health <= 0) return finish(true);
    if (r.timeLeft === 0) finish(true);
  }

  function unseen(x: number, z: number): boolean {
    const p = ctx.state.player.car;
    const d2 = dist2(p.x, p.z, x, z);
    const behind = (x - p.x) * Math.sin(p.heading) + (z - p.z) * Math.cos(p.heading) < -20;
    return d2 > 140 * 140 || (behind && d2 > 50 * 50);
  }

  function update(dt: number): void {
    const r = run();
    if (r) {
      if (r.phase === 'grid' || r.phase === 'countdown') countdown(r, dt);
      else if (r.phase === 'live') live(r, dt);
      else {
        doneFor += dt;
        if (doneFor > 8) {
          ctx.state.run = null;
          closedRoads = NO_WALLS;
          leaveFor = 0;
        }
      }
      return;
    }
    // Rivals drive off and vanish once nobody is looking.
    if (ctx.tick % 30 !== 11) return;
    leaveFor += 0.25;
    for (const rv of rivals.list) {
      if (rv.u.mode === 'off') continue;
      const c = rv.u.agent.car;
      if (unseen(c.x, c.z) || leaveFor > 30) setMode(rv.u, 'off');
      else if (rv.u.mode === 'drive') setMode(rv.u, 'loose');
    }
  }

  function onImpact(i: Impact): void {
    const r = run();
    if (!r || r.phase !== 'live' || r.def.type !== 'delivery') return;
    const pid = ctx.state.player.car.id;
    if (i.a !== pid && i.b !== pid) return;
    if (i.kind === 'prop') return;
    const over = i.force - (i.kind === 'land' ? 6 : 2.5);
    // No single knock costs more than a third of the load.
    if (over > 0) health = Math.max(0, health - Math.min(34, over * 1.2));
  }

  return {
    start,
    abort,
    update,
    onImpact,
    held,
    /** Metres the player leads the given rival. */
    gapTo(rival: Rival): number {
      const r = run();
      if (!r) return 0;
      for (let k = 1; k < entries.length; k++)
        if ((entries[k] as Entry).rival === rival) return me().progress.dist - (entries[k] as Entry).progress.dist;
      return 0;
    },
    /** Where to put the player back on the course, forgetting where the car strayed to. */
    rejoin(): number {
      const r = run();
      if (r) playerHint = segmentAt(r.route.cum, onCourseS);
      away = false;
      if (r) r.offRoute = 0;
      return onCourseS;
    },
    /** The barriers across side roads: solid for the player and rivals while the event is on. */
    walls: (): Wall[] => (run()?.phase === 'done' ? NO_WALLS : closedRoads),
  };
}
export type Race = ReturnType<typeof createRace>;
