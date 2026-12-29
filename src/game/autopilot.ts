/**
 * The computer at the wheel: the title screen's attract mode and automated playthroughs. It drives like a
 * decent player, not a perfect one: keeps off the limit, avoids traffic, drifts on purpose in drift events,
 * treats a delivery gently, runs away from the police and rams them when the event asks for it.
 */
import type { Agent, CarInput, CarState, EventRun, SimWorld } from '../contracts/sim';
import type { Route, World } from '../contracts/world';
import { clamp, damp, wrapAngle } from '../core/math';
import { range, rng } from '../core/rng';
import { bearing, drive, lateralGrip, newUnstick, unstick } from '../sim/driver';
import { newPose, RoadNet } from '../sim/roadnet';
import {
  analyse,
  newProjection,
  newStretch,
  project as projectOn,
  type RouteInfo,
  sampleRoute,
  speedProfile,
} from '../sim/route';

interface Style {
  /** Share of the tyres used in corners and of the brakes on the way in. */
  grip: number;
  brake: number;
  top: number;
  /** Never planned slower than this (drifting needs speed). */
  floor: number;
  nitro: boolean;
  drift: boolean;
  careful: boolean;
}

const base: Style = { grip: 0.84, brake: 0.66, top: 120, floor: 0, nitro: true, drift: false, careful: false };
const RACE: Style = base;
/** Its own object: a drag is driven by holding the lane, not the racing line. */
const DRAG: Style = { ...base };
const DRIFT: Style = { ...base, grip: 0.7, brake: 0.55, top: 23, floor: 19, nitro: false, drift: true };
const CAREFUL: Style = { ...base, grip: 0.55, brake: 0.42, top: 27, nitro: false, careful: true };
const CRUISE: Style = { ...base, grip: 0.6, brake: 0.45, top: 30, nitro: false };
const FLEE: Style = { ...base, grip: 0.8 };

const isCop = (a: Agent) => a.kind === 'cop' || a.kind === 'swat' || a.kind === 'interceptor';

export class Autopilot {
  /** Set when a driver would press "back on road". The owner resets the car and clears it. */
  needsReset = false;

  private readonly world: World;
  private readonly net: RoadNet;
  private readonly random = rng(1913);
  private readonly pose = newPose();
  private readonly proj = newProjection();
  private readonly stretch = newStretch();
  private readonly everywhere = newStretch();
  private readonly stuck = newUnstick();
  /** Times it has had to back out since it last got going. */
  private backOuts = 0;

  private info: RouteInfo | null = null;
  private profile: Float32Array = new Float32Array(0);
  private style: Style = RACE;
  private wet = 1;
  private hint = -1;
  private s = 0;
  /** Own route when no event dictates one: cruising or running from the police. */
  private own: Route | null = null;
  private lane = 0;
  private offset = 0;
  /** Speed cap from traffic that can't be driven around. */
  private limit = Infinity;
  private readonly obstacles: Array<{ ds: number; lat: number; along: number; need: number }> = [];
  private readonly other = newProjection();
  private mistake = 0;
  private mistakeIn = 8;
  private progress = 0;
  private stalled = 0;
  /** Checkpoint being driven back to, -1 when on course. */
  private missed = -1;
  private tap = 0;
  private hold = 0;
  private flick = 1;
  private after = 0;
  private driftCool = 0;
  private backOff = 0;
  private reversing = false;
  private pinned = 0;
  /** Seconds left of getting clear after being boxed in. */
  private clearing = 0;
  private toward = false;
  private repath = 0;

  constructor(world: World) {
    this.world = world;
    this.net = new RoadNet(world);
  }

  reset(): void {
    this.info = null;
    this.own = null;
    this.needsReset = false;
    this.progress = this.stalled = this.tap = this.hold = this.backOff = this.clearing = 0;
    this.stuck.slow = this.stuck.reverse = this.stuck.total = 0;
    this.backOuts = 0;
  }

