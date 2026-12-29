/**
 * Life at the kerb: parked cars, market stalls, strung cables and lanterns, steaming manholes,
 * street name signs, and the Lumen cameras that watch you until the Blindhour.
 */
import {
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import type { RoadEdge, World } from '../../contracts/world';
import { rng } from '../../core/rng';
import { dressingOf, type Kerbside } from '../../world/dressing';
import type { Halo } from './buildings';
import { beam, box, Geo, quad, type V3 } from './geo';
import type { Emitter } from './lights';
import { MODE } from './materials';
import { furnitureGeo, paint } from './roads';
import { lightAt, type Shared } from './shading';
import { U } from './state';
import { canvas, canvasTexture } from './textures';
import {
  attribute,
  cameraPosition,
  cross,
  float,
  fract,
  length,
  normalize,
  positionGeometry,
  smoothstep,
  texture,
  varying,
  vec3,
} from './tsl';

// ---- parked cars -------------------------------------------------------------

const BODY: Array<[number, number, number]> = [
  [0.32, 0.33, 0.35],
  [0.025, 0.028, 0.035],
  [0.26, 0.025, 0.018],
  [0.015, 0.055, 0.19],
  [0.55, 0.55, 0.52],
  [0.015, 0.08, 0.05],
  [0.42, 0.22, 0.015],
  [0.1, 0.1, 0.11],
];

/** A parked car in about a hundred triangles. `kind`: 0 saloon, 1 hatchback, 2 van. */
export function parkedCar(g: Geo, x: number, y: number, z: number, h: number, kind: number, tint: number): void {
  const s = Math.sin(h);
  const c = Math.cos(h);
  // local x across the car, local z toward its nose
  const P = (lx: number, ly: number, lz: number): V3 => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
  const col = BODY[Math.floor(tint * BODY.length) % BODY.length];
  const body = paint(col[0], col[1], col[2]);
  const dark = paint(0.012, 0.012, 0.014);
  const glass = paint(0.02, 0.035, 0.06);
  const at = (lx: number, ly: number, lz: number, hx: number, height: number, hz: number, tail: number[]) => {
    const p = P(lx, ly, lz);
    box(g, p[0], p[1], p[2], hx, height, hz, h, tail);
  };
  at(0, 0.3, 0, 0.88, 0.52, 2.12, body);
  at(0, 0.28, 0, 0.9, 0.14, 2.16, dark);
  for (const lx of [-0.82, 0.82]) for (const lz of [-1.35, 1.35]) at(lx, 0, lz, 0.11, 0.62, 0.33, dark);
  // glasshouse: rear and front of its base and of its roof
  const [rear, front, roofRear, roofFront, top] =
    kind === 0
      ? [-1.25, 0.75, -0.8, 0.2, 1.36]
      : kind === 1
        ? [-2.05, 0.8, -1.85, 0.2, 1.42]
        : [-2.1, 1.45, -2.1, 0.9, 1.95];
  const y0 = 0.82;
  const side = kind === 2 ? body : glass;
  const a = P(-0.84, y0, front);
  const b = P(0.84, y0, front);
  const cc = P(0.84, y0, rear);
  const d = P(-0.84, y0, rear);
  const e = P(-0.74, top, roofFront);
  const f = P(0.74, top, roofFront);
  const gg = P(0.74, top, roofRear);
  const hh = P(-0.74, top, roofRear);
  quad(g, a, b, f, e, glass);
  quad(g, b, cc, gg, f, side);
  quad(g, cc, d, hh, gg, kind === 2 ? body : glass);
  quad(g, d, a, e, hh, side);
  quad(g, e, f, gg, hh, body);
  if (kind === 2) for (const lx of [-0.87, 0.87]) at(lx, 1.2, 0.55, 0.012, 0.5, 0.45, glass);
  for (const lx of [-0.6, 0.6]) {
    at(lx, 0.55, 2.13, 0.2, 0.13, 0.015, paint(0.45, 0.45, 0.4));
    // tail reflectors flash back at your headlights
    at(lx, 0.58, -2.13, 0.2, 0.13, 0.015, paint(0.22, 0.012, 0.01, 2, MODE.retro, 1, 0.08, 0.04));
  }
}

// ---- stalls -------------------------------------------------------------------

const CANOPY: Array<[number, number, number]> = [
  [0.42, 0.03, 0.02],
  [0.03, 0.2, 0.22],
  [0.45, 0.25, 0.02],
  [0.18, 0.04, 0.24],
];

function stall(g: Geo, st: Kerbside): void {
  const s = Math.sin(st.h);
  const c = Math.cos(st.h);
  const P = (lx: number, ly: number, lz: number): V3 => [st.x + lx * c + lz * s, st.y + ly, st.z - lx * s + lz * c];
  const at = (lx: number, ly: number, lz: number, hx: number, height: number, hz: number, tail: number[]) => {
    const p = P(lx, ly, lz);
    box(g, p[0], p[1], p[2], hx, height, hz, st.h, tail);
  };
  const r = rng(Math.floor(st.tint * 1e6));
  const col = CANOPY[Math.floor(r() * CANOPY.length)];
  const cloth = paint(col[0], col[1], col[2], 0.12, MODE.always);
  const cream = paint(0.5, 0.45, 0.33, 0.08, MODE.always);
  const wood = paint(0.14, 0.08, 0.04);
  at(0, 0, 0, 0.5, 0.92, 1.25, wood);
  at(0, 0.92, 0, 0.58, 0.07, 1.32, paint(0.26, 0.18, 0.1));
  for (const lx of [-0.62, 0.62]) for (const lz of [-1.3, 1.3]) at(lx, 0, lz, 0.035, 2.35, 0.035, wood);
  const strips = 7;
  for (let i = 0; i < strips; i++) {
    const z0 = -1.45 + (i / strips) * 2.9;
    const z1 = -1.45 + ((i + 1) / strips) * 2.9;
    const tone = i % 2 ? cream : cloth;
    for (const k of [-1, 1]) {
      const a = P(k * 0.95, 2.25, z0);
      const b = P(k * 0.95, 2.25, z1);
      const e = P(0, 2.72, z1);
      const f = P(0, 2.72, z0);
      // both faces, so the underside glows over the counter
      quad(g, a, b, e, f, tone);
      quad(g, f, e, b, a, tone);
    }
  }
  const goods: Array<[number, number, number]> = [
    [0.6, 0.16, 0.02],
    [0.45, 0.04, 0.03],
    [0.12, 0.35, 0.06],
    [0.6, 0.48, 0.05],
    [0.35, 0.35, 0.4],
  ];
  for (let i = 0; i < 8; i++) {
    const g3 = goods[Math.floor(r() * goods.length)];
    at((i % 2 ? 1 : -1) * 0.24, 0.99, -0.95 + Math.floor(i / 2) * 0.63, 0.17, 0.1 + r() * 0.2, 0.22, paint(...g3));
  }
  for (const lz of [-0.6, 0.6]) at(0, 2.05, lz, 0.07, 0.14, 0.07, paint(0.4, 0.3, 0.15, 5, MODE.lamp, 1, 0.6, 0.22));
}

// ---- per-chunk plan -------------------------------------------------------------

interface Cable {
  a: V3;
  b: V3;
  lanterns: boolean;
}

export interface ChunkStreet {
  cars: Kerbside[];
  stalls: Kerbside[];
  posts: Kerbside[];
  cables: Cable[];
  holes: V3[];
}

interface Camera {
  x: number;
  y: number;
  z: number;
}

export interface Street {
  chunks: Map<number, ChunkStreet>;
  halos: Halo[];
  emitters: Emitter[];
  group: Group;
  /** Turn the cameras toward the player, or let them hang. */
  update(x: number, y: number, z: number, dt: number): void;
}

const LANTERNS = 3;
const ARM = 0.55;

export function planStreet(
  world: World,
  shared: Shared,
  furniture: Material,
  keyOf: (x: number, z: number) => number,
): Street {
  const chunks = new Map<number, ChunkStreet>();
  const halos: Halo[] = [];
  const emitters: Emitter[] = [];
  const chunk = (x: number, z: number) => {
    const key = keyOf(x, z);
    let c = chunks.get(key);
    if (!c) chunks.set(key, (c = { cars: [], stalls: [], posts: [], cables: [], holes: [] }));
    return c;
  };
  const d = dressingOf(world);
  for (const car of d.cars) chunk(car.x, car.z).cars.push(car);
  for (const st of d.stalls) {
    chunk(st.x, st.z).stalls.push(st);
    emitters.push({ x: st.x, y: st.y + 2, z: st.z, r: 2.4, g: 1.3, b: 0.5, pool: 5.5, k: 0.3, width: 0.3, off: false });
    halos.push({ x: st.x, y: st.y + 2.1, z: st.z, size: 0.5, r: 1.4, g: 0.8, b: 0.3, mode: MODE.lamp });
  }
  for (const p of d.posts) chunk(p.x, p.z).posts.push(p);

  // ---- cables need a wall at both ends, so look the buildings up by cell ----
  const cells = new Map<number, number[]>();
  const cellKey = (x: number, z: number) => Math.floor(x / 32) * 4096 + Math.floor(z / 32);
  world.buildings.forEach((b, i) => {
    const rad = Math.hypot(b.hx, b.hz);
    for (let x = Math.floor((b.x - rad) / 32); x <= Math.floor((b.x + rad) / 32); x++) {
      for (let z = Math.floor((b.z - rad) / 32); z <= Math.floor((b.z + rad) / 32); z++) {
        const k = x * 4096 + z;
        const list = cells.get(k);
        if (list) list.push(i);
        else cells.set(k, [i]);
      }
    }
  });
  const anchored = (x: number, y: number, z: number) =>
    !!cells.get(cellKey(x, z))?.some((i) => {
      const b = world.buildings[i];
      const c = Math.cos(b.rot);
      const s = Math.sin(b.rot);
      const lx = (x - b.x) * c - (z - b.z) * s;
      const lz = (x - b.x) * s + (z - b.z) * c;
      return b.y + b.h > y && Math.hypot(Math.max(0, Math.abs(lx) - b.hx), Math.max(0, Math.abs(lz) - b.hz)) < 2.2;
    });

  const r = rng(world.seed ^ 0x57ee7);
  const along = (
    e: RoadEdge,
    step: number,
    from: number,
    visit: (x: number, y: number, z: number, nx: number, nz: number) => void,
  ) => {
    let i = 0;
    for (let s = from; s < e.length - from; s += step) {
      while (i < e.cum.length - 2 && e.cum[i + 1] < s) i++;
      const k = i * 3;
      const u = (s - e.cum[i]) / (e.cum[i + 1] - e.cum[i] || 1);
      const dx = e.pts[k + 3] - e.pts[k];
      const dz = e.pts[k + 5] - e.pts[k + 2];
      const l = Math.hypot(dx, dz) || 1;
      visit(
        e.pts[k] + dx * u,
        e.pts[k + 1] + (e.pts[k + 4] - e.pts[k + 1]) * u,
        e.pts[k + 2] + dz * u,
        -dz / l,
        dx / l,
      );
    }
  };
  const vents: number[] = [];
  for (const e of world.edges) {
    if (e.bridge || e.tunnel || (e.cls !== 'street' && e.cls !== 'alley' && e.cls !== 'arterial')) continue;
    const district = e.district;
    if (district !== 'lantern' && district !== 'crown') continue;
    const hw = e.width / 2;
    const walk = e.cls === 'arterial' ? 4 : e.cls === 'street' ? 3 : 0.9;
    const lanterns = district === 'lantern';
    along(e, lanterns ? 23 : 47, 14, (x, y, z, nx, nz) => {
      const reach = hw + walk;
      const h = e.cls === 'arterial' ? 9 : 7.2;
      const a: V3 = [x - nx * reach, y + h, z - nz * reach];
      const b: V3 = [x + nx * reach, y + h, z + nz * reach];
      if (!anchored(a[0], a[1], a[2]) || !anchored(b[0], b[1], b[2])) return;
      chunk(x, z).cables.push({ a, b, lanterns });
      if (!lanterns) return;
      for (let i = 1; i <= LANTERNS; i++) {
        const t = i / (LANTERNS + 1);
        halos.push({
          x: a[0] + (b[0] - a[0]) * t,
          y: a[1] - 2.8 * t * (1 - t) - 0.3,
          z: a[2] + (b[2] - a[2]) * t,
          size: 0.55,
          r: 1.9,
          g: 0.3,
          b: 0.12,
          mode: MODE.lamp,
        });
      }
      emitters.push({ x, y: y + h - 1, z, r: 2.4, g: 0.45, b: 0.2, pool: 9, k: 0.2, width: 0.4, off: false });
    });
    along(e, 62, 24 + r() * 20, (x, y, z, nx, nz) => {
      if (r() > 0.55) return;
      const lat = (r() < 0.5 ? -1 : 1) * hw * (0.3 + r() * 0.3);
      const px = x + nx * lat;
      const pz = z + nz * lat;
      chunk(px, pz).holes.push([px, y, pz]);
      vents.push(px, y, pz, r());
    });
  }

  const group = new Group();
  group.name = 'street';
  group.add(steam(vents, shared));
  const names = nameSigns(world);
  if (names) group.add(names);
  const cameras: Camera[] = d.posts
    .filter((p) => p.kind === 1)
    .map((p) => ({ x: p.x + Math.sin(p.h) * ARM, y: p.y + 5.6, z: p.z + Math.cos(p.h) * ARM }));
  const watch = cameraHeads(cameras, furniture);
  group.add(watch.mesh);
  return { chunks, halos, emitters, group, update: watch.update };
}

/** Append one chunk's dressing to its furniture mesh. */
export function buildStreet(plan: ChunkStreet, g: Geo): void {
  for (const c of plan.cars) parkedCar(g, c.x, c.y, c.z, c.h, c.kind, c.tint);
  for (const s of plan.stalls) stall(g, s);
  const iron = paint(0.06, 0.065, 0.075);
  for (const p of plan.posts) {
    box(g, p.x, p.y - 0.3, p.z, 0.075, p.kind === 1 ? 6 : 3.6, 0.075, p.h, iron);
    // the camera's arm reaches toward the junction
    if (p.kind === 1)
      beam(g, [p.x, p.y + 5.75, p.z], [p.x + Math.sin(p.h) * ARM, p.y + 5.75, p.z + Math.cos(p.h) * ARM], 0.06, iron);
  }
  const wire = paint(0.012, 0.012, 0.015);
  for (const { a, b, lanterns } of plan.cables) {
    const at = (t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] - 2.8 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
    for (let i = 0; i < 5; i++) beam(g, at(i / 5), at((i + 1) / 5), 0.022, wire);
    // a second, slacker line: power and somebody's washing
    for (let i = 0; i < 4; i++) {
      const p = at(i / 4);
      const q = at((i + 1) / 4);
      beam(
        g,
        [p[0] + 0.5, p[1] + 0.6 - i * 0.1, p[2] + 0.5],
        [q[0] + 0.5, q[1] + 0.5 - i * 0.1, q[2] + 0.5],
        0.018,
        wire,
      );
    }
    if (!lanterns) continue;
    for (let i = 1; i <= LANTERNS; i++) {
      const p = at(i / (LANTERNS + 1));
      box(g, p[0], p[1] - 0.52, p[2], 0.2, 0.4, 0.2, 0.78, paint(0.3, 0.02, 0.01, 2.4, MODE.lamp, 1, 0.16, 0.05), true);
      box(g, p[0], p[1] - 0.13, p[2], 0.1, 0.06, 0.1, 0.78, wire);
    }
  }
  const lid = paint(0.035, 0.033, 0.032);
  for (const [x, y, z] of plan.holes) {
    const c = g.v(x, y + 0.02, z, 0, 1, 0, ...lid);
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      g.v(x + Math.sin(a) * 0.42, y + 0.02, z + Math.cos(a) * 0.42, 0, 1, 0, ...lid);
      if (i) g.tri(c, c + i, c + i + 1);
    }
  }
}

