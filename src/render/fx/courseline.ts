/**
 * The line to follow, painted on the road: a flowing ribbon from the car into the distance, cyan when
 * flat out is fine, amber and then red through a braking zone. One mesh, rewritten in place.
 */

import {
  abs,
  attribute,
  cameraPosition,
  float,
  fract,
  length,
  max,
  mix,
  positionWorld,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Mesh,
  MeshBasicNodeMaterial,
  type Object3D,
  Sphere,
  Vector3,
} from 'three/webgpu';
import type { GroundHit, World } from '../../contracts/world';
import { clamp } from '../util';
import type { Clock } from './signs';

/** Metres of line drawn ahead of the car, and kept behind it. */
const AHEAD = 260;
const BEHIND = 14;
const ROWS = 128;
/** Half widths: the race line, and the quieter free-roam directions. */
const RACE_HALF = 2;
const GPS_HALF = 1.25;

const CYAN = new Color(0x36e0ff);
const AMBER = new Color(0xffb057);
const RED = new Color(0xff2d3f);

/** A polyline with what the ribbon needs at each point. */
class Path {
  readonly x: Float32Array;
  readonly z: Float32Array;
  /** Road height under the left edge, middle and right edge; NaN until asked for. */
  readonly y: Float32Array;
  readonly hint: Float32Array;
  readonly s: Float32Array;
  /** Fastest speed here that still leaves room to brake for what follows. */
  readonly limit: Float32Array;
  n = 0;

  constructor(capacity: number) {
    this.x = new Float32Array(capacity);
    this.z = new Float32Array(capacity);
    this.y = new Float32Array(capacity * 3);
    this.hint = new Float32Array(capacity);
    this.s = new Float32Array(capacity);
    this.limit = new Float32Array(capacity);
  }

  /** Fill from samples, adding a point half way between each pair. `s` runs on from `from`. */
  fill(pts: Float32Array | readonly number[], stride: 2 | 3, count: number, height: number, from: number): void {
    let n = 0;
    let s = from;
    for (let i = 0; i < count; i++) {
      const x = pts[i * stride];
      const z = pts[i * stride + stride - 1];
      const h = stride === 3 ? pts[i * 3 + 1] : height;
      if (i > 0) {
        const half = Math.hypot(x - this.x[n - 1], z - this.z[n - 1]) / 2;
        this.x[n] = (x + this.x[n - 1]) / 2;
        this.z[n] = (z + this.z[n - 1]) / 2;
        this.hint[n] = (h + this.hint[n - 1]) / 2;
        this.s[n++] = s += half;
        s += half;
      }
      this.x[n] = x;
      this.z[n] = z;
      this.hint[n] = h;
      this.s[n++] = s;
    }
    this.n = n;
    this.y.fill(Number.NaN, 0, n * 3);
  }

  /** Safe speed from the bend over the next 34 m, then worked backwards through the braking zones. */
  speeds(closed: boolean): void {
    const { n, x, z, s, limit } = this;
    for (let i = 0; i < n; i++) {
      let turn = 0;
      let run = 0;
      let prev = Number.NaN;
      let k = i;
      for (let step = 0; step < 14 && run < 34; step++) {
        let j = k + 1;
        if (j >= n) {
          if (!closed) break;
          j = 1;
          k = 0;
        }
        const dx = x[j] - x[k];
        const dz = z[j] - z[k];
        const l = Math.hypot(dx, dz);
        if (l > 0) {
          const h = Math.atan2(dx, dz);
          if (!Number.isNaN(prev)) {
            let d = Math.abs(h - prev) % (Math.PI * 2);
            if (d > Math.PI) d = Math.PI * 2 - d;
            turn += d;
          }
          prev = h;
          run += l;
        }
        k = j;
      }
      limit[i] = turn > 0.12 ? Math.sqrt((13 * Math.max(run, 8)) / turn) : 120;
    }
    for (let pass = closed ? 2 : 1; pass > 0; pass--) {
      if (closed) limit[n - 1] = Math.min(limit[n - 1], limit[0]);
      for (let i = n - 2; i >= 0; i--) {
        const reach = Math.sqrt(limit[i + 1] ** 2 + 2 * 12 * (s[i + 1] - s[i]));
        if (reach < limit[i]) limit[i] = reach;
      }
    }
  }
}