  /** maxSpeed caps cruising speed in m/s. */
  drive(sim: SimWorld, dt: number, out: CarInput, maxSpeed = 60): void {
    out.throttle = 0;
    out.brake = 0;
    out.steer = 0;
    out.handbrake = false;
    out.nitro = false;
    const run = sim.run && sim.run.phase !== 'done' ? sim.run : null;
    if (run && run.phase !== 'live') {
      // Held on the grid: rev it.
      out.throttle = 1;
      this.progress = this.stalled = 0;
      this.missed = -1;
      this.info = null;
      this.own = null;
      // A new start: nothing left over from getting stuck or backing off before it.
      this.stuck.slow = this.stuck.reverse = this.stuck.total = 0;
      this.backOuts = 0;
      this.backOff = this.clearing = this.pinned = this.tap = this.hold = 0;
      return;
    }
    const phase = sim.pursuit.phase;
    const hunted = phase === 'chase' || phase === 'search';
    const type = run?.def.type;
    let want = maxSpeed;
    // Enough wrecked: stop brawling and just stay loose until the clock runs out.
    if (type === 'outlaw' && run!.score < (run!.def.targets?.[1] ?? Infinity)) want = this.ram(sim, dt, out, maxSpeed);
    else if (type === 'outlaw') want = this.flee(sim, dt, out, maxSpeed);
    else if (type === 'escape' || (!run && hunted)) want = this.flee(sim, dt, out, maxSpeed);
    else if (run) {
      const style = type === 'drift' ? DRIFT : type === 'delivery' ? CAREFUL : type === 'drag' ? DRAG : RACE;
      this.watchProgress(run, dt);
      const gate = run.checkpoints[run.nextCheckpoint];
      // Went past a checkpoint without counting it: drive back to it.
      if (gate && this.stalled > 4 && this.missed !== run.nextCheckpoint) {
        this.missed = run.nextCheckpoint;
        this.own = this.world.route(
          [
            { x: sim.player.car.x, z: sim.player.car.z },
            { x: gate.x, z: gate.z },
          ],
          false,
        );
      }
      if (this.missed !== run.nextCheckpoint) this.own = null;
      want = this.follow(sim, this.own ?? run.route, this.own ? CRUISE : style, maxSpeed, dt, out);
    } else want = this.cruise(sim, dt, out, maxSpeed);

    // A short stab at the brake starts a drift: only drift events want one, so never quite floor it.
    if (type !== 'drift') out.brake = Math.min(out.brake, 0.89);

    const backing = this.stuck.reverse > 0;
    unstick(sim.player.car, out, this.stuck, want, dt);
    if (!backing && this.stuck.reverse > 0) this.backOuts++;
    if (sim.player.car.speed > 15) this.backOuts = 0;
    // Wedged: after two goes at backing out, a person presses the button.
    if (this.backOuts > 2 || this.stuck.total > 2.5) {
      this.needsReset = true;
      this.backOuts = 0;
      this.stuck.total = 0;
    }
  }

  /** No headway for a while (wrong side of a barrier, missed gate): press reset. */
  private watchProgress(run: EventRun, dt: number): void {
    let dist = 0;
    for (const r of run.racers) if (r.agent === 0) dist = r.dist;
    if (dist > this.progress + 20 || dist < this.progress - 200) {
      this.progress = dist;
      this.stalled = 0;
    } else this.stalled += dt;
    if (this.stalled > 16) {
      this.stalled = 0;
      this.needsReset = true;
      this.missed = -1;
      this.info = null;
    }
  }

  private cruise(sim: SimWorld, dt: number, out: CarInput, maxSpeed: number): number {
    const car = sim.player.car;
    if (!this.own || this.s > this.own.length - 90) this.own = this.pickRoute(car.x, car.z, car.heading, null);
    return this.own ? this.follow(sim, this.own, CRUISE, maxSpeed, dt, out) : 0;
  }

