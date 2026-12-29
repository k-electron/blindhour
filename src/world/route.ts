/** A* over directed road edges, then resampled into a smooth line an AI can race. */
import type { RoadEdge, RoadHit, RoadNode, Route, World } from '../contracts/world';

const SPACING = 6;
const UTURN = 4000;

interface Snap {
  edge: number;
  s: number;
}

/** A piece of one edge travelled from s0 to s1. */
interface Span {
  edge: number;
  s0: number;
  s1: number;
}

const slowness = (e: RoadEdge) => (e.cls === 'alley' ? 1.9 : e.cls === 'dirt' ? 1.5 : e.cls === 'highway' ? 0.92 : 1);

export function createRouter(nodes: RoadNode[], edges: RoadEdge[], world: Pick<World, 'nearestRoad'>) {
  // State = edge*2 + (0 travelling a→b, 1 travelling b→a).
  const S = edges.length * 2;
  const cost = new Float64Array(S);
  const from = new Int32Array(S);
  const done = new Uint8Array(S);
  const heapS: number[] = [];
  const heapF: number[] = [];
  const hit: RoadHit = { edge: 0, s: 0, lateral: 0, dist: 0, x: 0, y: 0, z: 0, heading: 0 };

  const push = (s: number, f: number) => {
    let i = heapS.length;
    heapS.push(s);
    heapF.push(f);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= f) break;
      heapS[i] = heapS[p];
      heapF[i] = heapF[p];
      i = p;
    }
    heapS[i] = s;
    heapF[i] = f;
  };
  const pop = (): number => {
    const top = heapS[0];
    const s = heapS.pop()!;
    const f = heapF.pop()!;
    const n = heapS.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && heapF[c + 1] < heapF[c]) c++;
        if (heapF[c] >= f) break;
        heapS[i] = heapS[c];
        heapF[i] = heapF[c];
        i = c;
      }
      heapS[i] = s;
      heapF[i] = f;
    }
    return top;
  };

  /** Heading of travel when leaving (start) or arriving (end) a directed edge. */
  const tangent = (state: number, atEnd: boolean): [number, number] => {
    const e = edges[state >> 1];
    const rev = state & 1;
    const n = e.cum.length;
    const first = atEnd !== !!rev ? n - 2 : 0;
    const dx = e.pts[first * 3 + 3] - e.pts[first * 3];
    const dz = e.pts[first * 3 + 5] - e.pts[first * 3 + 2];
    const l = Math.hypot(dx, dz) || 1;
    return rev ? [-dx / l, -dz / l] : [dx / l, dz / l];
  };

  /** Best spans from `a` (optionally already travelling `inDir`) to `b` (optionally arriving `outDir`). */
  function leg(a: Snap, inDir: number, b: Snap, outDir: number): Span[] | null {
    const ea = edges[a.edge];
    // Same edge, straight ahead.
    for (const dir of [1, -1]) {
      if (inDir && dir !== inDir) continue;
      if (outDir && dir !== outDir) continue;
      if (a.edge === b.edge && (b.s - a.s) * dir >= 0) return [{ edge: a.edge, s0: a.s, s1: b.s }];
    }
    cost.fill(Infinity);
    from.fill(-1);
    done.fill(0);
    heapS.length = 0;
    heapF.length = 0;
    const tx = world_x(b);
    const tz = world_z(b);
    const h = (node: number) => Math.hypot(nodes[node].x - tx, nodes[node].z - tz) * 0.9;
    for (const dir of [1, -1]) {
      const state = a.edge * 2 + (dir === 1 ? 0 : 1);
      const d = dir === 1 ? ea.length - a.s : a.s;
      cost[state] = d * slowness(ea) + (inDir && dir !== inDir ? UTURN : 0);
      push(state, cost[state] + h(dir === 1 ? ea.b : ea.a));
    }
    let goal = -1;
    let goalCost = Infinity;
    let goalPrev = -1;
    while (heapS.length) {
      if (heapF[0] >= goalCost) break;
      const state = pop();
      if (done[state]) continue;
      done[state] = 1;
      const e = edges[state >> 1];
      const node = state & 1 ? e.a : e.b;
      const [ix, iz] = tangent(state, true);
      const nd = nodes[node];
      for (const id of nd.edges) {
        const f = edges[id];
        for (let rev = 0; rev < 2; rev++) {
          if ((rev ? f.b : f.a) !== node) continue;
          const next = id * 2 + rev;
          const back = id === e.id && f.a !== f.b;
          const [ox, oz] = tangent(next, false);
          const dot = ix * ox + iz * oz;
          let turn = dot < -0.6 ? 350 : dot < 0.3 ? 14 : 0;
          if (back) turn = nd.edges.length === 1 ? 60 : UTURN;
          const g = cost[state] + turn;
          if (id === b.edge) {
            const dir = rev ? -1 : 1;
            const c = g + (rev ? f.length - b.s : b.s) * slowness(f) + (outDir && dir !== outDir ? UTURN : 0);
            if (c < goalCost) {
              goalCost = c;
              goal = next;
              goalPrev = state;
            }
          }
          const c = g + f.length * slowness(f);
          if (c < cost[next]) {
            cost[next] = c;
            from[next] = state;
            push(next, c + h(rev ? f.a : f.b));
          }
        }
      }
    }
    if (goal < 0) return null;
    const chain: number[] = [];
    for (let s = goalPrev; s >= 0; s = from[s]) {
      chain.push(s);
      if (chain.length > S) return null;
    }
    chain.reverse();
    const spans: Span[] = chain.map((state, i) => {
      const e = edges[state >> 1];
      const rev = state & 1;
      return { edge: e.id, s0: i === 0 ? a.s : rev ? e.length : 0, s1: rev ? 0 : e.length };
    });
    const last = edges[goal >> 1];
    spans.push({ edge: last.id, s0: goal & 1 ? last.length : 0, s1: b.s });
    return spans;
  }

  const sample = (e: RoadEdge, s: number, out: number[]) => {
    const n = e.cum.length;
    let i = 1;
    while (i < n - 1 && e.cum[i] < s) i++;
    const l = e.cum[i] - e.cum[i - 1];
    const t = l > 0 ? Math.max(0, Math.min(1, (s - e.cum[i - 1]) / l)) : 0;
    const a = i * 3 - 3;
    out[0] = e.pts[a] + (e.pts[a + 3] - e.pts[a]) * t;
    out[1] = e.pts[a + 1] + (e.pts[a + 4] - e.pts[a + 1]) * t;
    out[2] = e.pts[a + 2] + (e.pts[a + 5] - e.pts[a + 2]) * t;
  };
  const tmp = [0, 0, 0];
  const world_x = (s: Snap) => (sample(edges[s.edge], s.s, tmp), tmp[0]);
  const world_z = (s: Snap) => (sample(edges[s.edge], s.s, tmp), tmp[2]);

  function build(spans: Span[], closed: boolean): Route | null {
    const X: number[] = [];
    const Y: number[] = [];
    const Z: number[] = [];
    const W: number[] = [];
    const add = (w: number) => {
      const k = X.length - 1;
      if (k >= 0 && Math.hypot(tmp[0] - X[k], tmp[2] - Z[k]) < 1.5) return;
      X.push(tmp[0]);
      Y.push(tmp[1]);
      Z.push(tmp[2]);
      W.push(w);
    };
    const used: Array<[number, 1 | -1]> = [];
    for (const sp of spans) {
      const e = edges[sp.edge];
      const len = Math.abs(sp.s1 - sp.s0);
      if (len < 0.01) continue;
      const dir = sp.s1 >= sp.s0 ? 1 : -1;
      const prev = used[used.length - 1];
      if (!prev || prev[0] !== e.id || prev[1] !== dir) used.push([e.id, dir]);
      const n = Math.max(1, Math.ceil(len / 3));
      for (let k = 0; k <= n; k++) {
        sample(e, sp.s0 + ((sp.s1 - sp.s0) * k) / n, tmp);
        add(e.width);
      }
    }
    if (X.length < 2) return null;
    if (closed) {
      const n = X.length - 1;
      if (Math.hypot(X[n] - X[0], Z[n] - Z[0]) < 4) {
        X.pop();
        Y.pop();
        Z.pop();
        W.pop();
      }
    }
    // Cut corners inside the road: relax towards neighbours, bounded by the usable half width.
    const n = X.length;
    const ox = X.slice();
    const oz = Z.slice();
    let px = X.slice();
    let pz = Z.slice();
    let qx = X.slice();
    let qz = Z.slice();
    for (let it = 0; it < 60; it++) {
      for (let i = 0; i < n; i++) {
        if (!closed && (i === 0 || i === n - 1)) continue;
        const a = (i + n - 1) % n;
        const b = (i + 1) % n;
        let x = (px[a] + px[b]) / 2;
        let z = (pz[a] + pz[b]) / 2;
        const room = Math.max(0, Math.min(W[a], W[i], W[b]) / 2 - 2.2);
        const dx = x - ox[i];
        const dz = z - oz[i];
        const d = Math.hypot(dx, dz);
        if (d > room) {
          x = ox[i] + (dx / d) * room;
          z = oz[i] + (dz / d) * room;
        }
        qx[i] = x;
        qz[i] = z;
      }
      [px, qx] = [qx, px];
      [pz, qz] = [qz, pz];
    }
    if (closed) {
      px.push(px[0]);
      pz.push(pz[0]);
      Y.push(Y[0]);
      W.push(W[0]);
    }
    const m = px.length;
    const acc = new Float64Array(m);
    for (let i = 1; i < m; i++) acc[i] = acc[i - 1] + Math.hypot(px[i] - px[i - 1], pz[i] - pz[i - 1]);
    const total = acc[m - 1];
    const count = Math.max(1, Math.round(total / SPACING));
    const pts = new Float32Array((count + 1) * 3);
    const cum = new Float32Array(count + 1);
    const width = new Float32Array(count + 1);
    let i = 1;
    for (let k = 0; k <= count; k++) {
      const s = (total * k) / count;
      while (i < m - 1 && acc[i] < s) i++;
      const l = acc[i] - acc[i - 1];
      const t = l > 0 ? Math.max(0, Math.min(1, (s - acc[i - 1]) / l)) : 0;
      pts[k * 3] = px[i - 1] + (px[i] - px[i - 1]) * t;
      pts[k * 3 + 1] = Y[i - 1] + (Y[i] - Y[i - 1]) * t;
      pts[k * 3 + 2] = pz[i - 1] + (pz[i] - pz[i - 1]) * t;
      width[k] = Math.min(W[i - 1], W[i]);
      if (k) cum[k] = cum[k - 1] + Math.hypot(pts[k * 3] - pts[k * 3 - 3], pts[k * 3 + 2] - pts[k * 3 - 1]);
    }
    return { pts, cum, width, length: cum[count], closed, edges: used };
  }

  return function route(points: Array<{ x: number; z: number }>, closed: boolean): Route | null {
    if (points.length < 2) return null;
    const snaps: Snap[] = [];
    for (const p of points) {
      // Waypoints carry no height: snap by distance in plan only (a NaN hint adds no height penalty).
      const r = world.nearestRoad(p.x, p.z, Number.NaN, 2000, hit);
      if (!r) return null;
      snaps.push({ edge: r.edge, s: r.s });
    }
    const all: Span[] = [];
    let dir = 0;
    let firstDir = 0;
    const count = closed ? snaps.length : snaps.length - 1;
    for (let i = 0; i < count; i++) {
      const last = closed && i === count - 1;
      const spans = leg(snaps[i], dir, snaps[(i + 1) % snaps.length], last ? firstDir : 0);
      if (!spans) return null;
      for (const sp of spans) if (Math.abs(sp.s1 - sp.s0) > 0.01) all.push(sp);
      if (!all.length) continue;
      const end = all[all.length - 1];
      dir = end.s1 >= end.s0 ? 1 : -1;
      if (!firstDir) firstDir = all[0].s1 >= all[0].s0 ? 1 : -1;
    }
    return build(all, closed);
  };
}
