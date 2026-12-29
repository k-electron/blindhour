/** Rival racers: a racing line over the event route, overtaking, nitro, drifting, mistakes and recovery. */

import type { GhostTrack } from '../contracts/sim';
import { clamp, damp, wrapAngle } from '../core/math';
import { range } from '../core/rng';
import { type Ctx, dist2, placeCar, setMode, type Unit } from './common';
import { drive, hold, lateralGrip, newUnstick, type Unstick, unstick } from './driver';
import { type GhostSample, sampleGhost } from './ghost';
import { newPose } from './roadnet';
import {
  newProjection,
  newStretch,
  project,
  type RouteInfo,
  type Stretch,
  sampleRoute,
  speedProfile,
  widthAt,
} from './route';

export const RIVAL_MAX = 9;

export interface Personality {
  /** Share of the grip used in corners. */
  corner: number;
  brake: number;
  /** Chance of sliding a hard corner. */
  flair: number;
  nitro: number;
  errors: number;
}

export const PERSONALITIES: Personality[] = [
  { corner: 1, brake: 1.12, flair: 0.45, nitro: 1.1, errors: 1.2 }, // aggressive
  { corner: 1.03, brake: 0.95, flair: 0.25, nitro: 0.9, errors: 0.5 }, // smooth
  { corner: 0.98, brake: 1.05, flair: 0.9, nitro: 1, errors: 1.6 }, // wild
  { corner: 1, brake: 0.9, flair: 0.1, nitro: 0.6, errors: 0.3 }, // steady
  { corner: 0.94, brake: 1, flair: 0.3, nitro: 1.5, errors: 1 }, // sprinter
];

export interface Rival {
  u: Unit;
  who: Personality;
  profile: Float32Array;
  hint: number;
  s: number;
  /** Where on the course the race says this car is, set by the race from its gates. */
  stretch: Stretch;
  /** Metres right of the route centreline. */
  lane: number;
  offLine: number;
  avoid: number;
  avoidGoal: number;
  pace: number;
  mistakeIn: number;
  mistake: number;
  drift: number;
  driftCool: number;
  stuck: Unstick;
  markS: number;
  markT: number;
  jam: number;
  /** Recoveries in a row without progress: each one drops the car further along. */
  streak: number;
  ghost: GhostTrack | null;
  ghostI: number;
  ghostScale: number;
  /** Grid slot minus the recording's start, faded out over the first seconds of the replay. */
  ghostDx: number;
  ghostDz: number;
  done: boolean;
}

