import { describe, expect, it } from 'vitest';
import { carById } from '../../src/content/cars';
import { eventById } from '../../src/content/events';
import type { CarInput, EventResult, SimEvent } from '../../src/contracts/sim';
import { createSim, type Sim } from '../../src/sim';
import { drive } from '../../src/sim/driver';
import { newPose } from '../../src/sim/roadnet';
import { newProjection, project, sampleRoute } from '../../src/sim/route';
import { createWorld } from '../../src/world';

const world = createWorld(1);
const car = carById('kestrel-merlin');
const idle: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: true, nitro: false };
const floor: CarInput = { throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: false };
const field = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ name: `R${i}`, model: car.id, spec: car.spec, paint: i }));

function makeSim(): Sim {
  const edge = world.edges.find((e) => e.cls === 'arterial' && e.length > 100);
  if (!edge) throw new Error('no road');
  const sim = createSim(world, {
    seed: 7,
    player: { spec: car.spec, model: car.id, paint: 0, name: 'Stray' },
    x: edge.pts[0] as number,
    y: edge.pts[1] as number,
    z: edge.pts[2] as number,
    heading: 0,
  });
  sim.resetToRoad();
  return sim;
}

/** Keep the player's car flat out down the course. */
function follow(sim: Sim, seconds: number): SimEvent[] {
  const events: SimEvent[] = [];
  const input: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };
  const at = newProjection();
  const pose = newPose();
  for (let i = 0; i < seconds * 120; i++) {
    const car = sim.state.player.car;
    const route = sim.state.run?.route;
    if (!route) break;
    project(route, car.x, car.z, -1, at);
    sampleRoute(route, at.s + 25, pose);
    drive(car, pose.x, pose.z, 100, input);
    sim.step(input);
    events.push(...sim.state.events);
    sim.state.events.length = 0;
  }
  return events;
}

/** Step for up to `seconds`, collecting events, until `done` says stop. */
function run(sim: Sim, seconds: number, input: CarInput, done?: () => boolean): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < seconds * 120; i++) {
    sim.step(input);
    events.push(...sim.state.events);
    sim.state.events.length = 0;
    if (done?.()) break;
  }
  return events;
}

const sane = (sim: Sim) =>
  sim.state.agents.every((a) => !a.alive || Number.isFinite(a.car.x + a.car.y + a.car.z + a.car.speed + a.car.heading));

const results = (events: SimEvent[]): EventResult[] => events.flatMap((e) => (e.t === 'event-end' ? [e.result] : []));

