/** Wayfinding in the world: light beacons, checkpoint gates and road chevrons that say "go here, slow here". */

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
  BufferAttribute,
  BufferGeometry,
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
import { clamp, smooth } from '../util';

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

function arrowGeometry(): BufferGeometry {
  // A chevron pointing +Z, 2.2 m wide.
  const p = [-1.1, 0, -0.6, 0, 0, 0.35, 0, 0, 0.9, -1.1, 0, -0.05, 1.1, 0, -0.6, 1.1, 0, -0.05];
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setIndex([0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2]);
  g.computeVertexNormals();
  return g;
}

export class Markers {
  private readonly time = uniform(0);
  private readonly beam: MatrixPool;
  private readonly rings: MatrixPool;
  private readonly bars: MatrixPool;
  private readonly arrows: MatrixPool;
  private readonly hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, surface: 'asphalt', edge: -1 };
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler(0, 0, 0, 'YXZ');
  private readonly v = new Vector3();
  private readonly s = new Vector3();
  /** Index of the route sample nearest the player, carried between frames. */
  private at = 0;
  private routeRef: unknown = null;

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

    const am = additive();
    am.colorNode = col().xyz;
    am.opacityNode = col().w;
    am.polygonOffset = true;
    am.polygonOffsetFactor = -5;
    am.polygonOffsetUnits = -10;
    this.arrows = new MatrixPool(arrowGeometry(), am, 48, [['iCol', 4]]);

    for (const p of [this.beam, this.rings, this.bars, this.arrows]) {
      p.mesh.renderOrder = 5;
      scene.add(p.mesh);
    }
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
    const last = index === run.checkpoints.length - 1 && (!run.route.closed || run.racers[0]?.lap === run.def.laps);
    const hex = last ? 0xffffff : 0x36e0ff;
    const hw = c.width / 2 + 0.3;
    const rx = -Math.cos(c.heading);
    const rz = Math.sin(c.heading);
    for (const side of [-1, 1]) {
      const x = c.x + rx * hw * side;
      const z = c.z + rz * hw * side;
      const y = this.groundAt(world, x, z, c.y + 2);
      this.put(this.bars, x, y + 2.6, z, 0, c.heading, 0.22, 5.2, 0.22, hex, alpha);
      this.beacon(x, y, z, hex, 0.35, alpha * 0.35);
    }
    // two chords and the struts between them: an arch, not a stray wire
    this.put(this.bars, c.x, c.y + 5.35, c.z, 0, c.heading, hw * 2, 0.34, 0.2, hex, alpha);
    this.put(this.bars, c.x, c.y + 4.55, c.z, 0, c.heading, hw * 2, 0.1, 0.12, hex, alpha * 0.7);
    for (let i = -3; i <= 3; i++) {
      const d = (i / 3.5) * hw;
      this.put(this.bars, c.x + rx * d, c.y + 4.95, c.z + rz * d, 0, c.heading, 0.09, 0.8, 0.09, hex, alpha * 0.7);
    }
    // the line on the road, in dashes that follow the camber
    const dashes = 11;
    const step = (hw * 2) / dashes;
    for (let i = 0; i < dashes; i++) {
      const d = -hw + step * (i + 0.5);
      const x = c.x + rx * d;
      const z = c.z + rz * d;
      const y = this.groundAt(world, x, z, c.y + 2);
      this.put(this.bars, x, y + 0.07, z, 0, c.heading, step * 0.72, 0.02, 0.85, hex, alpha * 0.75);
    }
  }

  /** Chevrons along a polyline: stride 3 (route) or 2 (gps). Colour warns when the bend ahead needs braking. */
  private chevrons(
    pts: Float32Array | readonly number[],
    stride: 2 | 3,
    closed: boolean,
    px: number,
    py: number,
    pz: number,
    speed: number,
    world: World,
    time: number,
  ): void {
    const n = Math.floor(pts.length / stride);
    if (n < 2) return;
    const zi = stride - 1;
    if (pts !== this.routeRef) {
      this.routeRef = pts;
      this.at = -1;
    }
    let best = 1e18;
    let bi = 0;
    const from = this.at < 0 ? 0 : this.at - 30;
    const to = this.at < 0 ? n : this.at + 60;
    for (let k = from; k < to; k++) {
      const i = closed ? ((k % n) + n) % n : clamp(k, 0, n - 1);
      const d = (pts[i * stride] - px) ** 2 + (pts[i * stride + zi] - pz) ** 2;
      if (d < best) {
        best = d;
        bi = i;
      }
    }
    if (best > 80 * 80) {
      this.at = -1;
      return;
    }
    this.at = bi;
    let travelled = 0;
    let nextAt = 9;
    let i = bi;
    let placed = 0;
    let y = py;
    for (let k = 0; k < 120 && placed < 16; k++) {
      let j = i + 1;
      if (j >= n) {
        if (!closed) break;
        j = 0;
      }
      const ax = pts[i * stride];
      const az = pts[i * stride + zi];
      const dx = pts[j * stride] - ax;
      const dz = pts[j * stride + zi] - az;
      const seg = Math.hypot(dx, dz);
      while (seg > 0 && travelled + seg >= nextAt && placed < 16) {
        const t = (nextAt - travelled) / seg;
        const x = ax + dx * t;
        const z = az + dz * t;
        const h = Math.atan2(dx, dz);
        // bend over the next ~30 m sets the safe speed
        let m = j;
        let ahead = 0;
        let turn = 0;
        let prev = h;
        for (let s = 0; s < 8 && ahead < 34; s++) {
          let q = m + 1;
          if (q >= n) {
            if (!closed) break;
            q = 0;
          }
          const ex = pts[q * stride] - pts[m * stride];
          const ez = pts[q * stride + zi] - pts[m * stride + zi];
          const l = Math.hypot(ex, ez);
          if (l > 0) {
            const hh = Math.atan2(ex, ez);
            let dh = Math.abs(hh - prev) % (Math.PI * 2);
            if (dh > Math.PI) dh = Math.PI * 2 - dh;
            turn += dh;
            prev = hh;
            ahead += l;
          }
          m = q;
        }
        const safe = turn > 0.12 ? Math.sqrt((13 * Math.max(ahead, 8)) / turn) : 120;
        const over = speed - safe;
        const hex = over > 9 ? 0xff2d3f : over > 1 ? 0xffb057 : 0x36e0ff;
        const gy = this.groundAt(world, x, z, y + 3);
        const pitch = -Math.atan2(gy - y, 6);
        y = gy;
        const fade = smooth(7, 16, nextAt) * (1 - smooth(70, 96, nextAt));
        const flow = 0.75 + 0.25 * Math.sin(nextAt * 0.35 - time * 6);
        this.put(this.arrows, x, gy + 0.07, z, pitch, h, 1, 1, 1, hex, 0.5 * fade * flow);
        placed++;
        nextAt += 6;
      }
      travelled += seg;
      i = j;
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
    this.arrows.begin();
    if (run && run.phase !== 'done') {
      const nc = run.nextCheckpoint;
      if (nc < run.checkpoints.length) this.gate(run, nc, world, 0.85);
      const after = run.route.closed ? (nc + 1) % Math.max(1, run.checkpoints.length) : nc + 1;
      if (after !== nc) this.gate(run, after, world, 0.18);
      this.chevrons(run.route.pts, 3, run.route.closed, px, py, pz, speed, world, time);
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
      if (gps.length >= 4) this.chevrons(gps, 2, false, px, py, pz, speed, world, time);
    }
    this.beam.commit();
    this.rings.commit();
    this.bars.commit();
    this.arrows.commit();
  }

  dispose(): void {
    for (const p of [this.beam, this.rings, this.bars, this.arrows]) p.dispose();
  }
}
