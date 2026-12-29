/**
 * HDR composite: scene, bloom, speed blur, nitro aberration, lens rain, night grade, vignette,
 * then tone mapping, grain and anti-aliasing. Everything that changes per frame is a uniform.
 */

import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import {
  float,
  floor,
  fract,
  hash,
  interleavedGradientNoise,
  length,
  luminance,
  max,
  mix,
  pass,
  renderOutput,
  screenCoordinate,
  screenSize,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { type Camera, type Renderer, RenderPipeline, type Scene, Vector2, Vector3 } from 'three/webgpu';
import type { TierConfig } from './quality';

export function gradeUniforms() {
  return {
    speed: uniform(0),
    nitro: uniform(0),
    /** Vanishing point of the radial effects in uv. */
    center: uniform(new Vector2(0.5, 0.5)),
    lens: uniform(0),
    time: uniform(0),
    /** 1 is black: covers the frames where a jump across town is still being built. */
    fade: uniform(0),
    shadow: uniform(new Vector3(1, 1, 1)),
    high: uniform(new Vector3(1, 1, 1)),
    lift: uniform(new Vector3(0, 0, 0)),
    saturation: uniform(1),
    vignette: uniform(0.3),
    grain: uniform(0.025),
    /** White flash for big hits, 0 with reduceFlashing. */
    flash: uniform(0),
  };
}
export type Grade = ReturnType<typeof gradeUniforms>;

export class Post {
  private readonly pipeline: RenderPipeline;
  private readonly bloomNode: ReturnType<typeof bloom> | null = null;
  private readonly scenePass: ReturnType<typeof pass>;

  constructor(renderer: Renderer, scene: Scene, camera: Camera, cfg: TierConfig, g: Grade, motionBlur: boolean) {
    const scenePass = pass(scene, camera);
    this.scenePass = scenePass;
    const colour = scenePass.getTextureNode('output');
    const base = uv();

    // water beads running over the lens
    const cells = vec2(screenSize.x.div(screenSize.y).mul(11), 11);
    const slide = base.add(vec2(0, g.time.mul(-0.035)));
    const id = floor(slide.mul(cells));
    const seed = id.x.mul(37.1).add(id.y.mul(91.7)).add(1000);
    const jitter = vec2(hash(seed), hash(seed.add(1)))
      .sub(0.5)
      .mul(0.5);
    const local = fract(slide.mul(cells)).sub(0.5).sub(jitter);
    const radius = hash(seed.add(2)).mul(0.22).add(0.06);
    const bead = smoothstep(radius, radius.mul(0.6), length(local)).mul(
      smoothstep(float(0.62), float(0.66), hash(seed.add(3))),
    );
    const warped = base.sub(local.mul(bead).mul(g.lens).mul(0.11));

    const toC = warped.sub(g.center);
    const aspect = screenSize.x.div(screenSize.y);
    const r = length(toC.mul(vec2(aspect, 1)));

    let c = colour.sample(warped).rgb;
    if (motionBlur && cfg.speedBlurTaps > 0) {
      const amount = g.speed.mul(smoothstep(float(0.28), float(0.95), r)).mul(0.085);
      const dither = interleavedGradientNoise(screenCoordinate);
      let sum = c;
      for (let i = 0; i < cfg.speedBlurTaps; i++) {
        const t = float(i).add(dither).div(cfg.speedBlurTaps);
        sum = sum.add(colour.sample(warped.sub(toC.mul(amount.mul(t)))).rgb);
      }
      c = sum.div(cfg.speedBlurTaps + 1);
    }
    // chromatic aberration, strongest at the edges while boosting
    const off = toC.mul(g.nitro.mul(0.011).add(0.0009)).mul(r);
    const sharp = colour.sample(warped).rgb;
    c = c.add(vec3(colour.sample(warped.add(off)).r.sub(sharp.r), 0, colour.sample(warped.sub(off)).b.sub(sharp.b)));
    c = max(c, vec3(0));

    if (cfg.bloom) {
      const b = bloom(colour, 0.6, 0.35, 0.9);
      b.setResolutionScale(cfg.bloomScale);
      this.bloomNode = b;
      c = c.add(b.rgb);
    }

    // split-tone grade in linear HDR
    const l = luminance(c);
    c = c.mul(mix(g.shadow, vec3(1), smoothstep(float(0), float(0.3), l)));
    c = c.mul(mix(vec3(1), g.high, smoothstep(float(0.25), float(1.4), l)));
    c = mix(vec3(luminance(c)), c, g.saturation);
    c = c.add(g.lift.mul(smoothstep(float(0.14), float(0), l)));
    c = c.mul(float(1).sub(g.vignette.mul(smoothstep(float(0.42), float(1.2), r))));
    c = c.add(bead.mul(g.lens).mul(0.02));
    c = c.add(vec3(g.flash));

    const mapped = renderOutput(vec4(max(c, vec3(0)), 1));
    let out = mapped.rgb;
    if (cfg.grain) {
      const n = hash(screenCoordinate.x.add(screenCoordinate.y.mul(2048)).add(floor(g.time.mul(24)).mul(7919)));
      out = out.add(n.sub(0.5).mul(g.grain));
    }
    const finalColour = vec4(out.mul(float(1).sub(g.fade)), 1);

    const pipeline = new RenderPipeline(renderer);
    pipeline.outputColorTransform = false;
    pipeline.outputNode = cfg.aa === 'smaa' ? smaa(finalColour) : cfg.aa === 'fxaa' ? fxaa(finalColour) : finalColour;
    this.pipeline = pipeline;
  }

  setBloom(strength: number, radius: number, threshold: number): void {
    const b = this.bloomNode;
    if (!b) return;
    b.strength.value = strength;
    b.radius.value = radius;
    b.threshold.value = threshold;
  }

  render(): void {
    this.pipeline.render();
  }

  dispose(): void {
    this.bloomNode?.dispose();
    this.scenePass.dispose();
    this.pipeline.dispose();
  }
}
