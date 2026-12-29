/** Street furniture and planting: one instanced pool per kind, refilled as chunks come and go. */
import {
  type BufferGeometry,
  Color,
  DynamicDrawUsage,
  Euler,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  type Material,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import type { DistrictId, Prop, RoadHit, World } from '../../contracts/world';
import { type Rng, range, rng } from '../../core/rng';
import type { Halo } from './buildings';
import { beam, box, crag, Geo, quad, type V3 } from './geo';
import type { Emitter } from './lights';
import { MODE } from './materials';
import { furnitureGeo, paint } from './roads';

// ---------------------------------------------------------------- prototypes

function cylinder(
  g: Geo,
  x: number,
  z: number,
  y0: number,
  y1: number,
  r0: number,
  r1: number,
  sides: number,
  tail: number[],
  bend = 0,
): void {
  const first = g.count;
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const nx = Math.sin(a);
    const nz = Math.cos(a);
    g.v(x + nx * r0, y0, z + nz * r0, nx, 0, nz, ...tail);
    g.v(x + bend + nx * r1, y1, z + nz * r1, nx, 0, nz, ...tail);
  }
  for (let i = 0; i < sides; i++) {
    const v = first + i * 2;
    g.face(v, v + 2, v + 3, v + 1);
  }
}

/** A lumpy ball with smooth normals: foliage and rock. */
function blob(
  g: Geo,
  r: Rng,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  rough: number,
  tail: number[],
  detail = 1,
): void {
  const ico = new IcosahedronGeometry(1, detail);
  const pos = ico.getAttribute('position');
  const jitter = new Map<string, number>();
  const first = g.count;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    let k = jitter.get(key);
    if (k === undefined) jitter.set(key, (k = 1 + (r() - 0.5) * 2 * rough));
    g.v(cx + x * rx * k, cy + y * ry * k, cz + z * rz * k, x, y * 0.8 + 0.2, z, ...tail);
  }
  for (let i = 0; i < pos.count; i += 3) g.tri(first + i, first + i + 1, first + i + 2);
  ico.dispose();
}

const steel = paint(0.09, 0.095, 0.105);
const dark = paint(0.03, 0.03, 0.035);
const concrete = paint(0.22, 0.21, 0.2);

export const LAMP_HEAD = { road: [0, 8.1, 2.1], lantern: [0, 4.35, 0] } as const;

export const LAMP_COLOR: Record<DistrictId, [number, number, number]> = {
  crown: [0.55, 0.76, 1],
  lantern: [1, 0.4, 0.1],
  sump: [1, 0.36, 0.05],
  saltway: [1, 0.55, 0.2],
  ridge: [1, 0.45, 0.11],
};

function roadLamp(district: DistrictId): Geo {
  const g = furnitureGeo();
  const [r, gg, b] = LAMP_COLOR[district];
  cylinder(g, 0, 0, -0.3, 7.9, 0.13, 0.075, 6, steel);
  cylinder(g, 0, 0, -0.2, 0.9, 0.2, 0.17, 6, dark);
  beam(g, [0, 7.8, 0], [0, 8.3, 1.1], 0.06, steel);
  beam(g, [0, 8.3, 1.1], [0, 8.25, 2.1], 0.06, steel);
  box(g, 0, 8.16, 2.1, 0.22, 0.14, 0.45, 0, steel);
  box(g, 0, 8.08, 2.1, 0.17, 0.08, 0.38, 0, paint(0.3, 0.3, 0.3, 7, MODE.lamp, r, gg, b), true);
  return g;
}

function lantern(): Geo {
  const g = furnitureGeo();
  cylinder(g, 0, 0, -0.3, 3.9, 0.09, 0.06, 6, dark);
  cylinder(g, 0, 0, -0.2, 0.5, 0.18, 0.13, 6, dark);
  box(g, 0, 4.1, 0, 0.22, 0.45, 0.22, 0, paint(0.3, 0.2, 0.1, 4, MODE.lamp, 1, 0.45, 0.13), true);
  cylinder(g, 0, 0, 4.55, 4.85, 0.4, 0.02, 4, dark);
  return g;
}

function signal(): Geo {
  const g = furnitureGeo();
  cylinder(g, 0, 0, -0.3, 5.9, 0.12, 0.09, 6, steel);
  // mast arm over the carriageway
  beam(g, [0, 5.7, 0], [0, 5.9, 4.6], 0.07, steel);
  for (const [z, y] of [
    [4.4, 5.05],
    [0.28, 3.2],
  ]) {
    box(g, 0, y, z, 0.17, 0.95, 0.17, 0, dark, true);
    for (const face of [-1, 1]) {
      box(g, face * 0.18, y + 0.68, z, 0.015, 0.18, 0.09, 0, paint(0.06, 0.005, 0.005, 3, MODE.day, 1, 0.05, 0.03));
      box(g, face * 0.18, y + 0.39, z, 0.015, 0.18, 0.09, 0, paint(0.06, 0.035, 0.002, 5, MODE.amber, 1, 0.5, 0.03));
      box(g, face * 0.18, y + 0.1, z, 0.015, 0.18, 0.09, 0, paint(0.003, 0.03, 0.02));
    }
  }
  return g;
}

/**
 * A clump of leaves: a small dark core with loose blades round it, lit as one volume so the crown
 * reads as foliage with a broken outline instead of a smooth ball.
 */
