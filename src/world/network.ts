/** Turns authored road definitions into a planar road graph with smooth, grade-limited heights. */
import type { RoadClass, RoadEdge, RoadNode } from '../contracts/world';
import { type Corner, districtAt, type RoadDef } from './layout';

const SPACING = 6;
const MERGE = 18;
const MAX_EDGE = 210;

interface Line {
  def: RoadDef;
  x: number[];
  z: number[];
  y: number[];
  s: number[];
  splits: Array<{ s: number; x: number; z: number; node: number }>;
}

interface Draft {
  a: number;
  b: number;
  def: RoadDef;
  x: number[];
  z: number[];
  y: number[];
}

/** Round every corner with an arc so no road has an undrivable kink. */
export function fillet(pts: Corner[], radius: number, closed: boolean): { x: number[]; z: number[]; y: number[] } {
  const x: number[] = [];
  const z: number[] = [];
  const y: number[] = [];
  const n = pts.length;
  const push = (px: number, pz: number, py: number) => {
    const k = x.length - 1;
    if (k >= 0 && Math.hypot(px - x[k], pz - z[k]) < 0.5) return;
    x.push(px);
    z.push(pz);
    y.push(py);
  };
  const h = (c: Corner) => (c.length === 3 ? c[2] : Number.NaN);
  for (let i = 0; i < n; i++) {
    const b = pts[i];
    if (!closed && (i === 0 || i === n - 1)) {
      push(b[0], b[1], h(b));
      continue;
    }
    const a = pts[(i + n - 1) % n];
    const c = pts[(i + 1) % n];
    const la = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const lc = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const ux = (a[0] - b[0]) / la;
    const uz = (a[1] - b[1]) / la;
    const vx = (c[0] - b[0]) / lc;
    const vz = (c[1] - b[1]) / lc;
    const inner = Math.acos(Math.max(-1, Math.min(1, ux * vx + uz * vz)));
    const turn = Math.PI - inner;
    if (turn < 0.02) {
      push(b[0], b[1], h(b));
      continue;
    }
    const half = Math.tan(turn / 2);
    const t = Math.min(radius * half, la * 0.5, lc * 0.5);
    const p0x = b[0] + ux * t;
    const p0z = b[1] + uz * t;
    const p1x = b[0] + vx * t;
    const p1z = b[1] + vz * t;
    const y0 = h(b) + (h(a) - h(b)) * (t / la);
    const y1 = h(b) + (h(c) - h(b)) * (t / lc);
    const R = t / half;
    // Centre lies along the corner bisector.
    const bx = ux + vx;
    const bz = uz + vz;
    const bl = Math.hypot(bx, bz) || 1;
    const d = Math.hypot(R, t);
    const cx = b[0] + (bx / bl) * d;
    const cz = b[1] + (bz / bl) * d;
    const a0 = Math.atan2(p0z - cz, p0x - cx);
    let sweep = Math.atan2(p1z - cz, p1x - cx) - a0;
    while (sweep > Math.PI) sweep -= Math.PI * 2;
    while (sweep < -Math.PI) sweep += Math.PI * 2;
    const steps = Math.max(2, Math.ceil((Math.abs(sweep) * R) / SPACING));
    for (let k = 0; k <= steps; k++) {
      const u = k / steps;
      const q = a0 + sweep * u;
      push(cx + Math.cos(q) * R, cz + Math.sin(q) * R, y0 + (y1 - y0) * u);
    }
  }
  if (closed) push(x[0], z[0], y[0]);
  return { x, z, y };
}

/** Subdivide so no segment exceeds `SPACING`. */
function densify(p: { x: number[]; z: number[]; y: number[] }): Omit<Line, 'def' | 'splits'> {
  const x: number[] = [p.x[0]];
  const z: number[] = [p.z[0]];
  const y: number[] = [p.y[0]];
  const s: number[] = [0];
  for (let i = 1; i < p.x.length; i++) {
    const len = Math.hypot(p.x[i] - p.x[i - 1], p.z[i] - p.z[i - 1]);
    const n = Math.max(1, Math.ceil(len / SPACING));
    for (let k = 1; k <= n; k++) {
      const u = k / n;
      x.push(p.x[i - 1] + (p.x[i] - p.x[i - 1]) * u);
      z.push(p.z[i - 1] + (p.z[i] - p.z[i - 1]) * u);
      y.push(p.y[i - 1] + (p.y[i] - p.y[i - 1]) * u);
      s.push(s[s.length - 1] + len / n);
    }
  }
  return { x, z, y, s };
}

