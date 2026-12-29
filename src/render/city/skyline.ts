/** Always-visible things: the far city, bridge pylons and cables, and every halo of light. */
import {
  type BufferGeometry,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  type Material,
  Mesh,
} from 'three/webgpu';
import { CHUNK, type RoadEdge, WORLD_HALF, type World } from '../../contracts/world';
import { buildingLook, type Halo, houseOf, tiersOf, warehouseRise } from './buildings';
import { STYLE } from './facadeMaterial';
import { beam, box, type V3 } from './geo';
import { MODE } from './materials';
import { furnitureGeo, outerHalf, paint, type RoadNet } from './roads';

/** Floats per far block: x, base, z, rot | hx, hz, height, roof | style, seed, ground, chunk | colour, shop | grid | roof colour. */
const STRIDE = 23;

/** A unit block with a ridged lid. `aFace`: 0..3 walls in the detailed order, 4 lid, 5 roof slopes and gables. */
function blockGeometry(): InstancedBufferGeometry {
  const pos: number[] = [];
  const face: number[] = [];
  const index: number[] = [];
  const put = (f: number, pts: number[][]) => {
    const i = face.length;
    for (const p of pts) {
      pos.push(...p);
      face.push(f);
    }
    index.push(i, i + 1, i + 2);
    if (pts.length === 4) index.push(i, i + 2, i + 3);
  };
  const corners = [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, -1],
  ];
  for (let f = 0; f < 4; f++) {
    const [ax, az] = corners[f];
    const [bx, bz] = corners[(f + 1) % 4];
    put(f, [
      [ax, 0, az],
      [bx, 0, bz],
      [bx, 1, bz],
      [ax, 1, az],
    ]);
  }
  put(4, [
    [-1, 1, 1],
    [1, 1, 1],
    [1, 1, -1],
    [-1, 1, -1],
  ]);
  // above y = 1 the second unit is the roof, ridge along x
  for (const k of [1, -1]) {
    put(5, [
      [-k, 1, k],
      [k, 1, k],
      [k, 2, 0],
      [-k, 2, 0],
    ]);
    put(5, [
      [k, 1, k],
      [k, 1, -k],
      [k, 2, 0],
    ]);
  }
  const geo = new InstancedBufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('aFace', new Float32BufferAttribute(face, 1));
  geo.setIndex(index);
  return geo;
}

export function skyline(world: World, material: Material, shopfront: (i: number) => boolean): Mesh {
  const data: number[] = [];
  world.buildings.forEach((b, i) => {
    if (b.h <= 3.5 || b.style === 'container') return;
    const look = buildingLook(b);
    const chunk = Math.floor((b.x + WORLD_HALF) / CHUNK) + 32 * Math.floor((b.z + WORLD_HALF) / CHUNK);
    const cos = Math.cos(b.rot);
    const sin = Math.sin(b.rot);
    const house = b.style === 'house' ? houseOf(b) : null;
    const tiers = house ? [{ ox: 0, oz: 0, hx: b.hx, hz: b.hz, top: house.eaves }] : tiersOf(b);
    let y0 = -2;
    for (const t of tiers) {
      let rise = 0;
      let roof = [0.045, 0.043, 0.044];
      if (house) {
        rise = house.ridge - house.eaves;
        if (rise > 0) roof = house.tiles;
      } else if (b.style === 'warehouse') {
        rise = warehouseRise(b);
        roof = [0.1, 0.11, 0.12];
      }
      data.push(b.x + t.ox * cos + t.oz * sin, b.y + y0, b.z - t.ox * sin + t.oz * cos, b.rot);
      data.push(t.hx * 0.995, t.hz * 0.995, t.top - y0, rise);
      data.push(STYLE[b.style], look.seed, b.y, chunk);
      data.push(...look.base, shopfront(i) && y0 < 0 ? 1 : 0);
      data.push(look.cw, look.ch, look.wx, look.wy);
      data.push(...roof);
      y0 = t.top;
    }
  });
  const geo = blockGeometry();
  const buffer = new InstancedInterleavedBuffer(new Float32Array(data), STRIDE);
  const attr = (name: string, size: number, offset: number) =>
    geo.setAttribute(name, new InterleavedBufferAttribute(buffer, size, offset));
  attr('aPos', 4, 0);
  attr('aSize', 4, 4);
  attr('aInfo', 4, 8);
  attr('aTint', 4, 12);
  attr('aWin', 4, 16);
  attr('aRoof', 3, 20);
  geo.instanceCount = data.length / STRIDE;
  const mesh = new Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.name = 'skyline';
  return mesh;
}

export function halos(list: Halo[], material: Material): { mesh: Mesh; at: InstancedBufferAttribute } {
  const geo = new InstancedBufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const at = new Float32Array(list.length * 4);
  const col = new Float32Array(list.length * 4);
  list.forEach((h, i) => {
    at.set([h.x, h.y, h.z, h.size], i * 4);
    col.set([h.r, h.g, h.b, h.mode], i * 4);
  });
  const aAt = new InstancedBufferAttribute(at, 4);
  geo.setAttribute('aAt', aAt);
  geo.setAttribute('aColor', new InstancedBufferAttribute(col, 4));
  geo.instanceCount = list.length;
  const mesh = new Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  mesh.name = 'halos';
  return { mesh, at: aAt };
}