function clump(g: Geo, r: Rng, cx: number, cy: number, cz: number, rad: number, tone: number, leaves: number): void {
  blob(
    g,
    r,
    cx,
    cy,
    cz,
    rad * 0.66,
    rad * 0.55,
    rad * 0.66,
    0.35,
    paint(0.02 * tone, 0.05 * tone, 0.018 * tone, -0.06),
    0,
  );
  for (let i = 0; i < leaves; i++) {
    // even spread over the sphere, then jittered
    const y = 1 - (2 * (i + 0.5)) / leaves + (r() - 0.5) * 0.2;
    const q = Math.sqrt(Math.max(0, 1 - y * y));
    const a = i * 2.4 + r();
    const nx = Math.sin(a) * q;
    const nz = Math.cos(a) * q;
    const d = rad * range(r, 0.78, 1.18);
    const px = cx + nx * d;
    const py = cy + y * d * 0.82;
    const pz = cz + nz * d;
    const light = tone * range(r, 0.75, 1.35) * (1 + y * 0.35);
    const col = paint(0.038 * light, 0.095 * light, 0.028 * light, -0.085);
    const size = rad * range(r, 0.34, 0.56);
    // three points round the leaf's centre, lying roughly along the crown's surface
    const tx = -Math.cos(a);
    const tz = Math.sin(a);
    const spin = r() * 6.28;
    const pts: number[] = [];
    for (let k = 0; k < 3; k++) {
      const t = spin + k * 2.094;
      const u = Math.cos(t) * size;
      const v = Math.sin(t) * size;
      pts.push(
        g.v(
          px + tx * u - nx * y * v,
          py + q * v + (r() - 0.5) * 0.2,
          pz + tz * u - nz * y * v,
          nx,
          y * 0.7 + 0.35,
          nz,
          ...col,
        ),
      );
    }
    g.tri(pts[0], pts[1], pts[2]);
    g.tri(pts[0], pts[2], pts[1]);
  }
}

function tree(): Geo {
  const g = furnitureGeo();
  const r = rng(11);
  const bark = paint(0.07, 0.045, 0.03);
  cylinder(g, 0, 0, -0.3, 2.6, 0.2, 0.13, 6, bark);
  beam(g, [0, 2.1, 0], [0.8, 3.6, 0.3], 0.07, bark);
  beam(g, [0, 2.3, 0], [-0.7, 3.7, -0.4], 0.06, bark);
  beam(g, [0, 2.5, 0], [0.1, 4.6, -0.1], 0.07, bark);
  clump(g, r, 0.05, 4.85, 0, 1.15, 1.2, 26);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + r() * 0.6;
    const d = range(r, 0.9, 1.3);
    clump(g, r, Math.sin(a) * d, range(r, 3.4, 4.3), Math.cos(a) * d, range(r, 0.78, 1), range(r, 0.8, 1.1), 18);
  }
  return g;
}

/** Stand-ins for distant planting: the same outline for a tenth of the triangles. */
function treeFar(): Geo {
  const g = furnitureGeo();
  const r = rng(12);
  cylinder(g, 0, 0, -0.3, 3, 0.2, 0.14, 4, paint(0.06, 0.04, 0.028));
  blob(g, r, 0, 4.1, 0, 1.9, 1.55, 1.9, 0.3, paint(0.033, 0.082, 0.025, -0.07), 0);
  return g;
}

function pineFar(): Geo {
  const g = furnitureGeo();
  cylinder(g, 0, 0, -0.3, 1.6, 0.18, 0.15, 4, paint(0.05, 0.03, 0.02));
  const col = paint(0.02, 0.056, 0.033, -0.04);
  for (const [y0, y1, rad] of [
    [1.1, 5, 2],
    [3.4, 7.6, 1.35],
  ]) {
    for (let i = 0; i < 6; i++) {
      const a0 = (i / 6) * Math.PI * 2;
      const a1 = ((i + 1) / 6) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const p = g.v(Math.sin(a0) * rad, y0, Math.cos(a0) * rad, Math.sin(a0), 0.5, Math.cos(a0), ...col);
      const q = g.v(Math.sin(a1) * rad, y0, Math.cos(a1) * rad, Math.sin(a1), 0.5, Math.cos(a1), ...col);
      const top = g.v(0, y1, 0, Math.sin(am) * 0.4, 1, Math.cos(am) * 0.4, ...col);
      g.tri(p, q, top);
    }
  }
  return g;
}

function palmFar(): Geo {
  const g = furnitureGeo();
  cylinder(g, 0, 0, -0.3, 8, 0.24, 0.15, 4, paint(0.12, 0.085, 0.052), 0.9);
  const col = paint(0.035, 0.095, 0.03, -0.12);
  for (let f = 0; f < 6; f++) {
    const a = (f / 6) * Math.PI * 2;
    const dx = Math.sin(a) * 3;
    const dz = Math.cos(a) * 3;
    const c = g.v(0.9, 8.3, 0, 0, 1, 0, ...col);
    const l = g.v(0.9 + dx * 0.55 - dz * 0.28, 8.2, dz * 0.55 + dx * 0.28, 0, 1, 0, ...col);
    const tip = g.v(0.9 + dx, 7, dz, 0, 1, 0, ...col);
    const rr = g.v(0.9 + dx * 0.55 + dz * 0.28, 8.2, dz * 0.55 - dx * 0.28, 0, 1, 0, ...col);
    for (const [i0, i1, i2] of [
      [c, l, tip],
      [c, tip, rr],
    ]) {
      g.tri(i0, i1, i2);
      g.tri(i0, i2, i1);
    }
  }
  return g;
}

