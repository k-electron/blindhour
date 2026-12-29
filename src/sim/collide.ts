/**
 * Car vs world (walls, props, landings) and car vs car. Cars are oriented boxes on the ground plane.
 * Allocation-free unless an Impact is actually reported.
 */
import type { CarState, Impact } from '../contracts/sim';
import type { PropKind, Wall, World } from '../contracts/world';
import { clamp, wrapAngle } from '../core/math';
import { takeLanding } from './vehicle';

export const COLLISION = {
  wallBounce: 0.12, // restitution of a glancing wall hit
  wallFriction: 0.22, // speed along the wall lost per m/s of hit speed
  scrapeDrag: 3, // m/s² lost while grinding along a wall
  headOn: 0.78, // normal / total speed above which a hit counts as head-on
  headOnKeep: 0.25, // sideways speed kept after a head-on hit
  headOnBounce: 0.18, // bounce back from a head-on hit
  alignRate: 7, // how fast a glancing hit turns the nose along the wall
  alignMax: 0.95, // rad: steeper than this, the nose is left alone
  carBounce: 0.25, // car to car restitution
  carFriction: 0.12, // car to car rubbing
  carSpin: 0.35, // fraction of the physical yaw kick applied: side-swipes push, not spin
  carSpinMax: 1.4, // rad/s cap on the yaw kick
  impactMin: 1.2, // m/s below which no Impact is reported
  repeatSteps: 24, // steps before the same car reports another wall Impact, unless it is much harder
  unstickSteer: 1.3, // rad/s the nose pivots when pushing into a wall at a crawl with steering held
  unstickIdle: 0.5, // rad/s it pivots towards parallel with no steering
};

/** Fraction of speed lost by knocking over a prop. */
const PROP_DRAG: Partial<Record<PropKind, number>> = {
  cone: 0.004,
  crate: 0.012,
  bollard: 0.03,
  hydrant: 0.04,
  bench: 0.02,
  lamp: 0.035,
  signal: 0.035,
  tree: 0.06,
  palm: 0.05,
  pine: 0.06,
  fence: 0.015,
  barrier: 0.04,
  billboard: 0.05,
  neon: 0.02,
  busstop: 0.04,
};

interface Memo {
  /** Last resolved position: decides which side of a wall the car belongs on. */
  x: number;
  z: number;
  quiet: number;
  lastForce: number;
}
const memos = new WeakMap<CarState, Memo>();

const walls: Wall[] = [];
let wallCount = 0;
let lowY = 0;
let highY = 0;
const collectWall = (w: Wall) => {
  if (lowY < w.yMax && highY > w.yMin) walls[wallCount++] = w;
};

// current car frame
let fx = 0;
let fz = 1;

// deepest contact found
let depth = 0;
let nx = 0;
let nz = 0;
let cx = 0;
let cz = 0;

