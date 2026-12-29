import { beforeAll, describe, expect, it } from 'vitest';
import type { GroundHit, RoadEdge, RoadHit, Route, Wall, World } from '../../src/contracts/world';
import { createWorld } from '../../src/world/index';

let w: World;
beforeAll(() => {
  w = createWorld(1);
}, 30_000);

const hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, surface: 'asphalt', edge: -1 };
const road: RoadHit = { edge: 0, s: 0, lateral: 0, dist: 0, x: 0, y: 0, z: 0, heading: 0 };

/** Point at distance `s` along an edge, `lat` metres to the right of travel. */
function along(e: RoadEdge, s: number, lat: number) {
  let i = 1;
  while (i < e.cum.length - 1 && e.cum[i] < s) i++;
  const l = e.cum[i] - e.cum[i - 1];
  const t = (s - e.cum[i - 1]) / l;
  const a = i * 3 - 3;
  const dx = (e.pts[a + 3] - e.pts[a]) / l;
  const dz = (e.pts[a + 5] - e.pts[a + 2]) / l;
  return {
    x: e.pts[a] + dx * l * t - dz * lat,
    y: e.pts[a + 1] + (e.pts[a + 4] - e.pts[a + 1]) * t,
    z: e.pts[a + 2] + dz * l * t + dx * lat,
    rx: -dz,
    rz: dx,
  };
}

