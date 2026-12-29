/** Road, junction, pavement, bridge and tunnel geometry, built one edge or node at a time. */

import type { RoadClass, RoadEdge, World } from '../../contracts/world';
import { clamp } from '../../core/math';
import { OVERLOOK } from '../../world/features';
import { beam, box, Geo, quad, type V3 } from './geo';
import type { Emitter } from './lights';
import { MODE } from './materials';
import { CLS, KIND } from './roadMaterial';

export const roadGeo = () => new Geo({ aRoad: 4, aInfo: 4 });
export const furnitureGeo = () => new Geo({ color: 3, aGlow: 4, aMode: 1 });

/** Attribute tail for plain coloured furniture. */
export const paint = (r: number, g: number, b: number, glow = 0, mode = 0, gr = r, gg = g, gb = b): number[] => [
  r,
  g,
  b,
  gr,
  gg,
  gb,
  glow,
  mode,
];

const PAVEMENT: Record<RoadClass, number> = {
  highway: 0,
  arterial: 4,
  street: 3,
  alley: 0.9,
  mountain: 0,
  dock: 0,
  dirt: 0,
};
const SHOULDER: Record<RoadClass, number> = {
  highway: 1.4,
  arterial: 0,
  street: 0,
  alley: 0,
  mountain: 1.1,
  dock: 0.8,
  dirt: 0.8,
};
const RANK: Record<RoadClass, number> = {
  highway: 6,
  arterial: 5,
  street: 4,
  mountain: 3,
  dock: 2,
  alley: 1,
  dirt: 0,
};

export const walkWidth = (e: RoadEdge) => (e.bridge ? 1.4 : e.tunnel ? 0.8 : PAVEMENT[e.cls]);
/** Distance from centreline to the outermost built surface. */
export const outerHalf = (e: RoadEdge) => e.width / 2 + walkWidth(e) + (walkWidth(e) ? 0 : SHOULDER[e.cls]);

interface Sample {
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  slope: number;
  s: number;
}

export class RoadNet {
  private world: World;
  constructor(world: World) {
    this.world = world;
  }

  private trim(e: RoadEdge): [number, number] {
    let a = this.world.nodes[e.a].pad;
    let b = this.world.nodes[e.b].pad;
    const max = Math.max(0, e.length - 1);
    if (a + b > max) {
      const k = max / (a + b);
      a *= k;
      b *= k;
    }
    return [a, b];
  }

  /** Point and tangent at distance s along the edge. */
  at(e: RoadEdge, s: number): Sample {
    const { pts, cum } = e;
    const n = cum.length;
    let lo = 0;
    let hi = n - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    const d = cum[lo + 1] - cum[lo] || 1;
    const t = clamp((s - cum[lo]) / d, 0, 1);
    const i = lo * 3;
    const dx = pts[i + 3] - pts[i];
    const dy = pts[i + 4] - pts[i + 1];
    const dz = pts[i + 5] - pts[i + 2];
    const l = Math.hypot(dx, dz) || 1;
    return {
      x: pts[i] + dx * t,
      y: pts[i + 1] + dy * t,
      z: pts[i + 2] + dz * t,
      tx: dx / l,
      tz: dz / l,
      slope: dy / l,
      s,
    };
  }

  /** At a plain joint both edges must share one cross-section or a wedge opens between them. */
  private joint(e: RoadEdge, atA: boolean, smp: Sample): void {
    const node = this.world.nodes[atA ? e.a : e.b];
    if (node.pad > 0 || node.edges.length !== 2) return;
    const other = this.world.edges[node.edges[0] === e.id ? node.edges[1] : node.edges[0]];
    const oAtA = other.a === node.id;
    const o = this.at(other, oAtA ? 0 : other.length);
    // express the neighbour's tangent in this edge's direction of travel
    const flip = oAtA === atA ? -1 : 1;
    const tx = smp.tx + o.tx * flip;
    const tz = smp.tz + o.tz * flip;
    const l = Math.hypot(tx, tz);
    if (l > 0.2) {
      smp.tx = tx / l;
      smp.tz = tz / l;
    }
  }

  samples(e: RoadEdge): Sample[] {
    const [a, b] = this.trim(e);
    const out: Sample[] = [this.at(e, a)];
    let last = a;
    for (let i = 1; i < e.cum.length - 1; i++) {
      const s = e.cum[i];
      if (s <= a + 0.8 || s >= e.length - b - 0.8) continue;
      // long straight runs need few vertices
      const p = out[out.length - 1];
      const q = this.at(e, s);
      if (s - last < 17 && Math.abs(q.tx - p.tx) + Math.abs(q.tz - p.tz) < 0.02 && Math.abs(q.slope - p.slope) < 0.008)
        continue;
      out.push(q);
      last = s;
    }
    out.push(this.at(e, e.length - b));
    this.joint(e, true, out[0]);
    this.joint(e, false, out[out.length - 1]);
    return out;
  }

