/** Merged-geometry builder. All attributes live in one interleaved buffer. */
import {
  BufferAttribute,
  BufferGeometry,
  IcosahedronGeometry,
  InterleavedBuffer,
  InterleavedBufferAttribute,
} from 'three/webgpu';

export class Geo {
  /** Vertex and index storage grow by doubling, so filling them never stalls on the collector. */
  data = new Float32Array(1024);
  private order = new Uint32Array(512);
  private indices = 0;
  count = 0;
  readonly stride: number;
  private names: string[];
  private sizes: number[];

  /** Layout must start with position(3) and normal(3); extra attributes follow. */
  constructor(extra: Record<string, number> = {}) {
    this.names = ['position', 'normal', ...Object.keys(extra)];
    this.sizes = [3, 3, ...Object.values(extra)];
    this.stride = this.sizes.reduce((a, b) => a + b, 0);
  }

  /** Push one vertex; values follow the layout order. Returns its index. */
  v(...values: number[]): number {
    const at = this.count * this.stride;
    if (at + this.stride > this.data.length) {
      const bigger = new Float32Array(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    for (let i = 0; i < this.stride; i++) this.data[at + i] = values[i] ?? 0;
    return this.count++;
  }

  tri(a: number, b: number, c: number): void {
    if (this.indices + 3 > this.order.length) {
      const bigger = new Uint32Array(this.order.length * 2);
      bigger.set(this.order);
      this.order = bigger;
    }
    this.order[this.indices++] = a;
    this.order[this.indices++] = b;
    this.order[this.indices++] = c;
  }

  /** Counter-clockwise seen from the front. */
  face(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  build(): BufferGeometry | null {
    if (!this.count) return null;
    const g = new BufferGeometry();
    const buf = new InterleavedBuffer(this.data.slice(0, this.count * this.stride), this.stride);
    let off = 0;
    for (let i = 0; i < this.names.length; i++) {
      g.setAttribute(this.names[i], new InterleavedBufferAttribute(buf, this.sizes[i], off));
      off += this.sizes[i];
    }
    const used = this.order.subarray(0, this.indices);
    g.setIndex(new BufferAttribute(this.count > 65535 ? used.slice() : new Uint16Array(used), 1));
    g.computeBoundingSphere();
    return g;
  }
}

export type V3 = [number, number, number];

/** Flat-shaded quad with a shared tail of attributes. Points are counter-clockwise from the front. */
export function quad(g: Geo, a: V3, b: V3, c: V3, d: V3, tail: number[] = []): void {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = d[0] - a[0];
  const vy = d[1] - a[1];
  const vz = d[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l;
  ny /= l;
  nz /= l;
  const i = g.v(a[0], a[1], a[2], nx, ny, nz, ...tail);
  g.v(b[0], b[1], b[2], nx, ny, nz, ...tail);
  g.v(c[0], c[1], c[2], nx, ny, nz, ...tail);
  g.v(d[0], d[1], d[2], nx, ny, nz, ...tail);
  g.face(i, i + 1, i + 2, i + 3);
}

/**
 * Box in a yawed frame: centre (x, z), base y, half extents along local x/z, rotation.y = rot.
 * Faces: four sides and the top; `bottom` adds the underside.
 */
export function box(
  g: Geo,
  x: number,
  y: number,
  z: number,
  hx: number,
  h: number,
  hz: number,
  rot: number,
  tail: number[] = [],
  bottom = false,
): void {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const p = (lx: number, ly: number, lz: number): V3 => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
  const a = p(-hx, 0, hz);
  const b = p(hx, 0, hz);
  const cc = p(hx, 0, -hz);
  const d = p(-hx, 0, -hz);
  const e = p(-hx, h, hz);
  const f = p(hx, h, hz);
  const gg = p(hx, h, -hz);
  const hh = p(-hx, h, -hz);
  quad(g, a, b, f, e, tail);
  quad(g, b, cc, gg, f, tail);
  quad(g, cc, d, hh, gg, tail);
  quad(g, d, a, e, hh, tail);
  quad(g, e, f, gg, hh, tail);
  if (bottom) quad(g, d, cc, b, a, tail);
}

/** Box beam between two points with square section of half-size r. */
export function beam(g: Geo, a: V3, b: V3, r: number, tail: number[] = []): void {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const l = Math.hypot(dx, dy, dz) || 1;
  // two axes orthogonal to the beam
  let ux = -dz;
  const uy = 0;
  let uz = dx;
  let ul = Math.hypot(ux, uz);
  if (ul < 1e-4) {
    ux = 1;
    uz = 0;
    ul = 1;
  }
  ux = (ux / ul) * r;
  uz = (uz / ul) * r;
  const vx = (dy * uz - dz * uy) / l;
  const vy = (dz * ux - dx * uz) / l;
  const vz = (dx * uy - dy * ux) / l;
  const corner = (p: V3, i: number): V3 => {
    const su = i === 0 || i === 3 ? -1 : 1;
    const sv = i < 2 ? -1 : 1;
    return [p[0] + ux * su + vx * sv, p[1] + uy * su + vy * sv, p[2] + uz * su + vz * sv];
  };
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    quad(g, corner(a, i), corner(a, j), corner(b, j), corner(b, i), tail);
  }
}

const icoFaces = (detail: number): V3[] => {
  const ico = new IcosahedronGeometry(1, detail);
  const p = ico.getAttribute('position');
  const out: V3[] = [];
  for (let i = 0; i < p.count; i++) out.push([p.getX(i), p.getY(i), p.getZ(i)]);
  ico.dispose();
  return out;
};
const ICO = [icoFaces(0), icoFaces(1)];

/** A faceted boulder: hard planes, no two the same. */
export function crag(
  g: Geo,
  r: () => number,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  tail: number[],
  detail: 0 | 1 = 0,
): void {
  const faces = ICO[detail];
  const jitter = new Map<string, number>();
  const pts = faces.map(([x, y, z]): V3 => {
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    let k = jitter.get(key);
    if (k === undefined) jitter.set(key, (k = 0.74 + r() * 0.52));
    // a flat foot and a broken crown
    return [cx + x * rx * k, cy + Math.max(y, -0.45) * ry * k, cz + z * rz * k];
  });
  for (let i = 0; i < pts.length; i += 3) {
    const [a, b, c] = [pts[i], pts[i + 1], pts[i + 2]];
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const j = g.v(a[0], a[1], a[2], nx, ny, nz, ...tail);
    g.v(b[0], b[1], b[2], nx, ny, nz, ...tail);
    g.v(c[0], c[1], c[2], nx, ny, nz, ...tail);
    g.tri(j, j + 1, j + 2);
  }
}