export class CourseLine {
  private readonly mesh: Mesh;
  private readonly position = new BufferAttribute(new Float32Array(ROWS * 9), 3);
  /** s along the line, -1..1 across it, metres ahead of the car. */
  private readonly line = new BufferAttribute(new Float32Array(ROWS * 9), 3);
  private readonly tint = new BufferAttribute(new Float32Array(ROWS * 9), 3);
  private readonly half = uniform(RACE_HALF);
  private readonly race = uniform(1);
  private readonly hit: GroundHit = { y: 0, nx: 0, ny: 1, nz: 0, surface: 'asphalt', edge: -1 };
  private rows = 0;
  private route: Path | null = null;
  private routeOf: Float32Array | null = null;
  private readonly guide = new Path(130);
  private guideOf: readonly number[] | null = null;

  constructor(scene: Object3D, time: Clock) {
    const g = new BufferGeometry();
    for (const a of [this.position, this.line, this.tint]) a.setUsage(DynamicDrawUsage);
    g.setAttribute('position', this.position);
    g.setAttribute('aLine', this.line);
    g.setAttribute('aTint', this.tint);
    const index: number[] = [];
    for (let r = 0; r < ROWS - 1; r++) {
      for (let c = 0; c < 2; c++) {
        const a = r * 3 + c;
        index.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
      }
    }
    g.setIndex(index);
    g.boundingSphere = new Sphere(new Vector3(), 1e7);
    this.mesh = new Mesh(g, this.material(time));
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
  }

  private material(time: Clock): MeshBasicNodeMaterial {
    const line = attribute('aLine', 'vec3');
    const tint = attribute('aTint', 'vec3');
    const a = abs(line.y);
    const metres = a.mul(this.half);
    const far = smoothstep(float(80), float(180), line.z);
    // chevrons pointing down the road: the arms trail the point
    const phase = fract(line.x.add(metres.mul(1.4)).sub(time.mul(11)).div(7));
    const sharp = smoothstep(0, 0.04, phase)
      .mul(smoothstep(0.42, 0.48, phase).oneMinus())
      .mul(smoothstep(0.72, 0.8, a).oneMinus());
    // far off the pattern would only shimmer
    const chevron = mix(sharp, float(0.45), far);
    const edge = smoothstep(0.8, 0.84, a).mul(smoothstep(0.91, 0.95, a).oneMinus());
    // a dark keyline outside the bright edge holds it against a pale, dry road
    const key = smoothstep(0.92, 0.96, a);

    const bright = mix(tint, vec3(1), float(0.25).mul(this.race));
    const body = mix(mix(tint.mul(0.85), bright.mul(1.3), chevron), tint.mul(1.4), edge);
    const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
    m.fog = false;
    m.colorNode = mix(body, vec3(0), key.mul(this.race));

    const fill = float(0.32).add(far.mul(0.35));
    const full = max(max(edge.mul(0.85), chevron.mul(0.8)), max(fill, key.mul(0.6)));
    const quiet = max(max(edge.mul(0.16), chevron.mul(0.5)), far.mul(0.16)).mul(key.oneMinus());
    const near = smoothstep(float(3), float(8), length(positionWorld.sub(cameraPosition)));
    m.opacityNode = mix(quiet, full, this.race)
      .mul(near)
      .mul(smoothstep(float(AHEAD - 60), float(AHEAD), line.z).oneMinus());
    m.polygonOffset = true;
    m.polygonOffsetFactor = -4;
    m.polygonOffsetUnits = -8;
    return m;
  }

  begin(): void {
    this.rows = 0;
  }

