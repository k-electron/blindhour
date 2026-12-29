/**
 * Car materials in TSL. One material per layer serves every body style: per-car data arrives as
 * instanced attributes (iPaint, iAccent, iA, iB), per-vertex data as carN (normalised xyz + part code).
 *
 *   iPaint = rgb paint, rim style     iA = finish, livery, spoiler, kit
 *   iAccent = rgb accent, glass tint  iB = brake, siren, seed, lamps on
 */

import {
  abs,
  attribute,
  bumpMap,
  dot,
  float,
  floor,
  fract,
  hash,
  int,
  mix,
  normalGeometry,
  normalView,
  positionGeometry,
  positionLocal,
  positionView,
  positionViewDirection,
  select,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uniformArray,
  vec2,
  vec3,
} from 'three/tsl';
import {
  CanvasTexture,
  type DataTexture,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  type Node,
  Vector3,
  Vector4,
} from 'three/webgpu';

type N = Node<'float'>;
type N3 = Node<'vec3'>;

export function carUniforms() {
  return {
    time: uniform(0),
    /** 1 at night: head and tail lamps lit. */
    night: uniform(1),
    wet: uniform(0),
    /** 1 when reduceFlashing is on. */
    calm: uniform(0),
  };
}
export type CarUniforms = ReturnType<typeof carUniforms>;

export const FINISH_INDEX = { gloss: 0, metallic: 1, matte: 2, pearl: 3, chrome: 4 } as const;
export const LIVERY_COUNT = 8;
/** Liveries only the renderer hands out; players cannot pick them. */
export const POLICE_LIVERY = 9;
export const TAXI_LIVERY = 10;

let lettering: CanvasTexture | null = null;
/** Top half: the force's name. Bottom half: digits 0-9 for the unit numbers. */
function letters(): CanvasTexture {
  if (lettering) return lettering;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 512, 128);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'italic 900 54px "Arial Narrow", "Barlow Condensed", Arial, sans-serif';
  g.fillText('NIGHT DIVISION', 256, 34, 496);
  g.font = '900 62px "Arial Narrow", "Barlow Condensed", Arial, sans-serif';
  for (let d = 0; d < 10; d++) g.fillText(String(d), d * 51.2 + 25.6, 98, 46);
  lettering = new CanvasTexture(c);
  lettering.anisotropy = 4;
  return lettering;
}

const inside = (v: N) => step(float(0), v).mul(step(v, float(1)));

/** Patrol black-and-white and cab checkers, painted over whatever the livery slot says. */
function markings(col: N3, livery: N): N3 {
  const n = carN().xyz;
  const x = abs(n.x);
  const y = n.y;
  const z = n.z;
  const map = letters();
  const flank = step(float(0.6), x);

  // patrol: white doors and roof on black
  const doors = step(abs(z.add(0.06)), float(0.36))
    .mul(step(float(0.2), y))
    .mul(step(y, float(0.63)))
    .mul(flank);
  const roof = step(float(0.82), y)
    .mul(step(float(0.55), normalGeometry.y))
    .mul(step(abs(z.add(0.2)), float(0.4)));
  let police: N3 = mix(col, vec3(0.78, 0.8, 0.83), doors.add(roof).saturate());
  // the name reads front to back on the left side and back to front on the right
  const tu = float(0.5).sub(n.x.sign().mul(z.add(0.06)).div(0.66));
  const tv = y.sub(0.4).div(0.15);
  const name = texture(map, vec2(tu, tv.mul(0.5).add(0.5)))
    .x.mul(inside(tu))
    .mul(inside(tv))
    .mul(flank);
  // unit number on the roof, upright when seen from behind
  const nu = float(0.5).add(n.x.div(0.95));
  const nv = float(-0.16).sub(z).div(0.32);
  const unit = floor(iB().z.mul(89)).add(10);
  const cell = nu.mul(2);
  const digit = select(cell.lessThan(1), floor(unit.div(10)), unit.sub(floor(unit.div(10)).mul(10)));
  const du = digit.add(fract(cell)).div(10);
  const number = texture(map, vec2(du, nv.mul(0.5)))
    .x.mul(inside(nu))
    .mul(inside(nv))
    .mul(roof);
  police = mix(police, vec3(0.008, 0.01, 0.018), name.add(number).saturate());

  // cab: a checker band under the windows
  const band = step(float(0.43), y)
    .mul(step(y, float(0.55)))
    .mul(flank);
  const square = floor(positionGeometry.z.div(0.12)).add(floor(y.sub(0.43).div(0.06)));
  const checker = fract(square.mul(0.5)).mul(2).step(0.5);
  const cab = mix(col, mix(vec3(0.85, 0.84, 0.8), vec3(0.01, 0.01, 0.012), checker), band);

  return mix(mix(col, police, is(livery, POLICE_LIVERY)), cab, is(livery, TAXI_LIVERY));
}

