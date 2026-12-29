/** Bus layout, buffer bank, looping voices and the pooled one-shot channels. */
import type { Settings } from '../contracts/game';

export type Bus = 'sfx' | 'ui' | 'engine';

/** Perceptual slider law: square, so half travel sounds about half as loud. */
export const sliderGain = (v: number) => {
  const x = v > 0 ? Math.min(1, v) : 0;
  return x * x;
};

/** Ramp a parameter only when the target really moved, to keep automation timelines short. */
export class Smooth {
  private last = Number.NaN;
  private param: AudioParam;
  private tc: number;
  constructor(param: AudioParam, tc = 0.05) {
    this.param = param;
    this.tc = tc;
  }
  set(value: number, now: number): void {
    if (Math.abs(value - this.last) < 0.0015 * (1 + Math.abs(value))) return;
    this.last = value;
    this.param.setTargetAtTime(value, now, this.tc);
  }
}

export class Bank {
  private buffers = new Map<string, AudioBuffer>();
  private worker: Worker | null = null;

  load(ctx: AudioContext): void {
    if (this.worker) return;
    try {
      this.worker = new Worker(new URL('./synth.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      return;
    }
    this.worker.onmessage = (e: MessageEvent<{ name: string; sr: number; data: Float32Array }>) => {
      const { name, sr, data } = e.data;
      const buf = ctx.createBuffer(1, data.length, sr);
      buf.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
      this.buffers.set(name, buf);
    };
    this.worker.postMessage('go');
  }

  get(name: string): AudioBuffer | undefined {
    return this.buffers.get(name);
  }

  get size(): number {
    return this.buffers.size;
  }
}

/** A permanently running loop whose level and speed are steered each frame. */
export class Loop {
  readonly gain: GainNode;
  private source: AudioBufferSourceNode | null = null;
  private level: Smooth;
  private rate: Smooth | null = null;
  private ctx: AudioContext;
  private bank: Bank;
  private name: string;

  constructor(ctx: AudioContext, bank: Bank, name: string, out: AudioNode, tc = 0.06) {
    this.ctx = ctx;
    this.bank = bank;
    this.name = name;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(out);
    this.level = new Smooth(this.gain.gain, tc);
  }

  set(volume: number, playbackRate: number, now: number): void {
    if (!this.source) {
      if (volume <= 0.001) return;
      const buffer = this.bank.get(this.name);
      if (!buffer) return;
      this.source = this.ctx.createBufferSource();
      this.source.buffer = buffer;
      this.source.loop = true;
      this.source.connect(this.gain);
      this.source.start(0, Math.random() * buffer.duration);
      this.rate = new Smooth(this.source.playbackRate, 0.05);
    }
    this.level.set(volume, now);
    this.rate?.set(playbackRate, now);
  }

  /** Swap which buffer this loop plays (used by the ambience slots). */
  use(name: string): void {
    if (name === this.name) return;
    this.name = name;
    this.source?.stop();
    this.source = null;
  }
}

interface Channel {
  gain: GainNode;
  pan: StereoPannerNode;
  source: AudioBufferSourceNode | null;
  bus: Bus;
}

export class Graph {
  readonly ctx: AudioContext;
  readonly bank = new Bank();
  readonly master: GainNode;
  readonly music: GainNode;
  readonly musicDuck: GainNode;
  readonly musicFilter: BiquadFilterNode;
  readonly voice: GainNode;
  readonly ui: GainNode;
  /** Everything that belongs to the world goes through here and is muted when paused. */
  readonly world: GainNode;
  readonly sfx: GainNode;
  readonly engine: GainNode;
  readonly tunnelSend: GainNode;
  private channels: Channel[] = [];
  private next = 0;
  private lastShot = new Map<string, number>();

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -4;
    limiter.knee.value = 2;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.18;
    limiter.connect(ctx.destination);

    this.master = this.gainTo(limiter);
    this.musicDuck = this.gainTo(this.master);
    this.musicFilter = ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 20000;
    this.musicFilter.Q.value = 0.5;
    this.musicFilter.connect(this.musicDuck);
    this.music = this.gainTo(this.musicFilter);
    this.voice = this.gainTo(this.master);
    this.ui = this.gainTo(this.master);
    this.world = this.gainTo(this.master);
    this.sfx = this.gainTo(this.world);
    this.engine = this.gainTo(this.world);

    // Tunnel reverb: a send into a synthetic concrete-tube impulse.
    this.tunnelSend = ctx.createGain();
    this.tunnelSend.gain.value = 0;
    this.engine.connect(this.tunnelSend);
    this.sfx.connect(this.tunnelSend);
    const reverb = ctx.createConvolver();
    reverb.buffer = tunnelImpulse(ctx);
    this.tunnelSend.connect(reverb);
    reverb.connect(this.world);

    for (let i = 0; i < 20; i++) {
      const gain = ctx.createGain();
      const pan = ctx.createStereoPanner();
      gain.connect(pan);
      pan.connect(this.sfx);
      this.channels.push({ gain, pan, source: null, bus: 'sfx' });
    }
  }

  private gainTo(out: AudioNode): GainNode {
    const g = this.ctx.createGain();
    g.connect(out);
    return g;
  }

  applySettings(s: Settings): void {
    const t = this.ctx.currentTime;
    // Headroom so transients that slip past the limiter's attack do not clip.
    this.master.gain.setTargetAtTime(sliderGain(s.master) * 0.82, t, 0.03);
    this.music.gain.setTargetAtTime(sliderGain(s.music) * 0.82, t, 0.03);
    this.sfx.gain.setTargetAtTime(sliderGain(s.sfx), t, 0.03);
    this.engine.gain.setTargetAtTime(sliderGain(s.sfx) * 0.58, t, 0.03);
    this.ui.gain.setTargetAtTime(sliderGain(s.sfx) * 0.9, t, 0.03);
    this.voice.gain.setTargetAtTime(sliderGain(s.voice), t, 0.03);
  }

  /**
   * Play a one-shot on a pooled channel. `gap` suppresses retriggers of the same name,
   * so a wall scrape cannot machine-gun.
   */
  play(name: string, volume: number, pan = 0, rate = 1, bus: Bus = 'sfx', gap = 0.03): void {
    const buffer = this.bank.get(name);
    if (!buffer || !(volume > 0.004)) return;
    const now = this.ctx.currentTime;
    if (now - (this.lastShot.get(name) ?? -1) < gap) return;
    this.lastShot.set(name, now);
    const c = this.channels[this.next];
    this.next = (this.next + 1) % this.channels.length;
    c.source?.stop();
    if (c.bus !== bus) {
      c.pan.disconnect();
      c.pan.connect(this[bus]);
      c.bus = bus;
    }
    c.gain.gain.setValueAtTime(Math.min(1.6, volume), now);
    c.pan.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), now);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    src.connect(c.gain);
    src.onended = () => {
      if (c.source === src) c.source = null;
      src.disconnect();
    };
    src.start();
    c.source = src;
  }
}

function tunnelImpulse(ctx: AudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const buf = ctx.createBuffer(2, Math.floor(sr * 1.4), sr);
  let seed = 9;
  const rand = () => {
    seed = (Math.imul(seed, 48271) >>> 0) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / sr;
      lp += 0.35 * (rand() - lp);
      d[i] = lp * Math.exp(-t / 0.32) * 0.5;
    }
    // Early slap-backs off the tube walls.
    for (let k = 1; k <= 6; k++) {
      d[Math.floor(sr * (0.011 * k + 0.0017 * ch))] += 0.5 / k;
    }
  }
  return buf;
}
