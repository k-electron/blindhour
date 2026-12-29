/**
 * Arcade car handling. Custom model: velocity is steered directly, so grip is predictable and a drift can
 * never spin out. Node-safe, deterministic, allocation-free per step. Stable at 1/120 and 1/60.
 *
 * Conventions on CarState (see also contracts/world.ts):
 * - input.steer and car.steer: + = right. Turning right DECREASES heading (yawRate < 0).
 * - slip = velocity heading - car heading. Positive while drifting a right-hand bend (nose inside the path).
 * - pitch / roll are three.js rotation.x / rotation.z for rotation order 'YXZ' with the model facing +Z:
 *   pitch > 0 = nose down, roll > 0 = left side up.
 * - y is the height of the wheel contact plane (minus a few cm of suspension travel).
 */
import type { CarInput, CarSpec, CarState } from '../contracts/sim';
import type { GroundHit, Surface, World } from '../contracts/world';
import { clamp, damp, lerp, moveTowards, wrapAngle } from '../core/math';

const DEG = Math.PI / 180;

export const HANDLING = {
  gravity: 9.81, // m/s²
  // steering
  steerRateLow: 7.5, // how fast digital steering winds on at low speed (full lock per second)
  steerRateHigh: 4.2, // same at high speed: slower, so taps make small corrections
  steerRateBack: 10, // how fast steering returns to centre or reverses
  steerHighSpeed: 62, // m/s at which steerRateHigh applies fully
  steerAngle: 0.6, // front wheel lock in rad, sets the low speed turning circle
  maxYawRate: 2.1, // rad/s cap on turning
  yawResponse: 11, // how quickly the car takes up the asked yaw rate (x spec.handling)
  turnAssist: 1.0, // full lock asks for this fraction of available grip
  handbrakeTurn: 1.35, // extra rotation from the handbrake below drift speed (U-turns)
  // grip
  gripScale: 1.3, // arcade multiplier on spec.grip
  highSpeedGrip: 0.12, // extra grip fraction at high speed (downforce feel)
  brakeGripLoss: 0.08, // grip lost while braking hard
  gripFollow: 14, // how tightly velocity follows the nose when not drifting
  recoverGrip: 1.4, // velocity may rotate this much faster than steady cornering to recover
  stability: 2.2, // pulls the nose back to the direction of travel after a knock
  cornerScrub: 2.2, // m/s² lost at the limit of grip
  spikedGrip: 0.55, // grip multiplier on popped tyres
  spikedTop: 24, // m/s cap on popped tyres
  // power and brakes
  fadeExp: 2.4, // shape of the acceleration fade towards top speed (higher = punchier)
  brakeScale: 1.0, // multiplier on spec.brake
  coast: 0.9, // m/s² engine braking when off throttle
  drag: 0.0006, // quadratic drag when off throttle
  handbrakeDecel: 7, // m/s² from the handbrake
  overspeedRate: 0.35, // how fast excess speed bleeds off (per second)
  reverseTop: 12, // m/s
  reverseAccel: 0.55, // fraction of spec.accel
  reverseDelay: 0.22, // seconds of held brake at rest before reverse engages
  slopeFactor: 0.6, // how much of gravity acts along slopes
  // drift
  driftMinSpeed: 16.7, // m/s needed to start (60 km/h)
  driftEndSpeed: 11, // m/s below which a drift ends
  driftEntrySteer: 0.2, // steer needed with the handbrake
  tapSteer: 0.5, // steer needed for a brake tap drift
  tapMaxTime: 0.3, // a brake press shorter than this is a tap
  tapWindow: 0.3, // seconds after a tap in which steer + throttle starts the drift
  angleMin: 15 * DEG, // slip angle with counter-steer
  angleMid: 29 * DEG, // slip angle with neutral steer
  angleMax: 45 * DEG, // slip angle with steer-in
  angleLimit: 54 * DEG, // hard clamp: the car cannot spin out
  angleStiffness: 7, // slip angle spring frequency
  angleDamping: 0.78, // below 1 gives a small lively overshoot
  driftKick: 1.7, // rad/s initial swing of the tail on entry
  driftTurnIn: 1.42, // path curvature with steer-in, as a fraction of grip
  driftTurnMid: 0.82, // with neutral steer
  driftTurnOut: 0.25, // with counter-steer (wide)
  driftTurnResponse: 8, // how quickly the drift line answers the stick
  driftScrub: 9, // m/s² * sin(slip) lost off throttle
  driftScrubThrottle: 0.8, // fraction of the scrub cancelled by full throttle
  driftDrive: 0.22, // fraction of engine power that still pushes during a drift
  counterExit: 0.45, // seconds of full counter-steer that ends a drift
  neutralExit: 0.65, // seconds with no steer that ends a drift
  liftExit: 0.5, // seconds off throttle that ends a drift
  snapRate: 11, // how sharply the tyres bite on exit
  snapShare: 0.55, // part of the exit angle resolved by bending the path towards the nose
  // nitro
  nitroTopSpeed: 1.15, // top speed multiplier
  nitroTrickle: 0.008, // tank per second, always
  nitroDriftFill: 0.11, // tank per second in a deep fast drift
  // gearbox
  shiftTime: 0.16, // seconds of reduced torque per upshift
  shiftCut: 0.35, // torque multiplier during the shift
  shiftUp: 0.95, // fraction of a gear's speed that triggers the upshift
  shiftDown: 0.76, // fraction of the lower gear's speed that triggers the downshift
  // vertical and body motion
  airGravity: 1.7, // gravity multiplier: less floaty jumps
  airGap: 0.14, // metres of clearance that counts as airborne
  airYawDamp: 1.2, // how fast spin dies in the air
  suspStiffness: 15, // landing spring frequency
  suspDamping: 0.45, // landing spring damping
  suspKick: 0.11, // compression speed per m/s of landing speed
  pitchPerAccel: 0.0032, // squat / dive, rad per m/s²
  rollPerAccel: 0.0042, // body roll, rad per m/s² of cornering
  bodyStiffness: 11, // body spring frequency
  bodyDamping: 0.6, // body spring damping
};

