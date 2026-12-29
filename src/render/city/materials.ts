/** The smaller materials: street furniture, ground, sea, sky, far skyline, light halos and signs. */
import {
  AdditiveBlending,
  BackSide,
  DoubleSide,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  type Texture,
} from 'three/webgpu';
import { STYLE, windowGrid } from './facadeMaterial';
import { azimuth, band, hash21, hash22, lightAt, pulse, retro, type Shared, skyColor, streaks } from './shading';
import { maskTexture, U } from './state';
import {
  abs,
  atan,
  attribute,
  cameraPosition,
  clamp,
  cos,
  cross,
  dot,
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
  type N,
  normalize,
  normalWorldGeometry,
  positionGeometry,
  positionLocal,
  positionWorld,
  pow,
  property,
  reflect,
  select,
  sin,
  smoothstep,
  step,
  texture,
  transformNormalToView,
  varying,
  vec2,
  vec3,
  vec4,
} from './tsl';

/** Values of the aMode attribute on furniture geometry. */
export const MODE = { solid: 0, lamp: 1, amber: 2, always: 3, chase: 4, day: 5, retro: 6 };

/**
 * Posts, barriers, trees, bridges, set-pieces. Vertex colour, a glow colour that lamps and signals
 * switch with the hour, and sway: a negative glow strength is how far a vertex moves in the wind.
 */
export function furnitureMaterial(s: Shared, double = false): MeshLambertNodeMaterial {
  const m = new MeshLambertNodeMaterial();
  m.reflectivity = 0;
  if (double) m.side = DoubleSide;
  const base = attribute('color', 'vec3');
  const glow = attribute('aGlow', 'vec4');
  const mode = attribute('aMode', 'float');
  m.positionNode = Fn(() => {
    const p = positionLocal.toVar();
    const sway = max(glow.w.negate(), 0);
    const phase = U.time.mul(1.7).add(p.x.mul(0.13)).add(p.z.mul(0.17));
    const gust = sin(phase).add(sin(phase.mul(2.3).add(p.y)).mul(0.4));
    p.x.addAssign(gust.mul(sway).mul(mix(1, 2, U.rain)));
    p.z.addAssign(sin(phase.mul(1.31)).mul(sway).mul(0.6));
    return p;
  })();
  m.colorNode = base;
  const blink = step(0.5, fract(U.time.mul(0.8)));
  const lamp = step(abs(mode.sub(MODE.lamp)), 0.25);
  const amber = step(abs(mode.sub(MODE.amber)), 0.25);
  const chase = step(abs(mode.sub(MODE.chase)), 0.25);
  const reflector = step(abs(mode.sub(MODE.retro)), 0.25);
  const power = mix(
    mix(
      mix(mix(float(1), U.night, lamp), blink.mul(0.9).add(0.1), amber),
      step(0.5, fract(U.time.mul(1.6).sub(positionWorld.x.add(positionWorld.z).mul(0.12)))).add(0.15),
      chase,
    ),
    retro(positionWorld).add(0.05),
    reflector,
  );
  const day = step(abs(mode.sub(MODE.day)), 0.25);
  const own = glow.xyz.mul(max(glow.w, 0)).mul(mix(power, float(1).sub(U.night), day));
  const irr = lightAt(s, positionWorld.xz).mul(pow(float(2), max(positionWorld.y.sub(cameraPosition.y), 0).mul(-0.2)));
  m.emissiveNode = own.add(base.add(0.004).mul(irr).mul(2.4));
  return m;
}

