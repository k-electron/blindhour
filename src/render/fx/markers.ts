/** Wayfinding in the world: light beacons, checkpoint gates, the course line and the signs round it. */

import {
  attribute,
  cameraPosition,
  float,
  fract,
  length,
  normalView,
  positionViewDirection,
  positionWorld,
  smoothstep,
  uniform,
} from 'three/tsl';
import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Matrix4,
  MeshBasicNodeMaterial,
  type Object3D,
  Quaternion,
  RingGeometry,
  Vector3,
} from 'three/webgpu';
import type { SceneExtras } from '../../contracts/render';
import type { EventRun } from '../../contracts/sim';
import type { GroundHit, World } from '../../contracts/world';
import { MatrixPool } from '../pool';
import { smooth } from '../util';
import { CourseLine } from './courseline';
import { Signs } from './signs';

type Marker = SceneExtras['markers'][number];

const KIND_COLOR: Record<Marker['kind'], number> = {
  event: 0x36e0ff,
  boss: 0xff2d3f,
  garage: 0x6dffa8,
  shop: 0xffb057,
  shard: 0xb9a6ff,
  billboard: 0xffd23f,
};

const colour = new Color();

function additive(): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  });
  m.fog = false;
  return m;
}

export class Markers {
  private readonly time = uniform(0);
  private readonly beam: MatrixPool;
  private readonly rings: MatrixPool;
  private readonly bars: MatrixPool;
  private readonly signs: Signs;
  private readonly line: CourseLine;
  private readonly hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, surface: 'asphalt', edge: -1 };
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler(0, 0, 0, 'YXZ');
  private readonly v = new Vector3();
  private readonly s = new Vector3();

  constructor(scene: Object3D) {
    const col = () => attribute('iCol', 'vec4');

    const beamGeo = new CylinderGeometry(1, 1, 1, 10, 1, true);
    beamGeo.translate(0, 0.5, 0);
    const bm = additive();
    bm.colorNode = col().xyz;
    const rim = normalView.dot(positionViewDirection).abs().pow(1.5);
    // fade out on approach so a beacon never fills the screen
    const far = smoothstep(float(8), float(45), length(positionWorld.sub(cameraPosition).xz));
    bm.opacityNode = rim
      .mul(col().w)
      .mul(far.mul(0.85).add(0.15))
      .mul(smoothstep(float(70), float(4), positionWorld.y.sub(attribute('iBase', 'float'))));
    this.beam = new MatrixPool(beamGeo, bm, 128, [
      ['iCol', 4],
      ['iBase', 1],
    ]);

    const ringGeo = new RingGeometry(0.82, 1, 40);
    ringGeo.rotateX(-Math.PI / 2);
    const rm = additive();
    rm.colorNode = col().xyz;
    rm.opacityNode = col().w.mul(fract(this.time.mul(0.6)).mul(0.25).add(0.75));
    rm.polygonOffset = true;
    rm.polygonOffsetFactor = -4;
    this.rings = new MatrixPool(ringGeo, rm, 128, [['iCol', 4]]);

    const barGeo = new BoxGeometry(1, 1, 1);
    const gm = additive();
    gm.colorNode = col().xyz;
    gm.opacityNode = col().w.mul(
      fract(positionWorld.y.mul(0.9).sub(this.time.mul(1.6)))
        .mul(0.35)
        .add(0.65),
    );
    this.bars = new MatrixPool(barGeo, gm, 96, [['iCol', 4]]);

    for (const p of [this.beam, this.rings, this.bars]) {
      p.mesh.renderOrder = 5;
      scene.add(p.mesh);
    }
    this.line = new CourseLine(scene, this.time);
    this.signs = new Signs(scene, this.time);
  }

  private put(
    pool: MatrixPool,
    x: number,
    y: number,
    z: number,
    pitch: number,
    heading: number,
    sx: number,
    sy: number,
    sz: number,
    hex: number,
    alpha: number,
  ): number {
    this.e.set(pitch, heading, 0);
    this.q.setFromEuler(this.e);
    const o = pool.add(this.m.compose(this.v.set(x, y, z), this.q, this.s.set(sx, sy, sz)));
    if (o < 0) return o;
    colour.setHex(hex);
    const a = pool.data!.array;
    a[o] = colour.r;
    a[o + 1] = colour.g;
    a[o + 2] = colour.b;
    a[o + 3] = alpha;
    return o;
  }

  private groundAt(world: World, x: number, z: number, hint: number): number {
    return world.ground(x, z, hint, this.hit).y;
  }

  private beacon(x: number, y: number, z: number, hex: number, r: number, alpha: number): void {
    const o = this.put(this.beam, x, y, z, 0, 0, r, 70, r, hex, alpha);
    if (o >= 0) this.beam.data!.array[o + 4] = y;
  }

  private gate(run: EventRun, index: number, world: World, alpha: number): void {
    const c = run.checkpoints[index];
    if (!c) return;
    const last =
      index === run.checkpoints.length - 1 && (!run.route.closed || (run.racers[0]?.lap ?? 1) >= run.def.laps);
    const hex = last ? 0xffffff : 0x36e0ff;
    const hw = c.width / 2 + 0.3;
    const rx = -Math.cos(c.heading);
    const rz = Math.sin(c.heading);
    for (const side of [-1, 1]) {
      const x = c.x + rx * hw * side;
      const z = c.z + rz * hw * side;
      const y = this.groundAt(world, x, z, c.y + 2);
      this.put(this.bars, x, y + 2.6, z, 0, c.heading, last ? 0.45 : 0.22, 5.2, last ? 0.45 : 0.22, hex, alpha);
      this.beacon(x, y, z, hex, last ? 0.6 : 0.25, alpha * (last ? 0.35 : 0.16));
    }
    // the finish flies the chequers, overhead and across the road, however far off it still is
    if (last) this.signs.chequer(c.x, c.y + 6.35, c.z, c.heading, hw * 2, 1.7, 0.2);
    // two chords and the struts between them: an arch, not a stray wire
    this.put(this.bars, c.x, c.y + 5.35, c.z, 0, c.heading, hw * 2, 0.34, 0.2, hex, alpha);
    this.put(this.bars, c.x, c.y + 4.55, c.z, 0, c.heading, hw * 2, 0.1, 0.12, hex, alpha * 0.7);
    for (let i = -3; i <= 3; i++) {
      const d = (i / 3.5) * hw;
      this.put(this.bars, c.x + rx * d, c.y + 4.95, c.z + rz * d, 0, c.heading, 0.09, 0.8, 0.09, hex, alpha * 0.7);
    }
    // the line on the road, in pieces that follow the camber
    const dashes = Math.round((hw * 2) / 1.5);
    const step = (hw * 2) / dashes;
    for (let i = 0; i < dashes; i++) {
      const d = -hw + step * (i + 0.5);
      const x = c.x + rx * d;
      const z = c.z + rz * d;
      const y = this.groundAt(world, x, z, c.y + 2);
      if (last) this.signs.chequer(x, y + 0.08, z, c.heading, step, 0.03, 2.1);
      else this.put(this.bars, x, y + 0.07, z, 0, c.heading, step * 0.72, 0.02, 0.85, hex, alpha * 0.75);
    }
  }

  update(
    time: number,
    world: World,
    run: EventRun | null,
    px: number,
    py: number,
    pz: number,
    speed: number,
    list: SceneExtras['markers'],
    gps: readonly number[],
  ): void {
    this.time.value = time;
    this.beam.begin();
    this.rings.begin();
    this.bars.begin();
    this.signs.begin();
    this.line.begin();
    if (run && run.phase !== 'done') {
      // escape and outlaw runs have no fixed route: nothing to point at
      if (run.def.type !== 'escape' && run.def.type !== 'outlaw') {
        const lap = run.racers[0]?.lap ?? 1;
        const nc = run.nextCheckpoint;
        if (nc < run.checkpoints.length) this.gate(run, nc, world, 0.85);
        const after = run.route.closed ? (nc + 1) % Math.max(1, run.checkpoints.length) : nc + 1;
        if (after !== nc) this.gate(run, after, world, 0.18);
        this.signs.update(run, world, px, pz, lap);
        const { pts, closed, length } = run.route;
        this.line.course(pts, closed, length, run.routeS, lap >= run.def.laps, speed, world);
      }
    } else {
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        const d = Math.hypot(m.x - px, m.z - pz);
        if (d > 900) continue;
        const hex = KIND_COLOR[m.kind];
        const y = m.y;
        const big = m.kind === 'boss';
        this.beacon(m.x, y, m.z, hex, big ? 0.9 : 0.45, (big ? 0.55 : 0.34) * (1 - smooth(600, 900, d)));
        if (d < 140) {
          const r = big ? 4 : 2.6;
          this.put(this.rings, m.x, y + 0.08, m.z, 0, 0, r, 1, r, hex, 0.55);
        }
      }
      if (gps.length >= 4) this.line.gps(gps, py, speed, world);
    }
    this.beam.commit();
    this.rings.commit();
    this.bars.commit();
    this.signs.commit();
    this.line.commit();
  }

  dispose(): void {
    for (const p of [this.beam, this.rings, this.bars]) p.dispose();
    this.signs.dispose();
    this.line.dispose();
  }
}
