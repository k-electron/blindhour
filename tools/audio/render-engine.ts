/**
 * Renders the engine synthesizer to WAV for inspection (spectrograms, levels).
 *   node tools/audio/render-engine.ts <outDir>
 * Each file: 3 s idle, rev-up on load, steady 4500 rpm, lift-off (pops, blow-off), limiter.
 * <character>-steady.wav holds 4000 rpm full load for harmonic analysis.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { type EngineCharacter, type EngineControls, EngineDsp } from '../../src/audio/engine-dsp.ts';

const SR = 48000;
const out = process.argv[2] ?? 'engine-renders';
mkdirSync(out, { recursive: true });

const chars: EngineCharacter[] = ['i4', 'i6', 'v6', 'v8', 'flat6', 'v10', 'v12', 'rotary', 'ev'];

function wav(path: string, l: Float32Array, r: Float32Array): void {
  const b = Buffer.alloc(44 + l.length * 4);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + l.length * 4, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(SR, 24);
  b.writeUInt32LE(SR * 4, 28);
  b.writeUInt16LE(4, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(l.length * 4, 40);
  for (let i = 0; i < l.length; i++) {
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, l[i])) * 32767), 44 + i * 4);
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, r[i])) * 32767), 46 + i * 4);
  }
  writeFileSync(path, b);
}

function render(
  name: string,
  character: EngineCharacter,
  seconds: number,
  control: (t: number, c: EngineControls, dsp: EngineDsp) => void,
): void {
  const dsp = new EngineDsp(SR, character, 7);
  const n = Math.floor((seconds * SR) / 128) * 128;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  const c: EngineControls = { rpm: 900, load: 0, idle: 900, redline: 8000, turbo: 0 };
  if (character === 'i4' || character === 'i6') c.turbo = 0.8;
  const t0 = performance.now();
  for (let i = 0; i < n; i += 128) {
    control(i / SR, c, dsp);
    dsp.process(l.subarray(i, i + 128), r.subarray(i, i + 128), c);
  }
  const cost = ((performance.now() - t0) / 1000 / seconds) * 100;
  let peak = 0;
  let sum = 0;
  let bad = 0;
  for (const v of l) {
    if (!Number.isFinite(v)) bad++;
    peak = Math.max(peak, Math.abs(v));
    sum += v * v;
  }
  console.log(
    `${name.padEnd(14)} peak ${peak.toFixed(3)} rms ${Math.sqrt(sum / n).toFixed(3)} nonfinite ${bad} cpu ${cost.toFixed(1)}%`,
  );
  wav(`${out}/${name}.wav`, l, r);
}

for (const ch of chars) {
  let shifted = false;
  render(ch, ch, 12, (t, c, dsp) => {
    if (t < 2) {
      c.rpm = 900;
      c.load = 0;
    } else if (t < 5) {
      c.rpm = 1500 + ((t - 2) / 3) * 6000;
      c.load = 1;
    } else if (t < 7) {
      if (!shifted) {
        dsp.shift(true);
        shifted = true;
      }
      c.rpm = 4500;
      c.load = 1;
    } else if (t < 9) {
      c.rpm = 6000 - (t - 7) * 1800;
      c.load = 0;
    } else if (t < 10) {
      c.rpm = 2500;
      c.load = 0.5;
    } else {
      c.rpm = 8000;
      c.load = 1;
    }
  });
  render(`${ch}-steady`, ch, 3, (_t, c) => {
    c.rpm = 4000;
    c.load = 1;
  });
  render(`${ch}-low`, ch, 3, (_t, c) => {
    c.rpm = 1500;
    c.load = 0.6;
  });
}