const carN = () => attribute('carN', 'vec4');
const iPaint = () => attribute('iPaint', 'vec4');
const iAccent = () => attribute('iAccent', 'vec4');
const iA = () => attribute('iA', 'vec4');
const iB = () => attribute('iB', 'vec4');

const is = (x: N, v: number): N => step(abs(x.sub(v)), float(0.5));

/** Hide spoiler and kit vertices the instance did not buy (collapse them to a point). */
function variantPosition(): N3 {
  const part = carN().w;
  const sp = is(part, 11).add(is(part, 12)).add(is(part, 13));
  const kit = is(part, 21).add(is(part, 22));
  const spOn = step(abs(part.sub(10).sub(iA().z)), float(0.5));
  const kitOn = step(abs(part.sub(20).sub(iA().w)), float(0.5));
  const show = float(1).sub(sp).sub(kit).add(sp.mul(spOn)).add(kit.mul(kitOn));
  return positionLocal.mul(show);
}

/** Eight liveries, painted from body space so they fit any shell. Returns accent coverage 0..1. */
function liveryMask(livery: N): N {
  const n = carN().xyz;
  const x = abs(n.x);
  const y = n.y;
  const z = n.z;
  const edge = (a: N, b: number) => smoothstep(float(b + 0.012), float(b - 0.012), a);
  // 1: twin racing stripes
  const stripes = edge(abs(x.sub(0.22)), 0.1)
    .add(edge(abs(x.sub(0.38)), 0.022))
    .mul(step(float(0.3), y));
  // 2: side swoosh rising to the rear
  const spine = float(0.36)
    .sub(z.mul(0.17))
    .add(sin(z.mul(3.2)).mul(0.05));
  const swoosh = edge(abs(y.sub(spine)), 0.085)
    .add(edge(abs(y.sub(spine).sub(0.15)), 0.018))
    .mul(step(float(0.72), x))
    .mul(smoothstep(float(0.95), float(0.55), z));
  // 3: two-tone with pinline
  const split = float(0.4).add(smoothstep(float(0.1), float(-0.9), z).mul(0.22));
  const two = edge(y, 0)
    .add(smoothstep(split.add(0.012), split.sub(0.012), y))
    .add(edge(abs(y.sub(split).sub(0.05)), 0.014));
  // 4: flames licking back from the nose
  const tongue = sin(y.mul(21).add(x.mul(9)))
    .mul(0.5)
    .add(0.5)
    .pow(3)
    .mul(0.75)
    .add(sin(y.mul(47).add(x.mul(23)).add(z.mul(7))).mul(0.09));
  const flames = step(float(0.62).sub(tongue), z).mul(
    smoothstep(float(0.72), float(0.55), y).max(step(x, float(0.55))),
  );
  // 5: slashes fading in from the tail
  const slash = fract(z.mul(2.6).add(y.mul(1.7)).add(x.mul(0.5)));
  const shards = step(slash, smoothstep(float(0.25), float(-0.85), z).mul(0.85)).mul(
    step(float(0.45), x.add(y.mul(0.2))),
  );
  // 6: broken checkers and confetti
  const cell = floor(vec2(z.mul(11), y.mul(7).add(x.mul(4))));
  const checker = fract(cell.x.add(cell.y).mul(0.5)).mul(2).step(0.5);
  const scatter = step(hash(cell.x.mul(31).add(cell.y.mul(17)).add(400)), smoothstep(float(0.2), float(-0.7), z));
  const checkers = checker.mul(scatter);
  // 7: door panels (patrol two-tone) and roof
  const doors = step(abs(z.add(0.02)), float(0.34))
    .mul(step(y, float(0.66)))
    .mul(step(float(0.6), x))
    .add(step(float(0.95), y).mul(step(abs(z.add(0.1)), float(0.22))));
  // 8: data bars streaming off the tail
  const row = floor(y.mul(17));
  const reach = hash(row.add(77)).mul(1.5).sub(0.9);
  const bars = step(z, reach)
    .mul(step(float(0.35), fract(y.mul(17))))
    .mul(step(float(0.75), x))
    .mul(step(y, float(0.62)));
  return stripes
    .mul(is(livery, 1))
    .add(swoosh.mul(is(livery, 2)))
    .add(two.mul(is(livery, 3)))
    .add(flames.mul(is(livery, 4)))
    .add(shards.mul(is(livery, 5)))
    .add(checkers.mul(is(livery, 6)))
    .add(doors.mul(is(livery, 7)))
    .add(bars.mul(is(livery, 8)))
    .saturate();
}

