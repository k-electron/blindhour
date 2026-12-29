/** Textures generated at load so the renderer ships no image files. */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat } from 'three/webgpu';
import { clamp, smooth } from './util';

function finish(data: Uint8Array<ArrayBuffer>, size: number, repeat: boolean): DataTexture {
  const t = new DataTexture(data, size, size, RGBAFormat);
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

/** Tileable value noise with a given lattice period. */
function noise(x: number, y: number, period: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const h = (a: number, b: number) => {
    const s = Math.sin(((a % period) + period) * 127.1 + (((b % period) + period) % period) * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
}

function fbm(u: number, v: number, base: number): number {
  let a = 0.5;
  let f = base;
  let s = 0;
  for (let o = 0; o < 4; o++) {
    s += noise(u * f, v * f, f) * a;
    f *= 2;
    a *= 0.5;
  }
  return s / 0.9375;
}

/** Soft billowy puff: alpha in A, a top-lit density term in R. */
export function puffTexture(size = 128): DataTexture {
  const d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const dx = u * 2 - 1;
      const dy = v * 2 - 1;
      const n = fbm(u, v, 5);
      const r = Math.sqrt(dx * dx + dy * dy) + (n - 0.5) * 0.7;
      const a = smooth(1, 0.15, r) * clamp(0.45 + n * 0.9, 0, 1);
      const i = (y * size + x) * 4;
      const lit = clamp(0.55 + (fbm(u + 0.37, v + 0.11, 7) - 0.5) * 1.1 + dy * 0.3, 0, 1);
      d[i] = d[i + 1] = d[i + 2] = lit * 255;
      d[i + 3] = clamp(a, 0, 1) * 255;
    }
  }
  return finish(d, size, false);
}

/** Radial glow with a hot core, for light sprites, ground pools and sparks. */
export function glowTexture(size = 64): DataTexture {
  const d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = ((x + 0.5) / size) * 2 - 1;
      const dy = ((y + 0.5) / size) * 2 - 1;
      const r = Math.min(1, Math.sqrt(dx * dx + dy * dy));
      const a = (1 - r) ** 2 * 0.7 + Math.exp(-r * r * 18) * 0.3 * (1 - r);
      const i = (y * size + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = 255;
      d[i + 3] = clamp(a, 0, 1) * 255;
    }
  }
  return finish(d, size, false);
}

/** Tileable multi-purpose noise: R coarse fbm, G fine fbm, B white grain, A mid fbm. */
export function noiseTexture(size = 256): DataTexture {
  const d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const i = (y * size + x) * 4;
      d[i] = fbm(u, v, 4) * 255;
      d[i + 1] = fbm(u + 0.5, v + 0.25, 16) * 255;
      const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      d[i + 2] = (s - Math.floor(s)) * 255;
      d[i + 3] = fbm(u + 0.2, v + 0.7, 9) * 255;
    }
  }
  return finish(d, size, true);
}
