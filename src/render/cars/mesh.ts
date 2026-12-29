/**
 * Tiny mesh builder. Every car vertex carries `carN` = (x, y, z normalised to the body's half extents,
 * part code) so one material can colour paint, liveries, glass and lamps without per-body uniforms.
 */
import { BufferAttribute, BufferGeometry, type Matrix4, Vector3 } from 'three/webgpu';

export const PART = {
  paint: -1,
  glass: -2,
  trim: 0,
  chrome: 1,
  head: 2,
  tail: 3,
  interior: 4,
  barR: 5,
  barB: 6,
  /** 10+i = spoiler i, 20+i = body kit i. Hidden unless the instance selects them. */
  spoiler: 10,
  kit: 20,
  /** wheels */
  tyre: 0,
  rim: 1,
  disc: 2,
} as const;

export interface Raw {
  pos: number[];
  nor: number[];
  part: number[];
  idx: number[];
}

export function raw(): Raw {
  return { pos: [], nor: [], part: [], idx: [] };
}

const v = new Vector3();
const n = new Vector3();

/** Append a three.js geometry, optionally transformed, as `part`. */
export function append(out: Raw, g: BufferGeometry, part: number, m?: Matrix4): void {
  const p = g.getAttribute('position');
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const nr = g.getAttribute('normal');
  const base = out.pos.length / 3;
  const flip = m ? m.determinant() < 0 : false;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p as BufferAttribute, i);
    n.fromBufferAttribute(nr as BufferAttribute, i);
    if (m) {
      v.applyMatrix4(m);
      n.transformDirection(m);
    }
    out.pos.push(v.x, v.y, v.z);
    out.nor.push(n.x, n.y, n.z);
    out.part.push(part);
  }
  const index = g.getIndex();
  const count = index ? index.count : p.count;
  for (let i = 0; i < count; i += 3) {
    const a = index ? index.getX(i) : i;
    const b = index ? index.getX(i + 1) : i + 1;
    const c = index ? index.getX(i + 2) : i + 2;
    out.idx.push(base + a, base + (flip ? c : b), base + (flip ? b : c));
  }
}

/**
 * The same mesh without the spoilers and kits a car does not carry, so they are not drawn at all rather
 * than collapsed in the vertex shader. Shares the vertex buffers; returns `g` itself if nothing drops out.
 */
export function withoutAddons(g: BufferGeometry, spoiler: number, kit: number): BufferGeometry {
  const carN = g.getAttribute('carN');
  const index = g.getIndex()!;
  const keep: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const part = carN.getW(index.getX(i));
    const other = part >= PART.kit ? part !== PART.kit + kit : part >= PART.spoiler && part !== PART.spoiler + spoiler;
    if (!other) keep.push(index.getX(i), index.getX(i + 1), index.getX(i + 2));
  }
  if (keep.length === index.count) return g;
  const out = new BufferGeometry();
  for (const k of Object.keys(g.attributes)) out.setAttribute(k, g.attributes[k]);
  out.setIndex(new BufferAttribute(carN.count > 65535 ? new Uint32Array(keep) : new Uint16Array(keep), 1));
  out.boundingSphere = g.boundingSphere;
  return out;
}

export function build(src: Raw, hx: number, height: number, hz: number): BufferGeometry {
  const g = new BufferGeometry();
  const count = src.pos.length / 3;
  const carN = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    carN[i * 4] = src.pos[i * 3] / hx;
    carN[i * 4 + 1] = src.pos[i * 3 + 1] / height;
    carN[i * 4 + 2] = src.pos[i * 3 + 2] / hz;
    carN[i * 4 + 3] = src.part[i];
  }
  g.setAttribute('position', new BufferAttribute(new Float32Array(src.pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(src.nor), 3));
  g.setAttribute('carN', new BufferAttribute(carN, 4));
  g.setIndex(new BufferAttribute(count > 65535 ? new Uint32Array(src.idx) : new Uint16Array(src.idx), 1));
  g.computeBoundingSphere();
  return g;
}
