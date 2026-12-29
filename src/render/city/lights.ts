/**
 * The city's light without light objects. Two things per emitter:
 *  - a scrolling world-space light map (colour = irradiance on the ground) that every surface samples,
 *  - a short list of the nearest emitters that wet surfaces draw as stretched reflections.
 */
import {
  type Camera,
  DataTexture,
  LinearFilter,
  RepeatWrapping,
  RGBAFormat,
  Vector2,
  Vector3,
  type WebGPURenderer,
} from 'three/webgpu';
import { CHUNK, WORLD_HALF } from '../../contracts/world';
import { MAX_REFLECT, R, reflectA, reflectC } from './state';

export const MAP_SIZE = 1024;
const SLOTS = MAP_SIZE / CHUNK; // 4 chunks each way, wrapped

export interface Emitter {
  x: number;
  y: number;
  z: number;
  /** Linear colour, already scaled by brightness. */
  r: number;
  g: number;
  b: number;
  /** Ground pool radius in metres; 0 = no pool. */
  pool: number;
  /** Pool strength. */
  k: number;
  /** Reflection width in metres; 0 = no streak. */
  width: number;
  /** Set when the prop carrying it is knocked over. */
  off: boolean;
}

export class LightField {
  readonly map: DataTexture;
  private stamp: DataTexture;
  private stampData = new Uint8Array(CHUNK * CHUNK * 4);
  private accum = new Float32Array(CHUNK * CHUNK * 3);
  private slot: string[] = new Array(SLOTS * SLOTS).fill('');
  private queue: Array<{ cx: number; cz: number }> = [];
  private dstPos = new Vector2();
  private byChunk = new Map<string, Emitter[]>();
  private score = new Float32Array(MAX_REFLECT);
  private picked: Array<Emitter | null> = new Array(MAX_REFLECT).fill(null);
  private fwd = new Vector3();
  private renderer: WebGPURenderer;

  constructor(renderer: WebGPURenderer) {
    this.renderer = renderer;
    const make = (size: number, data: Uint8Array<ArrayBuffer>) => {
      const t = new DataTexture(data, size, size, RGBAFormat);
      t.magFilter = t.minFilter = LinearFilter;
      t.generateMipmaps = false;
      t.needsUpdate = true;
      return t;
    };
    this.map = make(MAP_SIZE, new Uint8Array(MAP_SIZE * MAP_SIZE * 4));
    this.map.wrapS = this.map.wrapT = RepeatWrapping;
    this.stamp = make(CHUNK, this.stampData);
    renderer.initTexture(this.map);
  }

  add(e: Emitter): void {
    const key = `${Math.floor((e.x + WORLD_HALF) / CHUNK)},${Math.floor((e.z + WORLD_HALF) / CHUNK)}`;
    let list = this.byChunk.get(key);
    if (!list) this.byChunk.set(key, (list = []));
    list.push(e);
  }

  /** Repaint a chunk's slot (and neighbours' if a light there changed). */
  dirty(x: number, z: number): void {
    const cx = Math.floor((x + WORLD_HALF) / CHUNK);
    const cz = Math.floor((z + WORLD_HALF) / CHUNK);
    const i = slotIndex(cx, cz);
    if (this.slot[i] === `${cx},${cz}`) this.slot[i] = '';
  }

  private paint(cx: number, cz: number): void {
    const acc = this.accum;
    acc.fill(0);
    const ox = cx * CHUNK - WORLD_HALF;
    const oz = cz * CHUNK - WORLD_HALF;
    for (let j = cz - 1; j <= cz + 1; j++) {
      for (let i = cx - 1; i <= cx + 1; i++) {
        const list = this.byChunk.get(`${i},${j}`);
        if (!list) continue;
        for (const e of list) {
          if (e.off || e.pool <= 0) continue;
          const lx = e.x - ox;
          const lz = e.z - oz;
          const rad = e.pool;
          const x0 = Math.max(0, Math.floor(lx - rad));
          const x1 = Math.min(CHUNK - 1, Math.ceil(lx + rad));
          const z0 = Math.max(0, Math.floor(lz - rad));
          const z1 = Math.min(CHUNK - 1, Math.ceil(lz + rad));
          for (let z = z0; z <= z1; z++) {
            const dz = z + 0.5 - lz;
            for (let x = x0; x <= x1; x++) {
              const dx = x + 0.5 - lx;
              const q = 1 - (dx * dx + dz * dz) / (rad * rad);
              if (q <= 0) continue;
              const f = q * q * q * e.k;
              const o = (z * CHUNK + x) * 3;
              acc[o] += e.r * f;
              acc[o + 1] += e.g * f;
              acc[o + 2] += e.b * f;
            }
          }
        }
      }
    }
    const out = this.stampData;
    for (let p = 0, o = 0; p < CHUNK * CHUNK; p++, o += 3) {
      // gamma-encoded so dim light has enough steps
      out[p * 4] = Math.min(255, Math.sqrt(acc[o] * 0.5) * 255);
      out[p * 4 + 1] = Math.min(255, Math.sqrt(acc[o + 1] * 0.5) * 255);
      out[p * 4 + 2] = Math.min(255, Math.sqrt(acc[o + 2] * 0.5) * 255);
      out[p * 4 + 3] = 255;
    }
    this.stamp.needsUpdate = true;
    this.dstPos.set((((cx % SLOTS) + SLOTS) % SLOTS) * CHUNK, (((cz % SLOTS) + SLOTS) % SLOTS) * CHUNK);
    this.renderer.copyTextureToTexture(this.stamp, this.map, null, this.dstPos);
  }

