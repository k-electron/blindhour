/** Shader building blocks: noise, the light map, stretched reflections and the analytic sky. */
import type { DataTexture, Texture } from 'three/webgpu';
import { WORLD_HALF } from '../../contracts/world';
import { MAP_SIZE } from './lights';
import { R, U } from './state';
import {
  abs,
  atan,
  cameraPosition,
  clamp,
  dot,
  exp,
  Fn,
  float,
  floor,
  fract,
  Loop,
  length,
  max,
  mix,
  type N,
  normalize,
  pow,
  select,
  sin,
  smoothstep,
  step,
  texture,
  vec2,
  vec3,
} from './tsl';

export interface Shared {
  detail: DataTexture;
  lightMap: Texture;
}

export const hash21 = (p: N): N => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
export const hash22 = (p: N): N =>
  fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))).mul(43758.5453));

/** Ground irradiance at a world xz, faded out beyond the light map's reach. */
export function lightAt(s: Shared, xz: N): N {
  const t = texture(s.lightMap, xz.add(WORLD_HALF).div(MAP_SIZE)).level(0).rgb;
  const near = smoothstep(380, 290, length(xz.sub(cameraPosition.xz)));
  // lamps only really count once it is dark
  return t.mul(t).mul(2).mul(near).mul(U.night);
}

/**
 * Light emitters mirrored in a flat wet surface at `pos`: narrow across, long towards the viewer.
 * `jitter` wobbles the streak sideways, `spread` stretches it, `soft` widens it on rough ground.
 */
export const streaks = Fn(([pos, jitter, spread, soft]: N[]) => {
  const d = pos.xz.sub(cameraPosition.xz);
  const dp = max(length(d), 0.5);
  const h = d.div(dp);
  const eye = cameraPosition.y.sub(pos.y);
  const slope = eye.div(dp);
  const sum = vec3(0).toVar();
  Loop(R.count, ({ i }: N) => {
    const a = R.a.element(i);
    const c = R.c.element(i);
    const lat = h.x.mul(a.y).sub(h.y.mul(a.x)).add(jitter);
    const x = lat.div(c.w.mul(a.z).add(soft));
    const image = eye.add(a.w.sub(pos.y)).mul(a.z);
    const de = slope.sub(image);
    const e = de.div(spread.mul(select(de.greaterThan(0), float(1), float(0.55))));
    const lx = float(1).div(x.mul(x).add(1));
    const le = float(1).div(e.mul(e).add(1));
    const front = smoothstep(0.86, 0.97, dot(h, a.xy));
    sum.addAssign(c.rgb.mul(lx.mul(lx).mul(le).mul(front)));
  });
  return sum;
});

/** Sky radiance along a unit direction. Used by the dome, glass, water and the far haze. */
export const skyColor = Fn(([dir]: N[]) => {
  const y = dir.y;
  const up = pow(clamp(y, 0, 1), 0.42);
  const base = mix(U.horizon, U.zenith, up).toVar();
  base.addAssign(U.glow.mul(exp(abs(y).mul(-9))));
  const s = max(dot(dir, U.sunDir), 0);
  const halo = pow(s, 6).mul(0.35).add(pow(s, 40).mul(0.6));
  base.addAssign(
    U.sunColor
      .mul(halo)
      .mul(U.sunHalo)
      .mul(exp(max(y, 0).mul(-2.5)).add(0.25)),
  );
  return mix(base, U.fogColor, smoothstep(0.02, -0.12, y));
});

/**
 * How hard the player's headlights hit something at `pos`: retroreflective paint, studs, posts and
 * signs light up with this, so the road reads at speed without flattening the night.
 */
export const retro = Fn(([pos]: N[]) => {
  const d = pos.xz.sub(cameraPosition.xz);
  const dist = max(length(d), 0.1);
  return smoothstep(190, 45, dist)
    .mul(smoothstep(0.55, 0.9, dot(d.div(dist), U.ahead)))
    .mul(smoothstep(0.15, 0.95, U.night));
});

/** Cheap azimuth, used by the sky for clouds and city silhouettes. */
export const azimuth = (dir: N): N => atan(dir.x, dir.z);

/** Anti-aliased band: 1 where |x| < half, given the pixel footprint `w`. */
export const band = (x: N, half: N | number, w: N): N => smoothstep(w, w.negate(), abs(x).sub(half));

/** Box-filtered square wave: share of each period that is "on". Fades to `duty` when sub-pixel. */
export function pulse(x: N, duty: number, w: N): N {
  const f = fract(x);
  const sharp = smoothstep(0, w, f).mul(smoothstep(float(duty).add(w), float(duty), f));
  return mix(sharp, float(duty), clamp(w.mul(2), 0, 1));
}

export const cell = (x: N): N => floor(x);
export const on = (edge: N | number, x: N): N => step(edge, x);
export const unit = (v: N): N => normalize(v);
export const nothing = vec3(0);
