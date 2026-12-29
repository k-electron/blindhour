/** Building geometry and the street dressing that hangs off it (signs, shopfronts, billboards). */
import { Color } from 'three/webgpu';
import type { Building, RoadHit, World } from '../../contracts/world';
import { pick, type Rng, range, rng } from '../../core/rng';
import { STYLE } from './facadeMaterial';
import { beam, box, Geo, quad, type V3 } from './geo';
import type { Emitter } from './lights';
import { MODE } from './materials';
import { paint } from './roads';
import { parkedCar } from './street';
import type { Sign } from './textures';

export const facadeGeo = () => new Geo({ aUv: 4, aStyle: 4, aWin: 2, color: 3 });
export const signGeo = () => new Geo({ uv: 2, aSign: 2 });

export interface Buckets {
  facade: Geo;
  furniture: Geo;
  panel: Geo;
  tube: Geo;
  ad: Geo;
  stencil: Geo;
}

export interface Atlases {
  wide: Sign[];
  tall: Sign[];
  ads: Sign[];
  marks: Sign[];
}

export interface Halo {
  x: number;
  y: number;
  z: number;
  size: number;
  r: number;
  g: number;
  b: number;
  mode: number;
}

interface Placed {
  sign: Sign;
  /** Centre, facing direction and size. */
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  w: number;
  h: number;
  /** Blades stick out from the wall and read from both sides. */
  blade: boolean;
  flicker: number;
}

export interface Plan {
  /** Index 0..3 of the wall that faces the road, or -1. */
  front: number;
  shopfront: boolean;
  signs: Placed[];
  billboard: { sign: Sign; x: number; y: number; z: number; nx: number; nz: number; w: number; h: number } | null;
  emitters: Emitter[];
  halos: Halo[];
  /** A container stack carrying a floodlight mast. */
  flood: boolean;
}

interface Look {
  cw: number;
  ch: number;
  wx: number;
  wy: number;
  colors: number[];
}

const LOOKS: Record<Building['style'], Look> = {
  tower: { cw: 3.0, ch: 3.5, wx: 0.31, wy: 0.33, colors: [0x6d6a66, 0x8b8276, 0x565a63, 0x9a958c, 0x4f4742] },
  glass: { cw: 1.7, ch: 3.8, wx: 0.47, wy: 0.455, colors: [0x2b3947, 0x223140, 0x34404a, 0x1f2a36] },
  brick: { cw: 2.4, ch: 3.3, wx: 0.21, wy: 0.3, colors: [0x7a3b2a, 0x8a5136, 0x5d2f28, 0x93714d, 0x6b4638] },
  shop: { cw: 2.7, ch: 3.3, wx: 0.3, wy: 0.29, colors: [0x9c8f7c, 0x5f7a78, 0x8c5a52, 0xa89668, 0x6a6f86, 0x77806a] },
  warehouse: { cw: 5, ch: 2.2, wx: 0.36, wy: 0.2, colors: [0x6e747a, 0x51606b, 0x7b6a55, 0x5e6b58, 0x84857f] },
  house: { cw: 2.5, ch: 2.3, wx: 0.22, wy: 0.27, colors: [0xb8a98f, 0x8fa3ab, 0xa9867a, 0xc2bcae, 0x7f8f7a] },
  container: {
    cw: 3,
    ch: 3,
    wx: 0,
    wy: 0,
    colors: [0x8e2f1f, 0x1f4f73, 0x2f6b47, 0xb06a1c, 0x6d6f73, 0x8c8a80, 0x57336b],
  },
  tank: { cw: 3, ch: 3, wx: 0, wy: 0, colors: [0xa9aba6, 0x8e9698, 0xb3a58a] },
  parking: { cw: 8, ch: 3.1, wx: 0.48, wy: 0.27, colors: [0x84817a, 0x6f706e, 0x948b7d] },
};

const tmp = new Color();
const linear = (hex: number): [number, number, number] => {
  tmp.setHex(hex);
  return [tmp.r, tmp.g, tmp.b];
};

const hit = {} as RoadHit;

const MAST = 14;

/** Which container stacks carry floodlights: enough to light the yards, spread well apart. */
export function floodlitStacks(world: World): Set<number> {
  const picked = new Set<number>();
  const at: Building[] = [];
  world.buildings.forEach((b, i) => {
    if (b.style !== 'container' || at.some((o) => (o.x - b.x) ** 2 + (o.z - b.z) ** 2 < 36 ** 2)) return;
    at.push(b);
    picked.add(i);
  });
  return picked;
}

/** The mast stands on a corner of the stack, inside the footprint a car already cannot enter. */
function mastFoot(b: Building): [number, number] {
  const c = Math.cos(b.rot);
  const s = Math.sin(b.rot);
  return [b.x + b.hx * c + b.hz * s, b.z - b.hx * s + b.hz * c];
}

/** Wall colour, window seed and window grid of a building, shared with the far skyline. */
export function buildingLook(b: Building) {
  const r = rng(b.seed);
  const look = LOOKS[b.style];
  const base = linear(pick(r, look.colors));
  return { base, seed: r(), cw: look.cw, ch: look.ch, wx: look.wx, wy: look.wy };
}

export interface Tier {
  ox: number;
  oz: number;
  hx: number;
  hz: number;
  /** Top of this tier above the ground. */
  top: number;
}

/** Towers step back as they climb; everything else is a single block. */
export function tiersOf(b: Building): Tier[] {
  const n = (b.style === 'tower' || b.style === 'glass') && b.h > 34 ? (b.h > 75 ? 3 : 2) : 1;
  const r = rng(b.seed ^ 0x7131);
  const split = n === 3 ? [0.52, 0.8, 1] : n === 2 ? [range(r, 0.55, 0.78), 1] : [1];
  let { hx, hz } = b;
  let ox = 0;
  let oz = 0;
  return split.map((share, i) => {
    if (i) {
      const k = range(r, 0.68, 0.84);
      ox += range(r, -0.5, 0.5) * hx * (1 - k);
      oz += range(r, -0.5, 0.5) * hz * (1 - k);
      hx *= k;
      hz *= k;
    }
    return { ox, oz, hx, hz, top: b.h * share };
  });
}

