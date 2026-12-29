/** Buildings, props, walls, pursuit breakers and points of interest. */
import type {
  Building,
  BuildingStyle,
  DistrictId,
  Poi,
  Prop,
  PropKind,
  PursuitBreaker,
  RoadEdge,
  RoadHit,
  RoadNode,
  Wall,
} from '../contracts/world';
import { CHUNK, WORLD_HALF } from '../contracts/world';
import { pick, type Rng, range, rng } from '../core/rng';
import { type Dressing, dress } from './dressing';
import { coastDistance, districtAt } from './layout';
import type { RoadIndex } from './query';
import { noise, type Terrain } from './terrain';

export interface Features {
  buildings: Building[];
  props: Prop[];
  breakers: PursuitBreaker[];
  pois: Poi[];
  walls: Wall[];
  dressing: Dressing;
}

export interface FeatureInput {
  seed: number;
  nodes: RoadNode[];
  edges: RoadEdge[];
  terrain: Terrain;
  roads: RoadIndex;
  base: (x: number, z: number) => number;
  jumps: Array<{ edge: number; x: number; z: number }>;
}

/** The lay-by on Widow's Climb that looks south over the city. */
export const OVERLOOK = { x: -1505, z: -1880, half: 20, hw: 6.5, depth: 8 };

/** Per-district building budgets, so a dense quarter never starves the others. */
const QUOTA: Record<DistrictId, number> = { crown: 2700, lantern: 1300, sump: 1400, saltway: 1500, ridge: 100 };
const MAX_PROPS = 27500;
const SIDEWALK = 2.6;

/** Loose hash for things placed one at a time during generation. */
class Buckets {
  private readonly map = new Map<number, number[]>();
  add(id: number, x: number, z: number, r: number): void {
    for (let i = Math.floor((x - r) / 32); i <= Math.floor((x + r) / 32); i++)
      for (let j = Math.floor((z - r) / 32); j <= Math.floor((z + r) / 32); j++) {
        const k = i * 4096 + j;
        let l = this.map.get(k);
        if (!l) this.map.set(k, (l = []));
        l.push(id);
      }
  }
  some(x: number, z: number, r: number, test: (id: number) => boolean): boolean {
    for (let i = Math.floor((x - r) / 32); i <= Math.floor((x + r) / 32); i++)
      for (let j = Math.floor((z - r) / 32); j <= Math.floor((z + r) / 32); j++) {
        const l = this.map.get(i * 4096 + j);
        if (l) for (let q = 0; q < l.length; q++) if (test(l[q])) return true;
      }
    return false;
  }
}

/** Distance from a point to a building footprint. */
export function footprintDistance(
  b: { x: number; z: number; hx: number; hz: number; rot: number },
  x: number,
  z: number,
): number {
  const c = Math.cos(b.rot);
  const s = Math.sin(b.rot);
  const dx = x - b.x;
  const dz = z - b.z;
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  return Math.hypot(Math.max(Math.abs(lx) - b.hx, 0), Math.max(Math.abs(lz) - b.hz, 0));
}

type Box = { x: number; z: number; hx: number; hz: number; rot: number };

/** Separating-axis test for two footprints, with `gap` metres between them. */
function boxesOverlap(a: Box, b: Box, gap: number): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const ca = Math.cos(a.rot);
  const sa = Math.sin(a.rot);
  const cb = Math.cos(b.rot);
  const sb = Math.sin(b.rot);
  const axes = [
    [ca, -sa],
    [sa, ca],
    [cb, -sb],
    [sb, cb],
  ];
  for (const [ux, uz] of axes) {
    const ra = a.hx * Math.abs(ux * ca - uz * sa) + a.hz * Math.abs(ux * sa + uz * ca);
    const rb = b.hx * Math.abs(ux * cb - uz * sb) + b.hz * Math.abs(ux * sb + uz * cb);
    if (Math.abs(dx * ux + dz * uz) > ra + rb + gap) return false;
  }
  return true;
}

