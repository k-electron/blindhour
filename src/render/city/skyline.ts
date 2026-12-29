/** Always-visible things: the far city, bridge pylons and cables, and every halo of light. */
import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { CHUNK, type RoadEdge, WORLD_HALF, type World } from '../../contracts/world';
import { rng } from '../../core/rng';
import type { Halo } from './buildings';
import { STYLE } from './facadeMaterial';
import { beam, box, type V3 } from './geo';
import { MODE } from './materials';
import { furnitureGeo, outerHalf, paint, type RoadNet } from './roads';

export function skyline(world: World, material: Material): InstancedMesh {
  const list = world.buildings.filter((b) => b.h > 3.5 && b.style !== 'container');
  const geo = new BoxGeometry(2, 1, 2).translate(0, 0.5, 0);
  // the underside is never seen
  const index = geo.getIndex()!.array as Uint16Array;
  geo.setIndex([...index.slice(0, 18), ...index.slice(24)]);
  geo.clearGroups();
  const info = new Float32Array(list.length * 4);
  const tint = new Float32Array(list.length * 3);
  const mesh = new InstancedMesh(geo, material, list.length);
  const m = new Matrix4();
  const q = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const p = new Vector3();
  const s = new Vector3();
  const c = new Color();
  const tones: Record<string, number> = {
    tower: 0x66625d,
    glass: 0x2b3a48,
    brick: 0x6e3f30,
    shop: 0x80745f,
    warehouse: 0x626a70,
    house: 0x8d8272,
    tank: 0x969a98,
    parking: 0x74726b,
  };
  list.forEach((b, i) => {
    q.setFromAxisAngle(up, b.rot);
    m.compose(p.set(b.x, b.y - 2, b.z), q, s.set(b.hx * 0.99, b.h + 2, b.hz * 0.99));
    mesh.setMatrixAt(i, m);
    const cx = Math.floor((b.x + WORLD_HALF) / CHUNK);
    const cz = Math.floor((b.z + WORLD_HALF) / CHUNK);
    const r = rng(b.seed);
    info.set([STYLE[b.style], r(), b.y, cx + 32 * cz], i * 4);
    c.setHex(tones[b.style] ?? 0x666666).multiplyScalar(0.8 + r() * 0.4);
    c.toArray(tint, i * 3);
  });
  geo.setAttribute('aInfo', new InstancedBufferAttribute(info, 4));
  geo.setAttribute('aTint', new InstancedBufferAttribute(tint, 3));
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