const TILES = [0x5a2a22, 0x33363e, 0x4a3a30, 0x2f4a44, 0x6b3b24, 0x3d2b35];

export interface House {
  roof: 'gable' | 'hip' | 'flat';
  /** Wall height and ridge height above the ground. */
  eaves: number;
  ridge: number;
  tiles: [number, number, number];
  porch: boolean;
  garage: boolean;
  fence: 'picket' | 'wall' | 'hedge' | null;
  /** Which end of the front wall the door is at, -1 or 1. */
  side: number;
}

export function houseOf(b: Building): House {
  const r = rng(b.seed ^ 0x40e5);
  const pickRoof = r();
  const roof = pickRoof < 0.45 ? 'gable' : pickRoof < 0.76 ? 'hip' : 'flat';
  // never so low that the walls lose their windows
  const eaves = roof === 'flat' ? Math.max(3.5, b.h * 0.86) : Math.max(3.45, b.h * 0.66);
  return {
    roof,
    eaves,
    ridge: roof === 'flat' ? eaves : Math.max(b.h, eaves + 1.5),
    tiles: linear(pick(r, TILES)),
    porch: r() < 0.6,
    garage: r() < 0.55,
    fence: pick(r, ['picket', 'wall', 'hedge', null] as const),
    side: r() < 0.5 ? -1 : 1,
  };
}

/** Height of the shallow roof on a warehouse. */
export const warehouseRise = (b: Building) => Math.min(3, Math.min(b.hx, b.hz) * 0.22);

/** World-space direction of wall `f` (0 +z, 1 +x, 2 -z, 3 -x). */
function faceNormal(rot: number, f: number): [number, number] {
  const a = rot + (f * Math.PI) / 2;
  return [Math.sin(a), Math.cos(a)];
}
const faceHalf = (b: Building, f: number) => (f % 2 ? b.hz : b.hx);
const faceDepth = (b: Building, f: number) => (f % 2 ? b.hx : b.hz);

/** Everything about a building that must be known before it is drawn: where its light comes from. */
export function planBuilding(world: World, index: number, atlas: Atlases, hasBoard: boolean, flood: boolean): Plan {
  const b = world.buildings[index];
  const r = rng(b.seed ^ 0x5197);
  const plan: Plan = { front: -1, shopfront: false, signs: [], billboard: null, emitters: [], halos: [], flood };
  if (b.style === 'glass' || b.style === 'tower') {
    if (b.h > 55) {
      const red = { r: 2.6, g: 0.12, b: 0.06, mode: MODE.chase };
      plan.halos.push({ x: b.x, y: b.y + b.h + 5, z: b.z, size: 2.2, ...red });
    }
  }
  if (b.style === 'tank')
    plan.halos.push({ x: b.x, y: b.y + b.h + 1.6, z: b.z, size: 1.2, r: 2, g: 0.1, b: 0.05, mode: MODE.chase });
  if (b.style === 'container') {
    if (flood) {
      const [x, z] = mastFoot(b);
      // the lamp throws its pool out from the stack, not onto its own roof
      const out = { x: x + (x - b.x) * 0.9, z: z + (z - b.z) * 0.9 };
      plan.emitters.push({ ...out, y: b.y + MAST, r: 2.5, g: 2.9, b: 3.4, pool: 30, k: 0.46, width: 0.7, off: false });
      plan.halos.push({ x, y: b.y + MAST, z, size: 3.2, r: 1.5, g: 1.75, b: 2, mode: MODE.lamp });
    }
    return plan;
  }
  const road = world.nearestRoad(b.x, b.z, b.y + 1, Math.max(b.hx, b.hz) + 34, hit);
  if (!road) return plan;
  const dx = road.x - b.x;
  const dz = road.z - b.z;
  let best = -2;
  for (let f = 0; f < 4; f++) {
    const [nx, nz] = faceNormal(b.rot, f);
    const d = (nx * dx + nz * dz) / (Math.hypot(dx, dz) || 1);
    if (d > best) {
      best = d;
      plan.front = f;
    }
  }
  const [nx, nz] = faceNormal(b.rot, plan.front);
  const half = faceHalf(b, plan.front);
  const depth = faceDepth(b, plan.front);
  const tx = nz;
  const tz = -nx;
  const at = (along: number, out: number): [number, number] => [
    b.x + nx * (depth + out) + tx * along,
    b.z + nz * (depth + out) + tz * along,
  ];
  const storefront = b.style === 'shop' || b.style === 'brick' || b.style === 'tower' || b.style === 'glass';
  plan.shopfront = storefront && b.h > 5 && (b.district === 'lantern' || b.district === 'crown' || r() < 0.55);

  const density =
    b.district === 'lantern' ? 0.92 : b.district === 'crown' ? 0.4 : b.district === 'saltway' ? 0.45 : 0.2;
  const addLight = (
    x: number,
    y: number,
    z: number,
    hex: number,
    pool: number,
    k: number,
    width: number,
    gain: number,
  ) => {
    const [cr, cg, cb] = linear(hex);
    plan.emitters.push({ x, y, z, r: cr * gain, g: cg * gain, b: cb * gain, pool, k, width, off: false });
  };
  if (plan.shopfront) {
    const n = Math.max(1, Math.round(half / 5));
    for (let i = 0; i < n; i++) {
      const [x, z] = at(((i + 0.5) / n) * half * 2 - half, 1.2);
      const hex = pick(r, [0xffc27a, 0xffd9a8, 0xbfe4ff, 0xff7ab0, 0x7dffd0]);
      addLight(x, b.y + 2, z, hex, 8.5, 0.24, 1.7, 0.85);
    }
  }
  if (storefront && !hasBoard && b.h > 6.5 && r() < density) {
    const sign = pick(r, atlas.wide);
    const w = Math.min(half * 1.7, range(r, 3.6, 7.5));
    const h = w / sign.aspect;
    const along = range(r, -1, 1) * Math.max(0, half - w / 2 - 0.3);
    const y = b.y + 4.55 + h / 2;
    const [x, z] = at(along, 0.18);
    plan.signs.push({ sign, x, y, z, nx, nz, w, h, blade: false, flicker: r() });
    const [lx, lz] = at(along, 1);
    addLight(lx, y, lz, sign.color, 10, 0.16, w * 0.22, 3.2);
  }
  if (storefront && b.h > 11 && r() < density * 0.75) {
    const sign = pick(r, atlas.tall);
    const h = Math.min(b.h - 6, range(r, 4.5, 7.5));
    const w = h * sign.aspect;
    const along = (r() < 0.5 ? -1 : 1) * (half - 0.5);
    const y = b.y + 4.9 + h / 2;
    const [x, z] = at(along, 0.25 + w / 2);
    plan.signs.push({ sign, x, y, z, nx: tx, nz: tz, w, h, blade: true, flicker: r() });
    addLight(x, y, z, sign.color, 8, 0.15, 0.5, 3.4);
  }
  if (b.h > 8 && b.h < 34 && half > 6 && r() < (b.district === 'crown' ? 0.22 : 0.14) && b.style !== 'house') {
    const sign = pick(r, atlas.ads);
    const w = Math.min(half * 1.8, 14);
    const [x, z] = at(0, -1.2);
    plan.billboard = { sign, x, y: b.y + b.h + 1.6 + w / 8, z, nx, nz, w, h: w / 4 };
    addLight(x + nx * 2, b.y + b.h + 2, z + nz * 2, 0xdfeaff, 0, 0, 1.4, 1.1);
  }
  if (b.style === 'house' && r() < 0.7) {
    const [x, z] = at(range(r, -0.5, 0.5) * half, 0.3);
    addLight(x, b.y + 2.4, z, 0xffb869, 6, 0.4, 0.2, 2.2);
    plan.halos.push({ x, y: b.y + 2.4, z, size: 0.6, r: 1.6, g: 0.9, b: 0.4, mode: MODE.lamp });
  }
  return plan;
}

