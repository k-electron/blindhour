/**
 * What keeps open roads readable and dramatic at speed: reflector posts, rail reflectors, chevron
 * boards round the bends and warning signs before them. All visual: collisions live in the world.
 */
import type { RoadEdge, World } from '../../contracts/world';
import type { Halo } from './buildings';
import { beam, box, type Geo, quad, type V3 } from './geo';
import { MODE } from './materials';
import { outerHalf, paint, type RoadNet } from './roads';

interface Item {
  kind: 'post' | 'chevron' | 'warn';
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
}

/** Edge id to what stands beside it, plus the points of light that carry it into the distance. */
export interface Roadside {
  items: Map<number, Item[]>;
  halos: Halo[];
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
        let lat = e.bridge ? outerHalf(e) + 0.05 : hw + shoulder + 0.33;
        let post = false;
        if (!e.bridge && !rail) {
          const rock = rocky(p.x - p.tz * (hw + 0.55) * side, p.z + p.tx * (hw + 0.55) * side, p.y);
          if (rock) lat = hw + 0.42;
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
  return { items, halos };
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
    const lat = hw + 0.45;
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
    const probe = hw + 0.55;
    const rock = rocky(p.x - p.tz * probe * dir, p.z + p.tx * probe * dir, p.y);
    const lat = rock ? hw + 0.45 : hw + 1.9;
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
