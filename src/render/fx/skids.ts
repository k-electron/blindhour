/** Rubber laid on the road: a ring buffer of quads that fade with age. */

import { attribute, float, smoothstep, uniform, vec3 } from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Mesh,
  MeshBasicNodeMaterial,
  type Object3D,
  Sphere,
  Vector3,
} from 'three/webgpu';

const QUADS = 1600;

interface Trail {
  x: number;
  y: number;
  z: number;
  lx: number;
  lz: number;
  alpha: number;
  live: boolean;
}

export class Skids {
  private readonly pos = new Float32Array(QUADS * 4 * 3);
  private readonly info = new Float32Array(QUADS * 4 * 2);
  private readonly posAttr: BufferAttribute;
  private readonly infoAttr: BufferAttribute;
  private readonly mesh: Mesh;
  private readonly now = uniform(0);
  private readonly trails = new Map<number, Trail>();
  private next = 0;
  private dirtyFrom = -1;
  private dirtyTo = -1;

  constructor(scene: Object3D) {
    const g = new BufferGeometry();
    this.posAttr = new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage) as BufferAttribute;
    this.infoAttr = new BufferAttribute(this.info, 2).setUsage(DynamicDrawUsage) as BufferAttribute;
    g.setAttribute('position', this.posAttr);
    g.setAttribute('skid', this.infoAttr);
    const idx = new Uint16Array(QUADS * 6);
    for (let i = 0; i < QUADS; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2], i * 6);
    g.setIndex(new BufferAttribute(idx, 1));
    g.boundingSphere = new Sphere(new Vector3(), 1e7);
    const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: 2 });
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -1;
    mat.polygonOffsetUnits = -2;
    const skid = attribute('skid', 'vec2');
    mat.colorNode = vec3(0.006, 0.005, 0.006);
    mat.opacityNode = skid.x.mul(smoothstep(float(30), float(14), this.now.sub(skid.y)));
    this.mesh = new Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0;
    scene.add(this.mesh);
  }

  /** Extend the trail `key` to (x,y,z). (lx,lz) is the unit vector across the tyre. */
  lay(key: number, x: number, y: number, z: number, lx: number, lz: number, alpha: number, time: number): void {
    let t = this.trails.get(key);
    if (!t) {
      t = { x, y, z, lx, lz, alpha, live: false };
      this.trails.set(key, t);
    }
    const d = t.live ? Math.hypot(x - t.x, z - t.z) : 0;
    if (t.live && d < 0.35) return;
    if (t.live && d < 4) {
      const q = this.next;
      this.next = (this.next + 1) % QUADS;
      const w = 0.14;
      const p = q * 12;
      const yo = 0.022;
      this.pos.set(
        [
          t.x - t.lx * w,
          t.y + yo,
          t.z - t.lz * w,
          t.x + t.lx * w,
          t.y + yo,
          t.z + t.lz * w,
          x - lx * w,
          y + yo,
          z - lz * w,
          x + lx * w,
          y + yo,
          z + lz * w,
        ],
        p,
      );
      for (let i = 0; i < 4; i++) {
        this.info[q * 8 + i * 2] = i < 2 ? t.alpha : alpha;
        this.info[q * 8 + i * 2 + 1] = time;
      }
      if (this.dirtyFrom < 0) this.dirtyFrom = q;
      else if (q < this.dirtyFrom) {
        // wrapped: upload everything this frame
        this.dirtyFrom = 0;
        this.dirtyTo = QUADS - 1;
      }
      this.dirtyTo = Math.max(this.dirtyTo, q);
    }
    t.x = x;
    t.y = y;
    t.z = z;
    t.lx = lx;
    t.lz = lz;
    t.alpha = alpha;
    t.live = true;
  }

  lift(key: number): void {
    const t = this.trails.get(key);
    if (t) t.live = false;
  }

  update(time: number): void {
    this.now.value = time;
    if (this.dirtyFrom < 0) return;
    const n = this.dirtyTo - this.dirtyFrom + 1;
    this.posAttr.clearUpdateRanges();
    this.posAttr.addUpdateRange(this.dirtyFrom * 12, n * 12);
    this.posAttr.needsUpdate = true;
    this.infoAttr.clearUpdateRanges();
    this.infoAttr.addUpdateRange(this.dirtyFrom * 8, n * 8);
    this.infoAttr.needsUpdate = true;
    this.dirtyFrom = this.dirtyTo = -1;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshBasicNodeMaterial).dispose();
  }
}