/** Textured quad facing (nx, nz), centred on a point. */
function card(
  g: Geo,
  s: Sign,
  x: number,
  y: number,
  z: number,
  nx: number,
  nz: number,
  w: number,
  h: number,
  extra: number[],
) {
  const tx = nz;
  const tz = -nx;
  const i = g.count;
  const corner = (u: number, v: number) => {
    g.v(
      x + tx * u * w * 0.5,
      y + v * h * 0.5,
      z + tz * u * w * 0.5,
      nx,
      0,
      nz,
      u < 0 ? s.u0 : s.u1,
      v < 0 ? s.v0 : s.v1,
      ...extra,
    );
  };
  corner(-1, -1);
  corner(1, -1);
  corner(1, 1);
  corner(-1, 1);
  g.face(i, i + 1, i + 2, i + 3);
}

export function buildBuilding(world: World, index: number, plan: Plan, atlas: Atlases, out: Buckets): void {
  const b = world.buildings[index];
  const r = rng(b.seed);
  const look = LOOKS[b.style];
  const base = linear(pick(r, look.colors));
  const g = out.facade;
  const cos = Math.cos(b.rot);
  const sin = Math.sin(b.rot);
  const world_ = (lx: number, y: number, lz: number): V3 => [b.x + lx * cos + lz * sin, y, b.z - lx * sin + lz * cos];
  const seed = r();
  // sloping sites: reach below the lowest corner
  const ground = b.y;
  const foot = ground - 1.2;

  interface WallOpt {
    style?: number;
    color?: [number, number, number];
    cw?: number;
    ch?: number;
    wx?: number;
    wy?: number;
  }
  /** Four walls of a local-space box. `vBase` is the height the window grid measures from. */
  const walls = (ox: number, oz: number, hx: number, hz: number, y0: number, y1: number, o: WallOpt, front = -1) => {
    const corners: Array<[number, number]> = [
      [-hx, hz],
      [hx, hz],
      [hx, -hz],
      [-hx, -hz],
    ];
    const cw = o.cw ?? look.cw;
    const ch = o.ch ?? look.ch;
    const wx = o.wx ?? look.wx;
    const wy = o.wy ?? look.wy;
    const col = o.color ?? base;
    const style = o.style ?? STYLE[b.style];
    for (let f = 0; f < 4; f++) {
      const p = corners[f];
      const q = corners[(f + 1) % 4];
      const width = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const [nx, nz] = faceNormal(b.rot, f);
      const st = front >= 0 && f === front ? style + STYLE.shopfront : style;
      const fs = seed + f * 0.137;
      const i = g.count;
      const put = (c: [number, number], u: number, y: number) => {
        const w = world_(c[0] + ox, y, c[1] + oz);
        g.v(
          w[0],
          w[1],
          w[2],
          nx,
          0,
          nz,
          u,
          y - ground,
          width,
          y1 - ground,
          st,
          fs,
          cw,
          ch,
          wx,
          wy,
          col[0],
          col[1],
          col[2],
        );
      };
      put(p, 0, y0);
      put(q, width, y0);
      put(q, width, y1);
      put(p, 0, y1);
      g.face(i, i + 1, i + 2, i + 3);
    }
  };
  const flat = (style: number, color: [number, number, number]) => (a: V3, c: V3, d: V3, e: V3) => {
    quad(g, a, c, d, e, [0, 0, 0, 0, style, seed, 0, 0, 0, 0, ...color]);
  };
  const lid = (
    ox: number,
    oz: number,
    hx: number,
    hz: number,
    y: number,
    color: [number, number, number],
    style = STYLE.roof,
  ) => {
    flat(style, color)(
      world_(ox - hx, y, oz + hz),
      world_(ox + hx, y, oz + hz),
      world_(ox + hx, y, oz - hz),
      world_(ox - hx, y, oz - hz),
    );
  };
  const trim = (
    ox: number,
    y: number,
    oz: number,
    hx: number,
    h: number,
    hz: number,
    color: [number, number, number],
    style = STYLE.trim,
  ) => {
    const c = world_(ox + 0, y, oz);
    box(g, c[0], y, c[2], hx, h, hz, b.rot, [0, 0, 0, 0, style, seed, 0, 0, 0, 0, ...color], true);
  };
  const roofColor: [number, number, number] = [0.045, 0.043, 0.044];
  const trimColor: [number, number, number] = [base[0] * 1.3 + 0.02, base[1] * 1.3 + 0.02, base[2] * 1.3 + 0.02];
  const metal: [number, number, number] = [0.19, 0.2, 0.21];

  /** Parapet ring and the clutter that makes a roofline. */
  const roof = (ox: number, oz: number, hx: number, hz: number, y: number, clutter: number) => {
    lid(ox, oz, hx, hz, y, roofColor);
    const t = 0.18;
    trim(ox, y, oz + hz - t, hx, 0.9, t, trimColor);
    trim(ox, y, oz - hz + t, hx, 0.9, t, trimColor);
    trim(ox + hx - t, y, oz, t, 0.9, hz - 2 * t, trimColor);
    trim(ox - hx + t, y, oz, t, 0.9, hz - 2 * t, trimColor);
    for (let i = 0; i < clutter; i++) {
      const ux = range(r, 0.7, Math.min(2.4, hx * 0.4));
      const uz = range(r, 0.7, Math.min(2.4, hz * 0.4));
      const x = ox + range(r, -1, 1) * Math.max(0, hx - ux - 0.6);
      const z = oz + range(r, -1, 1) * Math.max(0, hz - uz - 0.6);
      trim(x, y, z, ux, range(r, 0.7, 2.2), uz, metal, STYLE.metal);
    }
  };

  const front = plan.shopfront ? plan.front : -1;
  if (b.style === 'tank') tank(g, b, base, seed, ground, foot, out.furniture);
  else if (b.style === 'container') {
    containers(b, r, ground, atlas, out, world_);
    if (plan.flood) mast(b, out.furniture);
  } else if (b.style === 'house') {
    const h = houseOf(b);
    const eaves = ground + h.eaves;
    walls(0, 0, b.hx, b.hz, foot, eaves, {});
    const along = b.hx >= b.hz;
    const L = (along ? b.hx : b.hz) + 0.35;
    const W = (along ? b.hz : b.hx) + 0.45;
    const P = (l: number, y: number, w: number): V3 => (along ? world_(l, y, w) : world_(w, y, -l));
    if (h.roof === 'flat') {
      roof(0, 0, b.hx, b.hz, eaves, 1);
      trim(0, eaves - 0.34, 0, b.hx + 0.22, 0.34, b.hz + 0.22, [0.45, 0.43, 0.4]);
    } else {
      const ridge = ground + h.ridge;
      const low = eaves - 0.15;
      // a hip roof pulls the ends of its ridge in; a gable runs it out to the walls
      const R = h.roof === 'hip' ? Math.max(0, L - W) : L;
      const tail = (u: number, v: number) => [u, v, 0, 0, STYLE.tiles, seed, 0, 0, 0, 0, ...h.tiles];
      const slope = (pts: V3[]) => {
        const [a, c, d] = pts;
        const [ux, uy, uz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const [vx, vy, vz] = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const l = (Math.hypot(nx, ny, nz) || 1) * (ny < 0 ? -1 : 1);
        nx /= l;
        ny /= l;
        nz /= l;
        const i = g.count;
        for (const p of pts)
          g.v(p[0], p[1], p[2], nx, ny, nz, ...tail(Math.hypot(p[0] - a[0], p[2] - a[2]), p[1] - low));
        g.tri(i, i + 1, i + 2);
        if (pts.length === 4) g.tri(i, i + 2, i + 3);
      };
      for (const k of [1, -1]) {
        slope([P(-L * k, low, W * k), P(L * k, low, W * k), P(R * k, ridge, 0), P(-R * k, ridge, 0)]);
        if (h.roof === 'hip') slope([P(L * k, low, W * k), P(L * k, low, -W * k), P(R * k, ridge, 0)]);
        else {
          const g0 = P((L - 0.35) * k, eaves, (W - 0.45) * k);
          const g1 = P((L - 0.35) * k, eaves, -(W - 0.45) * k);
          const top = P((L - 0.35) * k, ridge - 0.1, 0);
          const [ex, ez] = [g1[0] - g0[0], g1[2] - g0[2]];
          const el = Math.hypot(ex, ez) || 1;
          const t = [0, 0, 0, 0, STYLE.trim, seed, 0, 0, 0, 0, ...base];
          const j = g.v(g0[0], g0[1], g0[2], -ez / el, 0, ex / el, ...t);
          g.v(g1[0], g1[1], g1[2], -ez / el, 0, ex / el, ...t);
          g.v(top[0], top[1], top[2], -ez / el, 0, ex / el, ...t);
          g.tri(j, j + 1, j + 2);
        }
      }
      trim(b.hx * 0.45, eaves, -b.hz * 0.3, 0.32, h.ridge - h.eaves + 0.6, 0.32, [0.1, 0.05, 0.035]);
    }
    if (plan.front >= 0) houseFront(world, b, h, plan.front, ground, out);
  } else if (b.style === 'warehouse') {
    const eaves = ground + b.h;
    walls(0, 0, b.hx, b.hz, foot, eaves, {});
    // shallow gable
    const along = b.hx >= b.hz;
    const L = along ? b.hx : b.hz;
    const W = along ? b.hz : b.hx;
    const P = (l: number, y: number, w: number): V3 => (along ? world_(l, y, w) : world_(w, y, -l));
    const ridge = eaves + warehouseRise(b);
    const tin: [number, number, number] = [0.1, 0.11, 0.12];
    const t = [0, 0, 0, 0, STYLE.metal, seed, 0, 0, 0, 0, ...tin];
    quad(g, P(-L, eaves, W), P(L, eaves, W), P(L, ridge, 0), P(-L, ridge, 0), t);
    quad(g, P(L, eaves, -W), P(-L, eaves, -W), P(-L, ridge, 0), P(L, ridge, 0), t);
    for (const k of [1, -1]) {
      const a = P(L * k, eaves, W * k);
      const c = P(L * k, eaves, -W * k);
      const d = P(L * k, ridge, 0);
      const ex = c[0] - a[0];
      const ez = c[2] - a[2];
      const el = Math.hypot(ex, ez) || 1;
      const tail = [0, 0, 0, 0, STYLE.trim, seed, 0, 0, 0, 0, ...base];
      const j = g.v(a[0], a[1], a[2], -ez / el, 0, ex / el, ...tail);
      g.v(c[0], c[1], c[2], -ez / el, 0, ex / el, ...tail);
      g.v(d[0], d[1], d[2], -ez / el, 0, ex / el, ...tail);
      g.tri(j, j + 1, j + 2);
    }
    if (plan.front >= 0) dock(b, r, plan.front, ground, atlas, out);
  } else if (b.style === 'parking') {
    walls(0, 0, b.hx, b.hz, foot, ground + b.h, {});
    for (let y = ground + 0.7 + look.ch; y < ground + b.h - 1; y += look.ch) {
      trim(0, y - 0.28, b.hz, b.hx + 0.15, 0.42, 0.14, trimColor);
      trim(0, y - 0.28, -b.hz, b.hx + 0.15, 0.42, 0.14, trimColor);
      trim(b.hx, y - 0.28, 0, 0.14, 0.42, b.hz, trimColor);
      trim(-b.hx, y - 0.28, 0, 0.14, 0.42, b.hz, trimColor);
    }
    roof(0, 0, b.hx, b.hz, ground + b.h, 2);
  } else {
    const tiers = tiersOf(b);
    let y = foot;
    for (let i = 0; i < tiers.length; i++) {
      const t = tiers[i];
      const top = ground + t.top;
      walls(t.ox, t.oz, t.hx, t.hz, y, top, {}, i === 0 ? front : -1);
      const last = i === tiers.length - 1;
      roof(t.ox, t.oz, t.hx, t.hz, top, last ? (b.h > 9 ? 2 + Math.floor(r() * 3) : 1) : 1);
      y = top;
    }
    const { ox, oz, hx, hz } = tiers[tiers.length - 1];
    const top = ground + b.h;
    if ((b.style === 'glass' || b.style === 'tower') && b.h > 45 && r() < 0.6) {
      // lit crown, readable from across the city
      const [cr, cg, cb] = pick(r, [
        [0.2, 0.75, 1],
        [1, 0.55, 0.15],
        [0.65, 0.25, 1],
        [0.85, 0.92, 1],
      ]);
      const c = world_(ox, 0, oz);
      const tail = paint(0.05, 0.05, 0.06, 2.6, MODE.lamp, cr, cg, cb);
      for (const [dx, dz, ex, ez] of [
        [0, hz, hx, 0.08],
        [0, -hz, hx, 0.08],
        [hx, 0, 0.08, hz],
        [-hx, 0, 0.08, hz],
      ]) {
        const p = world_(ox + dx, 0, oz + dz);
        box(out.furniture, p[0], top + 0.95, p[2], ex + 0.06, 0.22, ez + 0.06, b.rot, tail);
      }
      if (b.h > 75) beam(out.furniture, [c[0], top, c[2]], [c[0], top + 14, c[2]], 0.18, paint(0.1, 0.1, 0.11));
    }
    if (b.h > 55) {
      const c = world_(ox, 0, oz);
      beam(out.furniture, [c[0], top, c[2]], [c[0], top + 5, c[2]], 0.1, paint(0.1, 0.1, 0.11));
    }
    if (b.style === 'brick' && b.h > 9 && r() < 0.45) waterTank(out.furniture, world_(b.hx * 0.3, top, -b.hz * 0.3));
    if (b.style === 'brick' || b.style === 'shop') {
      // cornice
      trim(0, top - 0.45, b.hz, b.hx + 0.25, 0.3, 0.25, trimColor);
      trim(0, top - 0.45, -b.hz, b.hx + 0.25, 0.3, 0.25, trimColor);
      trim(b.hx, top - 0.45, 0, 0.25, 0.3, b.hz, trimColor);
      trim(-b.hx, top - 0.45, 0, 0.25, 0.3, b.hz, trimColor);
    }
    if (front >= 0 && (b.style === 'shop' || b.style === 'brick') && r() < 0.65)
      awning(b, r, front, ground, out.furniture);
  }

  for (const s of plan.signs) {
    const g2 = s.sign.tube ? out.tube : out.panel;
    const extra = [s.flicker, 1];
    card(g2, s.sign, s.x, s.y, s.z, s.nx, s.nz, s.w, s.h, extra);
    if (s.blade) {
      card(g2, s.sign, s.x - s.nx * 0.12, s.y, s.z - s.nz * 0.12, -s.nx, -s.nz, s.w, s.h, extra);
      box(
        out.furniture,
        s.x - s.nx * 0.06,
        s.y + s.h / 2 + 0.02,
        s.z - s.nz * 0.06,
        s.w / 2 + 0.3,
        0.07,
        0.05,
        Math.atan2(s.nx, s.nz),
        paint(0.05, 0.05, 0.05),
      );
    } else if (!s.sign.tube) {
      box(
        out.furniture,
        s.x - s.nx * 0.09,
        s.y - s.h / 2 - 0.04,
        s.z - s.nz * 0.09,
        s.w / 2 + 0.06,
        s.h + 0.08,
        0.07,
        Math.atan2(s.nx, s.nz),
        paint(0.03, 0.03, 0.035),
      );
    }
  }
  const bb = plan.billboard;
  if (bb) {
    card(out.ad, bb.sign, bb.x, bb.y, bb.z, bb.nx, bb.nz, bb.w, bb.h, [0.01, 0.85]);
    const rot = Math.atan2(bb.nx, bb.nz);
    const tx = bb.nz;
    const tz = -bb.nx;
    const steel = paint(0.08, 0.08, 0.09);
    box(
      out.furniture,
      bb.x - bb.nx * 0.14,
      bb.y - bb.h / 2 - 0.2,
      bb.z - bb.nz * 0.14,
      bb.w / 2 + 0.2,
      bb.h + 0.4,
      0.1,
      rot,
      steel,
    );
    for (const k of [-0.36, 0.36]) {
      box(
        out.furniture,
        bb.x + tx * bb.w * k - bb.nx * 0.3,
        b.y + b.h,
        bb.z + tz * bb.w * k - bb.nz * 0.3,
        0.14,
        bb.y - b.y - b.h,
        0.14,
        rot,
        steel,
      );
    }
  }
}

/** Door, porch, garage, path and boundary: what makes a box somebody's house. */
function houseFront(world: World, b: Building, h: House, front: number, ground: number, out: Buckets): void {
  const [nx, nz] = faceNormal(b.rot, front);
  const half = faceHalf(b, front);
  const depth = faceDepth(b, front);
  const rot = Math.atan2(nx, nz);
  const tx = nz;
  const tz = -nx;
  const f = out.furniture;
  const X = (u: number, o: number) => b.x + nx * (depth + o) + tx * u;
  const Z = (u: number, o: number) => b.z + nz * (depth + o) + tz * u;
  const piece = (u: number, o: number, y: number, hu: number, height: number, ho: number, col: number[]) =>
    box(f, X(u, o), ground + y, Z(u, o), hu, height, ho, rot, col);
  const road = world.nearestRoad(b.x, b.z, b.y + 1, depth + 40, hit);
  // how far the lot runs before it meets the carriageway
  const yard = road ? road.dist - world.edges[road.edge].width / 2 - depth - 1.2 : 6;
  const white = paint(0.5, 0.48, 0.44);
  const stone = paint(0.16, 0.15, 0.14);
  const du = h.side * Math.max(0.3, half - 1.5);
  piece(du, 0.04, -0.1, 0.65, 2.45, 0.05, white);
  piece(du, 0.08, -0.1, 0.5, 2.3, 0.05, paint(0.09, 0.04, 0.025));
  piece(du, 0.45, -0.3, 0.8, 0.42, 0.42, stone);
  piece(du + 0.85, 0.14, 2.0, 0.09, 0.22, 0.09, paint(0.3, 0.2, 0.1, 3, MODE.lamp, 1, 0.6, 0.25));
  if (h.porch && yard > 1.8) {
    const deep = 1.5;
    piece(du, deep / 2, 2.55, 1.5, 0.16, deep / 2 + 0.1, paint(h.tiles[0], h.tiles[1], h.tiles[2]));
    for (const k of [-1.35, 1.35]) piece(du + k, deep, -0.2, 0.07, 2.75, 0.07, white);
    piece(du, deep / 2, -0.3, 1.45, 0.36, deep / 2, stone);
  } else piece(du, 0.5, 2.55, 0.85, 0.1, 0.55, white);
  const gu = -h.side * Math.max(0, half - 1.6);
  const garage = h.garage && half > 3.4;
  if (garage) {
    piece(gu, 0.03, -0.1, 1.42, 2.5, 0.05, white);
    const door = paint(0.2, 0.21, 0.22);
    piece(gu, 0.07, -0.1, 1.3, 2.38, 0.05, door);
    for (let y = 0.45; y < 2.2; y += 0.45) piece(gu, 0.125, y, 1.3, 0.04, 0.012, paint(0.07, 0.07, 0.08));
  }
  if (yard > 2) {
    const len = Math.min(yard, 7);
    const pave = paint(0.085, 0.082, 0.078);
    const u = garage ? gu : du;
    const w = garage ? 1.35 : 0.55;
    const y = (o: number) => world.terrain(X(u, o), Z(u, o)) + 0.05;
    const at = (s: number, o: number): V3 => [X(u + s, o), y(o), Z(u + s, o)];
    quad(f, at(-w, 0), at(-w, len), at(w, len), at(w, 0), pave);
    // somebody is home
    if (garage && yard > 5.2 && (b.seed >>> 9) % 2) {
      const o = 2.6;
      parkedCar(
        f,
        X(u, o),
        world.terrain(X(u, o), Z(u, o)),
        Z(u, o),
        rot + Math.PI,
        (b.seed >>> 11) % 2,
        ((b.seed >>> 13) % 97) / 97,
      );
    }
  }
  if (!h.fence) return;
  // down both sides and across the back
  const col =
    h.fence === 'picket' ? white : h.fence === 'wall' ? paint(0.19, 0.11, 0.08) : paint(0.022, 0.06, 0.022, -0.02);
  const gap = 1.1;
  const run = (u0: number, o0: number, u1: number, o1: number) => {
    const ax = X(u0, o0);
    const az = Z(u0, o0);
    const bx = X(u1, o1);
    const bz = Z(u1, o1);
    const len = Math.hypot(bx - ax, bz - az);
    if (
      world.nearestRoad((ax + bx) / 2, (az + bz) / 2, ground + 1, len / 2 + 8, hit) &&
      hit.dist < world.edges[hit.edge].width / 2 + len / 2
    )
      return;
    const dir = Math.atan2(bx - ax, bz - az);
    const mx = (ax + bx) / 2;
    const mz = (az + bz) / 2;
    if (h.fence === 'picket') {
      box(f, mx, ground + 0.75, mz, 0.03, 0.09, len / 2, dir, col);
      box(f, mx, ground + 0.35, mz, 0.03, 0.09, len / 2, dir, col);
      const n = Math.max(2, Math.round(len / 0.9));
      for (let i = 0; i <= n; i++) {
        const x = ax + ((bx - ax) * i) / n;
        const z = az + ((bz - az) * i) / n;
        box(f, x, ground - 0.2, z, 0.045, 1.2, 0.045, dir, col);
      }
    } else box(f, mx, ground - 0.3, mz, h.fence === 'hedge' ? 0.32 : 0.14, 1.25, len / 2, dir, col);
  };
  const back = -depth * 2 - gap;
  for (const k of [-1, 1]) run(k * (half + gap), 0, k * (half + gap), back);
  run(-half - gap, back, half + gap, back);
}

function tank(
  g: Geo,
  b: Building,
  col: [number, number, number],
  seed: number,
  ground: number,
  foot: number,
  f: Geo,
): void {
  const N = 20;
  const rad = Math.min(b.hx, b.hz);
  const top = ground + b.h;
  const circ = Math.PI * 2 * rad;
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2;
    const a1 = ((i + 1) / N) * Math.PI * 2;
    const j = g.count;
    const put = (a: number, u: number, y: number) =>
      g.v(
        b.x + Math.sin(a) * rad,
        y,
        b.z + Math.cos(a) * rad,
        Math.sin(a),
        0,
        Math.cos(a),
        u,
        y - ground,
        circ,
        b.h,
        STYLE.tank,
        seed,
        0,
        0,
        0,
        0,
        ...col,
      );
    put(a0, (i / N) * circ, foot);
    put(a1, ((i + 1) / N) * circ, foot);
    put(a1, ((i + 1) / N) * circ, top);
    put(a0, (i / N) * circ, top);
    g.face(j, j + 1, j + 2, j + 3);
    const tail = [0, 0, 0, 0, STYLE.trim, seed, 0, 0, 0, 0, ...col];
    const k = g.v(b.x, top + rad * 0.22, b.z, 0, 1, 0, ...tail);
    g.v(b.x + Math.sin(a0) * rad, top, b.z + Math.cos(a0) * rad, Math.sin(a0) * 0.4, 0.92, Math.cos(a0) * 0.4, ...tail);
    g.v(b.x + Math.sin(a1) * rad, top, b.z + Math.cos(a1) * rad, Math.sin(a1) * 0.4, 0.92, Math.cos(a1) * 0.4, ...tail);
    g.tri(k, k + 1, k + 2);
  }
  const steel = paint(0.1, 0.09, 0.08);
  const x = b.x + Math.sin(b.rot) * (rad + 0.18);
  const z = b.z + Math.cos(b.rot) * (rad + 0.18);
  for (const s of [-0.3, 0.3]) {
    const ox = Math.cos(b.rot) * s;
    const oz = -Math.sin(b.rot) * s;
    box(f, x + ox, ground, z + oz, 0.04, b.h + 0.8, 0.04, b.rot, steel);
  }
  for (let y = 0.5; y < b.h; y += 0.5) box(f, x, ground + y, z, 0.3, 0.04, 0.03, b.rot, steel);
}

