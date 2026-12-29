/** Other cars: up to six engine voices, three sirens and the police helicopter. */

import { carById } from '../content/cars';
import type { AudioFrame } from '../contracts/render';
import type { Agent } from '../contracts/sim';
import { type Graph, Loop, Smooth } from './graph';

const ENGINES = 6;
const SIRENS = 3;
const RANGE = 95;
const SIREN_RANGE = 260;
/** Lower than the real speed of sound, so doppler reads at street-racing speeds. */
const SOUND = 250;
const NPC_RPM = 3600;

interface Nearest {
  agents: Array<Agent | null>;
  dist: Float64Array;
}

const nearest = (n: number): Nearest => ({
  agents: new Array<Agent | null>(n).fill(null),
  dist: new Float64Array(n),
});

function insert(list: Nearest, agent: Agent, d: number): void {
  const n = list.agents.length;
  let i = n - 1;
  if (list.agents[i] && list.dist[i] <= d) return;
  while (i > 0 && (!list.agents[i - 1] || list.dist[i - 1] > d)) {
    list.agents[i] = list.agents[i - 1];
    list.dist[i] = list.dist[i - 1];
    i--;
  }
  list.agents[i] = agent;
  list.dist[i] = d;
}

interface EngineVoice {
  id: number;
  source: AudioBufferSourceNode | null;
  filter: BiquadFilterNode;
  gain: GainNode;
  pan: StereoPannerNode;
  level: Smooth;
  panS: Smooth;
  cut: Smooth;
  rate: Smooth | null;
}

interface SirenVoice {
  id: number;
  level: Smooth;
  panS: Smooth;
  detune: Smooth;
  lfo: OscillatorNode;
  depth: GainNode;
  osc: OscillatorNode;
  yelp: boolean;
}

export class TrafficAudio {
  private graph: Graph;
  private engines: EngineVoice[] = [];
  private sirens: SirenVoice[] | null = null;
  private near = nearest(ENGINES);
  private cops = nearest(SIRENS);
  private voices = new Map<string, string>();
  private heli: Loop;
  private heliPan: StereoPannerNode;
  private heliPanS: Smooth;
  private time = 0;