// ---- steam ----------------------------------------------------------------------

function steam(vents: number[], shared: Shared): Mesh {
  const PUFFS = 4;
  const n = vents.length / 4;
  const at = new Float32Array(n * PUFFS * 4);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < PUFFS; k++) {
      at.set([vents[i * 4], vents[i * 4 + 1], vents[i * 4 + 2], vents[i * 4 + 3] + k / PUFFS], (i * PUFFS + k) * 4);
    }
  }
  const geo = new InstancedBufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.setAttribute('aAt', new InstancedBufferAttribute(at, 4));
  geo.instanceCount = n * PUFFS;
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const a = attribute('aAt', 'vec4');
  const life = fract(U.time.mul(0.23).add(a.w));
  const centre = a.xyz.add(vec3(life.mul(0.8), life.mul(2.6).add(0.25), life.mul(0.35)));
  const to = normalize(centre.sub(cameraPosition));
  const right = normalize(cross(to, vec3(0, 1, 0)));
  const up = cross(right, to);
  const size = life.mul(1.8).add(0.5);
  m.positionNode = centre.add(right.mul(positionGeometry.x).add(up.mul(positionGeometry.y)).mul(size));
  const vUv = varying(positionGeometry.xy);
  const vLife = varying(life);
  const vDist = varying(length(centre.sub(cameraPosition)));
  const vXz = varying(a.xz);
  m.colorNode = U.horizon
    .mul(0.35)
    .add(lightAt(shared, vXz).mul(0.5))
    .add(vec3(0.05, 0.055, 0.07));
  m.opacityNode = smoothstep(0.5, 0.05, length(vUv))
    .mul(float(1).sub(vLife))
    .mul(smoothstep(0, 0.15, vLife))
    .mul(smoothstep(140, 60, vDist))
    .mul(smoothstep(2, 7, vDist))
    .mul(0.34);
  const mesh = new Mesh(geo, m);
  mesh.frustumCulled = false;
  mesh.name = 'steam';
  return mesh;
}

