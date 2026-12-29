/** Turns sim state and events into everything that isn't a car or the city. */
import { type DataTexture, Matrix4, type Object3D, Quaternion, Vector3 } from 'three/webgpu';
import type { TimeOfDay, Weather } from '../../contracts/game';
import type { RenderFrame } from '../../contracts/render';
import type { Surface, World } from '../../contracts/world';
import type { CarPose, Fleet } from '../cars/fleet';
import type { CarLights } from '../cars/lights';
import type { TierConfig } from '../quality';
import { clamp, damp, rand, randRange } from '../util';
import { Debris } from './debris';
import { Markers } from './markers';
import { Particles } from './particles';
import { PursuitProps } from './pursuit';
import { Skids } from './skids';
import { Rain } from './weather';

const DUSTY: Partial<Record<Surface, [number, number, number]>> = {
  dirt: [0.2, 0.13, 0.08],
  sand: [0.3, 0.23, 0.14],
  grass: [0.08, 0.1, 0.05],
};

export class Fx {
  readonly markers: Markers;
  private readonly smoke: Particles;
  private readonly glow: Particles;
  private readonly skids: Skids;
  private readonly rain: Rain;
  private readonly debris: Debris;
  private lights!: CarLights;
  private readonly pursuit: PursuitProps;
  private readonly amount: number;
  private readonly budget = new Map<number, number>();
  private readonly m = new Matrix4();
  private readonly m2 = new Matrix4();
  private readonly q = new Quaternion();
  private readonly v = new Vector3();
  private readonly s = new Vector3();
  private leafClock = 0;
  rainAmount = 0;
  private rainGoal = 0;
  /** Ambient colour smoke and spray pick up from the sky and street lamps. */
  private air: [number, number, number] = [0.2, 0.18, 0.26];

  constructor(scene: Object3D, puff: DataTexture, cfg: TierConfig) {
    this.amount = cfg.particles;
    this.smoke = new Particles(scene, Math.round(900 * cfg.particles), false, puff);
    this.glow = new Particles(scene, Math.round(1100 * cfg.particles), true, puff);
    this.skids = new Skids(scene);
    this.rain = new Rain(scene, cfg.particles);
    this.debris = new Debris(scene);
    this.pursuit = new PursuitProps(scene);
    this.markers = new Markers(scene);
  }

  /**
   * Emit and advance. Runs after the fleet has written its instances but before it commits lights,
   * so flames and searchlights share the light batches.
   */
  update(frame: RenderFrame, fleet: Fleet, world: World, camVel: Vector3, eye: Vector3): void {
    const dt = Math.min(frame.dt, 0.05);
    const player = fleet.player;
    if (!player) return;
    this.lights = fleet.lights;
    this.rainAmount = damp(this.rainAmount, this.rainGoal, 0.6, dt);
    const wet = Math.max(this.rainAmount, clamp((frame.sim.wetness - 0.5) * 2, 0, 1));
    this.debris.beginFlames();
    for (let i = 0; i < fleet.list.length; i++) {
      const p = fleet.list[i];
      if (p.dist > 140) continue;
      this.carFx(p, frame, frame.looks.get(p.id)?.underglow ?? 0, wet, dt);
    }
    // leaves and paper drifting ahead of the player
    this.leafClock += dt;
    while (this.leafClock > 0.14) {
      this.leafClock -= 0.14;
      const ahead = randRange(8, 55);
      const side = randRange(-9, 9);
      const s = Math.sin(player.heading);
      const c = Math.cos(player.heading);
      this.debris.leaf(
        player.x + s * ahead - c * side,
        player.groundY + randRange(0.05, 1.4),
        player.z + c * ahead + s * side,
        player.groundY,
      );
    }
    this.debris.update(dt, frame.time);
    this.smoke.update(dt);
    this.glow.update(dt);
    this.skids.update(frame.time);
    this.rain.update(frame.time, this.rainAmount, camVel, player.x, player.groundY, player.z);
    this.pursuit.update(frame.extras, fleet.lights, frame.time, dt, eye);
    this.markers.update(
      frame.time,
      world,
      frame.sim.run,
      player.x,
      player.y,
      player.z,
      Math.abs(player.speed),
      frame.extras.markers,
      frame.extras.gps,
    );
  }

