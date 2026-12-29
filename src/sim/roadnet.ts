/** Queries over the road graph: sampling lanes, path finding and line of sight. No per-call allocations. */

import type { RoadClass, RoadEdge, RoadHit, Wall, World } from '../contracts/world';
import { wrapAngle } from '../core/math';

/** Posted speeds in m/s. */
export const SPEED_LIMIT: Record<RoadClass, number> = {
  highway: 30,
  arterial: 19,
  street: 14,
  alley: 8,
  mountain: 16,
  dock: 11,
  dirt: 10,
};

export interface Pose {
  x: number;
  y: number;
  z: number;
  h: number;
}
export const newPose = (): Pose => ({ x: 0, y: 0, z: 0, h: 0 });
export const newHit = (): RoadHit => ({ edge: 0, s: 0, lateral: 0, dist: 0, x: 0, y: 0, z: 0, heading: 0 });

/** Index of the segment containing distance s in a cumulative-length array. */
export function segmentAt(cum: Float32Array, s: number): number {
  let lo = 0;
  let hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((cum[mid] as number) <= s) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function samplePolyline(pts: Float32Array, cum: Float32Array, s: number, out: Pose): number {
  const i = segmentAt(cum, s);
  const a = i * 3;
  const c0 = cum[i] as number;
  const len = (cum[i + 1] as number) - c0;
  const t = len > 1e-6 ? Math.min(1, Math.max(0, (s - c0) / len)) : 0;
  const x0 = pts[a] as number;
  const y0 = pts[a + 1] as number;
  const z0 = pts[a + 2] as number;
  const dx = (pts[a + 3] as number) - x0;
  const dz = (pts[a + 5] as number) - z0;
  out.x = x0 + dx * t;
  out.y = y0 + ((pts[a + 4] as number) - y0) * t;
  out.z = z0 + dz * t;
  out.h = Math.atan2(dx, dz);
  return i;
}

export const laneWidth = (e: RoadEdge) => e.width / (2 * Math.max(1, e.lanes));

/** Point on a lane, `s` metres along the travel direction, offset `off` metres right of the centreline. */
export function lanePoint(e: RoadEdge, dir: 1 | -1, s: number, off: number, out: Pose): Pose {
  samplePolyline(e.pts, e.cum, dir === 1 ? s : e.length - s, out);
  if (dir === -1) out.h = wrapAngle(out.h + Math.PI);
  out.x -= Math.cos(out.h) * off;
  out.z += Math.sin(out.h) * off;
  return out;
}

export class RoadNet {
  world: World;
  private g: Float64Array;
  private came: Int32Array;
  private seen: Int32Array;
  private closed: Int32Array;
  private heapNode: Int32Array;
  private heapKey: Float64Array;
  private size = 0;
  private stamp = 0;
  private back: Int32Array;
  private rayAx = 0;
  private rayAz = 0;
  private rayBx = 0;
  private rayBz = 0;
  private rayY = 0;
  private blocked = false;
  private visitWall: (w: Wall) => void;

  constructor(world: World) {
    this.world = world;
    const n = world.nodes.length;
    this.g = new Float64Array(n);
    this.came = new Int32Array(n);
    this.seen = new Int32Array(n);
    this.closed = new Int32Array(n);
    this.back = new Int32Array(n);
    this.heapNode = new Int32Array(n * 6 + 8);
    this.heapKey = new Float64Array(n * 6 + 8);
    this.visitWall = (w) => {
      if (this.blocked || w.kind === 'rail' || w.kind === 'barrier') return;
      if (this.rayY < w.yMin || this.rayY > w.yMax) return;
      const rx = this.rayBx - this.rayAx;
      const rz = this.rayBz - this.rayAz;
      const sx = w.bx - w.ax;
      const sz = w.bz - w.az;
      const den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) return;
      const qx = w.ax - this.rayAx;
      const qz = w.az - this.rayAz;
      const t = (qx * sz - qz * sx) / den;
      const u = (qx * rz - qz * rx) / den;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) this.blocked = true;
    };
  }

  /** True when no building or rock stands between the two points. */
  los(ax: number, ay: number, az: number, bx: number, _by: number, bz: number): boolean {
    this.rayAx = ax;
    this.rayAz = az;
    this.rayBx = bx;
    this.rayBz = bz;
    this.rayY = ay + 1;
    this.blocked = false;
    this.world.walls((ax + bx) / 2, (az + bz) / 2, Math.hypot(bx - ax, bz - az) / 2 + 1, this.visitWall);
    return !this.blocked;
  }

  private push(node: number, key: number): void {
    if (this.size >= this.heapNode.length) return;
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if ((this.heapKey[p] as number) <= key) break;
      this.heapKey[i] = this.heapKey[p] as number;
      this.heapNode[i] = this.heapNode[p] as number;
      i = p;
    }
    this.heapKey[i] = key;
    this.heapNode[i] = node;
  }

  private pop(): number {
    const top = this.heapNode[0] as number;
    const size = --this.size;
    const key = this.heapKey[size] as number;
    const node = this.heapNode[size] as number;
    let i = 0;
    for (;;) {
      let c = i * 2 + 1;
      if (c >= size) break;
      if (c + 1 < size && (this.heapKey[c + 1] as number) < (this.heapKey[c] as number)) c++;
      if ((this.heapKey[c] as number) >= key) break;
      this.heapKey[i] = this.heapKey[c] as number;
      this.heapNode[i] = this.heapNode[c] as number;
      i = c;
    }
    this.heapKey[i] = key;
    this.heapNode[i] = node;
    return top;
  }

  /**
   * A* from either end of `fromEdge` (seen from x,z) to node `goal`. Writes node ids into `out`
   * and returns the count (0 if unreachable).
   */
  path(fromEdge: number, x: number, z: number, goal: number, out: Int32Array): number {
    const { nodes, edges } = this.world;
    const e = edges[fromEdge];
    const target = nodes[goal];
    if (!e || !target) return 0;
    const stamp = ++this.stamp;
    this.size = 0;
    for (let k = 0; k < 2; k++) {
      const id = k === 0 ? e.a : e.b;
      const n = nodes[id];
      if (!n) continue;
      this.g[id] = Math.hypot(n.x - x, n.z - z);
      this.came[id] = -1;
      this.seen[id] = stamp;
      this.push(id, (this.g[id] as number) + Math.hypot(n.x - target.x, n.z - target.z));
    }
    while (this.size > 0) {
      const id = this.pop();
      if (this.closed[id] === stamp) continue;
      this.closed[id] = stamp;
      if (id === goal) {
        let count = 0;
        for (let c = id; c >= 0; c = this.came[c] as number) this.back[count++] = c;
        const take = Math.min(count, out.length);
        for (let i = 0; i < take; i++) out[i] = this.back[count - 1 - i] as number;
        return take;
      }
      const n = nodes[id];
      if (!n) continue;
      for (let i = 0; i < n.edges.length; i++) {
        const edge = edges[n.edges[i] as number];
        if (!edge) continue;
        const other = edge.a === id ? edge.b : edge.a;
        if (this.closed[other] === stamp) continue;
        const g = (this.g[id] as number) + edge.length;
        if (this.seen[other] === stamp && g >= (this.g[other] as number)) continue;
        this.seen[other] = stamp;
        this.g[other] = g;
        this.came[other] = id;
        const m = nodes[other];
        if (m) this.push(other, g + Math.hypot(m.x - target.x, m.z - target.z));
      }
    }
    return 0;
  }

  /** Edge id joining two adjacent nodes, or -1. */
  edgeBetween(a: number, b: number): number {
    const n = this.world.nodes[a];
    if (!n) return -1;
    for (let i = 0; i < n.edges.length; i++) {
      const id = n.edges[i] as number;
      const e = this.world.edges[id];
      if (e && (e.a === b || e.b === b)) return id;
    }
    return -1;
  }
}
