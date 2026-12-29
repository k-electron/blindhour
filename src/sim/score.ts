/** Free-roam and in-event scoring: drifts, near misses, drafting, oncoming, jumps, cameras and pickups. */
import type { Impact } from '../contracts/sim';
import type { Poi, RoadEdge } from '../contracts/world';
import { type Ctx, dist2 } from './common';
import { newHit } from './roadnet';

export interface DriftState {
  /** Points of the drift chain in progress, 0 when none. */
  points: number;
  /** 1..5 */
  mult: number;
}

const REFILL = { nearMiss: 0.08, draft: 0.06, oncoming: 0.07, jump: 0.1 };

export function createScore(ctx: Ctx) {
  const drift: DriftState = { points: 0, mult: 1 };
  const count = ctx.units.length + 1;
  /** Smallest side gap seen while alongside, -1 when not alongside. */
  const gap = new Float32Array(count).fill(-1);
  const quiet = new Float64Array(count);
  const pois: Poi[] = ctx.world.pois;
  /** 1 while inside a POI's ring, so it fires once per visit. */
  const inside = new Uint8Array(pois.length);
  const hit = newHit();
  let held = 0;
  let grace = 0;
  let banked = 0;
  let wasAir = false;
  let airX = 0;
  let airZ = 0;
  let airFor = 0;
  let oncoming = false;
  let drafting = false;

  const refill = (amount: number) => {
    const car = ctx.state.player.car;
    car.nitro = Math.min(1, car.nitro + amount);
  };

  function dropDrift(): void {
    drift.points = 0;
    drift.mult = 1;
    held = 0;
    grace = 0;
  }

  function onImpact(i: Impact): void {
    const pid = ctx.state.player.car.id;
    if (i.a !== pid && i.b !== pid) return;
    if (i.kind === 'land' || i.kind === 'prop') return;
    const other = i.a === pid ? i.b : i.a;
    if (other >= 0) {
      quiet[other] = ctx.state.time + 2;
      gap[other] = -1;
    }
    if (i.force > 5) dropDrift();
  }

  function update(dt: number): void {
    const car = ctx.state.player.car;
    const v = car.speed;
    const tick = ctx.tick;

    if (car.drifting && !car.airborne && v > 8) {
      held += dt;
      grace = 1.2;
      drift.mult = Math.min(5, 1 + Math.floor(held / 1.6));
      drift.points += Math.min(0.8, Math.abs(car.slip)) * v * dt * 9 * drift.mult;
    } else if (drift.points > 0) {
      grace -= dt;
      if (grace <= 0) {
        const points = Math.round(drift.points);
        if (points > 0) {
          banked += points;
          ctx.emit({ t: 'drift-end', points, time: held });
        }
        dropDrift();
      }
    }

    // Jumps.
    if (car.airborne) {
      if (!wasAir) {
        airX = car.x;
        airZ = car.z;
      }
      airFor = car.airTime;
    } else if (wasAir && airFor > 0.45) {
      ctx.emit({ t: 'jump', time: airFor, dist: Math.hypot(car.x - airX, car.z - airZ) });
      refill(REFILL.jump);
    }
    wasAir = car.airborne;

    // Near misses: passing close and fast without touching.
    const fx = Math.sin(car.heading);
    const fz = Math.cos(car.heading);
    const agents = ctx.state.agents;
    for (let i = 1; i < agents.length; i++) {
      const a = agents[i];
      if (!a?.alive) {
        gap[i] = -1;
        continue;
      }
      const dx = a.car.x - car.x;
      const dz = a.car.z - car.z;
      if (dx * dx + dz * dz > 100) {
        gap[i] = -1;
        continue;
      }
      const f = dx * fx + dz * fz;
      const side = Math.abs(-dx * fz + dz * fx) - car.spec.hx - a.car.spec.hx;
      const beside = Math.abs(f) < car.spec.hz + a.car.spec.hz;
      const rel = Math.hypot(a.car.vx - car.vx, a.car.vz - car.vz);
      if (beside && side > 0 && side < 1.5 && rel > 13 && ctx.state.time > (quiet[i] as number)) {
        const g = gap[i] as number;
        gap[i] = g < 0 ? side : Math.min(g, side);
      } else if (!beside && (gap[i] as number) >= 0) {
        ctx.emit({ t: 'nearmiss', agent: a.car.id, gap: gap[i] as number });
        refill(REFILL.nearMiss);
        quiet[i] = ctx.state.time + 3;
        gap[i] = -1;
      }
    }

    // Drafting and driving against the traffic.
    if (tick % 12 === 4) {
      drafting = false;
      if (v > 22) {
        for (let i = 1; i < agents.length; i++) {
          const a = agents[i];
          if (!a?.alive) continue;
          const dx = a.car.x - car.x;
          const dz = a.car.z - car.z;
          const f = dx * fx + dz * fz;
          if (f < 5 || f > 20 || Math.abs(-dx * fz + dz * fx) > 1.8) continue;
          if (Math.sin(a.car.heading) * fx + Math.cos(a.car.heading) * fz > 0.9 && a.car.speed > 10) {
            drafting = true;
            break;
          }
        }
      }
      oncoming = false;
      if (v > 18 && car.onRoad && ctx.world.nearestRoad(car.x, car.z, car.y, 20, hit)) {
        const e = ctx.world.edges[hit.edge] as RoadEdge;
        const forward = Math.cos(hit.heading - car.heading) >= 0 ? 1 : -1;
        oncoming = hit.lateral * forward < -1 && hit.dist < e.width / 2;
      }
    }
    if (drafting) refill(REFILL.draft * dt);
    if (oncoming) refill(REFILL.oncoming * dt);

    if (tick % 4 === 0) {
      for (let i = 0; i < pois.length; i++) {
        const p = pois[i] as Poi;
        const d2 = dist2(car.x, car.z, p.x, p.z);
        if (inside[i]) {
          if (d2 > 22 * 22) inside[i] = 0;
          continue;
        }
        const r = p.kind === 'speedcam' ? 13 : p.kind === 'garage' || p.kind === 'shop' ? 12 : 8;
        if (d2 > r * r || Math.abs(p.y - car.y) > 8) continue;
        inside[i] = 1;
        if (p.kind === 'speedcam') ctx.emit({ t: 'speedcam', id: p.id, kmh: Math.abs(v) * 3.6 });
        else {
          ctx.emit({ t: 'poi', id: p.id });
          if (p.kind === 'garage' || p.kind === 'shop') {
            car.spiked = false;
            car.damage = 0;
          }
        }
      }
    }
  }

  return {
    drift,
    update,
    onImpact,
    /** Everything banked plus the chain in progress. */
    total: () => banked + Math.round(drift.points),
    begin(): void {
      dropDrift();
      banked = 0;
    },
  };
}
export type Score = ReturnType<typeof createScore>;