function project(line: Line, px: number, pz: number) {
  let best = { d: Infinity, s: 0, x: 0, z: 0, hx: 0, hz: 0 };
  for (let i = 1; i < line.x.length; i++) {
    const dx = line.x[i] - line.x[i - 1];
    const dz = line.z[i] - line.z[i - 1];
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((px - line.x[i - 1]) * dx + (pz - line.z[i - 1]) * dz) / l2));
    const qx = line.x[i - 1] + dx * t;
    const qz = line.z[i - 1] + dz * t;
    const d = Math.hypot(px - qx, pz - qz);
    if (d < best.d) {
      const l = Math.sqrt(l2);
      best = { d, s: line.s[i - 1] + l * t, x: qx, z: qz, hx: dx / l, hz: dz / l };
    }
  }
  return best;
}

function hashSegments(lines: Line[]) {
  const cells = new Map<number, number[]>();
  const refs: Array<[number, number]> = [];
  for (let li = 0; li < lines.length; li++) {
    const l = lines[li];
    for (let i = 1; i < l.x.length; i++) {
      const id = refs.length;
      refs.push([li, i]);
      const x0 = Math.floor(Math.min(l.x[i], l.x[i - 1]) / 32);
      const x1 = Math.floor(Math.max(l.x[i], l.x[i - 1]) / 32);
      const z0 = Math.floor(Math.min(l.z[i], l.z[i - 1]) / 32);
      const z1 = Math.floor(Math.max(l.z[i], l.z[i - 1]) / 32);
      for (let cx = x0; cx <= x1; cx++)
        for (let cz = z0; cz <= z1; cz++) {
          const key = cx * 4096 + cz;
          let c = cells.get(key);
          if (!c) cells.set(key, (c = []));
          c.push(id);
        }
    }
  }
  return { cells, refs };
}

/** Cut lane-width streets where they shadow a bigger road, which would make sliver junctions. */
function clipMinor(lines: Line[]): Line[] {
  const big = lines.filter((l) => !l.def.minor && l.def.layer === 0);
  const out: Line[] = [];
  for (const line of lines) {
    if (!line.def.minor) {
      out.push(line);
      continue;
    }
    let run: number[] = [];
    const flush = () => {
      if (run.length > 4) {
        const piece = densify({
          x: run.map((i) => line.x[i]),
          z: run.map((i) => line.z[i]),
          y: run.map((i) => line.y[i]),
        });
        out.push({ def: line.def, ...piece, splits: [] });
      }
      run = [];
    };
    for (let i = 0; i < line.x.length; i++) {
      const j = Math.min(line.x.length - 1, Math.max(1, i));
      const dx = line.x[j] - line.x[j - 1];
      const dz = line.z[j] - line.z[j - 1];
      const dl = Math.hypot(dx, dz) || 1;
      let shadowed = false;
      for (const b of big) {
        const p = project(b, line.x[i], line.z[i]);
        if (p.d < (b.def.width + line.def.width) / 2 + 22 && Math.abs((p.hx * dx + p.hz * dz) / dl) > 0.86) {
          shadowed = true;
          break;
        }
      }
      if (shadowed) flush();
      else run.push(i);
    }
    flush();
  }
  return out;
}

export interface Network {
  nodes: RoadNode[];
  edges: RoadEdge[];
}

