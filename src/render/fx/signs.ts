/**
 * The furniture of a race course: chevron boards round the outside of each corner, barricades across
 * the roads that are not part of it, and the chequers on the finish. Every piece is an instance of one
 * box, so the lot is a single draw call. Colour means one thing: cyan and white go, red and amber are shut.
 */

import {
  abs,
  attribute,
  cameraPosition,
  float,
  fract,
  length,
  max,
  min,
  mix,
  normalGeometry,
  positionWorld,
  smoothstep,
  step,
  type uniform,
  uv,
  vec3,
} from 'three/tsl';
import { BoxGeometry, Euler, Matrix4, MeshBasicNodeMaterial, type Object3D, Quaternion, Vector3 } from 'three/webgpu';
import type { EventRun, RouteBarrier, RouteTurn } from '../../contracts/sim';
import { CHUNK, type GroundHit, type RoadHit, type Route, WORLD_HALF, type World } from '../../contracts/world';
import { MatrixPool } from '../pool';
import { clamp, smooth, wrapAngle } from '../util';

const STYLE = { post: 0, chevron: 1, barricade: 2, closed: 3, chequer: 4 } as const;

/** Metres of route, ahead of the car and behind it, over which corner boards are built. */
const AHEAD = 420;
const BEHIND = 25;
/** Barricades are solid whichever way you meet them, so they go by plain distance. */
const BARRIER_RANGE = 420;

const BOARD_W = 4.3;
const BOARD_H = 3.9;
/** The size the chevron is drawn at, whatever the board measures. */
const FACE_W = 2.8;
const FACE_H = 2.6;
/** Underside of a corner board: high enough that the chevrons show over car roofs and vans. */
const BOARD_Y = 2.2;
const BOARD_PITCH = 4.65;
const WALL_H = 1.3;
/** Metres out from (or back towards) the course to try when a board does not fit. */
const NUDGES = [0, -0.8, 0.8, -1.6, 1.6, -2.4, 2.4, -3.2, 3.5, 4.5, 5.5];

interface Piece {
  m: Matrix4;
  style: number;
  /** +1 points to the reader's right, -1 to their left. */
  dir: number;
  /** Where in the running-light wave this piece sits; height in metres for the chequers. */
  phase: number;
  /** Width in metres. */
  w: number;
}

interface Group {
  s: number;
  x: number;
  z: number;
  pieces: Piece[];
  /** Arrow panels of a barricade, left out where corner boards already stand over it. */
  panels: Piece[];
  d: number;
  covered: boolean;
}

const e = new Euler();
const q = new Quaternion();
const v = new Vector3();
const s = new Vector3();

/** A box standing on (x, y, z) with its front face looking along `heading`. */
function piece(
  x: number,
  y: number,
  z: number,
  heading: number,
  w: number,
  h: number,
  depth: number,
  style: number,
  dir = 1,
  phase = 0,
): Piece {
  e.set(0, heading, 0);
  q.setFromEuler(e);
  const m = new Matrix4().compose(v.set(x, y + h / 2, z), q, s.set(w, h, depth));
  return { m, style, dir, phase, w };
}

export type Clock = ReturnType<typeof uniform<'float', number>>;

