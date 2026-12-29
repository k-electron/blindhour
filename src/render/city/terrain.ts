/** The ground between roads, the far landscape and the sea. */
import { BufferAttribute, BufferGeometry, Color } from 'three/webgpu';
import { CHUNK, type DistrictId, SEA_LEVEL, WORLD_HALF, type World } from '../../contracts/world';
import { Geo } from './geo';

export const groundGeo = () => new Geo({ color: 3, aKind: 3 });

const col = (hex: number) => {
  const c = new Color(hex);
  return [c.r, c.g, c.b] as const;
};
const PAVED: Record<DistrictId, readonly [number, number, number]> = {
  crown: col(0x505157),
  lantern: col(0x574a42),
  sump: col(0x716b60),
  saltway: col(0x6a6257),
  ridge: col(0x4c4636),
};
const NATURAL: Record<DistrictId, readonly [number, number, number]> = {
  crown: col(0x3a4a2e),
  lantern: col(0x4a4a2c),
  sump: col(0x4c4434),
  saltway: col(0x66693a),
  ridge: col(0x5a5630),
};
const SAND = col(0xb39a70);
const SEABED = col(0x2b3028);
const PAVED_SHARE: Record<DistrictId, number> = { crown: 1, lantern: 1, sump: 0.92, saltway: 0.12, ridge: 0 };

interface Bore {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  y: number;
  half: number;
}

export class Terrain {
  private world: World;
  private bores: Bore[] = [];

  constructor(world: World) {
    this.world = world;
    for (const e of world.edges) {
      if (!e.tunnel) continue;
      for (let i = 0; i + 1 < e.cum.length; i++) {
        const j = i * 3;
        this.bores.push({
          ax: e.pts[j],
          az: e.pts[j + 2],
          bx: e.pts[j + 3],
          bz: e.pts[j + 5],
          y: e.pts[j + 1],
          half: e.width / 2 + 2,
        });
      }
    }
  }

  /** Tunnel segments that reach into a square of ground: usually none. */
  private boresIn(x0: number, z0: number, size: number): Bore[] {
    return this.bores.filter((b) => {
      const m = b.half + 8;
      return (
        Math.max(b.ax, b.bx) + m >= x0 &&
        Math.min(b.ax, b.bx) - m <= x0 + size &&
        Math.max(b.az, b.bz) + m >= z0 &&
        Math.min(b.az, b.bz) - m <= z0 + size
      );
    });
  }

