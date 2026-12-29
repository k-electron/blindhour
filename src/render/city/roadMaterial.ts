/** Carriageways, junction pads and pavements: markings, wear, puddles, lamp pools and reflections. */
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { band, hash21, hash22, lightAt, pulse, retro, type Shared, streaks } from './shading';
import { U } from './state';
import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  Fn,
  float,
  floor,
  fract,
  fwidth,
  If,
  length,
  max,
  min,
  mix,
  normalize,
  positionWorld,
  pow,
  property,
  select,
  sin,
  smoothstep,
  step,
  texture,
  transformNormalToView,
  vec2,
  vec3,
} from './tsl';

/** Codes written into aInfo by the road builder. */
export const CLS = { highway: 0, arterial: 1, street: 2, alley: 3, mountain: 4, dock: 5, dirt: 6 };
export const KIND = { lane: 0, pad: 1, walk: 2, kerb: 3 };

export function roadMaterial(s: Shared): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial({ metalness: 0 });
  const roadRough = property('float', 'roadRough');
  const roadNormal = property('vec3', 'roadNormal');
  const roadGlow = property('vec3', 'roadGlow');

  // Everything is computed once, then read by colour, roughness, normal and emissive.
  const surface = Fn(() => {
    const p = positionWorld;
    const road = attribute('aRoad', 'vec4'); // lateral, s, half width, length
    const info = attribute('aInfo', 'vec4'); // lanes, class, kind, flags
    const lat = road.x;
    const along = road.y;
    const hw = road.z;
    const len = road.w;
    const lanes = max(floor(info.x.add(0.5)), 1);
    const cls = floor(info.y.add(0.5));
    const kind = floor(info.z.add(0.5));
    const flags = floor(info.w.add(0.5));
    const isLane = step(kind, 0.5);
    const isWalk = step(1.5, kind);
    const isDirt = step(5.5, cls);
    const isDock = band(cls.sub(5), 0.5, float(0.01));

    const fine = texture(s.detail, p.xz.mul(0.21));
    const mid = texture(s.detail, p.xz.mul(0.093));
    const broad = texture(s.detail, p.xz.mul(0.0131));

    // --- asphalt ----------------------------------------------------------
    const albedo = vec3(0.052, 0.052, 0.058)
      .mul(mix(0.72, 1.3, broad.z))
      .mul(mix(0.55, 1.5, fine.x))
      .mul(mix(0.8, 1.2, mid.w))
      .toVar();
    const laneW = hw.div(lanes);
    const inLane = fract(abs(lat).div(laneW));
    const rut = band(abs(inLane.sub(0.5)).sub(0.23), 0.06, float(0.09)).mul(isLane);
    albedo.mulAssign(float(1).sub(rut.mul(0.22).mul(mid.z.add(0.4))));
    albedo.mulAssign(float(1).sub(mid.y.mul(0.6)));
    // rectangular repairs
    const slot = vec2(floor(along.div(11)), floor(lat.div(3.4).add(cls.mul(7))));
    const patchOn = step(0.9, hash21(slot)).mul(isLane);
    const px = fract(along.div(11)).sub(0.5);
    const py = fract(lat.div(3.4)).sub(0.5);
    const patch = patchOn.mul(band(px, 0.3, fwidth(px))).mul(band(py, 0.4, fwidth(py)));
    albedo.assign(mix(albedo, vec3(0.026, 0.026, 0.03).mul(mix(0.8, 1.3, fine.x)), patch));
    // docks are concrete slabs, dirt roads are packed earth
    const joints = max(pulse(along.div(6), 0.012, fwidth(along.div(6))), pulse(lat.div(5), 0.014, fwidth(lat.div(5))));
    albedo.assign(
      mix(
        albedo,
        vec3(0.13, 0.125, 0.115)
          .mul(mix(0.6, 1.25, broad.z))
          .mul(mix(0.8, 1.2, fine.x)),
        isDock,
      ),
    );
    albedo.mulAssign(float(1).sub(joints.mul(isDock).mul(0.6)));
    albedo.assign(
      mix(
        albedo,
        vec3(0.15, 0.095, 0.055)
          .mul(mix(0.55, 1.35, mid.w))
          .mul(mix(0.7, 1.3, fine.x)),
        isDirt,
      ),
    );

    // --- pavement ---------------------------------------------------------
    const tile = vec2(along, lat).mul(1.25);
    const fw = max(fwidth(tile.x), fwidth(tile.y));
    const grout = max(pulse(tile.x, 0.05, fw), pulse(tile.y, 0.05, fw));
    const slab = vec3(0.105, 0.098, 0.095)
      .mul(mix(0.8, 1.2, hash21(floor(tile))))
      .mul(mix(0.7, 1.2, broad.w))
      .mul(float(1).sub(grout.mul(0.55)))
      .mul(mix(0.85, 1.15, fine.x));
    const kerbStone = band(abs(lat).sub(hw).sub(0.17), 0.17, fwidth(lat));
    albedo.assign(mix(albedo, mix(slab, vec3(0.24, 0.23, 0.22).mul(mix(0.8, 1.15, fine.x)), kerbStone), isWalk));

    // --- paint ------------------------------------------------------------
    const wx = fwidth(lat).add(0.001);
    const ws = fwidth(along).add(0.001);
    const toEnd = len.sub(along);
    const atStart = step(0.5, fract(flags.mul(0.5)));
    const atEnd = step(1.5, flags);
    const crossZone = max(atStart.mul(step(along, 6)), atEnd.mul(step(toEnd, 6)));
    const marked = isLane.mul(float(1).sub(isDirt)).mul(float(1).sub(band(cls.sub(3), 0.5, float(0.01))));
    const clear = marked.mul(float(1).sub(crossZone));
    const big = step(cls, 1.5); // highway, arterial
    const doubleC = band(abs(lat).sub(0.17), 0.065, wx).mul(big);
    const dashC = band(lat, 0.075, wx)
      .mul(pulse(along.div(7), 0.45, ws.div(7)))
      .mul(float(1).sub(big));
    const yellow = max(doubleC, dashC).mul(clear);
    const toLane = fract(abs(lat).div(laneW).add(0.5)).sub(0.5).mul(laneW);
    const between = step(laneW.mul(0.5), abs(lat)).mul(step(abs(lat), hw.sub(laneW.mul(0.5))));
    const divider = band(toLane, 0.07, wx)
      .mul(between)
      .mul(pulse(along.div(9), 0.4, ws.div(9)));
    // open roads get fatter edge lines that never thin below what the eye can follow
    const fast = max(step(cls, 0.5), band(cls.sub(4), 0.5, float(0.01)));
    const edge = band(abs(lat).sub(hw.sub(0.45)), mix(float(0.07), max(float(0.11), min(wx.mul(0.45), 0.3)), fast), wx);
    // zebra, stop line and lane arrows before junctions
    const zebraBars = pulse(lat.div(1.1), 0.5, wx.div(1.1));
    const inZebra = max(atStart.mul(band(along.sub(2.4), 1.5, ws)), atEnd.mul(band(toEnd.sub(2.4), 1.5, ws))).mul(
      band(lat, hw.sub(0.6), wx),
    );
    const stopLine = max(
      atEnd.mul(band(toEnd.sub(5), 0.22, ws)).mul(step(0, lat)),
      atStart.mul(band(along.sub(5), 0.22, ws)).mul(step(lat, 0)),
    ).mul(band(lat, hw.sub(0.45), wx));
    const forward = step(0, lat);
    const ay = select(forward.greaterThan(0.5), float(13).sub(toEnd), float(13).sub(along));
    const arrowOn = select(forward.greaterThan(0.5), atEnd, atStart);
    const ax = abs(toLane.sub(laneW.mul(0.5).mul(select(toLane.greaterThan(0), float(1), float(-1)))));
    const shaft = band(ax, 0.11, wx).mul(band(ay.sub(1.2), 1.2, ws));
    const head = band(ax, max(float(3.9).sub(ay).mul(0.34), 0), wx).mul(band(ay.sub(3.1), 0.75, ws));
    const arrow = max(shaft, head)
      .mul(arrowOn)
      .mul(step(0.5, big.add(step(1.5, lanes))));
    const white = max(max(divider, edge).mul(clear), max(max(inZebra.mul(zebraBars), stopLine), arrow).mul(marked));
    const wear = max(smoothstep(0.12, 0.55, mid.w.add(fine.x.mul(0.45)).sub(rut.mul(0.25))), fast.mul(0.65));
    const paint = max(yellow, white).mul(mix(0.35, 1, wear));
    const paintCol = mix(vec3(0.62, 0.62, 0.58), vec3(0.75, 0.44, 0.03), step(white, yellow));
    albedo.assign(mix(albedo, paintCol, paint));

    // --- water ------------------------------------------------------------
    const gutter = smoothstep(hw.sub(1.8), hw.sub(0.2), abs(lat)).mul(isLane);
    const pool = broad.z
      .mul(0.6)
      .add(mid.w.mul(0.34))
      .add(fine.w.sub(0.5).mul(0.09))
      .add(gutter.mul(0.17))
      .add(rut.mul(0.05))
      .add(patch.mul(0.04))
      .sub(isWalk.mul(0.06));
    const level = float(0.74).sub(U.wet.mul(0.17));
    const puddle = smoothstep(level, level.add(0.045), pool)
      .mul(smoothstep(0.05, 0.35, U.wet))
      .mul(float(1).sub(isDirt.mul(0.6)));
    const damp = U.wet.mul(float(1).sub(paint.mul(0.35)));
    albedo.mulAssign(mix(1, 0.5, damp));
    albedo.mulAssign(float(1).sub(puddle.mul(0.45)));
    const dryRough = mix(float(0.86), float(0.55), paint).sub(rut.mul(0.1));
    const wetRough = mix(float(0.44), float(0.3), rut).add(fine.x.sub(0.5).mul(0.22)).add(isWalk.mul(0.1));
    const rough = mix(mix(dryRough, wetRough, U.wet), 0.045, puddle).toVar();

    // --- normal: grit when dry, rain rings in puddles ----------------------
    const grit = vec2(fine.x, mid.x).sub(0.5).mul(0.34).mul(float(1).sub(puddle));
    const nxz = grit.toVar();
    const dist = length(p.sub(cameraPosition));
    If(U.rain.greaterThan(0.01).and(dist.lessThan(45)), () => {
      for (let k = 0; k < 2; k++) {
        const g = p.xz.mul(k === 0 ? 2.1 : 3.3).add(k * 0.37);
        const id = floor(g);
        const rnd = hash22(id);
        const f = fract(g).sub(rnd.mul(0.5).add(0.25));
        const t = fract(
          U.time
            .mul(1.4)
            .add(rnd.x.mul(7))
            .add(k * 0.5),
        );
        const r = length(f);
        const ring = r.sub(t.mul(0.34));
        const wave = sin(ring.mul(55))
          .mul(smoothstep(0.08, 0, abs(ring)))
          .mul(float(1).sub(t));
        nxz.addAssign(
          f.div(max(r, 0.02)).mul(
            wave
              .mul(0.45)
              .mul(U.rain)
              .mul(mix(0.25, 1, puddle)),
          ),
        );
      }
    });
    const nrm = normalize(vec3(nxz.x, 1, nxz.y));

    // --- light ------------------------------------------------------------
    const irr = lightAt(s, p.xz);
    const glow = albedo.mul(irr).mul(5).toVar();
    glow.addAssign(paintCol.mul(paint).mul(irr).mul(0.35));
    glow.addAssign(irr.mul(U.wet).mul(0.018)); // sheen of the wet film itself
    // headlights: retroreflective paint, a wash on open tarmac, and cat's eyes on fast roads
    const beam = retro(p);
    glow.addAssign(paintCol.mul(paint).mul(beam).mul(fast.mul(0.11).add(0.09)));
    const near = smoothstep(75, 10, length(p.sub(cameraPosition)));
    glow.addAssign(albedo.add(0.006).mul(beam).mul(near).mul(fast).mul(1.05));
    const dotW = max(float(0.08), min(wx.mul(0.8), 0.22));
    const dotS = max(float(0.11), min(ws.mul(0.8), 0.9));
    const every = (n: number, shift: number) => band(fract(along.add(shift).div(n)).sub(0.5).mul(n), dotS, ws);
    const centre = band(lat, dotW, wx);
    const lanes2 = band(toLane, dotW, wx).mul(between);
    const verge = band(abs(lat).sub(hw.sub(0.18)), dotW, wx);
    const studs = vec3(1, 0.62, 0.14)
      .mul(centre.mul(every(12, 0)))
      .add(vec3(0.75, 0.85, 1).mul(lanes2.mul(every(18, 4.5))))
      .add(vec3(1, 0.2, 0.08).mul(verge.mul(every(12, 6))));
    glow.addAssign(
      studs
        .mul(fast)
        .mul(isLane)
        .mul(beam.mul(3.2).add(U.night.mul(0.12))),
    );

    If(U.night.greaterThan(0.02), () => {
      const view = normalize(cameraPosition.sub(p));
      const fres = pow(float(1).sub(clamp(view.y, 0, 1)), 4)
        .mul(0.94)
        .add(0.06);
      const wobble = mid.w.sub(0.5).mul(0.012).add(fine.x.sub(0.5).mul(0.02)).mul(float(1).sub(puddle));
      const jitter = wobble.add(nxz.x.mul(0.035));
      const spread = mix(float(0.1), float(0.05), puddle);
      const soft = mix(float(0.016), float(0.003), puddle);
      const refl = streaks(p, jitter, spread, soft);
      const strength = mix(float(0.02), float(0.42).add(mid.z.mul(0.25)), U.wet).add(puddle.mul(0.75));
      glow.addAssign(
        refl
          .mul(fres)
          .mul(min(strength, 1.25))
          .mul(U.night)
          .mul(float(1).sub(paint.mul(0.5))),
      );
    });

    roadRough.assign(rough);
    roadNormal.assign(nrm);
    roadGlow.assign(glow);
    return albedo;
  });

  // colour is set up first, so it computes the surface and leaves the rest in shader properties
  m.colorNode = surface();
  m.roughnessNode = roadRough;
  m.normalNode = transformNormalToView(roadNormal);
  m.emissiveNode = roadGlow;
  return m;
}
