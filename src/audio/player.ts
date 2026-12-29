/** The player's own car (engine, tyres, nitro, scrape) and the air around it. */
import type { AudioFrame } from '../contracts/render';
import type { DistrictId, RoadHit } from '../contracts/world';
import { smoothstep } from '../core/math';
import engineUrl from './engine.worklet?worker&url';
import type { EngineCharacter } from './engine-dsp';
import { type Graph, Loop, Smooth } from './graph';

export class PlayerAudio {
  private graph: Graph;
  private node: AudioWorkletNode | null = null;
  private out: GainNode;
  private outLevel: Smooth;
  private rpm: Smooth | null = null;
  private load: Smooth | null = null;
  private idle: Smooth | null = null;
  private redline: Smooth | null = null;
  private turbo: Smooth | null = null;
  private character = '';
  private gear = 0;

  private squeal: Loop;
  private roll: Loop;
  private wet: Loop;
  private dirt: Loop;
  private wind: Loop;
  private rain: Loop;
  private nitro: Loop;
  private scrape: Loop;
  private flat: Loop;
  private ambience: [Loop, Loop];
  private slot = 0;
  private district: DistrictId | null = null;
  private scrapeLevel = 0;
  private frames = 0;
  private tunnel = false;
  private tunnelLevel: Smooth;
  private hit: RoadHit = { edge: -1, s: 0, lateral: 0, dist: 0, x: 0, y: 0, z: 0, heading: 0 };

  constructor(graph: Graph) {
    this.graph = graph;
    const ctx = graph.ctx;
    this.out = ctx.createGain();
    this.out.connect(graph.engine);
    this.outLevel = new Smooth(this.out.gain, 0.04);
    const loop = (name: string, tc?: number) => new Loop(ctx, graph.bank, name, graph.sfx, tc);
    this.squeal = loop('squeal', 0.045);
    this.roll = loop('roll');
    this.wet = loop('wet');
    this.dirt = loop('dirt');
    this.wind = loop('wind', 0.15);
    this.rain = loop('rain', 0.8);
    this.nitro = loop('nitro', 0.05);
    this.scrape = loop('scrape', 0.03);
    this.flat = loop('flat');
    this.ambience = [loop('crown', 1.2), loop('lantern', 1.2)];
    this.tunnelLevel = new Smooth(graph.tunnelSend.gain, 0.15);
    void this.startEngine();
  }

  private async startEngine(): Promise<void> {
    const ctx = this.graph.ctx;
    try {
      // The dev server adds a client import to `?worker` files that a worklet scope cannot run,
      // so in development load the module itself.
      const url = import.meta.env.DEV ? engineUrl.split('?')[0] : engineUrl;
      await ctx.audioWorklet.addModule(url);
      const node = new AudioWorkletNode(ctx, 'blindhour-engine', {
        numberOfInputs: 0,
        outputChannelCount: [2],
      });
      node.connect(this.out);
      const p = node.parameters as unknown as Map<string, AudioParam>;
      this.rpm = new Smooth(p.get('rpm') as AudioParam, 0.025);
      this.load = new Smooth(p.get('load') as AudioParam, 0.03);
      this.idle = new Smooth(p.get('idle') as AudioParam, 0.01);
      this.redline = new Smooth(p.get('redline') as AudioParam, 0.01);
      this.turbo = new Smooth(p.get('turbo') as AudioParam, 0.01);
      this.character = '';
      this.node = node;
    } catch (err) {
      console.warn('engine audio unavailable', err);
    }
  }

  get ready(): boolean {
    return this.node !== null;
  }

  onGear(gear: number): void {
    if (gear > 0 && this.gear > 0 && gear !== this.gear) {
      this.node?.port.postMessage({ type: 'shift', up: gear > this.gear });
    }
    this.gear = gear;
  }

  onScrape(level: number): void {
    this.scrapeLevel = Math.min(1, Math.max(this.scrapeLevel, level));
  }