  constructor(graph: Graph) {
    this.graph = graph;
    const ctx = graph.ctx;
    for (let i = 0; i < ENGINES; i++) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const pan = ctx.createStereoPanner();
      filter.connect(gain);
      gain.connect(pan);
      pan.connect(graph.engine);
      this.engines.push({
        id: -1,
        source: null,
        filter,
        gain,
        pan,
        level: new Smooth(gain.gain, 0.08),
        panS: new Smooth(pan.pan, 0.05),
        cut: new Smooth(filter.frequency, 0.1),
        rate: null,
      });
    }
    this.heliPan = ctx.createStereoPanner();
    this.heliPan.connect(graph.sfx);
    this.heliPanS = new Smooth(this.heliPan.pan, 0.2);
    this.heli = new Loop(ctx, graph.bank, 'heli', this.heliPan, 0.7);
  }

  /** Which synthesized loop suits this car. */
  private npcName(agent: Agent): string {
    let name = this.voices.get(agent.model);
    if (!name) {
      let character = 'i4';
      try {
        const def = carById(agent.model);
        character = def.engine.character;
        if (def.spec.mass > 4000) character = 'i6';
      } catch {
        if (agent.kind !== 'traffic') character = 'v8';
      }
      if (character === 'flat6' || character === 'rotary') character = 'i4';
      if (character === 'v12') character = 'v10';
      name = `npc_${character}`;
      this.voices.set(agent.model, name);
    }
    return name;
  }

  update(f: AudioFrame): void {
    const ctx = this.graph.ctx;
    const now = ctx.currentTime;
    const lx = f.listener.x;
    const lz = f.listener.z;
    const rightX = -Math.cos(f.listener.heading);
    const rightZ = Math.sin(f.listener.heading);
    this.time += f.dt;

    const near = this.near;
    const cops = this.cops;
    for (let i = 0; i < ENGINES; i++) near.agents[i] = null;
    for (let i = 0; i < SIRENS; i++) cops.agents[i] = null;
    const agents = f.sim.agents;
    for (let i = 1; i < agents.length; i++) {
      const a = agents[i];
      if (!a.alive) continue;
      const d = Math.hypot(a.car.x - lx, a.car.z - lz);
      if (d < RANGE) insert(near, a, d);
      if (a.siren && d < SIREN_RANGE) insert(cops, a, d);
    }

    // Release voices whose car left the list, then give free voices to newcomers.
    const engines = this.engines;
    for (let v = 0; v < ENGINES; v++) {
      const voice = engines[v];
      if (voice.id < 0) continue;
      let keep = false;
      for (let i = 0; i < ENGINES; i++) if (near.agents[i]?.car.id === voice.id) keep = true;
      if (!keep) {
        voice.id = -1;
        voice.level.set(0, now);
      }
    }
    for (let i = 0; i < ENGINES; i++) {
      const a = near.agents[i];
      if (!a) continue;
      let voice: EngineVoice | null = null;
      for (let v = 0; v < ENGINES; v++) if (engines[v].id === a.car.id) voice = engines[v];
      if (!voice) {
        const buffer = this.graph.bank.get(this.npcName(a));
        if (!buffer) continue;
        for (let v = 0; v < ENGINES; v++) if (engines[v].id < 0) voice = engines[v];
        if (!voice) continue;
        voice.id = a.car.id;
        voice.source?.stop(now + 0.05);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.loop = true;
        src.connect(voice.filter);
        src.start(0, Math.random() * buffer.duration);
        voice.source = src;
        voice.rate = new Smooth(src.playbackRate, 0.06);
      }
      const car = a.car;
      const d = near.dist[i];
      const dx = (car.x - lx) / (d || 1);
      const dz = (car.z - lz) / (d || 1);
      const doppler = this.doppler(f, a, dx, dz);
      const rpm = Math.min(2.4, Math.max(0.28, car.rpm / NPC_RPM));
      voice.rate?.set(rpm * doppler, now);
      const fade = 1 - d / RANGE;
      voice.level.set((0.55 / (1 + (d / 11) ** 1.3)) * Math.min(1, fade * 3) * (0.6 + 0.4 * car.throttle), now);
      voice.panS.set((dx * rightX + dz * rightZ) * 0.85, now);
      voice.cut.set(700 + 9000 / (1 + d / 14), now);
    }

    this.updateSirens(f, rightX, rightZ, now);

    const p = f.sim.pursuit;
    const air = p.heat >= 4 && (p.phase === 'chase' || p.phase === 'search');
    this.heli.set(air ? 0.3 + 0.1 * Math.sin(this.time * 0.7) : 0, 1, now);
    this.heliPanS.set(Math.sin(this.time * 0.23) * 0.7, now);
  }

  private doppler(f: AudioFrame, a: Agent, dx: number, dz: number): number {
    const listener = f.player.vx * dx + f.player.vz * dz;
    const source = a.car.vx * dx + a.car.vz * dz;
    return Math.min(1.45, Math.max(0.7, (SOUND + listener) / (SOUND + source)));
  }

  private buildSirens(): SirenVoice[] {
    const ctx = this.graph.ctx;
    const list: SirenVoice[] = [];
    for (let i = 0; i < SIRENS; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 960;
      const lfo = ctx.createOscillator();
      lfo.type = 'triangle';
      lfo.frequency.value = 0.27 + i * 0.023;
      const depth = ctx.createGain();
      depth.gain.value = 370;
      lfo.connect(depth);
      depth.connect(osc.frequency);
      const horn = ctx.createBiquadFilter();
      horn.type = 'bandpass';
      horn.frequency.value = 1300;
      horn.Q.value = 1.1;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const pan = ctx.createStereoPanner();
      osc.connect(horn);
      horn.connect(gain);
      gain.connect(pan);
      pan.connect(this.graph.sfx);
      osc.start();
      lfo.start();
      list.push({
        id: -1,
        level: new Smooth(gain.gain, 0.1),
        panS: new Smooth(pan.pan, 0.05),
        detune: new Smooth(osc.detune, 0.06),
        lfo,
        depth,
        osc,
        yelp: false,
      });
    }
    return list;
  }

  private updateSirens(f: AudioFrame, rightX: number, rightZ: number, now: number): void {
    const cops = this.cops;
    if (!this.sirens) {
      if (!cops.agents[0]) return;
      this.sirens = this.buildSirens();
    }
    const sirens = this.sirens;
    for (let v = 0; v < SIRENS; v++) {
      const voice = sirens[v];
      // Voices are bound by rank: nearest cop first. Levels are smoothed, so swaps are soft.
      const a = cops.agents[v];
      if (!a) {
        voice.level.set(0, now);
        voice.id = -1;
        continue;
      }
      const d = cops.dist[v];
      const dx = (a.car.x - f.listener.x) / (d || 1);
      const dz = (a.car.z - f.listener.z) / (d || 1);
      const yelp = voice.yelp ? d < 55 : d < 35;
      if (yelp !== voice.yelp || voice.id !== a.car.id) {
        voice.yelp = yelp;
        voice.id = a.car.id;
        voice.lfo.frequency.setTargetAtTime(yelp ? 3.4 + v * 0.3 : 0.27 + v * 0.023, now, 0.05);
      }
      voice.detune.set(1200 * Math.log2(this.doppler(f, a, dx, dz)), now);
      const fade = Math.min(1, (1 - d / SIREN_RANGE) * 2.5);
      voice.level.set((0.2 / (1 + d / 45)) * fade * (v === 0 ? 1 : 0.6), now);
      voice.panS.set((dx * rightX + dz * rightZ) * 0.8, now);
    }
  }
}