  /** Rain streaks are far below a pixel on a cube face: the reflection probe does without them. */
  setReflectionPass(on: boolean): void {
    this.rain.show(!on);
  }

  clear(): void {
    this.smoke.clear();
    this.glow.clear();
  }

  dispose(): void {
    this.smoke.dispose();
    this.glow.dispose();
    this.skids.dispose();
    this.rain.dispose();
    this.debris.dispose();
    this.pursuit.dispose();
    this.markers.dispose();
  }

  setAtmosphere(time: TimeOfDay, weather: Weather, instant: boolean): void {
    this.rainGoal = weather === 'rain' ? 1 : 0;
    if (instant) this.rainAmount = this.rainGoal;
    this.air = time === 'dusk' ? [0.55, 0.4, 0.34] : time === 'dawn' ? [0.45, 0.42, 0.45] : [0.2, 0.18, 0.27];
  }

  /** Fractional emitter: how many particles `key` owes this frame at `rate` per second. */
  private due(key: number, rate: number, dt: number): number {
    const have = (this.budget.get(key) ?? 0) + rate * dt * this.amount;
    const n = Math.floor(have);
    this.budget.set(key, have - n);
    return Math.min(n, 6);
  }

  sparks(x: number, y: number, z: number, vx: number, vz: number, force: number, floor: number): void {
    const n = Math.round(clamp(force * 2.6, 6, 60) * this.amount);
    for (let i = 0; i < n; i++) {
      this.glow.spawn(
        x,
        y,
        z,
        vx * randRange(0.25, 0.75) + randRange(-5, 5),
        randRange(0.5, 6),
        vz * randRange(0.25, 0.75) + randRange(-5, 5),
        randRange(0.25, 0.75),
        randRange(0.035, 0.07),
        0,
        7,
        randRange(2.2, 4),
        0.7,
        1,
        1.4,
        11,
        1,
        floor,
      );
    }
    this.glow.spawn(x, y, z, 0, 0, 0, 0.14, 0.6 + Math.min(force, 20) * 0.08, 0.5, 5, 3, 1.4, 0.8, 0, 0);
  }

