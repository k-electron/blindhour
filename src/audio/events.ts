/** Turns SimEvents into one-shots. */
import type { AudioFrame } from '../contracts/render';
import type { Impact, SimEvent } from '../contracts/sim';
import type { PropKind } from '../contracts/world';
import type { Graph } from './graph';
import type { PlayerAudio } from './player';

const PROP_SOUND: Record<PropKind, [name: string, volume: number]> = {
  cone: ['cone', 0.8],
  barrier: ['hitLight', 0.9],
  crate: ['wood', 0.9],
  bench: ['wood', 0.8],
  fence: ['fence', 0.9],
  lamp: ['pole', 0.9],
  signal: ['pole', 0.9],
  gantry: ['pole', 1],
  bollard: ['pole', 0.55],
  hydrant: ['hydrant', 0.9],
  billboard: ['glass', 1],
  neon: ['glass', 0.9],
  busstop: ['glass', 1],
  tree: ['wood', 1],
  palm: ['wood', 1],
  pine: ['wood', 1],
  rock: ['wall', 0.9],
  crane: ['pole', 1],
};

export class EventAudio {
  private graph: Graph;
  private player: PlayerAudio;
  /** Music is held down until this context time. */
  duckUntil = 0;

  constructor(graph: Graph, player: PlayerAudio) {
    this.graph = graph;
    this.player = player;
  }

  private attenuate(f: AudioFrame, x: number, z: number): number {
    const d = Math.hypot(x - f.listener.x, z - f.listener.z);
    return 1 / (1 + (d / 22) ** 1.6);
  }

  private pan(f: AudioFrame, x: number, z: number): number {
    const dx = x - f.listener.x;
    const dz = z - f.listener.z;
    const d = Math.hypot(dx, dz);
    if (d < 1) return 0;
    return ((-dx * Math.cos(f.listener.heading) + dz * Math.sin(f.listener.heading)) / d) * 0.8;
  }

  private duck(seconds: number): void {
    this.duckUntil = Math.max(this.duckUntil, this.graph.ctx.currentTime + seconds);
  }

  private stinger(name: string, volume: number, hold: number): void {
    this.graph.play(name, volume, 0, 1, 'ui', 0.3);
    this.duck(hold);
  }

  private impact(f: AudioFrame, hit: Impact): void {
    const g = this.graph;
    const mine = hit.a === f.player.id || hit.b === f.player.id;
    const att = mine ? 1 : this.attenuate(f, hit.x, hit.z) * 0.8;
    const pan = this.pan(f, hit.x, hit.z) * (mine ? 0.5 : 1);
    const force = Math.abs(hit.force);
    const vary = 0.9 + Math.random() * 0.2;
    if (hit.kind === 'land') {
      if (mine) g.play('land', Math.min(1.3, 0.3 + force / 10), 0, vary, 'sfx', 0.35);
      return;
    }
    if (hit.kind === 'prop') {
      const prop = f.sim.world.props[hit.propIndex];
      const sound = prop ? PROP_SOUND[prop.kind] : undefined;
      const [name, vol] = sound ?? ['hitLight', 0.7];
      g.play(name, vol * att * Math.min(1, 0.4 + force / 20), pan, vary, 'sfx', 0.07);
      return;
    }
    if (hit.kind === 'wall') {
      if (mine) this.player.onScrape(0.25 + Math.min(0.75, Math.abs(f.player.speed) / 45));
      if (force > 14) {
        g.play('wall', att, pan, vary, 'sfx', 0.18);
        g.play('hitHeavy', att * 0.8, pan, vary, 'sfx', 0.18);
        if (mine) this.duck(0.5);
      } else if (force > 5) {
        g.play('wall', att * Math.min(1, force / 12), pan, vary, 'sfx', 0.18);
      } else if (force > 1.5) {
        g.play('hitLight', att * 0.35, pan, vary, 'sfx', 0.2);
      }
      return;
    }
    if (force > 11) {
      g.play('hitHeavy', att * Math.min(1.2, force / 18), pan, vary, 'sfx', 0.12);
      g.play('crunch', att * 0.7, pan, vary, 'sfx', 0.2);
      if (mine) this.duck(0.5);
    } else if (force > 1) {
      g.play('hitLight', att * Math.min(1, 0.25 + force / 11), pan, vary, 'sfx', 0.09);
    }
    if (mine && force > 4) this.horn(f, hit.a === f.player.id ? hit.b : hit.a, 0.7);
  }

