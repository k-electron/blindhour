/** Port Solace: seeded, node-safe map data and queries. */
import type { Wall, World } from '../contracts/world';
import { CHUNK, WORLD_HALF } from '../contracts/world';
import { rng } from '../core/rng';
import { setDressing } from './dressing';
import { buildFeatures } from './features';
import { cellIndex, GN, GridBuilder } from './grid';
import { buildRoads, districtAt } from './layout';
import { buildNetwork } from './network';
import { RoadIndex } from './query';
import { createRouter } from './route';
import { makeBaseHeight, Terrain } from './terrain';

/** Where the deliberate crests go (the closest straight block to each point gets one). */
const CRESTS: Array<[number, number]> = [
  [-1150, -700],
  [1700, 300],
  [2130, 1100],
  [-300, 1200],
  [-1590, 1150],
  [-2000, -790],
  [1500, -330],
  [900, 1890],
  [-640, 1100],
  [-1570, -900],
  [1180, 500],
  [-2350, -420],
];

export function createWorld(seed = 1): World {
  const base = makeBaseHeight(seed);
  const terrain = new Terrain(base);
  const defs = buildRoads(rng(seed ^ 0x51a7e));
  const { nodes, edges, jumps } = buildNetwork(defs, base, CRESTS);
  terrain.carve(edges, nodes);
  terrain.paintSurfaces();
  const roads = new RoadIndex(edges, nodes, terrain);
  const { buildings, props, breakers, pois, walls, dressing } = buildFeatures({
    seed,
    nodes,
    edges,
    terrain,
    roads,
    base,
    jumps,
  });

  // ---- wall and prop lookup ----
  const wallBuilder = new GridBuilder();
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    wallBuilder.add(i, Math.min(w.ax, w.bx), Math.min(w.az, w.bz), Math.max(w.ax, w.bx), Math.max(w.az, w.bz));
  }
  const wallGrid = wallBuilder.build();
  const wallStamp = new Int32Array(walls.length);
  const propBuilder = new GridBuilder();
  for (let i = 0; i < props.length; i++) {
    const p = props[i];
    if (p.radius > 0) propBuilder.add(i, p.x - p.radius, p.z - p.radius, p.x + p.radius, p.z + p.radius);
  }
  const propGrid = propBuilder.build();
  const propStamp = new Int32Array(props.length);
  let stamp = 0;

  const chunkCount = Math.ceil((WORLD_HALF * 2) / CHUNK);
  const chunks = Array.from({ length: chunkCount * chunkCount }, () => ({
    buildings: [] as number[],
    props: [] as number[],
    edges: [] as number[],
  }));
  const chunkOf = (x: number, z: number) => {
    const cx = Math.max(0, Math.min(chunkCount - 1, Math.floor((x + WORLD_HALF) / CHUNK)));
    const cz = Math.max(0, Math.min(chunkCount - 1, Math.floor((z + WORLD_HALF) / CHUNK)));
    return chunks[cz * chunkCount + cx];
  };
  for (let i = 0; i < buildings.length; i++) chunkOf(buildings[i].x, buildings[i].z).buildings.push(i);
  for (let i = 0; i < props.length; i++) chunkOf(props[i].x, props[i].z).props.push(i);
  for (const e of edges) {
    const seen = new Set<object>();
    for (let i = 0; i < e.cum.length; i++) {
      const c = chunkOf(e.pts[i * 3], e.pts[i * 3 + 2]);
      if (!seen.has(c)) {
        seen.add(c);
        c.edges.push(e.id);
      }
    }
  }
  const empty = { buildings: [], props: [], edges: [] };

  const nearestRoad: World['nearestRoad'] = (x, z, yHint, maxDist, out) => roads.nearestRoad(x, z, yHint, maxDist, out);
  const router = createRouter(nodes, edges, { nearestRoad });

  const world: World = {
    seed,
    nodes,
    edges,
    buildings,
    props,
    breakers,
    pois,
    terrain: (x, z) => terrain.height(x, z),
    ground: (x, z, yHint, out) => roads.ground(x, z, yHint, out),
    nearestRoad,
    district: districtAt,
    walls(x: number, z: number, r: number, visit: (w: Wall) => void): void {
      stamp++;
      const { start, items } = wallGrid;
      const i1 = cellIndex(x + r);
      const j1 = cellIndex(z + r);
      for (let j = cellIndex(z - r); j <= j1; j++)
        for (let i = cellIndex(x - r); i <= i1; i++) {
          const k = j * GN + i;
          for (let q = start[k]; q < start[k + 1]; q++) {
            const id = items[q];
            if (wallStamp[id] === stamp) continue;
            wallStamp[id] = stamp;
            const w = walls[id];
            const dx = w.bx - w.ax;
            const dz = w.bz - w.az;
            const l2 = dx * dx + dz * dz;
            let t = l2 > 0 ? ((x - w.ax) * dx + (z - w.az) * dz) / l2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const ex = x - w.ax - dx * t;
            const ez = z - w.az - dz * t;
            if (ex * ex + ez * ez <= r * r) visit(w);
          }
        }
    },
    propsNear(x: number, z: number, r: number, visit: (i: number) => void): void {
      stamp++;
      const { start, items } = propGrid;
      const i1 = cellIndex(x + r);
      const j1 = cellIndex(z + r);
      for (let j = cellIndex(z - r); j <= j1; j++)
        for (let i = cellIndex(x - r); i <= i1; i++) {
          const k = j * GN + i;
          for (let q = start[k]; q < start[k + 1]; q++) {
            const id = items[q];
            if (propStamp[id] === stamp) continue;
            propStamp[id] = stamp;
            const p = props[id];
            const reach = r + p.radius;
            if ((p.x - x) ** 2 + (p.z - z) ** 2 <= reach * reach) visit(id);
          }
        }
    },
    route: router,
    chunk(cx: number, cz: number) {
      if (cx < 0 || cz < 0 || cx >= chunkCount || cz >= chunkCount) return empty;
      return chunks[cz * chunkCount + cx];
    },
  };
  setDressing(world, dressing);
  return world;
}
