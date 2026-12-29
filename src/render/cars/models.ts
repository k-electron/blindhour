/**
 * One CarKind per body mesh: merged paint / glass / detail / LOD geometry and the anchor points the
 * effects need. GLBs from public/models/cars win; a procedural stand-in covers anything missing.
 */

import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  type BufferAttribute,
  type BufferGeometry,
  type Material,
  type Mesh,
  type Object3D,
  Vector3,
} from 'three/webgpu';
import { CARS, POLICE, TRAFFIC } from '../../content/cars';
import type { BodyStyle } from '../../contracts/game';
import { append, build, PART, type Raw, raw, withoutAddons } from './mesh';
import { SHAPES, standIn, standInWheel } from './standin';

/** The three full-detail layers of one body as one car is equipped. */
export interface Body {
  paint: BufferGeometry;
  glass: BufferGeometry;
  detail: BufferGeometry;
}

export interface CarKind {
  name: string;
  /** With every spoiler and kit in them; draw `bodyOf` instead. */
  paint: BufferGeometry;
  glass: BufferGeometry;
  detail: BufferGeometry;
  /** Bodies made so far, by equipped spoiler and kit. */
  bodies: Body[];
  lod: BufferGeometry;
  /** fl, fr, rl, rr hub positions. */
  wheels: Vector3[];
  wheelRadius: number;
  wheelWidth: number;
  hx: number;
  height: number;
  hz: number;
  heads: Vector3[];
  tails: Vector3[];
  bars: Vector3[];
}

interface Dims {
  hx: number;
  hy: number;
  hz: number;
  wheelBase: number;
  track: number;
  wheelRadius: number;
}

export const MESH_NAMES = [...new Set([...TRAFFIC, ...CARS, ...POLICE].map((c) => c.mesh))];

function dimsFor(name: string): Dims {
  const c = [...TRAFFIC, ...CARS, ...POLICE].find((v) => v.mesh === name);
  return c ? c.spec : { hx: 0.93, hy: 0.7, hz: 2.3, wheelBase: 2.7, track: 1.6, wheelRadius: 0.34 };
}

function styleFor(name: string): BodyStyle {
  const s = name.replace(/\d+$/, '') as BodyStyle;
  return SHAPES[s] ? s : 'sedan';
}

/** Name of the nearest ancestor (or self) the pipeline knows about. */
const NODE =
  /^(body|glass|trim|chrome|head|tail|interior|lightbar_r|lightbar_b|spoiler_[1-3]|kit_[1-3]|lod1|wheel_(fl|fr|rl|rr))$/;
function role(o: Object3D): string {
  for (let p: Object3D | null = o; p; p = p.parent) {
    const n = p.name.toLowerCase();
    if (NODE.test(n)) return n;
    const m =
      /^(body|glass|trim|chrome|head|tail|interior|lightbar_r|lightbar_b|spoiler_[1-3]|kit_[1-3]|lod1)[._]\d+$/.exec(n);
    if (m) return m[1];
  }
  return '';
}

function partFromName(n: string): number {
  if (/glass|window/.test(n)) return PART.glass;
  if (/paint|body/.test(n)) return PART.paint;
  if (/chrome|metal/.test(n)) return PART.chrome;
  if (/head/.test(n)) return PART.head;
  if (/tail|brake/.test(n)) return PART.tail;
  if (/interior|seat/.test(n)) return PART.interior;
  if (/lightbar_r|bar_r/.test(n)) return PART.barR;
  if (/lightbar_b|bar_b/.test(n)) return PART.barB;
  return PART.trim;
}

const ROLE_PART: Record<string, number> = {
  body: PART.paint,
  glass: PART.glass,
  trim: PART.trim,
  chrome: PART.chrome,
  head: PART.head,
  tail: PART.tail,
  interior: PART.interior,
  lightbar_r: PART.barR,
  lightbar_b: PART.barB,
};