/** Ragged skirts of boughs: long and short, drooping, each a slightly different green. */
function pine(): Geo {
  const g = furnitureGeo();
  const r = rng(23);
  cylinder(g, 0, 0, -0.3, 2, 0.19, 0.14, 5, paint(0.06, 0.035, 0.022));
  const tiers = 7;
  const N = 10;
  for (let t = 0; t < tiers; t++) {
    const f = t / tiers;
    const y = 1.3 + f * 5.6 + range(r, -0.15, 0.15);
    const rad = 2.15 * (1 - f * 0.8);
    const h = 1.75 - f * 0.55;
    const tone = 0.75 + f * 0.6;
    const spin = t * 2.4;
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * Math.PI * 2 + spin;
      const a1 = ((i + 1) / N) * Math.PI * 2 + spin;
      const am = (a0 + a1) / 2 + range(r, -0.12, 0.12);
      const long = rad * (i % 2 ? range(r, 0.72, 0.95) : range(r, 1.05, 1.42));
      const shade = tone * range(r, 0.65, 1.4);
      const sway = -0.02 - f * 0.09;
      const inner = paint(0.012 * shade, 0.034 * shade, 0.022 * shade, sway);
      const leaf = paint(0.024 * shade, 0.068 * shade, 0.036 * shade, sway - 0.01);
      const nx = Math.sin(am);
      const nz = Math.cos(am);
      const p0 = g.v(Math.sin(a0) * rad * 0.45, y + 0.34, Math.cos(a0) * rad * 0.45, nx, 0.6, nz, ...inner);
      const tip = g.v(nx * long, y - rad * range(r, 0.08, 0.3), nz * long, nx * 0.7, 0.75, nz * 0.7, ...leaf);
      const p1 = g.v(Math.sin(a1) * rad * 0.45, y + 0.34, Math.cos(a1) * rad * 0.45, nx, 0.6, nz, ...inner);
      const top = g.v(0, y + h, 0, nx * 0.3, 1, nz * 0.3, ...inner);
      g.tri(p0, tip, top);
      g.tri(tip, p1, top);
    }
  }
  return g;
}

function palm(): Geo {
  const g = furnitureGeo();
  const r = rng(41);
  const trunk = paint(0.13, 0.09, 0.055);
  let x = 0;
  const H = 8;
  const seg = 7;
  for (let i = 0; i < seg; i++) {
    const bend = 0.04 + i * 0.035;
    const rad = 0.24 - i * 0.015;
    cylinder(g, x, 0, -0.3 + (i * H) / seg, ((i + 1) * H) / seg, rad * 1.12, rad * 0.9, 6, trunk, bend);
    x += bend;
  }
  const leaf = (t: number) => paint(0.03 + t * 0.02, 0.085 + t * 0.04, 0.03, -0.04 - t * 0.14);
  for (let f = 0; f < 11; f++) {
    const a = (f / 11) * Math.PI * 2 + r() * 0.4;
    const len = range(r, 2.8, 3.8);
    const lift = range(r, 0.1, 1.5);
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    const N = 7;
    const spine = (t: number): V3 => [x + dx * len * t, H + lift * t - 2.4 * t * t + 0.15, dz * len * t];
    for (let i = 0; i < N; i++) {
      const t0 = i / N;
      const t1 = (i + 1) / N;
      const s0 = spine(t0);
      const s1 = spine(t1);
      // feathered blade: a continuous web along the spine, notched between segments
      for (const side of [-1, 1]) {
        const edge = (t: number): V3 => {
          const q = spine(Math.min(1, t));
          const w = 0.8 * Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.12));
          return [q[0] - dz * w * side, q[1] - w * 0.42, q[2] + dx * w * side];
        };
        const e0 = edge(t0 + 0.04);
        const e1 = edge(t1 + 0.06);
        const col = leaf(t1);
        for (const flip of [false, true]) {
          const n = flip ? -1 : 1;
          const p0 = g.v(s0[0], s0[1], s0[2], 0, n, 0, ...col);
          const p1 = g.v(s1[0], s1[1], s1[2], 0, n, 0, ...col);
          const p2 = g.v(e1[0], e1[1], e1[2], 0, n, 0, ...col);
          const p3 = g.v(e0[0], e0[1], e0[2], 0, n, 0, ...col);
          if (flip === side > 0) {
            g.tri(p0, p1, p2);
            g.tri(p0, p2, p3);
          } else {
            g.tri(p0, p2, p1);
            g.tri(p0, p3, p2);
          }
        }
      }
    }
  }
  return g;
}

function bench(): Geo {
  const g = furnitureGeo();
  const wood = paint(0.14, 0.07, 0.03);
  for (const x of [-0.85, 0.85]) box(g, x, 0, 0, 0.05, 0.45, 0.25, 0, dark);
  for (const z of [-0.17, 0, 0.17]) box(g, 0, 0.45, z, 0.95, 0.05, 0.065, 0, wood);
  for (const y of [0.65, 0.85]) box(g, 0, y, -0.27, 0.95, 0.13, 0.025, 0, wood, true);
  return g;
}

function bollard(): Geo {
  const g = furnitureGeo();
  cylinder(g, 0, 0, -0.1, 0.85, 0.1, 0.09, 8, dark);
  cylinder(g, 0, 0, 0.66, 0.76, 0.105, 0.105, 8, paint(0.5, 0.45, 0.3, 0.35, MODE.lamp, 1, 0.75, 0.35));
  cylinder(g, 0, 0, 0.85, 0.93, 0.09, 0.01, 8, dark);
  return g;
}

