/**
 * What tells a driver where an event route goes: the corners worth calling out and a barrier across
 * every road that leaves the route. Built once when an event starts; plain data for the renderer and HUD.
 */
import type { RouteBarrier, RouteTurn } from '../contracts/sim';
import type { RoadEdge, Route, World } from '../contracts/world';
import { clamp, wrapAngle } from '../core/math';
import { newPose } from './roadnet';
import { sampleRoute, widthAt } from './route';

/** A bend is a stretch turning tighter than this radius (metres)... */
const BEND_RADIUS = 150;
/** ...and worth announcing if it gets this tight and swings this far (radians). */
const BRAKE_RADIUS = 110;
const BRAKE_ANGLE = 0.6;
/** Same-way bends with less straight than this between them are one corner (a hairpin, say). */
const JOIN_GAP = 30;
/** Furthest down a side road a barrier is pushed while looking for room clear of the route. */
const REACH = 90;

/** Heading change at every sample, radians, + = heading increasing (a left turn). */
function headingSteps(route: Route): Float64Array {
  const { pts, cum, closed } = route;
  const n = cum.length - 1;
  const h = new Float64Array(n);
  for (let i = 0; i < n; i++)
    h[i] = Math.atan2(
      (pts[i * 3 + 3] as number) - (pts[i * 3] as number),
      (pts[i * 3 + 5] as number) - (pts[i * 3 + 2] as number),
    );
  const d = new Float64Array(n);
  for (let i = closed ? 0 : 1; i < n; i++) d[i] = wrapAngle((h[i] as number) - (h[(i + n - 1) % n] as number));
  return d;
}

function corners(route: Route): RouteTurn[] {
  const d = headingSteps(route);
  const n = d.length;
  const closed = route.closed;
  const step = route.length / n;
  const at = (i: number) => (closed ? (d[((i % n) + n) % n] as number) : (d[i] ?? 0));
  /** Curvature over ~30 m, so that a single kinked sample is not a corner. */
  const k = new Float64Array(n);
  for (let i = 0; i < n; i++) k[i] = (at(i - 2) + at(i - 1) + at(i) + at(i + 1) + at(i + 2)) / (5 * step);
  // A loop is scanned from its straightest point, so that no corner is cut in two by the start line.
  let first = 0;
  if (closed) for (let i = 1; i < n; i++) if (Math.abs(k[i] as number) < Math.abs(k[first] as number)) first = i;
  const runs: Array<{ from: number; to: number; sign: number; tight: number }> = [];
  for (let j = 0; j < n; j++) {
    const i = first + j;
    const c = k[i % n] as number;
    if (Math.abs(c) < 1 / BEND_RADIUS) continue;
    const sign = Math.sign(c);
    const last = runs[runs.length - 1];
    if (last && last.sign === sign && (i - last.to) * step <= JOIN_GAP) {
      last.to = i;
      last.tight = Math.max(last.tight, Math.abs(c));
    } else runs.push({ from: i, to: i, sign, tight: Math.abs(c) });
  }
  const out: RouteTurn[] = [];
  const pose = newPose();
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r] as (typeof runs)[number];
    // The ends of a bend are below the threshold: count them in, without eating into the next one.
    const lo = Math.max(run.from - 2, r ? (runs[r - 1] as (typeof runs)[number]).to + 1 : run.from - 2);
    const hi = Math.min(run.to + 2, r + 1 < runs.length ? (runs[r + 1] as (typeof runs)[number]).from - 1 : run.to + 2);
    let total = 0;
    for (let i = lo; i <= hi; i++) total += at(i);
    if (run.tight < 1 / BRAKE_RADIUS || Math.abs(total) < BRAKE_ANGLE) continue;
    let apex = lo;
    for (let sum = 0; apex < hi; apex++) {
      sum += at(apex);
      if (Math.abs(sum) >= Math.abs(total) / 2) break;
    }
    const s = route.cum[((apex % n) + n) % n] as number;
    sampleRoute(route, route.cum[closed ? ((lo % n) + n) % n : clamp(lo - 1, 0, n - 1)] as number, pose);
    const heading = pose.h;
    sampleRoute(route, s, pose);
    out.push({ s, x: pose.x, y: pose.y, z: pose.z, heading, angle: -total, width: widthAt(route, s) });
  }
  return out;
}

/** A junction the route drives through: where, and by which two roads. */
export interface Passage {
  node: number;
  s: number;
  from: number;
  to: number;
}

export function passages(world: World, route: Route): Passage[] {
  const out: Passage[] = [];
  const { pts, cum, edges } = route;
  const count = route.closed ? edges.length : edges.length - 1;
  let i = 0;
  for (let k = 0; k < count; k++) {
    const [from, dir] = edges[k] as [number, 1 | -1];
    const [to, next] = edges[(k + 1) % edges.length] as [number, 1 | -1];
    // A loop's first and last pieces are the two halves of one road.
    if (from === to && dir === next) continue;
    const e = world.edges[from] as RoadEdge;
    const node = dir === 1 ? e.b : e.a;
    const n = world.nodes[node];
    if (!n) continue;
    const dist = (j: number) => Math.hypot((pts[j * 3] as number) - n.x, (pts[j * 3 + 2] as number) - n.z);
    // The route visits its junctions in order: walk on to the next time it comes by this one.
    let j = k === edges.length - 1 ? 0 : i;
    while (j < cum.length - 1 && dist(j) > 35) j++;
    let best = j;
    for (; j < cum.length && dist(j) <= 35; j++) if (dist(j) < dist(best)) best = j;
    if (k < edges.length - 1) i = best;
    out.push({ node, s: cum[best] as number, from, to });
  }
  return out;
}