  /** Keep the 4x4 window around (x, z) painted, at most `budget` chunks per call. */
  stream(x: number, z: number, budget: number): void {
    const bx = Math.round((x + WORLD_HALF) / CHUNK) - SLOTS / 2;
    const bz = Math.round((z + WORLD_HALF) / CHUNK) - SLOTS / 2;
    this.queue.length = 0;
    for (let j = 0; j < SLOTS; j++) {
      for (let i = 0; i < SLOTS; i++) {
        const cx = bx + i;
        const cz = bz + j;
        if (this.slot[slotIndex(cx, cz)] !== `${cx},${cz}`) this.queue.push({ cx, cz });
      }
    }
    if (!this.queue.length) return;
    const mx = (x + WORLD_HALF) / CHUNK - 0.5;
    const mz = (z + WORLD_HALF) / CHUNK - 0.5;
    this.queue.sort((a, b) => (a.cx - mx) ** 2 + (a.cz - mz) ** 2 - ((b.cx - mx) ** 2 + (b.cz - mz) ** 2));
    for (let n = 0; n < this.queue.length && n < budget; n++) {
      const q = this.queue[n];
      this.paint(q.cx, q.cz);
      this.slot[slotIndex(q.cx, q.cz)] = `${q.cx},${q.cz}`;
    }
  }

  /** Fill the reflection uniforms with the emitters that matter most for this view. */
  select(camera: Camera, max: number, gain: number): void {
    camera.getWorldDirection(this.fwd);
    const fx = this.fwd.x;
    const fz = this.fwd.z;
    const fl = Math.hypot(fx, fz) || 1;
    const px = camera.position.x;
    const pz = camera.position.z;
    const ccx = Math.floor((px + WORLD_HALF) / CHUNK);
    const ccz = Math.floor((pz + WORLD_HALF) / CHUNK);
    let n = 0;
    let worst = 0;
    const RANGE = 190;
    for (let j = ccz - 1; j <= ccz + 1; j++) {
      for (let i = ccx - 1; i <= ccx + 1; i++) {
        const list = this.byChunk.get(`${i},${j}`);
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const e = list[k];
          if (e.off || e.width <= 0) continue;
          const dx = e.x - px;
          const dz = e.z - pz;
          const d = Math.hypot(dx, dz);
          if (d > RANGE || d < 0.5) continue;
          const ahead = (dx * fx + dz * fz) / (d * fl);
          if (ahead < 0.45 && d > 25) continue;
          const s = ((e.r + e.g + e.b) * e.width * (0.4 + Math.max(0, ahead))) / (d + 25);
          if (n < max) {
            this.picked[n] = e;
            this.score[n] = s;
            n++;
            if (n === max) worst = minIndex(this.score, n);
          } else if (s > this.score[worst]) {
            this.picked[worst] = e;
            this.score[worst] = s;
            worst = minIndex(this.score, n);
          }
        }
      }
    }
    // lights near the cut-off fade out, so they never pop when they leave the list
    const cut = n === max ? this.score[worst] : 0;
    for (let i = 0; i < n; i++) {
      const e = this.picked[i] as Emitter;
      const d = Math.hypot(e.x - px, e.z - pz);
      const fade = Math.min(1, (RANGE - d) / 50) * (cut > 0 ? Math.min(1, (this.score[i] - cut) / (cut * 0.6)) : 1);
      const dx = e.x - px;
      const dz = e.z - pz;
      reflectA[i].set(dx / d, dz / d, 1 / d, e.y);
      reflectC[i].set(e.r * gain * fade, e.g * gain * fade, e.b * gain * fade, e.width);
    }
    R.count.value = n;
  }

  clear(): void {
    this.byChunk.clear();
    this.map.dispose();
    this.stamp.dispose();
    R.count.value = 0;
  }
}

function slotIndex(cx: number, cz: number): number {
  return (((cz % SLOTS) + SLOTS) % SLOTS) * SLOTS + (((cx % SLOTS) + SLOTS) % SLOTS);
}

function minIndex(a: Float32Array, n: number): number {
  let m = 0;
  for (let i = 1; i < n; i++) if (a[i] < a[m]) m = i;
  return m;
}