  edge(id: number, road: Geo, deck: Geo, emit: (e: Emitter) => void): void {
    const e = this.world.edges[id];
    const S = this.samples(e);
    const hw = e.width / 2;
    const cls = CLS[e.cls];
    const len = S[S.length - 1].s - S[0].s;
    const s0 = S[0].s;
    const walk = walkWidth(e);
    const shoulder = walk ? 0 : SHOULDER[e.cls];
    const urban = e.cls === 'street' || e.cls === 'arterial';
    const nA = this.world.nodes[e.a];
    const nB = this.world.nodes[e.b];
    const crossing = urban && !e.bridge && !e.tunnel;
    const flags =
      (crossing && nA.pad > 0 && nA.edges.length > 2 ? 1 : 0) + (crossing && nB.pad > 0 && nB.edges.length > 2 ? 2 : 0);

    /** A strip between two lateral offsets (and heights) along the whole edge; winding faces `up` when l0 < l1. */
    const strip = (l0: number, h0: number, l1: number, h1: number, kind: number, c: number, fl: number) => {
      const first = road.count;
      for (const p of S) {
        const rx = -p.tz;
        const rz = p.tx;
        let nx = -p.tx * p.slope;
        let ny = 1;
        let nz = -p.tz * p.slope;
        if (kind === KIND.kerb) {
          const up = h1 > h0 ? -1 : 1;
          nx = rx * up;
          ny = 0;
          nz = rz * up;
        }
        const k = Math.hypot(nx, ny, nz);
        for (let side = 0; side < 2; side++) {
          const l = side ? l1 : l0;
          const h = side ? h1 : h0;
          road.v(
            p.x + rx * l,
            p.y + h,
            p.z + rz * l,
            nx / k,
            ny / k,
            nz / k,
            l,
            p.s - s0,
            hw,
            len,
            e.lanes,
            c,
            kind,
            fl,
          );
        }
      }
      for (let i = 0; i < S.length - 1; i++) {
        const v = first + i * 2;
        road.face(v, v + 1, v + 3, v + 2);
      }
    };

    strip(-hw, 0.03, hw, 0.03, KIND.lane, cls, flags);
    if (shoulder) {
      const sc = e.cls === 'highway' || e.cls === 'dock' ? cls : CLS.dirt;
      strip(hw, 0.028, hw + shoulder, -0.05, KIND.lane, sc, 0);
      strip(-hw - shoulder, -0.05, -hw, 0.028, KIND.lane, sc, 0);
    }
    if (walk) {
      strip(hw, 0.03, hw, 0.15, KIND.kerb, cls, 0);
      strip(hw, 0.15, hw + walk, 0.15, KIND.walk, cls, 0);
      strip(-hw, 0.15, -hw, 0.03, KIND.kerb, cls, 0);
      strip(-hw - walk, 0.15, -hw, 0.15, KIND.walk, cls, 0);
      if (!e.bridge && !e.tunnel) {
        // skirts hide any gap down to the ground
        strip(hw + walk, 0.15, hw + walk + 0.5, -0.7, KIND.walk, cls, 0);
        strip(-hw - walk - 0.5, -0.7, -hw - walk, 0.15, KIND.walk, cls, 0);
      }
    }

    if (e.bridge) this.bridge(e, S, deck);
    else if (e.tunnel) this.tunnel(e, S, deck, emit);
    else {
      for (let side = 0; side < 2; side++) {
        if (e.rails[side]) this.guardRail(S, (side ? 1 : -1) * (hw + walk + 0.75), deck);
      }
    }
  }

