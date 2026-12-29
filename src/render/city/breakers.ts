/** Pursuit breakers: set-pieces that come down on whoever is chasing you. */
import { type BufferGeometry, Group, type Material, Mesh, Vector3 } from 'three/webgpu';
import type { PursuitBreaker, World } from '../../contracts/world';
import type { Halo } from './buildings';
import { waterTank } from './buildings';
import { beam, box, type Geo } from './geo';
import type { Emitter } from './lights';
import { MODE } from './materials';
import { furnitureGeo, paint } from './roads';

interface Part {
  mesh: Mesh;
  pivot: Vector3;
  /** Tip about the local x axis (forward) and z axis (sideways), radians. */
  tipX: number;
  tipZ: number;
  drop: number;
  delay: number;
}

interface Built {
  def: PursuitBreaker;
  group: Group;
  parts: Part[];
  emitters: Emitter[];
  t: number;
}

const steel = paint(0.12, 0.125, 0.14);
const dark = paint(0.035, 0.035, 0.04);
const red = paint(0.3, 0.02, 0.015);
const white = paint(0.45, 0.45, 0.43);
/** Pulsing red-orange: the colour that means "drive through me". */
const mark = paint(0.3, 0.05, 0.01, 3.2, MODE.amber, 1, 0.2, 0.05);

export class Breakers {
  readonly group = new Group();
  readonly emitters: Emitter[] = [];
  readonly halos: Halo[] = [];
  private list: Built[] = [];
  private material: Material;

  constructor(world: World, material: Material, shadows: boolean) {
    this.material = material;
    this.group.name = 'breakers';
    for (const def of world.breakers) this.build(def, shadows);
  }

