/**
 * What keeps open roads readable and dramatic at speed: reflector posts, rail reflectors, chevron
 * boards round the bends and warning signs before them. All visual: collisions live in the world.
 */
import type { RoadEdge, World } from '../../contracts/world';
import { rng } from '../../core/rng';
import { OVERLOOK } from '../../world/features';
import type { Halo } from './buildings';
import { beam, box, crag, type Geo, quad, type V3 } from './geo';
import type { Emitter } from './lights';
import { MODE } from './materials';
import { outerHalf, paint, type RoadNet } from './roads';

interface Item {
  kind: 'post' | 'chevron' | 'warn' | 'shed' | 'overlook';
  x: number;
  y: number;
  z: number;
  /** Road tangent a→b. */
  tx: number;
  tz: number;
  /** Chevron: +1 when the bend turns left looking a→b. Warning: +1 when read going a→b. */
  dir: number;
  /** Warning signs: the bend they announce turns this way for the driver reading them. */
  turn: number;
  /** Rock shed: the road centre along it. Overlook: ground height on a grid. */
  path?: V3[];
}

/** Edge id to what stands beside it, plus the points of light that carry it into the distance. */
export interface Roadside {
  items: Map<number, Item[]>;
  halos: Halo[];
  emitters: Emitter[];
}

const WHITE = { r: 1.5, g: 1.45, b: 1.25 };
const AMBER = { r: 2.2, g: 1.05, b: 0.12 };

export function planRoadside(world: World, net: RoadNet): Roadside {
  const items = new Map<number, Item[]>();
  const halos: Halo[] = [];
  const glint = (x: number, y: number, z: number, size: number, c: typeof WHITE) =>
    halos.push({ x, y, z, size, r: c.r, g: c.g, b: c.b, mode: MODE.retro });
  /** An invisible rock wall of the world runs here (the renderer draws a cliff on it). */
  const rocky = (x: number, z: number, y: number): boolean => {
    let found = false;
    world.walls(x, z, 0.4, (w) => {
      if (w.kind === 'rock' && w.yMax > y + 0.5 && w.yMin < y + 0.5) found = true;
    });
    return found;
  };

  for (const e of world.edges) {
    const open = e.cls === 'highway' || e.cls === 'mountain' || e.cls === 'dirt';
    if (!open || e.tunnel) continue;
    const list: Item[] = [];
    const hw = e.width / 2;
    const shoulder = e.cls === 'highway' ? 1.4 : e.cls === 'mountain' ? 1.1 : 0.8;
    const step = e.cls === 'highway' ? 17 : 13;
    for (let s = 6; s < e.length - 3; s += step) {
      const p = net.at(e, s);
      for (const side of [-1, 1]) {
        const rail = e.rails[side > 0 ? 1 : 0];
        let lat = e.bridge ? outerHalf(e) + 0.05 : rail ? hw + 0.72 : hw + shoulder + 0.33;
        let post = false;
        if (!e.bridge && !rail) {
          const rock = rocky(p.x - p.tz * (hw + 1.3) * side, p.z + p.tx * (hw + 1.3) * side, p.y);
          if (rock) lat = hw + 1.1;
          post = true;
        }
        const x = p.x - p.tz * lat * side;
        const z = p.z + p.tx * lat * side;
        if (post) list.push({ kind: 'post', x, y: p.y, z, tx: p.tx, tz: p.tz, dir: side, turn: 0 });
        glint(x, p.y + 0.86, z, 0.2, WHITE);
      }
    }
    if (!e.bridge && e.cls !== 'highway') bends(world, net, e, hw, list, glint, rocky);
    if (list.length) items.set(e.id, list);
  }
  const emitters: Emitter[] = [];
  const lamp = (x: number, y: number, z: number, pool: number, k: number) => {
    emitters.push({ x, y, z, r: 3.4, g: 1.7, b: 0.55, pool, k, width: 0.35, off: false });
    halos.push({ x, y, z, size: 1.1, r: 2.2, g: 1.1, b: 0.35, mode: MODE.lamp });
  };
  const add = (id: number, item: Item) => {
    const list = items.get(id);
    if (list) list.push(item);
    else items.set(id, [item]);
  };
  overlook(world, add, lamp);
  sheds(world, net, add, lamp);
  return { items, halos, emitters };
}