  private guardRail(S: Sample[], lat: number, g: Geo): void {
    const steel = paint(0.22, 0.23, 0.25);
    const red = paint(0.3, 0.02, 0.02, 2.4, MODE.retro, 1, 0.1, 0.05);
    const pt = (p: Sample, h: number): V3 => [p.x - p.tz * lat, p.y + h, p.z + p.tx * lat];
    let post = 0;
    for (let i = 0; i < S.length - 1; i++) {
      const a = S[i];
      const b = S[i + 1];
      // the way into the overlook stays open
      const mid = pt(a, 0);
      if (Math.abs(mid[0] - OVERLOOK.x) < OVERLOOK.half && mid[2] > OVERLOOK.z && mid[2] < OVERLOOK.z + 12) continue;
      beam(g, pt(a, 0.72), pt(b, 0.72), 0.09, steel);
      const d = b.s - a.s;
      for (; post < d; post += 4) {
        const t = post / d;
        const x = a.x + (b.x - a.x) * t - a.tz * lat;
        const z = a.z + (b.z - a.z) * t + a.tx * lat;
        const y = a.y + (b.y - a.y) * t;
        box(g, x, y - 0.2, z, 0.06, 0.95, 0.06, 0, steel);
        box(g, x, y + 0.76, z, 0.07, 0.09, 0.07, 0, red);
      }
      post -= d;
    }
  }

  private bridge(e: RoadEdge, S: Sample[], g: Geo): void {
    const half = outerHalf(e) + 0.45;
    const concrete = paint(0.2, 0.19, 0.18);
    const dark = paint(0.07, 0.07, 0.08);
    const rail = paint(0.3, 0.32, 0.36);
    const strip = paint(0.1, 0.1, 0.1, 1.4, MODE.lamp, 0.15, 0.75, 1);
    const pt = (p: Sample, lat: number, h: number): V3 => [p.x - p.tz * lat, p.y + h, p.z + p.tx * lat];
    for (let i = 0; i < S.length - 1; i++) {
      const a = S[i];
      const b = S[i + 1];
      for (const k of [-1, 1]) {
        const out = half * k;
        const inner = (half - 0.35) * k;
        // outer fascia, parapet, top and inner face
        const P = [pt(a, out, -1.5), pt(b, out, -1.5), pt(b, out, 1), pt(a, out, 1)] as const;
        const Q = [pt(a, inner, 0.1), pt(b, inner, 0.1), pt(b, inner, 1), pt(a, inner, 1)] as const;
        if (k > 0) {
          quad(g, P[0], P[1], P[2], P[3], concrete);
          quad(g, Q[0], Q[3], Q[2], Q[1], concrete);
          quad(g, pt(a, inner, 1), pt(a, out, 1), pt(b, out, 1), pt(b, inner, 1), concrete);
        } else {
          quad(g, P[0], P[3], P[2], P[1], concrete);
          quad(g, Q[0], Q[1], Q[2], Q[3], concrete);
          quad(g, pt(a, out, 1), pt(a, inner, 1), pt(b, inner, 1), pt(b, out, 1), concrete);
        }
        beam(g, pt(a, out * 0.985, 1.28), pt(b, out * 0.985, 1.28), 0.07, rail);
        beam(g, pt(a, out + 0.06 * k, -0.35), pt(b, out + 0.06 * k, -0.35), 0.06, strip);
      }
      quad(g, pt(a, -half, -1.5), pt(b, -half, -1.5), pt(b, half, -1.5), pt(a, half, -1.5), dark);
    }
    // piers down to the ground or sea bed
    for (let s = 14; s < e.length - 8; s += 34) {
      const p = this.at(e, s);
      const floor = Math.max(this.world.terrain(p.x, p.z), -8) - 1.5;
      const top = p.y - 1.5;
      if (top - floor < 2.5) continue;
      const rot = Math.atan2(p.tx, p.tz);
      box(g, p.x, floor, p.z, Math.min(half * 0.62, 6.5), top - floor - 0.9, 1.3, rot, concrete);
      box(g, p.x, top - 0.9, p.z, half - 0.2, 0.9, 1.7, rot, concrete, true);
    }
  }