  private build(def: PursuitBreaker, shadows: boolean): void {
    const b: Built = { def, group: new Group(), parts: [], emitters: [], t: -1 };
    b.group.position.set(def.x, def.y, def.z);
    b.group.rotation.y = def.rot;
    const c = Math.cos(def.rot);
    const s = Math.sin(def.rot);
    const light = (lx: number, y: number, lz: number, col: number[], gain: number, pool: number, k: number) => {
      const e: Emitter = {
        x: def.x + lx * c + lz * s,
        y: def.y + y,
        z: def.z - lx * s + lz * c,
        r: col[0] * gain,
        g: col[1] * gain,
        b: col[2] * gain,
        pool,
        k,
        width: 1.2,
        off: false,
      };
      this.emitters.push(e);
      b.emitters.push(e);
    };
    /** A part's geometry is written around its pivot, so tipping it rotates about that point. */
    const part = (
      px: number,
      py: number,
      pz: number,
      draw: (g: Geo) => void,
      tipX = 0,
      tipZ = 0,
      drop = 0,
      delay = 0,
    ) => {
      const g = furnitureGeo();
      draw(g);
      const mesh = new Mesh(g.build() as BufferGeometry, this.material);
      mesh.castShadow = mesh.receiveShadow = shadows;
      mesh.position.set(px, py, pz);
      b.group.add(mesh);
      b.parts.push({ mesh, pivot: new Vector3(px, py, pz), tipX, tipZ, drop, delay });
    };
    // posts with warning beacons either side of the gap
    const posts = (half: number) =>
      part(0, 0, 0, (g) => {
        for (const x of [-half, half]) {
          box(g, x, -0.2, 0, 0.16, 1.5, 0.16, 0, dark);
          box(g, x, 1.3, 0, 0.19, 0.3, 0.19, 0, mark);
          for (let y = 0.2; y < 1.2; y += 0.4)
            box(g, x, y, 0, 0.175, 0.16, 0.175, 0, paint(0.6, 0.35, 0.02, 0.6, MODE.always, 1, 0.55, 0.05));
        }
      });

    if (def.kind === 'gas') {
      for (const x of [-4.2, 4.2]) {
        for (const z of [-2.6, 2.6])
          part(x, 0, z, (g) => box(g, 0, -0.2, 0, 0.18, 4.9, 0.18, 0, white), z * 0.5, x * 0.3, 0.4, 0.05);
      }
      part(
        0,
        4.7,
        0,
        (g) => {
          box(g, 0, 0, 0, 6.2, 0.75, 4.2, 0, white, true);
          for (const z of [-4.22, 4.22])
            box(g, 0, 0.18, z, 6.22, 0.3, 0.02, 0, paint(0.5, 0.05, 0.02, 2.4, MODE.lamp, 1, 0.25, 0.08), true);
          for (let x = -4; x <= 4; x += 4)
            box(g, x, -0.05, 0, 1.1, 0.05, 1.6, 0, paint(0.4, 0.4, 0.4, 4.5, MODE.lamp, 0.85, 0.95, 1), true);
        },
        0.22,
        0.16,
        3.6,
        0.1,
      );
      part(0, 0, 0, (g) => {
        for (const x of [-4.2, 4.2]) {
          box(g, x, 0, 0, 0.45, 0.2, 1.6, 0, dark);
          box(g, x, 0.2, 0, 0.28, 1.5, 0.35, 0, red);
          box(g, x, 1.25, 0, 0.29, 0.3, 0.36, 0, paint(0.1, 0.1, 0.1, 2, MODE.lamp, 0.8, 1, 0.95), true);
        }
      });
      light(-4, 4.4, 0, [0.85, 0.95, 1], 4, 14, 0.6);
      light(4, 4.4, 0, [0.85, 0.95, 1], 4, 14, 0.6);
    } else if (def.kind === 'scaffold') {
      for (const side of [-1, 1]) {
        part(
          side * 5.4,
          0,
          0,
          (g) => {
            for (const x of [-0.7, 0.7]) {
              for (let z = -4; z <= 4; z += 2) beam(g, [x, -0.2, z], [x, 9, z], 0.05, steel);
              for (let y = 2.2; y < 9; y += 2.2) beam(g, [x, y, -4], [x, y, 4], 0.045, steel);
            }
            for (let y = 2.2; y < 9; y += 2.2) {
              box(g, 0, y, 0, 0.8, 0.07, 4.1, 0, paint(0.16, 0.1, 0.045), true);
              for (let z = -4; z < 4; z += 2)
                beam(g, [0.72 * -side, y - 2.2, z], [0.72 * -side, y, z + 2], 0.03, steel);
            }
            box(g, -0.75 * side, 0.4, 0, 0.03, 1.4, 4, 0, paint(0.5, 0.2, 0.01, 0.35, MODE.always, 1, 0.4, 0.02));
          },
          0,
          side * 1.35,
          0.6,
          side > 0 ? 0.15 : 0,
        );
      }
      posts(4.4);
    } else if (def.kind === 'billboard') {
      for (const x of [-5.2, 5.2])
        part(x, 0, 0, (g) => box(g, 0, -0.3, 0, 0.24, 6.6, 0.24, 0, steel), 1.4, 0, 0.2, 0.1);
      part(
        0,
        6.2,
        0,
        (g) => {
          box(g, 0, 0, 0, 6.4, 3.4, 0.14, 0, dark, true);
          for (const z of [-0.16, 0.16]) {
            box(g, 0, 0.18, z, 6.15, 3.04, 0.01, 0, paint(0.02, 0.07, 0.1, 0.55, MODE.lamp, 0.1, 0.55, 0.75), true);
            box(g, -1.6, 1.9, z * 1.2, 3.6, 0.45, 0.01, 0, paint(0.7, 0.7, 0.68, 1.4, MODE.lamp), true);
            box(g, -2.6, 1.1, z * 1.2, 2.4, 0.25, 0.01, 0, paint(0.7, 0.7, 0.68, 1, MODE.lamp), true);
            box(g, 3.6, 0.9, z * 1.2, 1.4, 1.6, 0.01, 0, paint(0.7, 0.2, 0.02, 1.8, MODE.lamp, 1, 0.35, 0.05), true);
          }
        },
        1.5,
        0,
        5.4,
        0.2,
      );
      posts(4.4);
      light(0, 7.5, 0, [0.3, 0.75, 1], 2.4, 14, 0.4);
    } else if (def.kind === 'crane') {
      part(0, 0, 0, (g) => {
        for (const x of [-7.5, 7.5]) box(g, x, -0.5, 0, 0.45, 11.5, 0.45, 0, paint(0.42, 0.22, 0.015));
        beam(g, [-8.5, 11, 0], [8.5, 11, 0], 0.4, paint(0.42, 0.22, 0.015));
        for (const x of [-7.5, 7.5]) box(g, x, 11.4, 0, 0.3, 0.3, 0.3, 0, mark);
      });
      part(
        0,
        6.6,
        0,
        (g) => {
          box(g, 0, 0, 0, 3.1, 2.6, 1.25, 0, paint(0.25, 0.05, 0.02), true);
          for (let x = -2.8; x <= 2.8; x += 0.55)
            for (const z of [-1.28, 1.28]) box(g, x, 0.1, z, 0.09, 2.4, 0.03, 0, paint(0.18, 0.035, 0.015));
          for (const x of [-2.8, 2.8]) beam(g, [x, 2.6, 0], [0, 4.4, 0], 0.04, dark);
          box(g, 0, -0.04, 0, 3.12, 0.08, 1.27, 0, mark, true);
        },
        0.12,
        0.07,
        6.6,
      );
      posts(6);
    } else {
      // water tower: tank on stilts over the roadside
      for (const [x, z] of [
        [-4.6, -2],
        [4.6, -2],
        [4.6, 2],
        [-4.6, 2],
      ]) {
        part(x, 0, z, (g) => box(g, 0, -0.3, 0, 0.2, 7.4, 0.2, 0, steel), -z * 0.55, x * 0.28, 0.5, 0);
      }
      part(
        0,
        7,
        0,
        (g) => {
          box(g, 0, 0, 0, 4.9, 0.35, 2.3, 0, steel, true);
          waterTank(g, [0, -1.8, 0]);
          box(g, 0, 0.36, 2.32, 4.9, 0.14, 0.03, 0, mark);
        },
        1.1,
        0.2,
        6,
        0.12,
      );
      posts(4.4);
    }
    this.halos.push({
      x: def.x,
      y: def.y + (def.kind === 'crane' ? 12 : 9.5),
      z: def.z,
      size: 1.6,
      r: 2.8,
      g: 0.5,
      b: 0.12,
      mode: MODE.amber,
    });
    this.group.add(b.group);
    this.list.push(b);
  }