/** Test one wall segment against the car box; keeps the deepest contact in the module scratch. */
function testWall(car: CarState, w: Wall, refX: number, refZ: number) {
  const { hx, hz } = car.spec;
  let tx = w.bx - w.ax;
  let tz = w.bz - w.az;
  const len = Math.sqrt(tx * tx + tz * tz);
  if (len < 1e-4) return;
  tx /= len;
  tz /= len;
  const wx = -tz;
  const wz = tx;
  const along = (car.x - w.ax) * tx + (car.z - w.az) * tz;
  const halfAlong = hx * Math.abs(tz * fx - tx * fz) + hz * Math.abs(tx * fx + tz * fz);
  if (along + halfAlong <= 0 || along - halfAlong >= len) return;

  const dCur = (car.x - w.ax) * wx + (car.z - w.az) * wz;
  const dRef = (refX - w.ax) * wx + (refZ - w.az) * wz;
  let side = dRef > 0 ? 1 : dRef < 0 ? -1 : dCur >= 0 ? 1 : -1;
  if (dRef * dCur < 0) {
    // the centre crossed the wall's line: did it cross the segment itself, or go around its end?
    const t = dRef / (dRef - dCur);
    const s = (refX + (car.x - refX) * t - w.ax) * tx + (refZ + (car.z - refZ) * t - w.az) * tz;
    if (s < 0 || s > len) side = dCur > 0 ? 1 : -1;
  }
  const extent = hx * Math.abs(wz * fx - wx * fz) + hz * Math.abs(wx * fx + wz * fz);
  let pen = extent - dCur * side;
  if (pen <= 0) return;
  let px = wx * side;
  let pz = wz * side;

  if (along < 0 || along > len) {
    // Contact is with an end of the segment: separate along a car axis if that is clearly shorter.
    const ex = along < 0 ? w.ax : w.bx;
    const ez = along < 0 ? w.az : w.bz;
    const lf = (ex - car.x) * fx + (ez - car.z) * fz;
    const lr = (ez - car.z) * fx - (ex - car.x) * fz;
    const penF = hz - Math.abs(lf);
    const penR = hx - Math.abs(lr);
    if (penF <= 0 || penR <= 0) {
      // The end is outside the box: the segment may still cross a corner, test the two car axes.
      const ox = along < 0 ? w.bx : w.ax;
      const oz = along < 0 ? w.bz : w.az;
      const of = (ox - car.x) * fx + (oz - car.z) * fz;
      const or = (oz - car.z) * fx - (ox - car.x) * fz;
      if ((lf > hz && of > hz) || (lf < -hz && of < -hz) || (lr > hx && or > hx) || (lr < -hx && or < -hx)) return;
    } else {
      const useF = penF < penR;
      const axisPen = useF ? penF : penR;
      if (axisPen < pen * 0.7) {
        pen = axisPen;
        const sign = (useF ? lf : lr) > 0 ? -1 : 1;
        px = (useF ? fx : -fz) * sign;
        pz = (useF ? fz : fx) * sign;
      }
    }
  }
  if (pen > depth) {
    depth = pen;
    nx = px;
    nz = pz;
    const s = clamp(along, 0, len);
    cx = w.ax + tx * s;
    cz = w.az + tz * s;
  }
}

/** Push the car out along (nx, nz) and apply the wall response. Returns the closing speed. */
function respond(car: CarState, push: number, solidWall: boolean): number {
  car.x += nx * push;
  car.z += nz * push;
  const vn = car.vx * nx + car.vz * nz;
  if (vn >= 0) return 0;
  const speed = Math.sqrt(car.vx * car.vx + car.vz * car.vz);
  let tvx = car.vx - nx * vn;
  let tvz = car.vz - nz * vn;
  const vt = Math.sqrt(tvx * tvx + tvz * tvz);
  const headOn = -vn > speed * COLLISION.headOn;
  let keep = 1;
  let bounce = COLLISION.wallBounce;
  if (headOn) {
    keep = COLLISION.headOnKeep;
    bounce = -vn > 3 ? COLLISION.headOnBounce : 0;
    car.yawRate *= 0.3;
  } else if (vt > 1e-3) {
    keep = Math.max(0, 1 - (COLLISION.wallFriction * -vn) / vt);
  }
  tvx *= keep;
  tvz *= keep;
  car.vx = tvx - nx * vn * bounce;
  car.vz = tvz - nz * vn * bounce;
  if (solidWall && -vn > 3) car.drifting = false;
  return -vn;
}

/** Glancing contact: turn the nose along the wall in the direction of travel. */
function align(car: CarState, dt: number) {
  // wall tangent closest to the current heading
  let tx = -nz;
  let tz = nx;
  if (tx * fx + tz * fz < 0) {
    tx = -tx;
    tz = -tz;
  }
  if (car.vx * tx + car.vz * tz < 1) return;
  const diff = wrapAngle(Math.atan2(tx, tz) - car.heading);
  if (Math.abs(diff) > COLLISION.alignMax) return;
  car.heading = wrapAngle(car.heading + diff * (1 - Math.exp(-COLLISION.alignRate * dt)));
  if (car.yawRate * diff < 0) car.yawRate = 0;
}

/** A car pushing into a wall at a crawl pivots free instead of sitting there. */
function unstick(car: CarState, wx: number, wz: number) {
  const into = -(fx * wx + fz * wz);
  if (car.gear <= 0 || car.throttle < 0.3 || into < 0.2) return;
  if (car.vx * car.vx + car.vz * car.vz > 25) return;
  let rate: number;
  if (Math.abs(car.steer) > 0.03) rate = -Math.sign(car.steer) * COLLISION.unstickSteer;
  else rate = (fz * wx - fx * wz >= 0 ? 1 : -1) * COLLISION.unstickIdle;
  car.heading = wrapAngle(car.heading + rate / 120);
}