function centroids(r: Raw, part: number, out: Vector3[], split: boolean, frontSign: number): void {
  const sums = [new Vector3(), new Vector3()];
  const n = [0, 0];
  for (let i = 0; i < r.part.length; i++) {
    if (r.part[i] !== part) continue;
    const x = r.pos[i * 3];
    const z = r.pos[i * 3 + 2];
    if (frontSign !== 0 && z * frontSign < 0) continue;
    const s = split && x < 0 ? 1 : 0;
    sums[s].x += x;
    sums[s].y += r.pos[i * 3 + 1];
    sums[s].z += z;
    n[s]++;
  }
  for (let s = 0; s < 2; s++) if (n[s]) out.push(sums[s].divideScalar(n[s]));
}

interface Parts {
  paint: Raw;
  glass: Raw;
  detail: Raw;
  lod: Raw | null;
  wheels: Vector3[];
  wheelRadius?: number;
  wheelWidth?: number;
}

function finishKind(name: string, p: Parts): CarKind {
  const d = dimsFor(name);
  let hx = 0;
  let h = 0;
  let hz = 0;
  for (let i = 0; i < p.paint.pos.length; i += 3) {
    if (p.paint.part[i / 3] !== PART.paint) continue;
    hx = Math.max(hx, Math.abs(p.paint.pos[i]));
    h = Math.max(h, p.paint.pos[i + 1]);
    hz = Math.max(hz, Math.abs(p.paint.pos[i + 2]));
  }
  if (!hx || !hz) {
    hx = d.hx;
    h = d.hy * 2;
    hz = d.hz;
  }
  const heads: Vector3[] = [];
  const tails: Vector3[] = [];
  const bars: Vector3[] = [];
  centroids(p.detail, PART.head, heads, true, 1);
  centroids(p.detail, PART.tail, tails, true, -1);
  centroids(p.detail, PART.barR, bars, false, 0);
  centroids(p.detail, PART.barB, bars, false, 0);
  if (!heads.length) heads.push(new Vector3(hx * 0.6, h * 0.45, hz), new Vector3(-hx * 0.6, h * 0.45, hz));
  if (!tails.length) tails.push(new Vector3(hx * 0.6, h * 0.55, -hz), new Vector3(-hx * 0.6, h * 0.55, -hz));
  const wheels = p.wheels.length === 4 ? p.wheels : [];
  if (!wheels.length) {
    const x = d.track / 2;
    const z = d.wheelBase / 2;
    for (const [sx, sz] of [
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ])
      wheels.push(new Vector3(sx * x, d.wheelRadius, sz * z));
  }
  let lod = p.lod;
  if (!lod) {
    // Cheap fallback: paint + glass + lamps (no interior or add-on struts).
    lod = raw();
    for (const src of [p.paint, p.glass, p.detail]) {
      const base = lod.pos.length / 3;
      lod.pos.push(...src.pos);
      lod.nor.push(...src.nor);
      lod.part.push(...src.part);
      for (let i = 0; i < src.idx.length; i += 3) {
        const part = src.part[src.idx[i]];
        if (part === PART.interior || (part >= 10 && src !== p.paint)) continue;
        lod.idx.push(base + src.idx[i], base + src.idx[i + 1], base + src.idx[i + 2]);
      }
    }
  }
  // A generated LOD has no wheel instances, so give it dark discs (authored lod1 ships its own).
  if (!p.lod) addLodWheels(lod, wheels, d.wheelRadius);
  return {
    name,
    paint: build(p.paint, hx, h, hz),
    glass: build(p.glass, hx, h, hz),
    detail: build(p.detail, hx, h, hz),
    bodies: [],
    lod: build(lod, hx, h, hz),
    wheels,
    wheelRadius: p.wheelRadius ?? d.wheelRadius,
    wheelWidth: p.wheelWidth ?? d.wheelRadius * 0.72,
    hx,
    height: h,
    hz,
    heads,
    tails,
    bars,
  };
}

