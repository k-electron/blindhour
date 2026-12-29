/** Generates all procedural buffers off the main thread and streams them back one by one. */

import { type EngineCharacter, type EngineControls, EngineDsp } from './engine-dsp';
import { type Gen, LOOPS, SHOTS } from './synth';

const NPC_RPM = 3600;
const NPC: EngineCharacter[] = ['i4', 'i6', 'v6', 'v8', 'v10', 'ev'];

/** A short engine loop for other cars, pitched by rpm at run time. */
function npcLoop(character: EngineCharacter, sr: number): Float32Array {
  const dsp = new EngineDsp(sr, character, 19);
  const c: EngineControls = { rpm: NPC_RPM, load: 0.55, idle: 900, redline: 7500, turbo: 0 };
  // Whole engine cycles (two revolutions) so the loop point lands on the same crank angle.
  const length = Math.round((36 * 120 * sr) / NPC_RPM);
  const fade = Math.round((4 * 120 * sr) / NPC_RPM);
  const lead = Math.round(sr * 0.4);
  const total = Math.ceil((lead + length + fade) / 128) * 128;
  const l = new Float32Array(total);
  const r = new Float32Array(total);
  for (let i = 0; i < total; i += 128) {
    dsp.process(l.subarray(i, i + 128), r.subarray(i, i + 128), c);
  }
  const out = l.slice(lead, lead + length);
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    out[i] = out[i] * t + l[lead + length + i] * (1 - t);
  }
  return out;
}

const post = self as unknown as { postMessage(msg: unknown, transfer: Transferable[]): void };

function send(name: string, sr: number, data: Float32Array): void {
  post.postMessage({ name, sr, data }, [data.buffer as ArrayBuffer]);
}

self.onmessage = () => {
  const sr = 44100;
  const low = 24000;
  const soft = new Set(['roll', 'dirt', 'lantern', 'sump', 'saltway', 'ridge', 'crown', 'heli']);
  const jobs: Array<[string, Gen]> = [...Object.entries(SHOTS), ...Object.entries(LOOPS)];
  // UI and countdown sounds first: they are needed the moment a menu is touched.
  jobs.sort((a, b) => Number(b[0].startsWith('ui')) - Number(a[0].startsWith('ui')));
  for (const [name, gen] of jobs) {
    const rate = soft.has(name) ? low : sr;
    send(name, rate, gen(rate));
  }
  for (const ch of NPC) send(`npc_${ch}`, sr, npcLoop(ch, sr));
  // One-off job: release the thread.
  self.close();
};