function report(
  out: Impact[],
  a: number,
  b: number,
  x: number,
  y: number,
  z: number,
  force: number,
  kind: Impact['kind'],
  propIndex: number,
) {
  out.push({ a, b, x, y, z, force, kind, propIndex });
}

let curCar: CarState;
let curWorld: World;
let curBroken: Set<number>;
let curOut: Impact[];

const visitProp = (i: number) => {
  const prop = curWorld.props[i];
  const car = curCar;
  if (!prop || prop.radius <= 0 || curBroken.has(i) || Math.abs(prop.y - car.y) > 3) return;
  const { hx, hz } = car.spec;
  const lf = (prop.x - car.x) * fx + (prop.z - car.z) * fz;
  const lr = (prop.z - car.z) * fx - (prop.x - car.x) * fz;
  const qf = clamp(lf, -hz, hz);
  const qr = clamp(lr, -hx, hx);
  let df = lf - qf;
  let dr = lr - qr;
  let dist = Math.sqrt(df * df + dr * dr);
  if (dist >= prop.radius) return;
  const speed = Math.sqrt(car.vx * car.vx + car.vz * car.vz);
  if (prop.breakable) {
    curBroken.add(i);
    const keep = 1 - (PROP_DRAG[prop.kind] ?? 0.02) * Math.min(1, 1500 / car.spec.mass);
    car.vx *= keep;
    car.vz *= keep;
    report(curOut, car.id, -1, prop.x, prop.y, prop.z, speed, 'prop', i);
    return;
  }
  let push: number;
  if (dist > 1e-4) {
    push = prop.radius - dist;
  } else {
    // prop centre inside the box: leave by the nearest face
    if (hz - Math.abs(lf) < hx - Math.abs(lr)) {
      df = Math.sign(lf) || 1;
      dr = 0;
      push = hz - Math.abs(lf) + prop.radius;
    } else {
      df = 0;
      dr = Math.sign(lr) || 1;
      push = hx - Math.abs(lr) + prop.radius;
    }
    dist = 1;
  }
  nx = -(fx * df - fz * dr) / dist;
  nz = -(fz * df + fx * dr) / dist;
  const force = respond(car, push, true);
  if (force > COLLISION.impactMin) report(curOut, car.id, -1, prop.x, car.y + car.spec.hy, prop.z, force, 'prop', i);
};

const NO_WALLS: readonly Wall[] = [];