type Add = (id: number, item: Item) => void;
type Lamp = (x: number, y: number, z: number, pool: number, k: number) => void;

function overlook(world: World, add: Add, lamp: Lamp): void {
  const { x, z, half, hw, depth } = OVERLOOK;
  const road = world.nearestRoad(x, z, 150, 30, hit);
  if (!road) return;
  const path: V3[] = [];
  for (let j = 0; j <= 2; j++) {
    for (let i = 0; i <= 8; i++) {
      const px = x - half + (i / 8) * half * 2;
      const pz = z + hw + 1.1 + (j / 2) * (depth - 1.1);
      path.push([px, world.terrain(px, pz) + 0.04, pz]);
    }
  }
  add(road.edge, { kind: 'overlook', x, y: road.y, z, tx: -1, tz: 0, dir: 1, turn: 0, path });
  for (const u of [-0.75, 0, 0.75]) lamp(x + u * half, road.y + 3.3, z + hw + depth - 0.9, 13, 0.3);
}

/** Short rock sheds over straight stretches that are walled on both sides. */
function sheds(world: World, net: RoadNet, add: Add, lamp: Lamp): void {
  let since = 4;
  let built = 0;
  for (const e of world.edges) {
    if (e.cls !== 'mountain' || !e.rails[0] || !e.rails[1] || built >= 4 || ++since < 7 || e.length < 90) continue;
    const s0 = e.length / 2 - 13;
    const a = net.at(e, s0);
    const b = net.at(e, s0 + 26);
    if (a.tx * b.tx + a.tz * b.tz < 0.97 || Math.hypot(a.x - OVERLOOK.x, a.z - OVERLOOK.z) < 120) continue;
    const path: V3[] = [];
    for (let k = 0; k <= 5; k++) {
      const p = net.at(e, s0 + k * 5.2);
      path.push([p.x, p.y, p.z]);
    }
    const m = net.at(e, s0 + 13);
    add(e.id, { kind: 'shed', x: m.x, y: m.y, z: m.z, tx: m.tx, tz: m.tz, dir: e.width / 2, turn: 0, path });
    for (const k of [1, 4]) lamp(path[k][0], path[k][1] + 4.9, path[k][2], 12, 0.34);
    built++;
    since = 0;
  }
}

function bends(
  world: World,
  net: RoadNet,
  e: RoadEdge,
  hw: number,
  list: Item[],
  glint: (x: number, y: number, z: number, size: number, c: typeof WHITE) => void,
  rocky: (x: number, z: number, y: number) => boolean,
): void {
  /** Heading change over the 24 m round s: positive turns left looking a→b. */
  const turnAt = (s: number) => {
    const a = net.at(e, Math.max(0, s - 12));
    const b = net.at(e, Math.min(e.length, s + 12));
    return Math.atan2(a.tz * b.tx - a.tx * b.tz, a.tx * b.tx + a.tz * b.tz);
  };
  let run = 0;
  let start = 0;
  let last = 0;
  const warn = (s: number, read: number, turn: number) => {
    if (s < 4 || s > e.length - 4) return;
    const p = net.at(e, s);
    const lat = hw + 1;
    const x = p.x - p.tz * lat * read;
    const z = p.z + p.tx * lat * read;
    if (world.nearestRoad(x, z, p.y, 3, hit)?.edge !== e.id) return;
    list.push({ kind: 'warn', x, y: p.y, z, tx: p.tx, tz: p.tz, dir: read, turn });
    glint(x, p.y + 1.9, z, 0.42, AMBER);
  };
  const end = () => {
    if (!run) return;
    // announced from both ends; the bend that turns left one way turns right the other
    warn(start - 42, 1, run);
    warn(last + 42, -1, -run);
    run = 0;
  };
  for (let s = 6; s < e.length - 4; s += 4) {
    const t = turnAt(s);
    const dir = Math.abs(t) > 0.3 ? Math.sign(t) : 0;
    if (dir !== run) {
      end();
      if (dir) {
        run = dir;
        start = s;
      }
    }
    if (!dir) continue;
    last = s;
    if (Math.round((s - start) / 4) % 3 !== 1) continue;
    const p = net.at(e, s);
    // outside of the bend: right of a→b when it turns left
    const probe = hw + 1.3;
    const rock = rocky(p.x - p.tz * probe * dir, p.z + p.tx * probe * dir, p.y);
    const lat = rock ? hw + 1.1 : hw + 1.9;
    const x = p.x - p.tz * lat * dir;
    const z = p.z + p.tx * lat * dir;
    list.push({ kind: 'chevron', x, y: p.y, z, tx: p.tx, tz: p.tz, dir, turn: 0 });
    glint(x, p.y + 1.35, z, 0.36, AMBER);
  }
  end();
}