function mast(b: Building, f: Geo): void {
  const [x, z] = mastFoot(b);
  const steel = paint(0.12, 0.12, 0.13);
  const lamp = paint(0.4, 0.45, 0.5, 4.5, MODE.lamp, 0.8, 0.9, 1);
  const rot = Math.atan2(x - b.x, z - b.z);
  box(f, x, b.y - 0.2, z, 0.14, MAST + 0.2, 0.14, rot, steel);
  box(f, x, b.y + MAST, z, 1.0, 0.1, 0.1, rot, steel);
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  for (const k of [-0.7, 0, 0.7]) {
    box(f, x + cos * k + sin * 0.16, b.y + MAST - 0.28, z - sin * k + cos * 0.16, 0.24, 0.3, 0.14, rot, lamp, true);
  }
}

/** A stack of shipping containers filling the footprint. */
function containers(
  b: Building,
  r: Rng,
  ground: number,
  atlas: Atlases,
  out: Buckets,
  world_: (lx: number, y: number, lz: number) => V3,
): void {
  const g = out.facade;
  const longX = b.hx >= b.hz;
  const L = (longX ? b.hx : b.hz) * 2;
  const W = (longX ? b.hz : b.hx) * 2;
  const nl = Math.max(1, Math.round(L / 9));
  const nw = Math.max(1, Math.round(W / 2.7));
  const levels = Math.max(1, Math.round(b.h / 2.6));
  const ul = L / nl;
  const uw = W / nw;
  const uh = Math.min(2.9, b.h / levels);
  const colors = LOOKS.container.colors;
  const P = (l: number, y: number, w: number): V3 => (longX ? world_(l, y, w) : world_(w, y, l));
  for (let i = 0; i < nl; i++) {
    for (let j = 0; j < nw; j++) {
      const stack = Math.max(1, levels - (r() < 0.4 ? 1 + Math.floor(r() * 2) : 0));
      for (let k = 0; k < stack; k++) {
        const col = linear(pick(r, colors));
        const seed = r();
        const cl = -L / 2 + ul * (i + 0.5);
        const cw = -W / 2 + uw * (j + 0.5);
        const hl = ul / 2 - 0.08;
        const hw = uw / 2 - 0.07;
        const y = ground + k * uh - (k ? 0 : 0.3);
        const top = ground + (k + 1) * uh - 0.05;
        const c = P(cl, y, cw);
        const rot = b.rot + (longX ? 0 : Math.PI / 2);
        const ct = Math.cos(rot);
        const st = Math.sin(rot);
        const corners: V3[] = [
          [-hl, 0, hw],
          [hl, 0, hw],
          [hl, 0, -hw],
          [-hl, 0, -hw],
        ];
        const at = (p: V3, yy: number): V3 => [c[0] + p[0] * ct + p[2] * st, yy, c[2] - p[0] * st + p[2] * ct];
        for (let f = 0; f < 4; f++) {
          const a = at(corners[f], y);
          const d = at(corners[(f + 1) % 4], y);
          const width = f % 2 ? hw * 2 : hl * 2;
          const n = rot + (f * Math.PI) / 2;
          const nx = Math.sin(n);
          const nz = Math.cos(n);
          const q = g.count;
          const put = (p: V3, u: number, yy: number) =>
            g.v(p[0], yy, p[2], nx, 0, nz, u, yy - ground, width, b.h, STYLE.container, seed, 0, 0, 0, 0, ...col);
          put(a, 0, y);
          put(d, width, y);
          put(d, width, top);
          put(a, 0, top);
          g.face(q, q + 1, q + 2, q + 3);
          // corner posts and a painted line name on outward long sides
          const outward = (f === 0 && j === nw - 1) || (f === 2 && j === 0);
          if (outward && r() < 0.55) {
            const mark = pick(r, atlas.marks);
            const mw = Math.min(width * 0.8, 6);
            card(
              out.stencil,
              mark,
              (a[0] + d[0]) / 2 + nx * 0.03,
              (y + top) / 2 + 0.3,
              (a[2] + d[2]) / 2 + nz * 0.03,
              nx,
              nz,
              mw,
              mw / mark.aspect,
              [0, 1],
            );
          }
        }
        const tail = [0, 0, 0, 0, STYLE.roof, seed, 0, 0, 0, 0, col[0] * 0.6, col[1] * 0.6, col[2] * 0.6];
        quad(g, at(corners[0], top), at(corners[1], top), at(corners[2], top), at(corners[3], top), tail);
      }
    }
  }
}

