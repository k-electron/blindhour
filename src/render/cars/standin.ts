/**
 * Procedural car bodies: lofted hull, glass house, arches, lamps, spoilers and kits.
 * Used for any body style whose GLB is missing.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Matrix4,
  TorusGeometry,
  Vector3,
} from 'three/webgpu';
import type { BodyStyle } from '../../contracts/game';
import { append, PART, type Raw, raw } from './mesh';

export interface Shape {
  length: number;
  width: number;
  height: number;
  /** Nose, bonnet-at-screen, deck-at-rear-screen, tail heights (m). */
  nose: number;
  cowl: number;
  deck: number;
  tail: number;
  /** Glass house: windscreen base, roof front, roof rear, rear screen base (fraction of half length). */
  cab: [number, number, number, number];
  wheel: number;
  axle: number;
  ride: number;
}

const S = (
  length: number,
  width: number,
  height: number,
  nose: number,
  cowl: number,
  deck: number,
  tail: number,
  cab: [number, number, number, number],
  wheel = 0.34,
  ride = 0.2,
  axle = 0.62,
): Shape => ({ length, width, height, nose, cowl, deck, tail, cab, wheel, ride, axle });

export const SHAPES: Record<BodyStyle, Shape> = {
  hatch: S(4.1, 1.8, 1.45, 0.62, 0.92, 0.98, 0.9, [0.42, 0.08, -0.62, -0.94]),
  coupe: S(4.45, 1.86, 1.3, 0.56, 0.84, 0.92, 0.86, [0.32, -0.04, -0.34, -0.72]),
  muscle: S(4.9, 1.96, 1.36, 0.72, 0.9, 0.96, 0.9, [0.16, -0.14, -0.46, -0.74], 0.36),
  sedan: S(4.8, 1.86, 1.44, 0.64, 0.9, 0.98, 0.92, [0.34, 0.04, -0.4, -0.68]),
  super: S(4.5, 2.0, 1.16, 0.44, 0.7, 0.9, 0.84, [0.46, 0.04, -0.2, -0.66], 0.35, 0.15),
  hyper: S(4.6, 2.04, 1.12, 0.42, 0.66, 0.88, 0.8, [0.52, 0.08, -0.18, -0.7], 0.36, 0.14),
  wagon: S(4.7, 1.86, 1.48, 0.62, 0.9, 0.98, 0.94, [0.34, 0.04, -0.82, -0.96]),
  van: S(4.9, 2.0, 2.25, 0.9, 1.15, 1.2, 1.2, [0.86, 0.6, -0.94, -0.98], 0.36, 0.3),
  suv: S(4.7, 1.98, 1.8, 0.92, 1.14, 1.2, 1.14, [0.36, 0.14, -0.82, -0.96], 0.4, 0.34),
  truck: S(5.4, 2.02, 1.92, 0.96, 1.16, 1.0, 1.0, [0.4, 0.2, -0.14, -0.2], 0.42, 0.38),
  bus: S(10.5, 2.5, 3.1, 1.15, 1.25, 1.25, 1.25, [0.99, 0.95, -0.95, -0.98], 0.5, 0.35, 0.7),
  taxi: S(4.8, 1.86, 1.48, 0.66, 0.92, 1.0, 0.94, [0.34, 0.04, -0.44, -0.7]),
  police: S(4.9, 1.92, 1.44, 0.66, 0.9, 0.98, 0.92, [0.32, 0.02, -0.4, -0.68], 0.36),
  policesuv: S(4.85, 2.02, 1.82, 0.96, 1.16, 1.22, 1.16, [0.36, 0.14, -0.82, -0.96], 0.41, 0.34),
};