const hit = { edge: 0, s: 0, lateral: 0, dist: 0, x: 0, y: 0, z: 0, heading: 0 };

export function buildRoadside(items: Item[], g: Geo): void {
  const white = paint(0.5, 0.5, 0.48, 0.5, MODE.retro, 1, 0.95, 0.8);
  const dark = paint(0.015, 0.015, 0.018);
  const steel = paint(0.1, 0.11, 0.12);
  const amber = paint(0.7, 0.42, 0.01, 1.7, MODE.retro, 1, 0.6, 0.03);
  const yellow = paint(0.55, 0.38, 0.01, 0.9, MODE.retro, 1, 0.66, 0.04);
  for (const it of items) {
    if (it.kind === 'shed') {
      buildShed(it, g);
      continue;
    }
    if (it.kind === 'overlook') {
      buildOverlook(it, g);
      continue;
    }
    const rot = Math.atan2(it.tx, it.tz);
    if (it.kind === 'post') {
      box(g, it.x, it.y - 0.2, it.z, 0.055, 0.95, 0.035, rot, white);
      box(g, it.x, it.y + 0.75, it.z, 0.062, 0.2, 0.042, rot, dark);
      box(g, it.x, it.y + 0.79, it.z, 0.066, 0.11, 0.046, rot, white);
      continue;
    }
    // board frame: `a` across the road, `n` along it
    const ax = -it.tz;
    const az = it.tx;
    const at = (a: number, h: number, n: number): V3 => [
      it.x + ax * a + it.tx * n,
      it.y + h,
      it.z + az * a + it.tz * n,
    ];
    if (it.kind === 'chevron') {
      for (const a of [-0.45, 0.45]) box(g, at(a, 0, 0)[0], it.y - 0.2, at(a, 0, 0)[2], 0.04, 1.2, 0.04, rot, steel);
      box(g, it.x, it.y + 0.95, it.z, 0.68, 0.85, 0.035, rot, dark, true);
      // the arrow points to the inside of the bend: against the side the board stands on
      const d = -it.dir;
      for (const face of [-1, 1]) {
        const n = face * 0.05;
        for (const k of [-0.34, 0.18]) {
          const tip: V3 = at((k + 0.3) * d, 1.37, n);
          for (const up of [1, -1]) {
            const p0 = at((k - 0.08) * d, 1.37 + up * 0.36, n);
            const p1 = at((k + 0.16) * d, 1.37 + up * 0.36, n);
            const p3 = at((k + 0.06) * d, 1.37, n);
            triangles(g, [p0, p1, tip, p3], -it.tx * -face, -it.tz * -face, amber);
          }
        }
      }
    } else {
      box(g, it.x, it.y - 0.2, it.z, 0.04, 1.75, 0.04, rot, steel);
      const face = -it.dir;
      const n = face * 0.05;
      const diamond: [V3, V3, V3, V3] = [at(0, 1.35, n), at(0.55, 1.9, n), at(0, 2.45, n), at(-0.55, 1.9, n)];
      triangles(g, diamond, it.tx * face, it.tz * face, yellow);
      triangles(
        g,
        [diamond[0], diamond[1], diamond[2], diamond[3]].map((v) => [
          v[0] - it.tx * n * 1.6,
          v[1],
          v[2] - it.tz * n * 1.6,
        ]) as [V3, V3, V3, V3],
        -it.tx * face,
        -it.tz * face,
        dark,
      );
      // bent arrow: the driver's right is this way along the board
      const right = it.dir;
      const bend = -it.turn * right;
      const m = face * 0.065;
      const stroke = (a0: number, h0: number, a1: number, h1: number) =>
        beam(g, at(a0, h0, m), at(a1, h1, m), 0.035, dark);
      stroke(-0.06 * bend, 1.62, -0.06 * bend, 1.95);
      stroke(-0.06 * bend, 1.95, 0.18 * bend, 2.14);
      stroke(0.18 * bend, 2.14, 0.02 * bend, 2.16);
      stroke(0.18 * bend, 2.14, 0.17 * bend, 1.98);
    }
  }
}