export function createRivals(ctx: Ctx, units: Unit[]) {
  const list: Rival[] = units.map((u) => ({
    u,
    who: PERSONALITIES[0] as Personality,
    profile: new Float32Array(0),
    hint: 0,
    s: 0,
    stretch: newStretch(),
    lane: 0,
    offLine: 0,
    avoid: 0,
    avoidGoal: 0,
    pace: 1,
    mistakeIn: 10,
    mistake: 0,
    drift: 0,
    driftCool: 0,
    stuck: newUnstick(),
    markS: 0,
    markT: 0,
    jam: 0,
    streak: 0,
    ghost: null,
    ghostI: 0,
    ghostScale: 1,
    ghostDx: 0,
    ghostDz: 0,
    done: false,
  }));
  const proj = newProjection();
  const pose = newPose();
  const ghostPose: GhostSample = { x: 0, y: 0, z: 0, heading: 0, speed: 0, done: false };
  let info: RouteInfo | null = null;
  let difficulty = 0.5;
  /** 1 in the very first races, 0 from difficulty 0.12 up: rivals that wait for a driver still learning. */
  let rookie = 0;
  let straight = false;

  function setup(route: RouteInfo, diff: number, drag: boolean): void {
    info = route;
    difficulty = clamp(diff, 0, 1);
    rookie = clamp((0.12 - difficulty) / 0.07, 0, 1);
    straight = drag;
  }

  function prepare(r: Rival, slot: number): void {
    const run = info as RouteInfo;
    const car = r.u.agent.car;
    r.who = PERSONALITIES[(slot + Math.floor(ctx.rng() * 2)) % PERSONALITIES.length] as Personality;
    const skill = (0.5 + 0.3 * difficulty) * (1 - 0.2 * rookie);
    const top = car.spec.topSpeed * (0.83 + 0.14 * difficulty) * (1 - 0.2 * rookie);
    const w = ctx.state.wetness;
    r.profile = speedProfile(
      run,
      lateralGrip(car) * (w > 0.5 ? Math.min(1, w) : 1) * skill * r.who.corner,
      car.spec.brake * 0.64 * r.who.brake,
      top,
    );
    r.stretch.from = -40;
    r.stretch.span = 260;
    project(run.route, car.x, car.z, -1, proj, r.stretch);
    r.hint = proj.i;
    r.s = proj.s;
    r.lane = proj.lateral;
    r.offLine = 0;
    r.avoid = r.avoidGoal = 0;
    r.pace = 1;
    r.mistake = 0;
    r.mistakeIn = range(ctx.rng, 6, 14);
    r.drift = r.driftCool = 0;
    r.stuck.slow = r.stuck.reverse = r.stuck.total = 0;
    r.markS = proj.s;
    r.markT = 0;
    r.jam = 0;
    r.streak = 0;
    r.ghost = null;
    r.ghostI = 0;
    r.done = false;
  }

  function useGhost(r: Rival, track: GhostTrack): void {
    r.ghost = track;
    r.ghostScale = 0.93 + 0.06 * difficulty;
    // The recording starts where the player stood then, which is where the player stands now.
    r.ghostDx = r.u.agent.car.x - (track.data[1] as number);
    r.ghostDz = r.u.agent.car.z - (track.data[3] as number);
    setMode(r.u, 'ghost');
  }

  function playGhost(r: Rival, time: number, dt: number): void {
    const car = r.u.agent.car;
    const track = r.ghost as GhostTrack;
    r.ghostI = sampleGhost(track, time * r.ghostScale, r.ghostI, ghostPose);
    const fade = clamp(1 - time / 6, 0, 1);
    const off = fade * fade * (3 - 2 * fade);
    ghostPose.x += r.ghostDx * off;
    ghostPose.z += r.ghostDz * off;
    const vx = (ghostPose.x - car.x) / dt;
    const vz = (ghostPose.z - car.z) / dt;
    car.yawRate = wrapAngle(ghostPose.heading - car.heading) / dt;
    car.x = ghostPose.x;
    car.y = ghostPose.y;
    car.z = ghostPose.z;
    car.heading = ghostPose.heading;
    car.speed = ghostPose.speed * r.ghostScale;
    // A gap in the recording must not read as speed.
    const sane = Math.hypot(vx, vz) < car.speed + 12;
    car.vx = sane ? vx : Math.sin(car.heading) * car.speed;
    car.vz = sane ? vz : Math.cos(car.heading) * car.speed;
    const slip = car.speed > 8 ? wrapAngle(Math.atan2(car.vx, car.vz) - car.heading) : 0;
    car.slip = Math.abs(slip) > 1.2 ? 0 : slip;
    car.drifting = Math.abs(car.slip) > 0.25;
    car.steer = clamp((-car.yawRate * car.spec.wheelBase) / Math.max(car.speed, 4), -0.5, 0.5);
    car.wheelSpin += (car.speed * dt) / car.spec.wheelRadius;
    car.gear = car.speed < 1 ? 1 : 1 + Math.min(car.spec.gears - 1, Math.floor(car.speed / 14));
    car.rpm = car.spec.idleRpm + (car.spec.redline - car.spec.idleRpm) * (0.35 + ((car.speed % 14) / 14) * 0.6);
    car.throttle = 1;
    car.onRoad = true;
    // When the recording runs out, the car carries on under its own power.
    if (ghostPose.done) setMode(r.u, 'drive');
  }

  /** Look for something in the way and pick the side with more room (10 Hz). */
  function steerAround(r: Rival): void {
    const route = (info as RouteInfo).route;
    const car = r.u.agent.car;
    const fx = Math.sin(car.heading);
    const fz = Math.cos(car.heading);
    const half = widthAt(route, r.s + 15) / 2 - car.spec.hx - 0.4;
    let nearest = Number.POSITIVE_INFINITY;
    let at = 0;
    let need = 0;
    let elbow = 0;
    const agents = ctx.state.agents;
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      if (!a || !a.alive || a === r.u.agent) continue;
      const dx = a.car.x - car.x;
      const dz = a.car.z - car.z;
      const f = dx * fx + dz * fz;
      if (f < -4.5 || f > 90 || Math.abs(a.car.y - car.y) > 3) continue;
      const side = -dx * fz + dz * fx;
      const width = car.spec.hx + a.car.spec.hx + 0.7;
      if (f < 4.5) {
        // Alongside: give each other room instead of grinding doors.
        if (Math.abs(side) < width + 0.3) elbow = side > 0 ? -1.2 : 1.2;
        continue;
      }
      if (f >= nearest) continue;
      const closing = car.speed - (a.car.vx * fx + a.car.vz * fz);
      if (closing < 0.5 || f > 8 + closing * 1.5) continue;
      if (Math.abs(side) > width + 0.3) continue;
      nearest = f;
      at = r.lane + side;
      need = width + 0.3;
    }
    if (nearest === Number.POSITIVE_INFINITY) {
      r.avoidGoal = elbow;
      return;
    }
    let pass = at > 0 ? at - need : at + need;
    if (Math.abs(pass) > half) pass = at > 0 ? at + need : at - need;
    r.avoidGoal = clamp(pass, -half, half) - r.offLine;
  }

  function reset(r: Rival): void {
    const route = (info as RouteInfo).route;
    const car = r.u.agent.car;
    sampleRoute(route, r.s + 3 + 14 * Math.min(3, r.streak++), pose);
    const { damage, nitro } = car;
    placeCar(r.u.agent, car.spec, pose.x, pose.y, pose.z, pose.h, 10);
    car.damage = damage;
    car.nitro = nitro;
    r.avoid = r.avoidGoal = 0;
    r.stuck.slow = r.stuck.reverse = r.stuck.total = 0;
    r.jam = 0;
    r.markS = r.s;
    r.markT = 0;
  }

  /** Projection onto the route, run every step for the car's own steering. */
  function locate(r: Rival): void {
    const car = r.u.agent.car;
    project((info as RouteInfo).route, car.x, car.z, r.hint, proj, r.stretch);
    r.hint = proj.i;
    r.s = proj.s;
    r.lane = proj.lateral;
  }

  /** `gap` = metres the player is ahead of this rival. */
  function control(r: Rival, dt: number, gap: number, think: boolean): void {
    const car = r.u.agent.car;
    const input = r.u.input;
    const run = info as RouteInfo;
    const route = run.route;
    locate(r);
    const v = Math.max(0, car.speed);
    if (r.done && !route.closed && r.s > route.length - 8) {
      hold(car, input);
      return;
    }
    // Rubber band: never more than 8 % of pace either way, except that a beginner who has fallen behind is
    // waited for, and sooner.
    const band =
      gap < 0 ? clamp(gap / (300 - 240 * rookie), -1, 0) * (0.08 + 0.44 * rookie) : clamp(gap / 300, 0, 1) * 0.08;
    r.pace = damp(r.pace, 1 + band, 0.6, dt);
    if (think) steerAround(r);
    r.avoid = damp(r.avoid, r.avoidGoal, 3.5, dt);

    r.mistakeIn -= dt;
    if (r.mistakeIn <= 0) {
      r.mistakeIn = (range(ctx.rng, 8, 16) * (1 + 1.6 * difficulty)) / r.who.errors;
      r.mistake = range(ctx.rng, 0.5, 1.2);
    }
    r.mistake = Math.max(0, r.mistake - dt);

    const i = sampleRoute(route, r.s + 6 + v * 0.45, pose);
    const half = Math.max(0, (route.width[i] as number) / 2 - car.spec.hx - 0.4);
    // Keep a touch right of centre so oncoming traffic is not the default.
    r.offLine = straight ? r.lane - r.avoid : (run.line[i] as number) + Math.min(1.6, half * 0.3);
    const wobble = r.mistake > 0 ? Math.sin(ctx.state.time * 3) * 1.2 : 0;
    const off = clamp(r.offLine + r.avoid + wobble, -half, half);
    const tx = pose.x - Math.cos(pose.h) * off;
    const tz = pose.z + Math.sin(pose.h) * off;

    const j = sampleRoute(route, r.s + v * 0.22 + 3, pose);
    let vt = (r.profile[j] as number) * r.pace * (r.mistake > 0 ? 1.07 : 1);
    // Past the flag on a circuit: cruise.
    if (r.done) vt = Math.min(vt, 16);
    drive(car, tx, tz, vt, input);
    // A first race: they are slow off the line.
    if ((ctx.state.run?.time ?? 9) < 3 * rookie) input.throttle *= 0.35;

    // Show-off drifts on the hard corners.
    r.driftCool -= dt;
    const k = Math.abs(run.curve[sampleRoute(route, r.s + v * 0.35 + 4, pose)] as number);
    if (r.drift <= 0 && r.driftCool <= 0 && k > 0.035 && v > 19 && Math.abs(input.steer) > 0.25) {
      r.driftCool = 4;
      if (ctx.rng() < r.who.flair) r.drift = 0.2;
    }
    if (r.drift > 0) {
      r.drift -= dt;
      input.handbrake = true;
      input.throttle = 1;
      input.brake = 0;
    }

    const ahead = r.profile[sampleRoute(route, r.s + 40 + v, pose)] as number;
    const open = straight || (ahead > v + 9 && Math.abs(input.steer) < 0.3 && !car.drifting);
    input.nitro =
      !r.done &&
      rookie < 0.5 &&
      open &&
      v > 14 &&
      r.pace > 0.97 &&
      car.nitro > (car.nitroOn ? 0.02 : 0.45 / r.who.nitro);
    // Rivals earn nitro from their driving at a modest flat rate.
    car.nitro = Math.min(1, car.nitro + 0.022 * r.who.nitro * dt);

    unstick(car, input, r.stuck, vt, dt);

    r.markT += dt;
    if (r.markT >= 3) {
      let gained = r.s - r.markS;
      if (route.closed && gained < -route.length / 2) gained += route.length;
      const nearEnd = !route.closed && r.s > route.length - 12;
      project(route, car.x, car.z, r.hint, proj, r.stretch);
      if ((gained < 6 && !nearEnd) || proj.d2 > 35 * 35) {
        r.jam += r.markT;
        const p = ctx.state.player.car;
        const d2 = dist2(p.x, p.z, car.x, car.z);
        const behind = (car.x - p.x) * Math.sin(p.heading) + (car.z - p.z) * Math.cos(p.heading) < -10;
        // Prefer to recover where nobody is looking, but never stay wedged for long.
        if (d2 > 90 * 90 || behind || r.jam >= 8) reset(r);
      } else {
        r.jam = 0;
        if (gained > 40) r.streak = 0;
      }
      r.markS = r.s;
      r.markT = 0;
    }
  }

  return { list, setup, prepare, useGhost, playGhost, control, locate, reset };
}
export type Rivals = ReturnType<typeof createRivals>;
