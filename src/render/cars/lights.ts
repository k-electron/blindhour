/**
 * Everything a car casts around itself, each one instanced draw: contact shadow, road light decals
 * (underglow, headlight pool, brake and siren splash), headlight beams and lamp glare sprites.
 */

import {
  abs,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  dot,
  float,
  length,
  max,
  mix,
  normalize,
  normalView,
  positionGeometry,
  positionViewDirection,
  smoothstep,
  step,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  type Matrix4,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  type Scene,
} from 'three/webgpu';
import { MatrixPool, QuadPool } from '../pool';

export const DECAL = { box: 0, radial: 1, headpool: 2 } as const;

function shadowMaterial(): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -2;
  mat.polygonOffsetUnits = -4;
  const p = uv().sub(0.5).mul(2);
  // Rounded rectangle falloff: dense under the floor pan, soft past the sills.
  const q = vec2(abs(p.x).sub(0.42), abs(p.y).sub(0.55));
  const d = length(max(q, vec2(0))).add(max(q.x, q.y).min(0));
  const soft = smoothstep(float(0.42), float(-0.12), d);
  const core = smoothstep(float(0.1), float(-0.35), d);
  mat.colorNode = vec3(0);
  mat.opacityNode = soft.mul(0.62).add(core.mul(0.3)).mul(attribute('iA', 'float'));
  return mat;
}

function decalMaterial(): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -3;
  mat.polygonOffsetUnits = -6;
  const col = attribute('iCol', 'vec4');
  const shape = attribute('iShape', 'float');
  const p = uv().sub(0.5).mul(2);
  // box: ring of light around the sills
  const q = vec2(abs(p.x).sub(0.5), abs(p.y).sub(0.62));
  const d = length(max(q, vec2(0))).add(max(q.x, q.y).min(0));
  const ring = smoothstep(float(0.38), float(-0.02), d).mul(
    smoothstep(float(-0.55), float(0.02), d).mul(0.75).add(0.25),
  );
  const radial = max(float(1).sub(length(p)), 0).pow(2);
  // headpool: two overlapping lobes widening away from the car (uv.y = 0 at the bumper)
  const t = uv().y;
  const half = mix(float(0.34), float(1), smoothstep(float(0), float(0.75), t));
  const side = abs(p.x).div(half);
  const lobes = smoothstep(float(1), float(0.15), side).mul(
    float(1).add(smoothstep(float(0.5), float(0.1), abs(side.sub(0.42))).mul(0.35)),
  );
  const pool = lobes.mul(smoothstep(float(0.02), float(0.4), t)).mul(float(1).sub(t).pow(1.3));
  const a = ring
    .mul(step(shape, float(0.5)))
    .add(radial.mul(step(abs(shape.sub(1)), float(0.5))))
    .add(pool.mul(step(float(1.5), shape)));
  mat.colorNode = col.xyz;
  mat.opacityNode = a.mul(col.w);
  mat.fog = false;
  return mat;
}

function beamGeometry(): BufferGeometry {
  // Open cone along +Z, unit length, radius 0.06 -> 1.
  const seg = 14;
  const pos: number[] = [];
  const nor: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= 1; j++) {
    const r = j ? 1 : 0.06;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      pos.push(Math.cos(a) * r, Math.sin(a) * r * 0.55, j);
      nor.push(Math.cos(a), Math.sin(a), 0);
      uvs.push(i / seg, j);
    }
  }
  for (let i = 0; i < seg; i++) {
    const a = i;
    const b = i + seg + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  g.setIndex(idx);
  return g;
}

function beamMaterial(): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  });
  const col = attribute('iCol', 'vec4');
  const t = uv().y;
  const soft = abs(dot(normalView, positionViewDirection)).pow(2.2);
  mat.colorNode = col.xyz;
  mat.opacityNode = float(1)
    .sub(t)
    .pow(1.8)
    .mul(smoothstep(float(0), float(0.08), t))
    .mul(soft)
    .mul(col.w);
  mat.fog = false;
  return mat;
}

