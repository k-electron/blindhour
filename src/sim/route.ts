/** Geometry over an event Route: sampling, projection, curvature, racing line and speed profile. */

import type { Route } from '../contracts/world';
import { clamp, wrapAngle } from '../core/math';
import { newPose, type Pose, samplePolyline, segmentAt } from './roadnet';

export interface RouteInfo {
  route: Route;
  /** Sample count. */
  n: number;
  /** Signed curvature 1/m, + = turning left (heading increasing). */
  curve: Float32Array;
  /** Racing line offset from the centreline, + = right. */
  line: Float32Array;
}

export function wrapS(route: Route, s: number): number {
  if (!route.closed) return clamp(s, 0, route.length);
  const v = s % route.length;
  return v < 0 ? v + route.length : v;
}

export function sampleRoute(route: Route, s: number, out: Pose): number {
  return samplePolyline(route.pts, route.cum, wrapS(route, s), out);
}

export const widthAt = (route: Route, s: number) => route.width[segmentAt(route.cum, wrapS(route, s))] as number;

export interface Projection {
  i: number;
  s: number;
  /** + = right of the route direction. */
  lateral: number;
  d2: number;
}
export const newProjection = (): Projection => ({ i: 0, s: 0, lateral: 0, d2: 0 });

/** Stretch of the course a projection may land in: courses overlap themselves, progress does not. */
export interface Stretch {
  from: number;
  span: number;
}
export const newStretch = (): Stretch => ({ from: 0, span: Number.POSITIVE_INFINITY });

function allowed(route: Route, i: number, stretch: Stretch): boolean {
  if (stretch.span >= route.length) return true;
  let d = (route.cum[i] as number) - stretch.from;
  if (route.closed) d = ((d % route.length) + route.length) % route.length;
  return d >= 0 && d <= stretch.span;
}

function testSegment(route: Route, i: number, x: number, z: number, out: Projection): void {
  const p = route.pts;
  const a = i * 3;
  const x0 = p[a] as number;
  const z0 = p[a + 2] as number;
  const dx = (p[a + 3] as number) - x0;
  const dz = (p[a + 5] as number) - z0;
  const l2 = dx * dx + dz * dz;
  if (l2 < 1e-6) return;
  const t = clamp(((x - x0) * dx + (z - z0) * dz) / l2, 0, 1);
  const ex = x - x0 - dx * t;
  const ez = z - z0 - dz * t;
  const d2 = ex * ex + ez * ez;
  if (d2 >= out.d2) return;
  const len = Math.sqrt(l2);
  out.d2 = d2;
  out.i = i;
  out.s = (route.cum[i] as number) + len * t;
  out.lateral = (-ex * dz + ez * dx) / len;
}

function search(route: Route, x: number, z: number, from: number, to: number, s: Stretch, out: Projection): void {
  const segs = route.cum.length - 1;
  for (let k = from; k <= to; k++) {
    let i = k;
    if (route.closed) i = ((i % segs) + segs) % segs;
    else if (i < 0 || i >= segs) continue;
    if (allowed(route, i, s)) testSegment(route, i, x, z, out);
  }
}

const EVERYWHERE = newStretch();

/** Closest point on the route near segment `hint`, kept inside `stretch`. */
export function project(
  route: Route,
  x: number,
  z: number,
  hint: number,
  out: Projection,
  stretch: Stretch = EVERYWHERE,
): Projection {
  out.d2 = Number.POSITIVE_INFINITY;
  if (hint >= 0) {
    search(route, x, z, hint - 4, hint + 14, stretch, out);
    if (out.d2 < 30 * 30) return out;
  }
  search(route, x, z, 0, route.cum.length - 2, stretch, out);
  return out;
}

const a = newPose();
const b = newPose();
const c = newPose();

export function analyse(route: Route): RouteInfo {
  const n = route.cum.length;
  const curve = new Float32Array(n);
  const smooth = new Float32Array(n);
  const line = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = route.cum[i] as number;
    if (!route.closed && (s < 8 || s > route.length - 8)) continue;
    sampleRoute(route, s - 8, a);
    sampleRoute(route, s, b);
    sampleRoute(route, s + 8, c);
    const h0 = Math.atan2(b.x - a.x, b.z - a.z);
    const h1 = Math.atan2(c.x - b.x, c.z - b.z);
    curve[i] = wrapAngle(h1 - h0) / 8;
  }
  const at = (arr: Float32Array, i: number) =>
    arr[route.closed ? ((i % (n - 1)) + (n - 1)) % (n - 1) : clamp(i, 0, n - 1)] as number;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -3; k <= 3; k++) sum += at(curve, i + k);
    smooth[i] = sum / 7;
  }
  for (let i = 0; i < n; i++) {
    // Wide on the way in, tight at the apex: inside of the turn now, minus the turn that is coming.
    const want = -at(smooth, i) * 22 + at(smooth, i + 6) * 12;
    // Junction corners have a building on the inside: stay near the middle of those.
    let sharp = 0;
    for (let k = -2; k <= 3; k++) sharp = Math.max(sharp, Math.abs(at(curve, i + k)));
    const room = 1 - 0.85 * clamp((sharp - 0.04) / 0.08, 0, 1);
    line[i] = clamp(want, -1, 1) * Math.max(0, (route.width[i] as number) / 2 - 2.2) * room;
  }
  return { route, n, curve, line };
}

/** Target speed at every sample: corner limit, then worked backwards so there is room to brake. */
export function speedProfile(info: RouteInfo, lateral: number, decel: number, top: number): Float32Array {
  const { route, curve, n } = info;
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const k = Math.abs(curve[i] as number);
    v[i] = Math.min(top, Math.sqrt(lateral / Math.max(k, 1e-4)));
  }
  for (let pass = 0; pass < (route.closed ? 2 : 1); pass++) {
    if (route.closed) v[n - 1] = Math.min(v[n - 1] as number, v[0] as number);
    for (let i = n - 2; i >= 0; i--) {
      const ds = (route.cum[i + 1] as number) - (route.cum[i] as number);
      const next = v[i + 1] as number;
      v[i] = Math.min(v[i] as number, Math.sqrt(next * next + 2 * decel * ds));
    }
  }
  return v;
}