/** A row of a small uniform table. */
function row<T extends 'vec3' | 'vec4'>(values: Vector3[] | Vector4[], type: T, index: N): Node<T> {
  return uniformArray(values, type).element(int(index.add(0.5))) as unknown as Node<T>;
}

/** roughness, metalness, clearcoat, flake per finish */
const FINISHES = [
  new Vector4(0.3, 0.2, 1, 0),
  new Vector4(0.34, 0.82, 1, 1),
  new Vector4(0.6, 0.3, 0, 0),
  new Vector4(0.26, 0.62, 1, 0.35),
  new Vector4(0.07, 1, 1, 0),
];

function paintNodes(u: CarUniforms, noise: DataTexture) {
  const n = carN().xyz;
  const fin = iA().x;
  const table = row(FINISHES, 'vec4', fin);
  const m = liveryMask(iA().y);
  let col: N3 = mix(iPaint().xyz, iAccent().xyz, m);
  col = markings(col, iA().y);
  // chrome is mostly mirror with a tint
  col = mix(col, mix(vec3(0.82, 0.84, 0.86), col, 0.55), is(fin, 4));
  // pearl: hue rotates at grazing angles
  const facing = dot(normalView, positionViewDirection).saturate();
  const fres = float(1).sub(facing).pow(2);
  col = mix(col, col.zxy.mul(1.3).add(0.05), fres.mul(is(fin, 3)).saturate());
  // metallic flake, faded out with distance to avoid sparkle aliasing
  // close enough to resolve the flakes, or they crawl like sandpaper
  const near = smoothstep(float(7), float(2.5), positionView.z.negate());
  const cell = floor(positionGeometry.mul(170));
  const spark = hash(cell.x.add(cell.y.mul(57)).add(cell.z.mul(113)).add(5000))
    .sub(0.5)
    .mul(table.w)
    .mul(near);
  col = col.mul(float(1).add(spark.mul(0.22)));
  // road grime low on the body, a little more behind the wheels
  const blot = texture(noise, positionGeometry.zy.mul(0.55)).x;
  const grime = smoothstep(float(0.4), float(0.1), n.y).mul(blot.mul(0.9)).saturate();
  col = mix(col, vec3(0.05, 0.042, 0.035), grime.mul(0.55));
  const rough = table.x
    .add(grime.mul(0.4))
    .add(spark.mul(0.06))
    .mul(float(1).sub(u.wet.mul(0.22)))
    .max(0.04);
  const metal = table.y.mul(float(1).sub(grime.mul(0.5)));
  const coat = table.z.mul(float(1).sub(grime.mul(0.6)));
  return { col, rough, metal, coat, m };
}

export function paintMaterial(u: CarUniforms, noise: DataTexture, droplets: boolean): MeshPhysicalNodeMaterial {
  const p = paintNodes(u, noise);
  const mat = new MeshPhysicalNodeMaterial();
  mat.positionNode = variantPosition();
  mat.colorNode = p.col;
  mat.roughnessNode = p.rough;
  mat.metalnessNode = p.metal;
  mat.clearcoatNode = p.coat;
  mat.clearcoatRoughnessNode = float(0.035);
  if (droplets) {
    const beads = smoothstep(float(0.72), float(0.86), texture(noise, positionGeometry.xz.mul(1.7)).y)
      .mul(u.wet)
      .mul(smoothstep(float(0.4), float(0.8), carN().y));
    mat.clearcoatNormalNode = bumpMap(beads, float(0.6));
  }
  return mat;
}

export function glassMaterial(u: CarUniforms, transparent: boolean): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial();
  mat.colorNode = mix(vec3(0.11, 0.14, 0.19), vec3(0.012, 0.014, 0.02), iAccent().w);
  mat.roughnessNode = float(0.045).add(u.wet.mul(0.03));
  mat.metalnessNode = float(0.85);
  if (transparent) {
    mat.transparent = true;
    const fres = float(1).sub(dot(normalView, positionViewDirection).saturate()).pow(2);
    mat.opacityNode = mix(float(0.55), float(0.93), iAccent().w).add(fres.mul(0.4)).min(1);
  }
  return mat;
}

/** Colour, roughness, metalness for parts 0..6. */
const PART_COLORS = [
  new Vector3(0.012, 0.012, 0.014),
  new Vector3(0.62, 0.64, 0.68),
  new Vector3(0.85, 0.85, 0.82),
  new Vector3(0.16, 0.004, 0.008),
  new Vector3(0.018, 0.017, 0.02),
  new Vector3(0.14, 0.008, 0.01),
  new Vector3(0.008, 0.02, 0.14),
];
const PART_SURF = [
  new Vector3(0.62, 0.1, 0),
  new Vector3(0.18, 1, 0),
  new Vector3(0.12, 0.2, 0),
  new Vector3(0.15, 0.1, 0),
  new Vector3(0.8, 0, 0),
  new Vector3(0.2, 0.1, 0),
  new Vector3(0.2, 0.1, 0),
];

