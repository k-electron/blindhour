/** Small allocation-free helpers shared by the renderer. */
export function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
/** Frame-rate independent exponential approach. */
export function damp(a: number, b: number, rate: number, dt: number): number {
  return a + (b - a) * (1 - Math.exp(-rate * dt));
}
export function wrapAngle(a: number): number {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
}
export function dampAngle(a: number, b: number, rate: number, dt: number): number {
  return a + wrapAngle(b - a) * (1 - Math.exp(-rate * dt));
}
export function smooth(a: number, b: number, v: number): number {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
/** Cheap smooth 1D noise in [-1, 1] for shake and sway. */
export function wobble(t: number, seed: number): number {
  return (
    Math.sin(t * 1.0 + seed * 7.13) * 0.5 +
    Math.sin(t * 2.31 + seed * 3.7) * 0.3 +
    Math.sin(t * 4.93 + seed * 1.9) * 0.2
  );
}
/** Deterministic hash in [0, 1). Visual variation only. */
export function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
/** Fast visual-only random (xorshift), seeded so screenshots are reproducible. */
let rs = 0x9e3779b9;
export function rand(): number {
  rs ^= rs << 13;
  rs ^= rs >>> 17;
  rs ^= rs << 5;
  return (rs >>> 0) / 4294967296;
}
export function randRange(a: number, b: number): number {
  return a + (b - a) * rand();
}