interface SurfaceFeel {
  grip: number;
  top: number;
  accel: number;
  drag: number;
}

const SURFACES: Record<Surface, SurfaceFeel> = {
  asphalt: { grip: 1, top: 1, accel: 1, drag: 0 },
  concrete: { grip: 0.97, top: 1, accel: 1, drag: 0 },
  dirt: { grip: 0.76, top: 0.82, accel: 0.86, drag: 0 },
  grass: { grip: 0.66, top: 0.64, accel: 0.72, drag: 0.6 },
  sand: { grip: 0.56, top: 0.5, accel: 0.62, drag: 1.4 },
  water: { grip: 0.3, top: 0.15, accel: 0.2, drag: 12 },
};

interface Dyn {
  lastX: number;
  lastZ: number;
  outY: number;
  physY: number;
  nx: number;
  ny: number;
  nz: number;
  steer: number;
  /** 0 = gripping, else +1 right-hand drift, -1 left. */
  dir: number;
  beta: number;
  betaRate: number;
  pathRate: number;
  neutralT: number;
  counterT: number;
  liftT: number;
  cooldown: number;
  /** Direction of the drift being exited, 0 when fully gripped. */
  snapDir: number;
  snapT: number;
  hbPrev: boolean;
  brakeT: number;
  tapT: number;
  restT: number;
  shiftT: number;
  fallT: number;
  landing: number;
  comp: number;
  compV: number;
  groundPitch: number;
  groundRoll: number;
  bodyPitch: number;
  bodyPitchV: number;
  bodyRoll: number;
  bodyRollV: number;
  accel: number;
}

const dyns = new WeakMap<CarState, Dyn>();
const hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, surface: 'asphalt', edge: -1 };

