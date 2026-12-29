/** Fast surface and road lookups over the finished network. */
import type { GroundHit, RoadEdge, RoadHit, RoadNode } from '../contracts/world';
import { cellIndex, GCELL, GN, GridBuilder, type StaticGrid } from './grid';
import type { Terrain } from './terrain';

/** Every segment is registered this far beyond its kerb. */
const MARGIN = 16;
/** Width of the blend between road surface and verge. */
const EDGE_BLEND = 2;
const STRIDE = 8;
const MAXC = 24;

export class RoadIndex {
  /** ax, ay, az, bx, by, bz, halfWidth, cumulative length at a. */
  private readonly seg: Float64Array;
  private readonly segEdge: Int32Array;
  private readonly grid: StaticGrid;
  private readonly cEdge = new Int32Array(MAXC);
  private readonly cDist = new Float64Array(MAXC);
  private readonly cCov = new Float64Array(MAXC);
  private readonly cY = new Float64Array(MAXC);
  private readonly cGx = new Float64Array(MAXC);
  private readonly cGz = new Float64Array(MAXC);
  private readonly terrain: Terrain;
  private readonly edges: RoadEdge[];
  private readonly nodes: RoadNode[];

  constructor(edges: RoadEdge[], nodes: RoadNode[], terrain: Terrain) {
    this.edges = edges;
    this.nodes = nodes;
    this.terrain = terrain;
    let count = 0;
    for (const e of edges) count += e.cum.length - 1;
    for (const n of nodes) if (n.pad > 0) count++;
    this.seg = new Float64Array(count * STRIDE);
    this.segEdge = new Int32Array(count);
    const g = new GridBuilder();
    let s = 0;
    const push = (
      edge: number,
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      hw: number,
      at: number,
    ) => {
      this.seg.set([ax, ay, az, bx, by, bz, hw, at], s * STRIDE);
      this.segEdge[s] = edge;
      const r = hw + MARGIN;
      g.add(s, Math.min(ax, bx) - r, Math.min(az, bz) - r, Math.max(ax, bx) + r, Math.max(az, bz) + r);
      s++;
    };
    for (const e of edges) {
      const p = e.pts;
      for (let i = 1; i < e.cum.length; i++) {
        const a = i * 3 - 3;
        push(e.id, p[a], p[a + 1], p[a + 2], p[a + 3], p[a + 4], p[a + 5], e.width / 2, e.cum[i - 1]);
      }
    }
    // Junction pads are zero-length segments; they report the node's first edge.
    for (const n of nodes) if (n.pad > 0) push(~n.id, n.x, n.y, n.z, n.x, n.y, n.z, n.pad, 0);
    this.grid = g.build();
  }

  /** Signed clearance from the nearest kerb or pad, up to `MARGIN`. Ignores height. */
  clearance(x: number, z: number): number {
    const k = cellIndex(z) * GN + cellIndex(x);
    const { start, items } = this.grid;
    const seg = this.seg;
    let best = MARGIN;
    for (let q = start[k]; q < start[k + 1]; q++) {
      const o = items[q] * STRIDE;
      const ax = seg[o];
      const az = seg[o + 2];
      const dx = seg[o + 3] - ax;
      const dz = seg[o + 5] - az;
      const l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - ax - dx * t;
      const ez = z - az - dz * t;
      const d = Math.sqrt(ex * ex + ez * ez) - seg[o + 6];
      if (d < best) best = d;
    }
    return best;
  }

  /**
   * Clearance between an oriented rectangle and every road, pad and tunnel corridor.
   * Returns false if any comes closer than `margin` to its kerb.
   */
  rectClear(cx: number, cz: number, hx: number, hz: number, rot: number, margin: number): boolean {
    const c = Math.cos(rot);
    const sn = Math.sin(rot);
    const ex = Math.abs(c) * hx + Math.abs(sn) * hz + margin;
    const ez = Math.abs(sn) * hx + Math.abs(c) * hz + margin;
    const { start, items } = this.grid;
    const seg = this.seg;
    const i1 = cellIndex(cx + ex);
    const j1 = cellIndex(cz + ez);
    for (let j = cellIndex(cz - ez); j <= j1; j++)
      for (let i = cellIndex(cx - ex); i <= i1; i++) {
        const k = j * GN + i;
        for (let q = start[k]; q < start[k + 1]; q++) {
          const o = items[q] * STRIDE;
          const ax = seg[o] - cx;
          const az = seg[o + 2] - cz;
          const bx = seg[o + 3] - cx;
          const bz = seg[o + 5] - cz;
          const lim = seg[o + 6] + margin;
          const d = segRectDistance(ax * c - az * sn, ax * sn + az * c, bx * c - bz * sn, bx * sn + bz * c, hx, hz);
          if (d < lim) return false;
        }
      }
    return true;
  }