export function buildNetwork(
  defs: RoadDef[],
  baseHeight: (x: number, z: number) => number,
  crests: Array<[number, number]>,
): Network & { jumps: Array<{ edge: number; x: number; z: number }> } {
  let lines: Line[] = defs.map((def) => ({
    def,
    ...densify(fillet(def.pts, def.r, def.closed ?? false)),
    splits: [],
  }));
  lines = clipMinor(lines);

  // Explicit junctions (ramps, tunnel mouths).
  for (const line of lines) {
    for (const [name, end] of [
      [line.def.startOn, 0],
      [line.def.endOn, 1],
    ] as const) {
      if (!name) continue;
      const i = end === 0 ? 0 : line.x.length - 1;
      let best: Line | null = null;
      let bp = { d: Infinity, s: 0, x: 0, z: 0 };
      for (const other of lines) {
        if (other.def.name !== name) continue;
        const p = project(other, line.x[i], line.z[i]);
        if (p.d < bp.d) {
          bp = p;
          best = other;
        }
      }
      if (!best) continue;
      line.x[i] = bp.x;
      line.z[i] = bp.z;
      best.splits.push({ s: bp.s, x: bp.x, z: bp.z, node: -1 });
    }
  }

  // Loose ends reach out to the nearest road so authored points only have to be approximate.
  {
    const ends: Array<{ line: Line; end: 0 | 1 }> = [];
    for (const line of lines) if (!line.def.noSnap) ends.push({ line, end: 0 }, { line, end: 1 });
    for (const { line, end } of ends) {
      const i = end === 0 ? 0 : line.x.length - 1;
      let best: Line | null = null;
      let bp = { d: 75, s: 0, x: 0, z: 0 };
      for (const other of lines) {
        if (other === line || other.def.layer !== line.def.layer) continue;
        const p = project(other, line.x[i], line.z[i]);
        if (p.d < bp.d) {
          bp = p;
          best = other;
        }
      }
      if (!best) continue;
      best.splits.push({ s: bp.s, x: bp.x, z: bp.z, node: -1 });
      if (bp.d > 0.6) {
        const pts = { x: line.x.slice(), z: line.z.slice(), y: line.y.slice() };
        if (end === 0) {
          pts.x.unshift(bp.x);
          pts.z.unshift(bp.z);
          pts.y.unshift(pts.y[0]);
        } else {
          pts.x.push(bp.x);
          pts.z.push(bp.z);
          pts.y.push(pts.y[pts.y.length - 1]);
        }
        const d = densify(pts);
        const shift = end === 0 ? bp.d : 0;
        for (const sp of line.splits) sp.s += shift;
        Object.assign(line, d);
      }
    }
  }

  // Crossings on the same layer become junctions.
  {
    const { cells, refs } = hashSegments(lines);
    const seen = new Set<number>();
    for (const list of cells.values()) {
      for (let p = 0; p < list.length; p++) {
        for (let q = p + 1; q < list.length; q++) {
          const [la, i] = refs[list[p]];
          const [lb, j] = refs[list[q]];
          if (la === lb) continue;
          const A = lines[la];
          const B = lines[lb];
          if (A.def.layer !== B.def.layer) continue;
          const key = list[p] * 100000 + list[q];
          if (seen.has(key)) continue;
          seen.add(key);
          const rx = A.x[i] - A.x[i - 1];
          const rz = A.z[i] - A.z[i - 1];
          const sx = B.x[j] - B.x[j - 1];
          const sz = B.z[j] - B.z[j - 1];
          const den = rx * sz - rz * sx;
          if (Math.abs(den) < 1e-9) continue;
          const qx = B.x[j - 1] - A.x[i - 1];
          const qz = B.z[j - 1] - A.z[i - 1];
          const t = (qx * sz - qz * sx) / den;
          const u = (qx * rz - qz * rx) / den;
          if (t < 0 || t > 1 || u < 0 || u > 1) continue;
          const x = A.x[i - 1] + rx * t;
          const z = A.z[i - 1] + rz * t;
          A.splits.push({ s: A.s[i - 1] + t * (A.s[i] - A.s[i - 1]), x, z, node: -1 });
          B.splits.push({ s: B.s[j - 1] + u * (B.s[j] - B.s[j - 1]), x, z, node: -1 });
        }
      }
    }
  }

  // Cluster junction points into nodes. Tunnel and ground never share unless explicitly joined.
  const nx: number[] = [];
  const nz: number[] = [];
  const nodeHash = new Map<number, number[]>();
  const nodeAt = (x: number, z: number, merge: number): number => {
    const cx = Math.floor(x / 32);
    const cz = Math.floor(z / 32);
    let best = -1;
    let bd = merge;
    for (let i = cx - 1; i <= cx + 1; i++)
      for (let j = cz - 1; j <= cz + 1; j++)
        for (const n of nodeHash.get(i * 4096 + j) ?? []) {
          const d = Math.hypot(nx[n] - x, nz[n] - z);
          if (d < bd) {
            bd = d;
            best = n;
          }
        }
    if (best >= 0) return best;
    const id = nx.length;
    nx.push(x);
    nz.push(z);
    const key = cx * 4096 + cz;
    let c = nodeHash.get(key);
    if (!c) nodeHash.set(key, (c = []));
    c.push(id);
    return id;
  };
  // Real junctions first, then road ends snap to them.
  for (const line of lines) for (const sp of line.splits) sp.node = nodeAt(sp.x, sp.z, MERGE);
  for (const line of lines) {
    const n = line.x.length - 1;
    line.splits.push({ s: 0, x: line.x[0], z: line.z[0], node: nodeAt(line.x[0], line.z[0], MERGE) });
    line.splits.push({ s: line.s[n], x: line.x[n], z: line.z[n], node: nodeAt(line.x[n], line.z[n], MERGE) });
  }

  let drafts: Draft[] = [];
  for (const line of lines) {
    line.splits.sort((a, b) => a.s - b.s);
    let prev = line.splits[0];
    for (let k = 1; k < line.splits.length; k++) {
      const next = line.splits[k];
      if (next.node === prev.node && next.s - prev.s < 80) continue;
      const a = prev.node;
      const b = next.node;
      const d: Draft = { a, b, def: line.def, x: [nx[a]], z: [nz[a]], y: [Number.NaN] };
      let y0 = Number.NaN;
      let y1 = Number.NaN;
      for (let i = 0; i < line.x.length; i++) {
        const s = line.s[i];
        if (s <= prev.s + 0.01) y0 = line.y[i];
        if (s >= next.s - 0.01 && Number.isNaN(y1)) y1 = line.y[i];
        if (s <= prev.s || s >= next.s) continue;
        if (Math.hypot(line.x[i] - nx[a], line.z[i] - nz[a]) < 7) continue;
        if (Math.hypot(line.x[i] - nx[b], line.z[i] - nz[b]) < 7) continue;
        d.x.push(line.x[i]);
        d.z.push(line.z[i]);
        d.y.push(line.y[i]);
      }
      d.y[0] = y0;
      d.x.push(nx[b]);
      d.z.push(nz[b]);
      d.y.push(y1);
      drafts.push(d);
      prev = next;
    }
  }

  const lengthOf = (d: Draft) => {
    let l = 0;
    for (let i = 1; i < d.x.length; i++) l += Math.hypot(d.x[i] - d.x[i - 1], d.z[i] - d.z[i - 1]);
    return l;
  };

  // Drop duplicates (two roads sharing a junction pair) and stubby dead ends.
  {
    const best = new Map<string, Draft>();
    for (const d of drafts) {
      if (d.a === d.b && lengthOf(d) < 100) continue;
      const mid = d.x.length >> 1;
      const key = `${Math.min(d.a, d.b)}:${Math.max(d.a, d.b)}:${Math.round(d.x[mid] / 30)}:${Math.round(d.z[mid] / 30)}:${d.def.layer}`;
      const have = best.get(key);
      if (!have || d.def.width > have.def.width) best.set(key, d);
    }
    drafts = [...best.values()];
  }
  for (;;) {
    const deg = new Array<number>(nx.length).fill(0);
    for (const d of drafts) {
      deg[d.a]++;
      deg[d.b]++;
    }
    const before = drafts.length;
    drafts = drafts.filter((d) => {
      if (d.def.layer !== 0 || d.def.cls === 'mountain') return true;
      if (deg[d.a] !== 1 && deg[d.b] !== 1) return true;
      return lengthOf(d) > 90;
    });
    if (drafts.length === before) break;
  }

  // Keep only the largest connected component.
  {
    const parent = nx.map((_, i) => i);
    const find = (i: number): number => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    };
    for (const d of drafts) parent[find(d.a)] = find(d.b);
    const size = new Map<number, number>();
    for (const d of drafts) size.set(find(d.a), (size.get(find(d.a)) ?? 0) + 1);
    let root = -1;
    let n = 0;
    for (const [k, v] of size)
      if (v > n) {
        n = v;
        root = k;
      }
    drafts = drafts.filter((d) => find(d.a) === root);
  }

  // Even resampling, and break long edges so rails and district can vary along a road.
  {
    const split: Draft[] = [];
    for (const d of drafts) {
      const len = lengthOf(d);
      const pieces = Math.max(1, Math.ceil(len / MAX_EDGE));
      const per = Math.max(1, Math.ceil(len / pieces / SPACING));
      const total = pieces * per;
      const x: number[] = [];
      const z: number[] = [];
      const y: number[] = [];
      let seg = 1;
      let acc = 0;
      for (let k = 0; k <= total; k++) {
        const s = (len * k) / total;
        let l = Math.hypot(d.x[seg] - d.x[seg - 1], d.z[seg] - d.z[seg - 1]);
        while (seg < d.x.length - 1 && acc + l < s) {
          acc += l;
          seg++;
          l = Math.hypot(d.x[seg] - d.x[seg - 1], d.z[seg] - d.z[seg - 1]);
        }
        const u = l > 0 ? Math.max(0, Math.min(1, (s - acc) / l)) : 0;
        x.push(d.x[seg - 1] + (d.x[seg] - d.x[seg - 1]) * u);
        z.push(d.z[seg - 1] + (d.z[seg] - d.z[seg - 1]) * u);
        y.push(d.y[seg - 1] + (d.y[seg] - d.y[seg - 1]) * u);
      }
      let a = d.a;
      for (let p = 0; p < pieces; p++) {
        const i0 = p * per;
        const i1 = i0 + per;
        let b = d.b;
        if (p < pieces - 1) {
          b = nx.length;
          nx.push(x[i1]);
          nz.push(z[i1]);
        }
        split.push({ a, b, def: d.def, x: x.slice(i0, i1 + 1), z: z.slice(i0, i1 + 1), y: y.slice(i0, i1 + 1) });
        a = b;
      }
    }
    drafts = split;
  }

  // Compact node ids.
  const remap = new Array<number>(nx.length).fill(-1);
  const nodes: RoadNode[] = [];
  const nodeFor = (old: number) => {
    if (remap[old] < 0) {
      remap[old] = nodes.length;
      nodes.push({ id: nodes.length, x: nx[old], y: 0, z: nz[old], edges: [], pad: 0, signal: false });
    }
    return remap[old];
  };
  for (let e = 0; e < drafts.length; e++) {
    const d = drafts[e];
    d.a = nodeFor(d.a);
    d.b = nodeFor(d.b);
    nodes[d.a].edges.push(e);
    nodes[d.b].edges.push(e);
  }
  for (const n of nodes) {
    if (n.edges.length < 3) continue;
    let w = 0;
    let ramps = 0;
    for (const e of n.edges) {
      w = Math.max(w, drafts[e].def.width);
      if (drafts[e].def.layer === 2) ramps++;
    }
    n.pad = ramps ? 9 : w / 2 + 2.5;
  }

  solveHeights(nodes, drafts, baseHeight);
  const jumps = addCrests(nodes, drafts, crests);

  const edges: RoadEdge[] = drafts.map((d, id) => {
    const n = d.x.length;
    const pts = new Float32Array(n * 3);
    const cum = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pts[i * 3] = d.x[i];
      pts[i * 3 + 1] = d.y[i];
      pts[i * 3 + 2] = d.z[i];
      if (i) cum[i] = cum[i - 1] + Math.hypot(d.x[i] - d.x[i - 1], d.z[i] - d.z[i - 1]);
    }
    const mid = n >> 1;
    return {
      id,
      a: d.a,
      b: d.b,
      cls: d.def.cls as RoadClass,
      district: districtAt(d.x[mid], d.z[mid]),
      width: d.def.width,
      lanes: d.def.lanes,
      pts,
      cum,
      length: cum[n - 1],
      bridge: d.def.bridge ?? false,
      tunnel: d.def.tunnel ?? false,
      rails: [false, false],
      name: d.def.name,
    };
  });
  for (const n of nodes) {
    if (n.edges.length < 4 || n.pad === 0) continue;
    const d = districtAt(n.x, n.z);
    n.signal = (d === 'crown' || d === 'lantern') && n.edges.some((e) => edges[e].cls === 'arterial');
  }
  return { nodes, edges, jumps };
}