describe('road network', () => {
  it('lets the player drive from anywhere to anywhere', () => {
    const seen = new Set([0]);
    const queue = [0];
    for (let n = queue.pop(); n !== undefined; n = queue.pop()) {
      for (const id of w.nodes[n].edges) {
        for (const m of [w.edges[id].a, w.edges[id].b]) {
          if (seen.has(m)) continue;
          seen.add(m);
          queue.push(m);
        }
      }
    }
    expect(seen.size).toBe(w.nodes.length);
  });

  it('has no steps, holes or humps in the surface under a car', () => {
    const bad: string[] = [];
    for (const e of w.edges) {
      for (const f of [0, -0.8, 0.8]) {
        let y = along(e, 0, 0).y;
        for (let s = 0; s <= e.length; s += 1.5) {
          const p = along(e, s, (f * e.width) / 2);
          w.ground(p.x, p.z, y, hit);
          if (Math.abs(hit.y - y) > 0.6) bad.push(`${e.name} ${p.x.toFixed(0)},${p.z.toFixed(0)} ${y} -> ${hit.y}`);
          y = hit.y;
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('walls both sides of every bridge, ramp and highway deck', () => {
    const open: string[] = [];
    for (const e of w.edges) {
      if (!e.bridge) continue;
      for (let s = 1; s < e.length; s += 4) {
        for (const side of [-1, 1]) {
          const c = along(e, s, 0);
          let y = c.y;
          let walled = false;
          for (let d = 0; d < e.width / 2 + 2.5 && !walled; d += 0.3) {
            const x = c.x + c.rx * d * side;
            const z = c.z + c.rz * d * side;
            w.walls(x, z, 0.35, (wall: Wall) => {
              if (wall.yMin < y + 0.3 && wall.yMax > y + 0.3) walled = true;
            });
            w.ground(x, z, y, hit);
            if (!walled && y - hit.y > 0.8) {
              open.push(`${e.name} ${x.toFixed(0)},${z.toFixed(0)}`);
              break;
            }
            y = hit.y;
          }
        }
      }
    }
    expect(open.slice(0, 5)).toEqual([]);
  });

  it('keeps buildings, walls and solid props off the carriageway', () => {
    const bad: string[] = [];
    for (const e of w.edges) {
      for (let s = 0; s <= e.length; s += 4) {
        const p = along(e, s, 0);
        w.walls(p.x, p.z, e.width / 2 - 0.3, (wall) => {
          if (wall.yMin < p.y + 0.3 && wall.yMax > p.y + 0.3) bad.push(`${wall.kind} on ${e.name} ${p.x},${p.z}`);
        });
        w.propsNear(p.x, p.z, e.width / 2 - 0.3, (i) => {
          if (Math.abs(w.props[i].y - p.y) < 3) bad.push(`${w.props[i].kind} on ${e.name} ${p.x},${p.z}`);
        });
      }
    }
    // Footprint corners and edge midpoints catch a building that only clips a road.
    for (const b of w.buildings) {
      const c = Math.cos(b.rot);
      const s = Math.sin(b.rot);
      for (const lx of [-b.hx, 0, b.hx]) {
        for (const lz of [-b.hz, -b.hz / 2, 0, b.hz / 2, b.hz]) {
          const x = b.x + lx * c + lz * s;
          const z = b.z - lx * s + lz * c;
          const r = w.nearestRoad(x, z, b.y, 30, road);
          if (r && r.dist < w.edges[r.edge].width / 2 + 1) bad.push(`building ${x.toFixed(0)},${z.toFixed(0)}`);
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('lets the player drive to every garage, shop, collectible and breaker', () => {
    expect(new Set(w.pois.filter((p) => p.kind === 'garage').map((g) => g.district)).size).toBe(5);
    const offRoad = w.pois.filter((p) => ['garage', 'hideout', 'shop', 'billboard', 'shard'].includes(p.kind));
    const blocked: string[] = [];
    for (const p of [...offRoad, ...w.breakers]) {
      const r = w.nearestRoad(p.x, p.z, p.y, 150, road);
      if (!r) {
        blocked.push(`no road near ${p.x},${p.z}`);
        continue;
      }
      // Straight from the road to the spot, no rail, sea wall or building may stand in the way.
      for (let t = 0; t <= 1; t += 0.05) {
        w.walls(r.x + (p.x - r.x) * t, r.z + (p.z - r.z) * t, 0.9, (wall) => {
          if (wall.yMin < p.y + 0.5 && wall.yMax > p.y + 0.5) blocked.push(`${p.id} behind ${wall.kind}`);
        });
      }
    }
    expect([...new Set(blocked)].slice(0, 8)).toEqual([]);
  });
});

describe('routes', () => {
  /** An AI following the points must stay on tarmac and never be asked to turn back on itself. */
  function expectDrivable(r: Route) {
    const n = r.cum.length;
    let reversals = 0;
    for (let i = 0; i < n; i++) {
      const x = r.pts[i * 3];
      const z = r.pts[i * 3 + 2];
      const near = w.nearestRoad(x, z, r.pts[i * 3 + 1], 40, road);
      expect(near).not.toBeNull();
      w.ground(x, z, r.pts[i * 3 + 1], hit);
      expect(Math.abs(hit.y - r.pts[i * 3 + 1])).toBeLessThan(1);
      expect(hit.edge).toBeGreaterThanOrEqual(0);
      if (i < 2) continue;
      expect(r.cum[i] - r.cum[i - 1]).toBeLessThan(9);
      const ax = r.pts[i * 3 - 3] - r.pts[i * 3 - 6];
      const az = r.pts[i * 3 - 1] - r.pts[i * 3 - 4];
      if (ax * (x - r.pts[i * 3 - 3]) + az * (z - r.pts[i * 3 - 1]) < 0) reversals++;
    }
    expect(reversals).toBe(0);
  }

  it('closes a downtown circuit', () => {
    const r = w.route(
      [
        { x: -300, z: -300 },
        { x: 300, z: -300 },
        { x: 300, z: 300 },
        { x: -300, z: 300 },
      ],
      true,
    )!;
    expectDrivable(r);
    const end = (r.cum.length - 1) * 3;
    expect(Math.hypot(r.pts[end] - r.pts[0], r.pts[end + 2] - r.pts[2])).toBeLessThan(1);
    expect(r.length).toBeGreaterThan(2000);
    expect(r.length).toBeLessThan(3500);
  });

  it('crosses the city and climbs the ridge on the named road', () => {
    expectDrivable(
      w.route(
        [
          { x: -2350, z: 900 },
          { x: 0, z: -640 },
          { x: 1390, z: -1080 },
          { x: 1100, z: 2390 },
        ],
        false,
      )!,
    );
    const climb = w.route(
      [
        { x: -1500, z: -1430 },
        { x: -867, z: -2195 },
      ],
      false,
    )!;
    expectDrivable(climb);
    expect([...new Set(climb.edges.map(([id]) => w.edges[id].name))]).toEqual(["Widow's Climb"]);
  });
});

it('builds the same city from the same seed', () => {
  const a = createWorld(1);
  expect(a.buildings).toEqual(w.buildings);
  expect(a.props).toEqual(w.props);
  expect(a.edges.map((e) => e.pts)).toEqual(w.edges.map((e) => e.pts));
}, 30_000);
