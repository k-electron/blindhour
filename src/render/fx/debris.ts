/** Loose matter: impact shards, leaves and paper stirred by traffic, and nitro flames. */

import { attribute, float, mix, normalView, positionViewDirection, smoothstep, uniform, uv, vec3 } from 'three/tsl';
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Euler,
  Matrix4,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  type Object3D,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { MatrixPool } from '../pool';
import { rand, randRange } from '../util';

const STRIDE = 16;
// x y z vx | vy vz rx ry | wx wy life size | floor r g b

interface Bits {
  d: Float32Array;
  pool: MatrixPool;
  next: number;
  n: number;
}

export class Debris {
  private readonly shards: Bits;
  private readonly litter: Bits;
  private readonly flames: MatrixPool;
  private readonly flameTime = uniform(0);
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly v = new Vector3();
  private readonly s = new Vector3();

  constructor(scene: Object3D) {
    const make = (mat: MeshStandardNodeMaterial, geo: BufferGeometry, n: number): Bits => {
      const pool = new MatrixPool(geo, mat, n, [['iCol', 3]]);
      scene.add(pool.mesh);
      return { d: new Float32Array(n * STRIDE), pool, next: 0, n };
    };
    const sm = new MeshStandardNodeMaterial();
    sm.colorNode = attribute('iCol', 'vec3');
    sm.roughnessNode = float(0.45);
    sm.metalnessNode = float(0.4);
    this.shards = make(sm, new BoxGeometry(1, 0.35, 0.7), 160);
    const lm = new MeshStandardNodeMaterial({ side: DoubleSide });
    lm.colorNode = attribute('iCol', 'vec3');
    lm.roughnessNode = float(0.9);
    lm.emissiveNode = attribute('iCol', 'vec3').mul(0.06);
    this.litter = make(lm, new PlaneGeometry(1, 0.75), 90);

    // flame: tapered open tube along -Z
    const seg = 10;
    const pos: number[] = [];
    const nor: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    const rings = [
      [0, 0.55],
      [0.18, 1],
      [0.55, 0.6],
      [1, 0.02],
    ];
    for (const [t, r] of rings) {
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        pos.push(Math.cos(a) * r, Math.sin(a) * r, -t);
        nor.push(Math.cos(a), Math.sin(a), 0);
        uvs.push(i / seg, t);
      }
    }
    for (let j = 0; j < rings.length - 1; j++) {
      for (let i = 0; i < seg; i++) {
        const a = j * (seg + 1) + i;
        const b = a + seg + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    const fg = new BufferGeometry();
    fg.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    fg.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
    fg.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
    fg.setIndex(idx);
    const fm = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      blending: AdditiveBlending,
    });
    const t = uv().y;
    const core = mix(vec3(1.2, 2.2, 6), vec3(2.2, 0.5, 3.4), smoothstep(float(0.15), float(0.6), t));
    fm.colorNode = mix(core, vec3(4, 0.9, 0.2), smoothstep(float(0.55), float(0.95), t));
    const lick = t.mul(17).sub(this.flameTime.mul(38)).add(uv().x.mul(19)).sin().mul(0.25).add(0.75);
    fm.opacityNode = float(1).sub(t).mul(lick).mul(normalView.dot(positionViewDirection).abs().pow(0.8));
    fm.fog = false;
    this.flames = new MatrixPool(fg, fm, 32);
    this.flames.mesh.renderOrder = 8;
    scene.add(this.flames.mesh);
  }

  private emit(
    b: Bits,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    floor: number,
    r: number,
    g: number,
    bl: number,
  ): void {
    const o = b.next * STRIDE;
    b.next = (b.next + 1) % b.n;
    const d = b.d;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = vx;
    d[o + 4] = vy;
    d[o + 5] = vz;
    d[o + 6] = rand() * 6.28;
    d[o + 7] = rand() * 6.28;
    d[o + 8] = randRange(-9, 9);
    d[o + 9] = randRange(-9, 9);
    d[o + 10] = life;
    d[o + 11] = size;
    d[o + 12] = floor;
    d[o + 13] = r;
    d[o + 14] = g;
    d[o + 15] = bl;
  }

  /** Shards of paint and glass thrown from a hit. */
  burst(
    x: number,
    y: number,
    z: number,
    vx: number,
    vz: number,
    count: number,
    floor: number,
    hex: [number, number, number],
  ): void {
    for (let i = 0; i < count; i++) {
      const glass = i % 3 === 0;
      this.emit(
        this.shards,
        x,
        y + 0.3,
        z,
        vx * randRange(0.3, 0.8) + randRange(-4, 4),
        randRange(1.5, 6),
        vz * randRange(0.3, 0.8) + randRange(-4, 4),
        randRange(1.5, 3.5),
        randRange(0.04, 0.14),
        floor,
        glass ? 0.3 : hex[0],
        glass ? 0.45 : hex[1],
        glass ? 0.55 : hex[2],
      );
    }
  }

  leaf(x: number, y: number, z: number, floor: number): void {
    const paper = rand() < 0.3;
    this.emit(
      this.litter,
      x,
      y,
      z,
      randRange(-0.5, 0.9),
      randRange(-0.1, 0.4),
      randRange(-0.6, 0.6),
      randRange(5, 9),
      paper ? randRange(0.16, 0.3) : randRange(0.07, 0.13),
      floor,
      paper ? 0.55 : randRange(0.16, 0.35),
      paper ? 0.55 : randRange(0.07, 0.14),
      paper ? 0.58 : 0.02,
    );
  }

  /** Cars stir up what lies near them. */
  disturb(x: number, z: number, vx: number, vz: number, speed: number): void {
    if (speed < 8) return;
    const d = this.litter.d;
    for (let i = 0; i < this.litter.n; i++) {
      const o = i * STRIDE;
      if (d[o + 10] <= 0) continue;
      const dx = d[o] - x;
      const dz = d[o + 2] - z;
      const r2 = dx * dx + dz * dz;
      if (r2 > 9 || d[o + 1] > d[o + 12] + 0.5) continue;
      d[o + 3] = vx * 0.3 + dx * 1.5;
      d[o + 4] = Math.min(4, speed * 0.09);
      d[o + 5] = vz * 0.3 + dz * 1.5;
    }
  }

  private step(b: Bits, dt: number, gravity: number, drag: number): void {
    const d = b.d;
    const pool = b.pool;
    pool.begin();
    const k = Math.exp(-drag * dt);
    for (let i = 0; i < b.n; i++) {
      const o = i * STRIDE;
      if (d[o + 10] <= 0) continue;
      d[o + 10] -= dt;
      d[o + 3] *= k;
      d[o + 4] = d[o + 4] * k - gravity * dt;
      d[o + 5] *= k;
      d[o] += d[o + 3] * dt;
      d[o + 1] += d[o + 4] * dt;
      d[o + 2] += d[o + 5] * dt;
      const floor = d[o + 12] + 0.02;
      if (d[o + 1] <= floor) {
        d[o + 1] = floor;
        d[o + 4] *= -0.35;
        d[o + 3] *= 0.8;
        d[o + 5] *= 0.8;
        d[o + 8] *= 0.6;
        d[o + 9] *= 0.6;
        if (Math.abs(d[o + 4]) < 0.6) {
          d[o + 4] = 0;
          d[o + 6] = -Math.PI / 2;
          d[o + 8] = d[o + 9] = 0;
        }
      }
      d[o + 6] += d[o + 8] * dt;
      d[o + 7] += d[o + 9] * dt;
      const size = d[o + 11] * Math.min(1, d[o + 10] * 2);
      this.e.set(d[o + 6], d[o + 7], 0);
      this.q.setFromEuler(this.e);
      const at = pool.add(this.m.compose(this.v.set(d[o], d[o + 1], d[o + 2]), this.q, this.s.set(size, size, size)));
      if (at < 0) break;
      const a = pool.data!.array;
      a[at] = d[o + 13];
      a[at + 1] = d[o + 14];
      a[at + 2] = d[o + 15];
    }
    pool.commit();
  }

  beginFlames(): void {
    this.flames.begin();
  }

  /** Matrix places a unit flame whose tail points -Z. */
  flame(m: Matrix4): void {
    this.flames.add(m);
  }

  update(dt: number, time: number): void {
    this.flameTime.value = time % 100;
    this.step(this.shards, dt, 9.8, 0.3);
    this.step(this.litter, dt, 0.9, 1.2);
    this.flames.commit();
  }

  dispose(): void {
    this.shards.pool.dispose();
    this.litter.pool.dispose();
    this.flames.dispose();
  }
}