/** Roller doors, a lamp over each and the tenant's name along the front of a warehouse. */
function dock(b: Building, r: Rng, front: number, ground: number, atlas: Atlases, out: Buckets): void {
  const [nx, nz] = faceNormal(b.rot, front);
  const half = faceHalf(b, front);
  const depth = faceDepth(b, front);
  const rot = Math.atan2(nx, nz);
  const tx = nz;
  const tz = -nx;
  const doors = Math.max(1, Math.floor(half / 4.5));
  for (let i = 0; i < doors; i++) {
    const a = ((i + 0.5) / doors) * half * 2 - half;
    const x = b.x + nx * depth + tx * a;
    const z = b.z + nz * depth + tz * a;
    const open = r() < 0.2;
    const door = open ? paint(0.05, 0.035, 0.02, 0.8, MODE.always, 1, 0.55, 0.2) : paint(0.09, 0.095, 0.11);
    box(out.furniture, x, ground - 0.1, z, 1.9, 3.9, 0.1, rot, door);
    for (let y = 0.4; y < 3.6 && !open; y += 0.42) {
      box(out.furniture, x, ground + y, z, 1.9, 0.07, 0.14, rot, paint(0.05, 0.05, 0.06));
    }
    box(
      out.furniture,
      x + nx * 0.25,
      ground + 4.1,
      z + nz * 0.25,
      0.22,
      0.16,
      0.25,
      rot,
      paint(0.1, 0.1, 0.1, 5, MODE.lamp, 1, 0.62, 0.25),
      true,
    );
  }
  if (b.h > 6.2) {
    const mark = pick(r, atlas.marks);
    const w = Math.min(half * 1.5, 12);
    card(
      out.stencil,
      mark,
      b.x + nx * (depth + 0.05),
      ground + 5.3,
      b.z + nz * (depth + 0.05),
      nx,
      nz,
      w,
      w / mark.aspect,
      [0, 1],
    );
  }
}