function hydrant(): Geo {
  const g = furnitureGeo();
  const red = paint(0.3, 0.025, 0.015);
  cylinder(g, 0, 0, -0.1, 0.62, 0.17, 0.15, 8, red);
  cylinder(g, 0, 0, 0.62, 0.82, 0.19, 0.04, 8, red);
  box(g, 0, 0.35, 0, 0.27, 0.15, 0.07, 0, red, true);
  return g;
}

function cone(): Geo {
  const g = furnitureGeo();
  const orange = paint(0.7, 0.14, 0.01, 0.25, MODE.always, 1, 0.2, 0.01);
  box(g, 0, -0.02, 0, 0.24, 0.07, 0.24, 0, dark);
  cylinder(g, 0, 0, 0.05, 0.32, 0.17, 0.12, 8, orange);
  cylinder(g, 0, 0, 0.32, 0.48, 0.12, 0.09, 8, paint(0.75, 0.75, 0.72, 0.3, MODE.always));
  cylinder(g, 0, 0, 0.48, 0.74, 0.09, 0.03, 8, orange);
  return g;
}

function barrier(): Geo {
  const g = furnitureGeo();
  box(g, 0, -0.1, 0, 1.45, 0.35, 0.35, 0, concrete);
  box(g, 0, 0.25, 0, 1.45, 0.65, 0.16, 0, concrete);
  for (let x = -1.2; x <= 1.2; x += 0.8) {
    box(g, x, 0.62, 0, 0.18, 0.16, 0.175, 0, paint(0.6, 0.3, 0.02, 0.9, MODE.always, 1, 0.55, 0.05));
  }
  return g;
}

function crate(): Geo {
  const g = furnitureGeo();
  const wood = paint(0.2, 0.12, 0.05);
  const slat = paint(0.11, 0.065, 0.028);
  box(g, 0, 0, 0, 0.55, 1.05, 0.55, 0, wood);
  for (const y of [0, 0.95]) box(g, 0, y, 0, 0.58, 0.1, 0.58, 0, slat);
  for (const x of [-0.52, 0.52]) for (const z of [-0.52, 0.52]) box(g, x, 0, z, 0.07, 1.06, 0.07, 0, slat);
  return g;
}

function fence(): Geo {
  const g = furnitureGeo();
  const c = paint(0.16, 0.17, 0.18);
  for (const x of [-1.5, 1.5]) box(g, x, -0.3, 0, 0.04, 2.3, 0.04, 0, c);
  for (const y of [0.15, 1, 1.85]) box(g, 0, y, 0, 1.5, 0.05, 0.025, 0, c);
  for (let x = -1.35; x < 1.4; x += 0.15) box(g, x, 0.15, 0, 0.012, 1.7, 0.012, 0, c);
  return g;
}

function busstop(): Geo {
  const g = furnitureGeo();
  for (const x of [-1.6, 1.6]) for (const z of [-0.6, 0.5]) box(g, x, -0.2, z, 0.05, 2.8, 0.05, 0, steel);
  box(g, 0, 2.55, 0, 1.85, 0.12, 0.85, 0, dark, true);
  box(g, 0, 2.5, 0, 1.5, 0.05, 0.1, 0, paint(0.3, 0.3, 0.3, 3, MODE.lamp, 0.75, 0.9, 1), true);
  box(g, 0, 0.3, -0.62, 1.55, 1.9, 0.02, 0, paint(0.02, 0.04, 0.055));
  box(g, -1.62, 0.3, -0.05, 0.04, 1.9, 0.55, 0, paint(0.1, 0.1, 0.1, 1.5, MODE.lamp, 0.2, 0.8, 1));
  box(g, 0, 0.5, -0.4, 1.2, 0.07, 0.18, 0, steel);
  return g;
}

function rock(): Geo {
  const g = furnitureGeo();
  const r = rng(7);
  crag(g, r, 0, 0.45, 0, 1.15, 1.05, 0.95, paint(0.11, 0.092, 0.078), 1);
  crag(g, r, 0.85, 0.2, 0.45, 0.65, 0.55, 0.6, paint(0.085, 0.074, 0.062));
  crag(g, r, -0.7, 0.15, -0.5, 0.55, 0.45, 0.7, paint(0.095, 0.082, 0.068));
  return g;
}

