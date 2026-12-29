/** Heightfield: authored landforms plus noise, then carved so roads sit on smooth shoulders. */
import type { RoadEdge, RoadNode, Surface } from '../contracts/world';
import { SEA_LEVEL, WORLD_HALF } from '../contracts/world';
import { smoothstep } from '../core/math';
import { hash2 } from '../core/rng';
import { coastDistance, districtAt } from './layout';

export const CELL = 4;
export const N = (WORLD_HALF * 2) / CELL + 1;
const COARSE = 8;
const NC = (WORLD_HALF * 2) / COARSE + 1;

export function noise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return (a + (b - a) * u + (c - a + (a - b - c + d) * u) * v) * 2 - 1;
}

/** Land height before any road touches it. */
export function makeBaseHeight(seed: number): (x: number, z: number) => number {
  return (x, z) => {
    const coast = coastDistance(x, z);
    if (coast <= 0) return -1.6 - Math.min(14, -coast * 0.07);
    let h = 8 + 2.6 * noise(x / 520, z / 520, seed) + 0.8 * noise(x / 190, z / 190, seed + 1);
    // Downtown sits on a low rise, so the tunnel beneath it stays dry.
    h += 3 * smoothstep(1000, 450, Math.hypot(x, z));
    let mountain = 0;
    if (z < -1450) {
      const m = smoothstep(-1500, -2450, z) * smoothstep(1500, 250, x);
      if (m > 0) {
        const px = (x + 1150) / 1000;
        const pz = (z + 2660) / 850;
        const ridged = 1 - Math.abs(noise(x / 330, z / 330, seed + 2));
        const crag = noise(x / 110, z / 110, seed + 3);
        mountain = m * (105 + 195 * Math.exp(-px * px - pz * pz) + 42 * ridged + 12 * crag);
      }
      const ne = smoothstep(-1900, -2800, z) * smoothstep(-200, 900, x);
      mountain = Math.max(mountain, ne * (110 + 55 * noise(x / 420, z / 420, seed + 4)));
      // A last wall of peaks closes the northern edge.
      mountain += smoothstep(-2850, -3200, z) * 70;
    }
    if (x > 2750)
      mountain = Math.max(mountain, smoothstep(2750, 3180, x) * (75 + 30 * noise(x / 260, z / 260, seed + 5)));
    h += mountain;
    // Beaches in the west and south-west, a hard quay in the Sump, cliffs under the mountains.
    const quay = z > 2000 && x > -100 && x < 2600;
    if (quay) h = 3.2 + (h - 3.2) * smoothstep(0, 380, coast);
    else if (mountain > 30) h *= 0.35 + 0.65 * smoothstep(0, 90, coast);
    else if (coast < 190) h = 0.6 + (h - 0.6) * smoothstep(0, 190, coast);
    return h;
  };
}

export class Terrain {
  readonly h = new Float32Array(N * N);
  private readonly surf = new Uint8Array(NC * NC);

  constructor(base: (x: number, z: number) => number) {
    const coarse = new Float32Array(NC * NC);
    for (let j = 0; j < NC; j++)
      for (let i = 0; i < NC; i++) coarse[j * NC + i] = base(i * COARSE - WORLD_HALF, j * COARSE - WORLD_HALF);
    for (let j = 0; j < N; j++) {
      const j0 = Math.min(NC - 2, j >> 1);
      const fj = j / 2 - j0;
      for (let i = 0; i < N; i++) {
        const i0 = Math.min(NC - 2, i >> 1);
        const fi = i / 2 - i0;
        const k = j0 * NC + i0;
        const top = coarse[k] + (coarse[k + 1] - coarse[k]) * fi;
        const bot = coarse[k + NC] + (coarse[k + NC + 1] - coarse[k + NC]) * fi;
        this.h[j * N + i] = top + (bot - top) * fj;
      }
    }
  }

  height(x: number, z: number): number {
    let u = (x + WORLD_HALF) / CELL;
    let v = (z + WORLD_HALF) / CELL;
    u = u < 0 ? 0 : u > N - 1.001 ? N - 1.001 : u;
    v = v < 0 ? 0 : v > N - 1.001 ? N - 1.001 : v;
    const i = u | 0;
    const j = v | 0;
    const fu = u - i;
    const fv = v - j;
    const k = j * N + i;
    const h = this.h;
    const top = h[k] + (h[k + 1] - h[k]) * fu;
    const bot = h[k + N] + (h[k + N + 1] - h[k + N]) * fu;
    return top + (bot - top) * fv;
  }

  surface(x: number, z: number, h: number): Surface {
    if (h < SEA_LEVEL) return 'water';
    const i = Math.max(0, Math.min(NC - 1, Math.round((x + WORLD_HALF) / COARSE)));
    const j = Math.max(0, Math.min(NC - 1, Math.round((z + WORLD_HALF) / COARSE)));
    return SURFACES[this.surf[j * NC + i]];
  }