function addLodWheels(lod: Raw, wheels: Vector3[], radius: number): void {
  for (const w of wheels) {
    const base = lod.pos.length / 3;
    const x = w.x * 1.08;
    const side = Math.sign(w.x) || 1;
    lod.pos.push(x, w.y, w.z);
    lod.nor.push(side, 0, 0);
    lod.part.push(PART.trim);
    const seg = 8;
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      lod.pos.push(x, w.y + Math.sin(a) * radius, w.z + Math.cos(a) * radius);
      lod.nor.push(side, 0, 0);
      lod.part.push(PART.trim);
    }
    for (let i = 0; i < seg; i++) {
      const a = base + 1 + i;
      const b = base + 1 + ((i + 1) % seg);
      if (side > 0) lod.idx.push(base, b, a);
      else lod.idx.push(base, a, b);
    }
  }
}

function standInKind(name: string): CarKind {
  const style = styleFor(name);
  const s = standIn(style);
  const shape = SHAPES[style];
  const d = dimsFor(name);
  const sx = (d.hx * 2) / shape.width;
  const sy = (d.hy * 2) / shape.height;
  const sz = (d.hz * 2) / shape.length;
  for (const r of [s.paint, s.glass, s.detail]) {
    for (let i = 0; i < r.pos.length; i += 3) {
      r.pos[i] *= sx;
      r.pos[i + 1] *= sy;
      r.pos[i + 2] *= sz;
    }
  }
  return finishKind(name, { paint: s.paint, glass: s.glass, detail: s.detail, lod: null, wheels: [] });
}

/** lod1 encodes its materials as vertex colours (see the manifest). */
function appendLod(out: Raw, mesh: Mesh): void {
  const g = mesh.geometry;
  const first = out.part.length;
  append(out, g, PART.paint, mesh.matrixWorld);
  const c = g.getAttribute('color') as BufferAttribute | undefined;
  if (!c) return;
  for (let i = 0; i < c.count; i++) {
    const r = c.getX(i) > 0.5;
    const gr = c.getY(i) > 0.5;
    const b = c.getZ(i) > 0.5;
    let part: number = PART.paint;
    if (r && gr && !b) part = PART.head;
    else if (r && !gr && b) part = PART.barR;
    else if (!r && gr && b) part = PART.barB;
    else if (r && !gr) part = PART.tail;
    else if (!r && !gr && b) part = PART.glass;
    else if (!r && !gr && !b) part = PART.trim;
    else if (c.getX(i) < 0.9) part = PART.chrome;
    out.part[first + i] = part;
  }
}

function fromGlb(name: string, root: Object3D): CarKind {
  const paint = raw();
  const glass = raw();
  const detail = raw();
  let lod: Raw | null = null;
  const wheels: Vector3[] = [];
  let wheelRadius: number | undefined;
  let wheelWidth: number | undefined;
  root.updateMatrixWorld(true);
  for (const [i, n] of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'].entries()) {
    const o = root.getObjectByName(n);
    if (!o) continue;
    wheels[i] = o.getWorldPosition(new Vector3());
    wheelRadius = (o.userData.radius as number | undefined) ?? wheelRadius;
    wheelWidth = (o.userData.width as number | undefined) ?? wheelWidth;
  }
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const r = role(mesh);
    const mat = (mesh.material as Material).name.toLowerCase();
    if (r.startsWith('wheel_')) return;
    if (r === 'lod1') {
      lod ??= raw();
      appendLod(lod, mesh);
      return;
    }
    const addon = /^(spoiler|kit)_(\d)$/.exec(r);
    if (addon) {
      const code = (addon[1] === 'kit' ? PART.kit : PART.spoiler) + Number(addon[2]);
      append(/paint|body/.test(mat) ? paint : detail, mesh.geometry, code, mesh.matrixWorld);
      return;
    }
    const part = r in ROLE_PART ? ROLE_PART[r] : partFromName(mat || mesh.name.toLowerCase());
    append(part === PART.paint ? paint : part === PART.glass ? glass : detail, mesh.geometry, part, mesh.matrixWorld);
  });
  if (!paint.idx.length) throw new Error(`${name}.glb has no body`);
  return finishKind(name, { paint, glass, detail, lod, wheels: wheels.filter(Boolean), wheelRadius, wheelWidth });
}

