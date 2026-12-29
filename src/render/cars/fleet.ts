/**
 * Draws every car: instanced batches per body mesh, wheels per rim style, and the light each car casts.
 * Poses are computed first (the camera needs the player's), then instances are written.
 */
import {
  BufferGeometry,
  Color,
  type DataTexture,
  DynamicDrawUsage,
  Euler,
  type Frustum,
  InstancedMesh,
  type Material,
  Matrix4,
  PointLight,
  Quaternion,
  type Scene,
  Sphere,
  SpotLight,
  type Texture,
  Vector3,
} from 'three/webgpu';
import { carById } from '../../content/cars';
import type { CarLook } from '../../contracts/game';
import type { RenderFrame } from '../../contracts/render';
import type { Agent } from '../../contracts/sim';
import type { GroundHit, World } from '../../contracts/world';
import { flush, type InstanceData, instanceData, MatrixPool } from '../pool';
import type { TierConfig } from '../quality';
import { clamp, damp, hash1, lerp, wrapAngle } from '../util';
import { CarLights, DECAL } from './lights';
import {
  carUniforms,
  detailMaterial,
  FINISH_INDEX,
  glassMaterial,
  lodMaterial,
  POLICE_LIVERY,
  paintMaterial,
  strobe,
  TAXI_LIVERY,
  wheelMaterial,
} from './materials';
import { bodyOf, type CarKind, type CarLibrary } from './models';

export interface CarPose {
  id: number;
  agent: Agent | null;
  kind: CarKind;
  x: number;
  /** Body height (suspension included). */
  y: number;
  z: number;
  heading: number;
  pitch: number;
  roll: number;
  /** Ground plane under the car, for wheels, shadow and decals. */
  groundY: number;
  groundPitch: number;
  groundRoll: number;
  speed: number;
  seen: number;
  visible: boolean;
  near: boolean;
  dist: number;
}

const LAYOUT = [
  ['iPaint', 4],
  ['iAccent', 4],
  ['iA', 4],
  ['iB', 4],
] as const;

const white: CarLook = {
  paint: 0x888888,
  finish: 'gloss',
  accent: 0xffffff,
  livery: 0,
  rims: 0,
  rimColor: 0xb8bcc4,
  spoiler: 0,
  kit: 0,
  underglow: 0,
  tint: 0.5,
  plate: '',
};

function instanced(geo: BufferGeometry, data: InstanceData, mat: Material, matrix: InstancedMesh['instanceMatrix']) {
  const g = new BufferGeometry();
  g.index = geo.index;
  for (const k of Object.keys(geo.attributes)) g.setAttribute(k, geo.attributes[k]);
  data.bind(g);
  const mesh = new InstancedMesh(g, mat, matrix.count);
  mesh.instanceMatrix = matrix;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.count = 0;
  mesh.visible = false;
  return mesh;
}

/** One body mesh's instances: three layers sharing matrices and data. */
class Batch {
  readonly meshes: InstancedMesh[];
  readonly data: InstanceData;
  private readonly matrix: InstancedMesh['instanceMatrix'];
  count = 0;
  private readonly capacity: number;

  constructor(scene: Scene, geos: BufferGeometry[], mats: Material[], capacity: number) {
    this.capacity = capacity;
    this.data = instanceData(capacity, LAYOUT);
    const first = new InstancedMesh(new BufferGeometry(), mats[0], capacity);
    this.matrix = first.instanceMatrix;
    this.matrix.setUsage(DynamicDrawUsage);
    this.meshes = geos.map((g, i) => instanced(g, this.data, mats[i], this.matrix));
    for (const m of this.meshes) scene.add(m);
  }

  begin(): void {
    this.count = 0;
  }

  add(m: Matrix4): number {
    if (this.count >= this.capacity) return -1;
    this.meshes[0].setMatrixAt(this.count, m);
    return this.count++ * this.data.stride;
  }

  commit(): void {
    for (const m of this.meshes) {
      m.count = this.count;
      m.visible = this.count > 0;
    }
    if (!this.count) return;
    this.matrix.needsUpdate = true;
    flush(this.data, this.count);
  }

  dispose(scene: Scene): void {
    for (const m of this.meshes) {
      scene.remove(m);
      m.geometry.dispose();
    }
  }
}

