import { describe, expect, it } from 'vitest';
import type { CarInput, CarSpec, CarState, Impact } from '../../src/contracts/sim';
import type { Wall, World } from '../../src/contracts/world';
import { collideCars, collideWorld } from '../../src/sim/collide';
import { createCar, stepCar } from '../../src/sim/vehicle';

const spec: CarSpec = {
  id: 'test',
  mass: 1400,
  topSpeed: 70,
  accel: 9,
  brake: 17,
  grip: 1.15,
  drift: 0.5,
  handling: 1,
  nitroPower: 4,
  nitroTank: 4,
  gears: 6,
  idleRpm: 900,
  redline: 7200,
  hx: 0.95,
  hy: 0.65,
  hz: 2.2,
  wheelBase: 2.6,
  track: 1.6,
  wheelRadius: 0.33,
};

/** Flat asphalt with optional walls: all the physics needs from a world. */
function flat(walls: Wall[] = []): World {
  return {
    ground: (_x, _z, _y, out) => Object.assign(out, { y: 0, nx: 0, ny: 1, nz: 0, surface: 'asphalt', edge: 0 }),
    walls: (_x, _z, _r, visit) => walls.forEach(visit),
    propsNear: () => {},
    props: [],
  } as Partial<World> as World;
}

const input = (o: Partial<CarInput> = {}): CarInput => ({
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
  nitro: false,
  ...o,
});

function run(car: CarState, world: World, i: CarInput, seconds: number, dt = 1 / 120, each?: () => void) {
  const out: Impact[] = [];
  for (let t = 0; t < seconds; t += dt) {
    stepCar(car, i, { world, wetness: 1 }, dt);
    collideWorld(car, world, new Set(), out);
    each?.();
  }
  return out;
}

const moving = (speed: number, heading = 0) => {
  const car = createCar(1, spec, 0, 0, 0, heading);
  car.vx = Math.sin(heading) * speed;
  car.vz = Math.cos(heading) * speed;
  car.gear = 4;
  return car;
};

describe('driving', () => {
  it('steering right turns the car to its right', () => {
    const car = moving(20); // heading +Z, so the driver's right is -X
    run(car, flat(), input({ throttle: 1, steer: 1 }), 0.8);
    expect(car.x).toBeLessThan(-1);
    expect(car.heading).toBeLessThan(0);
  });

  it('pulls away, stops on the brakes and then reverses', () => {
    const car = createCar(1, spec, 0, 0, 0, 0);
    run(car, flat(), input({ throttle: 1 }), 4);
    expect(car.speed).toBeGreaterThan(25);
    run(car, flat(), input({ brake: 1 }), 3);
    expect(car.gear).toBe(-1);
    expect(car.speed).toBeLessThan(-2);
  });

  it('starts a drift, holds it without losing speed or spinning, and grips up cleanly', () => {
    const car = moving(35);
    run(car, flat(), input({ throttle: 1, steer: 1, handbrake: true }), 0.15);
    expect(car.drifting).toBe(true);
    let widest = 0;
    run(car, flat(), input({ throttle: 1, steer: 1 }), 3, 1 / 120, () => {
      widest = Math.max(widest, Math.abs(car.slip));
    });
    expect(car.drifting).toBe(true);
    expect(car.slip).toBeGreaterThan(0.26);
    expect(widest).toBeLessThan(1);
    expect(Math.hypot(car.vx, car.vz)).toBeGreaterThan(30);
    let spin = 0;
    run(car, flat(), input({ throttle: 1, steer: -1 }), 1.2, 1 / 120, () => {
      spin = Math.max(spin, Math.abs(car.yawRate));
    });
    expect(car.drifting).toBe(false);
    expect(Math.abs(car.slip)).toBeLessThan(0.08);
    expect(spin).toBeLessThan(2.2);
  });
});

describe('collisions', () => {
  const wall: Wall = { ax: -500, az: 40, bx: 500, bz: 40, yMin: 0, yMax: 4, kind: 'barrier' };

  it('never lets a car through a wall, even flat out at the AI step rate', () => {
    for (const angle of [0, 0.5, 1, 1.4]) {
      const car = moving(110, angle);
      let furthest = -Infinity;
      run(car, flat([wall]), input({ throttle: 1, nitro: true }), 3, 1 / 60, () => {
        furthest = Math.max(furthest, car.z);
      });
      expect(furthest).toBeLessThan(40);
    }
  });

  it('slides along a glancing hit but stops on a head-on one', () => {
    const glance = moving(40, 1.3); // about 15 degrees off the wall
    glance.z = glance.pz = 30;
    const hits = run(glance, flat([wall]), input({ throttle: 1 }), 2);
    expect(hits.some((i) => i.kind === 'wall')).toBe(true);
    expect(glance.vx).toBeGreaterThan(28);
    const head = moving(40);
    run(head, flat([wall]), input(), 2);
    expect(Math.hypot(head.vx, head.vz)).toBeLessThan(10);
  });

  it('shunts another car forward without spinning either', () => {
    const a = moving(40);
    const b = createCar(2, spec, 0.6, 0, 8, 0);
    const out: Impact[] = [];
    const env = { world: flat(), wetness: 1 };
    for (let t = 0; t < 1; t += 1 / 120) {
      stepCar(a, input({ throttle: 1 }), env, 1 / 120);
      stepCar(b, input(), env, 1 / 120);
      collideCars([a, b], out);
    }
    expect(out[0]?.kind).toBe('car');
    expect(b.speed).toBeGreaterThan(15);
    expect(Math.abs(a.heading) + Math.abs(b.heading)).toBeLessThan(0.6);
  });
});
