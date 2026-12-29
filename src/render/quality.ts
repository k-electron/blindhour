/** Quality tiers and the 'auto' controller that trades resolution, then tier, for frame time. */
import type { Settings } from '../contracts/game';
import type { Tier } from '../contracts/render';

export interface TierConfig {
  tier: Tier;
  /** Cap on device pixel ratio. */
  maxPixelRatio: number;
  minPixelRatio: number;
  bloom: boolean;
  bloomScale: number;
  aa: 'none' | 'fxaa' | 'smaa';
  /** Metres beyond which cars draw as LOD1. */
  lodDistance: number;
  /** Metres beyond which other cars get the cheap wheels. */
  wheelDistance: number;
  /** Metres beyond which other cars are not drawn at all. */
  drawDistance: number;
  /** Cube camera resolution for the player's paint; 0 uses the city environment. */
  reflections: number;
  /** Real scene lights (player headlight, police splash). */
  headlight: boolean;
  policeLights: number;
  /** Multiplier on particle counts. */
  particles: number;
  speedBlurTaps: number;
  grain: boolean;
  /** Planar mirror on the showroom floor. */
  mirror: boolean;
}

export const TIERS: Record<Tier, TierConfig> = {
  low: {
    tier: 'low',
    maxPixelRatio: 1,
    minPixelRatio: 0.6,
    bloom: true,
    bloomScale: 0.25,
    aa: 'fxaa',
    lodDistance: 12,
    wheelDistance: 5,
    drawDistance: 180,
    reflections: 0,
    headlight: false,
    policeLights: 0,
    particles: 0.4,
    speedBlurTaps: 4,
    grain: false,
    mirror: false,
  },
  medium: {
    tier: 'medium',
    maxPixelRatio: 1.25,
    minPixelRatio: 0.7,
    bloom: true,
    bloomScale: 0.4,
    aa: 'fxaa',
    lodDistance: 30,
    wheelDistance: 7,
    drawDistance: 300,
    reflections: 0,
    headlight: true,
    policeLights: 2,
    particles: 0.75,
    speedBlurTaps: 6,
    grain: true,
    mirror: false,
  },
  high: {
    tier: 'high',
    maxPixelRatio: 1.5,
    minPixelRatio: 0.85,
    bloom: true,
    bloomScale: 0.5,
    aa: 'smaa',
    lodDistance: 38,
    wheelDistance: 9,
    drawDistance: 420,
    reflections: 128,
    headlight: true,
    policeLights: 2,
    particles: 1,
    speedBlurTaps: 8,
    grain: true,
    mirror: true,
  },
  ultra: {
    tier: 'ultra',
    maxPixelRatio: 2,
    minPixelRatio: 1,
    bloom: true,
    bloomScale: 0.5,
    aa: 'smaa',
    lodDistance: 60,
    wheelDistance: 16,
    drawDistance: 600,
    reflections: 256,
    headlight: true,
    policeLights: 2,
    particles: 1,
    speedBlurTaps: 12,
    grain: true,
    mirror: true,
  },
};

const ORDER: Tier[] = ['low', 'medium', 'high', 'ultra'];

export function pickTier(quality: Settings['quality'], webgpu: boolean): Tier {
  if (quality !== 'auto') return quality;
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } };
  const mobile = nav.userAgentData?.mobile ?? matchMedia('(pointer: coarse)').matches;
  if (mobile) return 'low';
  if (!webgpu) return 'low';
  const cores = nav.hardwareConcurrency || 4;
  return cores >= 12 && (nav.deviceMemory ?? 4) >= 8 ? 'high' : 'medium';
}

/**
 * Watches frame time. Slow for a while: drop pixel ratio, then the tier. Comfortably fast for longer:
 * give pixel ratio back. Tiers never climb again, so the game does not oscillate.
 */
export class AutoQuality {
  enabled = false;
  tier: Tier = 'medium';
  /** Multiplies the tier's pixel ratio cap. */
  scale = 1;
  private ema = 1 / 60;
  private slow = 0;
  private fast = 0;
  private warmup = 3;

  reset(enabled: boolean, tier: Tier): void {
    this.enabled = enabled;
    this.tier = tier;
    this.scale = 1;
    this.slow = this.fast = 0;
    this.warmup = 3;
  }

  /** Returns 'ratio' or 'tier' when something changed. */
  sample(dt: number): 'ratio' | 'tier' | null {
    if (!this.enabled || dt <= 0 || dt > 0.25) return null;
    if (this.warmup > 0) {
      this.warmup -= dt;
      return null;
    }
    this.ema += (dt - this.ema) * 0.05;
    this.slow = this.ema > 0.022 ? this.slow + dt : 0;
    this.fast = this.ema < 0.0175 ? this.fast + dt : 0;
    const t = TIERS[this.tier];
    const floor = t.minPixelRatio / t.maxPixelRatio;
    if (this.slow > 2) {
      this.slow = 0;
      if (this.scale > floor + 0.01) {
        this.scale = Math.max(floor, this.scale - 0.12);
        return 'ratio';
      }
      const i = ORDER.indexOf(this.tier);
      if (i > 0) {
        this.tier = ORDER[i - 1];
        this.scale = 1;
        this.warmup = 3;
        return 'tier';
      }
    }
    if (this.fast > 6 && this.scale < 1) {
      this.fast = 0;
      this.scale = Math.min(1, this.scale + 0.08);
      return 'ratio';
    }
    return null;
  }
}