/** Open ground: pavement yards downtown, scrub and rock on the Ridge, sand at the shore. */
export function terrainMaterial(s: Shared, far: boolean): MeshLambertNodeMaterial {
  const m = new MeshLambertNodeMaterial();
  m.reflectivity = 0;
  const glowOut = property('vec3', 'terrainGlow');
  const normalOut = property('vec3', 'terrainNormal');
  m.colorNode = Fn(() => {
    const p = positionWorld;
    if (far) {
      // hidden wherever the detailed ground is showing
      const c = floor(p.xz.add(3200).div(256));
      maskRead(c).r.greaterThan(0.5).discard();
    }
    const base = attribute('color', 'vec3');
    const kind = attribute('aKind', 'vec3'); // paved share, rock share, street glow
    const broad = texture(s.detail, p.xz.mul(0.0071));
    const mid = texture(s.detail, p.xz.mul(0.061));
    const fine = texture(s.detail, p.xz.mul(0.29));
    const slope = smoothstep(0.93, 0.72, normalWorldGeometry.y.add(mid.w.sub(0.5).mul(0.22)));
    const rockness = slope.max(kind.y);
    // bedding planes: bands that wander with the hill, and dark joints between them
    const bed = p.y.mul(0.42).add(broad.z.mul(5)).add(mid.w.mul(0.9));
    const strata = hash21(vec2(floor(bed), 3.1))
      .mul(0.7)
      .add(0.62);
    const joint2 = pulse(bed, 0.07, fwidth(bed));
    const rock = vec3(0.15, 0.122, 0.1)
      .mul(mix(0.55, 1.35, texture(s.detail, vec2(p.x.add(p.z), p.y.mul(3)).mul(0.021)).z))
      .mul(mix(0.75, 1.25, mid.w))
      .mul(strata)
      .mul(float(1).sub(joint2.mul(0.5)))
      // cliffs carry their own strata tone in the third channel
      .mul(select(kind.z.greaterThan(0.01), kind.z, float(1)));
    // dark scrub in clumps over the gentler ground
    const scrub = smoothstep(0.56, 0.7, texture(s.detail, p.xz.mul(0.023)).w.add(fine.x.mul(0.12)));
    const natural = base
      .mul(mix(0.55, 1.45, broad.z))
      .mul(mix(0.7, 1.3, mid.w))
      .mul(mix(0.65, 1.35, fine.x))
      .mul(mix(vec3(1), vec3(0.42, 0.6, 0.4), scrub));
    const tile = p.xz.div(3.2);
    const fw = max(fwidth(tile.x), fwidth(tile.y));
    const joint = max(pulse(tile.x, 0.025, fw), pulse(tile.y, 0.025, fw));
    const paved = base
      .mul(
        mix(
          0.82,
          1.14,
          hash21(floor(tile.div(3)))
            .mul(0.5)
            .add(broad.w.mul(0.5)),
        ),
      )
      .mul(float(1).sub(smoothstep(0.62, 0.82, broad.z.add(mid.w.mul(0.25))).mul(0.45)))
      .mul(mix(0.85, 1.15, fine.x))
      .mul(float(1).sub(mid.y.mul(0.5)))
      .mul(float(1).sub(joint.mul(0.4)));
    const ground = mix(mix(natural, rock, rockness), paved, kind.x);
    const wet = U.wet.mul(mix(0.45, 0.55, kind.x));
    const albedo = ground.mul(float(1).sub(wet.mul(0.6)));
    const irr = lightAt(s, p.xz);
    const sheen = smoothstep(0.6, 0.72, broad.z.add(mid.w.mul(0.3)))
      .mul(U.wet)
      .mul(kind.x);
    const view = normalize(p.sub(cameraPosition));
    const sky = skyColor(reflect(view, vec3(0, 1, 0)));
    // crag relief the vertex normals cannot carry
    const n = normalWorldGeometry.toVar();
    if (!far) {
      const q = p.xz.add(p.y.mul(0.7)).mul(0.043);
      const h0 = texture(s.detail, q).w;
      const dx = h0.sub(texture(s.detail, q.add(vec2(0.012, 0))).w);
      const dz = h0.sub(texture(s.detail, q.add(vec2(0, 0.012))).w);
      n.assign(normalize(n.add(vec3(dx, 0, dz).mul(rockness.mul(5).mul(float(1).sub(kind.x))))));
    }
    normalOut.assign(n);
    // moonlight catches bare stone, and headlights pick out the faces ahead
    const moon = max(dot(n, U.sunDir), 0).add(0.25);
    const lamps = retro(p)
      .mul(smoothstep(90, 15, length(p.sub(cameraPosition))))
      .mul(rockness)
      .mul(1.6);
    glowOut.assign(
      albedo
        .mul(irr)
        .mul(3.5)
        .add(albedo.mul(vec3(1, 0.86, 0.68)).mul(lamps))
        .add(albedo.mul(vec3(0.1, 0.17, 0.42)).mul(moon.mul(rockness).mul(U.night)))
        .add(sky.mul(sheen).mul(pow(float(1).add(view.y), 4).mul(0.8))),
    );
    return albedo;
  })();
  m.emissiveNode = glowOut;
  m.normalNode = transformNormalToView(normalOut);
  return m;
}