function buildShed(it: Item, g: Geo): void {
  const path = it.path as V3[];
  const hw = it.dir;
  const concrete = paint(0.2, 0.18, 0.155);
  const dark = paint(0.06, 0.055, 0.05);
  const stripe = paint(0.6, 0.36, 0.01, 1.2, MODE.retro, 1, 0.6, 0.04);
  const tube = paint(0.3, 0.24, 0.14, 4, MODE.lamp, 1, 0.66, 0.3);
  const rock = paint(0.13, 0.11, 0.092);
  const side = (i: number, lat: number, h: number): V3 => {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    const p = path[i];
    return [p[0] - ((b[2] - a[2]) / l) * lat, p[1] + h, p[2] + ((b[0] - a[0]) / l) * lat];
  };
  const W = hw + 1.55;
  const rot = Math.atan2(it.tx, it.tz);
  const r = rng(Math.round(it.x * 7 + it.z));
  for (let i = 0; i < path.length; i++) {
    for (const k of [-1, 1]) {
      const p = side(i, (hw + 1.05) * k, 0);
      box(g, p[0], p[1] - 0.6, p[2], 0.28, 6.2, 0.42, rot, concrete);
      box(g, p[0], p[1] + 0.2, p[2], 0.3, 0.45, 0.44, rot, stripe);
    }
    if (i === 1 || i === 4) {
      const p = side(i, 0, 5.02);
      box(g, p[0], p[1], p[2], 0.16, 0.14, 1.4, rot, tube, true);
    }
    if (i === 0) continue;
    for (const k of [-1, 1]) {
      // fascia along each open side
      const p = [side(i - 1, W * k, 5.15), side(i, W * k, 5.15), side(i, W * k, 6.3), side(i - 1, W * k, 6.3)] as const;
      if (k > 0) quad(g, p[0], p[1], p[2], p[3], concrete);
      else quad(g, p[1], p[0], p[3], p[2], concrete);
    }
    quad(g, side(i - 1, -W, 5.15), side(i, -W, 5.15), side(i, W, 5.15), side(i - 1, W, 5.15), dark);
    quad(g, side(i - 1, -W, 6.3), side(i - 1, W, 6.3), side(i, W, 6.3), side(i, -W, 6.3), rock);
    // the fall of rock the shed is there to catch
    for (let n = 0; n < 4; n++) {
      const p = side(i, (r() - 0.5) * W * 1.7, 6.4 + r() * 0.5);
      crag(g, r, p[0], p[1], p[2], 1.2 + r() * 1.6, 0.6 + r() * 1.1, 1.2 + r() * 1.6, rock);
    }
  }
  // the beam over each mouth, striped to catch the headlights
  for (const i of [0, path.length - 1]) {
    const p = path[i];
    for (let u = -W + 0.5; u < W; u += 1) {
      const q = side(i, u, 0);
      box(g, q[0], p[1] + 5.1, q[2], 0.3, 0.55, 0.12, rot, Math.round(u + W) % 2 ? stripe : dark, true);
    }
  }
}