export function buildFeatures(input: FeatureInput): Features {
  const { seed, nodes, edges, terrain, roads } = input;
  const buildings: Building[] = [];
  const props: Prop[] = [];
  const breakers: PursuitBreaker[] = [];
  const pois: Poi[] = [];
  const walls: Wall[] = [];
  const hit: RoadHit = { edge: 0, s: 0, lateral: 0, dist: 0, x: 0, y: 0, z: 0, heading: 0 };

  const builtGrid = new Buckets();
  const solidGrid = new Buckets();
  const reserved: Array<{ x: number; z: number; r: number }> = [];
  const reserve = (x: number, z: number, r: number) => reserved.push({ x, z, r });
  const isReserved = (x: number, z: number, r: number) => {
    for (const c of reserved) if ((c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + r) ** 2) return true;
    return false;
  };

  // ---- walls: rails, retaining walls, sea walls, map edge ----
  const wall = (ax: number, az: number, bx: number, bz: number, yMin: number, yMax: number, kind: Wall['kind']) => {
    walls.push({ ax, az, bx, bz, yMin, yMax, kind });
  };
  {
    const off = { x: 0, z: 0, y: 0 };
    const offset = (e: RoadEdge, i: number, side: number, d: number) => {
      const n = e.cum.length;
      const a = Math.max(0, i - 1) * 3;
      const b = Math.min(n - 1, i + 1) * 3;
      const dx = e.pts[b] - e.pts[a];
      const dz = e.pts[b + 2] - e.pts[a + 2];
      const l = Math.hypot(dx, dz) || 1;
      off.x = e.pts[i * 3] - (dz / l) * d * side;
      off.z = e.pts[i * 3 + 2] + (dx / l) * d * side;
      off.y = e.pts[i * 3 + 1];
      return off;
    };
    for (const e of edges) {
      const n = e.cum.length;
      const hw = e.width / 2;
      const trench = e.name === 'Undercroft Approach' || e.name === 'Undercroft Rise';
      const wild = e.cls === 'mountain' || e.cls === 'dirt';
      for (let si = 0; si < 2; si++) {
        const side = si ? 1 : -1;
        let drop = 0;
        let rise = 0;
        if (wild) {
          // the verge is carved flat, so look past it for the drop or the hillside
          const far = e.cls === 'mountain' ? hw + 20 : hw + 11;
          for (let i = 0; i < n; i++) {
            const p = offset(e, i, side, far);
            const th = terrain.height(p.x, p.z);
            if (th < p.y - 2.5) drop++;
            else if (th > p.y + 2.5) rise++;
          }
        }
        const rail = e.bridge || e.tunnel || trench || e.cls === 'highway' || (wild && drop > n * 0.2);
        const rock = wild && !rail && rise > n * 0.2;
        e.rails[si] = rail;
        if (!rail && !rock) continue;
        // Walk the kerb in 3 m steps so a junction only opens as wide as the road that joins.
        // crags stand back far enough to leave a shoulder to drift on
        const d = hw + (rock ? 1.3 : 0.55);
        const xs: number[] = [];
        const ys: number[] = [];
        const zs: number[] = [];
        for (let i = 0; i < n; i++) {
          const p = offset(e, i, side, d);
          const k = xs.length - 1;
          if (k >= 0) {
            xs.push((xs[k] + p.x) / 2);
            ys.push((ys[k] + p.y) / 2);
            zs.push((zs[k] + p.z) / 2);
          }
          xs.push(p.x);
          ys.push(p.y);
          zs.push(p.z);
        }
        // never across the lookout, and never on a neighbouring stretch of mountain road
        const mouth = (i: number) =>
          wild &&
          (Math.hypot(xs[i] + 1080, zs[i] + 2605) < 45 ||
            (Math.abs(xs[i] - OVERLOOK.x) < OVERLOOK.half && zs[i] > OVERLOOK.z && zs[i] < OVERLOOK.z + 12) ||
            roads.clearance(xs[i], zs[i]) < 0.3);
        const openAt = (i: number) =>
          mouth(i) ||
          mouth(i + 1) ||
          roads.crossesOther(xs[i], zs[i], ys[i], e.id) ||
          roads.crossesOther((xs[i] + xs[i + 1]) / 2, (zs[i] + zs[i + 1]) / 2, (ys[i] + ys[i + 1]) / 2, e.id) ||
          roads.crossesOther(xs[i + 1], zs[i + 1], ys[i + 1], e.id);
        let start = -1;
        for (let i = 0; i < xs.length; i++) {
          const closed = i < xs.length - 1 && !openAt(i);
          if (start >= 0 && (!closed || i - start === 4)) {
            const ay = ys[start];
            const by = ys[i];
            let top = Math.max(ay, by) + 1.3;
            if (e.tunnel) top = Math.max(ay, by) + 5;
            else if (trench) top = Math.max(input.base((xs[start] + xs[i]) / 2, (zs[start] + zs[i]) / 2) + 1.2, top);
            else if (rock) top = Math.max(ay, by) + 3;
            const kind = rock ? 'rock' : e.tunnel || trench ? 'barrier' : 'rail';
            // on a tight mountain corner the straight chord can cut back onto the road
            const cuts = wild && roads.clearance((xs[start] + xs[i]) / 2, (zs[start] + zs[i]) / 2) < 0.1;
            if (!cuts) wall(xs[start], zs[start], xs[i], zs[i], Math.min(ay, by) - 1, top, kind);
            start = -1;
          }
          if (closed && start < 0) start = i;
        }
      }
    }
  }
  {
    // the overlook's parapet: stone along the drop, returned to the rail at both ends
    const { x, z, half, hw, depth } = OVERLOOK;
    const near = z + hw + 0.6;
    const far = z + hw + depth;
    const y = terrain.height(x, z);
    for (const [ax, az, bx, bz] of [
      [x - half, near, x - half, far],
      [x - half, far, x + half, far],
      [x + half, far, x + half, near],
    ])
      wall(ax, az, bx, bz, y - 1.5, y + 1.1, 'barrier');
  }
  {
    // Sea wall along the shoreline so nothing drives into the bay.
    const S = 16;
    const n = (WORLD_HALF * 2) / S;
    const L = 0.35;
    const px: number[] = [];
    const pz: number[] = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = i * S - WORLD_HALF;
        const z = j * S - WORLD_HALF;
        // Only the shoreline: cuttings inland are not the sea.
        if (coastDistance(x, z) > 60) continue;
        const c = [
          terrain.height(x, z),
          terrain.height(x + S, z),
          terrain.height(x + S, z + S),
          terrain.height(x, z + S),
        ];
        const above = (c[0] > L ? 1 : 0) + (c[1] > L ? 1 : 0) + (c[2] > L ? 1 : 0) + (c[3] > L ? 1 : 0);
        if (above === 0 || above === 4) continue;
        const corner = [
          [x, z],
          [x + S, z],
          [x + S, z + S],
          [x, z + S],
        ];
        px.length = 0;
        pz.length = 0;
        for (let k = 0; k < 4; k++) {
          const a = c[k] - L;
          const b = c[(k + 1) % 4] - L;
          if (a > 0 === b > 0) continue;
          const t = a / (a - b);
          px.push(corner[k][0] + (corner[(k + 1) % 4][0] - corner[k][0]) * t);
          pz.push(corner[k][1] + (corner[(k + 1) % 4][1] - corner[k][1]) * t);
        }
        for (let k = 0; k + 1 < px.length; k += 2) {
          const mx = (px[k] + px[k + 1]) / 2;
          const mz = (pz[k] + pz[k + 1]) / 2;
          if (roads.crossesOther(mx, mz, L, -1)) continue;
          wall(px[k], pz[k], px[k + 1], pz[k + 1], -8, 2.2, 'barrier');
        }
      }
    }
    const E = WORLD_HALF - 12;
    for (let a = -E; a < E; a += CHUNK) {
      const b = Math.min(E, a + CHUNK);
      wall(a, -E, b, -E, -40, 900, 'rock');
      wall(a, E, b, E, -40, 900, 'rock');
      wall(-E, a, -E, b, -40, 900, 'rock');
      wall(E, a, E, b, -40, 900, 'rock');
    }
  }

  // ---- placement helpers ----
  const fences = new Buckets();
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const half = Math.hypot(w.bx - w.ax, w.bz - w.az) / 2;
    fences.add(i, (w.ax + w.bx) / 2, (w.az + w.bz) / 2, half + 1.5);
  }
  /** Can a car roll in a straight line from a to b at height `y` without meeting a rail or a building? */
  const driveable = (ax: number, az: number, bx: number, bz: number, y: number): boolean => {
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az)) || 1;
    for (let k = 0; k <= steps; k++) {
      const x = ax + ((bx - ax) * k) / steps;
      const z = az + ((bz - az) * k) / steps;
      const railed = fences.some(x, z, 2, (id) => {
        const w = walls[id];
        if (w.yMin > y + 0.6 || w.yMax < y + 0.6) return false;
        const dx = w.bx - w.ax;
        const dz = w.bz - w.az;
        const t = Math.max(0, Math.min(1, ((x - w.ax) * dx + (z - w.az) * dz) / (dx * dx + dz * dz || 1)));
        return Math.hypot(x - w.ax - dx * t, z - w.az - dz * t) < 1.2;
      });
      if (railed || builtGrid.some(x, z, 3, (id) => footprintDistance(buildings[id], x, z) < 1.4)) return false;
    }
    return true;
  };
  const addPoi = (kind: Poi['kind'], id: string, name: string, x: number, z: number, rot: number, y?: number) => {
    pois.push({ id, kind, name, x, y: y ?? terrain.height(x, z), z, rot, district: districtAt(x, z) });
  };

  const corners = [0, 0, 0, 0, 0];
  const built: Record<DistrictId, number> = { crown: 0, lantern: 0, sump: 0, saltway: 0, ridge: 0 };
  /** Try to stand a building; rejects roads, water, steep ground, reserved lots and neighbours. */
  const tryBuild = (box: Box & { h: number; style: BuildingStyle }, gap: number, margin = SIDEWALK): boolean => {
    const { x, z, hx, hz, rot } = box;
    const radius = Math.hypot(hx, hz);
    if (Math.abs(x) > 3050 || Math.abs(z) > 3050) return false;
    const district = districtAt(x, z);
    if (built[district] >= QUOTA[district]) return false;
    if (isReserved(x, z, radius * 0.85)) return false;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    let lo = Infinity;
    let hi = -Infinity;
    corners[0] = terrain.height(x, z);
    for (let k = 0; k < 4; k++) {
      const lx = k & 1 ? hx : -hx;
      const lz = k & 2 ? hz : -hz;
      corners[k + 1] = terrain.height(x + lx * c + lz * s, z - lx * s + lz * c);
    }
    for (const v of corners) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (lo < 1.6 || hi - lo > 4.5) return false;
    if (!roads.rectClear(x, z, hx, hz, rot, margin)) return false;
    if (builtGrid.some(x, z, radius + 2, (id) => boxesOverlap(box, buildings[id], gap))) return false;
    built[district]++;
    builtGrid.add(buildings.length, x, z, radius);
    buildings.push({
      x,
      z,
      y: lo - 0.2,
      hx,
      hz,
      h: box.h + (hi - lo),
      rot,
      style: box.style,
      district,
      seed: (Math.imul(buildings.length + 1, 2654435761) ^ seed) >>> 0,
    });
    return true;
  };

  const addProp = (
    kind: PropKind,
    x: number,
    z: number,
    rot: number,
    radius: number,
    breakable: boolean,
    scale = 1,
    y?: number,
  ): boolean => {
    if (props.length >= MAX_PROPS) return false;
    if (radius > 0) {
      // Deck furniture sits just outside its own kerb, so only ground props test every road.
      if (y === undefined && roads.clearance(x, z) < radius + 0.35) return false;
      if (builtGrid.some(x, z, radius + 1, (id) => footprintDistance(buildings[id], x, z) < radius + 0.1)) return false;
      if (
        solidGrid.some(
          x,
          z,
          radius + 3,
          (id) => Math.hypot(props[id].x - x, props[id].z - z) < radius + props[id].radius + 0.2,
        )
      )
        return false;
      solidGrid.add(props.length, x, z, radius);
    }
    props.push({
      kind,
      x,
      y: y ?? terrain.height(x, z),
      z,
      rot,
      scale,
      seed: (Math.imul(props.length + 7, 2246822519) ^ seed) >>> 0,
      breakable,
      radius,
    });
    return true;
  };

  /** A point beside a road near (wx,wz): flat, clear of junctions and other roads. */
  const roadside = (wx: number, wz: number, out: number, need: number) => {
    const order = edges
      .filter((e) => !e.bridge && !e.tunnel && e.cls !== 'alley' && e.length > 40 && !e.name.startsWith('Undercroft'))
      .map((e) => {
        const m = e.cum.length >> 1;
        return { e, d: Math.hypot(e.pts[m * 3] - wx, e.pts[m * 3 + 2] - wz) };
      })
      .sort((a, b) => a.d - b.d);
    for (const { e } of order) {
      const n = e.cum.length;
      for (let k = 0; k < n; k++) {
        const i = (n >> 1) + (k & 1 ? -1 : 1) * ((k + 1) >> 1);
        if (i < 2 || i > n - 3 || e.cum[i] < 22 || e.length - e.cum[i] < 22) continue;
        const dx = e.pts[i * 3 + 3] - e.pts[i * 3 - 3];
        const dz = e.pts[i * 3 + 5] - e.pts[i * 3 - 1];
        const l = Math.hypot(dx, dz) || 1;
        for (const side of [1, -1]) {
          const nx = (-dz / l) * side;
          const nz = (dx / l) * side;
          const d = e.width / 2 + out;
          const x = e.pts[i * 3] + nx * d;
          const z = e.pts[i * 3 + 2] + nz * d;
          const y = terrain.height(x, z);
          if (y < 1.8 || Math.abs(y - e.pts[i * 3 + 1]) > 0.8) continue;
          if (roads.clearance(x, z) < Math.min(out, need) - 0.6 || isReserved(x, z, need)) continue;
          if (builtGrid.some(x, z, need, (id) => footprintDistance(buildings[id], x, z) < need)) continue;
          if (!driveable(e.pts[i * 3], e.pts[i * 3 + 2], x, z, y)) continue;
          return {
            x,
            z,
            y,
            nx,
            nz,
            edge: e,
            road: { x: e.pts[i * 3], y: e.pts[i * 3 + 1], z: e.pts[i * 3 + 2] },
            heading: Math.atan2(dx, dz),
            face: Math.atan2(-nx, -nz),
          };
        }
      }
    }
    return null;
  };

  // ---- reserved open space ----
  reserve(0, -50, 118); // Meridian Plaza and park
  reserve(-1080, -2605, 45); // Widow's Lookout

  // ---- garages, hideout, shops ----
  const garages: Array<[string, string, number, number, Poi['kind']]> = [
    ['garage-crown', 'Sable Street Lockup', -520, 210, 'garage'],
    ['garage-argent', 'Argent Underpark', 430, -390, 'garage'],
    ['garage-lantern', 'Kettle Yard', 1300, -900, 'garage'],
    ['garage-sump', 'Slip Two Boatshed', 560, 2230, 'garage'],
    ['garage-saltway', 'Driftwood Motor Court', -1900, -40, 'garage'],
    ['garage-ridge', 'Foothill Service', -1500, -1620, 'garage'],
    ['hideout-pilots', 'The Pilot Light', 1700, 1620, 'hideout'],
    ['shop-crown', 'Halcyon Parts Exchange', 180, 420, 'shop'],
    ['shop-lantern', 'Red Door Customs', 1150, -1000, 'shop'],
  ];
  for (const [id, name, wx, wz, kind] of garages) {
    const p = roadside(wx, wz, 9, 8);
    if (!p) continue;
    addPoi(kind, id, name, p.x, p.z, p.face);
    reserve(p.x, p.z, 10);
    // The workshop itself stands behind the forecourt.
    for (const back of [13, 16, 20]) {
      const box = {
        x: p.x + p.nx * back,
        z: p.z + p.nz * back,
        hx: 6,
        hz: 10,
        rot: p.heading,
        h: 7,
        style: 'parking' as const,
      };
      const held = reserved.pop()!;
      const ok = tryBuild(box, 1);
      reserved.push(held);
      if (ok) break;
    }
  }

  // ---- pursuit breakers ----
  const breakerSpots: Array<[PursuitBreaker['kind'], number, number]> = [
    ['gas', -560, -60],
    ['scaffold', 140, 400],
    ['billboard', 560, -400],
    ['scaffold', 1450, -900],
    ['gas', 980, -560],
    ['watertower', 1700, -1150],
    ['crane', 560, 2390],
    ['crane', 1300, 2080],
    ['watertower', 1700, 1400],
    ['gas', -1130, -520],
    ['billboard', -1900, -270],
    ['watertower', -1590, 1250],
    ['gas', -1000, -1440],
    ['billboard', 1100, -1780],
  ];
  for (const [kind, wx, wz] of breakerSpots) {
    const p = roadside(wx, wz, 6.5, 6);
    if (!p) continue;
    breakers.push({ id: breakers.length, kind, x: p.x, y: p.y, z: p.z, rot: p.heading, trigger: 5, killRadius: 20 });
    reserve(p.x, p.z, 11);
  }

  // ---- landmarks ----
  tryBuild({ x: 225, z: -220, hx: 26, hz: 26, rot: 0, h: 238, style: 'glass' }, 1, 4);
  tryBuild({ x: -222, z: 215, hx: 30, hz: 24, rot: 0, h: 126, style: 'tower' }, 1, 4);

  // ---- the Sump: container yards you can thread, and a tank farm ----
  const r = rng(seed ^ 0xb01d);
  // Big sheds along the landward side of the docks, placed first so the quarter reads as a port.
  for (const x0 of [-60, 380, 800, 1300, 1800]) {
    for (const [dx, z] of [
      [120, 1945],
      [320, 1950],
      [130, 2020],
      [330, 2018],
    ]) {
      const w = range(r, 62, 120);
      tryBuild(
        {
          x: x0 + dx + range(r, -12, 12),
          z,
          hx: range(r, 17, 23),
          hz: w / 2,
          rot: Math.PI / 2,
          h: range(r, 9, 15),
          style: 'warehouse',
        },
        4,
        5,
      );
    }
  }
  const yards: Array<[number, number, number, number]> = [
    [-40, 2100, 360, 2215],
    [820, 2100, 1280, 2215],
    [1320, 2250, 1780, 2372],
    [400, 2250, 780, 2372],
    [1320, 2100, 1780, 2215],
    [1830, 2250, 2230, 2372],
    [1830, 1900, 2230, 2060],
  ];
  for (const [x0, z0, x1, z1] of yards) {
    let col = 0;
    const cap = built.sump + 105;
    for (let x = x0 + 9; x < x1 - 6; x += col % 2 ? 2.7 : 34, col++) {
      let k = 0;
      for (let z = z0 + 10; z < z1 - 6; z += k % 3 === 2 ? 23 : 12.6, k++) {
        // Containers must not eat the district's whole building budget.
        if (r() < 0.14 || built.sump >= cap) continue;
        const stack = 1 + ((r() * r() * 3) | 0);
        tryBuild({ x, z, hx: 1.22, hz: 6.1, rot: 0, h: 2.6 * stack, style: 'container' }, 0.05, 3);
      }
    }
  }
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 3; j++) {
      const s = range(r, 8, 12);
      tryBuild(
        {
          x: 2300 + i * 34 + range(r, -4, 4),
          z: 1620 + j * 34,
          hx: s,
          hz: s,
          rot: 0,
          h: range(r, 9, 17),
          style: 'tank',
        },
        2,
        4,
      );
    }

  // ---- buildings along every frontage ----
  interface Lot {
    style: BuildingStyle;
    w: number;
    d: number;
    h: number;
    setback: number;
    gap: number;
  }
  const lot = (district: DistrictId, x: number, z: number): Lot => {
    const k = r();
    if (district === 'crown') {
      const d = Math.hypot(x, z * 1.1);
      if (d < 440)
        return {
          style: k < 0.55 ? 'glass' : 'tower',
          w: range(r, 22, 40),
          d: range(r, 20, 34),
          h: range(r, 45, 110) + (440 - d) * 0.13,
          setback: 4.5,
          gap: range(r, 2, 7),
        };
      if (d < 1000)
        return {
          style: k < 0.3 ? 'glass' : k < 0.55 ? 'tower' : k < 0.88 ? 'brick' : k < 0.95 ? 'shop' : 'parking',
          w: range(r, 16, 32),
          d: range(r, 14, 26),
          h: range(r, 14, 52),
          setback: 3.6,
          gap: range(r, 1.5, 6),
        };
      return {
        style: k < 0.55 ? 'brick' : k < 0.75 ? 'shop' : k < 0.9 ? 'warehouse' : 'house',
        w: range(r, 13, 26),
        d: range(r, 11, 18),
        h: range(r, 7, 20),
        setback: 4.5,
        gap: range(r, 3, 11),
      };
    }
    if (district === 'lantern')
      return {
        style: k < 0.6 ? 'shop' : 'brick',
        w: range(r, 8, 15),
        d: range(r, 8, 14),
        h: range(r, 7, 17),
        setback: 2.8,
        gap: range(r, 0.3, 1.6),
      };
    if (district === 'sump')
      return k < 0.82
        ? {
            style: 'warehouse',
            w: range(r, 24, 48),
            d: range(r, 18, 30),
            h: range(r, 8, 14),
            setback: 7,
            gap: range(r, 7, 18),
          }
        : {
            style: 'brick',
            w: range(r, 14, 24),
            d: range(r, 12, 18),
            h: range(r, 8, 16),
            setback: 5,
            gap: range(r, 4, 10),
          };
    if (district === 'saltway')
      return {
        style: k < 0.86 ? 'house' : 'shop',
        w: range(r, 9, 14),
        d: range(r, 8, 11),
        h: range(r, 3.8, 7.5),
        setback: range(r, 4.5, 9),
        gap: range(r, 4, 12),
      };
    return {
      style: k < 0.8 ? 'house' : 'warehouse',
      w: range(r, 9, 14),
      d: range(r, 8, 12),
      h: range(r, 4, 7),
      setback: range(r, 5, 12),
      gap: range(r, 30, 90),
    };
  };

  const neonAt: Array<{ x: number; z: number; y: number; rot: number }> = [];
  const fill = (list: RoadEdge[]) => {
    for (const e of list) {
      if (e.bridge || e.tunnel || e.cls === 'dirt') continue;
      const hw = e.width / 2;
      for (const side of [-1, 1]) {
        let s = 3;
        let seg = 1;
        while (s < e.length - 3) {
          while (seg < e.cum.length - 1 && e.cum[seg] < s) seg++;
          const a = seg * 3 - 3;
          const dx = e.pts[a + 3] - e.pts[a];
          const dz = e.pts[a + 5] - e.pts[a + 2];
          const l = Math.hypot(dx, dz) || 1;
          const t = (s - e.cum[seg - 1]) / l;
          const px = e.pts[a] + dx * t;
          const pz = e.pts[a + 2] + dz * t;
          const district = districtAt(px, pz);
          if (district === 'ridge' && e.pts[a + 1] > 45) break;
          const q = lot(district, px, pz);
          // `s` is the leading edge of the lot.
          const along = q.w / 2;
          const nx = (-dz / l) * side;
          const nz = (dx / l) * side;
          const off = hw + q.setback + q.d / 2;
          const x = px + (dx / l) * along + nx * off;
          const z = pz + (dz / l) * along + nz * off;
          const rot = Math.atan2(dx, dz);
          if (e.cls === 'highway' && district !== 'crown' && r() < 0.6) {
            s += 40;
            continue;
          }
          if (tryBuild({ x, z, hx: q.d / 2, hz: q.w / 2, rot, h: q.h, style: q.style }, 0.25)) {
            if ((district === 'lantern' && r() < 0.55) || (q.style === 'shop' && r() < 0.35)) {
              const b = buildings[buildings.length - 1];
              neonAt.push({
                x: x - nx * (q.d / 2 + 0.25),
                z: z - nz * (q.d / 2 + 0.25),
                y: b.y + Math.min(b.h - 1.5, range(r, 3.6, 6.5)),
                rot: Math.atan2(-nx, -nz),
              });
            }
            s += q.w + q.gap;
          } else s += 5;
        }
      }
    }
  };
  // The old town fills first, then the big roads, so budgets run out on the back streets.
  const rank = (e: RoadEdge) => {
    if (e.district === 'lantern' && e.cls === 'street') return 0;
    return e.cls === 'arterial' ? 1 : e.cls === 'street' ? 2 : e.cls === 'dock' ? 3 : 4;
  };
  fill([...edges].sort((a, b) => rank(a) - rank(b) || a.id - b.id));

  // ---- block interiors ----
  const infill = (x0: number, z0: number, x1: number, z1: number, step: number, maxFromRoad: number, keep: number) => {
    for (let gz = z0; gz < z1; gz += step)
      for (let gx = x0; gx < x1; gx += step) {
        const x = gx + range(r, -step * 0.3, step * 0.3);
        const z = gz + range(r, -step * 0.3, step * 0.3);
        if (r() > keep) continue;
        const hit2 = roads.nearestRoad(x, z, 8, maxFromRoad, hit);
        if (!hit2 || edges[hit2.edge].cls === 'mountain') continue;
        const district = districtAt(x, z);
        const q = lot(district, x, z);
        const w = Math.min(q.w, step * 1.1);
        const d = Math.min(q.d, step * 0.9);
        tryBuild({ x, z, hx: d / 2, hz: w / 2, rot: hit2.heading, h: q.h * 0.85, style: q.style }, 1, 3.4);
      }
  };
  infill(-720, -640, 720, 640, 27, 120, 1);
  infill(820, -1650, 2000, -520, 17, 90, 1);
  infill(-1000, -1500, 1000, -800, 34, 160, 0.9);
  infill(820, -500, 2600, 1100, 36, 160, 0.9);
  infill(-1100, 750, 500, 1900, 36, 150, 0.9);
  infill(500, 1100, 2500, 1860, 44, 140, 0.9);
  infill(-2600, -950, -1150, 700, 32, 90, 0.7);
  infill(-2600, 1450, -1150, 2350, 32, 90, 0.7);

  // ---- billboards to smash (before street furniture, which then keeps clear) ----
  const ads = [
    'Lumen Sees You',
    'Noor & Daughter Repairs',
    'Kettle Noodles',
    'Halcyon Sleep Co',
    'Argent Trust',
    'Tug & Tackle',
    'Moth Cola',
    'Warden Keeps Watch',
    'Redline Coffee',
    'Saltway Surf Club',
    'Ballast Freight',
    'Vesper Gin',
    'Pinball Palace',
    'Ridge Radio 88',
    'Curfew Lager',
    'Ivory Dental',
    'Firefly Cabs',
    'Breakwater Bank',
    'Tallow Candles',
    'Metronome Tyres',
    'Night Market Fridays',
    'Civic Pride Day',
    'Driftwood Motel',
    'Sable Security',
    'Blindside Insurance',
  ];
  const adSpots: Array<[number, number]> = [
    [-200, -300],
    [300, 150],
    [-560, 420],
    [620, -200],
    [40, -640],
    [1100, -700],
    [1500, -1200],
    [1800, -900],
    [2100, -280],
    [1900, 620],
    [2400, 1500],
    [1500, 2080],
    [350, 2390],
    [-200, 1560],
    [-800, 990],
    [-1600, 1700],
    [-2200, 2250],
    [-2100, -30],
    [-2450, -560],
    [-1600, -800],
    [-700, -1440],
    [1900, -1700],
    [-1150, -1730],
    [200, -2150],
    [-300, -1100],
  ];
  for (let i = 0; i < adSpots.length; i++) {
    const p = roadside(adSpots[i][0], adSpots[i][1], 3.4, 2.2);
    if (!p) continue;
    addPoi('billboard', `billboard-${i + 1}`, ads[i], p.x, p.z, p.face);
    addProp('billboard', p.x, p.z, p.face, 1.2, true);
    reserve(p.x, p.z, 3);
  }

  // ---- props ----
  const furnish = (e: RoadEdge) => {
    if (e.tunnel || e.name.startsWith('Undercroft')) return;
    const hw = e.width / 2;
    const district = e.district;
    const wild = e.cls === 'mountain' || e.cls === 'dirt';
    // mountain lamps stand close enough that the next pool always shows where the road goes
    const lampStep =
      e.cls === 'highway'
        ? 46
        : e.cls === 'alley'
          ? 22
          : e.cls === 'mountain'
            ? 44
            : wild
              ? 90
              : district === 'ridge'
                ? 70
                : 33;
    let lampAt = lampStep * 0.4;
    let decorAt = 9;
    let nLamp = e.id & 1;
    for (let i = 1; i < e.cum.length - 1; i++) {
      const s = e.cum[i];
      const need = s >= lampAt || s >= decorAt;
      if (!need) continue;
      const dx = e.pts[i * 3 + 3] - e.pts[i * 3 - 3];
      const dz = e.pts[i * 3 + 5] - e.pts[i * 3 - 1];
      const l = Math.hypot(dx, dz) || 1;
      const heading = Math.atan2(dx, dz);
      const at = (side: number, d: number) => ({
        x: e.pts[i * 3] - (dz / l) * d * side,
        z: e.pts[i * 3 + 2] + (dx / l) * d * side,
        rot: Math.atan2((dz / l) * side, (-dx / l) * side),
      });
      const deck = e.bridge ? e.pts[i * 3 + 1] : undefined;
      if (s >= lampAt) {
        lampAt += lampStep;
        const side = nLamp++ & 1 ? 1 : -1;
        const p = at(side, hw + 1.2);
        if (!isReserved(p.x, p.z, 1) && (deck === undefined || !roads.crossesOther(p.x, p.z, deck, e.id)))
          addProp('lamp', p.x, p.z, p.rot, 0.25, true, e.cls === 'highway' ? 1.4 : e.cls === 'alley' ? 0.7 : 1, deck);
      }
      if (s >= decorAt && !e.bridge && !wild && e.cls !== 'highway') {
        decorAt += range(r, 7, 13);
        const side = r() < 0.5 ? 1 : -1;
        const p = at(side, hw + range(r, 1.5, 2.2));
        if (isReserved(p.x, p.z, 1.5)) continue;
        const k = r();
        if (district === 'saltway')
          addProp(
            k < 0.8 ? 'palm' : k < 0.9 ? 'hydrant' : 'bench',
            p.x,
            p.z,
            p.rot,
            k < 0.8 ? 0.4 : k < 0.9 ? 0.25 : 0.7,
            k >= 0.8,
            range(r, 0.85, 1.25),
          );
        else if (district === 'crown') {
          if (k < 0.45 && e.cls === 'arterial') addProp('tree', p.x, p.z, p.rot, 0.45, false, range(r, 0.8, 1.1));
          else if (k < 0.62) addProp('bollard', p.x, p.z, p.rot, 0.2, true);
          else if (k < 0.74) addProp('hydrant', p.x, p.z, p.rot, 0.25, true);
          else if (k < 0.86) addProp('bench', p.x, p.z, p.rot, 0.7, true);
          else if (k < 0.9) addProp('busstop', p.x, p.z, p.rot, 1.1, true);
        } else if (district === 'lantern') {
          if (k < 0.3) addProp('crate', p.x, p.z, heading + range(r, -0.4, 0.4), 0.6, true);
          else if (k < 0.55) addProp('bollard', p.x, p.z, p.rot, 0.2, true);
          else if (k < 0.66) addProp('bench', p.x, p.z, p.rot, 0.7, true);
          else if (k < 0.72) addProp('hydrant', p.x, p.z, p.rot, 0.25, true);
        } else if (district === 'sump') {
          if (k < 0.3) addProp('crate', p.x, p.z, heading + range(r, -0.5, 0.5), 0.7, true, range(r, 0.9, 1.4));
          else if (k < 0.45) addProp('barrier', p.x, p.z, heading, 0.8, false);
          else if (k < 0.6) addProp('cone', p.x, p.z, heading, 0.25, true);
          else if (k < 0.85) addProp('fence', p.x, p.z, heading, 0.6, true);
        }
      }
    }
  };
  for (const e of edges) furnish(e);

  for (const n of nodes) {
    if (!n.signal) continue;
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2;
      const d = n.pad * 1.42 + 0.8;
      addProp('signal', n.x + Math.sin(a) * d, n.z + Math.cos(a) * d, a + Math.PI, 0.3, true);
    }
  }
  for (const n of neonAt) addProp('neon', n.x, n.z, n.rot, 0, false, range(r, 0.8, 1.4), n.y);

  // Quay cranes, yard cranes and highway gantries.
  for (let x = 60; x < 2350; x += 215) addProp('crane', x, 2442, 0, 3, false, range(r, 0.9, 1.15));
  for (const [x, z] of [
    [1080, 2160],
    [160, 2160],
    [1550, 2310],
  ])
    addProp('crane', x, z, Math.PI / 2, 2.5, false, 0.7);
  {
    let acc = 200;
    for (const e of edges) {
      if (e.cls !== 'highway' || e.width < 16) continue;
      acc += e.length;
      if (acc < 650) continue;
      acc = 0;
      const i = e.cum.length >> 1;
      const h = Math.atan2(e.pts[i * 3 + 3] - e.pts[i * 3 - 3], e.pts[i * 3 + 5] - e.pts[i * 3 - 1]);
      addProp('gantry', e.pts[i * 3], e.pts[i * 3 + 2], h, 0, false, e.width / 24, e.pts[i * 3 + 1]);
    }
  }

  // Meridian Plaza park, beach palms, lookout fence.
  for (let i = 0; i < 260; i++) {
    const x = range(r, -124, 124);
    const z = range(r, -120, 30);
    if (Math.hypot(x, z + 45) > 26)
      addProp(r() < 0.82 ? 'tree' : 'bench', x, z, range(r, 0, 6.28), 0.45, false, range(r, 0.8, 1.3));
  }
  for (let a = 0; a < 6.28; a += 0.42) addProp('bollard', Math.sin(a) * 22, -45 + Math.cos(a) * 22, a, 0.2, true);
  for (let i = 0; i < 1500; i++) {
    const x = range(r, -2750, -2350);
    const z = range(r, -1000, 2350);
    const h = terrain.height(x, z);
    if (h > 0.8 && h < 6 && !isReserved(x, z, 3))
      addProp('palm', x, z, range(r, 0, 6.28), 0.4, false, range(r, 0.8, 1.35));
  }
  addProp('bench', -1090, -2612, 0, 0.7, true);
  addProp('bench', -1068, -2612, 0, 0.7, true);

  // ---- collectibles and cameras ----
  const cams: Array<[string, number, number]> = [
    ['Orbital North', 300, -1640],
    ['Orbital East', 2600, 200],
    ['Sump Straight', 900, 1890],
    ['Tenfold Span', -2350, 900],
    ['Halo East', 840, 500],
    ['Halo West', -840, -500],
    ['Meridian Mile', 1100, -320],
    ['Foundry Run', -430, 300],
    ['Vesper Drop', -300, 1100],
    ['Sorrow Hill', -1130, -500],
    ['Quay Nine', 1100, 2390],
    ["Widow's Teeth", -1400, -2100],
  ];
  for (let i = 0; i < cams.length; i++) {
    const [name, x, z] = cams[i];
    const y = name.startsWith('Tenfold') || name.startsWith('Halo') ? 30 : name.startsWith('Widow') ? 190 : 8;
    const h = roads.nearestRoad(x, z, y, 500, hit);
    if (h) addPoi('speedcam', `speedcam-${i + 1}`, `${name} Camera`, h.x, h.z, h.heading, h.y);
  }
  const jumpNames = [
    'Sorrow Kicker',
    'Parcel Pop',
    'Ledger Leap',
    'Derrick Hop',
    "Gull's Wing",
    'Kite Flight',
    'Meridian Launch',
    'Orbital Crest',
    'Cutler Drop',
    'Gullwing Rise',
    'Abacus Air',
    'Saltbox Jump',
  ];
  for (let i = 0; i < input.jumps.length; i++) {
    const j = input.jumps[i];
    const h = roads.nearestRoad(j.x, j.z, 8, 40, hit);
    if (h) addPoi('jump', `jump-${i + 1}`, jumpNames[i % jumpNames.length], h.x, h.z, h.heading, h.y);
  }

  /** Wick's tapes: tucked into places worth finding, always reachable by car. */
  const tapes: Array<[string, number, number]> = [
    ['Under the Ash Tree', -90, -90],
    ['Fountain Side', 40, -20],
    ['Spire Shadow', 180, -180],
    ['Curfew Corner', -720, -660],
    ['Night Market Stall', 1350, -1100],
    ['Eel Cut', 1200, -1180],
    ['Paper Lane End', 1050, -860],
    ['Mint Road Wall', 1780, -1300],
    ['Tank Farm', 2280, 1700],
    ['Between the Stacks', 1050, 2160],
    ['Quay End', 2265, 2440],
    ['Boatshed Ramp', -40, 2440],
    ['Cannery Back Lot', 1500, 920],
    ['Ledger Loading Bay', 2180, 340],
    ['Spindle Yard', -700, 1420],
    ['Lowtide Sand', -2560, 2000],
    ['Shingle Steps', -2150, 2280],
    ['Bridge Footing', -2420, 1560],
    ['North Abutment', -2420, 240],
    ['Palm Turnout', -2620, -420],
    ['Pier Lot', -2650, 80],
    ['Sandpiper Dunes', -2600, -720],
    ['Gullwing Garden', -1640, -1000],
    ['Foot of the Climb', -1570, -1500],
    ['First Hairpin', -840, -1760],
    ['Metronome Overlook', -2200, -1700],
    ['Quarry Floor', -350, -1800],
    ['Summit Cairn', -1110, -2590],
    ['Far Side', -380, -2700],
    ['Sorrow Bend', 180, -2300],
  ];
  for (let i = 0; i < tapes.length; i++) {
    const [name, wx, wz] = tapes[i];
    // Spiral out to open, dry, level ground.
    let px = wx;
    let pz = wz;
    for (let k = 0; k < 600; k++) {
      const a = k * 2.4;
      const d = 1.6 * Math.sqrt(k);
      px = wx + Math.cos(a) * d;
      pz = wz + Math.sin(a) * d;
      const h = terrain.height(px, pz);
      if (h < 1.6 || Math.abs(terrain.height(px + 3, pz) - h) > 1.2 || Math.abs(terrain.height(px, pz + 3) - h) > 1.2)
        continue;
      if (builtGrid.some(px, pz, 4, (id) => footprintDistance(buildings[id], px, pz) < 3.5)) continue;
      if (solidGrid.some(px, pz, 4, (id) => Math.hypot(props[id].x - px, props[id].z - pz) < props[id].radius + 2.5))
        continue;
      const from = roads.nearestRoad(px, pz, h, 140, hit);
      if (!from || Math.abs(from.y - h) > 6 || !driveable(from.x, from.z, px, pz, h)) continue;
      break;
    }
    addPoi('shard', `shard-${i + 1}`, `Wick's Tape: ${name}`, px, pz, 0);
    reserve(px, pz, 3.5);
  }

  const marks: Array<[string, string, number, number, number?]> = [
    ['spire', 'The Lumen Spire', 225, -185],
    ['plaza', 'Meridian Plaza', 0, -45],
    ['undercroft', 'The Undercroft', -400, 60],
    ['halo', 'Halo Ring', 0, -780, 30],
    ['market', 'Lantern Night Market', 1390, -1080],
    ['tugbasin', 'Tug Basin', 1100, 2390],
    ['bridge', 'Tenfold Bridge', -2350, 900, 30],
    ['pier', 'Saltway Front', -2640, -250],
    ['lookout', "Widow's Lookout", -1080, -2605],
    ['sorrowbend', 'Sorrow Bend', 134, -2310],
    ['orbital', 'Orbital East Gate', 2560, -900],
  ];
  for (const [id, name, x, z, y] of marks)
    addPoi(
      'landmark',
      `landmark-${id}`,
      name,
      x,
      z,
      0,
      y === undefined ? undefined : (roads.nearestRoad(x, z, y, 100, hit)?.y ?? y),
    );

  // ---- wild growth, last so the city gets the prop budget first ----
  const scatter = (
    kind: PropKind,
    tries: number,
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    radius: number,
    ok: (x: number, z: number, h: number) => boolean,
    scale: [number, number],
    limit: number,
    gen: Rng,
  ) => {
    let placed = 0;
    for (let i = 0; i < tries && placed < limit; i++) {
      const x = range(gen, x0, x1);
      const z = range(gen, z0, z1);
      const h = terrain.height(x, z);
      if (h < 2 || !ok(x, z, h) || roads.clearance(x, z) < 6 || isReserved(x, z, 5)) continue;
      if (addProp(kind, x, z, range(gen, 0, 6.28), radius, false, range(gen, scale[0], scale[1]))) placed++;
    }
  };
  scatter(
    'pine',
    24000,
    -2900,
    -3100,
    1400,
    -1480,
    0.5,
    (x, z, h) => h < 300 && noise(x / 140, z / 140, seed + 11) > -0.15,
    [0.8, 1.7],
    5200,
    r,
  );
  scatter(
    'pine',
    5000,
    1400,
    -3100,
    3150,
    -1900,
    0.5,
    (x, z) => noise(x / 160, z / 160, seed + 12) > 0,
    [0.9, 1.8],
    1100,
    r,
  );
  scatter('pine', 4000, 2800, -1900, 3150, 2500, 0.5, () => true, [0.9, 1.6], 800, r);
  const green = (x: number, z: number) => {
    const d = districtAt(x, z);
    if (d === 'ridge' || (Math.abs(x) < 760 && Math.abs(z) < 680)) return false;
    return d !== 'sump' && noise(x / 150, z / 150, seed + 13) > -0.1;
  };
  scatter('tree', 14000, -2300, -1500, 2500, 1900, 0.5, green, [0.7, 1.4], 2200, r);
  scatter(
    'rock',
    9000,
    -2500,
    -3000,
    1100,
    -1520,
    1.3,
    (x, z, h) => h > 20 && noise(x / 70, z / 70, seed + 14) > 0.1,
    [0.6, 2.2],
    700,
    r,
  );
  for (let i = 0; i < 40; i++) {
    const e = pick(r, edges);
    if (e.cls !== 'street' || e.bridge) continue;
    // Roadworks cones hugging a kerb.
    for (let k = 1; k < Math.min(6, e.cum.length - 1); k++) {
      const dx = e.pts[k * 3 + 3] - e.pts[k * 3];
      const dz = e.pts[k * 3 + 5] - e.pts[k * 3 + 2];
      const l = Math.hypot(dx, dz) || 1;
      addProp(
        'cone',
        e.pts[k * 3] - (dz / l) * (e.width / 2 + 0.7),
        e.pts[k * 3 + 2] + (dx / l) * (e.width / 2 + 0.7),
        0,
        0.2,
        true,
      );
    }
  }

  // ---- the canyon: pine stands and boulders crowding the mountain roads ----
  const wood = rng(seed ^ 0x71d9e);
  for (const e of edges) {
    if (e.cls !== 'mountain' && e.cls !== 'dirt') continue;
    const hw = e.width / 2;
    for (let i = 2; i < e.cum.length - 2; i += 2) {
      const x0 = e.pts[i * 3];
      const z0 = e.pts[i * 3 + 2];
      const dx = e.pts[i * 3 + 3] - e.pts[i * 3 - 3];
      const dz = e.pts[i * 3 + 5] - e.pts[i * 3 - 1];
      const l = Math.hypot(dx, dz) || 1;
      for (const side of [-1, 1]) {
        const stand = noise(x0 / 70 + side * 9, z0 / 70, seed + 21);
        const beyond = e.rails[side > 0 ? 1 : 0] ? 4 : 6;
        const count = stand > 0 ? 1 + ((wood() * 3) | 0) : 0;
        for (let k = 0; k < count; k++) {
          const d = hw + beyond + wood() * wood() * 22;
          const x = x0 - (dz / l) * d * side + range(wood, -5, 5);
          const z = z0 + (dx / l) * d * side + range(wood, -5, 5);
          if (terrain.height(x, z) < 2 || roads.clearance(x, z) < 4 || isReserved(x, z, 8)) continue;
          addProp('pine', x, z, range(wood, 0, 6.28), 0.45, false, range(wood, 0.8, 1.9));
        }
        if (wood() < 0.14) {
          const d = hw + beyond + 0.6 + wood() * 7;
          const x = x0 - (dz / l) * d * side;
          const z = z0 + (dx / l) * d * side;
          if (terrain.height(x, z) < 2 || roads.clearance(x, z) < 4 || isReserved(x, z, 8)) continue;
          addProp('rock', x, z, range(wood, 0, 6.28), 1.3, false, range(wood, 0.7, 1.7));
        }
      }
    }
  }

  // ---- parked cars and market stalls, last so they fit round everything else ----
  const dressing = dress({
    seed,
    edges,
    nodes,
    district: districtAt,
    ground: (x, z) => terrain.height(x, z),
    free(x, z, h, long, wide) {
      if (isReserved(x, z, 6)) return false;
      const fx = Math.sin(h);
      const fz = Math.cos(h);
      for (let a = -1; a <= 1; a++) {
        for (let b = -1; b <= 1; b += 2) {
          const px = x + fx * a * long - fz * b * wide;
          const pz = z + fz * a * long + fx * b * wide;
          if (roads.clearance(px, pz) < 0.3) return false;
          if (builtGrid.some(px, pz, 2, (id) => footprintDistance(buildings[id], px, pz) < 0.3)) return false;
        }
      }
      return !solidGrid.some(x, z, long + 3, (id) => {
        const p = props[id];
        const u = (p.x - x) * fx + (p.z - z) * fz;
        const v = (p.z - z) * fx - (p.x - x) * fz;
        return Math.abs(u) < long + p.radius + 0.15 && Math.abs(v) < wide + p.radius + 0.15;
      });
    },
    wall: (ax, az, bx, bz, yMin, yMax) => wall(ax, az, bx, bz, yMin, yMax, 'barrier'),
  });

  // ---- building walls ----
  for (const b of buildings) {
    const c = Math.cos(b.rot);
    const s = Math.sin(b.rot);
    const ax = c * b.hx;
    const az = -s * b.hx;
    const bx = s * b.hz;
    const bz = c * b.hz;
    const x = [b.x - ax - bx, b.x + ax - bx, b.x + ax + bx, b.x - ax + bx];
    const z = [b.z - az - bz, b.z + az - bz, b.z + az + bz, b.z - az + bz];
    for (let k = 0; k < 4; k++) wall(x[k], z[k], x[(k + 1) % 4], z[(k + 1) % 4], b.y - 1, b.y + b.h, 'building');
  }

  return { buildings, props, breakers, pois, walls, dressing };
}
