/**
 * What stands along the kerbs: parked cars and market stalls. Placed here rather than in the
 * renderer because both are solid, so the collision walls and the pictures come from one list.
 */
import type { DistrictId, RoadEdge, RoadNode, World } from '../contracts/world';
import { range, rng } from '../core/rng';

export interface Kerbside {
  x: number;
  y: number;
  z: number;
  /** Heading of its long axis. */
  h: number;
  /** Cars: body shape 0 saloon, 1 hatchback, 2 van. Stalls: which side the street is on, -1 or 1. */
  kind: number;
  /** 0..1, for the paint or the canopy. */
  tint: number;
}

export interface Dressing {
  cars: Kerbside[];
  stalls: Kerbside[];
  /** Poles on junction corners: name signs, and a Lumen camera where `kind` is 1. `h` faces the junction. */
  posts: Array<Kerbside & { node: number }>;
}

const EMPTY: Dressing = { cars: [], stalls: [], posts: [] };
const placed = new WeakMap<World, Dressing>();
export const setDressing = (world: World, d: Dressing) => placed.set(world, d);
export const dressingOf = (world: World): Dressing => placed.get(world) ?? EMPTY;

/** Pavement widths the street classes are drawn with. */
const PAVEMENT: Partial<Record<RoadEdge['cls'], number>> = { arterial: 4, street: 3 };

/** How often a kerb space is taken, per district. */
const PARKING: Record<DistrictId, number> = { crown: 0.12, lantern: 0.14, saltway: 0.08, sump: 0.04, ridge: 0 };
const MAX_CARS = 1800;
const MAX_STALLS = 260;

export interface DressInput {
  seed: number;
  edges: RoadEdge[];
  nodes: RoadNode[];
  district: (x: number, z: number) => DistrictId;
  ground: (x: number, z: number) => number;
  /** Whether a box of these half sizes, long axis along `h`, is free of roads, walls and props. */
  free: (x: number, z: number, h: number, halfLong: number, halfWide: number) => boolean;
  wall: (ax: number, az: number, bx: number, bz: number, yMin: number, yMax: number) => void;
}

export function dress(input: DressInput): Dressing {
  const r = rng(input.seed ^ 0x9a27);
  const out: Dressing = { cars: [], stalls: [], posts: [] };

  const solid = (x: number, y: number, z: number, h: number, long: number, wide: number) => {
    const fx = Math.sin(h);
    const fz = Math.cos(h);
    const corner = (a: number, b: number): [number, number] => [x + fx * a - fz * b, z + fz * a + fx * b];
    const c = [corner(long, wide), corner(long, -wide), corner(-long, -wide), corner(-long, wide)];
    for (let i = 0; i < 4; i++) {
      const [ax, az] = c[i];
      const [bx, bz] = c[(i + 1) % 4];
      input.wall(ax, az, bx, bz, y - 1, y + 1.4);
    }
  };

  let junction = 0;
  for (const n of input.nodes) {
    const walked = n.edges.filter((id) => PAVEMENT[input.edges[id].cls]);
    if (!n.signal && walked.length < 3) continue;
    if (!walked.length || input.district(n.x, n.z) === 'ridge') continue;
    // signals stand on the near corners; this pole goes a step behind one of them
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (((k + n.id) % 4) * Math.PI) / 2;
      const d = n.pad * 1.42 + 2.3;
      const x = n.x + Math.sin(a) * d;
      const z = n.z + Math.cos(a) * d;
      const y = input.ground(x, z);
      if (Math.abs(y - n.y) > 0.8 || !input.free(x, z, 0, 0.35, 0.35)) continue;
      const camera = junction++ % 2 === 0 ? 1 : 0;
      out.posts.push({ x, y: n.y + 0.14, z, h: a + Math.PI, kind: camera, tint: r(), node: n.id });
      solid(x, n.y, z, 0, 0.14, 0.14);
      break;
    }
  }

  for (const e of input.edges) {
    const walk = PAVEMENT[e.cls];
    if (!walk || e.bridge || e.tunnel) continue;
    const hw = e.width / 2;
    const from = input.nodes[e.a].pad + 9;
    const to = e.length - input.nodes[e.b].pad - 9;
    for (const side of [1, -1]) {
      let i = 0;
      for (let s = from + r() * 4; s < to; s += 6.4) {
        while (i < e.cum.length - 2 && e.cum[i + 1] < s) i++;
        const k = i * 3;
        const u = (s - e.cum[i]) / (e.cum[i + 1] - e.cum[i] || 1);
        const dx = e.pts[k + 3] - e.pts[k];
        const dz = e.pts[k + 5] - e.pts[k + 2];
        const l = Math.hypot(dx, dz) || 1;
        const px = e.pts[k] + dx * u;
        const pz = e.pts[k + 2] + dz * u;
        const py = e.pts[k + 1] + (e.pts[k + 4] - e.pts[k + 1]) * u;
        const at = (lat: number): [number, number] => [px - (dz / l) * lat * side, pz + (dx / l) * lat * side];
        const district = input.district(px, pz);
        const roll = r();
        const heading = Math.atan2(dx, dz);
        if (district === 'lantern' && roll < 0.3 && out.stalls.length < MAX_STALLS) {
          const [x, z] = at(hw + walk - 0.95);
          if (Math.abs(input.ground(x, z) - py) > 0.7 || !input.free(x, z, heading, 1.5, 0.85)) continue;
          out.stalls.push({ x, y: py + 0.14, z, h: heading, kind: side, tint: r() });
          solid(x, py, z, heading, 1.35, 0.75);
        } else if (roll < 0.3 + PARKING[district] && roll >= 0.3 && out.cars.length < MAX_CARS) {
          const [x, z] = at(hw + 1.5);
          const h = heading + (side > 0 ? 0 : Math.PI) + range(r, -0.03, 0.03);
          if (Math.abs(input.ground(x, z) - py) > 0.7 || !input.free(x, z, h, 2.25, 0.95)) continue;
          const body = r();
          out.cars.push({ x, y: py + 0.14, z, h, kind: body < 0.55 ? 0 : body < 0.85 ? 1 : 2, tint: r() });
          solid(x, py, z, h, 2.05, 0.82);
        }
      }
    }
  }
  return out;
}
