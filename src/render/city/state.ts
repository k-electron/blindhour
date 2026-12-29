/** Uniforms shared by every city material. One set per page: the game has one city. */
import { Color, DataTexture, NearestFilter, RGFormat, Vector2, Vector3, Vector4 } from 'three/webgpu';
import { uniform, uniformArray } from './tsl';

export const GRID = 25; // chunks per side: ceil(WORLD_HALF * 2 / CHUNK)
export const MAX_REFLECT = 40;

export const U = {
  time: uniform(0),
  /** Camera heading on the ground plane: what the headlights point at. */
  ahead: uniform(new Vector2(0, 1)),
  /** 0 full daylight .. 1 the dead of night. Drives lamps, windows, neon. */
  night: uniform(1),
  /** Road wetness 0..1. */
  wet: uniform(0.4),
  rain: uniform(0),
  /** Fraction of windows lit. */
  lit: uniform(0.3),
  zenith: uniform(new Color(0x05040f)),
  horizon: uniform(new Color(0x1b1236)),
  glow: uniform(new Color(0x4a2440)),
  sunDir: uniform(new Vector3(0.3, 0.6, 0.2)),
  sunColor: uniform(new Color(0x8fa6ff)),
  sunHalo: uniform(0.2),
  moon: uniform(1),
  stars: uniform(1),
  cloud: uniform(0.4),
  cloudColor: uniform(new Color(0x2a1830)),
  fogColor: uniform(new Color(0x120f26)),
  fogSun: uniform(new Color(0x120f26)),
  fogDensity: uniform(0.0016),
  /** A little light of its own so valley mist reads at night. */
  hazeLift: uniform(new Color(0x0c1024)),
  /** xz bounds (minX, minZ, maxX, maxZ) where the sea is not drawn. */
  hole: uniform(new Vector4(1, 1, 0, 0)),
};

/** Chunk mask: 255 where near geometry is shown, so the far LOD gets out of the way. */
export const maskData = new Uint8Array(GRID * GRID * 2);
export const maskTexture = new DataTexture(maskData, GRID, GRID, RGFormat);
maskTexture.magFilter = NearestFilter;
maskTexture.minFilter = NearestFilter;
maskTexture.needsUpdate = true;

/** Nearby light emitters that draw stretched reflections on wet surfaces. */
export const reflectA = Array.from({ length: MAX_REFLECT }, () => new Vector4());
export const reflectC = Array.from({ length: MAX_REFLECT }, () => new Vector4());
export const R = {
  a: uniformArray(reflectA, 'vec4'),
  c: uniformArray(reflectC, 'vec4'),
  count: uniform(0, 'int'),
};
