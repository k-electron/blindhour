/** Sky, sun or moon, fog and the reflection environment for each hour and weather, with cross-fades. */
import {
  type Camera,
  Color,
  DataTexture,
  DataUtils,
  DirectionalLight,
  EquirectangularReflectionMapping,
  HalfFloatType,
  HemisphereLight,
  LinearFilter,
  Mesh,
  PerspectiveCamera,
  RGBAFormat,
  SphereGeometry,
  Vector3,
} from 'three/webgpu';
import type { TimeOfDay, Weather } from '../../contracts/game';
import { skyMaterial } from './materials';
import type { Shared } from './shading';
import { U } from './state';
import {
  cameraPosition,
  dot,
  exp,
  float,
  fog,
  length,
  max,
  mix,
  type N,
  normalize,
  positionWorld,
  pow,
  sin,
  smoothstep,
  vec3,
} from './tsl';

interface Preset {
  zenith: number;
  horizon: number;
  glow: number;
  /** Compass bearing (rotation.y convention) and elevation in degrees. */
  azimuth: number;
  elevation: number;
  sun: number;
  sunPower: number;
  halo: number;
  moon: number;
  stars: number;
  cloud: number;
  cloudColor: number;
  fog: number;
  fogSun: number;
  density: number;
  hemiSky: number;
  hemiGround: number;
  hemi: number;
  night: number;
  wet: number;
  rain: number;
  lit: number;
}

const BASE: Record<TimeOfDay, Preset> = {
  blindhour: {
    zenith: 0x05071a,
    horizon: 0x1d1745,
    glow: 0x3d1c38,
    azimuth: 150,
    elevation: 34,
    sun: 0x8ea8ff,
    sunPower: 1.1,
    halo: 0.12,
    moon: 1,
    stars: 1,
    cloud: 0.42,
    cloudColor: 0x141030,
    fog: 0x171233,
    fogSun: 0x222550,
    density: 0.00135,
    hemiSky: 0x4a5cb0,
    hemiGround: 0x3a2216,
    hemi: 1.5,
    night: 1,
    wet: 0.55,
    rain: 0,
    lit: 0.3,
  },
  dusk: {
    zenith: 0x34508f,
    horizon: 0xf7a25a,
    glow: 0x7a2c10,
    azimuth: -84,
    elevation: 10,
    sun: 0xffa850,
    sunPower: 4.2,
    halo: 1,
    moon: 0,
    stars: 0,
    cloud: 0.45,
    cloudColor: 0x8a5468,
    fog: 0xc4825a,
    fogSun: 0xffb24e,
    density: 0.0017,
    hemiSky: 0xb59aa8,
    hemiGround: 0x9a6a40,
    hemi: 1.9,
    night: 0.3,
    wet: 0,
    rain: 0,
    lit: 0.22,
  },
  dawn: {
    zenith: 0x4d79bd,
    horizon: 0xf4cdbd,
    glow: 0x4a2a30,
    azimuth: 86,
    elevation: 16,
    sun: 0xffd4ae,
    sunPower: 2.9,
    halo: 0.6,
    moon: 0,
    stars: 0.05,
    cloud: 0.36,
    cloudColor: 0xd9a8ad,
    fog: 0xa9aec4,
    fogSun: 0xffd2b0,
    density: 0.00085,
    hemiSky: 0xa9c1ee,
    hemiGround: 0x7a6656,
    hemi: 1.5,
    night: 0.18,
    wet: 0.22,
    rain: 0,
    lit: 0.14,
  },
};

const grey = new Color();
const dull = (hex: number, amount: number, scale: number) => {
  grey.setHex(hex);
  const l = grey.r * 0.3 + grey.g * 0.55 + grey.b * 0.15;
  grey.r += (l - grey.r) * amount;
  grey.g += (l - grey.g) * amount;
  grey.b += (l * 1.08 - grey.b) * amount;
  return grey.multiplyScalar(scale).getHex();
};