/** 1 where the chunk's detailed geometry is shown. */
function maskRead(chunk: N): N {
  return texture(maskTexture, chunk.add(0.5).div(25)).level(0);
}

export function seaMaterial(s: Shared): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial();
  m.colorNode = Fn(() => {
    const p = positionWorld;
    // no water inside the bore that runs below sea level
    const h = U.hole;
    step(h.x, p.x).mul(step(p.x, h.z)).mul(step(h.y, p.z)).mul(step(p.z, h.w)).greaterThan(0.5).discard();
    const t = U.time;
    const view = p.sub(cameraPosition);
    const dist = length(view);
    const V = view.div(dist);
    const a = texture(s.detail, p.xz.mul(0.021).add(vec2(t.mul(0.009), t.mul(0.004))));
    const b = texture(s.detail, p.xz.mul(0.067).sub(vec2(t.mul(0.006), t.mul(0.013))));
    const c = texture(s.detail, p.xz.mul(0.004).add(vec2(t.mul(-0.002), t.mul(0.003))));
    const slope = vec2(a.w.sub(0.5).add(b.w.sub(0.5).mul(0.6)), a.z.sub(0.5).add(b.z.sub(0.5).mul(0.6)))
      .add(c.zw.sub(0.5).mul(0.35))
      .mul(mix(0.42, 0.06, smoothstep(30, 900, dist)));
    const n = normalize(vec3(slope.x, 1, slope.y));
    const r = reflect(V, n).toVar();
    r.y.assign(abs(r.y));
    const fres = pow(float(1).sub(clamp(dot(V, n).negate(), 0, 1)), 5)
      .mul(0.96)
      .add(0.04);
    const deep = mix(vec3(0.004, 0.018, 0.026), vec3(0.001, 0.004, 0.009), U.night);
    const col = mix(deep, skyColor(r), fres).toVar();
    // sun or moon glitter path
    const glint = pow(max(dot(r, U.sunDir), 0), 180);
    col.addAssign(U.sunColor.mul(glint).mul(mix(5, 1.2, U.night)));
    // the city lies on the water
    If(U.night.greaterThan(0.02), () => {
      const jitter = slope.x.mul(0.12);
      col.addAssign(streaks(p, jitter, float(0.13), float(0.006)).mul(fres.add(0.12)).mul(U.night).mul(0.9));
    });
    return col;
  })();
  return m;
}

