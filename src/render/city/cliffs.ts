/**
 * Cut rock faces on the Ridge. The world holds a wall wherever a road runs under a hillside; this
 * draws the crag that stands on it, merged into the chunk's ground so it costs no extra draw.
 */
import { CHUNK, type RoadHit, type Wall, WORLD_HALF, type World } from '../../contracts/world';
import { clamp } from '../../core/math';
import { noise } from '../../world/terrain';
import type { Geo, V3 } from './geo';

export interface Cliffs {
  /** Chunk key (cz * grid + cx) to the rock walls in it. */
  byChunk: Map<number, Wall[]>;
  /** Wall end points shared with no other rock wall, which need their profile closed. */
  ends: Set<string>;
}

const endKey = (x: number, z: number) => `${x.toFixed(1)},${z.toFixed(1)}`;

export function planCliffs(world: World, grid: number): Cliffs {
  const walls = new Set<Wall>();
  for (const e of world.edges) {
    if (e.cls !== 'mountain') continue;
    for (let i = 0; i < e.cum.length; i += 2) {
      world.walls(e.pts[i * 3], e.pts[i * 3 + 2], e.width / 2 + 3, (w) => {
        // the map's own boundary is rock too, but kilometres tall
        if (w.kind === 'rock' && w.yMax < 800) walls.add(w);
      });
    }
  }
  const byChunk = new Map<number, Wall[]>();
  const uses = new Map<string, number>();
  for (const w of walls) {
    const cx = Math.floor(((w.ax + w.bx) / 2 + WORLD_HALF) / CHUNK);
    const cz = Math.floor(((w.az + w.bz) / 2 + WORLD_HALF) / CHUNK);
    const key = cz * grid + cx;
    let list = byChunk.get(key);
    if (!list) byChunk.set(key, (list = []));
    list.push(w);
    for (const k of [endKey(w.ax, w.az), endKey(w.bx, w.bz)]) uses.set(k, (uses.get(k) ?? 0) + 1);
  }
  const ends = new Set<string>();
  for (const [k, n] of uses) if (n === 1) ends.add(k);
  return { byChunk, ends };
}

const hit = {} as RoadHit;
const ROWS = 6;

/** The profile of the face at one point of the wall: ROWS points from the verge up into the hill. */
function column(world: World, x: number, z: number, yHint: number, out: V3[]): { ox: number; oz: number } {
  const road = world.nearestRoad(x, z, yHint, 16, hit);
  const y = road ? road.y : world.terrain(x, z);
  let ox = road ? x - road.x : 1;
  let oz = road ? z - road.z : 0;
  const l = Math.hypot(ox, oz) || 1;
  ox /= l;
  oz /= l;
  const rise = world.terrain(x + ox * 24, z + oz * 24) - y;
  // tall buttresses and saddles rather than one even wall
  const H = clamp(rise * 0.8, 4.5, 15) * (1 + 0.45 * noise(x / 23, z / 23, 17)) + 1.5;
  const a = Math.abs(noise(x / 6.5, z / 6.5, 5));
  const b = Math.abs(noise(x / 4.3, z / 4.3, 6));
  const c = noise(x / 9, z / 9, 7);
  const at = (i: number, o: number, h: number) => {
    out[i] = [x + ox * o, h, z + oz * o];
  };
  at(0, 0, y - 0.6);
  at(1, 0.1 + 1.1 * a, y + H * (0.2 + 0.08 * c));
  at(2, 0.5 + 2.4 * b, y + H * (0.55 + 0.14 * a));
  at(3, 1.1 + 3.2 * a, y + H * (0.86 + 0.1 * c));
  at(4, 5 + 2 * c, y + H + 1.6 * b);
  at(5, 13, Math.max(world.terrain(x + ox * 13, z + oz * 13), y + 1) - 0.5);
  return { ox, oz };
}

/** One triangle with its own normal, turned to face the road or the sky. */
function facet(g: Geo, a: V3, b: V3, c: V3, ox: number, oz: number, tone: number): void {
  let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
  let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const l = Math.hypot(nx, ny, nz);
  if (l < 1e-4) return;
  const flip = nx * -ox + ny * 0.6 + nz * -oz < 0;
  const k = (flip ? -1 : 1) / l;
  nx *= k;
  ny *= k;
  nz *= k;
  const put = (p: V3) => g.v(p[0], p[1], p[2], nx, ny, nz, 0.1, 0.09, 0.07, 0, 1, tone);
  const i = put(a);
  put(flip ? c : b);
  put(flip ? b : c);
  g.tri(i, i + 1, i + 2);
}

/** Append the crags of one chunk, yielding between walls. */
export function* buildCliffs(world: World, cliffs: Cliffs, key: number, g: Geo): Generator<void> {
  const list = cliffs.byChunk.get(key);
  if (!list) return;
  let prev: V3[] = new Array(ROWS);
  let next: V3[] = new Array(ROWS);
  let done = 0;
  for (const w of list) {
    const len = Math.hypot(w.bx - w.ax, w.bz - w.az);
    const n = Math.max(1, Math.round(len / 3.4));
    for (let i = 0; i <= n; i++) {
      const x = w.ax + ((w.bx - w.ax) * i) / n;
      const z = w.az + ((w.bz - w.az) * i) / n;
      const { ox, oz } = column(world, x, z, w.yMin + 1, next);
      if (i > 0) {
        for (let r = 0; r < ROWS - 1; r++) {
          const tone = 0.75 + Math.abs(noise((x + z) / 11, r * 1.7, 31)) * 1.1 + (r === 3 ? 0.25 : 0);
          facet(g, prev[r], next[r], next[r + 1], ox, oz, tone);
          facet(g, prev[r], next[r + 1], prev[r + 1], ox, oz, tone * 0.82);
        }
      }
      // close the profile where the cliff stops, so its inside never shows
      if ((i === 0 && cliffs.ends.has(endKey(w.ax, w.az))) || (i === n && cliffs.ends.has(endKey(w.bx, w.bz)))) {
        const s = i === 0 ? -1 : 1;
        const tx = ((w.bx - w.ax) / len) * s;
        const tz = ((w.bz - w.az) / len) * s;
        const foot: V3 = [next[5][0], next[0][1], next[5][2]];
        for (let r = 0; r < ROWS - 1; r++) facet(g, foot, next[r], next[r + 1], -tx, -tz, 0.8);
      }
      [prev, next] = [next, prev];
    }
    if (++done % 6 === 0) yield;
  }
}
