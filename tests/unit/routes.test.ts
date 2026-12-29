/** A race course has to make sense to drive: one clean line, closed side roads off it, honest corner calls. */
import { beforeAll, describe, expect, it } from 'vitest';
import { EVENTS, eventById, GHOST_SOURCES } from '../../src/content/events';
import type { GhostTrack } from '../../src/contracts/sim';
import type { Route, World } from '../../src/contracts/world';
import { wrapAngle } from '../../src/core/math';
import { buildCourse } from '../../src/sim/course';
import { ghostFits } from '../../src/sim/ghost';
import { createWorld } from '../../src/world/index';

const raced = EVENTS.filter((e) => e.type !== 'escape' && e.type !== 'outlaw');

let world: World;
const courses: Array<{ id: string; route: Route; course: ReturnType<typeof buildCourse> }> = [];

beforeAll(() => {
  world = createWorld(1);
  for (const e of raced) {
    const closed = e.type === 'circuit' || e.type === 'knockout' || e.laps > 1;
    const route = world.route(e.waypoints, closed);
    if (!route) throw new Error(`${e.id}: no route`);
    courses.push({ id: e.id, route, course: buildCourse(world, route) });
  }
}, 120_000);

const X = (r: Route, i: number) => r.pts[i * 3] as number;
const Y = (r: Route, i: number) => r.pts[i * 3 + 1] as number;
const Z = (r: Route, i: number) => r.pts[i * 3 + 2] as number;

/** Do the plan-view segments p-q and a-b cross? */
function cross(px: number, pz: number, qx: number, qz: number, ax: number, az: number, bx: number, bz: number) {
  const side = (ox: number, oz: number, tx: number, tz: number, x: number, z: number) =>
    Math.sign((tx - ox) * (z - oz) - (tz - oz) * (x - ox));
  return (
    side(px, pz, qx, qz, ax, az) * side(px, pz, qx, qz, bx, bz) < 0 &&
    side(ax, az, bx, bz, px, pz) * side(ax, az, bx, bz, qx, qz) < 0
  );
}

describe('race courses', () => {
  it('never cross themselves, so no course circles a block to reach a checkpoint', () => {
    const bad: string[] = [];
    for (const { id, route: r } of courses) {
      const n = r.cum.length - 1;
      search: for (let i = 0; i < n; i++)
        for (let j = i + 3; j < n; j++) {
          if (r.closed && i + n - j < 3) continue;
          if (Math.abs(Y(r, i) - Y(r, j)) > 4) continue;
          if (cross(X(r, i), Z(r, i), X(r, i + 1), Z(r, i + 1), X(r, j), Z(r, j), X(r, j + 1), Z(r, j + 1))) {
            bad.push(`${id} at ${Math.round(r.cum[i] as number)} m`);
            break search;
          }
        }
    }
    expect(bad).toEqual([]);
  }, 60_000);

  it('never use a road twice, in either direction', () => {
    const bad: string[] = [];
    for (const { id, route } of courses) {
      const used = route.edges.map(([edge]) => edge);
      // A loop may start part way along a road and end on the rest of it.
      if (route.closed && used[0] === used[used.length - 1]) used.pop();
      const twice = used.filter((edge, i) => used.indexOf(edge) !== i);
      if (twice.length) bad.push(`${id}: ${twice.map((edge) => world.edges[edge]?.name).join(', ')}`);
    }
    expect(bad).toEqual([]);
  });

  it('keep every road closure clear of the driving line', () => {
    const bad: string[] = [];
    for (const { id, route: r, course } of courses)
      for (const b of course.barriers) {
        const ux = Math.cos(b.heading);
        const uz = -Math.sin(b.heading);
        for (let i = 0; i < r.cum.length; i++) {
          if (Math.abs(Y(r, i) - b.y) > 4) continue;
          const along = Math.max(-b.width / 2, Math.min(b.width / 2, (X(r, i) - b.x) * ux + (Z(r, i) - b.z) * uz));
          if (Math.hypot(X(r, i) - b.x - ux * along, Z(r, i) - b.z - uz * along) > 3) continue;
          bad.push(`${id}: barrier across the line at ${Math.round(r.cum[i] as number)} m`);
          break;
        }
      }
    expect(bad).toEqual([]);
  });

  it('call each corner the way the road actually turns', () => {
    const bad: string[] = [];
    for (const { id, route: r, course } of courses)
      for (const t of course.turns) {
        const n = r.cum.length - 1;
        const at = r.cum.findIndex((s) => s >= t.s);
        const heading = (k: number) => {
          const i = r.closed ? (k + n) % n : Math.max(0, Math.min(n - 1, k));
          return Math.atan2(X(r, i + 1) - X(r, i), Z(r, i + 1) - Z(r, i));
        };
        let turned = 0;
        for (let k = at - 3; k < at + 3; k++) turned += wrapAngle(heading(k + 1) - heading(k));
        // + angle is a right turn, and turning right decreases heading.
        if (Math.sign(turned) !== -Math.sign(t.angle)) bad.push(`${id}: turn at ${Math.round(t.s)} m`);
      }
    expect(bad).toEqual([]);
  });

  it('start far enough apart to tell their map markers apart', () => {
    const bad: string[] = [];
    const shared = (id: string) => GHOST_SOURCES.includes(id) || id === 'final-pale';
    for (const [i, a] of EVENTS.entries())
      for (const b of EVENTS.slice(0, i)) {
        if (shared(a.id) && shared(b.id)) continue;
        const p = a.waypoints[0] as { x: number; z: number };
        const q = b.waypoints[0] as { x: number; z: number };
        if (Math.hypot(p.x - q.x, p.z - q.z) < 60) bad.push(`${a.id} and ${b.id}`);
      }
    expect(bad).toEqual([]);
  });
});

describe('a saved recording', () => {
  /** What the recorder would hold for a clean drive of a course: 10 Hz at 40 m/s. */
  function driven(route: Route): GhostTrack {
    const data: number[] = [];
    let i = 0;
    for (let s = 0; s <= route.length; s += 4) {
      while (i < route.cum.length - 2 && (route.cum[i + 1] as number) < s) i++;
      data.push(s / 40, X(route, i), Y(route, i), Z(route, i), 0, 40);
    }
    return { eventId: 'long-way-home', time: route.length / 40, data };
  }

  it('replays on the course it was driven on and nowhere else', () => {
    const route = (id: string) => courses.find((c) => c.id === id)!.route;
    const own = driven(route('final-pale'));
    expect(ghostFits(route('final-pale'), own)).toBe(true);
    // Start and finish in the right places, but cutting across the city between them.
    const last = own.data.length - 6;
    const straight: number[] = [];
    for (let k = 0; k <= 200; k++)
      for (let f = 0; f < 6; f++)
        straight.push((own.data[f] as number) * (1 - k / 200) + (own.data[last + f] as number) * (k / 200));
    expect(ghostFits(route('final-pale'), { ...own, data: straight })).toBe(false);
    expect(ghostFits(route(eventById('c-halo')!.id), own)).toBe(false);
  });
});