  commit(): void {
    this.mesh.visible = this.rows > 1;
    if (!this.mesh.visible) return;
    this.mesh.geometry.setDrawRange(0, (this.rows - 1) * 12);
    for (const a of [this.position, this.line, this.tint]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.rows * 9);
      a.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshBasicNodeMaterial).dispose();
  }

  /** The course from a little behind `routeS` to well ahead. `last` stops it at the flag. */
  course(
    pts: Float32Array,
    closed: boolean,
    total: number,
    routeS: number,
    last: boolean,
    speed: number,
    world: World,
  ): void {
    if (pts !== this.routeOf) {
      this.routeOf = pts;
      const count = pts.length / 3;
      // one allocation per event
      this.route = new Path(count * 2);
      this.route.fill(pts, 3, count, 0, 0);
      this.route.speeds(closed);
    }
    const p = this.route!;
    if (p.n < 2) return;
    this.half.value = RACE_HALF;
    this.race.value = 1;
    let from = routeS - BEHIND;
    // metres to add to p.s: -total while still behind the start line of a loop
    let lap = 0;
    if (from < 0) {
      if (closed) {
        from += total;
        lap = -total;
      } else from = 0;
    }
    let lo = 0;
    let hi = p.n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (p.s[mid] <= from) lo = mid;
      else hi = mid;
    }
    for (let i = lo; this.rows < ROWS; i++) {
      if (i >= p.n) {
        if (!closed || (last && lap >= 0)) break;
        // the last point is the first one again
        i = 1;
        lap += total;
      }
      const s = p.s[i] + lap;
      if (s - routeS > AHEAD) break;
      this.row(p, i, s, s - routeS, speed, world);
    }
  }

  /** Free-roam directions: [x,z,...] starting at the car. */
  gps(line: readonly number[], py: number, speed: number, world: World): void {
    const count = line.length >> 1;
    const p = this.guide;
    if (line !== this.guideOf) {
      this.guideOf = line;
      // measured back from the destination, so the pattern holds still while the car moves
      let remaining = 0;
      for (let i = 2; i < count * 2; i += 2) remaining += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
      p.fill(line, 2, Math.min(count, 64), py, -remaining);
      p.speeds(false);
    }
    this.half.value = GPS_HALF;
    this.race.value = 0;
    for (let i = 0; i < p.n && this.rows < ROWS; i++) {
      const ahead = p.s[i] - p.s[0];
      if (ahead > AHEAD) break;
      this.row(p, i, p.s[i], ahead, speed, world);
    }
  }

  private row(p: Path, i: number, s: number, ahead: number, speed: number, world: World): void {
    const a = i > 0 ? i - 1 : i;
    const b = i < p.n - 1 ? i + 1 : i;
    let dx = p.x[b] - p.x[a];
    let dz = p.z[b] - p.z[a];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    const half = this.half.value;
    const over = speed - p.limit[i];
    const c = over > 9 ? RED : over > 1 ? AMBER : CYAN;
    const o = this.rows++ * 9;
    const pos = this.position.array;
    const at = this.line.array;
    const col = this.tint.array;
    for (let k = 0; k < 3; k++) {
      const side = k - 1;
      // right of travel is (-dz, dx)
      const x = p.x[i] - dz * half * side;
      const z = p.z[i] + dx * half * side;
      let y = p.y[i * 3 + k];
      if (Number.isNaN(y)) {
        const hint = p.hint[i];
        y = world.ground(x, z, hint + 0.5, this.hit).y;
        // past the edge of a deck or a cut bank: stay with the road
        if (Math.abs(y - hint) > 1.2) y = hint;
        // a route carries heights; directions have to feel their way along
        if (k === 1 && p === this.guide && i < p.n - 1) p.hint[i + 1] = y;
        p.y[i * 3 + k] = y;
      }
      const v = o + k * 3;
      pos[v] = x;
      pos[v + 1] = y + 0.07;
      pos[v + 2] = z;
      at[v] = s;
      at[v + 1] = side;
      at[v + 2] = clamp(ahead, -BEHIND, AHEAD);
      col[v] = c.r;
      col[v + 1] = c.g;
      col[v + 2] = c.b;
    }
  }
}