export function preset(time: TimeOfDay, weather: Weather): Preset {
  const p = { ...BASE[time] };
  const day = time !== 'blindhour';
  if (weather === 'rain') {
    p.zenith = dull(p.zenith, 0.6, 0.65);
    p.horizon = dull(p.horizon, 0.55, day ? 0.5 : 0.85);
    p.fog = dull(p.fog, 0.5, day ? 0.6 : 0.95);
    p.fogSun = dull(p.fogSun, 0.5, 0.65);
    p.cloudColor = dull(p.cloudColor, 0.5, day ? 0.7 : 1.1);
    p.sunPower *= 0.3;
    p.halo *= 0.2;
    p.moon *= 0.15;
    p.stars = 0;
    p.cloud = 1;
    p.density *= 1.65;
    p.hemi *= 1.12;
    p.wet = 1;
    p.rain = 1;
  } else if (weather === 'fog') {
    // lit murk: lamps and signs tint the air, and the sky closes down to meet it
    p.fog = dull(p.fog, 0.2, p.night > 0.5 ? 2.4 : 1.45);
    p.horizon = p.fog;
    p.zenith = dull(p.zenith, 0.4, 1.3);
    p.sunPower *= 0.55;
    p.stars = 0;
    p.cloud = 0.6;
    p.density = Math.max(p.density * 3.4, 0.0062);
    p.wet = Math.max(p.wet, 0.45);
  }
  return p;
}

const COLORS = ['zenith', 'horizon', 'glow', 'sun', 'cloudColor', 'fog', 'fogSun', 'hemiSky', 'hemiGround'] as const;
const NUMBERS = [
  'azimuth',
  'elevation',
  'sunPower',
  'halo',
  'moon',
  'stars',
  'cloud',
  'density',
  'hemi',
  'night',
  'wet',
  'rain',
  'lit',
] as const;

interface State {
  c: Color[];
  n: number[];
}

const toState = (p: Preset): State => ({ c: COLORS.map((k) => new Color(p[k])), n: NUMBERS.map((k) => p[k]) });

const ENV_W = 128;
const ENV_H = 64;

export class Atmosphere {
  readonly sun = new DirectionalLight(0xffffff, 1);
  readonly hemi = new HemisphereLight(0xffffff, 0x000000, 1);
  readonly sky: Mesh;
  readonly environment: DataTexture;
  readonly fogNode: N;
  private now = toState(preset('blindhour', 'clear'));
  private goal = toState(preset('blindhour', 'clear'));
  private blending = false;
  private envData = new Uint16Array(ENV_W * ENV_H * 4);
  private dir = new Vector3();
  private right = new Vector3();
  private upv = new Vector3();
  private focus = new Vector3();
  private shadowSpan = 72;

  constructor(shared: Shared, shadows: boolean, mapSize: number) {
    this.sky = new Mesh(new SphereGeometry(1, 48, 24), skyMaterial(shared));
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -100;
    this.sky.name = 'sky';
    this.sky.scale.setScalar(5000);

    const s = this.sun;
    const c = s.shadow.camera;
    c.near = 10;
    c.far = 520;
    c.left = c.bottom = -this.shadowSpan;
    c.right = c.top = this.shadowSpan;
    s.shadow.bias = -0.0004;
    s.shadow.normalBias = 0.6;
    s.shadow.radius = 2.5;
    this.setShadows(shadows ? mapSize : 0);

    const env = new DataTexture(this.envData, ENV_W, ENV_H, RGBAFormat, HalfFloatType);
    env.mapping = EquirectangularReflectionMapping;
    env.magFilter = env.minFilter = LinearFilter;
    env.generateMipmaps = false;
    this.environment = env;

    const view = positionWorld.sub(cameraPosition);
    const d = length(view);
    const v = view.div(max(d, 0.001));
    const flat = normalize(vec3(U.sunDir.x, 0, U.sunDir.z));
    const toSun = pow(max(dot(normalize(vec3(v.x, 0, v.z)), flat), 0), 4);
    const colour = mix(U.fogColor, U.fogSun, toSun);
    // haze pools low, so towers stand out of it
    const height = exp(max(positionWorld.y.sub(14), 0).mul(-0.007));
    // from high up the air below is thin enough to read the city's lights
    const below = cameraPosition.y.sub(positionWorld.y);
    const lookingDown = smoothstep(70, 190, cameraPosition.y).mul(smoothstep(40, 110, below));
    const depth = max(d.sub(25), 0)
      .mul(U.fogDensity)
      .mul(height.mul(0.8).add(0.2))
      .mul(mix(1, 0.3, lookingDown));
    const factor = float(1).sub(exp(pow(depth, 1.3).negate()));
    // mist lying in the hollows under the canyon roads
    const wisps = sin(positionWorld.x.mul(0.017).add(sin(positionWorld.z.mul(0.011)).mul(2)))
      .mul(sin(positionWorld.z.mul(0.023).add(U.time.mul(0.05))))
      .mul(0.35)
      .add(0.65);
    const mist = smoothstep(-1500, -1800, positionWorld.z)
      .mul(smoothstep(12, 45, below))
      .mul(smoothstep(30, 150, d))
      .mul(wisps)
      .mul(0.75);
    const mistColour = U.fogColor.mul(1.5).add(U.hazeLift);
    this.fogNode = fog(mix(colour, mistColour, mist), factor.add(float(1).sub(factor).mul(mist)));
    this.apply();
    this.paintEnvironment();
  }

