/** Fixed-capacity instance buffers. begin(), write, commit(): nothing allocates per frame. */
import {
  type BufferGeometry,
  DynamicDrawUsage,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InstancedMesh,
  InterleavedBufferAttribute,
  type Material,
  type Matrix4,
  Mesh,
  PlaneGeometry,
  Sphere,
  Vector3,
} from 'three/webgpu';

export type Layout = ReadonlyArray<readonly [name: string, size: number]>;

export function instanceData(capacity: number, layout: Layout) {
  const stride = layout.reduce((s, l) => s + l[1], 0);
  const array = new Float32Array(capacity * stride);
  const buffer = new InstancedInterleavedBuffer(array, stride, 1);
  buffer.setUsage(DynamicDrawUsage);
  const bind = (g: BufferGeometry) => {
    let offset = 0;
    for (const [name, size] of layout) {
      g.setAttribute(name, new InterleavedBufferAttribute(buffer, size, offset));
      offset += size;
    }
  };
  return { array, buffer, stride, bind };
}
export type InstanceData = ReturnType<typeof instanceData>;

/** Upload only the used part of a buffer. */
export function flush(data: InstanceData, count: number): void {
  if (!count) return;
  data.buffer.clearUpdateRanges();
  data.buffer.addUpdateRange(0, count * data.stride);
  data.buffer.needsUpdate = true;
}

/** Instanced quads whose placement the material computes from the instance attributes. */
export class QuadPool {
  readonly mesh: Mesh;
  readonly data: InstanceData;
  readonly geometry: InstancedBufferGeometry;
  count = 0;
  readonly capacity: number;

  constructor(capacity: number, layout: Layout, material: Material, base: BufferGeometry = new PlaneGeometry(1, 1)) {
    this.capacity = capacity;
    this.data = instanceData(capacity, layout);
    const g = new InstancedBufferGeometry();
    g.setIndex(base.getIndex());
    for (const k of Object.keys(base.attributes)) g.setAttribute(k, base.attributes[k]);
    this.data.bind(g);
    g.instanceCount = 0;
    g.boundingSphere = new Sphere(new Vector3(), 1e7);
    this.geometry = g;
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
  }

  begin(): void {
    this.count = 0;
  }

  /** Offset into data.array for the next instance, or -1 when full. */
  alloc(): number {
    if (this.count >= this.capacity) return -1;
    return this.count++ * this.data.stride;
  }

  commit(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    flush(this.data, this.count);
  }

  dispose(): void {
    this.geometry.dispose();
    (this.mesh.material as Material).dispose();
  }
}

/** An InstancedMesh with optional extra per-instance attributes. */
export class MatrixPool {
  readonly mesh: InstancedMesh;
  readonly data: InstanceData | null;
  count = 0;
  readonly capacity: number;

  constructor(geometry: BufferGeometry, material: Material, capacity: number, layout?: Layout) {
    this.capacity = capacity;
    let g = geometry;
    this.data = layout ? instanceData(capacity, layout) : null;
    if (this.data) {
      g = geometry.clone();
      this.data.bind(g);
    }
    this.mesh = new InstancedMesh(g, material, capacity);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  begin(): void {
    this.count = 0;
  }

  /** Returns the data offset (index * stride) or -1 when full; the matrix goes to count - 1. */
  add(m: Matrix4): number {
    if (this.count >= this.capacity) return -1;
    const i = this.count++;
    this.mesh.setMatrixAt(i, m);
    return i * (this.data?.stride ?? 1);
  }

  commit(): void {
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    if (!this.count) return;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.data) flush(this.data, this.count);
  }

  dispose(): void {
    this.mesh.dispose();
    if (this.data) this.mesh.geometry.dispose();
    (this.mesh.material as Material).dispose();
  }
}