function awning(b: Building, r: Rng, front: number, ground: number, g: Geo): void {
  const [nx, nz] = faceNormal(b.rot, front);
  const half = faceHalf(b, front) - 0.4;
  const depth = faceDepth(b, front);
  const tx = nz;
  const tz = -nx;
  const stripes = Math.max(2, Math.round(half / 0.6));
  const [a, c] = pick(r, [
    [0x8e2f2a, 0xd9cdb4],
    [0x1f5a52, 0x1f5a52],
    [0x28324f, 0xc9c2a8],
    [0xb07a22, 0x6b3f18],
  ]);
  const P = (u: number, out: number, y: number): V3 => [
    b.x + nx * (depth + out) + tx * u,
    ground + y,
    b.z + nz * (depth + out) + tz * u,
  ];
  for (let i = 0; i < stripes; i++) {
    const u0 = -half + (i / stripes) * half * 2;
    const u1 = -half + ((i + 1) / stripes) * half * 2;
    const col = paint(...linear(i % 2 ? a : c));
    quad(g, P(u0, 1.3, 3.05), P(u1, 1.3, 3.05), P(u1, 0, 3.5), P(u0, 0, 3.5), col);
    quad(g, P(u0, 0, 3.48), P(u1, 0, 3.48), P(u1, 1.3, 3.03), P(u0, 1.3, 3.03), col);
    quad(g, P(u0, 1.3, 2.82), P(u1, 1.3, 2.82), P(u1, 1.3, 3.05), P(u0, 1.3, 3.05), col);
  }
}

export function waterTank(g: Geo, at: V3): void {
  const [x, y, z] = at;
  const wood = paint(0.12, 0.07, 0.04);
  const steel = paint(0.07, 0.07, 0.08);
  for (const [dx, dz] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]) {
    box(g, x + dx, y, z + dz, 0.09, 2.2, 0.09, 0, steel);
  }
  const N = 10;
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2;
    const a1 = ((i + 1) / N) * Math.PI * 2;
    const p = (a: number, h: number): V3 => [x + Math.sin(a) * 1.6, y + h, z + Math.cos(a) * 1.6];
    quad(g, p(a0, 2.2), p(a1, 2.2), p(a1, 4.8), p(a0, 4.8), wood);
    quad(g, p(a0, 4.8), p(a1, 4.8), [x, y + 5.8, z], [x, y + 5.8, z], steel);
  }
}
