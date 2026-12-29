/**
 * Procedural sound effects: pure functions returning mono sample arrays, so nothing has to be
 * downloaded and the same code is inspected offline (tools/audio/render-sfx.ts).
 */

export type Gen = (sr: number) => Float32Array;

const TAU = Math.PI * 2;

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return (s / 4294967296) * 2 - 1;
  };
}

/** State variable filter, per sample. mode 0 low, 1 band, 2 high. */
function svf(mode: 0 | 1 | 2, sr: number, q: number): (x: number, f: number) => number {
  let ic1 = 0;
  let ic2 = 0;
  let lastF = -1;
  let a1 = 0;
  let a2 = 0;
  let a3 = 0;
  const k = 1 / q;
  return (x, f) => {
    if (f !== lastF) {
      lastF = f;
      const g = Math.tan((Math.PI * Math.min(f, sr * 0.45)) / sr);
      a1 = 1 / (1 + g * (g + k));
      a2 = g * a1;
      a3 = g * a2;
    }
    const v3 = x - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    return mode === 0 ? v2 : mode === 1 ? v1 * k : x - k * v1 - v2;
  };
}

function buffer(sr: number, seconds: number): Float32Array {
  return new Float32Array(Math.floor(sr * seconds));
}

function normalize(b: Float32Array, peak: number): Float32Array {
  let m = 0;
  for (const v of b) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < b.length; i++) b[i] *= peak / m;
  return b;
}

/** Turns `b` into a seamless loop by crossfading its tail into its head. */
function loop(b: Float32Array, sr: number, fade = 0.25): Float32Array {
  const f = Math.min(Math.floor(sr * fade), b.length >> 1);
  const out = b.slice(0, b.length - f);
  for (let i = 0; i < f; i++) {
    const t = i / f;
    // Equal power: the two segments are uncorrelated noise.
    out[i] = b[i] * Math.sqrt(t) + b[b.length - f + i] * Math.sqrt(1 - t);
  }
  return out;
}

/** Adds a decaying sine (modal synthesis partial). */
function ping(b: Float32Array, sr: number, at: number, freq: number, decay: number, amp: number, bend = 1): void {
  const start = Math.floor(at * sr);
  let ph = 0;
  for (let i = start; i < b.length; i++) {
    const t = (i - start) / sr;
    const env = Math.exp(-t / decay);
    if (env < 0.001) break;
    ph += (TAU * freq * (1 + (bend - 1) * Math.exp(-t / (decay * 0.3)))) / sr;
    b[i] += Math.sin(ph) * env * amp * Math.min(1, t * 2000);
  }
}

/** Adds a filtered noise burst. */
function burst(
  b: Float32Array,
  sr: number,
  at: number,
  decay: number,
  amp: number,
  mode: 0 | 1 | 2,
  f0: number,
  f1: number,
  q: number,
  seed: number,
  attack = 0.002,
): void {
  const r = rng(seed);
  const filt = svf(mode, sr, q);
  const start = Math.floor(at * sr);
  for (let i = start; i < b.length; i++) {
    const t = (i - start) / sr;
    const env = Math.min(1, t / attack) * Math.exp(-Math.max(0, t - attack) / decay);
    if (t > attack && env < 0.001) break;
    const f = f1 + (f0 - f1) * Math.exp(-t / (decay * 0.6));
    b[i] += filt(r(), f) * env * amp;
  }
}