export class Fleet {
  readonly uniforms = carUniforms();
  readonly lights: CarLights;
  /** Materials only the player uses, so they can take the live reflection probe. */
  readonly heroMaterials: Material[];
  readonly poses = new Map<number, CarPose>();
  /** Poses in agent order for this frame. */
  readonly list: CarPose[] = [];
  player: CarPose | null = null;

  private readonly scene: Scene;
  private readonly lib: CarLibrary;
  private readonly fleetMats: Material[];
  private readonly lodMat: Material;
  /** Full-detail batches by body as equipped, LOD1 batches by its lod geometry. */
  private readonly near = new Map<object, Batch>();
  private readonly far = new Map<object, Batch>();
  private readonly hero = new Map<object, Batch>();
  /** LOD1 copies of the near cars, shown only while the reflection probe draws. */
  private readonly stand = new Map<object, Batch>();
  private readonly mirrored: boolean;
  private readonly wheels: MatrixPool[] = [];
  private readonly farWheels: MatrixPool[] = [];
  private readonly heroWheels: MatrixPool[] = [];
  private calipers: MatrixPool | null = null;
  private frameNo = 0;
  private readonly eye = new Vector3();
  /** Showroom: parked car, no road lights or driving effects. */
  private still = false;

  private headlight: SpotLight | null = null;
  private readonly sirenLights: PointLight[] = [];
  private readonly sirenPick: CarPose[] = [];