/** Point and outward heading `t` metres along an arm, leaving `node`. */
function along(e: RoadEdge, node: number, t: number, out: { x: number; y: number; z: number; h: number }): void {
  const rev = e.a !== node;
  const s = clamp(rev ? e.length - t : t, 0, e.length);
  let i = 1;
  while (i < e.cum.length - 1 && (e.cum[i] as number) < s) i++;
  const l = (e.cum[i] as number) - (e.cum[i - 1] as number);
  const u = l > 0 ? clamp((s - (e.cum[i - 1] as number)) / l, 0, 1) : 0;
  const a = i * 3 - 3;
  const p = e.pts;
  const dx = (p[a + 3] as number) - (p[a] as number);
  const dz = (p[a + 5] as number) - (p[a + 2] as number);
  out.x = (p[a] as number) + dx * u;
  out.y = (p[a + 1] as number) + ((p[a + 4] as number) - (p[a + 1] as number)) * u;
  out.z = (p[a + 2] as number) + dz * u;
  out.h = rev ? Math.atan2(-dx, -dz) : Math.atan2(dx, dz);
}

/** True if (x, y, z) is within `room` of a polyline in plan, at about the same height. */
function near(pts: Float32Array, x: number, y: number, z: number, room: number): boolean {
  for (let i = 3; i < pts.length; i += 3) {
    const x0 = pts[i - 3] as number;
    const z0 = pts[i - 1] as number;
    const dx = (pts[i] as number) - x0;
    const dz = (pts[i + 2] as number) - z0;
    const t = clamp(((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    if ((x - x0 - dx * t) ** 2 + (z - z0 - dz * t) ** 2 >= room * room) continue;
    const y0 = pts[i - 2] as number;
    if (Math.abs(y - y0 - ((pts[i + 1] as number) - y0) * t) < 4) return true;
  }
  return false;
}

function barriers(world: World, route: Route, nodes: Passage[]): RouteBarrier[] {
  const onRoute = new Set(route.edges.map(([id]) => id));
  const roads = [...onRoute].map((id) => world.edges[id] as RoadEdge);
  const out: RouteBarrier[] = [];
  const p = { x: 0, y: 0, z: 0, h: 0 };
  const pose = newPose();

  /** No part of a barrier at `p` may reach onto a road of the route, or near the line driven. */
  const clear = (width: number) => {
    const rx = -Math.cos(p.h);
    const rz = Math.sin(p.h);
    for (let lat = -width / 2; lat <= width / 2 + 0.01; lat += width / 8) {
      const x = p.x + rx * lat;
      const z = p.z + rz * lat;
      if (near(route.pts, x, p.y, z, 3.5)) return false;
      for (const e of roads) if (near(e.pts, x, p.y, z, e.width / 2 + 0.5)) return false;
    }
    return true;
  };

  for (const pass of nodes) {
    const node = world.nodes[pass.node];
    if (!node || node.edges.length < 3) continue;
    sampleRoute(route, pass.s - 30, pose);
    const inH = pose.h;
    sampleRoute(route, pass.s + 30, pose);
    const outH = pose.h;
    /** + = the route turns right here. */
    const turn = wrapAngle(inH - outH);
    for (const id of node.edges) {
      if (onRoute.has(id)) continue;
      const e = world.edges[id] as RoadEdge;
      // A short link between two bits of the route gets one barrier half way.
      const start = Math.min(Math.max(node.pad, 4) + 1, e.length / 2);
      for (let t = start; t <= Math.min(REACH, e.length - 1); t += 1) {
        along(e, pass.node, t, p);
        if (!clear(e.width)) continue;
        if (out.some((b) => Math.hypot(b.x - p.x, b.z - p.z) < 10 && Math.abs(b.y - p.y) < 4)) break;
        const side = Math.abs(turn) > 0.5 ? turn : Math.sin(p.h - outH);
        out.push({
          s: pass.s,
          x: p.x,
          y: p.y,
          z: p.z,
          heading: wrapAngle(p.h + Math.PI),
          width: e.width,
          point: side < 0 ? -1 : 1,
        });
        break;
      }
    }
  }
  return out.sort((a, b) => a.s - b.s);
}

/**
 * Corners the driver must be told about: every bend that needs braking, and every junction where the
 * route leaves the road that carries straight on.
 */
export function buildCourse(world: World, route: Route): { turns: RouteTurn[]; barriers: RouteBarrier[] } {
  const nodes = passages(world, route);
  const turns = corners(route);
  const pose = newPose();
  const p = { x: 0, y: 0, z: 0, h: 0 };
  for (const pass of nodes) {
    const node = world.nodes[pass.node];
    if (!node || node.edges.length < 3) continue;
    sampleRoute(route, pass.s - 30, pose);
    const heading = pose.h;
    sampleRoute(route, pass.s + 30, pose);
    const leaving = wrapAngle(heading - pose.h);
    if (Math.abs(leaving) < 0.35) continue;
    // Is there a road that carries on straighter than the way the route goes?
    const straighter = node.edges.some((id) => {
      if (id === pass.from || id === pass.to) return false;
      along(world.edges[id] as RoadEdge, pass.node, 30, p);
      return Math.abs(wrapAngle(p.h - heading)) < Math.min(0.3, Math.abs(leaving) - 0.15);
    });
    if (!straighter) continue;
    const L = route.length;
    if (turns.some((t) => Math.min(Math.abs(t.s - pass.s), L - Math.abs(t.s - pass.s)) < 45)) continue;
    sampleRoute(route, pass.s, pose);
    turns.push({
      s: pass.s,
      x: pose.x,
      y: pose.y,
      z: pose.z,
      heading,
      angle: leaving,
      width: widthAt(route, pass.s),
    });
  }
  turns.sort((a, b) => a.s - b.s);
  return { turns, barriers: barriers(world, route, nodes) };
}