  /** Map size of the one shadow the sun casts, or 0 for none. */
  setShadows(size: number): void {
    const s = this.sun;
    s.castShadow = size > 0;
    if (!size || s.shadow.mapSize.x === size) return;
    s.shadow.mapSize.set(size, size);
    s.shadow.map?.dispose();
    s.shadow.map = null;
  }

  set(time: TimeOfDay, weather: Weather, instant: boolean): void {
    const p = preset(time, weather);
    this.goal = toState(p);
    if (instant) {
      for (let i = 0; i < COLORS.length; i++) this.now.c[i].copy(this.goal.c[i]);
      for (let i = 0; i < NUMBERS.length; i++) this.now.n[i] = this.goal.n[i];
      this.blending = false;
      this.apply();
    } else this.blending = true;
    this.paintEnvironment();
  }

  private get(key: (typeof NUMBERS)[number]): number {
    return this.now.n[NUMBERS.indexOf(key)];
  }

  private color(key: (typeof COLORS)[number]): Color {
    return this.now.c[COLORS.indexOf(key)];
  }

  private direction(azimuth: number, elevation: number, out: Vector3): Vector3 {
    const a = (azimuth * Math.PI) / 180;
    const e = (elevation * Math.PI) / 180;
    return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
  }

  private apply(): void {
    U.zenith.value.copy(this.color('zenith'));
    U.horizon.value.copy(this.color('horizon'));
    U.glow.value.copy(this.color('glow'));
    U.sunColor.value.copy(this.color('sun'));
    U.cloudColor.value.copy(this.color('cloudColor'));
    U.fogColor.value.copy(this.color('fog'));
    U.fogSun.value.copy(this.color('fogSun'));
    U.sunHalo.value = this.get('halo');
    U.moon.value = this.get('moon');
    U.stars.value = this.get('stars');
    U.cloud.value = this.get('cloud');
    U.fogDensity.value = this.get('density');
    U.night.value = this.get('night');
    U.wet.value = this.get('wet');
    U.rain.value = this.get('rain');
    U.lit.value = this.get('lit');
    this.direction(this.get('azimuth'), this.get('elevation'), U.sunDir.value);
    this.sun.color.copy(this.color('sun'));
    this.sun.intensity = this.get('sunPower');
    this.hemi.color.copy(this.color('hemiSky'));
    this.hemi.groundColor.copy(this.color('hemiGround'));
    this.hemi.intensity = this.get('hemi');
  }