/** Short tonal note with a soft attack, for UI and stingers. */
function note(
  b: Float32Array,
  sr: number,
  at: number,
  dur: number,
  midi: number,
  amp: number,
  wave: 'sine' | 'saw' | 'square' | 'bell',
  cutoff = 6000,
): void {
  const f = 440 * 2 ** ((midi - 69) / 12);
  const start = Math.floor(at * sr);
  const filt = svf(0, sr, 0.8);
  let ph = 0;
  let ph2 = 0;
  const release = wave === 'bell' ? dur * 0.45 : 0.08;
  for (let i = start; i < b.length; i++) {
    const t = (i - start) / sr;
    let env = Math.min(1, t / 0.005);
    if (wave === 'bell') env *= Math.exp(-t / release);
    else if (t > dur) env *= Math.exp(-(t - dur) / release);
    else env *= 1 - 0.3 * (t / dur);
    if (t > 0.02 && env < 0.001) break;
    ph = (ph + f / sr) % 1;
    ph2 = (ph2 + (f * 1.004) / sr) % 1;
    let v: number;
    if (wave === 'sine') v = Math.sin(TAU * ph);
    else if (wave === 'saw') v = ph - 0.5 + (ph2 - 0.5);
    else if (wave === 'square') v = (ph < 0.5 ? 0.5 : -0.5) + (ph2 < 0.5 ? 0.3 : -0.3);
    else v = Math.sin(TAU * ph + 1.6 * Math.exp(-t / 0.08) * Math.sin(TAU * ph * 3.5));
    b[i] += filt(v, cutoff) * env * amp;
  }
}

// ---------------------------------------------------------------------------------- loops

const noiseLoop: Gen = (sr) => {
  const b = buffer(sr, 2);
  const r = rng(11);
  for (let i = 0; i < b.length; i++) b[i] = r() * 0.5;
  return b;
};

/** Tyre squeal: wavering stick-slip tone with partials over gritty noise. */
const squeal: Gen = (sr) => {
  const b = buffer(sr, 3.25);
  const r = rng(23);
  const wander = svf(0, sr, 0.7);
  const rough = svf(0, sr, 0.7);
  const grit = svf(1, sr, 3);
  let p1 = 0;
  let p2 = 0;
  for (let i = 0; i < b.length; i++) {
    const w = wander(r(), 9) * 48;
    const a = Math.max(0, 1 + rough(r(), 45) * 11);
    p1 += (TAU * 760 * (1 + w * 0.05)) / sr;
    p2 += (TAU * 1010 * (1 - w * 0.035)) / sr;
    b[i] =
      (Math.sin(p1) * 0.32 + Math.sin(p1 * 2.01) * 0.16 + Math.sin(p1 * 3.02) * 0.07 + Math.sin(p2) * 0.14) * a +
      grit(r(), 1500) * 0.8;
  }
  return normalize(loop(b, sr), 0.6);
};

/** Road rumble: tyre roar on asphalt. */
const roll: Gen = (sr) => {
  const b = buffer(sr, 3.25);
  const r = rng(31);
  const lo = svf(0, sr, 0.8);
  const mid = svf(1, sr, 0.9);
  for (let i = 0; i < b.length; i++) b[i] = lo(r(), 160) * 1.4 + mid(r(), 720) * 0.16;
  return normalize(loop(b, sr), 0.6);
};

const wetHiss: Gen = (sr) => {
  const b = buffer(sr, 3.25);
  const r = rng(37);
  const hp = svf(2, sr, 0.7);
  const am = svf(0, sr, 0.7);
  for (let i = 0; i < b.length; i++) b[i] = hp(r(), 2600) * (0.8 + am(r(), 14) * 5);
  return normalize(loop(b, sr), 0.45);
};

/** Dirt / gravel: thumps plus random stone ticks. */
const dirt: Gen = (sr) => {
  const b = buffer(sr, 3.25);
  const r = rng(41);
  const lo = svf(0, sr, 1.1);
  const am = svf(0, sr, 0.7);
  for (let i = 0; i < b.length; i++) b[i] = lo(r(), 260) * (1 + am(r(), 18) * 12) * 0.9;
  for (let k = 0; k < 330; k++) {
    const at = (r() * 0.5 + 0.5) * 3.2;
    burst(b, sr, at, 0.004 + Math.abs(r()) * 0.008, 0.5 * Math.abs(r()), 1, 2400, 1500, 2, k + 7);
  }
  return normalize(loop(b, sr), 0.7);
};