const MAX_GRADE: Record<RoadClass, number> = {
  highway: 0.055,
  arterial: 0.072,
  street: 0.075,
  alley: 0.075,
  dock: 0.06,
  mountain: 0.115,
  dirt: 0.118,
};

/** Relax all road samples together: follow the land, stay smooth, never exceed the class grade. */
function solveHeights(nodes: RoadNode[], drafts: Draft[], base: (x: number, z: number) => number): void {
  const target: number[] = [];
  const weight: number[] = [];
  const count: number[] = [];
  const newVar = () => {
    target.push(0);
    weight.push(0);
    count.push(0);
    return target.length - 1;
  };
  for (let i = 0; i < nodes.length; i++) newVar();
  const vars: Int32Array[] = [];
  const links: number[] = [];
  const dist: number[] = [];
  const grade: number[] = [];
  const ground = (x: number, z: number) => Math.max(base(x, z), 2.8);
  for (const d of drafts) {
    const n = d.x.length;
    const v = new Int32Array(n);
    const layer = d.def.layer;
    const padA = nodes[d.a].pad;
    const padB = nodes[d.b].pad;
    for (let i = 0; i < n; i++) {
      const x = d.x[i];
      const z = d.z[i];
      if (i === 0 || Math.hypot(x - nodes[d.a].x, z - nodes[d.a].z) <= padA) v[i] = d.a;
      else if (i === n - 1 || Math.hypot(x - nodes[d.b].x, z - nodes[d.b].z) <= padB) v[i] = d.b;
      else v[i] = newVar();
      let t: number;
      let w = 0.02;
      if (layer === 1) {
        t = ground(x, z) + 10;
        w = 0.25;
      } else if (layer === -1) {
        t = ground(x, z) - 8;
        w = 0.3;
      } else if (layer === -2) {
        const u = Math.max(0, Math.min(1, (560 - Math.abs(x)) / 160));
        t = ground(x, z) - 8 * u * u * (3 - 2 * u);
        w = 0.3;
      } else if (layer === 2) {
        continue;
      } else if (!Number.isNaN(d.y[i])) {
        t = d.y[i];
        w = d.def.bridge ? 0.2 : 0.05;
      } else t = ground(x, z);
      // The strongest constraint wins where roads of different kinds meet.
      const k = v[i];
      if (w > weight[k] * 1.5) {
        target[k] = t;
        weight[k] = w;
        count[k] = 1;
      } else if (weight[k] <= w * 1.5) {
        target[k] = (target[k] * count[k] + t) / (count[k] + 1);
        weight[k] = Math.max(weight[k], w);
        count[k]++;
      }
    }
    vars.push(v);
    const g = d.def.layer === 2 || d.def.layer === -2 ? 0.08 : d.def.bridge ? 0.065 : MAX_GRADE[d.def.cls];
    for (let i = 1; i < n; i++) {
      if (v[i] === v[i - 1]) continue;
      links.push(v[i - 1], v[i]);
      dist.push(Math.hypot(d.x[i] - d.x[i - 1], d.z[i] - d.z[i - 1]));
      grade.push(g);
    }
  }
  const N = target.length;
  const y = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    if (weight[i] === 0) target[i] = Number.NaN;
  }
  for (let i = 0; i < nodes.length; i++) y[i] = weight[i] ? target[i] : ground(nodes[i].x, nodes[i].z) + 4;
  for (let i = nodes.length; i < N; i++) y[i] = weight[i] ? target[i] : 8;
  const sum = new Float64Array(N);
  const num = new Float64Array(N);
  const m = dist.length;
  const clampGrades = (tol: number) => {
    for (let k = 0; k < m; k++) {
      const a = links[k * 2];
      const b = links[k * 2 + 1];
      const lim = grade[k] * dist[k] * tol;
      const d = y[b] - y[a];
      const over = d > lim ? d - lim : d < -lim ? d + lim : 0;
      if (over !== 0) {
        y[a] += over * 0.5;
        y[b] -= over * 0.5;
      }
    }
  };
  for (let it = 0; it < 500; it++) {
    sum.fill(0);
    num.fill(0);
    for (let k = 0; k < m; k++) {
      const a = links[k * 2];
      const b = links[k * 2 + 1];
      const w = 1 / Math.max(1, dist[k]);
      sum[a] += y[b] * w;
      num[a] += w;
      sum[b] += y[a] * w;
      num[b] += w;
    }
    const pull = it < 420 ? 1 : 0.25;
    for (let i = 0; i < N; i++) {
      if (!num[i]) continue;
      let v = y[i] + 0.7 * (sum[i] / num[i] - y[i]);
      if (weight[i]) v += weight[i] * pull * (target[i] - v);
      y[i] = v;
    }
    clampGrades(0.97);
  }
  for (let it = 0; it < 60; it++) clampGrades(0.98);
  for (const n of nodes) n.y = y[n.id];
  for (let e = 0; e < drafts.length; e++) {
    const d = drafts[e];
    for (let i = 0; i < d.x.length; i++) d.y[i] = y[vars[e][i]];
  }
}