  /** Run: keep picking roads that lead away from the cars with sirens. */
  private flee(sim: SimWorld, dt: number, out: CarInput, maxSpeed: number): number {
    const car = sim.player.car;
    const fx = Math.sin(car.heading);
    const fz = Math.cos(car.heading);
    let tx = 0;
    let tz = 0;
    let n = 0;
    let ahead = false;
    for (const a of sim.agents) {
      if (!a.alive || !a.siren || !isCop(a)) continue;
      const dx = a.car.x - car.x;
      const dz = a.car.z - car.z;
      if (dx * dx + dz * dz > 220 * 220) continue;
      tx += a.car.x;
      tz += a.car.z;
      n++;
      const f = dx * fx + dz * fz;
      if (f > 15 && f < 90 && Math.abs(dx * fz - dz * fx) < 8) ahead = true;
    }
    const threat = n ? { x: tx / n, z: tz / n } : sim.pursuit.lastSeen;
    this.repath -= dt;
    if (!this.own || this.s > this.own.length - 90 || (ahead && this.repath <= 0)) {
      this.repath = 6;
      this.own = this.pickRoute(car.x, car.z, car.heading, threat);
    }
    return this.own ? this.follow(sim, this.own, FLEE, maxSpeed, dt, out) : 0;
  }