const wind: Gen = (sr) => {
  const b = buffer(sr, 4.3);
  const r = rng(43);
  const bp = svf(1, sr, 0.8);
  const lp = svf(0, sr, 0.6);
  for (let i = 0; i < b.length; i++) {
    const t = i / sr;
    const gust = 1 + 0.25 * Math.sin(TAU * t * 0.5) + 0.15 * Math.sin(TAU * t * 1.25);
    b[i] = (bp(r(), 420) * 0.8 + lp(r(), 1400) * 0.35) * gust;
  }
  return normalize(loop(b, sr), 0.6);
};

const rain: Gen = (sr) => {
  const b = buffer(sr, 4.3);
  const r = rng(47);
  const hp = svf(2, sr, 0.6);
  const lp = svf(0, sr, 0.6);
  for (let i = 0; i < b.length; i++) b[i] = lp(hp(r(), 700), 6500) * 0.16;
  for (let k = 0; k < 900; k++) {
    const at = (r() * 0.5 + 0.5) * 4.25;
    const a = Math.abs(r()) ** 3;
    ping(b, sr, at, 1800 + Math.abs(r()) * 5200, 0.0025, a * 0.4);
  }
  return normalize(loop(b, sr), 0.6);
};

const nitroRoar: Gen = (sr) => {
  const b = buffer(sr, 2.25);
  const r = rng(53);
  const hp = svf(2, sr, 0.8);
  const bp = svf(1, sr, 1.6);
  const lo = svf(0, sr, 1.2);
  const am = svf(0, sr, 0.7);
  for (let i = 0; i < b.length; i++) {
    const flame = 1 + am(r(), 30) * 6;
    b[i] = hp(r(), 3200) * 0.22 + bp(r(), 950) * 0.55 * flame + lo(r(), 150) * 1.3 * flame;
  }
  return normalize(loop(b, sr), 0.7);
};

/** Metal dragging on concrete. */
const scrape: Gen = (sr) => {
  const b = buffer(sr, 2.25);
  const r = rng(59);
  const modes = [svf(1, sr, 30), svf(1, sr, 24), svf(1, sr, 18)];
  const am = svf(0, sr, 0.7);
  const hp = svf(2, sr, 0.7);
  for (let i = 0; i < b.length; i++) {
    const x = r() * Math.max(0, 0.6 + am(r(), 60) * 4);
    b[i] = modes[0](x, 870) + modes[1](x, 2310) * 0.8 + modes[2](x, 3770) * 0.5 + hp(x, 4000) * 0.2;
  }
  return normalize(loop(b, sr), 0.6);
};

/** Shredded tyre slapping the arch, one revolution-ish per 0.25 s at rate 1. */
const flat: Gen = (sr) => {
  const b = buffer(sr, 1);
  for (let k = 0; k < 4; k++) {
    burst(b, sr, k * 0.25, 0.03, 1, 0, 500, 120, 1.2, 61 + k);
    burst(b, sr, k * 0.25 + 0.11, 0.015, 0.5, 1, 1400, 700, 2, 71 + k);
  }
  return normalize(b, 0.7);
};

/** Helicopter: blade slaps at 11 Hz over turbine. */
const heli: Gen = (sr) => {
  const b = buffer(sr, 2);
  const r = rng(67);
  const lo = svf(0, sr, 1.4);
  const bp = svf(1, sr, 2);
  for (let i = 0; i < b.length; i++) {
    const t = i / sr;
    const blade = Math.max(0, Math.sin(TAU * 11 * t)) ** 5;
    b[i] =
      lo(r(), 220) * blade * 3 +
      Math.sin(TAU * 44 * t) * blade * 0.3 +
      bp(r(), 2400) * 0.05 * (0.6 + blade) +
      Math.sin(TAU * 1180 * t) * 0.012;
  }
  return normalize(b, 0.7);
};

function ambience(seed: number, extra: (b: Float32Array, sr: number, r: () => number) => void) {
  return (sr: number) => {
    const b = buffer(sr, 8.5);
    const r = rng(seed);
    const lo = svf(0, sr, 0.6);
    const am = svf(0, sr, 0.7);
    // Distant traffic bed under every district.
    for (let i = 0; i < b.length; i++) b[i] = lo(r(), 210) * (0.55 + am(r(), 0.6) * 9);
    extra(b, sr, r);
    return normalize(loop(b, sr, 0.5), 0.6);
  };
}