/** Connected runs of bridge edges, each walked end to end. */
function bridgeChains(world: World): RoadEdge[][] {
  const seen = new Set<number>();
  const chains: RoadEdge[][] = [];
  for (const start of world.edges) {
    if (!start.bridge || seen.has(start.id)) continue;
    const chain = [start];
    seen.add(start.id);
    for (const end of ['a', 'b'] as const) {
      let node = start[end];
      for (;;) {
        const next = world.nodes[node].edges
          .map((id) => world.edges[id])
          .find((e) => e.bridge && !seen.has(e.id) && e.name === start.name);
        if (!next) break;
        seen.add(next.id);
        if (end === 'a') chain.unshift(next);
        else chain.push(next);
        node = next.a === node ? next.b : next.a;
      }
    }
    chains.push(chain);
  }
  return chains;
}

/** Suspension towers on the long bridges. They are the skyline from half the map away. */
export function landmarks(world: World, net: RoadNet, material: Material, lights: Halo[]): Group {
  const group = new Group();
  group.name = 'landmarks';
  for (const chain of bridgeChains(world)) {
    const total = chain.reduce((s, e) => s + e.length, 0);
    if (total < 500 || chain.some((e) => e.name === 'Halo Ring' || e.name.endsWith('Ramp'))) continue;
    // orient every edge along the walk
    let node =
      chain.length > 1
        ? chain[1].a === chain[0].a || chain[1].b === chain[0].a
          ? chain[0].b
          : chain[0].a
        : chain[0].a;
    const forward = chain.map((e) => {
      const dir = e.a === node;
      node = dir ? e.b : e.a;
      return dir;
    });
    const at = (dist: number) => {
      let d = Math.max(0, Math.min(total, dist));
      for (let i = 0; i < chain.length; i++) {
        const e = chain[i];
        if (d <= e.length || i === chain.length - 1) {
          const p = net.at(e, forward[i] ? d : e.length - d);
          const k = forward[i] ? 1 : -1;
          return { x: p.x, y: p.y, z: p.z, tx: p.tx * k, tz: p.tz * k, half: outerHalf(e) + 1.6 };
        }
        d -= e.length;
      }
      throw new Error('empty bridge');
    };
    const g = furnitureGeo();
    const red = paint(0.35, 0.05, 0.02);
    const cable = paint(0.2, 0.06, 0.03);
    const strip = paint(0.1, 0.1, 0.1, 2.2, MODE.lamp, 1, 0.55, 0.2);
    const towers = [total * 0.28, total * 0.72];
    const TOP = 74;
    for (const d of towers) {
      const p = at(d);
      const floor = Math.max(world.terrain(p.x, p.z), -10) - 2;
      const rot = Math.atan2(p.tx, p.tz);
      for (const k of [-1, 1]) {
        const x = p.x - p.tz * p.half * k;
        const z = p.z + p.tx * p.half * k;
        box(g, x, floor, z, 1.4, p.y + TOP - floor, 2.1, rot, red);
        box(g, x, floor, z, 2.6, -floor + 1.5, 3.4, rot, paint(0.18, 0.17, 0.16));
        box(g, x - p.tz * 1.45 * k, p.y + 2, z + p.tx * 1.45 * k, 0.1, TOP - 4, 0.25, rot, strip);
        lights.push({ x, y: p.y + TOP + 2, z, size: 3.4, r: 3, g: 0.14, b: 0.08, mode: MODE.chase });
      }
      for (const h of [TOP - 3, TOP * 0.62, -4]) {
        const a: V3 = [p.x - p.tz * p.half, p.y + h, p.z + p.tx * p.half];
        const b: V3 = [p.x + p.tz * p.half, p.y + h, p.z - p.tx * p.half];
        beam(g, a, b, 1.1, red);
      }
    }
    // main cables: up from the banks, sagging between the towers, with hangers to the deck
    const span = towers[1] - towers[0];
    const height = (d: number) => {
      if (d < towers[0]) return 1.5 + (TOP - 1.5) * ((d - (towers[0] - span / 2)) / (span / 2)) ** 2;
      if (d > towers[1]) return 1.5 + (TOP - 1.5) * ((towers[1] + span / 2 - d) / (span / 2)) ** 2;
      const u = (d - towers[0]) / span - 0.5;
      return 6 + (TOP - 6) * 4 * u * u;
    };
    const from = Math.max(0, towers[0] - span / 2);
    const to = Math.min(total, towers[1] + span / 2);
    const steps = Math.ceil((to - from) / 12);
    for (const k of [-1, 1]) {
      let prev: V3 | null = null;
      for (let i = 0; i <= steps; i++) {
        const d = from + ((to - from) * i) / steps;
        const p = at(d);
        const x = p.x - p.tz * p.half * k;
        const z = p.z + p.tx * p.half * k;
        const top: V3 = [x, p.y + height(d), z];
        if (prev) beam(g, prev, top, 0.32, cable);
        if (i % 2 === 0 && height(d) > 3) beam(g, [x, p.y + 0.6, z], top, 0.06, cable);
        lights.push({ x, y: top[1] + 0.4, z, size: 0.9, r: 1.8, g: 1.1, b: 0.5, mode: MODE.lamp });
        prev = top;
      }
    }
    const mesh = new Mesh(g.build() as BufferGeometry, material);
    group.add(mesh);
  }
  return group;
}