function material(time: Clock): MeshBasicNodeMaterial {
  const st = attribute('iStyle', 'vec4');
  const style = st.x;
  const is = (k: number) => step(abs(style.sub(k)), float(0.5));
  const u = uv();
  const front = step(float(0.5), normalGeometry.z);
  const face = step(float(0.5), abs(normalGeometry.z));
  const top = step(float(0.5), normalGeometry.y);
  // a little fake light so the boxes read as solids
  const shade = mix(mix(float(0.45), float(1.35), top), float(1), face);
  const metal = vec3(0.028, 0.032, 0.046).mul(shade);

  // ---- corner board: a fat chevron on black, with a light running through the row
  const X = u.x.sub(0.5).mul(FACE_W).mul(st.y);
  const Y = abs(u.y.sub(0.5)).mul(FACE_H);
  const a = X.add(Y.mul(0.85));
  const chevron = smoothstep(-0.46, -0.42, a)
    .mul(smoothstep(0.6, 0.56, a))
    .mul(smoothstep(1.03, 0.99, Y));
  const frame = max(step(float(FACE_W / 2 - 0.12), abs(u.x.sub(0.5)).mul(FACE_W)), step(float(FACE_H / 2 - 0.12), Y));
  const wave = max(float(0), float(1).sub(fract(time.mul(1.5).sub(st.z)).mul(2.4)));
  // soft beside the car, hard enough to carry from a couple of hundred metres
  const carry = mix(float(0.75), float(2.3), smoothstep(40, 170, length(positionWorld.sub(cameraPosition))));
  const lit = mix(vec3(0.33, 0.95, 1.12), vec3(1.6, 2.1, 2.3), wave.mul(wave)).mul(carry);
  const boardFace = mix(mix(vec3(0.003, 0.006, 0.012), vec3(0.04, 0.36, 0.46).mul(carry), frame), lit, chevron);
  const board = mix(metal, boardFace, front);

  // ---- barricade: hazard stripes on a concrete foot, an amber rail on top
  const bx = u.x.sub(0.5).mul(st.w);
  const by = u.y.mul(WALL_H);
  const stripe = step(float(0.5), fract(bx.add(by).mul(0.85)));
  const paint = mix(vec3(0.62, 0.012, 0.012), vec3(1.15, 0.42, 0.015), stripe);
  const rail = step(float(WALL_H - 0.13), by);
  const foot = step(by, float(0.32));
  const wallFace = mix(mix(paint, vec3(0.055, 0.052, 0.058), foot), vec3(2.3, 0.95, 0.08), rail);
  const wall = mix(mix(metal.mul(1.6), vec3(0.75, 0.3, 0.02), top), wallFace, face);

  // ---- closed-road panel: red, with white arrows the way the course goes
  const cx = u.x.sub(0.5).mul(st.w).mul(st.y);
  const cy = abs(u.y.sub(0.5)).mul(1.5);
  const two = abs(fract(cx.add(cy.mul(0.85)).div(1.25).add(0.3)).sub(0.5));
  const arrows = smoothstep(0.23, 0.19, two)
    .mul(smoothstep(0.58, 0.54, cy))
    .mul(smoothstep(1.32, 1.28, abs(cx)));
  const rim = max(step(st.w.mul(0.5).sub(0.1), abs(cx)), step(float(0.65), cy));
  const sweep = max(float(0), float(1).sub(fract(time.mul(1.5).sub(cx.mul(0.22))).mul(2.4)));
  const panelFace = mix(
    mix(vec3(0.2, 0.004, 0.006), vec3(1.5, 0.5, 0.03), rim),
    mix(vec3(1.0, 1.0, 1.05), vec3(2.4, 2.4, 2.5), sweep),
    arrows,
  );
  const panel = mix(metal, panelFace, front);

  // ---- chequers, on the banner and on the road
  // an even number of squares to a piece, so that pieces laid side by side carry the pattern on
  const kx = u.x.mul(st.w.div(1.5).round().mul(2)).floor();
  const ky = u.y.mul(st.z).div(0.7).floor();
  const odd = step(float(0.5), fract(kx.add(ky).mul(0.5)));
  const squares = mix(vec3(0.006), vec3(1.5, 1.55, 1.65), odd);
  const chequer = mix(metal, squares, min(face.add(top), 1));

  const m = new MeshBasicNodeMaterial();
  m.fog = false;
  m.colorNode = metal
    .mul(is(STYLE.post))
    .add(board.mul(is(STYLE.chevron)))
    .add(wall.mul(is(STYLE.barricade)))
    .add(panel.mul(is(STYLE.closed)))
    .add(chequer.mul(is(STYLE.chequer)));
  return m;
}