function crane(): Geo {
  const g = furnitureGeo();
  const yellow = paint(0.42, 0.22, 0.015);
  const flood = paint(0.3, 0.3, 0.3, 8, MODE.lamp, 0.85, 0.93, 1);
  const red = paint(0.2, 0, 0, 5, MODE.chase, 1, 0.08, 0.04);
  for (const x of [-7, 7]) {
    for (const z of [-5, 5]) box(g, x, -1, z, 0.55, 29, 0.55, 0, yellow);
    beam(g, [x, 3, -5], [x, 15, 5], 0.2, yellow);
    beam(g, [x, 15, -5], [x, 27, 5], 0.2, yellow);
    beam(g, [x, 28, -5], [x, 28, 5], 0.45, yellow);
  }
  for (const z of [-5, 5]) beam(g, [-7, 27, z], [7, 27, z], 0.45, yellow);
  // boom over the water
  for (const x of [-1.6, 1.6]) {
    beam(g, [x, 28.5, -14], [x, 28.5, 30], 0.4, yellow);
    beam(g, [x, 28.5, 30], [0, 42, 0], 0.09, steel);
    beam(g, [x, 28.5, -14], [0, 42, 0], 0.09, steel);
  }
  for (let z = -12; z < 30; z += 4) beam(g, [-1.6, 28.5, z], [1.6, 28.5, z + 4], 0.12, yellow);
  beam(g, [-2, 28, 0], [0, 42, 0], 0.3, yellow);
  beam(g, [2, 28, 0], [0, 42, 0], 0.3, yellow);
  box(g, 0, 29, -11, 2.4, 2.6, 2.8, 0, paint(0.2, 0.2, 0.2));
  box(g, 0, 25.6, 12, 1.3, 1.9, 1.3, 0, paint(0.1, 0.1, 0.1, 1.8, MODE.lamp, 1, 0.75, 0.4), true);
  beam(g, [0, 25.6, 17], [0, 14, 17], 0.04, dark);
  box(g, 0, 12.6, 17, 1.25, 1.4, 3, 0, paint(0.22, 0.04, 0.02), true);
  for (const x of [-6.4, 6.4]) box(g, x, 27.3, 5.6, 0.45, 0.35, 0.2, 0, flood, true);
  box(g, 0, 42, 0, 0.2, 0.3, 0.2, 0, red);
  box(g, 0, 29.1, 30, 0.2, 0.3, 0.2, 0, red);
  return g;
}

/** Spans a road: scaled sideways to its width (built for a 14 m carriageway). */
function gantry(): Geo {
  const g = furnitureGeo();
  for (const x of [-8.4, 8.4]) box(g, x, -0.5, 0, 0.18, 7.3, 0.18, 0, steel);
  for (const y of [5.9, 6.8]) beam(g, [-8.4, y, 0], [8.4, y, 0], 0.1, steel);
  for (let x = -8.4; x < 8.3; x += 1.4) beam(g, [x, 5.9, 0], [x + 1.4, 6.8, 0], 0.05, steel);
  for (const [x, w] of [
    [-4, 2.9],
    [3.6, 2.4],
  ]) {
    for (const face of [-1, 1]) {
      box(g, x, 5.15, face * 0.16, w, 1.55, 0.03, 0, paint(0.006, 0.07, 0.05, 0.3, MODE.lamp, 0.02, 0.4, 0.28), true);
      box(g, x - w * 0.15, 6.2, face * 0.2, w * 0.6, 0.14, 0.01, 0, paint(0.6, 0.65, 0.62, 0.8, MODE.lamp));
      box(g, x - w * 0.3, 5.85, face * 0.2, w * 0.45, 0.14, 0.01, 0, paint(0.6, 0.65, 0.62, 0.8, MODE.lamp));
      box(g, x + w * 0.65, 5.4, face * 0.2, 0.09, 0.65, 0.01, 0, paint(0.6, 0.65, 0.62, 0.8, MODE.lamp));
      box(g, x + w * 0.65, 6.05, face * 0.2, 0.25, 0.09, 0.01, 0, paint(0.6, 0.65, 0.62, 0.8, MODE.lamp));
    }
  }
  return g;
}

function billboardFrame(): Geo {
  const g = furnitureGeo();
  for (const x of [-3, 3]) box(g, x, -0.5, -0.2, 0.14, 4, 0.14, 0, steel);
  box(g, 0, 3.4, -0.08, 5.2, 2.75, 0.08, 0, dark, true);
  for (const x of [-3.4, 0, 3.4]) {
    beam(g, [x, 6.2, 0], [x, 6.45, 0.8], 0.04, steel);
    box(g, x, 6.38, 0.8, 0.18, 0.09, 0.1, 0, paint(0.3, 0.3, 0.3, 5, MODE.lamp, 0.9, 0.95, 1), true);
  }
  return g;
}

/** Backing box for a wall-mounted sign; the prop sits at the sign's centre. */
function neonBox(): Geo {
  const g = furnitureGeo();
  box(g, 0, -0.9, -0.1, 1.78, 1.8, 0.09, 0, dark, true);
  for (const x of [-1.2, 1.2]) box(g, x, -0.05, -0.26, 0.05, 0.1, 0.16, 0, steel);
  return g;
}

/** A card whose atlas cell is offset per instance. */
function cardProto(u0: number, v0: number, u1: number, v1: number, w: number, y: number, h: number, z: number): Geo {
  const g = new Geo({ uv: 2 });
  quad(g, [-w / 2, y, z], [w / 2, y, z], [w / 2, y + h, z], [-w / 2, y + h, z]);
  // overwrite the uv tail written by quad()
  const uvs = [u0, v0, u1, v0, u1, v1, u0, v1];
  for (let i = 0; i < 4; i++) {
    g.data[i * g.stride + 6] = uvs[i * 2];
    g.data[i * g.stride + 7] = uvs[i * 2 + 1];
  }
  return g;
}

// ---------------------------------------------------------------- pools

export interface PropMaterials {
  furniture: Material;
  ad: Material;
  neon: Material;
}

interface Pool {
  mesh: InstancedMesh;
  /** Chunks from the camera within which this pool is filled. */
  reach: number;
  variant: InstancedBufferAttribute | null;
  tinted: boolean;
  /** Cheap stand-in used beyond `Props.near` chunks, or -1. */
  far: number;
}