/** Stitch rings (same point count, ordered around the section) into a smooth shell. */
function loft(rings: number[][][], caps: boolean): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const m = rings[0].length;
  for (const r of rings) for (const p of r) pos.push(p[0], p[1], p[2]);
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < m; j++) {
      const a = i * m + j;
      const b = i * m + ((j + 1) % m);
      idx.push(a, b, a + m, b, b + m, a + m);
    }
  }
  if (caps) {
    for (const [ri, dir] of [
      [0, -1],
      [rings.length - 1, 1],
    ] as const) {
      const base = pos.length / 3;
      for (const p of rings[ri]) pos.push(p[0], p[1], p[2]);
      for (let j = 1; j < m - 1; j++) {
        if (dir < 0) idx.push(base, base + j + 1, base + j);
        else idx.push(base, base + j, base + j + 1);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Hull cross-section, counter-clockwise looking down +Z. */
function ring(z: number, hw: number, yb: number, yt: number): number[][] {
  const h = yt - yb;
  const half: number[][] = [
    [0, yb],
    [hw * 0.8, yb],
    [hw * 0.97, yb + h * 0.16],
    [hw, yb + h * 0.5],
    [hw * 0.965, yb + h * 0.78],
    [hw * 0.86, yt - h * 0.05],
    [hw * 0.45, yt],
  ];
  const out: number[][] = half.map((p) => [p[0], p[1], z]);
  out.push([0, yt + 0.015, z]);
  for (let i = half.length - 1; i > 0; i--) out.push([-half[i][0], half[i][1], z]);
  return out;
}

function box(out: Raw, part: number, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0) {
  const g = new BoxGeometry(w, h, d);
  const m = new Matrix4().makeRotationY(ry);
  m.multiply(new Matrix4().makeRotationX(rx));
  m.setPosition(x, y, z);
  append(out, g, part, m);
  g.dispose();
}

export interface StandIn {
  paint: Raw;
  glass: Raw;
  detail: Raw;
  heads: Vector3[];
  tails: Vector3[];
  bars: Vector3[];
}

export function standIn(style: BodyStyle): StandIn {
  const s = SHAPES[style];
  const paint = raw();
  const glass = raw();
  const detail = raw();
  const hl = s.length / 2;
  const hw = s.width / 2;
  const yb = s.ride;
  const axleZ = hl * s.axle;
  const [c0, c1, c2, c3] = s.cab;
  // Hull: nose -> cowl -> under the cabin -> deck -> tail, pinched at both ends.
  const stations: Array<[number, number, number, number]> = [
    [-1, 0.82, yb + 0.14, s.tail - 0.06],
    [-0.965, 0.92, yb + 0.05, s.tail],
    [-s.axle, 1.0, yb, Math.max(s.tail, s.deck) + 0.01],
    [Math.min(c3, -0.4), 0.985, yb, s.deck],
    [-0.1, 0.95, yb, (s.deck + s.cowl) / 2 - 0.02],
    [Math.max(c0, 0.2), 0.965, yb, s.cowl],
    [s.axle, 1.0, yb, (s.cowl + s.nose) / 2 + 0.05],
    [0.93, 0.93, yb + 0.02, s.nose + 0.03],
    [1, 0.78, yb + 0.12, s.nose - 0.07],
  ];
  stations.sort((a, b) => a[0] - b[0]);
  append(
    paint,
    loft(
      stations.map(([z, w, b, t]) => ring(z * hl, hw * w, b, t)),
      true,
    ),
    PART.paint,
  );

  // Glass house.
  const roofY = s.height;
  const bus = style === 'bus' || style === 'van';
  const cabW = hw * 0.9;
  const roofW = hw * (bus ? 0.88 : 0.7);
  const cabRing = (z: number, top: number, w: number, base: number): number[][] => [
    [w, base - 0.06, z],
    [w * 0.985, base + 0.02, z],
    [Math.min(w, roofW + (w - roofW) * 0.25), top - 0.05, z],
    [roofW * 0.7, top, z],
    [0, top + 0.012, z],
    [-roofW * 0.7, top, z],
    [-Math.min(w, roofW + (w - roofW) * 0.25), top - 0.05, z],
    [-w * 0.985, base + 0.02, z],
    [-w, base - 0.06, z],
  ];
  const mid = (a: number, b: number, t: number) => a + (b - a) * t;
  append(
    glass,
    loft(
      [
        cabRing(c3 * hl, s.deck + 0.02, cabW * 0.94, s.deck),
        cabRing(mid(c3, c2, 0.55) * hl, mid(s.deck, roofY, 0.72), cabW, s.deck),
        cabRing(c2 * hl, roofY - 0.012, cabW, mid(s.deck, s.cowl, 0.3)),
        cabRing(c1 * hl, roofY - 0.012, cabW, mid(s.deck, s.cowl, 0.7)),
        cabRing(mid(c1, c0, 0.5) * hl, mid(roofY, s.cowl, 0.44), cabW * 0.985, s.cowl),
        cabRing(c0 * hl, s.cowl + 0.015, cabW * 0.93, s.cowl),
      ],
      false,
    ),
    PART.glass,
  );
  // Roof skin, A and C pillars, B pillar: painted.
  const roofRing = (z: number, y: number, w: number): number[][] => [
    [w, y - 0.045, z],
    [w * 0.72, y + 0.022, z],
    [0, y + 0.038, z],
    [-w * 0.72, y + 0.022, z],
    [-w, y - 0.045, z],
    [-w * 0.7, y - 0.03, z],
    [0, y - 0.02, z],
    [w * 0.7, y - 0.03, z],
  ];
  append(
    paint,
    loft(
      [
        roofRing(c2 * hl - 0.04, roofY - 0.012, roofW * 1.02),
        roofRing(((c1 + c2) / 2) * hl, roofY, roofW * 1.05),
        roofRing(c1 * hl + 0.04, roofY - 0.012, roofW * 1.02),
      ],
      true,
    ),
    PART.paint,
  );
  for (const side of [-1, 1]) {
    const pillar = (z0: number, y0: number, x0: number, z1: number, y1: number, x1: number, w: number) => {
      const dz = z1 - z0;
      const dy = y1 - y0;
      const dx = x1 - x0;
      const len = Math.hypot(dy, dz);
      box(paint, PART.paint, 0.05, w, len, side * (x0 + dx / 2), y0 + dy / 2, z0 + dz / 2, -Math.atan2(dy, dz));
    };
    pillar(c0 * hl, s.cowl, cabW * 0.93, c1 * hl, roofY - 0.03, roofW * 1.04, 0.07);
    pillar(c3 * hl, s.deck, cabW * 0.93, c2 * hl, roofY - 0.03, roofW * 1.04, 0.14);
    const bz = ((c1 + c2) / 2) * hl;
    pillar(bz, s.deck, cabW, bz + 0.001, roofY - 0.04, roofW * 1.05, 0.02);
    box(
      paint,
      PART.paint,
      0.06,
      roofY - s.deck - 0.05,
      0.1,
      side * (cabW + roofW) * 0.505,
      (roofY + s.deck) / 2,
      bz,
      0,
      0,
    );
    // Mirrors
    box(paint, PART.paint, 0.2, 0.11, 0.12, side * (hw + 0.09), s.cowl + 0.08, c0 * hl - 0.14, 0, side * 0.2);
    // Wheel arches and sill
    for (const az of [axleZ, -axleZ]) {
      const arch = new TorusGeometry(s.wheel * 1.14, 0.05, 6, 14, Math.PI);
      const m = new Matrix4().makeRotationY(Math.PI / 2);
      m.setPosition(side * (hw * 0.985), s.wheel, az);
      append(detail, arch, PART.trim, m);
      arch.dispose();
      const well = new CylinderGeometry(s.wheel * 1.12, s.wheel * 1.12, 0.04, 14, 1, false, 0, Math.PI);
      const m2 = new Matrix4().makeRotationZ(Math.PI / 2);
      m2.setPosition(side * (hw * 0.96), s.wheel, az);
      append(detail, well, PART.trim, m2);
      well.dispose();
    }
    box(detail, PART.trim, 0.08, 0.13, axleZ * 2 - s.wheel * 2.4, side * (hw * 0.95), yb + 0.07, 0);
  }
  // Grille, diffuser, plate, exhausts
  box(detail, PART.trim, s.width * 0.46, 0.17, 0.05, 0, yb + 0.22, hl - 0.015);
  box(detail, PART.chrome, s.width * 0.3, 0.02, 0.055, 0, yb + 0.25, hl - 0.012);
  box(detail, PART.trim, s.width * 0.72, 0.16, 0.06, 0, yb + 0.12, -hl + 0.02);
  box(detail, PART.chrome, 0.42, 0.13, 0.02, 0, s.tail - 0.27, -hl - 0.005);
  for (const x of [-hw * 0.5, hw * 0.5]) {
    const pipe = new CylinderGeometry(0.075, 0.075, 0.16, 10);
    const m = new Matrix4().makeRotationX(Math.PI / 2);
    m.setPosition(x, yb + 0.12, -hl - 0.02);
    append(detail, pipe, PART.chrome, m);
    pipe.dispose();
  }
  // Lamps
  const heads: Vector3[] = [];
  const tails: Vector3[] = [];
  const hy = s.nose - 0.13;
  const ty = s.tail - 0.13;
  for (const side of [-1, 1]) {
    box(detail, PART.head, s.width * 0.2, 0.075, 0.09, side * hw * 0.55, hy, hl - 0.035, 0, side * 0.2);
    heads.push(new Vector3(side * hw * 0.56, hy, hl + 0.03));
    box(detail, PART.tail, s.width * 0.25, 0.07, 0.06, side * hw * 0.55, ty, -hl - 0.0);
    tails.push(new Vector3(side * hw * 0.56, ty, -hl - 0.04));
  }
  box(detail, PART.tail, s.width * 0.36, 0.02, 0.05, 0, ty + 0.015, -hl - 0.0);
  // Spoilers
  const deckY = Math.max(s.deck, s.tail);
  box(paint, PART.spoiler + 1, s.width * 0.76, 0.045, 0.2, 0, s.tail + 0.035, -hl + 0.14, 0.2);
  for (const x of [-0.5, 0.5]) box(detail, PART.spoiler + 2, 0.06, 0.2, 0.1, x * hw, deckY + 0.1, -hl + 0.26);
  box(paint, PART.spoiler + 2, s.width * 0.86, 0.035, 0.26, 0, deckY + 0.21, -hl + 0.22, 0.12);
  for (const x of [-0.56, 0.56]) box(detail, PART.spoiler + 3, 0.045, 0.34, 0.12, x * hw, deckY + 0.17, -hl + 0.24);
  box(paint, PART.spoiler + 3, s.width * 0.98, 0.04, 0.34, 0, deckY + 0.36, -hl + 0.18, 0.18);
  for (const x of [-1, 1]) box(detail, PART.spoiler + 3, 0.03, 0.16, 0.36, x * hw * 0.98, deckY + 0.34, -hl + 0.18);
  // Kits: 1 splitter and skirts, 2 adds flares and a canard.
  for (const k of [1, 2]) {
    box(detail, PART.kit + k, s.width * 0.96, 0.035, 0.34, 0, yb + 0.02, hl - 0.1);
    for (const side of [-1, 1]) {
      box(paint, PART.kit + k, 0.09, 0.1, axleZ * 2 - s.wheel * 2.5, side * hw * 1.0, yb + 0.1, 0);
      if (k === 2) {
        for (const az of [axleZ, -axleZ]) {
          const flare = new TorusGeometry(s.wheel * 1.22, 0.085, 6, 14, Math.PI);
          const m = new Matrix4().makeRotationY(Math.PI / 2);
          m.setPosition(side * hw * 0.99, s.wheel, az);
          append(paint, flare, PART.kit + k, m);
          flare.dispose();
        }
        box(detail, PART.kit + k, 0.22, 0.025, 0.18, side * hw * 0.9, yb + 0.3, hl - 0.13, -0.25, side * 0.3);
      }
    }
  }
  // Roof furniture
  const bars: Vector3[] = [];
  if (style === 'police' || style === 'policesuv') {
    const z = ((c1 + c2) / 2) * hl;
    box(detail, PART.trim, roofW * 1.6, 0.05, 0.3, 0, roofY + 0.06, z);
    box(detail, PART.barR, roofW * 0.7, 0.1, 0.24, -roofW * 0.4, roofY + 0.13, z);
    box(detail, PART.barB, roofW * 0.7, 0.1, 0.24, roofW * 0.4, roofY + 0.13, z);
    bars.push(new Vector3(-roofW * 0.45, roofY + 0.14, z), new Vector3(roofW * 0.45, roofY + 0.14, z));
    box(detail, PART.trim, s.width * 0.6, 0.3, 0.05, 0, yb + 0.3, hl + 0.05);
  }
  if (style === 'taxi') box(detail, PART.head, 0.6, 0.17, 0.24, 0, roofY + 0.12, ((c1 + c2) / 2) * hl);
  if (style === 'truck') {
    for (const side of [-1, 1])
      box(paint, PART.paint, 0.1, 0.34, hl * 0.72, side * (hw - 0.06), s.deck + 0.15, -hl * 0.6);
    box(paint, PART.paint, s.width - 0.1, 0.34, 0.1, 0, s.deck + 0.15, -hl * 0.97);
  }
  return { paint, glass, detail, heads, tails, bars };
}

/** Tyre + rim + brake disc, axis along X, outer face at +X. */
export function standInWheel(style: number, radius = 1, width = 1): Raw {
  const out = raw();
  const r = radius;
  const prof: Array<[number, number]> = [
    [-0.5, 0.66],
    [-0.5, 0.9],
    [-0.36, 1.0],
    [0.36, 1.0],
    [0.5, 0.9],
    [0.5, 0.68],
  ];
  const seg = 20;
  const circle = (x: number, rr: number) =>
    Array.from({ length: seg }, (_, i) => {
      const a = (i / seg) * Math.PI * 2;
      return [x, Math.sin(a) * rr, Math.cos(a) * rr];
    });
  append(
    out,
    loft(
      prof.map(([x, rr]) => circle(x * width, rr * r)),
      false,
    ),
    PART.tyre,
  );
  // Rim lip and dished barrel
  append(
    out,
    loft(
      [
        circle(width * 0.5, r * 0.69),
        circle(width * 0.46, r * 0.62),
        circle(width * 0.1, r * 0.58),
        circle(width * 0.08, r * 0.1),
      ],
      false,
    ),
    PART.rim,
  );
  const spokes = [5, 6, 10, 3][style % 4];
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2;
    const thick = style === 2 ? 0.07 : style === 3 ? 0.3 : 0.15;
    box(
      out,
      PART.rim,
      width * 0.1,
      r * 0.56,
      r * thick,
      width * 0.34,
      Math.cos(a) * r * 0.36,
      Math.sin(a) * r * 0.36,
      a,
    );
  }
  const hub = new CylinderGeometry(r * 0.17, r * 0.19, width * 0.18, 10);
  const m = new Matrix4().makeRotationZ(-Math.PI / 2);
  m.setPosition(width * 0.36, 0, 0);
  append(out, hub, PART.rim, m);
  hub.dispose();
  const disc = new CylinderGeometry(r * 0.46, r * 0.46, width * 0.08, 14);
  const m2 = new Matrix4().makeRotationZ(-Math.PI / 2);
  m2.setPosition(width * 0.14, 0, 0);
  append(out, disc, PART.disc, m2);
  disc.dispose();
  return out;
}