  private tunnel(e: RoadEdge, S: Sample[], g: Geo, emit: (e: Emitter) => void): void {
    const half = outerHalf(e) + 0.15;
    const tile = paint(0.16, 0.14, 0.11);
    const low = paint(0.06, 0.06, 0.07);
    const roof = paint(0.035, 0.035, 0.04);
    const tube = paint(0.2, 0.18, 0.12, 4.5, MODE.always, 1, 0.66, 0.3);
    const pt = (p: Sample, lat: number, h: number): V3 => [p.x - p.tz * lat, p.y + h, p.z + p.tx * lat];
    const H = 6.2;
    for (let i = 0; i < S.length - 1; i++) {
      const a = S[i];
      const b = S[i + 1];
      for (const k of [-1, 1]) {
        const l = half * k;
        const bands: Array<[number, number, number[]]> = [
          [-0.1, 1.1, low],
          [1.1, 4.6, tile],
          [4.6, H, low],
        ];
        for (const [y0, y1, col] of bands) {
          // faces point into the tunnel
          if (k > 0) quad(g, pt(b, l, y0), pt(a, l, y0), pt(a, l, y1), pt(b, l, y1), col);
          else quad(g, pt(a, l, y0), pt(b, l, y0), pt(b, l, y1), pt(a, l, y1), col);
        }
      }
      quad(g, pt(a, -half, H), pt(b, -half, H), pt(b, half, H), pt(a, half, H), roof);
    }
    for (let s = S[0].s + 4; s < S[S.length - 1].s - 2; s += 9) {
      const p = this.at(e, s);
      const rot = Math.atan2(p.tx, p.tz);
      for (const k of [-1, 1]) {
        // ribs and a lit guide band give the walls rhythm at speed
        const wx = p.x - p.tz * (half - 0.09) * k;
        const wz = p.z + p.tx * (half - 0.09) * k;
        box(g, wx, p.y, wz, 0.08, H - 0.2, 0.3, rot, low);
        box(g, wx, p.y + 1.15, wz, 0.05, 0.14, 2.6, rot, paint(0.3, 0.12, 0.02, 0.7, MODE.always, 1, 0.45, 0.08));
        const l = (half - 0.7) * k;
        const x = p.x - p.tz * l;
        const z = p.z + p.tx * l;
        box(g, x, p.y + H - 0.16, z, 0.14, 0.12, 2, rot, tube, true);
        emit({ x, y: p.y + H - 0.2, z, r: 2.6, g: 1.6, b: 0.7, pool: 8, k: 0.16, width: 0.3, off: false });
      }
    }
    // portals where the bore meets open air
    for (const [node, smp] of [
      [this.world.nodes[e.a], S[0]],
      [this.world.nodes[e.b], S[S.length - 1]],
    ] as const) {
      if (node.edges.some((o) => o !== e.id && this.world.edges[o].tunnel)) continue;
      const rot = Math.atan2(smp.tx, smp.tz);
      const rx = -smp.tz;
      const rz = smp.tx;
      const stone = paint(0.11, 0.1, 0.09);
      for (const k of [-1, 1]) {
        box(g, smp.x + rx * (half + 1.6) * k, smp.y - 1, smp.z + rz * (half + 1.6) * k, 1.6, H + 4, 1, rot, stone);
      }
      box(g, smp.x, smp.y + H, smp.z, half + 3.2, 2.6, 1, rot, stone, true);
      box(
        g,
        smp.x,
        smp.y + H + 0.1,
        smp.z,
        half - 0.4,
        0.18,
        1.08,
        rot,
        paint(0.1, 0.1, 0.1, 2.5, MODE.chase, 1, 0.55, 0.1),
        true,
      );
    }
  }