interface Debris {
  index: number;
  t: number;
  p: Vector3;
  v: Vector3;
  axis: Vector3;
  angle: number;
  spin: number;
  base: Quaternion;
  scale: Vector3;
}

export interface SignCell {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  color: number;
}

const hit = {} as RoadHit;

export class Props {
  readonly pools: Pool[] = [];
  readonly emitters: Emitter[] = [];
  readonly halos: Halo[] = [];
  /** Halo and emitter owned by each prop, so breaking it puts the light out. */
  readonly haloOf = new Map<number, number>();
  readonly emitterOf = new Map<number, Emitter>();
  private world: World;
  private matrix: Float32Array;
  private tint: Float32Array;
  private variant: Uint8Array;
  private pool: Int8Array;
  private extra: Int8Array;
  private slot: Int32Array;
  private extraSlot: Int32Array;
  private broken: Uint8Array;
  private debris: Debris[] = [];
  private m = new Matrix4();
  private q = new Quaternion();
  private q2 = new Quaternion();
  private p = new Vector3();
  private sc = new Vector3();

  private casters: InstancedMesh[] = [];
  /** Chunk rings drawn with full planting; further out the stand-ins take over. */
  near = 1;

  setShadows(on: boolean): void {
    for (const m of this.casters) m.castShadow = m.receiveShadow = on;
  }

  constructor(world: World, mats: PropMaterials, neon: SignCell[], shadows: boolean) {
    this.world = world;
    const n = world.props.length;
    this.matrix = new Float32Array(n * 16);
    this.tint = new Float32Array(n * 3);
    this.variant = new Uint8Array(n);
    this.pool = new Int8Array(n).fill(-1);
    this.extra = new Int8Array(n).fill(-1);
    this.slot = new Int32Array(n).fill(-1);
    this.extraSlot = new Int32Array(n).fill(-1);
    this.broken = new Uint8Array(n);

    const count = new Map<string, number>();
    const e = new Euler();
    const c = new Color();
    for (let i = 0; i < n; i++) {
      const prop = world.props[i];
      const key = this.keyOf(prop);
      count.set(key, (count.get(key) ?? 0) + 1);
      let rot = prop.rot;
      let sx = prop.scale;
      const r = rng(prop.seed + 17);
      if (
        prop.kind === 'lamp' ||
        prop.kind === 'signal' ||
        prop.kind === 'gantry' ||
        prop.kind === 'busstop' ||
        prop.kind === 'bench'
      ) {
        const road = world.nearestRoad(prop.x, prop.z, prop.y + 1, 30, hit);
        if (road) {
          if (prop.kind === 'gantry') {
            rot = road.heading;
            sx = (world.edges[road.edge].width / 2 + 1.4) / 8.4;
          } else if (road.dist > 0.6) rot = Math.atan2(road.x - prop.x, road.z - prop.z);
        }
      }
      e.set(0, rot, 0);
      this.q.setFromEuler(e);
      const fixed = prop.kind === 'gantry';
      this.m.compose(
        this.p.set(prop.x, prop.y, prop.z),
        this.q,
        this.sc.set(sx, fixed ? 1 : prop.scale, fixed ? 1 : prop.scale),
      );
      this.m.toArray(this.matrix, i * 16);
      const organic = prop.kind === 'tree' || prop.kind === 'palm' || prop.kind === 'pine' || prop.kind === 'rock';
      if (organic) c.setRGB(range(r, 0.75, 1.3), range(r, 0.8, 1.2), range(r, 0.75, 1.15));
      else c.setRGB(1, 1, 1);
      c.toArray(this.tint, i * 3);
      this.variant[i] = prop.seed % (prop.kind === 'billboard' ? 8 : 16);
      this.addLight(i, prop, rot, neon);
    }

    const add = (
      key: string,
      geo: Geo,
      material: Material,
      reach: number,
      o: { variant?: boolean; tinted?: boolean; cast?: boolean } = {},
    ) => {
      const cap = count.get(key);
      if (!cap) return -1;
      const built = geo.build() as BufferGeometry;
      const mesh = new InstancedMesh(built, material, cap);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.castShadow = shadows && !!o.cast;
      mesh.receiveShadow = shadows && !!o.cast;
      if (o.cast) this.casters.push(mesh);
      mesh.name = `prop:${key}`;
      let variant: InstancedBufferAttribute | null = null;
      if (o.variant) {
        variant = new InstancedBufferAttribute(new Float32Array(cap), 1);
        variant.setUsage(DynamicDrawUsage);
        built.setAttribute('aVar', variant);
      }
      if (o.tinted) {
        mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
        mesh.instanceColor.setUsage(DynamicDrawUsage);
      }
      this.pools.push({ mesh, reach, variant, tinted: !!o.tinted, far: -1 });
      return this.pools.length - 1;
    };

    const ids = new Map<string, number>();
    const f = mats.furniture;
    const protos: Array<[string, () => Geo, number, { tinted?: boolean; cast?: boolean }]> = [
      ['lantern', lantern, 3, {}],
      ['signal', signal, 2, {}],
      ['tree', tree, 2, { tinted: true, cast: true }],
      ['pine', pine, 3, { tinted: true, cast: true }],
      ['palm', palm, 3, { tinted: true, cast: true }],
      ['bench', bench, 1, {}],
      ['bollard', bollard, 1, {}],
      ['hydrant', hydrant, 1, {}],
      ['cone', cone, 1, {}],
      ['barrier', barrier, 2, { cast: true }],
      ['crate', crate, 1, { cast: true }],
      ['fence', fence, 1, {}],
      ['busstop', busstop, 2, { cast: true }],
      ['rock', rock, 2, { tinted: true, cast: true }],
      ['crane', crane, 6, { cast: true }],
      ['gantry', gantry, 3, {}],
      ['billboard', billboardFrame, 3, { cast: true }],
      ['neon', neonBox, 2, {}],
    ];
    for (const [key, make, reach, o] of protos) {
      if (count.has(key)) ids.set(key, add(key, make(), f, reach, o));
    }
    for (const d of Object.keys(LAMP_COLOR) as DistrictId[]) {
      if (count.has(`lamp:${d}`)) ids.set(`lamp:${d}`, add(`lamp:${d}`, roadLamp(d), f, 3));
    }
    for (const [key, make] of [
      ['tree', treeFar],
      ['pine', pineFar],
      ['palm', palmFar],
    ] as const) {
      const base = ids.get(key) ?? -1;
      if (base < 0) continue;
      count.set(`${key}:far`, count.get(key) as number);
      this.pools[base].far = add(`${key}:far`, make(), f, this.pools[base].reach, { tinted: true });
    }
    for (let i = 0; i < n; i++) this.pool[i] = ids.get(this.keyOf(world.props[i])) ?? -1;

    // billboard faces and neon boards are second instances of the same prop, textured from an atlas
    for (const [kind, geo, material] of [
      ['billboard', cardProto(0.002, 0.8765, 0.998, 0.9985, 10, 3.5, 2.55, 0.02), mats.ad],
      ['neon', cardProto(2 / 2048, 1 - 254 / 2048, 510 / 2048, 1 - 2 / 2048, 3.4, -0.85, 1.7, 0.02), mats.neon],
    ] as const) {
      const total = count.get(kind);
      if (!total) continue;
      count.set(`${kind}:face`, total);
      const id = add(`${kind}:face`, geo, material, kind === 'billboard' ? 3 : 2, { variant: true });
      for (let i = 0; i < n; i++) if (world.props[i].kind === kind) this.extra[i] = id;
    }
  }

