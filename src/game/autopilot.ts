/** A simple driver: used by the title screen's attract mode and by automated playthroughs. */
import type { CarInput, SimWorld } from '../contracts/sim';
import type { Route, World } from '../contracts/world';
import { clamp, wrapAngle } from '../core/math';

export class Autopilot {
  private route: Route | null = null;
  private s = 0;
  private stuck = 0;
  private hops = 0;
  private readonly world: World;
  constructor(world: World) {
    this.world = world;
  }

  reset(): void {
    this.route = null;
    this.stuck = 0;
  }

  /** maxSpeed caps cruising speed in m/s. */
  drive(sim: SimWorld, dt: number, out: CarInput, maxSpeed = 60): void {
    const car = sim.player.car;
    const run = sim.run;
    let route: Route | null = run && run.phase !== 'done' ? run.route : this.route;
    if (!route || (!run && this.s > route.length - 80)) route = this.route = this.pickRoute(car.x, car.z);
    out.throttle = 0;
    out.brake = 0;
    out.steer = 0;
    out.handbrake = false;
    out.nitro = false;
    if (!route) return;
    this.s = project(route, car.x, car.z);
    const v = Math.max(0, car.speed);
    const look = 8 + v * 0.45;
    const at = pointAt(route, this.s + look);
    const want = Math.atan2(at.x - car.x, at.z - car.z);
    const err = wrapAngle(want - car.heading);
    out.steer = clamp(-err * 2.4, -1, 1);
    // Slow for the sharpest bend within braking distance.
    let target = maxSpeed;
    for (let d = 15; d < 30 + v * 2.2; d += 12) {
      const a = pointAt(route, this.s + d - 10);
      const b = pointAt(route, this.s + d);
      const c = pointAt(route, this.s + d + 10);
      const bend = Math.abs(wrapAngle(Math.atan2(c.x - b.x, c.z - b.z) - Math.atan2(b.x - a.x, b.z - a.z))) / 10;
      const corner = Math.sqrt(9 / Math.max(bend, 1e-4));
      target = Math.min(target, Math.sqrt(corner * corner + 2 * 8 * Math.max(0, d - 12)));
    }
    if (v > target + 1) out.brake = clamp((v - target) / 8, 0.2, 1);
    else out.throttle = 1;
    out.nitro = car.nitro > 0.5 && target >= maxSpeed && Math.abs(err) < 0.05;
    this.stuck = v < 2 && out.throttle > 0 ? this.stuck + dt : Math.max(0, this.stuck - dt * 2);
    if (this.stuck > 2) {
      out.throttle = 0;
      out.brake = 1;
      out.steer = -out.steer;
      if (this.stuck > 3.5) this.stuck = 0;
    }
  }

  private pickRoute(x: number, z: number): Route | null {
    this.hops++;
    for (let i = 0; i < 6; i++) {
      const n = this.world.nodes[(this.hops * 7919 + i * 104729) % this.world.nodes.length];
      if (!n || Math.hypot(n.x - x, n.z - z) < 600) continue;
      const r = this.world.route(
        [
          { x, z },
          { x: n.x, z: n.z },
        ],
        false,
      );
      if (r && r.length > 500) return r;
    }
    return null;
  }
}

const tmp = { x: 0, z: 0 };
export function pointAt(r: Route, s: number): { x: number; z: number } {
  if (r.closed) s = ((s % r.length) + r.length) % r.length;
  s = clamp(s, 0, r.length);
  let lo = 0;
  let hi = r.cum.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (r.cum[m]! <= s) lo = m;
    else hi = m;
  }
  const t = (s - r.cum[lo]!) / Math.max(1e-6, r.cum[hi]! - r.cum[lo]!);
  tmp.x = r.pts[lo * 3]! + (r.pts[hi * 3]! - r.pts[lo * 3]!) * t;
  tmp.z = r.pts[lo * 3 + 2]! + (r.pts[hi * 3 + 2]! - r.pts[lo * 3 + 2]!) * t;
  return { x: tmp.x, z: tmp.z };
}

/** Distance along the route of the closest sample. */
export function project(r: Route, x: number, z: number): number {
  let best = Infinity;
  let s = 0;
  for (let i = 0; i < r.cum.length; i++) {
    const d = (r.pts[i * 3]! - x) ** 2 + (r.pts[i * 3 + 2]! - z) ** 2;
    if (d < best) {
      best = d;
      s = r.cum[i]!;
    }
  }
  return s;
}