// ---- street names -----------------------------------------------------------------

/** One mesh and one texture for every name blade in the city. */
function nameSigns(world: World): Mesh | null {
  const posts = dressingOf(world).posts;
  if (!posts.length) return null;
  const names = [...new Set(world.edges.map((e) => e.name))];
  const COLS = 4;
  const ROWS = Math.ceil(names.length / COLS);
  const W = 256;
  const H = 40;
  const [c, g2] = canvas(W * COLS, H * ROWS);
  g2.textAlign = 'center';
  g2.textBaseline = 'middle';
  names.forEach((name, i) => {
    const x = (i % COLS) * W;
    const y = Math.floor(i / COLS) * H;
    g2.fillStyle = '#0d3b36';
    g2.fillRect(x, y, W, H);
    g2.strokeStyle = '#dfe9e4';
    g2.lineWidth = 2;
    g2.strokeRect(x + 3, y + 3, W - 6, H - 6);
    g2.fillStyle = '#f2f7f4';
    g2.font = '600 22px system-ui, sans-serif';
    g2.fillText(name.toUpperCase(), x + W / 2, y + H / 2 + 1, W - 18);
  });
  const geo = new Geo({ uv: 2 });
  for (const p of posts) {
    const node = world.nodes[(p as Kerbside & { node: number }).node];
    let level = 0;
    const seen = new Set<string>();
    for (const id of node.edges) {
      const e = world.edges[id];
      if (seen.has(e.name) || level > 1) continue;
      seen.add(e.name);
      const i = e.a === node.id ? 0 : e.cum.length - 2;
      const dx = e.pts[i * 3 + 3] - e.pts[i * 3];
      const dz = e.pts[i * 3 + 5] - e.pts[i * 3 + 2];
      const l = Math.hypot(dx, dz) || 1;
      const tx = dx / l;
      const tz = dz / l;
      const k = names.indexOf(e.name);
      const u0 = (k % COLS) / COLS;
      const u1 = u0 + 1 / COLS;
      const v1 = 1 - Math.floor(k / COLS) / ROWS;
      const v0 = v1 - 1 / ROWS;
      const y = p.y + 2.85 + level * 0.34;
      for (const face of [1, -1]) {
        const nx = -tz * face;
        const nz = tx * face;
        const corner = (u: number, v: number) =>
          geo.v(
            p.x + tx * u * 0.85 * face + nx * 0.09,
            y + v * 0.3,
            p.z + tz * u * 0.85 * face + nz * 0.09,
            nx,
            0,
            nz,
            u < 0 ? u0 : u1,
            v ? v1 : v0,
          );
        geo.face(corner(1, 0), corner(-1, 0), corner(-1, 1), corner(1, 1));
      }
      level++;
    }
  }
  const tex = canvasTexture(c);
  const m = new MeshLambertNodeMaterial({ side: DoubleSide });
  const t = texture(tex);
  m.colorNode = t.rgb;
  // reflective plate: a little light of its own so it reads after dark
  m.emissiveNode = t.rgb.mul(U.night.mul(0.22));
  const mesh = new Mesh(geo.build() as InstancedBufferGeometry, m);
  mesh.name = 'street-names';
  return mesh;
}