/** Camera-facing glow. iPos.w = size; iDir.w = 1 makes it visible only from the iDir hemisphere. */
function glareMaterial(): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  const p = attribute('iPos', 'vec4');
  const col = attribute('iCol', 'vec4');
  const dir = attribute('iDir', 'vec4');
  const facing = smoothstep(float(0.15), float(0.9), dot(normalize(cameraPosition.sub(p.xyz)), dir.xyz));
  const vis = mix(float(1), facing, dir.w);
  const view = cameraViewMatrix.mul(vec4(p.xyz, 1));
  // pulled toward the eye so the lamp body does not clip the halo
  const pulled = vec4(view.xyz.mul(0.985), 1);
  // never more than a tenth of the distance across, or a lamp beside the camera floods the frame
  const size = p.w.min(view.z.negate().mul(0.1).max(0));
  mat.vertexNode = cameraProjectionMatrix.mul(pulled.add(vec4(positionGeometry.xy.mul(size).mul(vis), 0, 0)));
  const r = length(uv().sub(0.5).mul(2));
  const glow = max(float(1).sub(r), 0)
    .pow(3)
    .add(max(float(1).sub(r.mul(3.5)), 0).mul(0.8));
  mat.colorNode = col.xyz;
  mat.opacityNode = glow.mul(col.w).mul(vis);
  mat.fog = false;
  return mat;
}

const colour = new Color();

export class CarLights {
  private readonly shadows: MatrixPool;
  private readonly decals: MatrixPool;
  private readonly beams: MatrixPool;
  private readonly glares: QuadPool;

  constructor(scene: Scene) {
    const flat = new PlaneGeometry(1, 1);
    flat.rotateX(-Math.PI / 2);
    // uv.y = 0 toward -Z (car end), 1 toward +Z
    const uvs = flat.getAttribute('uv');
    for (let i = 0; i < uvs.count; i++) uvs.setY(i, flat.getAttribute('position').getZ(i) + 0.5);
    this.shadows = new MatrixPool(flat, shadowMaterial(), 80, [['iA', 1]]);
    this.decals = new MatrixPool(flat.clone(), decalMaterial(), 256, [
      ['iCol', 4],
      ['iShape', 1],
    ]);
    this.beams = new MatrixPool(beamGeometry(), beamMaterial(), 96, [['iCol', 4]]);
    this.glares = new QuadPool(
      384,
      [
        ['iPos', 4],
        ['iCol', 4],
        ['iDir', 4],
      ],
      glareMaterial(),
    );
    this.shadows.mesh.renderOrder = 1;
    this.decals.mesh.renderOrder = 2;
    this.beams.mesh.renderOrder = 8;
    this.glares.mesh.renderOrder = 9;
    scene.add(this.shadows.mesh, this.decals.mesh, this.beams.mesh, this.glares.mesh);
  }

  begin(): void {
    this.shadows.begin();
    this.decals.begin();
    this.beams.begin();
    this.glares.begin();
  }

  shadow(m: Matrix4, alpha: number): void {
    const o = this.shadows.add(m);
    if (o >= 0) this.shadows.data!.array[o] = alpha;
  }

  decal(m: Matrix4, r: number, g: number, b: number, intensity: number, shape: number): void {
    if (intensity <= 0.002) return;
    const o = this.decals.add(m);
    if (o < 0) return;
    const a = this.decals.data!.array;
    a[o] = r;
    a[o + 1] = g;
    a[o + 2] = b;
    a[o + 3] = intensity;
    a[o + 4] = shape;
  }

  decalHex(m: Matrix4, hex: number, intensity: number, shape: number): void {
    colour.setHex(hex);
    this.decal(m, colour.r, colour.g, colour.b, intensity, shape);
  }

  beam(m: Matrix4, r: number, g: number, b: number, intensity: number): void {
    const o = this.beams.add(m);
    if (o < 0) return;
    const a = this.beams.data!.array;
    a[o] = r;
    a[o + 1] = g;
    a[o + 2] = b;
    a[o + 3] = intensity;
  }

  glare(
    x: number,
    y: number,
    z: number,
    size: number,
    r: number,
    g: number,
    b: number,
    a: number,
    dx = 0,
    dy = 0,
    dz = 0,
    oneSided = 0,
  ): void {
    if (a <= 0.002) return;
    const o = this.glares.alloc();
    if (o < 0) return;
    const d = this.glares.data.array;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = size;
    d[o + 4] = r;
    d[o + 5] = g;
    d[o + 6] = b;
    d[o + 7] = a;
    d[o + 8] = dx;
    d[o + 9] = dy;
    d[o + 10] = dz;
    d[o + 11] = oneSided;
  }

  commit(): void {
    this.shadows.commit();
    this.decals.commit();
    this.beams.commit();
    this.glares.commit();
  }

  dispose(): void {
    this.shadows.dispose();
    this.decals.dispose();
    this.beams.dispose();
    this.glares.dispose();
  }
}