  private readonly m = new Matrix4();
  private readonly m2 = new Matrix4();
  private readonly root = new Matrix4();
  private readonly q = new Quaternion();
  private readonly qg = new Quaternion();
  private readonly e = new Euler(0, 0, 0, 'YXZ');
  private readonly v = new Vector3();
  private readonly s = new Vector3();
  private readonly sphere = new Sphere();
  private readonly hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, surface: 'asphalt', edge: -1 };
  private readonly colA = new Color();
  private readonly colB = new Color();

  constructor(scene: Scene, lib: CarLibrary, noise: DataTexture, cfg: TierConfig) {
    this.scene = scene;
    this.lib = lib;
    this.mirrored = cfg.reflections > 0;
    const u = this.uniforms;
    const drops = cfg.tier === 'high' || cfg.tier === 'ultra';
    this.fleetMats = [paintMaterial(u, noise, false), glassMaterial(u, false), detailMaterial(u)];
    this.heroMaterials = [paintMaterial(u, noise, drops), glassMaterial(u, true), detailMaterial(u)];
    this.lodMat = lodMaterial(u, noise);
    const wheelMat = wheelMaterial();
    const heroWheelMat = wheelMaterial();
    for (let i = 0; i < lib.rims.length; i++) {
      const fleet = new MatrixPool(lib.rims[i], wheelMat, 192, [['iPaint', 4]]);
      const mine = new MatrixPool(lib.rims[i], heroWheelMat, 4, [['iPaint', 4]]);
      const cheap = new MatrixPool(lib.lowRims[i], wheelMat, 192, [['iPaint', 4]]);
      this.wheels.push(fleet);
      this.farWheels.push(cheap);
      this.heroWheels.push(mine);
      scene.add(fleet.mesh, cheap.mesh, mine.mesh);
    }
    if (lib.caliper) {
      this.calipers = new MatrixPool(lib.caliper, wheelMat, 196, [['iPaint', 4]]);
      scene.add(this.calipers.mesh);
    }
    this.lights = new CarLights(scene);
    if (cfg.headlight) {
      const l = new SpotLight(0xfff0d8, 0, 70, 0.5, 0.65, 1.3);
      scene.add(l, l.target);
      this.headlight = l;
    }
    for (let i = 0; i < cfg.policeLights; i++) {
      const l = new PointLight(0xff0000, 0, 26, 1.6);
      scene.add(l);
      this.sirenLights.push(l);
    }
  }

  private nearBatch(map: Map<object, Batch>, kind: CarKind, look: CarLook, mats: Material[], capacity: number): Batch {
    const body = bodyOf(kind, look.spoiler, look.kit);
    let b = map.get(body);
    if (!b) {
      b = new Batch(this.scene, [body.paint, body.glass, body.detail], mats, capacity);
      b.begin();
      map.set(body, b);
    }
    return b;
  }

  private lodBatch(map: Map<object, Batch>, kind: CarKind): Batch {
    let b = map.get(kind.lod);
    if (!b) {
      b = new Batch(this.scene, [kind.lod], [this.lodMat], 64);
      b.begin();
      map.set(kind.lod, b);
    }
    return b;
  }

  meshFor(model: string): CarKind {
    let mesh = model;
    try {
      mesh = carById(model).mesh;
    } catch {
      // not a content id: treat it as a mesh name
    }
    return this.lib.kind(mesh);
  }

  private pose(id: number, kind: CarKind): CarPose {
    let p = this.poses.get(id);
    if (!p) {
      p = {
        id,
        agent: null,
        kind,
        x: 0,
        y: 0,
        z: 0,
        heading: 0,
        pitch: 0,
        roll: 0,
        groundY: 0,
        groundPitch: 0,
        groundRoll: 0,
        speed: 0,
        seen: 0,
        visible: false,
        near: false,
        dist: 0,
      };
      this.poses.set(id, p);
    }
    p.kind = kind;
    return p;
  }

  /** Park the player's car alone on the showroom floor. Call after solve(). */
  showroom(y: number, heading: number): void {
    const p = this.player;
    if (!p) return;
    p.x = 0;
    p.z = 0;
    p.y = p.groundY = y;
    p.heading = heading;
    p.pitch = p.roll = p.groundPitch = p.groundRoll = p.speed = 0;
    this.list.length = 0;
    this.list.push(p);
  }

  /**
   * Reflections are taken from inside the player's car, so it must not see itself, and at a cube face's
   * size the other cars' LOD1 is indistinguishable from the full body and four wheels.
   */
  setReflectionPass(on: boolean): void {
    for (const map of [this.hero, this.near])
      for (const b of map.values()) for (const m of b.meshes) m.visible = !on && m.count > 0;
    for (const set of [this.heroWheels, this.wheels, this.farWheels])
      for (const w of set) w.mesh.visible = !on && w.mesh.count > 0;
    if (this.calipers) this.calipers.mesh.visible = !on && this.calipers.mesh.count > 0;
    for (const b of this.stand.values()) for (const m of b.meshes) m.visible = on && m.count > 0;
  }

  /** Give the player's paint and glass a live environment map. */
  setHeroEnvironment(map: Texture | null): void {
    for (const m of this.heroMaterials) {
      (m as Material & { envMap: Texture | null }).envMap = map;
      m.needsUpdate = true;
    }
  }

  /** How strongly the player's paint picks up its own environment map. */
  setHeroReflection(strength: number): void {
    for (const m of this.heroMaterials) (m as Material & { envMapIntensity: number }).envMapIntensity = strength;
  }

  /** Interpolate every agent's pose. Call before the camera update. */
  solve(frame: RenderFrame, world: World): void {
    this.frameNo++;
    this.list.length = 0;
    this.player = null;
    const a = clamp(frame.alpha, 0, 1);
    const agents = frame.sim.agents;
    for (let i = 0; i < agents.length; i++) {
      const agent = agents[i];
      if (!agent.alive) continue;
      const car = agent.car;
      const p = this.pose(car.id, this.meshFor(agent.model));
      const fresh = p.seen !== this.frameNo - 1;
      p.agent = agent;
      p.seen = this.frameNo;
      p.x = lerp(car.px, car.x, a);
      p.y = lerp(car.py, car.y, a);
      p.z = lerp(car.pz, car.z, a);
      p.heading = car.ph + wrapAngle(car.heading - car.ph) * a;
      p.pitch = car.pitch;
      p.roll = car.roll;
      p.speed = car.speed;
      const dx = p.x - frame.sim.player.car.x;
      const dz = p.z - frame.sim.player.car.z;
      if (car.airborne) {
        p.groundY = world.ground(p.x, p.z, p.y, this.hit).y;
        p.groundPitch = p.pitch;
        p.groundRoll = p.roll;
      } else if (dx * dx + dz * dz < 120 * 120) {
        world.ground(p.x, p.z, p.y + 0.3, this.hit);
        const fx = Math.sin(p.heading);
        const fz = Math.cos(p.heading);
        const gp = -Math.atan(-(this.hit.nx * fx + this.hit.nz * fz) / this.hit.ny);
        const gr = -Math.atan(-(this.hit.nz * fx - this.hit.nx * fz) / this.hit.ny);
        p.groundPitch = fresh ? gp : damp(p.groundPitch, gp, 18, frame.dt);
        p.groundRoll = fresh ? gr : damp(p.groundRoll, gr, 18, frame.dt);
        // suspension travel is a few centimetres; anything bigger means the query found another deck
        p.groundY = Math.abs(this.hit.y - p.y) < 0.4 ? this.hit.y : p.y;
      } else {
        p.groundY = p.y;
        p.groundPitch = p.pitch;
        p.groundRoll = p.roll;
      }
      this.list.push(p);
      if (agent === frame.sim.player) this.player = p;
    }
    if (this.poses.size > this.list.length + 24) {
      for (const [id, p] of this.poses) if (p.seen !== this.frameNo) this.poses.delete(id);
    }
  }

  private lookFor(p: CarPose, frame: RenderFrame): CarLook {
    const given = frame.looks.get(p.id);
    if (given) return given;
    try {
      return carById((p.agent as Agent).model).look;
    } catch {
      return white;
    }
  }

  private writeData(data: InstanceData, o: number, p: CarPose, look: CarLook, paintHex: number): void {
    const a = data.array;
    const car = (p.agent as Agent).car;
    const c = this.colA.setHex(paintHex);
    a[o] = c.r;
    a[o + 1] = c.g;
    a[o + 2] = c.b;
    a[o + 3] = 0;
    c.setHex(look.accent);
    a[o + 4] = c.r;
    a[o + 5] = c.g;
    a[o + 6] = c.b;
    a[o + 7] = look.tint;
    a[o + 8] = FINISH_INDEX[look.finish] ?? 0;
    const kind = (p.agent as Agent).kind;
    a[o + 9] =
      kind === 'cop' || kind === 'swat' || kind === 'interceptor'
        ? POLICE_LIVERY
        : p.kind.name === 'taxi'
          ? TAXI_LIVERY
          : look.livery;
    a[o + 10] = look.spoiler;
    a[o + 11] = look.kit;
    a[o + 12] = car.braking && !this.still ? 1 : 0;
    a[o + 13] = (p.agent as Agent).siren && !this.still ? 1 : 0;
    a[o + 14] = hash1(p.id);
    a[o + 15] = car.disabled > 0 && (p.agent as Agent).kind !== 'player' ? 0 : 1;
  }

  /** Paint colour: an explicit look wins, otherwise the agent's own colour. */
  private paintOf(p: CarPose, frame: RenderFrame, look: CarLook): number {
    const agent = p.agent as Agent;
    if (frame.looks.has(p.id)) return look.paint;
    return agent.kind === 'cop' || agent.kind === 'swat' || agent.kind === 'interceptor' ? look.paint : agent.paint;
  }

  private compose(
    out: Matrix4,
    x: number,
    y: number,
    z: number,
    heading: number,
    pitch: number,
    roll: number,
  ): Matrix4 {
    this.e.set(pitch, heading, roll);
    this.q.setFromEuler(this.e);
    return out.compose(this.v.set(x, y, z), this.q, this.s.set(1, 1, 1));
  }

  /** Flat quad on the ground plane under a car, offset in car space. */
  private groundQuad(p: CarPose, ox: number, oz: number, w: number, l: number, lift: number, yaw = 0): Matrix4 {
    this.compose(this.root, p.x, p.groundY, p.z, p.heading, p.groundPitch, p.groundRoll);
    this.e.set(0, yaw, 0);
    this.qg.setFromEuler(this.e);
    this.m2.compose(this.v.set(ox, lift, oz), this.qg, this.s.set(w, 1, l));
    return this.m2.premultiply(this.root);
  }

  private addWheels(p: CarPose, look: CarLook, pools: MatrixPool[], frontSteer: number, spin: number): void {
    const pool = pools[look.rims % pools.length];
    const k = p.kind;
    this.compose(this.root, p.x, p.groundY, p.z, p.heading, p.groundPitch, p.groundRoll);
    const rim = this.colA.setHex(look.rimColor);
    const spread = look.kit >= 2 ? 1.035 : 1;
    for (let i = 0; i < 4; i++) {
      const hub = k.wheels[i];
      const flip = hub.x < 0;
      this.e.set(flip ? -spin : spin, (i < 2 ? -frontSteer : 0) + (flip ? Math.PI : 0), 0);
      this.q.setFromEuler(this.e);
      this.v.set(hub.x * spread, hub.y, hub.z);
      this.s.set(k.wheelWidth, k.wheelRadius, k.wheelRadius);
      this.m.compose(this.v, this.q, this.s).premultiply(this.root);
      const o = pool.add(this.m);
      if (o < 0) return;
      const a = pool.data!.array;
      a[o] = rim.r;
      a[o + 1] = rim.g;
      a[o + 2] = rim.b;
      a[o + 3] = 0;
      if (this.calipers) {
        // calipers steer with the hub but do not spin
        this.e.set(0, (i < 2 ? -frontSteer : 0) + (flip ? Math.PI : 0), 0);
        this.q.setFromEuler(this.e);
        this.v.set(hub.x * spread, hub.y, hub.z);
        const c = this.calipers.add(this.m.compose(this.v, this.q, this.s).premultiply(this.root));
        if (c >= 0) {
          const d = this.calipers.data!.array;
          this.colB.setHex(look.accent);
          d[c] = this.colB.r;
          d[c + 1] = this.colB.g;
          d[c + 2] = this.colB.b;
        }
      }
    }
  }

  /** A beam is a shell of light: from inside it the whole frame turns to milk. */
  private inBeam(p: CarPose): boolean {
    const dx = this.eye.x - p.x;
    const dz = this.eye.z - p.z;
    const along = dx * Math.sin(p.heading) + dz * Math.cos(p.heading) - p.kind.hz;
    const side = Math.abs(dx * Math.cos(p.heading) - dz * Math.sin(p.heading));
    return along > -2 && along < 18 && side < 2.5 + Math.max(0, along) * 0.3 && this.eye.y - p.y < 4;
  }

  private carLights(p: CarPose, frame: RenderFrame, look: CarLook, night: number, hazy: number): void {
    const agent = p.agent as Agent;
    const car = agent.car;
    const k = p.kind;
    const L = this.lights;
    const air = clamp(1 - (p.y - p.groundY) / 3, 0, 1);
    L.shadow(this.groundQuad(p, 0, 0, k.hx * 2.75, k.hz * 2.4, 0.035), air);
    if (p.dist > 160) return;
    if (this.still) {
      this.parked(p, look);
      return;
    }
    const lit = car.disabled > 0 && agent.kind !== 'player' ? 0 : 1;
    const fx = Math.sin(p.heading);
    const fz = Math.cos(p.heading);
    const isPlayer = agent.kind === 'player';
    if (look.underglow) {
      L.decalHex(this.groundQuad(p, 0, 0, k.hx * 4.6, k.hz * 3.1, 0.045), look.underglow, 1.7 * air * night, DECAL.box);
    }
    if (lit && night > 0.05) {
      // road pool ahead of the bumper
      const len = isPlayer ? 30 : 14;
      const gain = (isPlayer ? 0.17 : 0.14) * night;
      L.decal(
        this.groundQuad(p, 0, k.hz + len / 2 - 0.4, isPlayer ? 10 : 7, len, 0.06),
        1,
        0.86,
        0.66,
        gain * air,
        DECAL.headpool,
      );
    }
    const brake = car.braking ? 1 : 0;
    if (p.near) {
      const tailGain = (brake * 0.55 + 0.12 * night) * lit;
      L.decal(this.groundQuad(p, 0, -k.hz - 1.3, k.hx * 3.4, 4.2, 0.05), 1, 0.03, 0.05, tailGain * air, DECAL.radial);
    }
    // lamp glare
    this.compose(this.root, p.x, p.y, p.z, p.heading, p.pitch, p.roll);
    if (lit) {
      for (let i = 0; i < k.heads.length; i++) {
        const h = this.v.copy(k.heads[i]).applyMatrix4(this.root);
        L.glare(h.x, h.y, h.z, isPlayer ? 0.9 : 1.5, 1, 0.9, 0.72, 0.85 * night, fx, 0, fz, 1);
      }
      for (let i = 0; i < k.tails.length; i++) {
        const t = this.v.copy(k.tails[i]).applyMatrix4(this.root);
        L.glare(t.x, t.y, t.z, 0.75 + brake * 0.55, 1, 0.04, 0.07, 0.3 * night + brake * 0.65, -fx, 0, -fz, 1);
      }
      if (p.near && night > 0.05 && !this.inBeam(p)) {
        for (let i = 0; i < k.heads.length; i++) {
          const h = k.heads[i];
          this.e.set(0.055, 0, 0);
          this.qg.setFromEuler(this.e);
          this.m2.compose(this.v.copy(h), this.qg, this.s.set(2.1, 2.1, isPlayer ? 13 : 9));
          this.m2.premultiply(this.root);
          L.beam(this.m2, 1, 0.88, 0.68, (isPlayer ? 0.028 : 0.05) * night * (1 + hazy * 2.4));
        }
      }
    }
    if (agent.siren) {
      const seed = hash1(p.id);
      const calm = this.uniforms.calm.value > 0.5;
      const r = strobe(frame.time, seed, calm, 0);
      const b = strobe(frame.time, seed, calm, 1);
      const spill = 0.5 * (0.45 + 0.55 * night);
      L.decal(this.groundQuad(p, 1.6, 0, 17, 17, 0.07), 1, 0.02, 0.02, r * spill, DECAL.radial);
      L.decal(this.groundQuad(p, -1.6, 0, 17, 17, 0.075), 0.03, 0.12, 1, b * spill * 1.3, DECAL.radial);
      this.compose(this.root, p.x, p.y, p.z, p.heading, p.pitch, p.roll);
      for (let i = 0; i < k.bars.length; i++) {
        const q = this.v.copy(k.bars[i]).applyMatrix4(this.root);
        const red = i === 0;
        const on = red ? r : b;
        L.glare(q.x, q.y, q.z, 2.4, red ? 1 : 0.1, red ? 0.05 : 0.25, red ? 0.05 : 1, on * 0.55);
      }
    }
  }

  private parked(p: CarPose, look: CarLook): void {
    const k = p.kind;
    if (look.underglow) {
      this.lights.decalHex(this.groundQuad(p, 0, 0, k.hx * 4.6, k.hz * 3.1, 0.02), look.underglow, 0.6, DECAL.box);
    }
    this.compose(this.root, p.x, p.y, p.z, p.heading, 0, 0);
    const fx = Math.sin(p.heading);
    const fz = Math.cos(p.heading);
    for (let i = 0; i < k.heads.length; i++) {
      const h = this.v.copy(k.heads[i]).applyMatrix4(this.root);
      this.lights.glare(h.x, h.y, h.z, 0.3, 1, 0.9, 0.72, 0.14, fx, 0, fz, 1);
    }
    for (let i = 0; i < k.tails.length; i++) {
      const t = this.v.copy(k.tails[i]).applyMatrix4(this.root);
      this.lights.glare(t.x, t.y, t.z, 0.3, 1, 0.04, 0.07, 0.12, -fx, 0, -fz, 1);
    }
  }

  private updateLights(frame: RenderFrame, night: number): void {
    const p = this.still ? null : this.player;
    const hl = this.headlight;
    if (hl) {
      if (p) {
        const fx = Math.sin(p.heading);
        const fz = Math.cos(p.heading);
        hl.position.set(p.x + fx * p.kind.hz, p.y + 0.85, p.z + fz * p.kind.hz);
        hl.target.position.set(p.x + fx * (p.kind.hz + 18), p.y - 0.6, p.z + fz * (p.kind.hz + 18));
        hl.target.updateMatrixWorld();
        hl.intensity = 260 * night;
      } else hl.intensity = 0;
    }
    if (!this.sirenLights.length) return;
    this.sirenPick.length = 0;
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      if (this.still || !(c.agent as Agent).siren || c.dist > 80) continue;
      // keep the closest few, sorted, without allocating
      let j = this.sirenPick.length;
      while (j > 0 && this.sirenPick[j - 1].dist > c.dist) {
        this.sirenPick[j] = this.sirenPick[j - 1];
        j--;
      }
      this.sirenPick[j] = c;
      if (this.sirenPick.length > this.sirenLights.length) this.sirenPick.length = this.sirenLights.length;
    }
    const calm = this.uniforms.calm.value > 0.5;
    for (let i = 0; i < this.sirenLights.length; i++) {
      const l = this.sirenLights[i];
      const c = this.sirenPick[i];
      if (!c) {
        l.intensity = 0;
        continue;
      }
      const seed = hash1(c.id);
      const r = strobe(frame.time, seed, calm, 0);
      const b = strobe(frame.time, seed, calm, 1);
      l.color.setRGB(r, 0.04, b);
      l.position.set(c.x, c.y + 2.2, c.z);
      l.intensity = (r + b) * 24;
    }
  }

  /**
   * Write all instances. Call `lights.commit()` afterwards, once effects have added their own.
   */
  draw(
    frame: RenderFrame,
    frustum: Frustum,
    eye: Vector3,
    lod: number,
    reach: number,
    wheelReach: number,
    night: number,
    hazy: number,
    showroom = false,
  ): void {
    this.still = showroom;
    this.eye.copy(eye);
    this.uniforms.time.value = frame.time;
    for (const b of this.near.values()) b.begin();
    for (const b of this.far.values()) b.begin();
    for (const b of this.hero.values()) b.begin();
    for (const b of this.stand.values()) b.begin();
    for (const w of this.wheels) w.begin();
    for (const w of this.farWheels) w.begin();
    for (const w of this.heroWheels) w.begin();
    this.calipers?.begin();
    this.lights.begin();

    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i];
      const agent = p.agent as Agent;
      const car = agent.car;
      const isPlayer = agent === frame.sim.player;
      const dx = p.x - eye.x;
      const dz = p.z - eye.z;
      p.dist = Math.hypot(dx, dz);
      this.sphere.center.set(p.x, p.y + 0.8, p.z);
      this.sphere.radius = p.kind.hz + 1.5;
      // a car the lens is inside (cutscene cameras in traffic) is left out of the shot
      const swallowing =
        !isPlayer &&
        eye.y < p.y + p.kind.height + 0.6 &&
        Math.abs(dx * Math.sin(p.heading) + dz * Math.cos(p.heading)) < p.kind.hz + 0.9 &&
        Math.abs(dx * Math.cos(p.heading) - dz * Math.sin(p.heading)) < p.kind.hx + 0.7;
      p.visible = isPlayer || (!swallowing && p.dist < reach && frustum.intersectsSphere(this.sphere));
      p.near = isPlayer || p.dist < lod;
      const look = this.lookFor(p, frame);
      const paint = this.paintOf(p, frame, look);
      if (p.visible) {
        const batch = isPlayer
          ? this.nearBatch(this.hero, p.kind, look, this.heroMaterials, 1)
          : p.near
            ? this.nearBatch(this.near, p.kind, look, this.fleetMats, 48)
            : this.lodBatch(this.far, p.kind);
        this.compose(this.m, p.x, p.y, p.z, p.heading, p.pitch, p.roll);
        const o = batch.add(this.m);
        if (o >= 0) this.writeData(batch.data, o, p, look, paint);
        if (this.mirrored && p.near && !isPlayer) {
          const copy = this.lodBatch(this.stand, p.kind);
          const at = copy.add(this.m);
          if (at >= 0) this.writeData(copy.data, at, p, look, paint);
        }
        if (p.near) {
          const steer = this.still ? 0.32 : car.steer;
          const spin = this.still ? 0 : car.wheelSpin % (Math.PI * 2);
          const pools = isPlayer ? this.heroWheels : p.dist < wheelReach ? this.wheels : this.farWheels;
          this.addWheels(p, look, pools, steer, spin);
        }
      }
      // lights spill into view even when the car itself is just off screen
      if (p.visible || p.dist < 45) this.carLights(p, frame, look, night, hazy);
    }

    this.updateLights(frame, night);
    for (const b of this.near.values()) b.commit();
    for (const b of this.far.values()) b.commit();
    for (const b of this.hero.values()) b.commit();
    for (const b of this.stand.values()) {
      b.commit();
      for (const m of b.meshes) m.visible = false;
    }
    for (const w of this.wheels) w.commit();
    for (const w of this.farWheels) w.commit();
    for (const w of this.heroWheels) w.commit();
    this.calipers?.commit();
  }

  dispose(): void {
    for (const map of [this.near, this.far, this.hero, this.stand]) for (const b of map.values()) b.dispose(this.scene);
    for (const w of [...this.wheels, ...this.farWheels, ...this.heroWheels]) {
      this.scene.remove(w.mesh);
      w.dispose();
    }
    if (this.calipers) this.scene.remove(this.calipers.mesh);
    for (const m of [...this.fleetMats, ...this.heroMaterials, this.lodMat]) m.dispose();
    this.lights.dispose();
    if (this.headlight) this.scene.remove(this.headlight, this.headlight.target);
    for (const l of this.sirenLights) this.scene.remove(l);
  }
}