  /** Outlaw events: charge whichever police car is ahead; otherwise get room along the road and come back. */
  private ram(sim: SimWorld, dt: number, out: CarInput, maxSpeed: number): number {
    const car = sim.player.car;
    let best: Agent | null = null;
    let bd = Infinity;
    for (const a of sim.agents) {
      if (!a.alive || !a.siren || !isCop(a) || a.car.damage >= 1) continue;
      // Prefer the ones in front.
      const angle = Math.abs(bearing(car, a.car.x, a.car.z));
      const d = Math.hypot(a.car.x - car.x, a.car.z - car.z) * (1 + angle);
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    if (!best) return this.cruise(sim, dt, out, Math.min(maxSpeed, 25));
    const c = best.car;
    const d = Math.hypot(c.x - car.x, c.z - car.z);
    const angle = bearing(car, c.x, c.z);
    const v = Math.abs(car.speed);
    this.backOff -= dt;
    this.pinned = this.clearing <= 0 && v < 4 && d < 14 ? this.pinned + dt : 0;
    // Boxed in, or the busted bar is climbing: break out, and come back at them with a run-up.
    if (this.pinned > 0.7 || (sim.pursuit.busted > 0.2 && this.clearing <= 0)) {
      this.pinned = 0;
      this.backOff = 1.4;
      this.clearing = 4;
      // Reverse out if it is in front, drive out if it is behind.
      this.reversing = Math.abs(angle) < 1.6;
    }
    if (this.backOff > 0) {
      // Not moving that way either: try the other.
      if (this.backOff < 0.9 && v < 1.5) {
        this.reversing = !this.reversing;
        this.backOff = 1.6;
      }
      this.info = null;
      this.own = null;
      if (this.reversing) {
        out.brake = 1;
        out.steer = angle > 0 ? -1 : 1;
      } else {
        out.throttle = 1;
        out.steer = angle > 0 ? -0.6 : 0.6;
      }
      return 0;
    }
    this.clearing -= dt;
    // Clear of them means driving away along the road, not at the next one: flee() picks the way.
    if (this.clearing > 0) return this.flee(sim, dt, out, maxSpeed);
    // Only charge one that is in plain sight: the straight line to the others goes through a wall.
    if (d < 65 && Math.abs(angle) < 0.6 && this.net.los(car.x, car.y, car.z, c.x, c.y, c.z)) {
      const lead = Math.min(1.2, d / Math.max(20, v + 10));
      const vt = Math.min(maxSpeed, 45);
      drive(car, c.x + c.vx * lead, c.z + c.vz * lead, vt, out);
      out.nitro = Math.abs(angle) < 0.15 && car.nitro > 0.2;
      this.info = null;
      this.own = null;
      return vt;
    }
    this.repath -= dt;
    // Room enough: go back to them. Close but not in front: pull away first, then turn on them.
    const toward = d > 45;
    if (
      !this.own ||
      this.s > this.own.length - 30 ||
      (this.repath <= 0 && toward !== this.toward) ||
      this.repath < -4
    ) {
      this.repath = 2.5;
      this.toward = toward;
      this.own = toward
        ? this.world.route(
            [
              { x: car.x, z: car.z },
              { x: c.x, z: c.z },
            ],
            false,
          )
        : this.pickRoute(car.x, car.z, car.heading, null);
    }
    return this.own ? this.follow(sim, this.own, FLEE, Math.min(maxSpeed, 32), dt, out) : 0;
  }

  /** Follow a route on its racing line. Returns the speed it is aiming for. */
  private follow(sim: SimWorld, route: Route, style: Style, maxSpeed: number, dt: number, out: CarInput): number {
    const car = sim.player.car;
    const v = Math.max(0, car.speed);
    const wet = sim.wetness > 0.5 ? Math.min(1, sim.wetness) : 1;
    if (this.info?.route !== route || this.style !== style || Math.abs(wet - this.wet) > 0.04) {
      const fresh = this.info?.route !== route;
      this.info = fresh ? analyse(route) : this.info!;
      this.style = style;
      this.wet = wet;
      this.profile = speedProfile(
        this.info,
        lateralGrip(car) * wet * style.grip,
        car.spec.brake * style.brake,
        Math.min(style.top, car.spec.topSpeed * 1.1),
      );
      if (fresh) {
        this.hint = -1;
        this.tap = this.hold = 0;
      }
    }
    const info = this.info!;

    // Where we are, searched just around where we were so courses that cross themselves don't confuse it.
    if (this.hint >= 0) {
      this.stretch.from = this.s - 40;
      this.stretch.span = 220;
      projectOn(route, car.x, car.z, this.hint, this.proj, this.stretch);
    }
    if (this.hint < 0 || this.proj.d2 > 45 * 45) {
      // A lap starts where it ends: the first fix prefers the opening stretch.
      this.everywhere.from = -40;
      this.everywhere.span = sim.run && this.hint < 0 ? 260 : Infinity;
      projectOn(route, car.x, car.z, -1, this.proj, this.everywhere);
      if (this.proj.d2 > 45 * 45) {
        this.everywhere.span = Infinity;
        projectOn(route, car.x, car.z, -1, this.proj, this.everywhere);
      }
      this.lane = this.offset = this.proj.lateral;
    }
    this.hint = this.proj.i;
    this.s = this.proj.s;
    const s = this.s;

    const i = sampleRoute(route, s + 6 + v * 0.45, this.pose);
    const width = route.width[i]!;
    const half = Math.max(0, width / 2 - car.spec.hx - 0.5);
    // Keep a touch right of centre so oncoming traffic is not the default. A drag strip: hold your lane.
    const line = style === DRAG ? this.lane : info.line[i]! + Math.min(1.6, half * 0.3);
    const clear = this.pickLane(sim, route, style.careful, clamp(line, -half, half), half);
    this.offset = damp(this.offset, clear, 5, dt);
    const off = clamp(this.offset, -half, half);
    sampleRoute(route, s + 6 + v * 0.45, this.pose);
    const h = this.pose.h;
    const tx = this.pose.x - Math.cos(h) * off;
    const tz = this.pose.z + Math.sin(h) * off;

    this.mistakeIn -= dt;
    if (this.mistakeIn <= 0) {
      this.mistakeIn = range(this.random, 9, 20);
      this.mistake = range(this.random, 0.4, 1);
    }
    this.mistake = Math.max(0, this.mistake - dt);

    const j = sampleRoute(route, s + v * 0.22 + 3, this.pose);
    let vt = this.profile[j]!;
    // Drifting wants speed, but a junction corner is still a junction corner.
    if (vt > 17) vt = Math.max(vt, style.floor);
    vt = Math.min(vt, maxSpeed);
    if (this.mistake > 0 && !style.careful) vt *= 1.08;
    vt = Math.min(vt, this.limit);
    drive(car, tx, tz, vt, out);

    if (style.drift) this.slide(route, v, width, dt, car, out);
    else if (style.nitro) {
      const ahead = this.profile[sampleRoute(route, s + 40 + v, this.pose)]!;
      const open = ahead > v + 4 && Math.abs(out.steer) < 0.4 && !car.drifting && vt > v + 1;
      out.nitro = open && v > 14 && car.nitro > (car.nitroOn ? 0.02 : 0.2);
    }
    return vt;
  }

  /**
   * Cars in the way, measured along the road so bends don't hide them: picks the lateral position that
   * stays clear longest without straying from the line, and notes the car it would still run into.
   */
  private pickLane(sim: SimWorld, route: Route, careful: boolean, line: number, half: number): number {
    const car = sim.player.car;
    const v = Math.max(0, car.speed);
    const seen = this.obstacles;
    let n = 0;
    // Eyes further up the road the faster it goes: a flat 110 m is one second at full speed.
    const reach = 110 + v * 1.2;
    this.stretch.from = this.s - 8;
    this.stretch.span = reach + 20;
    for (const a of sim.agents) {
      if (!a.alive || a === sim.player) continue;
      const o = a.car;
      if ((o.x - car.x) ** 2 + (o.z - car.z) ** 2 > reach * reach || Math.abs(o.y - car.y) > 3) continue;
      projectOn(route, o.x, o.z, this.hint, this.other, this.stretch);
      if (this.other.d2 > 14 * 14) continue;
      let ds = this.other.s - this.s;
      if (route.closed && ds < -route.length / 2) ds += route.length;
      if (ds < -6 || ds > reach) continue;
      sampleRoute(route, this.other.s, this.pose);
      const slot = seen[n] ?? (seen[n] = { ds: 0, lat: 0, along: 0, need: 0 });
      slot.ds = ds;
      slot.lat = this.other.lateral;
      slot.along = o.vx * Math.sin(this.pose.h) + o.vz * Math.cos(this.pose.h);
      slot.need = car.spec.hx + o.spec.hx + (careful ? 1 : 0.5);
      n++;
    }
    const horizon = careful ? 4 : 3;
    const here = this.proj.lateral;
    let best = line;
    let cost = Infinity;
    for (let k = -1; k <= 8; k++) {
      const c = k < 0 ? line : -half + (half * 2 * k) / 8;
      let value = Math.abs(c - line) * 0.4 + Math.abs(c - here) * 0.2;
      for (let i = 0; i < n; i++) {
        const o = seen[i]!;
        // Alongside: don't swerve through them.
        if (o.ds < 6) {
          if ((o.lat - here) * (o.lat - c) < 0 || Math.abs(o.lat - c) < o.need) value += 40;
          continue;
        }
        if (Math.abs(o.lat - c) >= o.need) continue;
        const closing = v - o.along;
        if (closing < 0.5 && o.ds > 12) continue;
        const t = Math.max(0, o.ds - 6) / Math.max(closing, 0.5);
        if (t < horizon) value += (horizon - t) * 12;
      }
      if (value < cost) {
        cost = value;
        best = c;
      }
    }
    // Still behind something in the lane picked, or not out of its way yet: brake in time.
    this.limit = Infinity;
    const decel = car.spec.brake * (careful ? 0.3 : 0.55);
    for (let i = 0; i < n; i++) {
      const o = seen[i]!;
      if (o.ds < 5) continue;
      const soon = o.ds - 6 < (v - o.along) * 0.8;
      if (Math.abs(o.lat - best) >= o.need && !(soon && Math.abs(o.lat - here) < o.need - 0.4)) continue;
      const room = Math.max(0, o.ds - (careful ? 10 : 7));
      this.limit = Math.min(this.limit, Math.max(5, o.along + Math.sqrt(2 * decel * room)));
    }
    return best;
  }

  /** Drift events: a handbrake tap into bends that really turn, and weaving where the road is wide. */
  private slide(route: Route, v: number, width: number, dt: number, car: CarState, out: CarInput): void {
    const info = this.info!;
    const s = this.s;
    this.driftCool -= dt;
    this.hold -= dt;
    if (this.tap <= 0 && this.driftCool <= 0 && v > 17.5 && this.proj.d2 < 20 * 20) {
      // Positive curvature bends left, so the steering sign is the other way round.
      const k = info.curve[sampleRoute(route, s + 12, this.pose)]!;
      let turn = 0;
      for (let d = 4; d <= 40; d += 6) turn += info.curve[sampleRoute(route, s + d, this.pose)]! * 6;
      // Narrow streets only forgive a slide that is going round a real corner.
      const open = width >= 12.5;
      if (
        Math.abs(turn) > (open ? 0.25 : 0.8) &&
        Math.sign(k) === Math.sign(turn) &&
        Math.abs(out.steer) > (open ? 0.08 : 0.3)
      ) {
        this.flick = -Math.sign(k);
        this.tap = 0.2;
        this.hold = 0.25;
        this.after = 0.35;
        this.driftCool = 1.1;
      } else if (open && s < route.length - 60 && this.settled(car, route, width)) {
        this.flick = this.proj.lateral > 0 ? -1 : 1;
        this.tap = 0.12;
        this.hold = 0.25;
        this.after = -0.7;
        this.driftCool = 2.4;
      }
    }
    if (this.tap > 0) {
      this.tap -= dt;
      out.handbrake = true;
      out.steer = this.flick * 0.8;
    } else if (this.hold > 0) out.steer = this.flick * this.after;
    else if (car.drifting) {
      // Steer the direction of travel back down the road; full opposite lock once the slide is no longer needed.
      const dir = car.slip >= 0 ? 1 : -1;
      sampleRoute(route, s + 8 + v * 0.6, this.pose);
      const to = Math.atan2(this.pose.x - car.x, this.pose.z - car.z);
      const need = -wrapAngle(to - car.heading - car.slip) * dir;
      out.steer = need < 0.1 ? -dir : clamp((need - 0.03) * 5, 0, 1) * dir;
    } else return;
    out.throttle = 1;
    out.brake = 0;
  }

  /** Near the middle of a long straight and pointing down it: safe to throw the tail out. */
  private settled(car: CarState, route: Route, width: number): boolean {
    if (Math.abs(this.proj.lateral) > width * 0.22) return false;
    for (let d = 0; d <= 100; d += 10)
      if (Math.abs(this.info!.curve[sampleRoute(route, this.s + d, this.pose)]!) > 0.004) return false;
    sampleRoute(route, this.s + 25, this.pose);
    return Math.abs(wrapAngle(car.heading - this.pose.h)) < 0.08;
  }

  /** A far junction to drive to, preferring straight ahead and, when hunted, away from the threat. */
  private pickRoute(x: number, z: number, heading: number, threat: { x: number; z: number } | null): Route | null {
    const nodes = this.world.nodes;
    let best = null;
    let score = -Infinity;
    for (let i = 0; i < 80; i++) {
      const n = nodes[Math.floor(this.random() * nodes.length)]!;
      const d = Math.hypot(n.x - x, n.z - z);
      if (d < 350 || d > 900) continue;
      const forward = ((n.x - x) * Math.sin(heading) + (n.z - z) * Math.cos(heading)) / d;
      let value = forward * 300 + this.random() * 100;
      if (threat) value += Math.hypot(n.x - threat.x, n.z - threat.z);
      if (value > score) {
        score = value;
        best = n;
      }
    }
    if (!best) return null;
    return this.world.route(
      [
        { x, z },
        { x: best.x, z: best.z },
      ],
      false,
    );
  }
}

/** Distance along the route of the closest sample. */
export function project(r: Route, x: number, z: number): number {
  let best = Infinity;
  let s = 0;
  for (let i = 0; i < r.cum.length; i++) {
    const d = (r.pts[i * 3]! - x) ** 2 + (r.pts[i * 3 + 2]! - z) ** 2;
    if (d < best) {
      best = d;
      s = r.cum[i]!;
    }
  }
  return s;
}
