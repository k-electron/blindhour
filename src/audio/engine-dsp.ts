/**
 * Physical-ish engine synthesizer. Pure maths, no Web Audio, so it runs both in the
 * AudioWorklet and in node (tools/audio/render-engine.ts).
 *
 * Combustion pulses are placed on a 720 degree crank cycle by each engine's firing order,
 * feed one exhaust waveguide per bank, then a muffler/body stage with fixed resonances.
 * Because the resonances do not move with rpm (unlike a pitched sample loop) the engine keeps
 * its identity across the whole rev range.
 */

export type EngineCharacter = 'i4' | 'i6' | 'v6' | 'v8' | 'flat6' | 'v10' | 'v12' | 'rotary' | 'ev';

interface Profile {
  /** Firing angles in crank degrees 0..720 and the exhaust bank of each. */
  angles: number[];
  banks: number[];
  /** Exhaust round-trip time per bank, seconds. */
  pipe: [number, number];
  refl: number;
  /** Blowdown pulse attack/decay in crank degrees. */
  attack: number;
  decay: number;
  /** Resonances: [Hz, Q, gain]. */
  body: Array<[number, number, number]>;
  dry: number;
  /** Lowpass corner off load / extra on full load. */
  lpLow: number;
  lpHigh: number;
  noise: number;
  drive: number;
  /** Per cylinder strength spread: gives half-order lumpiness. */
  spread: number;
  jitter: number;
  intake: number;
  intakeHz: number;
  bankGain: number;
  level: number;
  /** Extra gain near idle, where long pulses lose energy below the DC blocker. */
  idleBoost: number;
}

const even = (n: number) => Array.from({ length: n }, (_, i) => (i * 720) / n);
const alternate = (n: number) => Array.from({ length: n }, (_, i) => i % 2);