/** `closed` are walls that stand only for this car: the road closures of the race it is in. */
export function collideWorld(
  car: CarState,
  world: World,
  broken: Set<number>,
  out: Impact[],
  closed: readonly Wall[] = NO_WALLS,
): void {
  const landing = takeLanding(car);
  if (landing > 0) report(out, car.id, -1, car.x, car.y, car.z, landing, 'land', -1);

  let memo = memos.get(car);
  if (!memo) {
    memo = { x: car.px, z: car.pz, quiet: 0, lastForce: 0 };
    memos.set(car, memo);
  }
  let refX = memo.x;
  let refZ = memo.z;
  if ((car.x - refX) ** 2 + (car.z - refZ) ** 2 > 64) {
    refX = car.px;
    refZ = car.pz;
    if ((car.x - refX) ** 2 + (car.z - refZ) ** 2 > 64) {
      refX = car.x;
      refZ = car.z;
    }
  }

  const { hx, hz, hy } = car.spec;
  const radius = Math.sqrt(hx * hx + hz * hz);
  fx = Math.sin(car.heading);
  fz = Math.cos(car.heading);

  lowY = car.y + 0.25;
  highY = car.y + Math.max(1, hy * 2);
  wallCount = 0;
  // query wide enough to cover the path since the last resolved position
  const qx = (car.x + refX) / 2;
  const qz = (car.z + refZ) / 2;
  const reach = radius + 0.5 + Math.hypot(car.x - refX, car.z - refZ) / 2;
  world.walls(qx, qz, reach, collectWall);
  for (let i = 0; i < closed.length; i++) {
    const w = closed[i]!;
    if (
      Math.min(w.ax, w.bx) < qx + reach &&
      Math.max(w.ax, w.bx) > qx - reach &&
      Math.min(w.az, w.bz) < qz + reach &&
      Math.max(w.az, w.bz) > qz - reach
    )
      collectWall(w);
  }

  memo.quiet--;
  if (wallCount > 0) {
    let worst = 0;
    let wx = 0;
    let wz = 0;
    let wnx = 0;
    let wnz = 0;
    let touched = false;
    let tnx = 0;
    let tnz = 0;
    for (let iter = 0; iter < 5; iter++) {
      depth = 0.0005;
      for (let i = 0; i < wallCount; i++) testWall(car, walls[i]!, refX, refZ);
      if (depth <= 0.0005) break;
      const force = respond(car, depth + 0.002, true);
      if (!touched) {
        touched = true;
        tnx = nx;
        tnz = nz;
      }
      if (force > worst) {
        worst = force;
        wx = cx;
        wz = cz;
        wnx = nx;
        wnz = nz;
      }
      if (iter === 0) {
        // grinding: drag along the wall, then turn the nose out of it
        const speed = Math.sqrt(car.vx * car.vx + car.vz * car.vz);
        if (speed > 2) {
          const k = Math.max(0, 1 - (COLLISION.scrapeDrag * (1 / 120)) / speed);
          car.vx *= k;
          car.vz *= k;
        }
        align(car, 1 / 120);
        fx = Math.sin(car.heading);
        fz = Math.cos(car.heading);
      }
    }
    if (worst > COLLISION.impactMin) {
      // the bounces that follow a hit are one crash, not a string of them
      if (memo.quiet <= 0 || worst > memo.lastForce * 1.5) {
        report(out, car.id, -1, wx, car.y + hy, wz, worst, 'wall', -1);
        memo.lastForce = worst;
      }
      memo.quiet = COLLISION.repeatSteps;
      // a solid knock gets an immediate nudge along the wall
      nx = wnx;
      nz = wnz;
      align(car, 0.04);
      fx = Math.sin(car.heading);
      fz = Math.cos(car.heading);
    }
    if (touched) unstick(car, tnx, tnz);
  }

  curCar = car;
  curWorld = world;
  curBroken = broken;
  curOut = out;
  world.propsNear(car.x, car.z, radius + 1.5, visitProp);

  memo.x = car.x;
  memo.z = car.z;
  car.speed = car.vx * fx + car.vz * fz;
}

// ---- car vs car

let bestPen = 0;
let bnx = 0;
let bnz = 0;

/** Separating axis test on one axis; false when the boxes are apart. Normal points from b to a. */
function axis(
  ax: number,
  az: number,
  dx: number,
  dz: number,
  a: CarState,
  afx: number,
  afz: number,
  b: CarState,
  bfx: number,
  bfz: number,
): boolean {
  const ra = a.spec.hz * Math.abs(afx * ax + afz * az) + a.spec.hx * Math.abs(afx * az - afz * ax);
  const rb = b.spec.hz * Math.abs(bfx * ax + bfz * az) + b.spec.hx * Math.abs(bfx * az - bfz * ax);
  const dist = dx * ax + dz * az;
  const pen = ra + rb - Math.abs(dist);
  if (pen <= 0) return false;
  if (pen < bestPen) {
    bestPen = pen;
    const s = dist >= 0 ? 1 : -1;
    bnx = ax * s;
    bnz = az * s;
  }
  return true;
}

let supX = 0;
let supZ = 0;
/** Furthest point of a car box in direction (dx, dz); edge-on contacts give the edge middle. */
function support(c: CarState, cfx: number, cfz: number, dx: number, dz: number) {
  const f = clamp((cfx * dx + cfz * dz) * 6, -1, 1) * c.spec.hz;
  const r = clamp((cfx * dz - cfz * dx) * 6, -1, 1) * c.spec.hx;
  supX = c.x + cfx * f - cfz * r;
  supZ = c.z + cfz * f + cfx * r;
}