  /** True if another road's surface or a junction pad, at about height `y`, covers this point. */
  crossesOther(x: number, z: number, y: number, edge: number): boolean {
    const k = cellIndex(z) * GN + cellIndex(x);
    const { start, items } = this.grid;
    const seg = this.seg;
    for (let q = start[k]; q < start[k + 1]; q++) {
      const s = items[q];
      if (this.segEdge[s] === edge) continue;
      const o = s * STRIDE;
      const ax = seg[o];
      const az = seg[o + 2];
      const dx = seg[o + 3] - ax;
      const dz = seg[o + 5] - az;
      const l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - ax - dx * t;
      const ez = z - az - dz * t;
      const hw = seg[o + 6] + 0.3;
      if (ex * ex + ez * ez < hw * hw && Math.abs(seg[o + 1] + (seg[o + 4] - seg[o + 1]) * t - y) < 3) return true;
    }
    return false;
  }

  ground(x: number, z: number, yHint: number, out: GroundHit): GroundHit {
    const k = cellIndex(z) * GN + cellIndex(x);
    const { start, items } = this.grid;
    const seg = this.seg;
    const limit = yHint + 1.5;
    let n = 0;
    for (let q = start[k]; q < start[k + 1]; q++) {
      const s = items[q];
      const o = s * STRIDE;
      const ax = seg[o];
      const az = seg[o + 2];
      const dx = seg[o + 3] - ax;
      const dz = seg[o + 5] - az;
      const l2 = dx * dx + dz * dz;
      const u = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
      const t = u < 0 ? 0 : u > 1 ? 1 : u;
      const ex = x - ax - dx * t;
      const ez = z - az - dz * t;
      const d2 = ex * ex + ez * ez;
      const reach = seg[o + 6] + EDGE_BLEND;
      if (d2 >= reach * reach) continue;
      const d = Math.sqrt(d2);
      const ay = seg[o + 1];
      const dy = seg[o + 4] - ay;
      // Height extrapolates a little past the ends so joints stay straight.
      const uy = u < -1 ? -1 : u > 2 ? 2 : u;
      const y = ay + dy * uy;
      if (y > limit) continue;
      const edge = this.segEdge[s];
      let c = 0;
      while (c < n && this.cEdge[c] !== edge) c++;
      // Within one road the closest segment wins.
      const score = d + (u < 0 ? -u : u > 1 ? u - 1 : 0) * 0.01;
      if (c < n) {
        if (score >= this.cDist[c]) continue;
      } else {
        if (n === MAXC) continue;
        n++;
      }
      const slope = l2 > 0 ? dy / l2 : 0;
      this.cEdge[c] = edge;
      this.cDist[c] = score;
      this.cCov[c] = reach - d;
      this.cY[c] = y;
      this.cGx[c] = slope * dx;
      this.cGz[c] = slope * dz;
    }

    const terrain = this.terrain;
    const th = terrain.height(x, z);
    let top = -Infinity;
    for (let c = 0; c < n; c++) if (this.cY[c] > top) top = this.cY[c];
    // Standing on the streets above a tunnel.
    if (n === 0 || (th <= limit && th > top + 3)) return this.bare(x, z, th, out);

    let sw = 0;
    let sy = 0;
    let gx = 0;
    let gz = 0;
    let cov = 0;
    let bestCov = -1;
    let bestEdge = -1;
    for (let c = 0; c < n; c++) {
      const level = this.cY[c] - (top - 1.6);
      if (level <= 0) continue;
      const fade = level < 0.6 ? level / 0.6 : 1;
      const w = this.cCov[c] * this.cCov[c] * fade;
      sw += w;
      sy += this.cY[c] * w;
      gx += this.cGx[c] * w;
      gz += this.cGz[c] * w;
      const cc = this.cCov[c] * fade;
      if (cc > cov) cov = cc;
      const e = this.cEdge[c];
      const prefer = e >= 0 ? this.cCov[c] + 100 : this.cCov[c];
      if (cc >= EDGE_BLEND && prefer > bestCov) {
        bestCov = prefer;
        bestEdge = e;
      }
    }
    let y = sy / sw;
    gx /= sw;
    gz /= sw;
    if (cov < EDGE_BLEND) {
      const t = cov / EDGE_BLEND;
      // Never dip to the land far below a deck: that edge is walled.
      if (y - th < 2.5) y = th + (y - th) * t;
      return this.finish(out, y, gx * t, gz * t, t > 0.5 ? 'asphalt' : terrain.surface(x, z, th), -1);
    }
    if (bestEdge < 0) bestEdge = this.nodes[~bestEdge].edges[0];
    const cls = this.edges[bestEdge].cls;
    return this.finish(out, y, gx, gz, cls === 'dock' ? 'concrete' : cls === 'dirt' ? 'dirt' : 'asphalt', bestEdge);
  }

  private bare(x: number, z: number, th: number, out: GroundHit): GroundHit {
    const t = this.terrain;
    const gx = (t.height(x + 2, z) - t.height(x - 2, z)) / 4;
    const gz = (t.height(x, z + 2) - t.height(x, z - 2)) / 4;
    return this.finish(out, th, gx, gz, t.surface(x, z, th), -1);
  }