  private horn(f: AudioFrame, id: number, chance: number): void {
    const agents = f.sim.agents;
    for (let i = 1; i < agents.length; i++) {
      const a = agents[i];
      if (a.car.id !== id || a.kind !== 'traffic') continue;
      if (Math.random() < chance) {
        this.graph.play(
          Math.random() < 0.5 ? 'hornA' : 'hornB',
          0.55 * this.attenuate(f, a.car.x, a.car.z) + 0.1,
          this.pan(f, a.car.x, a.car.z),
          0.9 + Math.random() * 0.2,
          'sfx',
          1,
        );
      }
      return;
    }
  }

  handle(f: AudioFrame, e: SimEvent): void {
    const g = this.graph;
    switch (e.t) {
      case 'impact':
        this.impact(f, e.impact);
        break;
      case 'nearmiss': {
        let pan = 0;
        const agents = f.sim.agents;
        for (let i = 1; i < agents.length; i++) {
          if (agents[i].car.id === e.agent) pan = this.pan(f, agents[i].car.x, agents[i].car.z);
        }
        g.play('whoosh', 0.45 + Math.min(0.5, Math.abs(f.player.speed) / 110), pan, 0.85 + Math.random() * 0.3);
        this.horn(f, e.agent, 0.45);
        break;
      }
      case 'gear':
        if (e.agent === f.player.id) this.player.onGear(e.gear);
        break;
      case 'nitro':
        if (e.on && e.agent === f.player.id) g.play('nitroStart', 0.7, 0, 1, 'sfx', 0.25);
        break;
      case 'jump':
        // The landing impact normally covers this; the shared gap keeps them from doubling.
        g.play('land', 0.45, 0, 1, 'sfx', 0.4);
        break;
      case 'spike':
        for (const a of f.sim.agents) {
          if (a.car.id !== e.agent) continue;
          g.play('spike', this.attenuate(f, a.car.x, a.car.z), this.pan(f, a.car.x, a.car.z));
        }
        break;
      case 'breaker': {
        for (const b of f.sim.world.breakers) {
          if (b.id !== e.id) continue;
          const att = Math.min(1, this.attenuate(f, b.x, b.z) * 2.5);
          g.play('breaker', att * 1.3, this.pan(f, b.x, b.z), 1, 'sfx', 0.5);
          this.duck(1.6);
        }
        break;
      }
      case 'countdown':
        if (e.n > 0) g.play('count', 0.8, 0, 1, 'ui', 0.2);
        else this.stinger('go', 0.85, 0.5);
        break;
      case 'checkpoint':
        g.play('checkpoint', 0.7, 0, 1, 'ui', 0.2);
        break;
      case 'lap':
        g.play('lap', 0.75, 0, 1, 'ui', 0.3);
        break;
      case 'position':
        g.play(e.to < e.from ? 'posUp' : 'posDown', 0.6, 0, 1, 'ui', 0.4);
        break;
      case 'eliminated':
        g.play('posDown', 0.8, 0, 0.75, 'ui', 0.3);
        break;
      case 'event-end':
        this.stinger(e.result.won ? 'win' : 'lose', 0.85, 2.6);
        break;
      case 'pursuit-start':
        this.stinger('alarm', 0.8, 1.2);
        break;
      case 'heat':
        if (e.level > 1) this.stinger('alarm', 0.55, 0.8);
        break;
      case 'cop-wrecked': {
        const a = f.sim.agents.find((x) => x.car.id === e.agent);
        const att = a ? this.attenuate(f, a.car.x, a.car.z) : 0.5;
        g.play('crunch', Math.min(1, 0.3 + att), a ? this.pan(f, a.car.x, a.car.z) : 0);
        g.play('tick', 0.7, 0, 0.8, 'ui', 0.2);
        break;
      }
      case 'roadblock':
      case 'radio':
        g.play('squelch', 0.8, 0, 1, 'ui', 0.25);
        break;
      case 'escaped':
        this.stinger('escaped', 0.9, 2.4);
        break;
      case 'busted':
        this.stinger('busted', 1, 2.8);
        break;
      case 'poi':
        g.play('discover', 0.7, 0, 1, 'ui', 0.5);
        break;
      case 'speedcam':
        g.play('shutter', 0.8, 0, 1, 'ui', 0.5);
        break;
      case 'drift-end':
        if (e.points >= 500) g.play('tick', 0.6, 0, 1 + Math.min(0.5, e.points / 20000), 'ui', 0.3);
        break;
    }
  }
}
