/** Rain streaks and ground splashes, animated entirely in the vertex shader around the camera. */

import {
  abs,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cross,
  float,
  fract,
  length,
  max,
  mod,
  normalize,
  positionGeometry,
  smoothstep,
  uniform,
  uv,
  vec3,
  vec4,
} from 'three/tsl';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  MeshBasicNodeMaterial,
  type Object3D,
  Vector3,
} from 'three/webgpu';
import { QuadPool } from '../pool';
import { rand } from '../util';

const BOX = new Vector3(44, 22, 44);

function strip(): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
  g.setIndex([0, 1, 2, 1, 3, 2]);
  return g;
}

export class Rain {
  readonly uniforms = {
    time: uniform(0),
    amount: uniform(0),
    /** camera velocity, for relative streak direction */
    camVel: uniform(new Vector3()),
    center: uniform(new Vector3()),
    groundY: uniform(0),
    tint: uniform(new Vector3(0.55, 0.6, 0.75)),
  };
  private readonly streaks: QuadPool;
  private readonly splashes: QuadPool;
  private readonly max: number;
  private readonly maxSplash: number;

  constructor(scene: Object3D, density: number) {
    const u = this.uniforms;
    this.max = Math.round(5200 * density);
    this.maxSplash = Math.round(520 * density);

    const sm = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
    const seed = attribute('iSeed', 'vec4');
    const size = vec3(BOX.x, BOX.y, BOX.z);
    const vel = vec3(2.2, seed.w.mul(6).add(21).negate(), 1.1);
    const world = seed.xyz.mul(size).add(vel.mul(u.time));
    const corner = cameraPosition.sub(size.mul(vec3(0.5, 0.35, 0.5)));
    const head = mod(world.sub(corner), size).add(corner);
    const rel = vel.sub(u.camVel.mul(0.55));
    const axis = normalize(rel);
    const len = length(rel).mul(0.021).min(1.5);
    const side = normalize(cross(axis, head.sub(cameraPosition)));
    const world2 = head.sub(axis.mul(positionGeometry.y.mul(len))).add(side.mul(positionGeometry.x.mul(0.014)));
    sm.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(world2, 1)));
    const nearFade = smoothstep(float(0.8), float(4), length(head.sub(cameraPosition)));
    sm.colorNode = u.tint;
    sm.opacityNode = float(1)
      .sub(uv().y)
      .mul(float(1).sub(abs(uv().x.sub(0.5)).mul(2)))
      .mul(nearFade)
      .mul(u.amount.mul(0.42));
    sm.fog = false;
    this.streaks = new QuadPool(this.max, [['iSeed', 4]], sm, strip());

    const rm = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
    const s2 = attribute('iSeed', 'vec4');
    const phase = fract(u.time.mul(2.6).add(s2.w));
    const cyc = u.time.mul(2.6).add(s2.w).floor();
    const jitter = fract(s2.xz.add(cyc.mul(vec3(0.618, 0, 0.414).xz)));
    const span = float(30);
    const xz = mod(jitter.mul(span).sub(u.center.xz), span).add(u.center.xz).sub(span.mul(0.5));
    const r = phase.mul(0.17).add(0.025);
    const q = positionGeometry.xy.mul(r.mul(2));
    const wp = vec3(xz.x.add(q.x), u.groundY.add(0.03), xz.y.add(q.y));
    rm.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(wp, 1)));
    const d = length(uv().sub(0.5).mul(2));
    const ring = max(float(1).sub(abs(d.sub(0.75)).mul(5)), 0);
    rm.colorNode = u.tint;
    rm.opacityNode = ring.mul(float(1).sub(phase)).mul(u.amount.mul(0.45));
    rm.fog = false;
    this.splashes = new QuadPool(this.maxSplash, [['iSeed', 4]], rm);

    for (const [pool, n] of [
      [this.streaks, this.max],
      [this.splashes, this.maxSplash],
    ] as const) {
      pool.begin();
      for (let i = 0; i < n; i++) {
        const o = pool.alloc();
        for (let k = 0; k < 4; k++) pool.data.array[o + k] = rand();
      }
      pool.commit();
      pool.mesh.renderOrder = 10;
      pool.mesh.visible = false;
      scene.add(pool.mesh);
    }
  }

  update(time: number, amount: number, camVel: Vector3, cx: number, groundY: number, cz: number): void {
    const u = this.uniforms;
    u.time.value = time % 600;
    u.amount.value = amount;
    u.camVel.value.copy(camVel);
    u.center.value.set(cx, groundY, cz);
    u.groundY.value = groundY;
    this.show(true);
    if (amount <= 0.02) return;
    this.streaks.geometry.instanceCount = Math.round(this.max * Math.min(1, amount));
    this.splashes.geometry.instanceCount = Math.round(this.maxSplash * Math.min(1, amount));
  }

  /** Draw the rain, if there is any, or leave it out of this pass. */
  show(visible: boolean): void {
    this.streaks.mesh.visible = this.splashes.mesh.visible = visible && this.uniforms.amount.value > 0.02;
  }

  dispose(): void {
    this.streaks.dispose();
    this.splashes.dispose();
  }
}