  update(f: AudioFrame): void {
    const now = this.graph.ctx.currentTime;
    const car = f.player;
    const speed = Math.abs(car.speed);
    const air = car.airborne;
    const wetRoad = f.sim.wetness < 0.985;

    if (this.node) {
      const character = f.engine.character as EngineCharacter;
      if (character !== this.character) {
        this.character = character;
        this.node.port.postMessage({ type: 'character', character });
      }
      this.rpm?.set(car.rpm, now);
      this.load?.set(car.braking ? 0 : car.throttle, now);
      this.idle?.set(car.spec.idleRpm, now);
      this.redline?.set(car.spec.redline, now);
      this.turbo?.set(f.engine.turbo, now);
      this.outLevel.set(car.disabled > 0 ? 0.35 : 1, now);
    }
    this.gear = car.gear;

    const hard = car.surface === 'asphalt' || car.surface === 'concrete';
    const slip = Math.abs(car.slip);
    let skid = 0;
    if (!air && speed > 2) {
      skid = smoothstep(0.1, 0.42, slip);
      if (car.drifting) skid = Math.max(skid, 0.66);
      if (car.braking && speed > 20) skid = Math.max(skid, 0.25);
      skid *= smoothstep(2, 9, speed);
      // Wheelspin off the line.
      if (car.throttle > 0.9 && speed < 8 && car.gear === 1) skid = Math.max(skid, 0.3);
    }
    const ground = air ? 0 : 1;
    this.squeal.set(hard ? skid * (wetRoad ? 0.2 : 0.42) : 0, 0.82 + speed / 260 + slip * 0.22, now);
    this.roll.set(hard ? ground * Math.min(1, speed / 55) * 0.34 : 0, 0.65 + speed / 85, now);
    this.wet.set(wetRoad ? ground * (Math.min(1, speed / 50) * 0.3 + skid * 0.3) : 0, 0.8 + speed / 200, now);
    this.dirt.set(
      hard || car.surface === 'water' ? 0 : ground * (Math.min(1, speed / 28) * 0.45 + skid * 0.22),
      0.7 + speed / 100,
      now,
    );
    const rush = Math.min(1, speed / 90);
    this.wind.set(rush * rush * (air ? 0.7 : 0.55), 0.75 + speed / 140, now);
    this.rain.set(wetRoad ? 0.2 : 0, 1, now);
    this.nitro.set(car.nitroOn ? 0.55 : 0, 0.92 + speed / 320, now);
    this.scrapeLevel *= Math.exp(-f.dt * 8);
    this.scrape.set(this.scrapeLevel * 0.55, 0.75 + speed / 140, now);
    // Four slaps per buffer second, one per wheel revolution (~2.1 m).
    this.flat.set(
      car.spiked && speed > 2 ? Math.min(1, speed / 18) * 0.55 : 0,
      Math.min(3, Math.max(0.3, speed / 8.4)),
      now,
    );

    const world = f.sim.world;
    if (this.frames % 20 === 0) {
      const d = world.district(f.listener.x, f.listener.z);
      if (d !== this.district) {
        this.district = d;
        this.slot ^= 1;
        this.ambience[this.slot].use(d);
      }
    }
    // The city is masked by your own noise at speed.
    const cityLevel = 0.2 * (1 - 0.65 * Math.min(1, speed / 45));
    this.ambience[this.slot].set(cityLevel, 1, now);
    this.ambience[this.slot ^ 1].set(0, 1, now);

    if (this.frames % 8 === 0) {
      const hit = world.nearestRoad(car.x, car.z, car.y, 20, this.hit);
      const edge = hit ? world.edges[hit.edge] : undefined;
      this.tunnel = !!edge?.tunnel && !!hit && hit.dist < edge.width * 0.5 + 2;
    }
    this.tunnelLevel.set(this.tunnel ? 0.75 : 0, now);
    this.frames = (this.frames + 1) % 7200;
  }
}