/** Old town market: crowd murmur and neon buzz. */
const ambLantern = ambience(73, (b, sr, r) => {
  const voices = [svf(1, sr, 5), svf(1, sr, 5), svf(1, sr, 6)];
  const am = [svf(0, sr, 0.7), svf(0, sr, 0.7), svf(0, sr, 0.7)];
  for (let i = 0; i < b.length; i++) {
    let v = 0;
    for (let k = 0; k < 3; k++) {
      v += voices[k](r(), 320 + k * 230) * Math.max(0, am[k](r(), 3.5) * 22);
    }
    b[i] += v * 0.12 + Math.sin((TAU * 120 * i) / sr) * 0.004 + Math.sin((TAU * 360 * i) / sr) * 0.003;
  }
  for (let k = 0; k < 7; k++) {
    ping(b, sr, 0.5 + (r() * 0.5 + 0.5) * 7, 1500 + Math.abs(r()) * 1400, 0.09, 0.035);
  }
});

/** Docks: low drone, chains and far container clanks, a foghorn. */
const ambSump = ambience(79, (b, sr, r) => {
  for (let i = 0; i < b.length; i++) {
    const t = i / sr;
    b[i] += Math.sin(TAU * 55 * t) * 0.045 + Math.sin(TAU * 110.5 * t) * 0.02;
  }
  for (let k = 0; k < 5; k++) {
    const at = 0.4 + (r() * 0.5 + 0.5) * 6.5;
    const f = 190 + Math.abs(r()) * 300;
    for (let m = 1; m < 5; m++) ping(b, sr, at, f * m * 1.37, 0.35 / m, 0.07 / m);
  }
  note(b, sr, 2.2, 1.4, 34, 0.11, 'saw', 260);
});

/** Coast road: slow surf. */
const ambSaltway = ambience(83, (b, sr, r) => {
  const lp = svf(0, sr, 0.6);
  for (let i = 0; i < b.length; i++) {
    const t = i / sr;
    const swell = Math.max(0, Math.sin(TAU * t * 0.25)) ** 2;
    b[i] += lp(r(), 320 + swell * 1100) * (0.06 + swell * 0.24);
  }
});

/** Ridge: wind in pines and crickets. */
const ambRidge = ambience(89, (b, sr, r) => {
  const bp = svf(1, sr, 1.5);
  for (let i = 0; i < b.length; i++) {
    const t = i / sr;
    const chirp = Math.max(0, Math.sin(TAU * t * 2.5)) ** 6 * Math.max(0, Math.sin(TAU * t * 34));
    b[i] =
      b[i] * 0.4 + bp(r(), 600 + 250 * Math.sin(TAU * t * 0.125)) * 0.14 + Math.sin(TAU * 4200 * t) * chirp * 0.022;
  }
});

/** Downtown glass: air handlers, mains hum, a distant crossing tone. */
const ambCrown = ambience(97, (b, sr) => {
  const r = rng(101);
  const bp = svf(1, sr, 2);
  for (let i = 0; i < b.length; i++) {
    const t = i / sr;
    b[i] += bp(r(), 950) * 0.035 + Math.sin(TAU * 100 * t) * 0.015;
  }
  for (let k = 0; k < 3; k++) note(b, sr, 3 + k * 0.45, 0.12, 88, 0.02, 'sine');
});

// ------------------------------------------------------------------------------ one-shots

function shot(seconds: number, peak: number, build: (b: Float32Array, sr: number) => void): Gen {
  return (sr) => {
    const b = buffer(sr, seconds);
    build(b, sr);
    // 5 ms fade so truncation never clicks.
    const f = Math.floor(sr * 0.005);
    for (let i = 0; i < f; i++) b[b.length - 1 - i] *= i / f;
    return normalize(b, peak);
  };
}

