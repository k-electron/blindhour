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
  const { x, z } = line;
  let best = Infinity;
  let bi = 1;
  let bt = 0;
  for (let i = 1; i < x.length; i++) {
    const ax = x[i - 1];
    const az = z[i - 1];
    const dx = x[i] - ax;
    const dz = z[i] - az;
    let t = ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = px - ax - dx * t;
    const ez = pz - az - dz * t;
    const d2 = ex * ex + ez * ez;
    if (d2 < best) {
      best = d2;
      bi = i;
      bt = t;
    }
  }
  const dx = x[bi] - x[bi - 1];
  const dz = z[bi] - z[bi - 1];
  const l = Math.sqrt(dx * dx + dz * dz) || 1;
  return {
    d: Math.sqrt(best),
    s: line.s[bi - 1] + l * bt,
    x: x[bi - 1] + dx * bt,
    z: z[bi - 1] + dz * bt,
    hx: dx / l,
    hz: dz / l,
  };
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
  const { cells, refs } = hashSegments(big);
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
      const cx = Math.floor(line.x[i] / 32);
      const cz = Math.floor(line.z[i] / 32);
      for (let u = cx - 2; u <= cx + 2 && !shadowed; u++)
        for (let v = cz - 2; v <= cz + 2 && !shadowed; v++)
          for (const id of cells.get(u * 4096 + v) ?? []) {
            const [bl, k] = refs[id];
            const b = big[bl];
            const bx = b.x[k] - b.x[k - 1];
            const bz = b.z[k] - b.z[k - 1];
            const l2 = bx * bx + bz * bz || 1;
            const t = Math.max(0, Math.min(1, ((line.x[i] - b.x[k - 1]) * bx + (line.z[i] - b.z[k - 1]) * bz) / l2));
            const d = Math.hypot(line.x[i] - b.x[k - 1] - bx * t, line.z[i] - b.z[k - 1] - bz * t);
            if (
              d < (b.def.width + line.def.width) / 2 + 22 &&
              Math.abs((bx * dx + bz * dz) / (dl * Math.sqrt(l2))) > 0.86
            ) {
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
      // An end that already overshoots the road is joined by the crossing; reaching back would fold it.
      const inner = end === 0 ? 1 : line.x.length - 2;
      const ahead = (bp.x - line.x[i]) * (line.x[i] - line.x[inner]) + (bp.z - line.z[i]) * (line.z[i] - line.z[inner]);
      if (ahead < 0 && bp.d > 0.6) continue;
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
      if (next.node === prev.node && next.s - prev.s < 80) {
        // Two split points swallowed by one junction: the road restarts from the later one.
        prev = next;
        continue;
      }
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
        // Junction nodes can sit a few metres off the split point: drop samples behind or beyond them.
        const j = Math.max(1, i);
        const tx = line.x[j] - line.x[j - 1];
        const tz = line.z[j] - line.z[j - 1];
        const tl = Math.hypot(tx, tz) || 1;
        const da = Math.hypot(line.x[i] - nx[a], line.z[i] - nz[a]);
        const db = Math.hypot(line.x[i] - nx[b], line.z[i] - nz[b]);
        if (da < 7 || db < 7) continue;
        if (da < 40 && (line.x[i] - nx[a]) * tx + (line.z[i] - nz[a]) * tz < 4 * tl) continue;
        if (db < 40 && (nx[b] - line.x[i]) * tx + (nz[b] - line.z[i]) * tz < 4 * tl) continue;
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

  roundCorners(drafts, nx, nz);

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
    let deck = false;
    for (const e of n.edges) {
      w = Math.max(w, drafts[e].def.width);
      if (drafts[e].def.layer === 1) deck = true;
    }
    n.pad = deck ? w / 2 : w / 2 + 2.5;
  }

  solveHeights(nodes, drafts, baseHeight);
  profileRamps(nodes, drafts);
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

/** Where just two road ends meet at an angle, bend both into one drivable curve. */
function roundCorners(drafts: Draft[], nx: number[], nz: number[]): void {
  const at = new Map<number, Array<[Draft, 0 | 1]>>();
  for (const d of drafts) {
    for (const [node, end] of [
      [d.a, 0],
      [d.b, 1],
    ] as const) {
      const list = at.get(node);
      if (list) list.push([d, end]);
      else at.set(node, [[d, end]]);
    }
  }
  for (const [node, ends] of at) {
    if (ends.length !== 2 || ends[0][0] === ends[1][0]) continue;
    // Index of the sample `k` steps in from the node.
    const idx = ([d, end]: [Draft, 0 | 1], k: number) => (end === 0 ? k : d.x.length - 1 - k);
    const reach = (p: [Draft, 0 | 1]) => Math.min(Math.round(30 / SPACING), Math.floor((p[0].x.length - 1) * 0.6));
    const [p, q] = ends;
    const kp = reach(p);
    const kq = reach(q);
    if (kp < 1 || kq < 1) continue;
    const ax = p[0].x[idx(p, kp)];
    const az = p[0].z[idx(p, kp)];
    const bx = q[0].x[idx(q, kq)];
    const bz = q[0].z[idx(q, kq)];
    const cx = nx[node];
    const cz = nz[node];
    const cos =
      ((cx - ax) * (bx - cx) + (cz - az) * (bz - cz)) /
      (Math.hypot(cx - ax, cz - az) * Math.hypot(bx - cx, bz - cz) || 1);
    if (cos > 0.85) continue;
    const curve = (t: number) => [
      (1 - t) * (1 - t) * ax + 2 * t * (1 - t) * cx + t * t * bx,
      (1 - t) * (1 - t) * az + 2 * t * (1 - t) * cz + t * t * bz,
    ];
    for (const [side, k, from] of [
      [p, kp, 0],
      [q, kq, 1],
    ] as const) {
      for (let i = 0; i < k; i++) {
        const u = ((k - i) / k) * 0.5;
        const [x, z] = curve(from === 0 ? u : 1 - u);
        side[0].x[idx(side, i)] = x;
        side[0].z[idx(side, i)] = z;
      }
    }
    [nx[node], nz[node]] = curve(0.5);
  }
}

const MAX_GRADE: Record<RoadClass, number> = {
  highway: 0.055,
  arterial: 0.072,
  street: 0.075,
  alley: 0.075,
  dock: 0.06,
  mountain: 0.108,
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
    if (layer === 2) {
      // Ramps are profiled afterwards from the deck they leave.
      vars.push(v.fill(-1));
      continue;
    }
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
    const g = d.def.layer === -2 ? 0.08 : d.def.bridge ? 0.065 : MAX_GRADE[d.def.cls];
    for (let i = 1; i < n; i++) {
      if (v[i] === v[i - 1]) continue;
      links.push(v[i - 1], v[i]);
      dist.push(Math.hypot(d.x[i] - d.x[i - 1], d.z[i] - d.z[i - 1]));
      grade.push(g);
    }
  }
  tieOverlaps(drafts, vars, target, links, dist, grade);
  const N = target.length;
  const y = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    if (weight[i] === 0) target[i] = Number.NaN;
  }
  for (let i = 0; i < nodes.length; i++) y[i] = weight[i] ? target[i] : ground(nodes[i].x, nodes[i].z) + 4;
  for (let i = nodes.length; i < N; i++) y[i] = weight[i] ? target[i] : 8;
  const m = dist.length;
  const from = Int32Array.from({ length: m }, (_, k) => links[k * 2]);
  const to = Int32Array.from({ length: m }, (_, k) => links[k * 2 + 1]);
  const conductance = Float64Array.from(dist, (d) => 1 / Math.max(1, d));
  const limit = Float64Array.from(dist, (d, k) => grade[k] * d * 0.97);
  const sum = new Float64Array(N);
  const num = new Float64Array(N);
  for (let k = 0; k < m; k++) {
    num[from[k]] += conductance[k];
    num[to[k]] += conductance[k];
  }
  const goal = Float64Array.from(target, (t) => (Number.isNaN(t) ? 0 : t));
  const pullOf = Float64Array.from(weight);
  const clampGrades = () => {
    for (let k = 0; k < m; k++) {
      const a = from[k];
      const b = to[k];
      const lim = limit[k];
      const d = y[b] - y[a];
      if (d > lim) {
        y[a] += (d - lim) * 0.5;
        y[b] -= (d - lim) * 0.5;
      } else if (d < -lim) {
        y[a] += (d + lim) * 0.5;
        y[b] -= (d + lim) * 0.5;
      }
    }
  };
  const ITERATIONS = 320;
  for (let it = 0; it < ITERATIONS; it++) {
    sum.fill(0);
    for (let k = 0; k < m; k++) {
      const a = from[k];
      const b = to[k];
      const w = conductance[k];
      sum[a] += y[b] * w;
      sum[b] += y[a] * w;
    }
    const pull = it < ITERATIONS - 70 ? 1.3 : 0.3;
    for (let i = 0; i < N; i++) {
      if (num[i] === 0) continue;
      let v = y[i] + 0.8 * (sum[i] / num[i] - y[i]);
      v += pullOf[i] * pull * (goal[i] - v);
      y[i] = v;
    }
    clampGrades();
  }
  for (let it = 0; it < 50; it++) clampGrades();
  for (const n of nodes) n.y = y[n.id];
  for (let e = 0; e < drafts.length; e++) {
    const d = drafts[e];
    if (d.def.layer !== 2) for (let i = 0; i < d.x.length; i++) d.y[i] = y[vars[e][i]];
  }
}