  /** True where a triangle would block a tunnel mouth. */
  private blocks(bores: Bore[], x: number, y: number, z: number, slack: number): boolean {
    for (const b of bores) {
      if (y < b.y - 1.5 || y > b.y + 9.5) continue;
      const dx = b.bx - b.ax;
      const dz = b.bz - b.az;
      const t = Math.max(0, Math.min(1, ((x - b.ax) * dx + (z - b.az) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(x - b.ax - dx * t, z - b.az - dz * t) < b.half + slack) return true;
    }
    return false;
  }

  /** Push one ground vertex; `l r n s` are the heights `e` metres west, east, north and south. */
  private vertex(out: Geo, x: number, z: number, y: number, e: number, l: number, r: number, n: number, s: number) {
    const d = this.world.district(x, z);
    let nx = l - r;
    let ny = 2 * e;
    let nz = n - s;
    const k = Math.hypot(nx, ny, nz);
    nx /= k;
    ny /= k;
    nz /= k;
    let paved = PAVED_SHARE[d] * (ny > 0.94 ? 1 : 0.2);
    const pc = PAVED[d];
    const nc = NATURAL[d];
    let cr = nc[0] + (pc[0] - nc[0]) * paved;
    let cg = nc[1] + (pc[1] - nc[1]) * paved;
    let cb = nc[2] + (pc[2] - nc[2]) * paved;
    if (y < SEA_LEVEL + 2.2 && (d === 'saltway' || d === 'ridge' || y < SEA_LEVEL - 0.5)) {
      const t = Math.max(0, Math.min(1, (SEA_LEVEL + 2.2 - y) / 1.4));
      const beach = y < SEA_LEVEL - 1.5 ? SEABED : SAND;
      cr += (beach[0] - cr) * t;
      cg += (beach[1] - cg) * t;
      cb += (beach[2] - cb) * t;
      paved *= 1 - t;
    }
    const rock = d === 'ridge' && y > 60 ? Math.min(0.5, (y - 60) / 160) : 0;
    out.v(x, y, z, nx, ny, nz, cr, cg, cb, paved, rock, 0);
  }

  /** One chunk of ground, built a few rows at a time so it can be spread over frames. */
  *chunk(cx: number, cz: number, step: number, out: Geo): Generator<void> {
    const n = CHUNK / step;
    const ox = cx * CHUNK - WORLD_HALF;
    const oz = cz * CHUNK - WORLD_HALF;
    // heights with one ring to spare: normals then cost no further terrain lookups
    const W = n + 3;
    const H = new Float32Array(W * W);
    for (let j = 0; j < W; j++) {
      for (let i = 0; i < W; i++) H[j * W + i] = this.world.terrain(ox + (i - 1) * step, oz + (j - 1) * step);
      if (j % 2 === 1) yield;
    }
    const h = (i: number, j: number) => H[(j + 1) * W + i + 1];
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const x = ox + i * step;
        const z = oz + j * step;
        this.vertex(out, x, z, h(i, j) - 0.1, step, h(i - 1, j), h(i + 1, j), h(i, j - 1), h(i, j + 1));
      }
      if (j % 4 === 3) yield;
    }
    const at = (i: number, j: number) => j * (n + 1) + i;
    const bores = this.boresIn(ox, oz, CHUNK);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const y = (h(i, j) + h(i + 1, j + 1)) / 2 - 0.1;
        if (bores.length && this.blocks(bores, ox + (i + 0.5) * step, y, oz + (j + 0.5) * step, step * 0.6)) continue;
        out.face(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
      }
      if (j % 16 === 15) yield;
    }
    // skirt: hides the step between this resolution and its neighbour's
    const edge = (ids: number[]) => {
      for (let k = 0; k < ids.length - 1; k++) {
        const a = ids[k] * out.stride;
        const b = ids[k + 1] * out.stride;
        const va = out.data.slice(a, a + out.stride);
        const vb = out.data.slice(b, b + out.stride);
        va[1] -= 7;
        vb[1] -= 7;
        const la = out.v(...va);
        const lb = out.v(...vb);
        out.face(ids[k], ids[k + 1], lb, la);
      }
    };
    const run = Array.from({ length: n + 1 }, (_, k) => k);
    edge(run.map((k) => at(k, 0)));
    edge(run.map((k) => at(n, k)));
    edge(run.map((k) => at(n - k, n)));
    edge(run.map((k) => at(0, n - k)));
  }

  /** Coarse land plus the main roads for one 1280 m sector of the whole map. */
  sector(sx: number, sz: number): BufferGeometry | null {
    const SIZE = CHUNK * 5;
    const step = 32;
    const n = SIZE / step;
    const ox = sx * SIZE - WORLD_HALF;
    const oz = sz * SIZE - WORLD_HALF;
    const g = groundGeo();
    let anyLand = false;
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const x = ox + i * step;
        const z = oz + j * step;
        const y = this.world.terrain(x, z) - 1.4;
        if (y > SEA_LEVEL - 3) anyLand = true;
        const t = this.world.terrain;
        this.vertex(g, x, z, y, step, t(x - step, z), t(x + step, z), t(x, z - step), t(x, z + step));
      }
    }
    const at = (i: number, j: number) => j * (n + 1) + i;
    if (anyLand) {
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) g.face(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
      }
    }
    // a shade up from real asphalt: this stand-in has no sky reflection to lift it
    const asphalt = col(0x4a4952);
    for (const e of this.world.edges) {
      const mid = (e.cum.length >> 1) * 3;
      if (Math.floor((e.pts[mid] - ox) / SIZE) !== 0 || Math.floor((e.pts[mid + 2] - oz) / SIZE) !== 0) continue;
      const half = e.width / 2 + 1.5;
      const stride = 5;
      let prev = -1;
      for (let k = 0; k < e.cum.length; k += k + stride < e.cum.length - 1 ? stride : 1) {
        const j = k * 3;
        const a = Math.max(0, k - 1) * 3;
        const b = Math.min(e.cum.length - 1, k + 1) * 3;
        const dx = e.pts[b] - e.pts[a];
        const dz = e.pts[b + 2] - e.pts[a + 2];
        const l = Math.hypot(dx, dz) || 1;
        const rx = (-dz / l) * half;
        const rz = (dx / l) * half;
        const y = e.pts[j + 1] + (e.bridge ? 0 : 0.03);
        const glow = e.cls === 'mountain' || e.cls === 'dirt' || e.cls === 'alley' ? 0.15 : 1;
        const i = g.v(e.pts[j] - rx, y, e.pts[j + 2] - rz, 0, 1, 0, ...asphalt, 1, 0, glow);
        g.v(e.pts[j] + rx, y, e.pts[j + 2] + rz, 0, 1, 0, ...asphalt, 1, 0, glow);
        if (prev >= 0) {
          g.face(prev, prev + 1, i + 1, i);
          if (e.bridge) {
            // deck edge gives bridges a silhouette from across the water
            for (const [s, t] of [
              [prev + 1, i + 1],
              [i, prev],
            ]) {
              const va = g.data.slice(s * g.stride, s * g.stride + g.stride);
              const vb = g.data.slice(t * g.stride, t * g.stride + g.stride);
              va[1] -= 2.5;
              vb[1] -= 2.5;
              const la = g.v(...va);
              const lb = g.v(...vb);
              g.face(s, la, lb, t);
            }
          }
        }
        prev = i;
      }
    }
    return g.build();
  }
}

export function seaPlane(): BufferGeometry {
  const g = new BufferGeometry();
  const s = 16000;
  g.setAttribute('position', new BufferAttribute(new Float32Array([-s, 0, -s, -s, 0, s, s, 0, s, s, 0, -s]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeBoundingSphere();
  return g;
}
