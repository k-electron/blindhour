/**
 * Renders every procedural effect to WAV and reports level, length, generation time and the
 * discontinuity at each loop point.
 *   node tools/audio/render-sfx.ts <outDir>
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { type Gen, LOOPS, SHOTS } from '../../src/audio/synth.ts';

const SR = 48000;
const out = process.argv[2] ?? 'sfx-renders';
mkdirSync(out, { recursive: true });

function wav(path: string, x: Float32Array): void {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + x.length * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24);
  b.writeUInt32LE(SR * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) {
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2);
  }
  writeFileSync(path, b);
}

let total = 0;
for (const [kind, set] of [
  ['loop', LOOPS],
  ['shot', SHOTS],
] as Array<[string, Record<string, Gen>]>) {
  for (const [name, gen] of Object.entries(set)) {
    const t0 = performance.now();
    const x = gen(SR);
    const ms = performance.now() - t0;
    total += ms;
    let peak = 0;
    let step = 0;
    let bad = 0;
    for (let i = 0; i < x.length; i++) {
      if (!Number.isFinite(x[i])) bad++;
      peak = Math.max(peak, Math.abs(x[i]));
      if (i) step = Math.max(step, Math.abs(x[i] - x[i - 1]));
    }
    // Loop seam: the wrap-around step compared with the largest step inside the loop.
    const seam = Math.abs(x[0] - x[x.length - 1]);
    console.log(
      `${kind} ${name.padEnd(11)} ${(x.length / SR).toFixed(2)}s peak ${peak.toFixed(2)} gen ${ms.toFixed(0)}ms${
        kind === 'loop' ? ` seam/maxstep ${(seam / step).toFixed(2)}` : ''
      }${bad ? ` NONFINITE ${bad}` : ''}`,
    );
    wav(`${out}/${name}.wav`, x);
  }
}
console.log(`total generation ${total.toFixed(0)}ms`);