function collidePair(a: CarState, b: CarState, out: Impact[]) {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  const reach = Math.sqrt(a.spec.hx ** 2 + a.spec.hz ** 2) + Math.sqrt(b.spec.hx ** 2 + b.spec.hz ** 2);
  if (dx * dx + dz * dz >= reach * reach) return;
  if (Math.abs(a.y - b.y) > a.spec.hy + b.spec.hy + 0.2) return;
  const afx = Math.sin(a.heading);
  const afz = Math.cos(a.heading);
  const bfx = Math.sin(b.heading);
  const bfz = Math.cos(b.heading);
  bestPen = 1e9;
  if (
    !axis(afx, afz, dx, dz, a, afx, afz, b, bfx, bfz) ||
    !axis(-afz, afx, dx, dz, a, afx, afz, b, bfx, bfz) ||
    !axis(bfx, bfz, dx, dz, a, afx, afz, b, bfx, bfz) ||
    !axis(-bfz, bfx, dx, dz, a, afx, afz, b, bfx, bfz)
  )
    return;

  const ia = 1 / a.spec.mass;
  const ib = 1 / b.spec.mass;
  const sum = ia + ib;
  const push = bestPen + 0.002;
  a.x += (bnx * push * ia) / sum;
  a.z += (bnz * push * ia) / sum;
  b.x -= (bnx * push * ib) / sum;
  b.z -= (bnz * push * ib) / sum;

  support(a, afx, afz, -bnx, -bnz);
  let px = supX;
  let pz = supZ;
  support(b, bfx, bfz, bnx, bnz);
  px = (px + supX) / 2;
  pz = (pz + supZ) / 2;

  const rax = px - a.x;
  const raz = pz - a.z;
  const rbx = px - b.x;
  const rbz = pz - b.z;
  // yaw rate w about +Y moves a point at r by (w*rz, -w*rx)
  const rvx = a.vx + a.yawRate * raz - (b.vx + b.yawRate * rbz);
  const rvz = a.vz - a.yawRate * rax - (b.vz - b.yawRate * rbx);
  const vn = rvx * bnx + rvz * bnz;
  if (vn >= 0) return;

  const inertiaA = (a.spec.mass * (a.spec.hx ** 2 + a.spec.hz ** 2)) / 3;
  const inertiaB = (b.spec.mass * (b.spec.hx ** 2 + b.spec.hz ** 2)) / 3;
  const armA = raz * bnx - rax * bnz;
  const armB = rbz * bnx - rbx * bnz;
  const j =
    (-(1 + COLLISION.carBounce) * vn) /
    (sum + (COLLISION.carSpin * armA * armA) / inertiaA + (COLLISION.carSpin * armB * armB) / inertiaB);

  const tx = -bnz;
  const tz = bnx;
  const vt = rvx * tx + rvz * tz;
  const jt = clamp(-vt / sum, -COLLISION.carFriction * j, COLLISION.carFriction * j);
  const ix = bnx * j + tx * jt;
  const iz = bnz * j + tz * jt;
  a.vx += ix * ia;
  a.vz += iz * ia;
  b.vx -= ix * ib;
  b.vz -= iz * ib;
  const max = COLLISION.carSpinMax;
  const cap = 2 * max;
  a.yawRate = clamp(a.yawRate + clamp((COLLISION.carSpin * (raz * ix - rax * iz)) / inertiaA, -max, max), -cap, cap);
  b.yawRate = clamp(b.yawRate - clamp((COLLISION.carSpin * (rbz * ix - rbx * iz)) / inertiaB, -max, max), -cap, cap);

  const force = -vn;
  if (force > 5) {
    a.drifting = false;
    b.drifting = false;
  }
  a.speed = a.vx * afx + a.vz * afz;
  b.speed = b.vx * bfx + b.vz * bfz;
  if (force > COLLISION.impactMin) report(out, a.id, b.id, px, a.y + a.spec.hy, pz, force, 'car', -1);
}

export function collideCars(cars: CarState[], out: Impact[]): void {
  for (let i = 0; i < cars.length; i++) {
    const a = cars[i]!;
    for (let j = i + 1; j < cars.length; j++) collidePair(a, cars[j]!, out);
  }
}