/** Where two carriageways overlap in plan (junction mouths, merges) they must share one surface. */
function tieOverlaps(
  drafts: Draft[],
  vars: Int32Array[],
  target: number[],
  links: number[],
  dist: number[],
  grade: number[],
): void {
  const cells = new Map<number, Array<[number, number]>>();
  for (let e = 0; e < drafts.length; e++) {
    const d = drafts[e];
    if (d.def.layer !== 0) continue;
    const reach = d.def.width / 2;
    for (let i = 0; i < d.x.length; i++) {
      const cx = Math.floor(d.x[i] / 32);
      const cz = Math.floor(d.z[i] / 32);
      for (let u = cx - 1; u <= cx + 1; u++)
        for (let v = cz - 1; v <= cz + 1; v++)
          for (const [f, j] of cells.get(u * 4096 + v) ?? []) {
            const o = drafts[f];
            if (f === e || vars[e][i] === vars[f][j]) continue;
            // Consecutive pieces of one road already share a profile.
            if (o.def === d.def && (o.a === d.b || o.b === d.a || o.a === d.a || o.b === d.b)) continue;
            const span = reach + o.def.width / 2 + 2;
            const gap2 = (d.x[i] - o.x[j]) ** 2 + (d.z[i] - o.z[j]) ** 2;
            if (gap2 > span * span) continue;
            const gap = Math.sqrt(gap2);
            // Only where the land already agrees: never drag a mountain leg down to its neighbour.
            if (Math.abs(target[vars[e][i]] - target[vars[f][j]]) > 5) continue;
            links.push(vars[e][i], vars[f][j]);
            dist.push(Math.max(1, gap));
            grade.push(0.008);
          }
      const k = cx * 4096 + cz;
      let c = cells.get(k);
      if (!c) cells.set(k, (c = []));
      c.push([e, i]);
    }
  }
}