function metal(b: Float32Array, sr: number, at: number, base: number, decay: number, amp: number) {
  const ratios = [1, 1.47, 2.09, 2.56, 3.51, 4.2, 5.43];
  for (let i = 0; i < ratios.length; i++) {
    ping(b, sr, at, base * ratios[i], decay / (1 + i * 0.4), amp / (1 + i * 0.5), 1.02);
  }
}

function glass(b: Float32Array, sr: number, at: number, amp: number, seed: number) {
  const r = rng(seed);
  for (let k = 0; k < 40; k++) {
    const t = at + Math.abs(r()) ** 2 * 0.5;
    ping(b, sr, t, 2600 + Math.abs(r()) * 6500, 0.02 + Math.abs(r()) * 0.05, amp * Math.abs(r()));
  }
}

export const LOOPS = {
  noise: noiseLoop,
  squeal,
  roll,
  wet: wetHiss,
  dirt,
  wind,
  rain,
  nitro: nitroRoar,
  scrape,
  flat,
  heli,
  lantern: ambLantern,
  sump: ambSump,
  saltway: ambSaltway,
  ridge: ambRidge,
  crown: ambCrown,
} satisfies Record<string, Gen>;

export const SHOTS = {
  hitLight: shot(0.35, 0.55, (b, sr) => {
    burst(b, sr, 0, 0.03, 1, 0, 2400, 300, 0.8, 2);
    metal(b, sr, 0, 420, 0.07, 0.18);
  }),
  hitHeavy: shot(1.1, 0.95, (b, sr) => {
    ping(b, sr, 0, 62, 0.16, 1.1, 2.4);
    burst(b, sr, 0, 0.11, 1.2, 0, 5000, 260, 0.8, 3);
    burst(b, sr, 0.015, 0.2, 0.5, 1, 2000, 800, 1.2, 4);
    metal(b, sr, 0.004, 231, 0.22, 0.25);
    metal(b, sr, 0.05, 367, 0.16, 0.18);
    glass(b, sr, 0.03, 0.12, 5);
  }),
  wall: shot(0.7, 0.85, (b, sr) => {
    ping(b, sr, 0, 74, 0.1, 1, 2);
    burst(b, sr, 0, 0.08, 1.1, 0, 3200, 180, 0.8, 6);
    burst(b, sr, 0.04, 0.16, 0.25, 1, 1500, 900, 1, 7);
  }),
  cone: shot(0.3, 0.45, (b, sr) => {
    ping(b, sr, 0, 310, 0.05, 1, 1.4);
    ping(b, sr, 0, 690, 0.03, 0.5);
    burst(b, sr, 0, 0.025, 0.7, 1, 1400, 700, 1.5, 8);
  }),
  pole: shot(1.4, 0.7, (b, sr) => {
    metal(b, sr, 0, 176, 0.6, 0.6);
    burst(b, sr, 0, 0.05, 1, 0, 3000, 400, 0.9, 9);
    metal(b, sr, 0.32, 150, 0.25, 0.25);
  }),
  wood: shot(0.6, 0.7, (b, sr) => {
    for (let k = 0; k < 6; k++) burst(b, sr, k * k * 0.011, 0.018, 1 - k * 0.12, 1, 1100, 500, 4, 10 + k);
    ping(b, sr, 0, 180, 0.05, 0.6, 1.3);
  }),
  hydrant: shot(2.2, 0.7, (b, sr) => {
    metal(b, sr, 0, 240, 0.25, 0.4);
    burst(b, sr, 0, 0.05, 1, 0, 2500, 500, 1, 17);
    burst(b, sr, 0.06, 0.8, 0.5, 2, 1200, 2200, 0.7, 18, 0.08);
  }),
  fence: shot(0.8, 0.55, (b, sr) => {
    for (let k = 0; k < 9; k++) metal(b, sr, k * 0.035, 520 + (k % 3) * 140, 0.06, 0.22);
    burst(b, sr, 0, 0.09, 0.6, 1, 2500, 1500, 1, 19);
  }),
  glass: shot(0.8, 0.6, (b, sr) => {
    burst(b, sr, 0, 0.04, 0.8, 2, 4000, 3000, 0.7, 20);
    glass(b, sr, 0, 0.5, 21);
  }),
  land: shot(0.6, 0.85, (b, sr) => {
    ping(b, sr, 0, 48, 0.14, 1.2, 2.2);
    burst(b, sr, 0, 0.07, 0.8, 0, 900, 120, 1, 22);
    burst(b, sr, 0.03, 0.05, 0.3, 1, 2200, 1200, 1.4, 23);
  }),
  spike: shot(1.3, 0.85, (b, sr) => {
    burst(b, sr, 0, 0.025, 2, 0, 9000, 600, 0.8, 24);
    ping(b, sr, 0, 90, 0.08, 1, 2);
    burst(b, sr, 0.07, 0.025, 1.6, 0, 8000, 600, 0.8, 25);
    burst(b, sr, 0.03, 0.45, 0.45, 2, 3200, 1500, 0.8, 26);
  }),
  breaker: shot(3.4, 0.98, (b, sr) => {
    ping(b, sr, 0, 44, 0.45, 1.3, 2.5);
    burst(b, sr, 0, 0.7, 1.2, 0, 4200, 110, 0.7, 27, 0.01);
    for (let k = 0; k < 14; k++) {
      const at = 0.12 + k * 0.13 + (k % 3) * 0.04;
      metal(b, sr, at, 130 + ((k * 97) % 330), 0.22, 0.28 * (1 - k / 18));
      burst(b, sr, at, 0.07, 0.6 * (1 - k / 18), 0, 2600, 300, 1, 28 + k);
    }
    glass(b, sr, 0.1, 0.18, 44);
    burst(b, sr, 0.25, 1.1, 0.35, 0, 500, 90, 0.7, 45, 0.3);
  }),
  crunch: shot(0.9, 0.9, (b, sr) => {
    ping(b, sr, 0, 58, 0.12, 1, 2.6);
    for (let k = 0; k < 7; k++) {
      burst(b, sr, k * 0.028, 0.05, 1 - k * 0.1, 1, 2600 - k * 260, 500, 1.3, 46 + k);
    }
    metal(b, sr, 0.02, 198, 0.3, 0.3);
    glass(b, sr, 0.08, 0.15, 55);
  }),
  whoosh: shot(0.75, 0.6, (b, sr) => {
    const r = rng(57);
    const bp = svf(1, sr, 1.6);
    for (let i = 0; i < b.length; i++) {
      const x = i / b.length;
      const env = x < 0.45 ? (x / 0.45) ** 3 : ((1 - x) / 0.55) ** 2;
      // Falling band centre sells the doppler pass-by.
      const f = x < 0.45 ? 500 + x * 3600 : 2120 - (x - 0.45) * 3100;
      b[i] = bp(r(), f) * env;
    }
  }),
  pop: shot(0.2, 0.7, (b, sr) => {
    burst(b, sr, 0, 0.022, 1, 0, 3500, 250, 1.1, 58);
    ping(b, sr, 0, 110, 0.03, 0.6, 2);
  }),
  nitroStart: shot(0.8, 0.75, (b, sr) => {
    burst(b, sr, 0, 0.22, 1, 1, 400, 2800, 1.2, 62, 0.03);
    burst(b, sr, 0, 0.05, 0.9, 0, 1200, 150, 1, 63);
    ping(b, sr, 0, 70, 0.12, 0.8, 2);
  }),
  hornA: shot(0.75, 0.5, (b, sr) => {
    note(b, sr, 0, 0.6, 69, 0.6, 'square', 2600);
    note(b, sr, 0, 0.6, 73, 0.5, 'square', 2600);
  }),
  hornB: shot(0.8, 0.5, (b, sr) => {
    note(b, sr, 0, 0.14, 65, 0.6, 'square', 1900);
    note(b, sr, 0, 0.14, 70, 0.5, 'square', 1900);
    note(b, sr, 0.24, 0.4, 65, 0.6, 'square', 1900);
    note(b, sr, 0.24, 0.4, 70, 0.5, 'square', 1900);
  }),
  squelch: shot(0.22, 0.35, (b, sr) => {
    burst(b, sr, 0, 0.03, 1, 1, 2200, 1400, 1.2, 64);
    ping(b, sr, 0.015, 1750, 0.02, 0.3);
    burst(b, sr, 0.12, 0.018, 0.7, 1, 1800, 1200, 1.2, 65);
  }),

  uiMove: shot(0.09, 0.22, (b, sr) => {
    ping(b, sr, 0, 1850, 0.012, 1);
    burst(b, sr, 0, 0.006, 0.4, 2, 5000, 5000, 0.7, 66);
  }),
  uiSelect: shot(0.28, 0.42, (b, sr) => {
    note(b, sr, 0, 0.03, 74, 0.5, 'square', 4000);
    note(b, sr, 0.05, 0.09, 81, 0.5, 'square', 4500);
    burst(b, sr, 0, 0.01, 0.6, 2, 4000, 4000, 0.7, 67);
  }),
  uiBack: shot(0.28, 0.38, (b, sr) => {
    note(b, sr, 0, 0.03, 76, 0.5, 'square', 2600);
    note(b, sr, 0.05, 0.08, 69, 0.5, 'square', 2200);
  }),
  uiDeny: shot(0.34, 0.4, (b, sr) => {
    note(b, sr, 0, 0.09, 46, 0.7, 'square', 1200);
    note(b, sr, 0.13, 0.13, 45, 0.7, 'square', 1200);
  }),
  uiBuy: shot(0.9, 0.5, (b, sr) => {
    burst(b, sr, 0, 0.03, 0.7, 1, 1600, 900, 2, 68);
    note(b, sr, 0.04, 0.5, 86, 0.4, 'bell');
    note(b, sr, 0.11, 0.6, 93, 0.35, 'bell');
  }),
  uiReward: shot(1.1, 0.55, (b, sr) => {
    [74, 78, 81, 86].forEach((m, i) => {
      note(b, sr, i * 0.07, 0.55, m, 0.35, 'bell');
    });
  }),
  uiLevel: shot(1.8, 0.65, (b, sr) => {
    [50, 57, 62].forEach((m) => {
      note(b, sr, 0, 0.9, m, 0.18, 'saw', 2400);
    });
    [74, 76, 81, 86, 88].forEach((m, i) => {
      note(b, sr, 0.08 + i * 0.09, 0.8, m, 0.3, 'bell');
    });
    burst(b, sr, 0, 0.35, 0.18, 2, 3000, 7000, 0.7, 69, 0.3);
  }),
  phone: shot(2.2, 0.45, (b, sr) => {
    for (let ring = 0; ring < 2; ring++) {
      const t0 = ring * 0.95;
      [81, 85, 88, 85, 81, 85, 88].forEach((m, i) => {
        note(b, sr, t0 + i * 0.065, 0.05, m, 0.4, 'sine');
      });
    }
  }),
  count: shot(0.35, 0.6, (b, sr) => {
    note(b, sr, 0, 0.16, 69, 0.5, 'square', 3000);
    ping(b, sr, 0, 110, 0.05, 0.4, 1.8);
  }),
  go: shot(0.9, 0.7, (b, sr) => {
    note(b, sr, 0, 0.45, 81, 0.45, 'square', 5000);
    note(b, sr, 0, 0.45, 69, 0.3, 'saw', 3000);
    ping(b, sr, 0, 80, 0.14, 0.7, 2.4);
  }),
  checkpoint: shot(0.6, 0.45, (b, sr) => {
    note(b, sr, 0, 0.3, 81, 0.5, 'bell');
    note(b, sr, 0.08, 0.35, 88, 0.45, 'bell');
  }),
  lap: shot(0.9, 0.5, (b, sr) => {
    [81, 85, 88].forEach((m, i) => {
      note(b, sr, i * 0.08, 0.4, m, 0.4, 'bell');
    });
  }),
  posUp: shot(0.35, 0.4, (b, sr) => {
    [76, 80, 83].forEach((m, i) => {
      note(b, sr, i * 0.045, 0.06, m, 0.4, 'square', 4000);
    });
  }),
  posDown: shot(0.35, 0.35, (b, sr) => {
    [71, 66].forEach((m, i) => {
      note(b, sr, i * 0.07, 0.07, m, 0.4, 'square', 2200);
    });
  }),
  busted: shot(2.8, 0.75, (b, sr) => {
    ping(b, sr, 0, 41, 0.7, 1, 2);
    burst(b, sr, 0, 0.4, 0.6, 0, 1800, 80, 0.8, 70);
    [38, 39, 45].forEach((m) => {
      note(b, sr, 0.02, 1.5, m, 0.28, 'saw', 900);
    });
    note(b, sr, 0.35, 0.45, 62, 0.22, 'saw', 1800);
    note(b, sr, 0.85, 1.1, 56, 0.22, 'saw', 1400);
  }),
  escaped: shot(2.6, 0.65, (b, sr) => {
    burst(b, sr, 0, 0.5, 0.35, 2, 500, 5000, 0.8, 71, 0.45);
    ping(b, sr, 0.45, 55, 0.3, 0.8, 1.8);
    [50, 57, 62, 66].forEach((m) => {
      note(b, sr, 0.45, 1.3, m, 0.18, 'saw', 3200);
    });
    [74, 78, 81, 86].forEach((m, i) => {
      note(b, sr, 0.45 + i * 0.11, 0.7, m, 0.25, 'bell');
    });
  }),
  win: shot(2.8, 0.65, (b, sr) => {
    ping(b, sr, 0, 55, 0.3, 0.8, 2);
    [50, 57, 62].forEach((m) => {
      note(b, sr, 0, 0.35, m, 0.2, 'saw', 3000);
    });
    [53, 60, 65].forEach((m) => {
      note(b, sr, 0.4, 0.2, m, 0.2, 'saw', 3200);
    });
    [55, 62, 67, 71].forEach((m) => {
      note(b, sr, 0.65, 1.5, m, 0.18, 'saw', 3600);
    });
    note(b, sr, 0.65, 1.4, 83, 0.2, 'bell');
  }),
  lose: shot(2.4, 0.55, (b, sr) => {
    ping(b, sr, 0, 49, 0.3, 0.7, 2);
    [57, 60, 64].forEach((m) => {
      note(b, sr, 0, 0.45, m, 0.2, 'saw', 1600);
    });
    [53, 56, 60].forEach((m) => {
      note(b, sr, 0.55, 1.3, m, 0.2, 'saw', 1200);
    });
  }),
  alarm: shot(1.5, 0.6, (b, sr) => {
    ping(b, sr, 0, 52, 0.35, 1, 2.2);
    for (let k = 0; k < 3; k++) {
      note(b, sr, k * 0.22, 0.09, 75, 0.25, 'square', 3000);
      note(b, sr, k * 0.22 + 0.11, 0.09, 69, 0.25, 'square', 3000);
    }
    burst(b, sr, 0, 0.35, 0.3, 0, 2200, 120, 0.8, 72);
  }),
  shutter: shot(0.45, 0.5, (b, sr) => {
    burst(b, sr, 0, 0.008, 1, 2, 3000, 3000, 0.7, 73);
    burst(b, sr, 0.07, 0.012, 0.8, 1, 2600, 1800, 2, 74);
    note(b, sr, 0.09, 0.15, 93, 0.2, 'sine');
  }),
  discover: shot(1.6, 0.45, (b, sr) => {
    [69, 76, 81, 83].forEach((m, i) => {
      note(b, sr, i * 0.13, 0.9, m, 0.35, 'bell');
    });
  }),
  tick: shot(0.3, 0.35, (b, sr) => {
    note(b, sr, 0, 0.12, 90, 0.5, 'bell');
  }),
} satisfies Record<string, Gen>;

export type LoopName = keyof typeof LOOPS;
export type ShotName = keyof typeof SHOTS;