const PROFILES: Record<Exclude<EngineCharacter, 'ev'>, Profile> = {
  i4: {
    angles: even(4),
    banks: [0, 0, 0, 0],
    pipe: [0.0086, 0.0086],
    refl: 0.42,
    attack: 14,
    decay: 74,
    body: [
      [128, 2.2, 1.1],
      [520, 3, 0.8],
      [1650, 2.4, 0.55],
    ],
    dry: 0.55,
    lpLow: 900,
    lpHigh: 5200,
    noise: 0.55,
    drive: 1.6,
    spread: 0.11,
    jitter: 0.05,
    intake: 0.55,
    intakeHz: 520,
    bankGain: 1,
    level: 0.9,
    idleBoost: 1.2,
  },
  i6: {
    angles: even(6),
    banks: alternate(6),
    pipe: [0.0112, 0.0118],
    refl: 0.38,
    attack: 16,
    decay: 82,
    body: [
      [105, 2, 0.9],
      [410, 3.2, 0.95],
      [1250, 3, 0.55],
    ],
    dry: 0.6,
    lpLow: 850,
    lpHigh: 4600,
    noise: 0.34,
    drive: 1.35,
    spread: 0.05,
    jitter: 0.03,
    intake: 0.5,
    intakeHz: 430,
    bankGain: 0.92,
    level: 1.36,
    idleBoost: 0.2,
  },
  v6: {
    angles: even(6),
    banks: alternate(6),
    pipe: [0.01, 0.0116],
    refl: 0.45,
    attack: 15,
    decay: 76,
    body: [
      [116, 2.4, 1],
      [370, 3, 0.9],
      [980, 2.6, 0.6],
    ],
    dry: 0.55,
    lpLow: 800,
    lpHigh: 4400,
    noise: 0.45,
    drive: 1.7,
    spread: 0.13,
    jitter: 0.045,
    intake: 0.5,
    intakeHz: 470,
    bankGain: 0.88,
    level: 1.45,
    idleBoost: 0.2,
  },
  // Cross-plane: each bank sees uneven 90/180/270 gaps, the source of the V8 burble.
  v8: {
    angles: even(8),
    banks: [0, 1, 1, 0, 1, 0, 0, 1],
    pipe: [0.0136, 0.0158],
    refl: 0.52,
    attack: 18,
    decay: 105,
    body: [
      [84, 2, 0.95],
      [255, 2.2, 1.25],
      [640, 2.2, 0.5],
    ],
    dry: 0.5,
    lpLow: 620,
    lpHigh: 3600,
    noise: 0.5,
    drive: 2.1,
    spread: 0.12,
    jitter: 0.06,
    intake: 0.45,
    intakeHz: 300,
    bankGain: 0.78,
    level: 0.66,
    idleBoost: 2.4,
  },
  flat6: {
    angles: even(6),
    banks: alternate(6),
    pipe: [0.0072, 0.0091],
    refl: 0.5,
    attack: 11,
    decay: 62,
    body: [
      [210, 2.6, 0.85],
      [760, 3.4, 1],
      [2100, 3, 0.65],
    ],
    dry: 0.5,
    lpLow: 1100,
    lpHigh: 6000,
    noise: 0.62,
    drive: 1.6,
    spread: 0.09,
    jitter: 0.045,
    intake: 0.75,
    intakeHz: 700,
    bankGain: 0.82,
    level: 0.58,
    idleBoost: 2.8,
  },
  // Odd-firing V10 (90/54 degrees) for the hollow howl.
  v10: {
    angles: [0, 90, 144, 234, 288, 378, 432, 522, 576, 666],
    banks: alternate(10),
    pipe: [0.0061, 0.0066],
    refl: 0.46,
    attack: 9,
    decay: 52,
    body: [
      [300, 2.4, 0.7],
      [940, 4, 1],
      [2500, 3.6, 0.8],
    ],
    dry: 0.55,
    lpLow: 1300,
    lpHigh: 7200,
    noise: 0.33,
    drive: 1.5,
    spread: 0.07,
    jitter: 0.025,
    intake: 0.6,
    intakeHz: 880,
    bankGain: 0.85,
    level: 1.45,
    idleBoost: 0.7,
  },
  v12: {
    angles: even(12),
    banks: alternate(12),
    pipe: [0.0054, 0.0057],
    refl: 0.4,
    attack: 10,
    decay: 46,
    body: [
      [390, 2.2, 0.65],
      [1200, 4, 0.95],
      [3000, 3.6, 0.7],
    ],
    dry: 0.7,
    lpLow: 1500,
    lpHigh: 8000,
    noise: 0.24,
    drive: 1.3,
    spread: 0.035,
    jitter: 0.016,
    intake: 0.6,
    intakeHz: 1000,
    bankGain: 0.95,
    level: 1.15,
    idleBoost: 0.9,
  },
  // Two rotors: two firings per output-shaft turn, long overlapping ports.
  rotary: {
    angles: even(4),
    banks: [0, 0, 0, 0],
    pipe: [0.0058, 0.0058],
    refl: 0.55,
    attack: 7,
    decay: 118,
    body: [
      [240, 2, 0.6],
      [1150, 3, 1.05],
      [2900, 3, 0.8],
    ],
    dry: 0.6,
    lpLow: 1400,
    lpHigh: 7600,
    noise: 0.95,
    drive: 2.4,
    spread: 0.16,
    jitter: 0.11,
    intake: 0.45,
    intakeHz: 760,
    bankGain: 1,
    level: 0.68,
    idleBoost: 1.6,
  },
};