/** The sky dome: gradient, sun or moon, stars, drifting cloud lit by the city from below. */
export function skyMaterial(s: Shared): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, depthTest: true });
  m.fog = false;
  m.colorNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const col = skyColor(dir).toVar();
    const up = max(dir.y, 0);
    const uv = dir.xz.div(up.add(0.09));
    const drift = vec2(U.time.mul(0.0021), U.time.mul(0.0008));
    const n1 = texture(s.detail, uv.mul(0.11).add(drift)).z;
    const n2 = texture(s.detail, uv.mul(0.31).add(drift.mul(1.9))).w;
    const n3 = texture(s.detail, uv.mul(0.93).add(drift.mul(3.1))).w;
    const density = n1.mul(0.62).add(n2.mul(0.28)).add(n3.mul(0.1));
    const cover = smoothstep(float(0.78).sub(U.cloud.mul(0.55)), float(0.95).sub(U.cloud.mul(0.45)), density).mul(
      smoothstep(0.015, 0.14, dir.y),
    );
    const sunAmount = max(dot(dir, U.sunDir), 0);
    // stars, then cloud over them
    const sp = vec2(atan(dir.x, dir.z).mul(160), dir.y.mul(190));
    const id = floor(sp);
    const rnd = hash22(id);
    const star = smoothstep(0.34, 0.06, length(fract(sp).sub(rnd.mul(0.6).add(0.2))))
      .mul(step(0.975, hash21(id.add(7.3))))
      .mul(
        sin(U.time.mul(rnd.x.mul(3).add(1)).add(rnd.y.mul(30)))
          .mul(0.3)
          .add(0.7),
      );
    col.addAssign(
      vec3(0.75, 0.82, 1)
        .mul(star)
        .mul(U.stars)
        .mul(smoothstep(0.05, 0.3, dir.y))
        .mul(0.9),
    );
    // the disc
    const moonDisc = smoothstep(0.99978, 0.99984, sunAmount);
    const mare = mix(0.55, 1.1, texture(s.detail, dir.xz.mul(14)).z);
    col.addAssign(mix(U.sunColor.mul(14), vec3(0.85, 0.9, 1).mul(mare).mul(1.5), U.moon).mul(moonDisc));
    col.addAssign(vec3(0.3, 0.4, 0.75).mul(pow(sunAmount, 500)).mul(U.moon).mul(0.55));
    // cloud: lit edges toward the sun, orange underbellies over the city at night
    const thin = smoothstep(0.55, 0.0, cover);
    const lit = U.cloudColor
      .add(U.sunColor.mul(pow(sunAmount, 4).mul(U.sunHalo).mul(thin.add(0.25))))
      .add(U.glow.mul(smoothstep(0.55, 0.05, dir.y)).mul(1.3))
      .mul(mix(0.65, 1.35, n2));
    col.assign(mix(col, lit, cover.mul(0.92)));
    // far mountains on the landward side
    const az = azimuth(dir);
    const ridge = texture(s.detail, vec2(az.mul(0.32), 0.37))
      .z.mul(0.07)
      .add(0.004);
    const land = smoothstep(0.004, -0.004, dir.y.sub(ridge)).mul(smoothstep(0.2, -0.5, dir.x));
    col.assign(mix(col, U.fogColor.mul(0.7), land.mul(0.85)));
    return col;
  })();
  return m;
}

