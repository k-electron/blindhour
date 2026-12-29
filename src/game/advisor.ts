/**
 * Bash on the radio: walks a newcomer through the basics, then watches how they drive
 * and offers one relevant tip at a time.
 */
import { CARS, carById, upgradePrice } from '../content/cars';
import type { SaveGame, Tip } from '../contracts/game';
import { UPGRADE_SLOTS } from '../contracts/game';
import type { CarInput, SimEvent, SimWorld } from '../contracts/sim';

export interface TutorialStep {
  id: string;
  text: string;
  touchText: string;
  padText: string;
  goal: string;
}

interface Hooks {
  /** Returns true if the tip was shown. */
  tip(t: Tip): boolean;
  step(index: number): void;
}

const TIP_GAP = 45;

export class Advisor {
  private step = -1;
  /** Goals already met, even out of order: those lessons are not taught afterwards. */
  private readonly done = new Set<string>();
  private hold = 0;
  private since = TIP_GAP - 15;
  private clock = 0;
  private readonly flags = new Set<string>();
  private walls = 0;
  private idle = 0;
  private stuck = 0;
  private off = 0;
  private full = 0;
  private wrong = 0;
  private lastDrift = 0;
  private readonly tips: Tip[];
  private readonly steps: TutorialStep[];
  private readonly hooks: Hooks;

  constructor(tips: Tip[], steps: TutorialStep[], hooks: Hooks) {
    this.tips = [...tips].sort((a, b) => b.priority - a.priority);
    this.steps = steps;
    this.hooks = hooks;
  }

  begin(step: number): void {
    this.done.clear();
    this.step = step;
    this.hold = 0;
    this.hooks.step(step);
  }

  private pass(goal: string): void {
    this.done.add(goal);
    if (this.steps[this.step]?.goal !== goal) return;
    let next = this.step + 1;
    while (next < this.steps.length && this.done.has(this.steps[next]!.goal)) next++;
    this.step = next >= this.steps.length ? -1 : next;
    this.hold = 0;
    this.hooks.step(this.step);
  }

  onGps(): void {
    this.flags.add('used-map');
    this.pass('gps');
  }
  onGarage(): void {
    this.pass('bank');
  }

  onEvent(e: SimEvent): void {
    if (e.t === 'impact' && e.impact.kind === 'wall' && (e.impact.a === 0 || e.impact.b === 0) && e.impact.force > 5)
      this.walls += 1;
    else if (e.t === 'drift-end') {
      this.lastDrift = this.clock;
      if (e.time > 0.8) this.pass('drift');
    } else if (e.t === 'nitro' && e.agent === 0 && e.on) {
      this.full = 0;
      this.pass('nitro');
    } else if (e.t === 'event-end') {
      // Whoever finished an event has found their way around.
      this.pass('gps');
      this.pass('event');
    } else if (e.t === 'escaped') this.pass('escape');
    else if (e.t === 'busted') this.flags.add('busted-once');
    else if (e.t === 'spike' && e.agent === 0) this.flags.add('spiked');
    else if (e.t === 'poi') this.flags.add('found-shard');
  }

  update(dt: number, sim: SimWorld, save: SaveGame, input: CarInput, _gps: boolean, talking: boolean): void {
    this.clock += dt;
    this.since += dt;
    const car = sim.player.car;
    const v = Math.abs(car.speed);

    const goal = this.steps[this.step]?.goal;
    if (goal === 'throttle') this.hold += v > 12 ? dt : 0;
    else if (goal === 'steer') this.hold += v > 8 && Math.abs(input.steer) > 0.4 ? dt : 0;
    else if (goal === 'brake') this.hold += v > 6 && input.brake > 0.4 ? dt : 0;
    if ((goal === 'throttle' || goal === 'steer') && this.hold > 1) this.pass(goal);
    if (goal === 'brake' && this.hold > 0.5) this.pass(goal);

    this.walls = Math.max(0, this.walls - dt / 12);
    this.idle = v < 1 && input.throttle < 0.1 ? this.idle + dt : 0;
    this.stuck = v < 1.5 && input.throttle > 0.5 ? this.stuck + dt : 0;
    this.off = car.onRoad ? 0 : this.off + dt;
    this.full = car.nitro > 0.98 ? this.full + dt : 0;
    this.wrong = sim.run?.wrongWay ? this.wrong + dt : 0;

    // The first few lessons speak for themselves: no tips on top of them.
    if (talking || this.since < TIP_GAP || (this.step >= 0 && this.step < 4)) return;
    for (const t of this.tips) {
      if (save.discoveredTips.includes(t.id) || !this.check(t.when, sim, save)) continue;
      if (this.hooks.tip(t)) {
        this.since = 0;
        return;
      }
    }
  }

  private check(when: string, sim: SimWorld, save: SaveGame): boolean {
    const p = sim.pursuit;
    const heat = p.phase === 'chase' ? Math.floor(p.heat) : 0;
    const free = !sim.run && p.phase === 'none';
    switch (when) {
      case 'idle':
        return this.idle > 14;
      case 'stuck':
        return this.stuck > 3;
      case 'hits-walls':
        return this.walls > 3;
      case 'never-drifts':
        return this.clock - this.lastDrift > 240 && save.playTime > 300;
      case 'nitro-full-unused':
        return this.full > 40;
      case 'wrong-way':
        return this.wrong > 3;
      case 'off-road':
        return this.off > 6;
      case 'first-rain':
        return sim.wetness < 0.9 && save.playTime > 120;
      case 'heat-2':
      case 'heat-3':
      case 'heat-4':
      case 'heat-5':
        return heat >= Number(when.slice(5));
      case 'searching':
        return p.phase === 'search';
      case 'near-breaker':
        return (
          p.phase === 'chase' &&
          sim.world.breakers.some((b) => (b.x - sim.player.car.x) ** 2 + (b.z - sim.player.car.z) ** 2 < 180 ** 2)
        );
      case 'high-night-rep':
        return save.nightRep > 600 + save.level * 150;
      case 'lost-event-twice':
        return Object.entries(save.stats).some(([k, n]) => k.startsWith('lost:') && n >= 2);
      case 'car-too-slow':
        return free && save.chapter >= 3 && this.active(save).cls === 'D';
      case 'cash-for-upgrade':
        return free && this.canUpgrade(save);
      case 'cash-for-car':
        return (
          free &&
          CARS.some(
            (c) =>
              !c.storyOnly &&
              c.price <= save.cash &&
              c.unlockLevel <= save.level &&
              !save.cars.some((o) => o.carId === c.id),
          )
        );
      case 'first-dusk':
        return save.timeOfDay === 'dusk';
      case 'boss-ready':
        return free && this.flags.has('boss-ready');
      case 'never-map':
        return !this.flags.has('used-map') && save.playTime > 420;
      case 'long-session':
        return this.clock > 5400;
      default:
        return this.flags.has(when);
    }
  }

  setFlag(name: string, on: boolean): void {
    if (on) this.flags.add(name);
    else this.flags.delete(name);
  }

  private active(save: SaveGame) {
    return carById(save.cars[save.activeCar]?.carId ?? 'wick-coupe');
  }
  private canUpgrade(save: SaveGame): boolean {
    const own = save.cars[save.activeCar];
    if (!own) return false;
    const def = this.active(save);
    return UPGRADE_SLOTS.some((s) => own.upgrades[s] < 4 && upgradePrice(def, s, own.upgrades[s] + 1) <= save.cash);
  }
}