describe('races', () => {
  it('holds the grid, then every rival completes a lapped circuit', () => {
    const sim = makeSim();
    const def = eventById('l-noodle-loop');
    if (!def) throw new Error('missing event');
    expect(sim.startEvent(def, { difficulty: 0.5, rivals: field(4) })).toBe(true);
    const start = { x: sim.state.player.car.x, z: sim.state.player.car.z };
    run(sim, 3, floor);
    expect(Math.hypot(sim.state.player.car.x - start.x, sim.state.player.car.z - start.z)).toBeLessThan(0.1);

    // The player stays parked: rivals must get round (and past) on their own.
    const racers = sim.state.run?.racers.slice(1) ?? [];
    run(sim, 600, idle, () => racers.every((r) => r.finished));
    expect(racers.map((r) => r.finished)).toEqual([true, true, true, true]);
    expect(sane(sim)).toBe(true);
  }, 60_000);

  it('walls off the side roads and brings a car that got behind one back to the course', () => {
    const sim = makeSim();
    const def = eventById('l-first-light');
    if (!def) throw new Error('missing event');
    sim.startEvent(def, { difficulty: 0.5, rivals: field(1) });
    run(sim, 4, idle);
    const barrier = sim.state.run?.barriers[0];
    if (!barrier) throw new Error('no closed road');
    // The barrier faces its junction: stand there and drive flat out into the closed road.
    const dx = Math.sin(barrier.heading);
    const dz = Math.cos(barrier.heading);
    sim.teleport(barrier.x + dx * 14, barrier.y, barrier.z + dz * 14, barrier.heading + Math.PI);
    run(sim, 3, floor);
    const car = sim.state.player.car;
    expect((car.x - barrier.x) * dx + (car.z - barrier.z) * dz).toBeGreaterThan(0);

    sim.teleport(barrier.x - dx * 40, barrier.y, barrier.z - dz * 40, barrier.heading);
    run(sim, 3, idle);
    expect(sim.state.run?.offRoute).toBeGreaterThan(2);
    sim.resetToRoad();
    run(sim, 0.5, idle);
    expect(sim.state.run?.offRoute).toBe(0);
  }, 30_000);

  it('reports a finished drag once, and replays the recording as the Pale Car', () => {
    const sim = makeSim();
    const def = eventById('l-lantern-drag');
    if (!def) throw new Error('missing event');
    sim.startEvent(def, { difficulty: 0.1, rivals: field(1) });
    const events = follow(sim, 60);
    const ends = results(events);
    expect(ends).toHaveLength(1);
    expect(ends[0]?.medal).toBeGreaterThan(0);
    expect(ends[0]?.cash).toBeGreaterThan(0);

    const ghost = sim.recording();
    if (!ghost) throw new Error('nothing recorded');
    sim.abortEvent();
    sim.abortEvent();
    sim.startEvent(def, { difficulty: 0.5, ghost, rivals: field(1) });
    // The recording begins on the very spot the player is parked on: that must not launch them.
    const spot = { x: sim.state.player.car.x, z: sim.state.player.car.z };
    const replay = results(run(sim, 60, idle, () => sim.state.run?.racers[1]?.finished === true));
    expect(Math.hypot(sim.state.player.car.x - spot.x, sim.state.player.car.z - spot.z)).toBeLessThan(3);
    expect(sim.state.run?.racers[1]?.finished).toBe(true);
    // Its time is the player's own, give or take the difficulty scaling.
    expect(sim.state.run?.racers[1]?.time).toBeCloseTo(ghost.time, -0.5);
    expect(replay).toHaveLength(0);
  }, 60_000);
});

describe('police', () => {
  it('busts a player who just sits there', () => {
    const sim = makeSim();
    sim.setHeat(2, 'test');
    const events = run(sim, 60, idle, () => sim.state.pursuit.phase === 'busted');
    expect(events.some((e) => e.t === 'busted')).toBe(true);
  }, 30_000);

  it('lets a player who keeps breaking away escape', () => {
    const sim = makeSim();
    sim.setHeat(1, 'test');
    const events: SimEvent[] = [];
    const roads = world.edges.filter((e) => e.cls === 'street');
    for (let hop = 0; hop < 30 && !events.some((e) => e.t === 'escaped'); hop++) {
      events.push(...run(sim, 3, idle, () => sim.state.pursuit.phase === 'escaped'));
      if (sim.state.pursuit.phase !== 'chase') continue;
      // Vanish a couple of blocks away: the police have to lose track.
      const p = sim.state.player.car;
      const next = roads.find((e) => {
        const d = Math.hypot((e.pts[0] as number) - p.x, (e.pts[2] as number) - p.z);
        return d > 150 && d < 195;
      });
      if (next) sim.teleport(next.pts[0] as number, next.pts[1] as number, next.pts[2] as number, 0);
    }
    expect(events.some((e) => e.t === 'escaped')).toBe(true);
    expect(sim.state.pursuit.units).toBe(0);
  }, 30_000);

  it('stays away entirely while disabled', () => {
    const sim = makeSim();
    sim.state.copsEnabled = false;
    run(sim, 20, floor);
    expect(sim.state.pursuit.phase).toBe('none');
    expect(sim.state.agents.some((a) => a.alive && a.kind === 'cop')).toBe(false);
    expect(sane(sim)).toBe(true);
  }, 30_000);
});