function freshDyn(): Dyn {
  return {
    lastX: 0,
    lastZ: 0,
    outY: 0,
    physY: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    steer: 0,
    dir: 0,
    beta: 0,
    betaRate: 0,
    pathRate: 0,
    neutralT: 0,
    counterT: 0,
    liftT: 0,
    cooldown: 0,
    snapDir: 0,
    snapT: 0,
    hbPrev: false,
    brakeT: 0,
    tapT: 0,
    restT: 0,
    shiftT: 0,
    fallT: 0,
    landing: 0,
    comp: 0,
    compV: 0,
    groundPitch: 0,
    groundRoll: 0,
    bodyPitch: 0,
    bodyPitchV: 0,
    bodyRoll: 0,
    bodyRollV: 0,
    accel: 0,
  };
}

function place(car: CarState, d: Dyn) {
  Object.assign(d, freshDyn());
  d.lastX = car.x;
  d.lastZ = car.z;
  d.outY = car.y;
  d.physY = car.y;
  car.drifting = false;
  car.airborne = false;
  car.slip = 0;
  car.pitch = 0;
  car.roll = 0;
}

/** Forget drift, suspension and steering history. Teleports of more than 6 m are detected automatically. */
export function resetCarDynamics(car: CarState): void {
  const d = dyns.get(car);
  if (d) place(car, d);
}

/** Landing speed (m/s) since the last call, 0 if none. collideWorld turns it into a 'land' impact. */
export function takeLanding(car: CarState): number {
  const d = dyns.get(car);
  if (!d || d.landing <= 0) return 0;
  const v = d.landing;
  d.landing = 0;
  return v;
}

export function createCar(id: number, spec: CarSpec, x: number, y: number, z: number, heading: number): CarState {
  const car: CarState = {
    id,
    spec,
    x,
    y,
    z,
    px: x,
    py: y,
    pz: z,
    ph: heading,
    heading,
    pitch: 0,
    roll: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    yawRate: 0,
    speed: 0,
    slip: 0,
    drifting: false,
    airborne: false,
    airTime: 0,
    steer: 0,
    wheelSpin: 0,
    gear: 1,
    rpm: spec.idleRpm,
    throttle: 0,
    braking: false,
    nitro: 1,
    nitroOn: false,
    damage: 0,
    disabled: 0,
    spiked: false,
    onRoad: true,
    surface: 'asphalt',
  };
  const d = freshDyn();
  dyns.set(car, d);
  place(car, d);
  return car;
}

const unit = (v: number) => (v > 0 ? Math.min(v, 1) : 0);
const gearSpeed = (spec: CarSpec, g: number) =>
  g >= spec.gears ? spec.topSpeed * 1.18 : spec.topSpeed * (g / spec.gears) ** 0.82;
const fade = (speed: number, top: number) => {
  const x = speed / top;
  return x >= 1 ? 0 : x <= 0 ? 1 : 1 - x ** HANDLING.fadeExp;
};

function startDrift(d: Dyn, dir: number, slip: number, spec: CarSpec) {
  d.dir = dir;
  d.beta = slip;
  d.betaRate = dir * HANDLING.driftKick * (0.65 + 0.7 * spec.drift);
  d.neutralT = d.counterT = d.liftT = d.tapT = 0;
  d.snapDir = 0;
}

function endDrift(car: CarState, d: Dyn) {
  if (d.dir === 0) return;
  d.snapDir = d.dir;
  d.snapT = 0;
  d.dir = 0;
  d.cooldown = 0.2;
  car.drifting = false;
}