  /** A tiny equirectangular sky, with the city's lights around the horizon, for glossy things. */
  private paintEnvironment(): void {
    const g = this.goal;
    const c = (k: (typeof COLORS)[number]) => g.c[COLORS.indexOf(k)];
    const n = (k: (typeof NUMBERS)[number]) => g.n[NUMBERS.indexOf(k)];
    const zenith = c('zenith');
    const horizon = c('horizon');
    const glow = c('glow');
    const sun = c('sun');
    const fogC = c('fog');
    const night = n('night');
    this.direction(n('azimuth'), n('elevation'), this.dir);
    const spots = [
      [1, 0.45, 0.1],
      [0.2, 0.75, 1],
      [1, 0.2, 0.45],
      [1, 0.7, 0.35],
    ];
    const half = DataUtils.toHalfFloat;
    for (let y = 0; y < ENV_H; y++) {
      const lat = ((y + 0.5) / ENV_H - 0.5) * Math.PI;
      const dy = Math.sin(lat);
      const cl = Math.cos(lat);
      for (let x = 0; x < ENV_W; x++) {
        const lon = ((x + 0.5) / ENV_W - 0.5) * Math.PI * 2;
        const dx = Math.cos(lon) * cl;
        const dz = Math.sin(lon) * cl;
        const up = Math.max(0, dy) ** 0.42;
        const haze = Math.exp(-Math.abs(dy) * 9);
        const s = Math.max(0, dx * this.dir.x + dy * this.dir.y + dz * this.dir.z);
        const disc = (s ** 6 * 0.35 + s ** 60 * 2) * n('halo') + s ** 200 * 2 * n('moon');
        let r = horizon.r + (zenith.r - horizon.r) * up + glow.r * haze + sun.r * disc;
        let gg = horizon.g + (zenith.g - horizon.g) * up + glow.g * haze + sun.g * disc;
        let b = horizon.b + (zenith.b - horizon.b) * up + glow.b * haze + sun.b * disc;
        if (dy < 0) {
          const t = Math.min(1, -dy * 7);
          const floor = 0.45;
          r += (fogC.r * floor - r) * t;
          gg += (fogC.g * floor - gg) * t;
          b += (fogC.b * floor - b) * t;
        }
        // neon and lamps: bright patches low on the horizon, what paintwork picks up at night
        if (dy > -0.06 && dy < 0.2) {
          const cell = Math.floor(x / 3);
          const h = Math.sin(cell * 91.7 + Math.floor(y / 2) * 47.3) * 43758.5453;
          const f = h - Math.floor(h);
          if (f > 0.72) {
            const col = spots[Math.floor(f * 97) % spots.length];
            const k = night * (f - 0.72) * 2.5;
            r += col[0] * k;
            gg += col[1] * k;
            b += col[2] * k;
          }
        }
        const o = (y * ENV_W + x) * 4;
        this.envData[o] = half(r);
        this.envData[o + 1] = half(gg);
        this.envData[o + 2] = half(b);
        this.envData[o + 3] = half(1);
      }
    }
    this.environment.needsUpdate = true;
    this.environment.needsPMREMUpdate = true;
  }

  update(dt: number, camera: Camera, x: number, y: number, z: number): void {
    if (this.blending) {
      const k = 1 - Math.exp(-1.3 * dt);
      let left = 0;
      for (let i = 0; i < COLORS.length; i++) {
        const a = this.now.c[i];
        const b = this.goal.c[i];
        a.lerp(b, k);
        left += Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
      }
      for (let i = 0; i < NUMBERS.length; i++) {
        const b = this.goal.n[i];
        // bearings take the short way round
        let diff = b - this.now.n[i];
        if (i === 0) diff = ((((diff + 180) % 360) + 360) % 360) - 180;
        this.now.n[i] += diff * k;
        left += Math.abs(diff) * (i === 7 ? 100 : 0.01);
      }
      if (left < 0.01) this.blending = false;
      this.apply();
    }
    this.sky.position.copy(camera.position);
    if (camera instanceof PerspectiveCamera) this.sky.scale.setScalar(camera.far * 0.92);

    // one tight shadow map that follows the player, snapped to whole texels so edges do not crawl
    const dir = this.dir.copy(U.sunDir.value);
    if (dir.y < 0.14) dir.y = 0.14;
    dir.normalize();
    this.right.set(dir.z, 0, -dir.x).normalize();
    this.upv.crossVectors(dir, this.right);
    this.focus.set(x, y, z);
    const texel = (this.shadowSpan * 2) / this.sun.shadow.mapSize.x;
    const a = this.focus.dot(this.right);
    const b = this.focus.dot(this.upv);
    this.focus.addScaledVector(this.right, Math.round(a / texel) * texel - a);
    this.focus.addScaledVector(this.upv, Math.round(b / texel) * texel - b);
    this.sun.target.position.copy(this.focus);
    this.sun.position.copy(this.focus).addScaledVector(dir, 260);
    this.sun.target.updateMatrixWorld();
  }

  dispose(): void {
    this.sky.geometry.dispose();
    this.environment.dispose();
    this.sun.dispose();
    this.hemi.dispose();
  }
}