  /** Returns the emitters that went dark so their chunks can be repainted. */
  trigger(id: number): Emitter[] {
    const b = this.list.find((x) => x.def.id === id);
    if (!b || b.t >= 0) return [];
    b.t = 0;
    for (const e of b.emitters) e.off = true;
    return b.emitters;
  }

  update(dt: number, x: number, z: number): void {
    for (const b of this.list) {
      b.group.visible = (b.def.x - x) ** 2 + (b.def.z - z) ** 2 < 700 * 700;
      if (b.t < 0 || b.t > 2.5) continue;
      b.t += dt;
      for (const p of b.parts) {
        const k = Math.max(0, Math.min(1, (b.t - p.delay) / 0.9));
        // accelerate like a fall, then a small bounce as it lands
        const e = k * k;
        const bounce =
          b.t > p.delay + 0.9
            ? Math.abs(Math.sin((b.t - p.delay - 0.9) * 11)) * Math.exp(-(b.t - p.delay - 0.9) * 5)
            : 0;
        p.mesh.position.y = p.pivot.y - p.drop * e + bounce * p.drop * 0.08;
        p.mesh.rotation.x = p.tipX * e * (1 - bounce * 0.06);
        p.mesh.rotation.z = p.tipZ * e * (1 - bounce * 0.06);
      }
    }
  }

  setShadows(on: boolean): void {
    for (const b of this.list) for (const p of b.parts) p.mesh.castShadow = p.mesh.receiveShadow = on;
  }

  dispose(): void {
    for (const b of this.list) for (const p of b.parts) p.mesh.geometry.dispose();
    this.list.length = 0;
  }
}