/** A slip road keeps the deck's height until the carriageways have parted, then eases down to the street. */
function profileRamps(nodes: RoadNode[], drafts: Draft[]): void {
  const deck = drafts.filter((d) => d.def.layer === 1);
  const deckAt = (x: number, z: number) => {
    let bd = Infinity;
    let by = 0;
    for (const d of deck)
      for (let i = 1; i < d.x.length; i++) {
        const dx = d.x[i] - d.x[i - 1];
        const dz = d.z[i] - d.z[i - 1];
        const t = Math.max(0, Math.min(1, ((x - d.x[i - 1]) * dx + (z - d.z[i - 1]) * dz) / (dx * dx + dz * dz || 1)));
        const q = Math.hypot(x - d.x[i - 1] - dx * t, z - d.z[i - 1] - dz * t);
        if (q < bd) {
          bd = q;
          by = d.y[i - 1] + (d.y[i] - d.y[i - 1]) * t;
        }
      }
    return { d: bd, y: by, half: (deck[0]?.def.width ?? 0) / 2 };
  };
  const ramps = new Map<RoadDef, Draft[]>();
  for (const d of drafts)
    if (d.def.layer === 2) {
      const list = ramps.get(d.def);
      if (list) list.push(d);
      else ramps.set(d.def, [d]);
    }
  for (const [def, parts] of ramps) {
    const x: number[] = [];
    const z: number[] = [];
    const s: number[] = [];
    for (const p of parts)
      for (let i = 0; i < p.x.length; i++) {
        const k = x.length - 1;
        s.push(k < 0 ? 0 : s[k] + Math.hypot(p.x[i] - x[k], p.z[i] - z[k]));
        x.push(p.x[i]);
        z.push(p.z[i]);
      }
    const n = x.length;
    const y = new Array<number>(n);
    const foot = nodes[parts[parts.length - 1].b];
    let k = 0;
    for (; k < n; k++) {
      const at = deckAt(x[k], z[k]);
      if (k > 1 && at.d > at.half + def.width / 2 + 2.5) break;
      y[k] = at.y;
    }
    const s0 = s[k - 1];
    const y0 = y[k - 1];
    const s1 = s[n - 1] - foot.pad - 2;
    const m0 = ((y0 - y[k - 2]) / Math.max(1, s0 - s[k - 2])) * (s1 - s0);
    for (; k < n; k++) {
      const u = Math.min(1, (s[k] - s0) / (s1 - s0));
      const u2 = u * u;
      const u3 = u2 * u;
      y[k] = (2 * u3 - 3 * u2 + 1) * y0 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * foot.y;
    }
    let at = 0;
    for (const p of parts) {
      for (let i = 0; i < p.x.length; i++) p.y[i] = y[at++];
      nodes[p.a].y = p.y[0];
      nodes[p.b].y = p.y[p.x.length - 1];
    }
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
    const H = L * 0.072;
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