  private keyOf(p: Prop): string {
    if (p.kind !== 'lamp') return p.kind;
    const d = this.world.district(p.x, p.z);
    return d === 'lantern' ? 'lantern' : `lamp:${d}`;
  }

  private addLight(i: number, p: Prop, rot: number, neon: SignCell[]): void {
    const s = p.scale;
    const fx = Math.sin(rot);
    const fz = Math.cos(rot);
    const d = this.world.district(p.x, p.z);
    const halo = (x: number, y: number, z: number, size: number, c: readonly number[], gain: number, mode: number) => {
      this.haloOf.set(i, this.halos.length);
      this.halos.push({ x, y, z, size, r: c[0] * gain, g: c[1] * gain, b: c[2] * gain, mode });
    };
    const light = (
      x: number,
      y: number,
      z: number,
      c: readonly number[],
      gain: number,
      pool: number,
      k: number,
      width: number,
    ) => {
      const e = { x, y, z, r: c[0] * gain, g: c[1] * gain, b: c[2] * gain, pool, k, width, off: false };
      this.emitterOf.set(i, e);
      this.emitters.push(e);
    };
    if (p.kind === 'lamp') {
      const c = LAMP_COLOR[d];
      const [, hy, hz] = d === 'lantern' ? LAMP_HEAD.lantern : LAMP_HEAD.road;
      const x = p.x + fx * hz * s;
      const z = p.z + fz * hz * s;
      const y = p.y + hy * s;
      if (d === 'lantern') {
        light(x, y, z, c, 3.4, 11, 0.28, 0.45);
        halo(x, y, z, 1.5, c, 1.5, MODE.lamp);
      } else {
        light(x, y, z, c, 5, 18, 0.24, 0.5);
        halo(x, y - 0.15, z, 1.9, c, 1.6, MODE.lamp);
      }
    } else if (p.kind === 'signal') {
      const c = [1, 0.48, 0.03];
      light(p.x + fx * 4.4 * s, p.y + 5.4, p.z + fz * 4.4 * s, c, 1.6, 7, 0.18, 0.25);
      this.emitterOf.delete(i);
      halo(p.x + fx * 4.4 * s, p.y + 5.45, p.z + fz * 4.4 * s, 0.9, c, 1.4, MODE.amber);
    } else if (p.kind === 'neon') {
      const cell = neon[p.seed % 16];
      const col = new Color(cell.color);
      light(p.x + fx * 0.8, p.y, p.z + fz * 0.8, [col.r, col.g, col.b], 3.4, 10, 0.16, 1.1 * s);
    } else if (p.kind === 'billboard') {
      light(p.x + fx * 2.5, p.y + 5, p.z + fz * 2.5, [0.75, 0.85, 1], 0.8, 9, 0.35, 2.4);
    } else if (p.kind === 'busstop') {
      light(p.x + fx * 0.8, p.y + 2.4, p.z + fz * 0.8, [0.45, 0.8, 1], 1.4, 7, 0.4, 0.8);
    } else if (p.kind === 'crane') {
      light(p.x + fx * 6, p.y + 26, p.z + fz * 6, [0.8, 0.9, 1], 4, 34, 0.35, 0.8);
      halo(p.x, p.y + 42.4, p.z, 1.6, [2.4, 0.1, 0.05], 1, MODE.chase);
    }
  }