// ---- Lumen cameras ---------------------------------------------------------------

/**
 * Camera heads that swivel to follow the player. When the grid goes blind they drop and hang, the
 * one sure sign from the street that nobody is watching.
 */
function cameraHeads(list: Camera[], material: Material) {
  const g = furnitureGeo();
  const white = paint(0.55, 0.56, 0.58);
  const dark = paint(0.015, 0.015, 0.02);
  // pivot at the origin, lens toward +z
  box(g, 0, -0.14, 0.2, 0.14, 0.26, 0.3, 0, white, true);
  box(g, 0, 0.12, 0.26, 0.17, 0.05, 0.36, 0, white, true);
  box(g, 0, -0.09, 0.52, 0.09, 0.17, 0.035, 0, dark, true);
  box(g, 0.08, 0.02, 0.525, 0.028, 0.05, 0.02, 0, paint(0.2, 0.01, 0.01, 5, MODE.day, 1, 0.06, 0.04), true);
  const geo = g.build() as InstancedBufferGeometry;
  const mesh = new InstancedMesh(geo, material, Math.max(1, list.length));
  mesh.count = list.length;
  mesh.frustumCulled = false;
  mesh.name = 'cameras';
  const yaw = new Float32Array(list.length);
  const pitch = new Float32Array(list.length);
  const m = new Matrix4();
  const q = new Quaternion();
  const axis = new Vector3();
  const tilt = new Quaternion();
  const pos = new Vector3();
  const one = new Vector3(1, 1, 1);
  const up = new Vector3(0, 1, 0);
  const write = (i: number) => {
    const c = list[i];
    q.setFromAxisAngle(up, yaw[i]).multiply(tilt.setFromAxisAngle(axis.set(1, 0, 0), pitch[i]));
    mesh.setMatrixAt(i, m.compose(pos.set(c.x, c.y, c.z), q, one));
  };
  for (let i = 0; i < list.length; i++) {
    yaw[i] = (i * 2.4) % (Math.PI * 2);
    pitch[i] = 0.35;
    write(i);
  }
  let time = 0;
  return {
    mesh,
    update(x: number, y: number, z: number, dt: number): void {
      time += dt;
      const blind = U.night.value > 0.9;
      const turn = 1 - Math.exp(-dt * 3.2);
      let moved = false;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        const dx = x - c.x;
        const dz = z - c.z;
        const flat = dx * dx + dz * dz;
        if (flat > 110 * 110) continue;
        if (blind) pitch[i] += (1.38 + Math.sin(time * 1.3 + i) * 0.05 - pitch[i]) * turn * 0.6;
        else {
          const to = Math.atan2(dx, dz);
          let off = to - yaw[i];
          off -= Math.round(off / (Math.PI * 2)) * Math.PI * 2;
          yaw[i] += off * turn;
          pitch[i] += (Math.atan2(c.y - y - 1, Math.sqrt(flat)) - pitch[i]) * turn;
        }
        write(i);
        moved = true;
      }
      if (moved) mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