/** Same strobe the CPU uses for light splashes; keep the two in step. */
export function strobe(time: number, seed: number, calm: boolean, side: 0 | 1): number {
  if (calm) {
    const s = 0.5 + 0.5 * Math.sin(time * 3 + seed * 6.28);
    return (side === 0 ? s : 1 - s) * 0.55;
  }
  const p = (time * 1.9 + seed) % 1;
  const on = side === 0 ? p < 0.5 : p >= 0.5;
  return on && (p * 6) % 1 < 0.62 ? 1 : 0;
}

function lampEmissive(u: CarUniforms, part: N): N3 {
  const brake = iB().x;
  const siren = iB().y;
  const seed = iB().z;
  const lit = iB().w.mul(u.night);
  const p = fract(u.time.mul(1.9).add(seed));
  const burst = step(fract(p.mul(6)), float(0.62));
  const hardR = step(p, float(0.5)).mul(burst);
  const hardB = step(float(0.5), p).mul(burst);
  const soft = sin(u.time.mul(3).add(seed.mul(6.28)))
    .mul(0.5)
    .add(0.5);
  const fr = mix(hardR, soft.mul(0.55), u.calm);
  const fb = mix(hardB, float(1).sub(soft).mul(0.55), u.calm);
  const head = vec3(1.0, 0.92, 0.78).mul(lit.mul(3.6).add(0.15));
  const tail = vec3(1.0, 0.025, 0.05).mul(lit.mul(1.1).add(0.2).add(brake.mul(3.6)));
  const barR = vec3(1.0, 0.03, 0.03).mul(fr.mul(siren).mul(14));
  const barB = vec3(0.04, 0.12, 1.0).mul(fb.mul(siren).mul(18));
  return head
    .mul(is(part, 2))
    .add(tail.mul(is(part, 3)))
    .add(barR.mul(is(part, 5)))
    .add(barB.mul(is(part, 6)));
}

export function detailMaterial(u: CarUniforms): MeshStandardNodeMaterial {
  const part = carN().w;
  // spoiler/kit add-ons carry codes >= 10: draw them as trim
  const code = select(part.greaterThan(9), float(0), part);
  const surf = row(PART_SURF, 'vec3', code);
  const mat = new MeshStandardNodeMaterial();
  mat.positionNode = variantPosition();
  mat.colorNode = row(PART_COLORS, 'vec3', code);
  mat.roughnessNode = surf.x;
  mat.metalnessNode = surf.y;
  mat.emissiveNode = lampEmissive(u, code).add(vec3(0.01, 0.045, 0.06).mul(is(code, 4)));
  return mat;
}

/** Single-draw distant car: paint, glass and lamps chosen by part code. */
export function lodMaterial(u: CarUniforms, noise: DataTexture): MeshStandardNodeMaterial {
  const p = paintNodes(u, noise);
  const part = carN().w;
  const isPaint = step(part, float(-0.5))
    .mul(step(float(-1.5), part))
    .add(step(float(9), part))
    .saturate();
  const isGlass = is(part, -2);
  const code = select(part.greaterThan(9).or(part.lessThan(0)), float(0), part);
  const surf = row(PART_SURF, 'vec3', code);
  const rest = row(PART_COLORS, 'vec3', code);
  const glass = vec3(0.05, 0.06, 0.09);
  const mat = new MeshStandardNodeMaterial();
  mat.positionNode = variantPosition();
  mat.colorNode = mix(mix(rest, glass, isGlass), p.col, isPaint);
  mat.roughnessNode = mix(mix(surf.x, float(0.08), isGlass), p.rough, isPaint);
  mat.metalnessNode = mix(mix(surf.y, float(0.8), isGlass), p.metal, isPaint);
  mat.emissiveNode = lampEmissive(u, code).mul(float(1).sub(isPaint).sub(isGlass).saturate());
  return mat;
}

/** Wheels: part 0 tyre, 1 rim, 2 brake disc, 3 caliper. iPaint colours rim and caliper. */
export function wheelMaterial(): MeshStandardNodeMaterial {
  const part = carN().w;
  const rim = is(part, 1).add(is(part, 3));
  const disc = is(part, 2);
  const mat = new MeshStandardNodeMaterial();
  mat.colorNode = mix(mix(vec3(0.008, 0.008, 0.009), iPaint().xyz, rim), vec3(0.14, 0.13, 0.12), disc);
  mat.roughnessNode = mix(mix(float(0.82), float(0.24), rim), float(0.45), disc);
  mat.metalnessNode = mix(mix(float(0), float(0.92), rim), float(0.85), disc);
  return mat;
}