  /** Rebuild every pool from the chunks now in reach. `list` yields prop indices with their ring distance. */
  refill(list: ReadonlyArray<{ props: number[]; ring: number }>): void {
    for (const p of this.pools) p.mesh.count = 0;
    this.slot.fill(-1);
    this.extraSlot.fill(-1);
    for (const chunk of list) {
      for (let k = 0; k < chunk.props.length; k++) {
        const i = chunk.props[k];
        this.place(i, this.pool[i], chunk.ring, this.slot);
        this.place(i, this.extra[i], chunk.ring, this.extraSlot);
      }
    }
    for (const p of this.pools) {
      p.mesh.instanceMatrix.needsUpdate = true;
      if (p.mesh.instanceColor) p.mesh.instanceColor.needsUpdate = true;
      if (p.variant) p.variant.needsUpdate = true;
      p.mesh.visible = p.mesh.count > 0;
    }
  }

  private place(i: number, id: number, ring: number, slots: Int32Array): void {
    if (id < 0) return;
    let p = this.pools[id];
    if (ring > p.reach) return;
    // stand-ins are never knocked about, so they keep no slot
    const stand = p.far >= 0 && ring > this.near;
    if (stand) p = this.pools[p.far];
    const s = p.mesh.count++;
    if (!stand) slots[i] = s;
    const out = p.mesh.instanceMatrix.array as Float32Array;
    for (let k = 0; k < 16; k++) out[s * 16 + k] = this.matrix[i * 16 + k];
    if (p.tinted && p.mesh.instanceColor) {
      const c = p.mesh.instanceColor.array as Float32Array;
      c[s * 3] = this.tint[i * 3];
      c[s * 3 + 1] = this.tint[i * 3 + 1];
      c[s * 3 + 2] = this.tint[i * 3 + 2];
    }
    if (p.variant) (p.variant.array as Float32Array)[s] = this.variant[i];
  }

  /** Knock a prop flying. Returns its emitter if a light just went out. */
  knock(i: number, vx: number, vz: number): Emitter | null {
    const prop = this.world.props[i];
    if (!prop || this.broken[i]) return null;
    this.broken[i] = 1;
    const speed = Math.hypot(vx, vz);
    const heavy =
      prop.kind === 'lamp' ||
      prop.kind === 'signal' ||
      prop.kind === 'tree' ||
      prop.kind === 'billboard' ||
      prop.kind === 'neon';
    let d = this.debris.find((x) => x.index < 0);
    if (!d) {
      if (this.debris.length >= 48) d = this.debris[0];
      else {
        d = {
          index: -1,
          t: 0,
          p: new Vector3(),
          v: new Vector3(),
          axis: new Vector3(),
          angle: 0,
          spin: 0,
          base: new Quaternion(),
          scale: new Vector3(),
        };
        this.debris.push(d);
      }
    }
    this.m.fromArray(this.matrix, i * 16);
    this.m.decompose(d.p, d.base, d.scale);
    d.index = i;
    d.t = 0;
    d.angle = 0;
    d.v.set(vx * (heavy ? 0.25 : 0.7), heavy ? 1.5 : 3 + speed * 0.12, vz * (heavy ? 0.25 : 0.7));
    d.axis.set(vz, 0, -vx);
    if (d.axis.lengthSq() < 0.01) d.axis.set(1, 0, 0);
    d.axis.normalize();
    d.spin = heavy ? 1.2 : 5 + speed * 0.15;
    const e = this.emitterOf.get(i);
    if (e) e.off = true;
    return e ?? null;
  }

  isBroken(i: number): boolean {
    return this.broken[i] === 1;
  }

  update(dt: number): void {
    for (const d of this.debris) {
      if (d.index < 0) continue;
      d.t += dt;
      const i = d.index;
      const prop = this.world.props[i];
      const floor = prop.y + 0.12;
      d.v.y -= 18 * dt;
      d.p.addScaledVector(d.v, dt);
      let resting = false;
      if (d.p.y <= floor) {
        d.p.y = floor;
        d.v.y = d.v.y < -3 ? -d.v.y * 0.25 : 0;
        d.v.x *= 1 - Math.min(1, 5 * dt);
        d.v.z *= 1 - Math.min(1, 5 * dt);
        d.spin *= 1 - Math.min(1, 4 * dt);
        // topple to lie flat
        const flat = Math.PI / 2 + Math.round((d.angle - Math.PI / 2) / Math.PI) * Math.PI;
        d.angle += (flat - d.angle) * Math.min(1, 9 * dt);
        resting = d.t > 1.6;
      }
      d.angle += d.spin * dt;
      this.q2.setFromAxisAngle(d.axis, d.angle);
      this.q.multiplyQuaternions(this.q2, d.base);
      this.m.compose(d.p, this.q, d.scale);
      this.m.toArray(this.matrix, i * 16);
      this.write(i, this.pool[i], this.slot);
      this.write(i, this.extra[i], this.extraSlot);
      if (resting || d.t > 4) d.index = -1;
    }
  }

  private write(i: number, id: number, slots: Int32Array): void {
    if (id < 0 || slots[i] < 0) return;
    const mesh = this.pools[id].mesh;
    const out = mesh.instanceMatrix.array as Float32Array;
    for (let k = 0; k < 16; k++) out[slots[i] * 16 + k] = this.matrix[i * 16 + k];
    mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const p of this.pools) {
      p.mesh.geometry.dispose();
      p.mesh.dispose();
    }
    this.pools.length = 0;
  }
}