export function stepCar(car: CarState, input: CarInput, env: { world: World; wetness: number }, dt: number): void {
  let d = dyns.get(car);
  if (!d) {
    d = freshDyn();
    dyns.set(car, d);
    place(car, d);
  }
  const jx = car.x - d.lastX;
  const jz = car.z - d.lastZ;
  if (jx * jx + jz * jz > 36) {
    place(car, d);
    env.world.ground(car.x, car.z, car.y, hit);
    d.nx = hit.nx;
    d.ny = hit.ny;
    d.nz = hit.nz;
  } else if (car.y !== d.outY) {
    d.physY = car.y;
    car.vy = 0;
    car.airborne = false;
  }
  // Something outside (a collision) ended the drift.
  if (d.dir !== 0 && !car.drifting) endDrift(car, d);

  car.px = car.x;
  car.py = car.y;
  car.pz = car.z;
  car.ph = car.heading;

  const spec = car.spec;
  let throttle = unit(input.throttle);
  const brake = unit(input.brake);
  let steerIn = Number.isNaN(input.steer) ? 0 : clamp(input.steer, -1, 1);
  let handbrake = input.handbrake;
  let wantNitro = input.nitro;
  let disabledDrag = 0;
  if (car.disabled > 0) {
    car.disabled = Math.max(0, car.disabled - dt);
    throttle = 0;
    wantNitro = false;
    handbrake = false;
    steerIn *= 0.4;
    disabledDrag = 4;
  }

  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  const vf = car.vx * fx + car.vz * fz;
  const vr = car.vz * fx - car.vx * fz;
  const V = Math.sqrt(car.vx * car.vx + car.vz * car.vz);
  const moving = V >= 3;
  let u = moving ? (vf >= 0 ? V : -V) : vf;
  const uBefore = u;
  const grounded = !car.airborne;

  // ---- steering
  const s = d.steer;
  const rate =
    Math.abs(steerIn) < Math.abs(s) || steerIn * s < 0
      ? HANDLING.steerRateBack
      : lerp(HANDLING.steerRateLow, HANDLING.steerRateHigh, unit(V / HANDLING.steerHighSpeed));
  d.steer = moveTowards(s, steerIn, rate * spec.handling * dt);

  // ---- surface and grip
  const surface = SURFACES[car.surface];
  const wet = env.wetness > 0.5 ? Math.min(env.wetness, 1) : 1;
  const aLat =
    spec.grip *
    HANDLING.gravity *
    HANDLING.gripScale *
    surface.grip *
    wet *
    (car.spiked ? HANDLING.spikedGrip : 1) *
    (1 + HANDLING.highSpeedGrip * unit(V / 70)) *
    (1 - HANDLING.brakeGripLoss * brake);

  // ---- gearbox direction
  if (car.gear >= 0) {
    if (brake > 0.3 && throttle < 0.1 && Math.abs(u) < 0.6 && car.disabled <= 0) {
      d.restT += dt;
      if (d.restT > HANDLING.reverseDelay) car.gear = -1;
    } else d.restT = 0;
    if (car.gear === 0 && (throttle > 0 || u > 1)) car.gear = 1;
  } else if ((throttle > 0.1 && u > -0.6) || (brake < 0.1 && Math.abs(u) < 0.4) || u > 2) {
    car.gear = 1;
    d.restT = 0;
  }
  const reverse = car.gear < 0;

  // ---- nitro
  const nitroOn = wantNitro && !reverse && car.nitro > (car.nitroOn ? 0 : 0.03) && u > 2;
  car.nitroOn = nitroOn;
  if (nitroOn) car.nitro = Math.max(0, car.nitro - dt / Math.max(0.5, spec.nitroTank));
  else car.nitro = Math.min(1, car.nitro + HANDLING.nitroTrickle * dt);

  // ---- drift triggers
  d.cooldown -= dt;
  d.tapT -= dt;
  if (brake >= 0.9) d.brakeT += dt;
  else if (brake < 0.2) {
    if (d.brakeT > 0 && d.brakeT <= HANDLING.tapMaxTime && u > HANDLING.driftMinSpeed) d.tapT = HANDLING.tapWindow;
    d.brakeT = 0;
  }
  const hbEdge = handbrake && !d.hbPrev;
  d.hbPrev = handbrake;

  const steerAbs = Math.abs(steerIn);
  const moveHeading = moving ? Math.atan2(car.vx, car.vz) : car.heading;
  const slip = moving && vf > 0 ? wrapAngle(moveHeading - car.heading) : 0;
  if (d.dir === 0) {
    if (grounded && !reverse && u > HANDLING.driftMinSpeed && d.cooldown <= 0 && surface.grip > 0.4) {
      const byHandbrake = handbrake && steerAbs > HANDLING.driftEntrySteer;
      const byTap = d.tapT > 0 && steerAbs > HANDLING.tapSteer && throttle > 0.5 && brake < 0.2;
      if (byHandbrake || byTap) startDrift(d, Math.sign(steerIn), slip, spec);
    }
  } else if (hbEdge && steerIn * d.dir < -0.5) {
    // handbrake while counter-steering: flick into the opposite drift
    startDrift(d, -d.dir, d.beta, spec);
  }

  if (d.dir !== 0) {
    const into = d.steer * d.dir;
    d.counterT = into < -0.6 ? d.counterT + dt : 0;
    d.neutralT = Math.abs(into) <= 0.15 ? d.neutralT + dt : 0;
    d.liftT = throttle < 0.15 && !handbrake ? d.liftT + dt : 0;
    if (
      u < HANDLING.driftEndSpeed ||
      !grounded ||
      surface.grip <= 0.4 ||
      // knocked far off the held angle: give the car back to the tyres
      (moving && Math.abs(wrapAngle(slip - d.beta)) > 0.5) ||
      d.counterT > HANDLING.counterExit ||
      d.neutralT > HANDLING.neutralExit ||
      d.liftT > HANDLING.liftExit
    )
      endDrift(car, d);
  }
  car.drifting = d.dir !== 0;

  // ---- longitudinal
  let top = spec.topSpeed * surface.top * (nitroOn ? HANDLING.nitroTopSpeed : 1);
  if (car.spiked) top = Math.min(top, HANDLING.spikedTop);
  d.shiftT = Math.max(0, d.shiftT - dt);
  if (grounded) {
    const grade = -(d.nx * fx + d.nz * fz) / d.ny;
    const gradeAccel = -HANDLING.gravity * HANDLING.slopeFactor * clamp(grade, -0.5, 0.5);
    let drive = 0;
    let resist = surface.drag + disabledDrag;
    if (reverse) {
      drive = -brake * spec.accel * HANDLING.reverseAccel * surface.accel * fade(-u, HANDLING.reverseTop * surface.top);
      resist += throttle * spec.brake * HANDLING.brakeScale;
    } else {
      drive = throttle * spec.accel * surface.accel * fade(u, top) * (d.shiftT > 0 ? HANDLING.shiftCut : 1);
      if (nitroOn) drive += spec.nitroPower * surface.accel * fade(u, top * 1.02);
      resist += brake * spec.brake * HANDLING.brakeScale * surface.grip * wet * (d.dir !== 0 ? 0.55 : 1);
    }
    const off = reverse ? 1 - brake : 1 - Math.max(throttle, nitroOn ? 1 : 0);
    resist += off * (HANDLING.coast + HANDLING.drag * u * u);
    if (handbrake) resist += HANDLING.handbrakeDecel * (d.dir !== 0 ? 0.35 : 1);
    if (u > top) resist += (u - top) * HANDLING.overspeedRate + (surface.top < 1 ? 3 : 0.6);
    if (d.dir !== 0) {
      drive *= HANDLING.driftDrive + (nitroOn ? 0.25 : 0);
      resist += HANDLING.driftScrub * Math.abs(Math.sin(d.beta)) * (1 - HANDLING.driftScrubThrottle * throttle);
    } else {
      const use = unit(Math.abs(car.yawRate * u) / aLat);
      resist += HANDLING.cornerScrub * use * use;
    }
    // handbrake at a standstill holds the car, so the engine can be revved on the grid
    if (handbrake && !reverse && Math.abs(u) < 1.5) drive = 0;
    u += (drive + gradeAccel) * dt;
    u = moveTowards(u, 0, resist * dt);
    if (Math.abs(u) < 0.35 && drive === 0 && Math.abs(gradeAccel) < 2) u = 0;
  } else {
    u = moveTowards(u, 0, 0.0002 * u * u * dt);
  }

  // ---- lateral: steer the velocity and the nose
  let heading = car.heading;
  let course = moveHeading;
  let vrOut = vr;
  const uAbs = Math.abs(u);
  const kinematic = (uAbs * Math.tan(HANDLING.steerAngle)) / spec.wheelBase;
  const gripYaw = (aLat * HANDLING.turnAssist) / Math.max(uAbs, 4);
  const yawMax = Math.min(kinematic, gripYaw, HANDLING.maxYawRate);
  let lateralAccel = 0;

  if (!grounded) {
    car.yawRate *= Math.exp(-HANDLING.airYawDamp * dt);
    heading += car.yawRate * dt;
  } else if (d.dir !== 0) {
    const into = d.steer * d.dir;
    const inAmt = unit(into);
    const outAmt = unit(-into);
    let angle = into >= 0 ? lerp(HANDLING.angleMid, HANDLING.angleMax, inAmt) : 0;
    if (into < 0) angle = lerp(HANDLING.angleMid, HANDLING.angleMin, outAmt);
    angle *= (0.85 + 0.3 * spec.drift) * lerp(0.75, 1, throttle);
    if (handbrake) angle += 8 * DEG;
    angle = clamp(angle, HANDLING.angleMin, HANDLING.angleLimit);
    const w = HANDLING.angleStiffness;
    d.betaRate += (w * w * (d.dir * angle - d.beta) - 2 * HANDLING.angleDamping * w * d.betaRate) * dt;
    d.beta = clamp(d.beta + d.betaRate * dt, -HANDLING.angleLimit, HANDLING.angleLimit);

    const bend =
      into >= 0
        ? lerp(HANDLING.driftTurnMid, HANDLING.driftTurnIn, inAmt)
        : lerp(HANDLING.driftTurnMid, HANDLING.driftTurnOut, outAmt);
    const target = -d.dir * Math.min((bend * aLat) / Math.max(uAbs, 14), HANDLING.maxYawRate * 0.8);
    d.pathRate = damp(d.pathRate, target, HANDLING.driftTurnResponse, dt);
    course = moveHeading + d.pathRate * dt;
    heading += clamp(wrapAngle(course - d.beta - heading), -4 * dt, 4 * dt);
    car.yawRate = wrapAngle(heading - car.heading) / dt;
    lateralAccel = -d.pathRate * uAbs;
  } else {
    let yawTarget = -d.steer * yawMax * (u < 0 ? -1 : 1);
    if (handbrake && uAbs < HANDLING.driftMinSpeed) yawTarget *= HANDLING.handbrakeTurn;
    let snapping = d.snapDir !== 0;
    if (snapping) {
      d.snapT += dt;
      // ease in steering against the old drift so the exit can never whip the other way
      if (yawTarget * d.snapDir > 0) yawTarget *= unit(d.snapT / 0.45);
    } else if (Math.abs(slip) > 0.3 && u > 0) {
      yawTarget += slip * HANDLING.stability;
    }
    car.yawRate = damp(car.yawRate, yawTarget, HANDLING.yawResponse * spec.handling, dt);
    heading += car.yawRate * dt;
    d.pathRate = car.yawRate;
    if (moving) {
      if (snapping) {
        const bite = slip * (1 - Math.exp(-HANDLING.snapRate * dt));
        heading += bite * (1 - HANDLING.snapShare);
        course = moveHeading - bite * HANDLING.snapShare + car.yawRate * dt;
        if (Math.abs(slip) < 0.035 || d.snapT > 1.2) d.snapDir = 0;
      } else {
        const aim = u < 0 ? heading + Math.PI : heading;
        const diff = wrapAngle(aim - moveHeading);
        const limit = ((aLat * HANDLING.recoverGrip) / Math.max(uAbs, 1)) * dt;
        course = moveHeading + clamp(diff * (1 - Math.exp(-HANDLING.gripFollow * dt)), -limit, limit);
      }
    } else {
      d.snapDir = 0;
      snapping = false;
      vrOut = vr * Math.exp(-10 * dt);
    }
    lateralAccel = -car.yawRate * u;
  }
  heading = wrapAngle(heading);
  car.heading = heading;

  if (moving) {
    car.vx = Math.sin(course) * uAbs;
    car.vz = Math.cos(course) * uAbs;
  } else {
    const hx = Math.sin(heading);
    const hz = Math.cos(heading);
    if (!grounded) vrOut = vr;
    car.vx = hx * u - hz * vrOut;
    car.vz = hz * u + hx * vrOut;
  }
  car.x += car.vx * dt;
  car.z += car.vz * dt;

  // ---- vertical
  env.world.ground(car.x, car.z, d.physY, hit);
  const gravity = HANDLING.gravity * HANDLING.airGravity;
  const vyFall = car.vy - gravity * dt;
  const yFall = d.physY + vyFall * dt;
  const slopeLimit = 0.6 * uAbs + 2;
  const slopeVy = clamp(-(hit.nx * car.vx + hit.nz * car.vz) / hit.ny, -slopeLimit, slopeLimit);
  const slopeWas = clamp(-(d.nx * car.vx + d.nz * car.vz) / d.ny, -slopeLimit, slopeLimit);
  if (hit.y >= yFall - 1e-4) {
    if (car.airborne) {
      const speed = Math.max(0, slopeVy - vyFall);
      car.airborne = false;
      if (speed > 1.5) {
        d.landing = speed;
        d.compV += speed * HANDLING.suspKick;
        d.bodyPitchV += speed * 0.035;
        const keep = 1 - Math.min(0.08, speed * 0.005);
        car.vx *= keep;
        car.vz *= keep;
      }
    }
    d.fallT = 0;
    // the real climb rate, held within the slopes either side (so kerbs cannot launch);
    // never below the ballistic one, so a ramp lip keeps its upward speed
    const climb = clamp((hit.y - d.physY) / dt, Math.min(slopeVy, slopeWas), Math.max(slopeVy, slopeWas));
    car.vy = Math.max(climb, vyFall);
    d.physY = hit.y;
  } else {
    d.physY = yFall;
    car.vy = vyFall;
    d.fallT += dt;
    if (!car.airborne && yFall - hit.y > HANDLING.airGap) {
      car.airborne = true;
      car.airTime = d.fallT;
    } else if (car.airborne) car.airTime += dt;
  }
  d.nx = hit.nx;
  d.ny = hit.ny;
  d.nz = hit.nz;
  car.surface = hit.surface;
  car.onRoad = hit.edge >= 0;

  // ---- suspension and body attitude
  const sw = HANDLING.suspStiffness;
  d.compV += (-sw * sw * d.comp - 2 * HANDLING.suspDamping * sw * d.compV) * dt;
  d.comp = clamp(d.comp + d.compV * dt, -0.04, 0.11);

  const nfx = Math.sin(heading);
  const nfz = Math.cos(heading);
  let pitchGoal = -Math.atan(-(hit.nx * nfx + hit.nz * nfz) / hit.ny);
  let rollGoal = -Math.atan(-(hit.nz * nfx - hit.nx * nfz) / hit.ny);
  if (car.airborne) {
    pitchGoal = clamp(-Math.atan(car.vy / Math.max(uAbs, 10)) * 0.7, -0.35, 0.35);
    rollGoal = 0;
  }
  const follow = car.airborne ? 4 : 16;
  d.groundPitch = damp(d.groundPitch, pitchGoal, follow, dt);
  d.groundRoll = damp(d.groundRoll, rollGoal, follow, dt);
  d.accel = damp(d.accel, clamp((u - uBefore) / dt, -25, 25), 12, dt);
  const bw = HANDLING.bodyStiffness;
  const bd = 2 * HANDLING.bodyDamping * bw;
  const pitchTo = grounded ? clamp(-d.accel * HANDLING.pitchPerAccel, -0.06, 0.07) : 0;
  const rollTo = grounded ? clamp(-lateralAccel * HANDLING.rollPerAccel, -0.085, 0.085) : 0;
  d.bodyPitchV += (bw * bw * (pitchTo - d.bodyPitch) - bd * d.bodyPitchV) * dt;
  d.bodyPitch += d.bodyPitchV * dt;
  d.bodyRollV += (bw * bw * (rollTo - d.bodyRoll) - bd * d.bodyRollV) * dt;
  d.bodyRoll += d.bodyRollV * dt;
  car.pitch = d.groundPitch + d.bodyPitch;
  car.roll = d.groundRoll + d.bodyRoll;
  car.y = car.airborne ? d.physY : d.physY - d.comp;
  d.outY = car.y;
  d.lastX = car.x;
  d.lastZ = car.z;

  // ---- readouts
  car.speed = car.vx * nfx + car.vz * nfz;
  car.slip = uAbs >= 3 && car.speed > 0 ? wrapAngle(Math.atan2(car.vx, car.vz) - heading) : 0;
  car.throttle = throttle;
  car.braking = reverse ? throttle > 0.05 && u < -0.3 : brake > 0.05 && u > 0.5;
  if (car.drifting && !car.airborne)
    car.nitro = Math.min(
      1,
      car.nitro + HANDLING.nitroDriftFill * unit(Math.abs(car.slip) / 0.5) * unit(uAbs / 30) * dt,
    );
  // drawn front wheel angle: opposite lock while drifting
  const lock = lerp(HANDLING.steerAngle, 0.14, unit(uAbs / 55));
  const wheelAngle = d.dir !== 0 ? clamp(-car.slip * 0.75 + d.steer * 0.12, -0.6, 0.6) : d.steer * lock;
  car.steer = damp(car.steer, wheelAngle, 25, dt);

  // ---- gears and revs
  const range = spec.redline - spec.idleRpm;
  let flare = 0;
  if (!reverse && car.gear > 0 && grounded) {
    if (
      car.gear < spec.gears &&
      u > gearSpeed(spec, car.gear) * HANDLING.shiftUp &&
      d.shiftT <= 0 &&
      throttle + (nitroOn ? 1 : 0) > 0.1
    ) {
      car.gear++;
      d.shiftT = HANDLING.shiftTime;
    } else if (car.gear > 1 && u < gearSpeed(spec, car.gear - 1) * HANDLING.shiftDown) {
      car.gear--;
    }
  }
  let rpm = spec.idleRpm + range * unit(uAbs / gearSpeed(spec, reverse ? 1 : Math.max(1, car.gear)));
  if (d.shiftT > 0) flare = (d.shiftT / HANDLING.shiftTime) * 0.14;
  if (car.drifting) flare += 0.14 * throttle;
  rpm += range * flare;
  if (handbrake && uAbs < 2) rpm = spec.idleRpm + range * throttle * 0.85;
  else if (!grounded) rpm += throttle * range * 0.25;
  else if (uAbs < 9) rpm = Math.max(rpm, spec.idleRpm + range * (reverse ? brake : throttle) * 0.6 * (1 - uAbs / 14));
  car.rpm = damp(car.rpm, clamp(rpm, spec.idleRpm, spec.redline), 18, dt);
  const spin = !reverse && grounded && u < 9 ? throttle * (1 - unit(u / 9)) * 25 : 0;
  car.wheelSpin += (u / spec.wheelRadius + spin) * dt;
}