  events(frame: RenderFrame, fleet: Fleet, world: World, onTrauma: (a: number) => void): void {
    const events = frame.events;
    const player = frame.sim.player.car;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.t === 'impact') {
        const hit = e.impact;
        const a = fleet.poses.get(hit.a);
        const car = a?.agent?.car;
        const floor = a ? a.groundY : hit.y - 0.5;
        const mine = hit.a === player.id || hit.b === player.id;
        if (hit.kind === 'land') {
          if (mine) onTrauma(clamp(hit.force / 22, 0.1, 0.55));
          this.dustBurst(hit.x, floor, hit.z, 10);
          continue;
        }
        if (hit.kind === 'prop') {
          if (mine) onTrauma(clamp(hit.force / 60, 0.06, 0.3));
          this.sparks(hit.x, hit.y, hit.z, car?.vx ?? 0, car?.vz ?? 0, hit.force * 0.3, floor);
          continue;
        }
        if (mine) onTrauma(clamp(hit.force / 24, 0.08, 0.85));
        if (hit.force > 0.6) this.sparks(hit.x, hit.y, hit.z, car?.vx ?? 0, car?.vz ?? 0, hit.force, floor);
        if (hit.force > 6) {
          const paint = a?.agent?.paint ?? 0x888888;
          this.debris.burst(
            hit.x,
            hit.y,
            hit.z,
            car?.vx ?? 0,
            car?.vz ?? 0,
            Math.round(Math.min(hit.force, 30) * this.amount),
            floor,
            [((paint >> 16) & 255) / 255, ((paint >> 8) & 255) / 255, (paint & 255) / 255],
          );
        }
      } else if (e.t === 'breaker') {
        const b = world.breakers.find((k) => k.id === e.id);
        if (b) {
          onTrauma(0.5);
          this.dustBurst(b.x, b.y, b.z, 60);
          this.sparks(b.x, b.y + 3, b.z, 0, 0, 30, b.y);
          this.debris.burst(b.x, b.y + 3, b.z, 0, 0, Math.round(80 * this.amount), b.y, [0.25, 0.2, 0.18]);
        }
      } else if (e.t === 'spike') {
        const p = fleet.poses.get(e.agent);
        if (p) this.sparks(p.x, p.y + 0.3, p.z, p.agent!.car.vx, p.agent!.car.vz, 12, p.groundY);
        if (e.agent === player.id) onTrauma(0.45);
      } else if (e.t === 'cop-wrecked') {
        const p = fleet.poses.get(e.agent);
        if (p) this.dustBurst(p.x, p.y, p.z, 30);
      }
    }
  }

  private dustBurst(x: number, y: number, z: number, n: number): void {
    const count = Math.round(n * this.amount);
    for (let i = 0; i < count; i++) {
      this.smoke.spawn(
        x + randRange(-1.5, 1.5),
        y + randRange(0.1, 1.2),
        z + randRange(-1.5, 1.5),
        randRange(-3, 3),
        randRange(0.2, 2),
        randRange(-3, 3),
        randRange(1, 2.6),
        0.8,
        3.2,
        this.air[0] * 1.3,
        this.air[1] * 1.2,
        this.air[2],
        0.4,
        1.6,
        -0.3,
        0,
        -1e9,
        randRange(-0.6, 0.6),
      );
    }
  }

  private carFx(p: CarPose, frame: RenderFrame, look: number, wet: number, dt: number): void {
    const agent = p.agent!;
    const car = agent.car;
    const k = p.kind;
    const s = Math.sin(p.heading);
    const c = Math.cos(p.heading);
    const speed = Math.abs(car.speed);
    const mine = agent === frame.sim.player;
    const grounded = !car.airborne;
    const slip = Math.abs(car.slip);
    const sliding = grounded && (car.drifting || (slip > 0.22 && speed > 8));
    const locking = grounded && car.braking && speed > 17 && car.throttle < 0.1;
    const burnout = grounded && car.throttle > 0.9 && speed < 7 && speed > 0.3;
    const dust = grounded && speed > 4 ? DUSTY[car.surface] : undefined;
    for (let w = 2; w < 4; w++) {
      const hub = k.wheels[w];
      const x = p.x + hub.x * c + hub.z * s;
      const z = p.z - hub.x * s + hub.z * c;
      const y = p.groundY;
      const key = p.id * 4 + w;
      if ((sliding || locking || burnout) && !dust) {
        const strength = sliding ? clamp(slip * 1.6, 0.25, 0.75) : 0.4;
        this.skids.lay(key, x, y, z, c, -s, strength, frame.time);
        if (p.dist < 90 && (sliding || burnout)) {
          const n = this.due(key, sliding ? 16 + slip * 30 : 22, dt);
          const wetCut = 1 - wet * 0.55;
          for (let i = 0; i < n; i++) {
            const tint = 0.35 + rand() * 0.15;
            this.smoke.spawn(
              x + randRange(-0.2, 0.2),
              y + 0.18,
              z + randRange(-0.2, 0.2),
              car.vx * 0.22 + randRange(-0.9, 0.9),
              randRange(0.25, 1.1),
              car.vz * 0.22 + randRange(-0.9, 0.9),
              randRange(1.4, 2.8),
              0.45,
              randRange(1.8, 3),
              this.air[0] + tint * 0.5 + (look ? (((look >> 16) & 255) / 255) * 0.3 : 0),
              this.air[1] + tint * 0.45 + (look ? (((look >> 8) & 255) / 255) * 0.3 : 0),
              this.air[2] + tint * 0.4 + (look ? ((look & 255) / 255) * 0.3 : 0),
              0.3 * wetCut,
              1.3,
              -0.35,
              0,
              -1e9,
              randRange(-0.8, 0.8),
            );
          }
        }
      } else this.skids.lift(key);
      if (p.dist > 70) continue;
      if (dust) {
        const n = this.due(1000 + key, speed * 0.7, dt);
        for (let i = 0; i < n; i++) {
          this.smoke.spawn(
            x,
            y + 0.2,
            z,
            car.vx * 0.3 + randRange(-1.2, 1.2),
            randRange(0.4, 1.8),
            car.vz * 0.3 + randRange(-1.2, 1.2),
            randRange(1, 2.2),
            0.5,
            2.6,
            dust[0],
            dust[1],
            dust[2],
            0.45,
            1.4,
            -0.1,
            0,
            -1e9,
            randRange(-0.5, 0.5),
          );
        }
      } else if (grounded && wet > 0.6 && speed > 11) {
        // wheel spray
        const n = this.due(2000 + key, speed * (mine ? 0.55 : 0.8), dt);
        for (let i = 0; i < n; i++) {
          this.smoke.spawn(
            x - s * 0.45 + randRange(-0.15, 0.15),
            y + 0.2,
            z - c * 0.45 + randRange(-0.15, 0.15),
            car.vx * 0.55 + randRange(-0.8, 0.8),
            randRange(0.5, 1.7),
            car.vz * 0.55 + randRange(-0.8, 0.8),
            randRange(0.3, 0.7),
            0.25,
            1.5,
            this.air[0] + 0.16,
            this.air[1] + 0.17,
            this.air[2] + 0.2,
            mine ? 0.11 : 0.16,
            2,
            3,
          );
        }
      }
    }
    if (car.nitroOn) {
      for (let i = 0; i < 2; i++) {
        const side = i ? -1 : 1;
        const lx = side * k.hx * 0.48;
        const lz = -k.hz - 0.02;
        const x = p.x + lx * c + lz * s;
        const z = p.z - lx * s + lz * c;
        const y = p.y + 0.34;
        const len = 1.25 + rand() * 0.6 + (mine ? 0.2 : 0);
        this.q.setFromAxisAngle(this.v.set(0, 1, 0), p.heading);
        this.m.compose(this.v.set(x, y, z), this.q, this.s.set(0.15, 0.15, len));
        this.debris.flame(this.m);
        this.lights.glare(x - s * 0.1, y, z - c * 0.1, 0.45, 0.45, 0.55, 1, 0.45);
      }
      this.m2.makeRotationY(p.heading);
      this.v.set(p.x - s * (k.hz + 1.4), p.groundY + 0.08, p.z - c * (k.hz + 1.4));
      this.s.set(4, 1, 5.5);
      this.m2.scale(this.s);
      this.m2.setPosition(this.v);
      this.lights.decal(this.m2, 0.35, 0.3, 1, 0.5, 1);
    }
    if (car.damage > 0.65 && p.dist < 90) {
      const n = this.due(3000 + p.id, car.disabled > 0 ? 9 : 4, dt);
      for (let i = 0; i < n; i++) {
        const front = k.hz * 0.65;
        this.smoke.spawn(
          p.x + s * front,
          p.y + k.height * 0.6,
          p.z + c * front,
          car.vx * 0.3 + randRange(-0.4, 0.4),
          randRange(1, 2.2),
          car.vz * 0.3 + randRange(-0.4, 0.4),
          randRange(1.5, 3),
          0.4,
          2,
          0.05,
          0.045,
          0.05,
          0.5,
          0.8,
          -0.4,
        );
      }
      if (car.disabled > 0 && this.due(4000 + p.id, 14, dt)) {
        this.glow.spawn(
          p.x + s * k.hz * 0.6 + randRange(-0.4, 0.4),
          p.y + k.height * 0.55,
          p.z + c * k.hz * 0.6 + randRange(-0.4, 0.4),
          0,
          randRange(0.6, 1.4),
          0,
          randRange(0.25, 0.6),
          0.45,
          -0.2,
          3,
          1.1,
          0.2,
          0.8,
          0.5,
          -1,
        );
      }
    }
    if (p.dist < 30) this.debris.disturb(p.x, p.z, car.vx, car.vz, speed);
  }
}