  paintSurfaces(): void {
    for (let j = 0; j < NC; j++) {
      const z = j * COARSE - WORLD_HALF;
      for (let i = 0; i < NC; i++) {
        const x = i * COARSE - WORLD_HALF;
        const h = this.height(x, z);
        const coast = coastDistance(x, z);
        const d = districtAt(x, z);
        let s = GRASS;
        if (h > 24) s = d === 'ridge' && noise(x / 90, z / 90, 91) > 0.25 ? DIRT : GRASS;
        else if (coast < 90 && !(d === 'sump' && z > 2000)) s = SAND;
        else if (d === 'sump') s = CONCRETE;
        else if (d === 'crown' && Math.abs(x) < 800 && Math.abs(z) < 720) {
          s = Math.abs(x) < 132 && z < 30 && z > -122 ? GRASS : CONCRETE;
        } else if (d === 'lantern' && x > 800 && x < 2000 && z > -1550) s = CONCRETE;
        this.surf[j * NC + i] = s;
      }
    }
  }

  /**
   * Flatten the land to each road with a flat verge and a blended shoulder. Elevated decks and tunnels only
   * keep the land from poking through them.
   */
  carve(edges: RoadEdge[], nodes: RoadNode[]): void {
    const size = N * N;
    const core = new Float32Array(size).fill(Infinity);
    const coreD = new Float32Array(size).fill(Infinity);
    const acc = new Float32Array(size);
    const wsum = new Float32Array(size);
    const influence = new Float32Array(size);
    const ceiling = new Float32Array(size).fill(Infinity);
    const h = this.h;
    const VERGE = 6.5;

    const stamp = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, hw: number) => {
      // Probe how far the land sits from the deck to bound the shoulder.
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      const my = (ay + by) / 2;
      let gap = Math.abs(this.height(mx, mz) - my);
      for (const [ox, oz] of PROBES) gap = Math.max(gap, Math.abs(this.height(mx + ox, mz + oz) - my));
      const maxBlend = gap < 4 ? 14 : Math.min(60, gap * 1.7 + 4);
      const reach = hw + VERGE + maxBlend;
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx) - reach + WORLD_HALF) / CELL));
      const i1 = Math.min(N - 1, Math.floor((Math.max(ax, bx) + reach + WORLD_HALF) / CELL));
      const j0 = Math.max(0, Math.ceil((Math.min(az, bz) - reach + WORLD_HALF) / CELL));
      const j1 = Math.min(N - 1, Math.floor((Math.max(az, bz) + reach + WORLD_HALF) / CELL));
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz || 1e-6;
      const far = (hw + VERGE + maxBlend) ** 2;
      for (let j = j0; j <= j1; j++) {
        const z = j * CELL - WORLD_HALF;
        for (let i = i0; i <= i1; i++) {
          const x = i * CELL - WORLD_HALF;
          let t = ((x - ax) * dx + (z - az) * dz) / l2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = x - ax - dx * t;
          const ez = z - az - dz * t;
          const d2 = ex * ex + ez * ez;
          if (d2 > far) continue;
          const d = Math.sqrt(d2) - hw;
          const k = j * N + i;
          const y = ay + (by - ay) * t - 0.06;
          if (d <= VERGE) {
            // Nearest road wins inside the verge; a lower one next to it still cannot be buried.
            if (d < coreD[k]) {
              coreD[k] = d;
              core[k] = y;
            }
            if (d <= 4.5 && y < ceiling[k]) ceiling[k] = y;
          } else {
            const diff = Math.abs(y - h[k]);
            const blend = diff < 6 ? 14 : Math.min(maxBlend, diff * 1.7 + 4);
            const u = (d - VERGE) / blend;
            if (u >= 1) continue;
            const inf = 1 - u * u * (3 - 2 * u);
            if (inf > influence[k]) influence[k] = inf;
            const q = 1 / (d - VERGE + 1);
            const w = q * q * q * inf;
            acc[k] += y * w;
            wsum[k] += w;
          }
        }
      }
    };

    for (const e of edges) {
      const p = e.pts;
      const hw = e.width / 2;
      const n = e.cum.length;
      for (let i = 1; i < n; i++) {
        const a = (i - 1) * 3;
        const b = i * 3;
        if (e.tunnel) continue;
        const lowDeck = e.bridge && p[a + 1] - this.height(p[a], p[a + 2]) < 2.2;
        if (e.bridge && !lowDeck) continue;
        stamp(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], hw);
      }
    }
    for (const nd of nodes)
      if (nd.pad > 0 && nd.y - this.height(nd.x, nd.z) < 3) stamp(nd.x, nd.y, nd.z, nd.x, nd.y, nd.z, nd.pad);

    for (let k = 0; k < size; k++) {
      if (coreD[k] !== Infinity) h[k] = Math.min(core[k], ceiling[k]);
      else if (wsum[k] > 0) h[k] += (acc[k] / wsum[k] - h[k]) * influence[k];
    }
  }
}

const PROBES: Array<[number, number]> = [
  [28, 0],
  [-28, 0],
  [0, 28],
  [0, -28],
];
const GRASS = 0;
const CONCRETE = 1;
const DIRT = 2;
const SAND = 3;
const SURFACES: Surface[] = ['grass', 'concrete', 'dirt', 'sand'];