/** The body with only this spoiler and kit on it, made the first time a car asks for it. */
export function bodyOf(kind: CarKind, spoiler: number, kit: number): Body {
  const key = spoiler * 4 + kit;
  kind.bodies[key] ??= {
    paint: withoutAddons(kind.paint, spoiler, kit),
    glass: withoutAddons(kind.glass, spoiler, kit),
    detail: withoutAddons(kind.detail, spoiler, kit),
  };
  return kind.bodies[key];
}

/** wheels.glb parts share one unit (radius 1, width 1, outer face +X). */
function wheelsFromGlb(root: Object3D): {
  rims: BufferGeometry[];
  lowRims: BufferGeometry[];
  caliper: BufferGeometry | null;
} {
  root.updateMatrixWorld(true);
  const meshes = (name: string, part: number, into: Raw) => {
    root.getObjectByName(name)?.traverse((o) => {
      const mesh = o as Mesh;
      if (mesh.isMesh) append(into, mesh.geometry, part, mesh.matrixWorld);
    });
  };
  const set = (suffix: string): BufferGeometry[] => {
    const out: BufferGeometry[] = [];
    for (let i = 1; root.getObjectByName(`rim_${i}${suffix}`); i++) {
      const r = raw();
      meshes(`tyre${suffix}`, PART.tyre, r);
      meshes(`disc${suffix}`, PART.disc, r);
      meshes(`rim_${i}${suffix}`, PART.rim, r);
      out.push(build(r, 1, 1, 1));
    }
    return out;
  };
  const rims = set('');
  const low = set('_lo');
  const c = raw();
  meshes('caliper', 3, c);
  return { rims, lowRims: low.length === rims.length ? low : rims, caliper: c.idx.length ? build(c, 1, 1, 1) : null };
}

export class CarLibrary {
  readonly kinds = new Map<string, CarKind>();
  rims: BufferGeometry[] = [];
  /** The same rim styles for cars seen from further off; `rims` again if the file has none. */
  lowRims: BufferGeometry[] = [];
  caliper: BufferGeometry | null = null;

  async load(onProgress: (p: number) => void): Promise<void> {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const base = `${import.meta.env.BASE_URL}models/cars/`;
    let listed: Record<string, unknown> = {};
    try {
      const res = await fetch(`${base}manifest.json`);
      if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) {
        listed = ((await res.json()) as { cars?: Record<string, unknown> }).cars ?? {};
      }
    } catch (e) {
      console.warn('no car manifest, using stand-ins', e);
    }
    let done = 0;
    const total = MESH_NAMES.length + 1;
    const tick = () => onProgress(++done / total);
    await Promise.all([
      ...MESH_NAMES.map(async (name) => {
        let kind: CarKind | null = null;
        if (listed[name]) {
          try {
            kind = fromGlb(name, (await loader.loadAsync(`${base}${name}.glb`)).scene);
          } catch (e) {
            console.warn(`car model ${name}: using stand-in`, e);
          }
        }
        this.kinds.set(name, kind ?? standInKind(name));
        tick();
      }),
      (async () => {
        if (Object.keys(listed).length) {
          try {
            const w = wheelsFromGlb((await loader.loadAsync(`${base}wheels.glb`)).scene);
            this.rims = w.rims;
            this.lowRims = w.lowRims;
            this.caliper = w.caliper;
          } catch (e) {
            console.warn('wheels.glb: using stand-in', e);
          }
        }
        if (!this.rims.length) {
          for (let i = 0; i < 4; i++) this.rims.push(build(standInWheel(i), 1, 1, 1));
          this.lowRims = this.rims;
        }
        tick();
      })(),
    ]);
  }

  kind(name: string): CarKind {
    return this.kinds.get(name) ?? (this.kinds.get('sedan') as CarKind);
  }

  dispose(): void {
    for (const k of this.kinds.values()) {
      k.paint.dispose();
      k.glass.dispose();
      k.detail.dispose();
      k.lod.dispose();
      for (const b of k.bodies) {
        b?.paint.dispose();
        b?.glass.dispose();
        b?.detail.dispose();
      }
    }
    for (const r of this.rims) r.dispose();
    for (const r of this.lowRims) if (!this.rims.includes(r)) r.dispose();
    this.caliper?.dispose();
  }
}
