/** Chase, hood, bumper, cutscene, results and photo cameras. Smooths the camera, never the car. */
import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import type { Settings } from '../contracts/game';
import type { CameraRequest } from '../contracts/render';
import type { GroundHit, Wall, World } from '../contracts/world';
import type { CarPose } from './cars/fleet';
import { clamp, damp, dampAngle, lerp, smooth, wobble, wrapAngle } from './util';

export class CameraRig {
  readonly camera = new PerspectiveCamera(62, 16 / 9, 0.2, 6000);
  /** 0..1, decays; shake amplitude is its square. */
  trauma = 0;
  /** Set for one frame after a hard cut, so effects can drop their history. */
  cut = false;

  private heading = 0;
  private height = 0;
  private dist = 5.6;
  private fov = 62;
  private side = 0;
  private dip = 0;
  private dipV = 0;
  private wasAir = false;
  private lastVy = 0;
  private lastSpeed = 0;
  private accel = 0;
  private key = '';
  private shotTime = 0;
  private clear = 1;

  private readonly target = new Vector3();
  private readonly pos = new Vector3();
  private readonly hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, surface: 'asphalt', edge: -1 };
  // wall ray state
  private ax = 0;
  private az = 0;
  private dx = 0;
  private dz = 0;
  private ry = 0;
  private tMin = 1;
  private readonly visitWall = (w: Wall) => {
    if (this.ry > w.yMax + 0.3 || this.ry < w.yMin - 1) return;
    const ex = w.bx - w.ax;
    const ez = w.bz - w.az;
    const den = this.dx * ez - this.dz * ex;
    if (Math.abs(den) < 1e-6) return;
    const ox = w.ax - this.ax;
    const oz = w.az - this.az;
    const t = (ox * ez - oz * ex) / den;
    const u = (ox * this.dz - oz * this.dx) / den;
    if (t > 0 && t < this.tMin && u >= -0.03 && u <= 1.03) this.tMin = t;
  };

  addTrauma(a: number): void {
    this.trauma = Math.min(1, this.trauma + a);
  }

  reset(): void {
    this.key = '';
  }

  /** Pull `pos` toward `from` until no wall or ground is between them. */
  private collide(from: Vector3, world: World, dt: number): void {
    this.ax = from.x;
    this.az = from.z;
    this.dx = this.pos.x - from.x;
    this.dz = this.pos.z - from.z;
    this.ry = this.pos.y;
    this.tMin = 1;
    const len = Math.hypot(this.dx, this.dz);
    if (len > 0.01) world.walls(from.x + this.dx / 2, from.z + this.dz / 2, len / 2 + 1, this.visitWall);
    const want = this.tMin < 1 ? Math.max(0.18, this.tMin - 0.45 / Math.max(len, 1)) : 1;
    // snap in, ease back out
    this.clear = want < this.clear ? want : damp(this.clear, want, 3, dt);
    this.pos.x = from.x + this.dx * this.clear;
    this.pos.z = from.z + this.dz * this.clear;
    const g = world.ground(this.pos.x, this.pos.z, from.y + 1, this.hit).y;
    if (this.pos.y < g + 0.42) this.pos.y = g + 0.42;
  }

  private local(p: CarPose, x: number, y: number, z: number, heading: number, out: Vector3): Vector3 {
    const s = Math.sin(heading);
    const c = Math.cos(heading);
    // +x is the car's left, +z forward
    return out.set(p.x + x * c + z * s, p.y + y, p.z - x * s + z * c);
  }

  update(
    req: CameraRequest,
    p: CarPose,
    rival: CarPose | null,
    world: World,
    settings: Settings,
    time: number,
    dt: number,
  ): void {
    const car = p.agent!.car;
    const cam = this.camera;
    const speed = Math.abs(p.speed);
    const key = req.mode === 'cutscene' ? `${req.mode}:${req.shot ?? 'orbit'}` : req.mode;
    const cut = key !== this.key;
    this.cut = cut;
    if (cut) {
      this.key = key;
      this.shotTime = 0;
      this.heading = p.heading;
      this.height = p.y;
      this.side = 0;
      this.clear = 1;
      this.dip = this.dipV = 0;
    }
    this.shotTime += dt;
    const big = Math.max(1, p.kind.height / 1.4);

    // landing dip and crest float
    if (this.wasAir && !car.airborne) this.dipV -= clamp(-this.lastVy * 0.22, 0.2, 2.2);
    this.wasAir = car.airborne;
    this.lastVy = car.vy;
    this.dipV += (-140 * this.dip - 17 * this.dipV) * dt;
    this.dip = clamp(this.dip + this.dipV * dt, -0.6, 0.4);
    if (dt > 0) this.accel = damp(this.accel, clamp((speed - this.lastSpeed) / dt, -30, 30), 4, dt);
    this.lastSpeed = speed;

    let fov = 60;
    let roll = 0;
    const mode = req.mode;

    if (mode === 'hood' || mode === 'bumper') {
      const hood = mode === 'hood';
      const back = req.lookBack === true;
      const s = Math.sin(p.heading);
      const c = Math.cos(p.heading);
      const fwd = hood ? p.kind.hz * 0.34 : p.kind.hz + 0.12;
      const h = hood ? p.kind.height * 0.84 + 0.2 : 0.52;
      const z = back ? -fwd - (hood ? 0.4 : 0) : fwd;
      this.pos.set(p.x + s * z, p.y + h + this.dip * 0.25 - p.pitch * z, p.z + c * z);
      const dir = back ? -1 : 1;
      this.target.set(
        this.pos.x + s * 12 * dir,
        this.pos.y - p.pitch * 12 * dir - (hood ? 0.62 : 0.15),
        this.pos.z + c * 12 * dir,
      );
      fov = (hood ? 58 : 62) + 11 * smooth(8, 85, speed) + (car.nitroOn ? 5 : 0);
      roll = p.roll * 0.5;
    } else if (mode === 'chase') {
      const far = settings.camera === 'far';
      let want = p.heading;
      if (speed > 4 && p.speed > 0) {
        const vel = Math.atan2(car.vx, car.vz);
        want = p.heading + wrapAngle(vel - p.heading) * 0.6;
      }
      this.heading = dampAngle(this.heading, want, 4 + smooth(0, 40, speed) * 3, dt);
      const back = req.lookBack === true;
      const h = back ? p.heading + Math.PI : this.heading;
      const s = Math.sin(h);
      const c = Math.cos(h);
      const goalDist =
        ((far ? 6.9 : 5.15) + speed * 0.008 + clamp(this.accel * 0.045, -0.55, 0.7) + (car.nitroOn ? 0.5 : 0)) * big;
      this.dist = cut ? goalDist : damp(this.dist, goalDist, 6, dt);
      this.height = cut || Math.abs(this.height - p.y) > 6 ? p.y : damp(this.height, p.y, car.airborne ? 4 : 11, dt);
      const up = ((far ? 2.35 : 1.62) - smooth(10, 80, speed) * (far ? 0.25 : 0.18)) * big;
      // look into the corner
      this.side = damp(this.side, clamp(-car.yawRate * 1.15, -1.5, 1.5) * smooth(3, 25, speed), 4, dt);
      this.pos.set(
        p.x - s * this.dist,
        this.height + up + this.dip * 0.6 + p.pitch * this.dist * 0.55,
        p.z - c * this.dist,
      );
      const ahead = 4 + speed * 0.04;
      this.target.set(
        p.x + s * ahead - c * this.side,
        this.height + (far ? 0.8 : 0.82) * big + this.dip * 0.3 - p.pitch * ahead * 0.7,
        p.z + c * ahead + s * this.side,
      );
      fov = 50 + 14 * smooth(6, 88, speed) + (car.nitroOn ? 6 : 0);
      roll = back ? 0 : clamp(car.yawRate * 0.016, -0.03, 0.03) * smooth(8, 40, speed);
      this.tempFrom.set(p.x, p.y + p.kind.height * 0.8, p.z);
      this.collide(this.tempFrom, world, cut ? 10 : dt);
    } else {
      // tracked shots
      this.heading = cut ? p.heading : dampAngle(this.heading, p.heading, 3, dt);
      const t = this.shotTime;
      const h = this.heading;
      const k = p.kind;
      let who = p;
      this.target.set(p.x, p.y + k.height * 0.5, p.z);
      fov = 42;
      const shot = mode === 'cutscene' ? (req.shot ?? 'orbit') : mode;
      switch (shot) {
        case 'low-front':
          this.local(p, 2.3 - t * 0.04, 0.42, k.hz + 3.6 - Math.min(t * 0.16, 1.4), h, this.pos);
          this.target.y = p.y + k.height * 0.55;
          fov = 36;
          break;
        case 'low-rear':
          this.local(p, -2.0 + t * 0.05, 0.46, -k.hz - 3.3 + Math.min(t * 0.1, 0.9), h, this.pos);
          this.target.y = p.y + k.height * 0.62;
          fov = 40;
          break;
        case 'side-track':
          this.local(p, 6.6, 0.85, Math.sin(t * 0.35) * 2.6, h, this.pos);
          fov = 36;
          break;
        case 'crane': {
          const r = smooth(0, 7, t);
          this.local(p, lerp(3.2, 1.2, r), lerp(0.8, 7.5, r), lerp(-5.5, -11, r), h, this.pos);
          this.local(p, 0, k.height * 0.5, lerp(0, 9, r), h, this.target);
          fov = 46;
          break;
        }
        case 'wide':
          this.local(p, 13 - t * 0.25, 3.4, 12 + t * 0.2, h, this.pos);
          fov = 38;
          break;
        case 'driver':
          this.local(p, 2.5, k.height * 0.92, 1.5 - t * 0.05, h, this.pos);
          this.local(p, 0, k.height * 0.72, 0.05, h, this.target);
          fov = 30;
          break;
        case 'aerial':
          this.local(p, Math.sin(t * 0.12) * 14, 36 - Math.min(t, 8), -26, h, this.pos);
          this.local(p, 0, 0, 8, h, this.target);
          fov = 46;
          break;
        case 'rival':
          who = rival ?? p;
          this.local(who, -2.4 + t * 0.05, 0.7, who.kind.hz + 3.8, who.heading, this.pos);
          this.target.set(who.x, who.y + who.kind.height * 0.6, who.z);
          fov = 34;
          break;
        case 'results': {
          const a = t * 0.16 + 2.4;
          this.local(p, Math.sin(a) * 7.2, 1.55 + Math.sin(t * 0.13) * 0.5, Math.cos(a) * 7.2, h, this.pos);
          this.target.y = p.y + k.height * 0.45;
          fov = 40;
          break;
        }
        case 'photo': {
          const yaw = req.yaw ?? 0.7;
          const pitch = clamp(req.pitch ?? 0.15, -0.05, 1.35);
          const r = 7 / clamp(req.zoom ?? 1, 0.4, 3);
          this.local(
            p,
            Math.sin(yaw) * Math.cos(pitch) * r,
            0.5 + Math.sin(pitch) * r,
            Math.cos(yaw) * Math.cos(pitch) * r,
            h,
            this.pos,
          );
          fov = 45;
          break;
        }
        default: {
          // orbit
          const a = t * 0.28 + 0.6;
          this.local(p, Math.sin(a) * 6.4, 1.3, Math.cos(a) * 6.4, h, this.pos);
          fov = 40;
        }
      }
      this.tempFrom.set(who.x, who.y + who.kind.height * 0.9, who.z);
      this.collide(this.tempFrom, world, cut ? 10 : dt);
    }

    this.fov = cut ? fov : damp(this.fov, fov, 5, dt);
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    const shake = this.trauma * this.trauma * settings.shake;
    // road buzz rises with speed, more on rough ground
    const rough = car.surface === 'asphalt' || car.surface === 'concrete' ? 1 : 4;
    const buzz =
      mode === 'chase' || mode === 'hood' || mode === 'bumper'
        ? (smooth(25, 90, speed) * 0.006 * rough + (car.nitroOn ? 0.007 : 0)) * settings.shake
        : 0;
    cam.position.copy(this.pos);
    cam.position.x += wobble(time * 31, 1) * (shake * 0.22 + buzz);
    cam.position.y += wobble(time * 37, 2) * (shake * 0.18 + buzz);
    cam.position.z += wobble(time * 29, 3) * (shake * 0.22 + buzz);
    cam.lookAt(this.target);
    cam.rotateZ(roll + wobble(time * 23, 4) * shake * 0.05);
    // Lenses are chosen for 16:9. Narrower screens keep the width of the view; wide phones share the extra
    // width between seeing more to the sides and seeing the car larger, or the edges would stretch.
    const widen =
      cam.aspect < 1.6 ? Math.min(1.25, 1.6 / Math.max(cam.aspect, 1)) : Math.min(1, Math.sqrt(16 / 9 / cam.aspect));
    cam.fov = Math.min(100, (2 * Math.atan(Math.tan((this.fov * Math.PI) / 360) * widen) * 180) / Math.PI);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  private readonly tempFrom = new Vector3();
}
