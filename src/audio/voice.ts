/** Spoken lines from /voice/<id>.ogg, with a radio filter for calls and police radio. */
import type { Graph } from './graph';

export class Voice {
  private graph: Graph;
  private radio: AudioNode;
  private current: { source: AudioBufferSourceNode; done: () => void } | null = null;
  private token = 0;
  private pending = false;

  constructor(graph: Graph) {
    this.graph = graph;
    const ctx = graph.ctx;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 380;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3400;
    const grit = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 2.2) / Math.tanh(2.2);
    }
    grit.curve = curve;
    const trim = ctx.createGain();
    trim.gain.value = 0.85;
    hp.connect(lp);
    lp.connect(grit);
    grit.connect(trim);
    trim.connect(graph.voice);
    this.radio = hp;
  }

  get speaking(): boolean {
    return this.current !== null || this.pending;
  }

  async speak(id: string): Promise<void> {
    this.stop();
    const ctx = this.graph.ctx;
    const token = this.token;
    if (ctx.state !== 'running') {
      // Just unlocked: give resume a moment rather than losing the first line.
      if (document.hidden) return;
      await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 250))]);
      if (token !== this.token || (ctx.state as AudioContextState) !== 'running') return;
    }
    let buffer: AudioBuffer;
    this.pending = true;
    try {
      const res = await fetch(`/voice/${encodeURIComponent(id)}.ogg`);
      if (!res.ok) return;
      buffer = await ctx.decodeAudioData(await res.arrayBuffer());
    } catch {
      return;
    } finally {
      if (token === this.token) this.pending = false;
    }
    if (token !== this.token) return;
    const radio = id.startsWith('call_') || id.startsWith('radio_');
    await new Promise<void>((resolve) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(radio ? this.radio : this.graph.voice);
      const done = () => {
        if (this.current?.source === source) this.current = null;
        source.disconnect();
        resolve();
      };
      this.current = { source, done };
      source.onended = done;
      if (radio) this.graph.play('squelch', 0.6, 0, 1, 'ui');
      source.start(radio ? ctx.currentTime + 0.12 : 0);
    });
  }

  stop(): void {
    this.token++;
    this.pending = false;
    const c = this.current;
    if (!c) return;
    this.current = null;
    c.source.onended = null;
    c.source.stop();
    c.done();
  }
}