  /** Flat junction surface with rounded pavement corners. */
  node(id: number, road: Geo): void {
    const node = this.world.nodes[id];
    if (node.pad <= 0 || !node.edges.length) return;
    const arms = node.edges.map((eid) => {
      const e = this.world.edges[eid];
      const atA = e.a === id;
      const [a, b] = this.trim(e);
      const p = this.at(e, atA ? a : e.length - b);
      const sign = atA ? 1 : -1;
      return {
        e,
        x: p.x,
        y: p.y,
        z: p.z,
        dx: p.tx * sign,
        dz: p.tz * sign,
        hw: e.width / 2,
        walk: e.tunnel || e.bridge ? 0 : PAVEMENT[e.cls],
      };
    });
    arms.sort((a, b) => Math.atan2(a.dz, a.dx) - Math.atan2(b.dz, b.dx));
    let main = arms[0].e;
    for (const a of arms) if (RANK[a.e.cls] > RANK[main.cls]) main = a.e;
    const cls = CLS[main.cls];
    const y = node.y + 0.035;
    const put = (x: number, z: number, h: number, kind: number, nx = 0, ny = 1, nz = 0, lat = 0, hw = 90) =>
      road.v(x, h, z, nx, ny, nz, lat, 0, hw, 100, 1, cls, kind, 0);

    const rim: Array<[number, number, number]> = [];
    type Pt = [number, number];
    const curve = (p0: Pt, d0: Pt, p1: Pt, d1: Pt): Pt[] => {
      // quadratic through the corner where the two kerb lines meet
      const det = d0[0] * -d1[1] + d1[0] * d0[1];
      let q: Pt = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
      if (Math.abs(det) > 0.08) {
        const t = ((p1[0] - p0[0]) * -d1[1] + d1[0] * (p1[1] - p0[1])) / det;
        const cx = p0[0] + d0[0] * t;
        const cz = p0[1] + d0[1] * t;
        if (Math.hypot(cx - node.x, cz - node.z) < node.pad * 2.5 + 8) q = [cx, cz];
      }
      const out: Pt[] = [];
      for (let i = 0; i <= 6; i++) {
        const t = i / 6;
        const u = 1 - t;
        out.push([u * u * p0[0] + 2 * u * t * q[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * q[1] + t * t * p1[1]]);
      }
      return out;
    };

    const n = arms.length;
    for (let i = 0; i < n; i++) {
      const a = arms[i];
      const b = arms[(i + 1) % n];
      rim.push([a.x + a.dz * a.hw, a.y + 0.035, a.z - a.dx * a.hw]);
      const from: Pt = [a.x - a.dz * a.hw, a.z + a.dx * a.hw];
      const to: Pt = [b.x + b.dz * b.hw, b.z - b.dx * b.hw];
      let inner: Pt[];
      if (n === 1) {
        // dead end: round it off behind the node
        inner = curve(from, [-a.dx, -a.dz], to, [-a.dx, -a.dz]);
        inner[3] = [node.x - a.dx * a.hw, node.z - a.dz * a.hw];
      } else inner = curve(from, [a.dx, a.dz], to, [b.dx, b.dz]);
      for (let k = 0; k < inner.length; k++) rim.push([inner[k][0], y, inner[k][1]]);

      const walk = n === 1 ? 0 : Math.max(a.walk, b.walk);
      if (!walk) continue;
      const outer = curve(
        [from[0] - a.dz * walk, from[1] + a.dx * walk],
        [a.dx, a.dz],
        [to[0] + b.dz * walk, to[1] - b.dx * walk],
        [b.dx, b.dz],
      );
      for (let k = 0; k < inner.length - 1; k++) {
        const p = inner[k];
        const q = inner[k + 1];
        const o = outer[k];
        const r = outer[k + 1];
        const hy = node.y + 0.15;
        let nx = node.x - p[0];
        let nz = node.z - p[1];
        const nl = Math.hypot(nx, nz) || 1;
        nx /= nl;
        nz /= nl;
        // kerb face
        const v0 = put(p[0], p[1], y, KIND.kerb, nx, 0, nz);
        put(q[0], q[1], y, KIND.kerb, nx, 0, nz);
        put(q[0], q[1], hy, KIND.kerb, nx, 0, nz);
        put(p[0], p[1], hy, KIND.kerb, nx, 0, nz);
        orient(road, v0, v0 + 1, v0 + 2, v0 + 3, nx, 0, nz);
        // pavement top and outer skirt; lat/hw give the kerb stone its stripe
        const t0 = put(p[0], p[1], hy, KIND.walk, 0, 1, 0, 0, 0);
        put(q[0], q[1], hy, KIND.walk, 0, 1, 0, 0, 0);
        put(r[0], r[1], hy, KIND.walk, 0, 1, 0, walk, 0);
        put(o[0], o[1], hy, KIND.walk, 0, 1, 0, walk, 0);
        orient(road, t0, t0 + 1, t0 + 2, t0 + 3, 0, 1, 0);
        const s0 = put(o[0], o[1], hy, KIND.walk, 0, 1, 0, walk, 0);
        put(r[0], r[1], hy, KIND.walk, 0, 1, 0, walk, 0);
        put(r[0], r[1], node.y - 0.7, KIND.walk, 0, 1, 0, walk, 0);
        put(o[0], o[1], node.y - 0.7, KIND.walk, 0, 1, 0, walk, 0);
        orient(road, s0, s0 + 1, s0 + 2, s0 + 3, -nx, 0, -nz);
      }
    }
    const centre = put(node.x, node.z, y, KIND.pad);
    const first = road.count;
    for (const p of rim) put(p[0], p[2], p[1], KIND.pad);
    for (let i = 0; i < rim.length; i++) road.tri(centre, first + ((i + 1) % rim.length), first + i);
  }
}

/** Add a quad wound so its front faces the given direction. */
function orient(g: Geo, a: number, b: number, c: number, d: number, nx: number, ny: number, nz: number): void {
  const s = g.stride;
  const at = (i: number, k: number) => g.data[i * s + k];
  const ux = at(b, 0) - at(a, 0);
  const uy = at(b, 1) - at(a, 1);
  const uz = at(b, 2) - at(a, 2);
  const vx = at(d, 0) - at(a, 0);
  const vy = at(d, 1) - at(a, 1);
  const vz = at(d, 2) - at(a, 2);
  const dot = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz;
  if (dot >= 0) g.face(a, b, c, d);
  else g.face(a, d, c, b);
}
