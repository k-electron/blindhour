/** A* over directed road edges, then resampled into a smooth line an AI can race. */
import type { RoadEdge, RoadHit, RoadNode, Route, World } from '../contracts/world';

const SPACING = 6;
const UTURN = 20_000;
/** A turn this tight (a slip road taken backwards, say) cannot be made at speed. */
const HAIRPIN = 6000;
/**
 * Extra metres a turn at a junction costs, so that a staircase through the grid never beats going
 * straight on and turning once. A bend in a road that nothing else joins costs nothing.
 */
const TURN = 45;
const BEAR = 25;
/** A waypoint this close to a junction means the junction: ends of a route are placed more exactly. */
const VIA_SNAP = 35;
const END_SNAP = 20;

/** A waypoint: a junction (reachable along any arm) or a position along one edge. */
interface Snap {
  node: number;
  edge: number;
  s: number;
}

/** A piece of one edge travelled from s0 to s1. */
interface Span {
  edge: number;
  s0: number;
  s1: number;
  dir: 1 | -1;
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

  const endNode = (state: number) => (state & 1 ? edges[state >> 1].a : edges[state >> 1].b);

  /** Directed edges leaving a node. */
  const leaving = (node: number, visit: (state: number) => void) => {
    for (const id of nodes[node].edges) {
      if (edges[id].a === node) visit(id * 2);
      if (edges[id].b === node) visit(id * 2 + 1);
    }
  };

  const turnCost = (state: number, next: number): number => {
    const f = edges[next >> 1];
    if (next >> 1 === state >> 1 && f.a !== f.b) return nodes[endNode(state)].edges.length === 1 ? 60 : UTURN;
    const [ix, iz] = tangent(state, true);
    const [ox, oz] = tangent(next, false);
    const dot = ix * ox + iz * oz;
    if (dot < -0.45) return HAIRPIN;
    if (nodes[endNode(state)].edges.length < 3) return 0;
    return dot < 0.3 ? TURN : dot < 0.77 ? BEAR : 0;
  };

  const span = (state: number): Span => {
    const e = edges[state >> 1];
    const rev = state & 1;
    return { edge: e.id, s0: rev ? e.length : 0, s1: rev ? 0 : e.length, dir: rev ? -1 : 1 };
  };

