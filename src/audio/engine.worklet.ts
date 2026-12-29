/** AudioWorklet wrapper around the engine synthesizer (bundled via `?worker&url`). */
import { type EngineCharacter, type EngineControls, EngineDsp } from './engine-dsp';

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

type Message = { type: 'character'; character: EngineCharacter } | { type: 'shift'; up: boolean };

// Passed inline (no class declaration) so hot-reload transforms leave this module alone.
const processor = class extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const p = (name: string, defaultValue: number) => ({
      name,
      defaultValue,
      automationRate: 'k-rate',
    });
    return [p('rpm', 900), p('load', 0), p('idle', 900), p('redline', 7000), p('turbo', 0)];
  }

  private dsp = new EngineDsp(sampleRate, 'i4', 7);
  private controls: EngineControls = { rpm: 900, load: 0, idle: 900, redline: 7000, turbo: 0 };

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<Message>) => {
      if (e.data.type === 'character') this.dsp.setCharacter(e.data.character);
      else this.dsp.shift(e.data.up);
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean {
    const out = outputs[0];
    const c = this.controls;
    c.rpm = params.rpm[0];
    c.load = params.load[0];
    c.idle = params.idle[0];
    c.redline = params.redline[0];
    c.turbo = params.turbo[0];
    this.dsp.process(out[0], out[1] ?? out[0], c);
    return true;
  }
};

registerProcessor('blindhour-engine', processor);
