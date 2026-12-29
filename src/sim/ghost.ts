/** Player telemetry at 10 Hz, and playback of a recording as a rival (the Pale Car). */

import type { CarState, GhostTrack } from '../contracts/sim';
import type { Route } from '../contracts/world';
import { lerpAngle } from '../core/math';

const HZ = 10;
const STRIDE = 6;
const CAPACITY = HZ * 60 * 15;

export function createRecorder() {
  const data = new Float64Array(CAPACITY * STRIDE);
  let count = 0;
  let next = 0;
  let eventId = '';
  let total = 0;
  return {
    begin(id: string): void {
      eventId = id;
      count = 0;
      next = 0;
      total = 0;
    },
    sample(t: number, car: CarState): void {
      total = t;
      if (t < next - 1e-6 || count >= CAPACITY) return;
      next += 1 / HZ;
      const i = count++ * STRIDE;
      data[i] = t;
      data[i + 1] = car.x;
      data[i + 2] = car.y;
      data[i + 3] = car.z;
      data[i + 4] = car.heading;
      data[i + 5] = car.speed;
    },
    track(): GhostTrack | null {
      if (count < 2) return null;
      return { eventId, time: total, data: Array.from(data.subarray(0, count * STRIDE)) };
    },
  };
}

export interface GhostSample {
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  done: boolean;
}

const catmull = (p0: number, p1: number, p2: number, p3: number, t: number) =>
  p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));

/** Pose at time `t` of a track; `hint` is the previous sample index and is returned updated. */
export function sampleGhost(track: GhostTrack, t: number, hint: number, out: GhostSample): number {
  const d = track.data;
  const n = Math.floor(d.length / STRIDE);
  let i = Math.min(Math.max(hint, 0), n - 2);
  while (i < n - 2 && (d[(i + 1) * STRIDE] as number) <= t) i++;
  while (i > 0 && (d[i * STRIDE] as number) > t) i--;
  const t0 = d[i * STRIDE] as number;
  const t1 = d[(i + 1) * STRIDE] as number;
  const k = Math.min(1, Math.max(0, (t - t0) / (t1 - t0 || 1)));
  const at = (j: number, f: number) => d[Math.min(n - 1, Math.max(0, j)) * STRIDE + f] as number;
  out.x = catmull(at(i - 1, 1), at(i, 1), at(i + 1, 1), at(i + 2, 1), k);
  out.y = at(i, 2) + (at(i + 1, 2) - at(i, 2)) * k;
  out.z = catmull(at(i - 1, 3), at(i, 3), at(i + 1, 3), at(i + 2, 3), k);
  out.heading = lerpAngle(at(i, 4), at(i + 1, 4), k);
  out.speed = at(i, 5) + (at(i + 1, 5) - at(i, 5)) * k;
  const past = t - (d[(n - 1) * STRIDE] as number);
  out.done = past >= 0;
  // The last sample can fall a few metres short of the finish line: carry on through it, don't stop dead.
  if (past > 0) {
    const run = out.speed * Math.min(past, 1);
    out.x += Math.sin(out.heading) * run;
    out.z += Math.cos(out.heading) * run;
  }
  return i;
}

/**
 * Whether a recording was driven on this course. Saves outlive course changes, and a ghost is moved
 * kinematically: one from an old course would drive straight through the buildings. It has to start
 * and finish where the course does, stay on it and cover it.
 */
export function ghostFits(route: Route, track: GhostTrack): boolean {
  const d = track.data;
  const n = Math.floor(d.length / STRIDE);
  if (n < 2) return false;
  const p = route.pts;
  const points = route.cum.length;
  const dist2 = (j: number, i: number) => {
    const dx = (d[j * STRIDE + 1] as number) - (p[i * 3] as number);
    const dz = (d[j * STRIDE + 3] as number) - (p[i * 3 + 2] as number);
    return dx * dx + dz * dz;
  };
  if (dist2(0, 0) > 60 * 60 || dist2(n - 1, points - 1) > 80 * 80) return false;
  // Route samples are 6 m apart and ghost samples 0.1 s: every 5th of one against every 4th of the other.
  let on = 0;
  let asked = 0;
  for (let j = 0; j < n; j += 5) {
    asked++;
    for (let i = 0; i < points; i += 4)
      if (dist2(j, i) < 40 * 40) {
        on++;
        break;
      }
  }
  if (on < asked * 0.9) return false;
  let covered = 0;
  let marks = 0;
  for (let i = 0; i < points; i += 12) {
    marks++;
    for (let j = 0; j < n; j += 3)
      if (dist2(j, i) < 45 * 45) {
        covered++;
        break;
      }
  }
  return covered >= marks * 0.92;
}