  /**
   * Cheapest spans from `a` to `b`. `inState` is the directed edge we arrived on (-1 at the very start);
   * `firstState` is where a closed route has to carry on into after `b`.
   */
  function leg(a: Snap, inState: number, b: Snap, firstState: number): Span[] | null {
    const inDir = inState < 0 ? 0 : inState & 1 ? -1 : 1;
    const outDir = firstState < 0 ? 0 : firstState & 1 ? -1 : 1;
    if (a.node >= 0 && a.node === b.node) return [];
    if (a.node < 0 && b.node < 0 && a.edge === b.edge) {
      for (const dir of [1, -1] as const) {
        if ((inDir && dir !== inDir) || (outDir && dir !== outDir)) continue;
        if ((b.s - a.s) * dir >= 0) return [{ edge: a.edge, s0: a.s, s1: b.s, dir }];
      }
    }
    cost.fill(Infinity);
    from.fill(-1);
    done.fill(0);
    heapS.length = 0;
    heapF.length = 0;
    let tx = 0;
    let tz = 0;
    if (b.node >= 0) {
      tx = nodes[b.node].x;
      tz = nodes[b.node].z;
    } else {
      sample(edges[b.edge], b.s, tmp);
      tx = tmp[0];
      tz = tmp[2];
    }
    let goal = -1;
    let goalCost = Infinity;
    let goalPrev = -1;

    /** Offer a directed edge as the next step after `prev`. */
    const relax = (next: number, prev: number, g: number, length: number) => {
      const f = edges[next >> 1];
      if (b.node >= 0) {
        if (endNode(next) === b.node) {
          const c = g + length * slowness(f) + (firstState < 0 ? 0 : turnCost(next, firstState));
          if (c < goalCost) {
            goalCost = c;
            goal = next;
            goalPrev = prev;
          }
        }
      } else if (f.id === b.edge && (prev >= 0 || a.node >= 0)) {
        const dir = next & 1 ? -1 : 1;
        const c = g + (next & 1 ? f.length - b.s : b.s) * slowness(f) + (outDir && dir !== outDir ? UTURN : 0);
        if (c < goalCost) {
          goalCost = c;
          goal = next;
          goalPrev = prev;
        }
      }
      const c = g + length * slowness(f);
      if (c < cost[next]) {
        cost[next] = c;
        from[next] = prev;
        const n = nodes[endNode(next)];
        push(next, c + Math.hypot(n.x - tx, n.z - tz) * 0.9);
      }
    };

    if (a.node >= 0) {
      leaving(a.node, (next) => relax(next, -1, inState < 0 ? 0 : turnCost(inState, next), edges[next >> 1].length));
    } else {
      const e = edges[a.edge];
      for (const dir of [1, -1]) {
        const state = a.edge * 2 + (dir === 1 ? 0 : 1);
        relax(state, -1, inDir && dir !== inDir ? UTURN : 0, dir === 1 ? e.length - a.s : a.s);
      }
    }
    while (heapS.length) {
      if (heapF[0] >= goalCost) break;
      const state = pop();
      if (done[state]) continue;
      done[state] = 1;
      leaving(endNode(state), (next) =>
        relax(next, state, cost[state] + turnCost(state, next), edges[next >> 1].length),
      );
    }
    if (goal < 0) return null;
    const chain = [goal];
    for (let p = goalPrev; p >= 0; p = from[p]) {
      chain.push(p);
      if (chain.length > S) return null;
    }
    chain.reverse();
    const spans = chain.map(span);
    if (a.node < 0) spans[0].s0 = a.s;
    if (b.node < 0) spans[spans.length - 1].s1 = b.s;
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
      const { dir } = sp;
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
    // Open the corners into a racing line: minimise bending, never leaving the usable width.
    const n = X.length;
    const ox = X.slice();
    const oz = Z.slice();
    let px = X.slice();
    let pz = Z.slice();
    let qx = X.slice();
    let qz = Z.slice();
    const at = (i: number) => (closed ? (i + n) % n : i < 0 ? 0 : i >= n ? n - 1 : i);
    for (let it = 0; it < 160; it++) {
      for (let i = 0; i < n; i++) {
        if (!closed && (i === 0 || i === n - 1)) continue;
        const a = at(i - 1);
        const b = at(i + 1);
        const c = at(i - 2);
        const d = at(i + 2);
        const bendX = px[c] - 4 * px[a] + 6 * px[i] - 4 * px[b] + px[d];
        const bendZ = pz[c] - 4 * pz[a] + 6 * pz[i] - 4 * pz[b] + pz[d];
        let x = px[i] - 0.09 * bendX + 0.12 * ((px[a] + px[b]) / 2 - px[i]);
        let z = pz[i] - 0.09 * bendZ + 0.12 * ((pz[a] + pz[b]) / 2 - pz[i]);
        const room = Math.max(0, Math.min(W[a], W[i], W[b]) / 2 - 2);
        const dx = x - ox[i];
        const dz = z - oz[i];
        const off = Math.hypot(dx, dz);
        if (off > room) {
          x = ox[i] + (dx / off) * room;
          z = oz[i] + (dz / off) * room;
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
    for (const [k, p] of points.entries()) {
      const end = k === 0 || (!closed && k === points.length - 1);
      const reach = end ? END_SNAP : VIA_SNAP;
      // Waypoints carry no height: snap by distance in plan only (a NaN hint adds no height penalty).
      const r = world.nearestRoad(p.x, p.z, Number.NaN, 2000, hit);
      if (!r) return null;
      const e = edges[r.edge];
      let node = -1;
      for (const id of [e.a, e.b]) {
        const n = nodes[id];
        if (n.edges.length > 2 && Math.hypot(n.x - p.x, n.z - p.z) < reach) node = id;
      }
      snaps.push({ node, edge: r.edge, s: r.s });
    }
    const all: Span[] = [];
    let state = -1;
    let first = -1;
    const count = closed ? snaps.length : snaps.length - 1;
    for (let i = 0; i < count; i++) {
      const last = closed && i === count - 1;
      const spans = leg(snaps[i], state, snaps[(i + 1) % snaps.length], last ? first : -1);
      if (!spans) return null;
      if (!spans.length) continue;
      for (const sp of spans) if (Math.abs(sp.s1 - sp.s0) > 0.01) all.push(sp);
      // The arrival direction counts even when the last piece is empty (a waypoint right on a joint).
      const end = spans[spans.length - 1];
      state = end.edge * 2 + (end.dir === 1 ? 0 : 1);
      if (first < 0 && all.length) first = all[0].edge * 2 + (all[0].dir === 1 ? 0 : 1);
    }
    return build(all, closed);
  };
}