/** The far city: plain blocks wearing exactly the windows of the detailed ones. */
export function skylineMaterial(): MeshLambertNodeMaterial {
  const m = new MeshLambertNodeMaterial({ flatShading: true });
  m.reflectivity = 0;
  const glowOut = property('vec3', 'skylineGlow');
  const at = attribute('aPos', 'vec4'); // centre x, base, centre z, rotation
  const size = attribute('aSize', 'vec4'); // half x, half z, wall height, roof rise
  const info = attribute('aInfo', 'vec4'); // style, seed, ground y, chunk x + 32 * chunk z
  const tint = attribute('aTint', 'vec4'); // wall colour, shopfront
  const grid = attribute('aWin', 'vec4');
  const lid = attribute('aRoof', 'vec3');
  const face = attribute('aFace', 'float');

  const p = positionGeometry;
  const ridgeX = step(size.y, size.x);
  const isRoof = step(1.5, p.y).max(step(4.5, face));
  // roofs overhang a little and run their ridge along the longer side
  const over = isRoof.mul(0.35);
  const flatLocal = vec2(p.x.mul(size.x), p.z.mul(size.y));
  const turned = vec2(p.z.mul(size.x.add(over)), p.x.negate().mul(size.y.add(over)));
  const straight = vec2(p.x.mul(size.x.add(over)), p.z.mul(size.y.add(over)));
  const local = mix(flatLocal, mix(turned, straight, ridgeX), isRoof);
  const height = min(p.y, 1)
    .mul(size.z)
    .add(max(p.y.sub(1), 0).mul(size.w));
  const c = cos(at.w);
  const s = sin(at.w);
  const world = vec3(
    at.x.add(local.x.mul(c)).add(local.y.mul(s)),
    at.y.add(height),
    at.z.sub(local.x.mul(s)).add(local.y.mul(c)),
  );
  // the whole block folds to a point once its chunk is drawn in detail
  const id32 = floor(info.w.add(0.5));
  const chunk = vec2(id32.mod(32), floor(id32.div(32)));
  const hidden = maskRead(chunk)
    .g.greaterThan(0.5)
    .or(face.greaterThan(4.5).and(size.w.lessThan(0.01)));
  m.positionNode = select(hidden, vec3(0, -100, 0), world);

  // detailed wall numbering: 0 +z, 1 +x, 2 -z, 3 -x
  const isX = step(0.5, face.mod(2));
  const half = mix(size.x, size.y, isX);
  const along = select(
    face.lessThan(0.5),
    p.x,
    select(face.lessThan(1.5), p.z.negate(), select(face.lessThan(2.5), p.x.negate(), p.z)),
  );
  const vWall = varying(vec4(along.add(1).mul(half), half.mul(2), face, size.z.add(at.y.sub(info.z))));
  const vInfo = varying(info);
  const vTint = varying(tint);
  const vGrid = varying(grid);
  const vLid = varying(lid);
  const angle = at.w.add(face.mul(Math.PI / 2));
  const vNormal = varying(vec3(sin(angle), 0, cos(angle)));

  m.colorNode = Fn(() => {
    const pw = positionWorld;
    const f = floor(vWall.z.add(0.5));
    const wall = step(f, 3.5);
    const style = floor(vInfo.x.add(0.5));
    const is = (id: number) => step(abs(style.sub(id)), 0.25);
    const v = pw.y.sub(vInfo.z);
    const glass = is(STYLE.glass);
    const park = is(STYLE.parking);
    const shop = step(0.5, vTint.w);
    const seed = floor(vInfo.y.add(f.mul(0.137)).mul(89).add(0.5));
    const g = windowGrid({
      u: vWall.x,
      v,
      W: vWall.y,
      H: vWall.w,
      cw: vGrid.x,
      ch: vGrid.y,
      win: vGrid.zw,
      seed,
      glass,
      park,
      ware: is(STYLE.warehouse),
      shopfronts: shop,
    });
    const lit = g.tint.mul(0.62).mul(g.power).mul(g.isLit).mul(g.pane);
    const light = mix(lit, g.average, g.far)
      .mul(mix(0.22, 1.7, U.night))
      .mul(wall);
    const glassArea = mix(g.pane, g.area.mul(g.valid), g.far).mul(wall);
    const flat = vTint.xyz.mul(0.95).toVar();
    flat.assign(mix(flat, vec3(0.012, 0.016, 0.024), glassArea.mul(float(1).sub(park))));
    flat.assign(mix(vLid.mul(0.9), flat, wall));
    // gable ends keep the wall colour
    const ao = mix(float(1), smoothstep(-1.5, 3.5, v).mul(0.45).add(0.55), wall);
    const n = vNormal;
    const view = normalize(pw.sub(cameraPosition));
    const away = reflect(view, n);
    const fres = pow(float(1).sub(clamp(dot(view, n).negate(), 0, 1)), 4)
      .mul(0.85)
      .add(mix(0.1, 0.3, glass));
    // seen from a hilltop the mirrored ray points down, where there is no sky to show
    const sheen = skyColor(vec3(away.x, abs(away.y), away.z))
      .mul(fres)
      .mul(glassArea)
      .mul(float(1).sub(park));
    const street = vec3(1, 0.5, 0.16)
      .mul(smoothstep(22, 0, v))
      .mul(U.night)
      .mul(0.04)
      .mul(wall);
    const shopGlow = vec3(0.9, 0.66, 0.42)
      .mul(shop)
      .mul(wall)
      .mul(band(v.sub(1.8), 1.3, fwidth(v).add(0.001)))
      .mul(mix(0.08, 0.3, U.night));
    glowOut.assign(light.add(sheen).add(street).add(shopGlow));
    return flat.mul(ao);
  })();
  m.emissiveNode = glowOut;
  return m;
}

/**
 * Camera-facing soft dots for lamps, signals and tower beacons, all over the city. They never shrink
 * below a couple of pixels, so distant streets read as strings of light.
 */