function buildOverlook(it: Item, g: Geo): void {
  const path = it.path as V3[];
  const { half, hw, depth } = OVERLOOK;
  const gravel = paint(0.11, 0.095, 0.078);
  const stone = paint(0.2, 0.18, 0.15);
  const cap = paint(0.3, 0.28, 0.24);
  const steel = paint(0.09, 0.1, 0.11);
  const wood = paint(0.16, 0.085, 0.035);
  const lampGlow = paint(0.3, 0.2, 0.1, 4, MODE.lamp, 1, 0.55, 0.2);
  const blue = paint(0.01, 0.05, 0.16, 0.8, MODE.retro, 0.05, 0.2, 0.7);
  const white = paint(0.7, 0.7, 0.68, 1, MODE.retro);
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 8; i++) {
      const a = path[j * 9 + i];
      const b = path[j * 9 + i + 1];
      const c = path[(j + 1) * 9 + i + 1];
      const d = path[(j + 1) * 9 + i];
      quad(g, a, d, c, b, gravel);
    }
  }
  const y = path[2 * 9 + 4][1];
  const far = it.z + hw + depth;
  const wall = (x: number, z: number, hx: number, hz: number) => {
    box(g, x, y - 1.2, z, hx, 2.05, hz, 0, stone);
    box(g, x, y + 0.85, z, hx + 0.06, 0.13, hz + 0.06, 0, cap);
  };
  for (let u = -half + 1.25; u < half; u += 2.5) wall(it.x + u, far, 1.18, 0.24);
  for (const k of [-1, 1]) wall(it.x + k * half, far - (depth - 0.8) / 2, 0.24, (depth - 0.8) / 2);
  for (const u of [-0.75, 0, 0.75]) {
    const x = it.x + u * half;
    box(g, x, y, far - 0.9, 0.06, 3.3, 0.06, 0, steel);
    box(g, x, y + 3.2, far - 0.9, 0.17, 0.3, 0.17, 0, lampGlow, true);
  }
  // two coin telescopes pointed at the city, and somewhere to sit
  for (const u of [-0.28, 0.35]) {
    const x = it.x + u * half;
    box(g, x, y, far - 0.8, 0.09, 1.25, 0.09, 0, steel);
    beam(g, [x, y + 1.35, far - 1.15], [x, y + 1.42, far - 0.45], 0.13, steel);
  }
  for (const u of [-0.55, 0.12, 0.6]) {
    const x = it.x + u * half;
    box(g, x, y + 0.42, far - 2.4, 0.9, 0.07, 0.24, 0, wood);
    box(g, x, y + 0.7, far - 2.66, 0.9, 0.32, 0.04, 0, wood, true);
    for (const k of [-0.75, 0.75]) box(g, x + k, y, far - 2.45, 0.05, 0.42, 0.22, 0, steel);
  }
  // the brown-and-blue viewpoint board, read from the road
  const sx = it.x + half - 2.5;
  const sz = it.z + hw + 1.3;
  for (const k of [-0.7, 0.7]) box(g, sx + k, y - 0.2, sz, 0.05, 2.2, 0.05, 0, steel);
  box(g, sx, y + 1.7, sz, 1.05, 1.1, 0.05, 0, blue, true);
  for (const face of [-0.07, 0.07]) {
    for (const k of [-0.3, 0.3]) box(g, sx + k, y + 2.0, sz + face, 0.2, 0.4, 0.012, 0, white, true);
    box(g, sx, y + 2.18, sz + face, 0.14, 0.09, 0.012, 0, white, true);
    box(g, sx, y + 2.55, sz + face, 0.7, 0.07, 0.012, 0, white, true);
  }
}

/** A flat quad wound to face (nx, nz), whichever way its corners were listed. */
function triangles(g: Geo, p: [V3, V3, V3, V3], nx: number, nz: number, tail: number[]): void {
  const [a, b, c, d] = p;
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const front = (uy * vz - uz * vy) * nx + (ux * vy - uy * vx) * nz >= 0;
  if (front) quad(g, a, b, c, d, tail);
  else quad(g, a, d, c, b, tail);
}