export class Signs {
  private readonly pool: MatrixPool;
  private turns: Group[] = [];
  private roads = new Set<number>();
  private barriers: Group[] = [];
  private built: EventRun | null = null;
  private turnCount = -1;
  private barrierCount = -1;
  private readonly hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, surface: 'asphalt', edge: -1 };
  private readonly road: RoadHit = { edge: 0, s: 0, lateral: 0, dist: 0, x: 0, y: 0, z: 0, heading: 0 };

  constructor(scene: Object3D, time: Clock) {
    const box = new BoxGeometry(1, 1, 1);
    this.pool = new MatrixPool(box, material(time), 640, [['iStyle', 4]]);
    scene.add(this.pool.mesh);
  }

  begin(): void {
    this.pool.begin();
  }

  commit(): void {
    this.pool.commit();
  }

  dispose(): void {
    this.pool.dispose();
  }

  private readonly tall = new Matrix4();

  /** `grow` stretches a board upwards from its foot, so that it still reads from far off. */
  private write(p: Piece, grow = 1): void {
    let m = p.m;
    if (grow > 1 && p.style === STYLE.chevron) {
      m = this.tall.copy(p.m);
      const a = m.elements;
      a[5] *= grow;
      a[13] += ((grow - 1) * BOARD_H) / 2;
    }
    const o = this.pool.add(m);
    if (o < 0) return;
    const a = this.pool.data!.array;
    a[o] = p.style;
    a[o + 1] = p.dir;
    a[o + 2] = p.phase;
    a[o + 3] = p.w;
  }

  private readonly scratch: Piece = { m: new Matrix4(), style: STYLE.chequer, dir: 1, phase: 1, w: 1 };

  /** A chequered slab for the finish: a banner, or a strip laid on the road. */
  chequer(x: number, y: number, z: number, heading: number, w: number, h: number, depth: number): void {
    const p = this.scratch;
    e.set(0, heading, 0);
    q.setFromEuler(e);
    p.m.compose(v.set(x, y, z), q, s.set(w, h, depth));
    p.w = w;
    // the pattern runs up the banner, or along the road
    p.phase = Math.max(h, depth);
    this.write(p);
  }

  /** Write the boards and barricades in sight. `px, pz` is the player, `lap` counts from 1. */
  update(run: EventRun, world: World, px: number, pz: number, lap: number): void {
    if (run !== this.built || run.turns.length !== this.turnCount || run.barriers.length !== this.barrierCount) {
      this.built = run;
      this.turnCount = run.turns.length;
      this.barrierCount = run.barriers.length;
      this.layout(run, world);
    }
    const L = run.route.length;
    const closed = run.route.closed;
    const last = lap >= run.def.laps;
    const along = (at: number) => {
      let d = at - run.routeS;
      if (closed) d = ((((d + BEHIND) % L) + L) % L) - BEHIND;
      // nothing beyond the flag
      return closed && last && at < run.routeS - BEHIND ? Number.POSITIVE_INFINITY : d;
    };

    for (let i = 0; i < this.barriers.length; i++) {
      const g = this.barriers[i];
      g.d = (g.x - px) ** 2 + (g.z - pz) ** 2 < BARRIER_RANGE ** 2 ? along(g.s) : Number.NaN;
    }
    for (let i = 0; i < this.barriers.length; i++) {
      const g = this.barriers[i];
      if (Number.isNaN(g.d)) continue;
      // a junction driven twice has one barricade: the arrows are those of the next pass
      if (this.doubled(this.barriers, i, 4)) continue;
      g.covered = false;
      for (let k = 0; k < this.turns.length && !g.covered; k++) {
        const t = this.turns[k];
        const d = along(t.s);
        if (d > -BEHIND && d < AHEAD) g.covered = this.near(t, g.x, g.z, 8);
      }
      for (let k = 0; k < g.pieces.length; k++) this.write(g.pieces[k]);
      if (!g.covered) for (let k = 0; k < g.panels.length; k++) this.write(g.panels[k]);
    }

    for (let i = 0; i < this.turns.length; i++) {
      const g = this.turns[i];
      const d = along(g.s);
      g.d = d > -BEHIND && d < AHEAD && (g.x - px) ** 2 + (g.z - pz) ** 2 < 500 ** 2 ? d : Number.NaN;
    }
    for (let i = 0; i < this.turns.length; i++) {
      const g = this.turns[i];
      // one set of boards per corner: the one that comes first
      if (Number.isNaN(g.d) || this.doubled(this.turns, i, 18)) continue;
      const grow = 1 + 0.45 * smooth(70, 200, Math.sqrt((g.x - px) ** 2 + (g.z - pz) ** 2));
      for (let k = 0; k < g.pieces.length; k++) this.write(g.pieces[k], grow);
    }
  }

  /** True if a group at the same spot comes sooner than group `i`. */
  private doubled(list: Group[], i: number, r: number): boolean {
    const g = list[i];
    for (let k = 0; k < list.length; k++) {
      const o = list[k];
      if (k === i || Number.isNaN(o.d) || (o.x - g.x) ** 2 + (o.z - g.z) ** 2 > r * r) continue;
      if (Math.abs(o.d) < Math.abs(g.d) || (Math.abs(o.d) === Math.abs(g.d) && k < i)) return true;
    }
    return false;
  }

  private near(g: Group, x: number, z: number, r: number): boolean {
    for (let k = 0; k < g.pieces.length; k++) {
      const p = g.pieces[k];
      if (p.style !== STYLE.chevron) continue;
      const a = p.m.elements;
      if ((a[12] - x) ** 2 + (a[14] - z) ** 2 < r * r) return true;
    }
    return false;
  }

  /** Once per event: decide where everything stands. */
  private layout(run: EventRun, world: World): void {
    this.roads = new Set(run.route.edges.map(([id]) => id));
    this.turns = run.turns.map((t) => this.corner(t, run.route, world));
    this.barriers = run.barriers.map((b) => this.barricade(b, world));
  }

  private barricade(b: RouteBarrier, world: World): Group {
    const g: Group = { s: b.s, x: b.x, z: b.z, pieces: [], panels: [], d: 0, covered: false };
    // local +x, the reader's right when facing it
    const rx = Math.cos(b.heading);
    const rz = -Math.sin(b.heading);
    const n = Math.max(2, Math.round((b.width + 0.6) / 2.4));
    const len = (b.width + 0.6) / n;
    for (let i = 0; i < n; i++) {
      const o = (i + 0.5) * len - (b.width + 0.6) / 2;
      const x = b.x + rx * o;
      const z = b.z + rz * o;
      // sunk a little, so no daylight shows under it on a slope
      const y = this.floor(world, x, z, b.y) - 0.1;
      g.pieces.push(piece(x, y, z, b.heading, len - 0.12, WALL_H, 0.7, STYLE.barricade));
    }
    const signs = clamp(Math.round(b.width / 6), 1, 3);
    for (let i = 0; i < signs; i++) {
      const o = ((i + 0.5) / signs - 0.5) * b.width;
      const x = b.x + rx * o;
      const z = b.z + rz * o;
      const y = this.floor(world, x, z, b.y);
      for (const side of [-1.1, 1.1])
        g.panels.push(piece(x + rx * side, y + 1, z + rz * side, b.heading, 0.16, 0.9, 0.16, STYLE.post));
      g.panels.push(piece(x, y + 1.6, z, b.heading, 3.1, 1.5, 0.2, STYLE.closed, b.point, i * 0.3));
    }
    return g;
  }

  /**
   * Boards go where a driver who missed the turn would end up, facing them on the way in: past the far
   * kerb of the road out at a sharp corner, round the outside edge of a long bend.
   */
  private corner(t: RouteTurn, route: Route, world: World): Group {
    const g: Group = { s: t.s, x: t.x, z: t.z, pieces: [], panels: [], d: 0, covered: false };
    const side = t.angle > 0 ? 1 : -1;
    const sharp = Math.abs(t.angle);
    const n = sharp > 2.1 ? 5 : sharp > 0.95 ? 4 : 3;
    const out = t.heading - t.angle;
    const before = this.lane(route, world, t.s - 24, t.y, t.heading, t.width);
    const c1x = before.x;
    const c1z = before.z;
    const straightIn = before.true;
    const after = this.lane(route, world, t.s + 24, t.y, out, t.width);

    if (!straightIn || !after.true) {
      // a long bend: evenly round the outside of it
      for (let i = 0; i < n; i++) {
        const at = t.s - 2 + (i - (n - 1) / 2) * 9;
        const a = this.at(route, at - 4);
        const ax = a.x;
        const az = a.z;
        const b = this.at(route, at + 4);
        const h = Math.atan2(b.x - ax, b.z - az);
        const lane = this.lane(route, world, at, t.y, h, t.width);
        // left of travel is (cos, -sin): the outside of a right-hander
        const mx = Math.cos(h) * side;
        const mz = -Math.sin(h) * side;
        const off = lane.w / 2 + 1.2;
        this.board(g, route, world, lane.x + mx * off, lane.z + mz * off, mx, mz, h, t.y, side, i / n);
      }
      return g;
    }

    const fx = Math.sin(t.heading);
    const fz = Math.cos(t.heading);
    // the line the boards stand on: m is its outward normal, d runs along it towards the turn
    const hairpin = sharp > 1.75;
    const mx = hairpin ? fx : Math.cos(out) * side;
    const mz = hairpin ? fz : -Math.sin(out) * side;
    const dx = hairpin ? -Math.cos(t.heading) * side : Math.sin(out);
    const dz = hairpin ? Math.sin(t.heading) * side : Math.cos(out);
    let off = hairpin ? -1e9 : after.x * mx + after.z * mz + after.w / 2 + 1;
    // and never closer to the driven line than a car needs
    for (let d = -12; d <= 24; d += 3) {
      const p = this.at(route, t.s + d);
      off = Math.max(off, p.x * mx + p.z * mz + (hairpin ? 4.5 : 3));
    }
    const slant = Math.max(0.4, fx * mx + fz * mz);
    const reach = clamp((off - c1x * mx - c1z * mz) / slant, 0, 75);
    // where the driver is looking from as they arrive
    const vx = c1x - fx * 8;
    const vz = c1z - fz * 8;
    for (let i = 0; i < n; i++) {
      // off centre towards the way out, where there is room to see them
      const u = (i - (n - 1) / 2) * BOARD_PITCH + 1.2;
      const p = this.sight(world, vx, vz, c1x + fx * reach + dx * u, c1z + fz * reach + dz * u, t.y);
      this.board(g, route, world, p.x, p.z, mx, mz, t.heading, t.y, side, i / n);
    }
    return g;
  }

  /**
   * The point (bx, bz), or the first place on the way to it from the driver's eye where the road runs
   * out or a wall stands: a board beyond that would be hidden behind the buildings of a rounded corner.
   */
  private sight(world: World, ax: number, az: number, bx: number, bz: number, y: number): { x: number; z: number } {
    const d = Math.hypot(bx - ax, bz - az);
    for (let k = 8; k < d; k++) {
      const x = ax + ((bx - ax) * k) / d;
      const z = az + ((bz - az) * k) / d;
      const hit = world.nearestRoad(x, z, y, 30, this.road);
      const walls = inBuilding(world, x, z, 0.3);
      if (!walls && hit && hit.dist < world.edges[hit.edge].width / 2 + 1.2) continue;
      const stop = walls ? k - 1.5 : k;
      this.point.x = ax + ((bx - ax) * stop) / d;
      this.point.z = az + ((bz - az) * stop) / d;
      return this.point;
    }
    this.point.x = bx;
    this.point.z = bz;
    return this.point;
  }

  /** Stand one board, on legs, turned to a driver heading `h`; `mx, mz` is the way off the course. */
  private board(
    g: Group,
    route: Route,
    world: World,
    bx: number,
    bz: number,
    mx: number,
    mz: number,
    h: number,
    level: number,
    dir: number,
    phase: number,
  ): void {
    let nx = -Math.sin(h) - mx * 0.45;
    let nz = -Math.cos(h) - mz * 0.45;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    const heading = Math.atan2(nx, nz);
    // nudge off the course and out of walls; give up rather than stand in either
    let x = bx;
    let z = bz;
    let clear = false;
    for (let i = 0; i < NUDGES.length && !clear; i++) {
      x = bx + mx * NUDGES[i];
      z = bz + mz * NUDGES[i];
      clear = this.offRoute(route, world, x, z, heading, level) && !walled(world, x, z, heading);
    }
    if (!clear) return;
    let y = this.floor(world, x, z, level);
    // off the side of a bridge or a mountain road the legs reach down to whatever is there
    const drop = level - y;
    let foot = 0.3;
    if (drop > 1.5) {
      y = level;
      foot = Math.min(drop, 8);
    }
    const rx = Math.cos(heading);
    const rz = -Math.sin(heading);
    for (const leg of [-1.6, 1.6]) {
      const px = x + rx * leg - nx * 0.12;
      const pz = z + rz * leg - nz * 0.12;
      g.pieces.push(piece(px, y - foot, pz, heading, 0.26, BOARD_Y + foot + 0.2, 0.26, STYLE.post));
    }
    g.pieces.push(piece(x, y + BOARD_Y, z, heading, BOARD_W, BOARD_H, 0.22, STYLE.chevron, dir, phase));
  }

  private floor(world: World, x: number, z: number, y: number): number {
    return world.ground(x, z, y + 0.5, this.hit).y;
  }

  private readonly point = { x: 0, z: 0 };

  /** The route at `s` metres. The result is reused by the next call. */
  private at(route: Route, at: number): { x: number; z: number } {
    const { pts, cum, length, closed } = route;
    const d = closed ? ((at % length) + length) % length : clamp(at, 0, length);
    let lo = 0;
    let hi = cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const span = cum[hi] - cum[lo];
    const k = span > 0 ? (d - cum[lo]) / span : 0;
    this.point.x = pts[lo * 3] + (pts[hi * 3] - pts[lo * 3]) * k;
    this.point.z = pts[lo * 3 + 2] + (pts[hi * 3 + 2] - pts[lo * 3 + 2]) * k;
    return this.point;
  }

  /** Centre and width of the road under the route at `at`; `true` if it runs along `heading` there. */
  private lane(
    route: Route,
    world: World,
    at: number,
    y: number,
    heading: number,
    width: number,
  ): { x: number; z: number; w: number; true: boolean } {
    const a = this.at(route, at - 4);
    const ax = a.x;
    const az = a.z;
    const b = this.at(route, at + 4);
    const off = Math.abs(wrapAngle(Math.atan2(b.x - ax, b.z - az) - heading));
    const p = this.at(route, at);
    const hit = world.nearestRoad(p.x, p.z, y, 30, this.road);
    if (hit && Math.abs(Math.cos(wrapAngle(hit.heading - heading))) > 0.85)
      return { x: hit.x, z: hit.z, w: world.edges[hit.edge].width, true: off < 0.3 };
    return { x: p.x, z: p.z, w: width, true: off < 0.3 };
  }

  /** True if a board at (x, z) facing `heading` leaves the route and its roads alone. */
  private offRoute(route: Route, world: World, x: number, z: number, heading: number, y: number): boolean {
    const { pts } = route;
    const rx = Math.cos(heading) * (BOARD_W / 2);
    const rz = -Math.sin(heading) * (BOARD_W / 2);
    const n = pts.length / 3;
    for (let k = -1; k <= 1; k++) {
      const px = x + rx * k;
      const pz = z + rz * k;
      const hit = world.nearestRoad(px, pz, y, 20, this.road);
      if (hit && this.roads.has(hit.edge)) {
        const e = world.edges[hit.edge];
        if (hit.s > 0.5 && hit.s < e.length - 0.5 && hit.dist < e.width / 2) return false;
      }
      for (let i = 1; i < n; i++) {
        const ax = pts[i * 3 - 3];
        const az = pts[i * 3 - 1];
        if (Math.abs(ax - px) > 20 || Math.abs(az - pz) > 20 || Math.abs(pts[i * 3 + 1] - y) > 6) continue;
        const bx = pts[i * 3] - ax;
        const bz = pts[i * 3 + 2] - az;
        const l2 = bx * bx + bz * bz;
        const t = l2 > 0 ? clamp(((px - ax) * bx + (pz - az) * bz) / l2, 0, 1) : 0;
        if ((px - ax - bx * t) ** 2 + (pz - az - bz * t) ** 2 < 2.6 ** 2) return false;
      }
    }
    return true;
  }
}

/** True if either end or the middle of a board here would be inside a building. */
function walled(world: World, x: number, z: number, heading: number): boolean {
  const rx = Math.cos(heading) * (BOARD_W / 2);
  const rz = -Math.sin(heading) * (BOARD_W / 2);
  return (
    inBuilding(world, x, z, 0.3) || inBuilding(world, x + rx, z + rz, 0.2) || inBuilding(world, x - rx, z - rz, 0.2)
  );
}

function inBuilding(world: World, x: number, z: number, margin: number): boolean {
  const cx = Math.floor((x + WORLD_HALF) / CHUNK);
  const cz = Math.floor((z + WORLD_HALF) / CHUNK);
  for (let i = cx - 1; i <= cx + 1; i++)
    for (let k = cz - 1; k <= cz + 1; k++)
      for (const id of world.chunk(i, k).buildings) {
        const b = world.buildings[id];
        const c = Math.cos(b.rot);
        const sn = Math.sin(b.rot);
        const lx = (x - b.x) * c - (z - b.z) * sn;
        const lz = (x - b.x) * sn + (z - b.z) * c;
        if (Math.abs(lx) < b.hx + margin && Math.abs(lz) < b.hz + margin) return true;
      }
  return false;
}