export function haloMaterial(): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  m.fog = false;
  const at = attribute('aAt', 'vec4'); // position, size
  const col = attribute('aColor', 'vec4'); // rgb, mode
  const centre = at.xyz;
  const to = centre.sub(cameraPosition);
  const dist = length(to);
  const fwd = to.div(dist);
  const right = normalize(cross(fwd, vec3(0, 1, 0)));
  const up = cross(right, fwd);
  const size = max(at.w, dist.mul(0.0024)).mul(U.fogDensity.mul(120).add(1));
  // pull toward the eye so the dot is not cut in half by its own lamp head
  m.positionNode = centre
    .sub(fwd.mul(0.35))
    .add(right.mul(positionGeometry.x).add(up.mul(positionGeometry.y)).mul(size));
  const vUv = varying(positionGeometry.xy);
  const vCol = varying(col);
  const vDist = varying(dist);
  const vSize = varying(at.w.div(size));
  m.colorNode = Fn(() => {
    const r = length(vUv).mul(2);
    const core = pow(max(float(1).sub(r), 0), 2);
    const hot = pow(max(float(1).sub(r.mul(3)), 0), 2);
    const amber = step(abs(vCol.w.sub(MODE.amber)), 0.25);
    const beacon = step(abs(vCol.w.sub(MODE.chase)), 0.25);
    const lamp = step(abs(vCol.w.sub(MODE.lamp)), 0.25);
    const blink = step(0.5, fract(U.time.mul(0.8)));
    const slow = step(0.82, fract(U.time.mul(0.5)));
    const reflector = step(abs(vCol.w.sub(MODE.retro)), 0.25);
    const power = mix(
      mix(mix(mix(float(1), U.night, lamp), blink, amber), slow.mul(0.9).add(0.1), beacon),
      retro(centre),
      reflector,
    );
    const haze = vDist.mul(U.fogDensity).mul(mix(0.55, 0.18, smoothstep(70, 190, cameraPosition.y)));
    const fade = float(1).div(haze.mul(haze).add(1));
    return vCol.xyz
      .mul(core.mul(0.55).add(hot.mul(2.2)))
      .mul(power)
      .mul(fade)
      .mul(vSize.mul(0.7).add(0.3));
  })();
  return m;
}

/** Shop signs: a lit panel, or glowing tubes on a dark board; a few of them stutter. */
export function signMaterial(map: Texture, tube: boolean): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial({ side: DoubleSide });
  const t = texture(map);
  const sign = attribute('aSign', 'vec2'); // flicker seed, brightness
  const faulty = step(0.93, fract(sign.x.mul(13.7)));
  const stutter = step(0.35, fract(sin(floor(U.time.mul(11)).add(sign.x.mul(91))).mul(43758.5453)));
  const flicker = mix(float(1), stutter.mul(0.85).add(0.15), faulty);
  const power = mix(float(0.55), float(tube ? 2.2 : 1.2), U.night)
    .mul(sign.y)
    .mul(flicker);
  m.colorNode = t.rgb.mul(power);
  return m;
}

/** Stencilled lettering on containers and sheds: matte paint, lit like the wall under it. */
export function stencilMaterial(s: Shared, map: Texture): MeshLambertNodeMaterial {
  const m = new MeshLambertNodeMaterial({ alphaTest: 0.4 });
  m.reflectivity = 0;
  const t = texture(map);
  m.colorNode = vec4(t.rgb.mul(0.55), t.a);
  m.emissiveNode = t.rgb.mul(lightAt(s, positionWorld.xz)).mul(1.4);
  return m;
}

/** Instanced cards showing one atlas cell each (roadside boards and billboards). */
export function cardMaterial(map: Texture, columns: number, rows: number, gain: number): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial({ side: DoubleSide });
  // rounded per pixel: an interpolated 4.0 can land on 3.99999 and pick the wrong row
  const cell = floor(attribute('aVar', 'float').add(0.5));
  const offset = vec2(cell.mod(columns).div(columns), floor(cell.div(columns)).div(rows).negate());
  const t = texture(map, attribute('uv', 'vec2').add(offset));
  m.colorNode = t.rgb.mul(mix(float(0.5), float(gain), U.night));
  return m;
}
