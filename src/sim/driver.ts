/** Turns "go there at this speed" into pedals and steering for physics cars. */

import type { CarInput, CarState } from '../contracts/sim';
import { clamp, clamp01 } from '../core/math';
import { HANDLING } from './vehicle';

/** Signed angle from the car's nose to a point, + = to the right. */
export function bearing(car: CarState, x: number, z: number): number {
  const dx = x - car.x;
  const dz = z - car.z;
  const s = Math.sin(car.heading);
  const c = Math.cos(car.heading);
  return Math.atan2(-dx * c + dz * s, dx * s + dz * c);
}

/** Lateral acceleration the handling model allows on dry asphalt (mirrors HANDLING.gripScale). */
export const lateralGrip = (car: CarState) => car.spec.grip * 9.81 * HANDLING.gripScale * (car.spiked ? 0.55 : 1);

export function drive(car: CarState, tx: number, tz: number, vTarget: number, out: CarInput): number {
  const v = Math.max(0, car.speed);
  // While sliding, aim with the direction of travel rather than the nose.
  const course = car.drifting ? car.heading + car.slip : car.heading;
  const dx = tx - car.x;
  const dz = tz - car.z;
  const s = Math.sin(course);
  const c = Math.cos(course);
  const angle = Math.atan2(-dx * c + dz * s, dx * s + dz * c);
  // Pure pursuit: the yaw rate that arcs onto the target (+ = right), as a share of what the car can do.
  const dist = Math.max(4, Math.hypot(dx, dz));
  const u = Math.max(v, 4);
  const want = (2 * Math.sin(clamp(angle, -1.55, 1.55)) * u) / dist;
  const grip = lateralGrip(car);
  if (car.drifting) {
    const dir = car.slip >= 0 ? 1 : -1;
    const bend = (want * dir * Math.max(v, 14)) / grip;
    const into = bend > 0.82 ? (bend - 0.82) / 0.6 : (bend - 0.82) / 0.57;
    out.steer = clamp(into, -1, 1) * dir;
  } else {
    const max = Math.min((u * 0.684) / car.spec.wheelBase, grip / u, HANDLING.maxYawRate);
    out.steer = clamp((want / max) * 1.15 + car.yawRate * 0.08, -1, 1);
  }
  if (Math.abs(angle) > 1.6) out.steer = angle > 0 ? 1 : -1;
  const err = vTarget - car.speed;
  out.nitro = false;
  out.handbrake = false;
  if (err > -0.5) {
    out.throttle = clamp01(0.3 + err * 0.35);
    out.brake = 0;
  } else {
    out.throttle = 0;
    // Brake reverses a stopped car, so never hold it at a standstill.
    out.brake = car.speed > 2 ? clamp01((-err - 0.5) * 0.22) : 0;
  }
  return angle;
}

export function hold(car: CarState, out: CarInput): void {
  out.throttle = 0;
  out.steer = 0;
  out.nitro = false;
  out.brake = car.speed > 3 ? 1 : 0;
  out.handbrake = car.speed <= 3;
}

/** Stuck detection and the three-point-turn that gets a car off a wall. */
export interface Unstick {
  slow: number;
  reverse: number;
  total: number;
}
export const newUnstick = (): Unstick => ({ slow: 0, reverse: 0, total: 0 });

export function unstick(car: CarState, out: CarInput, u: Unstick, wantSpeed: number, dt: number): void {
  if (u.reverse <= 0 && wantSpeed > 4 && Math.abs(car.speed) < 2) {
    u.slow += dt;
    u.total += dt;
  } else if (Math.abs(car.speed) > 6) {
    u.slow = 0;
    u.total = 0;
  }
  if (u.slow > 1.2) {
    // Negative: after backing off, leave time to stop and pull away again before judging.
    u.slow = -1.8;
    u.reverse = 1.3;
  }
  if (u.reverse > 0) {
    u.reverse -= dt;
    out.throttle = 0;
    out.brake = 1;
    out.handbrake = false;
    out.steer = -out.steer;
    out.nitro = false;
  }
}