  private finish(
    out: GroundHit,
    y: number,
    gx: number,
    gz: number,
    surface: GroundHit['surface'],
    edge: number,
  ): GroundHit {
    const l = Math.sqrt(gx * gx + gz * gz + 1);
    out.y = y;
    out.nx = -gx / l;
    out.ny = 1 / l;
    out.nz = -gz / l;
    out.surface = surface;
    out.edge = edge;
    return out;
  }

  nearestRoad(x: number, z: number, yHint: number, maxDist: number, out: RoadHit): RoadHit | null {
    const ci = cellIndex(x);
    const cj = cellIndex(z);
    const { start, items } = this.grid;
    const seg = this.seg;
    let best = -1;
    let bestScore = maxDist;
    let bestT = 0;
    for (let ring = 0; ; ring++) {
      for (let j = cj - ring; j <= cj + ring; j++) {
        if (j < 0 || j >= GN) continue;
        const inner = j !== cj - ring && j !== cj + ring;
        for (let i = ci - ring; i <= ci + ring; i += inner && ring > 0 ? ring * 2 : 1) {
          if (i < 0 || i >= GN) continue;
          const k = j * GN + i;
          for (let q = start[k]; q < start[k + 1]; q++) {
            const s = items[q];
            if (this.segEdge[s] < 0) continue;
            const o = s * STRIDE;
            const ax = seg[o];
            const az = seg[o + 2];
            const dx = seg[o + 3] - ax;
            const dz = seg[o + 5] - az;
            const l2 = dx * dx + dz * dz;
            let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const ex = x - ax - dx * t;
            const ez = z - az - dz * t;
            const d2 = ex * ex + ez * ez;
            if (d2 > bestScore * bestScore) continue;
            const dy = Math.abs(seg[o + 1] + (seg[o + 4] - seg[o + 1]) * t - yHint);
            const score = Math.sqrt(d2) + (dy > 3.5 ? (dy - 3.5) * 4 : 0);
            if (score <= bestScore) {
              bestScore = score;
              best = s;
              bestT = t;
            }
          }
        }
      }
      const covered = MARGIN + ring * GCELL;
      if (covered >= maxDist || (best >= 0 && bestScore <= covered) || ring >= GN) break;
    }
    if (best < 0) return null;
    const o = best * STRIDE;
    const ax = seg[o];
    const az = seg[o + 2];
    const dx = seg[o + 3] - ax;
    const dz = seg[o + 5] - az;
    const len = Math.sqrt(dx * dx + dz * dz) || 1;
    out.edge = this.segEdge[best];
    out.x = ax + dx * bestT;
    out.z = az + dz * bestT;
    out.y = seg[o + 1] + (seg[o + 4] - seg[o + 1]) * bestT;
    out.s = seg[o + 7] + len * bestT;
    // Right of travel is (-dz, dx).
    out.lateral = (-(x - out.x) * dz + (z - out.z) * dx) / len;
    out.dist = Math.hypot(x - out.x, z - out.z);
    out.heading = Math.atan2(dx, dz);
    return out;
  }
}

/** Distance from segment a→b to the axis-aligned rectangle [-hx,hx]×[-hz,hz]; 0 if they touch. */
export function segRectDistance(ax: number, az: number, bx: number, bz: number, hx: number, hz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  // Slab test for intersection.
  let t0 = 0;
  let t1 = 1;
  let hit = true;
  for (let axis = 0; axis < 2; axis++) {
    const p = axis ? az : ax;
    const d = axis ? dz : dx;
    const h = axis ? hz : hx;
    if (Math.abs(d) < 1e-9) {
      if (p < -h || p > h) hit = false;
    } else {
      let u = (-h - p) / d;
      let v = (h - p) / d;
      if (u > v) {
        const w = u;
        u = v;
        v = w;
      }
      if (u > t0) t0 = u;
      if (v < t1) t1 = v;
      if (t0 > t1) hit = false;
    }
  }
  if (hit) return 0;
  const px = Math.max(Math.abs(ax) - hx, 0);
  const pz = Math.max(Math.abs(az) - hz, 0);
  const qx = Math.max(Math.abs(bx) - hx, 0);
  const qz = Math.max(Math.abs(bz) - hz, 0);
  let best = Math.min(px * px + pz * pz, qx * qx + qz * qz);
  const l2 = dx * dx + dz * dz;
  if (l2 > 0) {
    for (let c = 0; c < 4; c++) {
      const cx = c & 1 ? hx : -hx;
      const cz = c & 2 ? hz : -hz;
      let t = ((cx - ax) * dx + (cz - az) * dz) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = cx - ax - dx * t;
      const ez = cz - az - dz * t;
      const d2 = ex * ex + ez * ez;
      if (d2 < best) best = d2;
    }
  }
  return Math.sqrt(best);
}