const Band = class {
  b0 = 0;
  a1 = 0;
  a2 = 0;
  x1 = 0;
  x2 = 0;
  y1 = 0;
  y2 = 0;
  /** Constant 0 dB peak bandpass. */
  set(f: number, q: number, sr: number): void {
    const w = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr;
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  run(x: number): number {
    const y = this.b0 * (x - this.x2) - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
  reset(): void {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
};

const PIPE_LEN = 2048;
const PIPE_MASK = PIPE_LEN - 1;

export interface EngineControls {
  rpm: number;
  /** Pedal/engine load 0..1. */
  load: number;
  idle: number;
  redline: number;
  /** Turbo size 0..1 (0 = naturally aspirated). */
  turbo: number;
}

// Class expressions, not declarations: the dev server's hot-reload transform registers declared
// classes against `self`, which does not exist inside an AudioWorklet.
export type EngineDsp = InstanceType<typeof EngineDsp>;
export const EngineDsp = class {
  private sr: number;
  private character: EngineCharacter = 'i4';
  private p: Profile = PROFILES.i4;
  private seed: number;
  private cylAmp = new Float64Array(12);

  private phase = 0;
  private cyl = 0;
  private nextFire = 0;
  private slow = new Float64Array(2);
  private fast = new Float64Array(2);
  private lastFire = new Float64Array(2);
  private pipes = [new Float32Array(PIPE_LEN), new Float32Array(PIPE_LEN)];
  private pipeLp = new Float64Array(2);
  private write = 0;
  private bands = [new Band(), new Band(), new Band()];
  private intakeBand = new Band();
  private turboBand = new Band();
  private lpA = 0;
  private lpB = 0;
  private dcX = 0;
  private dcY = 0;
  private dcX2 = 0;
  private dcY2 = 0;
  private rpm = 900;
  private load = 0;
  private prevTarget = 0;
  private boost = 0;
  private whistlePhase = 0;
  private bov = 0;
  private bovPhase = 0;
  private limiterPhase = 0;
  private shiftCut = 0;
  private shiftBang = 0;
  private popsLeft = 0;
  private popWait = 0;
  private popEnv = 0;
  private peakLoadHold = 0;
  private ev = new Float64Array(8);

  constructor(sampleRate: number, character: EngineCharacter = 'i4', seed = 1) {
    this.sr = sampleRate;
    this.seed = seed >>> 0 || 1;
    this.turboBand.set(3200, 1.4, sampleRate);
    this.setCharacter(character);
  }

  private rand(): number {
    let s = this.seed;
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s >>> 0;
    return (this.seed / 4294967296) * 2 - 1;
  }

  setCharacter(c: EngineCharacter): void {
    this.character = c;
    this.p = c === 'ev' ? PROFILES.i4 : (PROFILES[c] ?? PROFILES.i4);
    const p = this.p;
    for (let i = 0; i < p.angles.length; i++) this.cylAmp[i] = 1 + this.rand() * p.spread;
    for (let k = 0; k < 3; k++) {
      const b = p.body[k];
      this.bands[k].set(b[0], b[1], this.sr);
      this.bands[k].reset();
    }
    this.intakeBand.set(p.intakeHz, 1.6, this.sr);
    this.pipes[0].fill(0);
    this.pipes[1].fill(0);
    this.cyl = 0;
    this.phase = 0;
    this.nextFire = 0.002;
  }

  /** Gear change: brief ignition cut, then a bark on the way back in. */
  shift(up: boolean): void {
    this.shiftCut = Math.floor(this.sr * (up ? 0.085 : 0.045));
    this.shiftBang = up ? 1 : 0;
    if (!up) {
      this.popsLeft = 2;
      this.popWait = Math.floor(this.sr * 0.05);
    }
  }

  /** Renders one block, overwriting left/right. */
  process(left: Float32Array, right: Float32Array, c: EngineControls): void {
    const n = left.length;
    const sr = this.sr;
    const span = Math.max(1, c.redline - c.idle);
    const target = Math.max(0, c.load);
    // Lift-off detection works on the raw pedal, before smoothing.
    this.peakLoadHold = Math.max(target, this.peakLoadHold - (n / sr) * 2.5);
    const rn = Math.min(1.1, Math.max(0, (c.rpm - c.idle) / span));
    const lifted = target < 0.15 && this.prevTarget >= 0.15 && this.peakLoadHold > 0.55;
    this.prevTarget = target;
    if (lifted && this.character !== 'ev') {
      if (rn > 0.42) {
        this.popsLeft = 2 + Math.floor((this.rand() + 1) * (this.p.drive + c.turbo));
        this.popWait = Math.floor(sr * (0.09 + (this.rand() + 1) * 0.06));
      }
      if (c.turbo > 0 && this.boost > 0.4) {
        this.bov = this.boost * c.turbo;
        this.bovPhase = 0;
      }
    }

    const rpmStep = (Math.max(c.idle * 0.6, c.rpm) - this.rpm) / n;
    const loadStep = (target - this.load) / n;
    if (this.character === 'ev') {
      this.processEv(left, right, c, rpmStep, loadStep);
      return;
    }

    const p = this.p;
    const load = this.load + loadStep * n * 0.5;
    const rpm = this.rpm + rpmStep * n * 0.5;
    const degPerSec = Math.max(1200, rpm * 6);
    // On load the blowdown is sharper and therefore brighter.
    const tauD = (p.decay * (1.15 - 0.3 * load)) / degPerSec;
    const tauA = (p.attack * (1.5 - 0.8 * load)) / degPerSec;
    const dSlow = Math.exp(-1 / (sr * tauD));
    const dFast = Math.exp(-1 / (sr * tauA));
    const lpHz = p.lpLow + p.lpHigh * load * (0.35 + 0.65 * rn) + 700 * rn;
    const lpK = 1 - Math.exp((-2 * Math.PI * Math.min(lpHz, sr * 0.45)) / sr);
    const pipeK = 1 - Math.exp((-2 * Math.PI * (900 + 2200 * load)) / sr);
    const d0 = Math.min(PIPE_LEN - 2, Math.max(2, Math.round(p.pipe[0] * sr)));
    const d1 = Math.min(PIPE_LEN - 2, Math.max(2, Math.round(p.pipe[1] * sr)));
    const idleness = (1 - Math.min(1, rn)) ** 3;
    const jit = p.jitter * (0.55 + 1.6 * idleness + 0.7 * (1 - load));
    const excite = 0.48 + 0.52 * load;
    const noise = p.noise * (0.45 + 0.75 * load);
    const drive = p.drive * (0.55 + 0.75 * load);
    const norm = 1 / Math.tanh(Math.max(0.6, drive * 0.8));
    const gain =
      p.level *
      (0.66 + 0.34 * load) *
      (0.78 + 0.22 * Math.min(1, rn)) *
      (1 + p.idleBoost * idleness * (1 - 0.6 * load));
    const intakeGain = p.intake * load * load * Math.min(1, rn + 0.15);
    const limiting = c.rpm >= c.redline - span * 0.012 && target > 0.6;
    const boostTarget = c.turbo > 0 ? load * Math.min(1, rn * 1.5) : 0;
    const count = p.angles.length;
    const dry = p.dry;
    const [g0, g1, g2] = [p.body[0][2], p.body[1][2], p.body[2][2]];

    for (let i = 0; i < n; i++) {
      this.rpm += rpmStep;
      this.load += loadStep;
      const dphi = this.rpm / (120 * sr);
      this.phase += dphi;

      let cut = 1;
      if (limiting) {
        this.limiterPhase += 21 / sr;
        if (this.limiterPhase % 1 < 0.55) cut = 0.06;
      }
      if (this.shiftCut > 0) {
        this.shiftCut--;
        cut = 0.12;
        if (this.shiftCut === 0 && this.shiftBang) {
          this.popEnv = 0.5 + 0.35 * p.drive * 0.5;
          this.shiftBang = 0;
        }
      }

      while (this.phase >= this.nextFire) {
        const k = this.cyl;
        const bank = p.banks[k];
        const frac = Math.min(1, (this.phase - this.nextFire) / Math.max(dphi, 1e-7));
        // A bank that fired only 90 degrees ago scavenges differently.
        const gap = (this.phase - this.lastFire[bank]) * 720;
        this.lastFire[bank] = this.phase;
        let amp = this.cylAmp[k] * excite * cut * (1 + this.rand() * jit * 2.4);
        if (gap < 100 && count === 8) amp *= 0.72;
        this.slow[bank] += amp * (1 - frac * (1 - dSlow));
        this.fast[bank] += amp * (1 - frac * (1 - dFast));
        this.cyl++;
        if (this.cyl >= count) {
          this.cyl = 0;
          this.phase -= 1;
          this.lastFire[0] -= 1;
          this.lastFire[1] -= 1;
        }
        this.nextFire = Math.max(
          this.cyl === 0 ? 0.0005 : 0,
          p.angles[this.cyl] / 720 + (this.rand() * jit * 0.22) / count + 0.001,
        );
      }

      // Backfire pops: unburnt fuel lighting in the pipe.
      if (this.popsLeft > 0 && --this.popWait <= 0) {
        this.popsLeft--;
        this.popEnv = 0.55 + (this.rand() + 1) * 0.3;
        this.popWait = Math.floor(sr * (0.035 + (this.rand() + 1) * 0.085));
      }
      let pop = 0;
      if (this.popEnv > 0.001) {
        pop = this.popEnv * this.rand();
        this.popEnv *= 0.9935;
      }

      let out0 = 0;
      let out1 = 0;
      for (let b = 0; b < 2; b++) {
        this.slow[b] *= dSlow;
        this.fast[b] *= dFast;
        const pulse = this.slow[b] - this.fast[b];
        let x = pulse * (1 + this.rand() * noise) + (b === 0 ? pop * 2.2 : pop * 1.4);
        const line = this.pipes[b];
        const delayed = line[(this.write - (b ? d1 : d0)) & PIPE_MASK];
        this.pipeLp[b] += pipeK * (delayed - this.pipeLp[b]);
        x -= p.refl * this.pipeLp[b];
        line[this.write] = x;
        // Soft clipping each bank before mixing keeps the uneven-bank character.
        const s = x * drive;
        const sat = (s / (1 + Math.abs(s))) * norm;
        if (b === 0) out0 = sat;
        else out1 = sat * p.bankGain;
      }
      this.write = (this.write + 1) & PIPE_MASK;

      const mono = out0 + out1;
      let y =
        mono * dry +
        this.bands[0].run(mono) * g0 * 2.2 +
        this.bands[1].run(mono) * g1 * 1.9 +
        this.bands[2].run(mono) * g2 * 1.6;
      this.lpA += lpK * (y - this.lpA);
      this.lpB += lpK * (this.lpA - this.lpB);
      y = this.lpB;

      // Induction roar: noise breathing at the firing frequency.
      const breathe = 0.55 + 0.45 * Math.cos(2 * Math.PI * this.phase * count);
      y += this.intakeBand.run(this.rand()) * breathe * intakeGain * 0.9;
      y += pop * 0.5;

      // DC / subsonic removal (two one-pole highpasses at about 30 Hz).
      this.dcY = y - this.dcX + 0.996 * this.dcY;
      this.dcX = y;
      this.dcY2 = this.dcY - this.dcX2 + 0.996 * this.dcY2;
      this.dcX2 = this.dcY;
      y = this.dcY2 * gain * 0.74;

      let turboOut = 0;
      if (c.turbo > 0) {
        this.boost += (boostTarget - this.boost) * (boostTarget > this.boost ? 2.2 : 5) * (1 / sr);
        const b = this.boost;
        this.whistlePhase += (1400 + b * 5600 + rn * 700) / sr;
        if (this.whistlePhase > 1) this.whistlePhase -= 1;
        turboOut =
          (Math.sin(2 * Math.PI * this.whistlePhase) * 0.022 + this.turboBand.run(this.rand()) * 0.09) *
          b *
          b *
          c.turbo;
      }
      if (this.bov > 0.01) {
        // Blow-off: hiss with compressor-surge flutter.
        this.bovPhase += (24 - 10 * this.bov) / sr;
        const flutter = 0.35 + 0.65 * Math.max(0, Math.cos(2 * Math.PI * this.bovPhase));
        turboOut += this.turboBand.run(this.rand()) * this.bov * flutter * 0.55;
        this.bov *= 1 - 7 / sr;
      }

      // Stereo width from the difference between the two exhausts.
      const side = (out0 - out1) * 0.035 * gain;
      left[i] = softClip(y + turboOut + side);
      right[i] = softClip(y + turboOut - side);
    }
  }

  private processEv(
    left: Float32Array,
    right: Float32Array,
    c: EngineControls,
    rpmStep: number,
    loadStep: number,
  ): void {
    const sr = this.sr;
    const e = this.ev;
    for (let i = 0; i < left.length; i++) {
      this.rpm += rpmStep;
      this.load += loadStep;
      const rev = this.rpm / 60;
      const rn = Math.min(1, Math.max(0, (this.rpm - c.idle) / Math.max(1, c.redline - c.idle)));
      // Motor order, its harmonic, the reduction-gear mesh and the inverter carrier.
      e[0] = (e[0] + (rev * 4) / sr) % 1;
      e[1] = (e[1] + (rev * 12) / sr) % 1;
      e[2] = (e[2] + (rev * 9.3) / sr) % 1;
      e[3] = (e[3] + (rev * 18.9) / sr) % 1;
      e[4] = (e[4] + 7900 / sr) % 1;
      const tau = 2 * Math.PI;
      const pull = 0.3 + 0.7 * this.load;
      const move = Math.min(1, rn * 6);
      const whine =
        Math.sin(tau * e[0]) * 0.11 +
        Math.sin(tau * e[1]) * 0.07 * pull +
        Math.sin(tau * e[2] + 2 * Math.sin(tau * e[0])) * 0.055 +
        Math.sin(tau * e[3]) * 0.03 * pull;
      const inverter = Math.sin(tau * e[4]) * Math.sin(tau * e[0]) * 0.02 * this.load;
      const hum = Math.sin(tau * e[0] * 0.5) * 0.022 * (1 - rn);
      const air = this.intakeBand.run(this.rand()) * (0.05 + 0.2 * rn * pull);
      const y = softClip((whine * pull * move + inverter + hum + air * move) * 1.85);
      left[i] = y;
      right[i] = y;
    }
  }
};

function softClip(x: number): number {
  if (x > 0.7) return 0.7 + 0.28 * Math.tanh((x - 0.7) / 0.28);
  if (x < -0.7) return -0.7 + 0.28 * Math.tanh((x + 0.7) / 0.28);
  return x;
}
