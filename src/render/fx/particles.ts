/** CPU-simulated, GPU-drawn billboards: smoke and spray (alpha) and sparks, flames, embers (additive). */

import {
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cos,
  dot,
  float,
  length,
  max,
  mix,
  normalize,
  positionGeometry,
  sin,
  smoothstep,
  texture,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { AdditiveBlending, type DataTexture, MeshBasicNodeMaterial, NormalBlending, type Object3D } from 'three/webgpu';
import { QuadPool } from '../pool';

const STRIDE = 21;
// x y z vx | vy vz life max | size grow r g | b a rot spin | drag grav stretch floor | ground

function material(additive: boolean, map: DataTexture): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: additive ? AdditiveBlending : NormalBlending,
  });
  const p = attribute('iPos', 'vec4');
  const col = attribute('iCol', 'vec4');
  const vel = attribute('iVel', 'vec4');
  const view = cameraViewMatrix.mul(vec4(p.xyz, 1));
  const quad = positionGeometry.xy;
  const vv = cameraViewMatrix.mul(vec4(vel.xyz, 0)).xy;
  const rot = vec2(cos(vel.w), sin(vel.w));
  const turned = vec2(quad.x.mul(rot.x).sub(quad.y.mul(rot.y)), quad.x.mul(rot.y).add(quad.y.mul(rot.x)));
  const axis = normalize(vv.add(vec2(0, 1e-4)));
  const side = vec2(axis.y.negate(), axis.x);
  // velocity-aligned streak when the particle has speed (sparks); rotated square otherwise
  const streak = axis.mul(quad.y.mul(length(vel.xyz).mul(0.035).add(p.w))).add(side.mul(quad.x.mul(p.w)));
  const offset = additive
    ? mix(turned.mul(p.w), streak, smoothstep(float(0.5), float(2), length(vv)))
    : turned.mul(p.w);
  mat.vertexNode = cameraProjectionMatrix.mul(view.add(vec4(offset, 0, 0)));
  // height of this corner above the road, so puffs melt into it instead of being sliced by it
  const up = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xy;
  const height = varying(p.y.add(dot(offset, up)).sub(attribute('iGround', 'float')));
  // fade puffs that are about to fill the lens
  const lens = smoothstep(float(0.8), float(3.5), view.z.negate());
  if (additive) {
    const r = length(uv().sub(0.5).mul(2));
    const a = max(float(1).sub(r), 0).pow(1.6);
    mat.colorNode = col.xyz.mul(a.mul(1.4).add(0.3));
    mat.opacityNode = a.mul(col.w);
  } else {
    const t = texture(map, uv());
    mat.colorNode = col.xyz.mul(t.x.mul(0.9).add(0.45)).add(vec3(0.02).mul(uv().y));
    mat.opacityNode = t.w
      .mul(col.w)
      .mul(lens)
      .mul(smoothstep(float(-0.02), float(0.5), height));
  }
  mat.fog = false;
  return mat;
}

export class Particles {
  private readonly d: Float32Array;
  private readonly pool: QuadPool;
  private next = 0;
  private readonly capacity: number;

  constructor(scene: Object3D, capacity: number, additive: boolean, map: DataTexture) {
    this.capacity = capacity;
    this.d = new Float32Array(capacity * STRIDE);
    this.pool = new QuadPool(
      capacity,
      [
        ['iPos', 4],
        ['iCol', 4],
        ['iVel', 4],
        ['iGround', 1],
      ],
      material(additive, map),
    );
    this.pool.mesh.renderOrder = additive ? 7 : 6;
    scene.add(this.pool.mesh);
  }

  /** Overwrites the oldest slot when full. `stretch` 1 aligns the sprite to its velocity. */
  spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    grow: number,
    r: number,
    g: number,
    b: number,
    a: number,
    drag: number,
    grav: number,
    stretch = 0,
    floor = -1e9,
    spin = 0,
  ): void {
    const d = this.d;
    const o = this.next * STRIDE;
    this.next = (this.next + 1) % this.capacity;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = vx;
    d[o + 4] = vy;
    d[o + 5] = vz;
    d[o + 6] = life;
    d[o + 7] = life;
    d[o + 8] = size;
    d[o + 9] = grow;
    d[o + 10] = r;
    d[o + 11] = g;
    d[o + 12] = b;
    d[o + 13] = a;
    d[o + 14] = (x * 13.7 + z * 7.1 + this.next) % 6.283;
    d[o + 15] = spin;
    d[o + 16] = drag;
    d[o + 17] = grav;
    d[o + 18] = stretch;
    d[o + 19] = floor;
    d[o + 20] = floor > -1e8 ? floor : y - 0.2;
  }

  update(dt: number): void {
    const d = this.d;
    const pool = this.pool;
    const out = pool.data.array;
    pool.begin();
    for (let i = 0; i < this.capacity; i++) {
      const o = i * STRIDE;
      if (d[o + 6] <= 0) continue;
      d[o + 6] -= dt;
      if (d[o + 6] <= 0) continue;
      const k = Math.exp(-d[o + 16] * dt);
      d[o + 3] *= k;
      d[o + 4] = d[o + 4] * k - d[o + 17] * dt;
      d[o + 5] *= k;
      d[o] += d[o + 3] * dt;
      d[o + 1] += d[o + 4] * dt;
      d[o + 2] += d[o + 5] * dt;
      if (d[o + 1] < d[o + 19]) {
        d[o + 1] = d[o + 19];
        d[o + 4] = Math.abs(d[o + 4]) * 0.35;
      }
      d[o + 14] += d[o + 15] * dt;
      const age = 1 - d[o + 6] / d[o + 7];
      const fade = Math.min(1, age * 9) * (1 - age) ** 1.4;
      const q = pool.alloc();
      if (q < 0) break;
      out[q] = d[o];
      out[q + 1] = d[o + 1];
      out[q + 2] = d[o + 2];
      out[q + 3] = d[o + 8] + d[o + 9] * Math.sqrt(age);
      out[q + 4] = d[o + 10];
      out[q + 5] = d[o + 11];
      out[q + 6] = d[o + 12];
      out[q + 7] = d[o + 13] * fade;
      const s = d[o + 18];
      out[q + 8] = d[o + 3] * s;
      out[q + 9] = d[o + 4] * s;
      out[q + 10] = d[o + 5] * s;
      out[q + 11] = d[o + 14];
      out[q + 12] = d[o + 20];
    }
    pool.commit();
  }

  clear(): void {
    this.d.fill(0);
  }

  dispose(): void {
    this.pool.dispose();
  }
}