/** Deliberate crests: a smooth hump mid-block that throws a fast car into the air. */
function addCrests(nodes: RoadNode[], drafts: Draft[], wanted: Array<[number, number]>) {
  const out: Array<{ edge: number; x: number; z: number }> = [];
  const used = new Set<number>();
  for (const [wx, wz] of wanted) {
    let best = -1;
    let bd = Infinity;
    for (let e = 0; e < drafts.length; e++) {
      const d = drafts[e];
      if (used.has(e) || d.def.layer !== 0 || d.def.bridge || d.def.cls === 'alley') continue;
      let len = 0;
      for (let i = 1; i < d.x.length; i++) len += Math.hypot(d.x[i] - d.x[i - 1], d.z[i] - d.z[i - 1]);
      if (len < 95) continue;
      // Straight stretches only, so the landing is fair.
      if (Math.hypot(d.x[d.x.length - 1] - d.x[0], d.z[d.z.length - 1] - d.z[0]) < len * 0.995) continue;
      const mid = d.x.length >> 1;
      const dd = Math.hypot(d.x[mid] - wx, d.z[mid] - wz);
      if (dd < bd) {
        bd = dd;
        best = e;
      }
    }
    if (best < 0) continue;
    used.add(best);
    const d = drafts[best];
    const mid = d.x.length >> 1;
    const cum = [0];
    for (let i = 1; i < d.x.length; i++) cum.push(cum[i - 1] + Math.hypot(d.x[i] - d.x[i - 1], d.z[i] - d.z[i - 1]));
    const L = Math.min(20, cum[cum.length - 1] / 5);
    const H = L * 0.085;
    const padA = nodes[d.a].pad + 4;
    const padB = nodes[d.b].pad + 4;
    for (let i = 1; i < d.x.length - 1; i++) {
      const fade = Math.max(0, Math.min(1, (cum[i] - padA) / 12, (cum[cum.length - 1] - cum[i] - padB) / 12));
      const u = (cum[i] - cum[mid]) / L;
      d.y[i] += H * Math.exp(-u * u) * fade;
    }
    out.push({ edge: best, x: d.x[mid], z: d.z[mid] });
  }
  return out;
}
