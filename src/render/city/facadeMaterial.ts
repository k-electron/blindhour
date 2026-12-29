/** Every building surface in one shader: windows, rooms behind them, shopfronts, brick, steel and roofs. */
import { MeshLambertNodeMaterial } from 'three/webgpu';
import { band, hash21, hash22, lightAt, pulse, type Shared, skyColor } from './shading';
import { U } from './state';
import {
  abs,
  atan,
  attribute,
  cameraPosition,
  clamp,
  cos,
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
  vec2,
  vec3,
} from './tsl';

export const STYLE = {
  tower: 0,
  glass: 1,
  brick: 2,
  shop: 3,
  warehouse: 4,
  house: 5,
  container: 6,
  tank: 7,
  parking: 8,
  roof: 9,
  trim: 10,
  metal: 11,
  tiles: 12,
  /** Added to a style whose ground floor is a row of shopfronts. */
  shopfront: 20,
};

const is = (style: N, id: number): N => step(abs(style.sub(id)), 0.25);

/** Colour of the light behind a window, from a hash. */
function lampTint(h: N, cool: N): N {
  const warm = mix(vec3(1, 0.55, 0.22), vec3(1, 0.8, 0.52), fract(h.mul(7.31)));
  const cold = mix(vec3(0.62, 0.8, 1), vec3(0.92, 0.97, 1), fract(h.mul(3.17)));
  const tv = vec3(0.28, 0.42, 1);
  const c = mix(warm, cold, step(h, cool));
  return mix(c, tv, step(0.955, h));
}

export interface Wall {
  u: N;
  v: N;
  /** Wall width and height in metres. */
  W: N;
  H: N;
  cw: N;
  ch: N;
  win: N;
  seed: N;
  glass: N;
  park: N;
  ware: N;
  shopfronts: N;
}

/**
 * The windows of one wall: where they are, which are lit and in what colour. The detailed blocks
 * and the far skyline both use it, so nothing moves or changes size when a block streams in.
 */
export function windowGrid(w: Wall) {
  const bottom = mix(float(0.7), float(4.5), w.shopfronts);
  const cols = floor(w.W.div(max(w.cw, 0.1)));
  const cu = w.u.sub(w.W.sub(cols.mul(w.cw)).mul(0.5)).div(max(w.cw, 0.1));
  const cv = w.v.sub(bottom).div(max(w.ch, 0.1));
  const fwu = fwidth(cu).add(0.0001);
  const fwv = fwidth(cv).add(0.0001);
  const rows = floor(w.H.sub(bottom).sub(0.4).div(max(w.ch, 0.1)));
  const inGrid = step(0, cu).mul(step(cu, cols)).mul(step(0, cv)).mul(step(cv, rows));
  // warehouses only have a high strip
  const valid = inGrid.mul(step(0.01, w.win.x)).mul(mix(float(1), step(rows.sub(1.01), cv), w.ware));
  const id = vec2(floor(cu), floor(cv));
  const fx = fract(cu).sub(0.5);
  const fy = fract(cv).sub(0.5);
  const pane = band(fx, w.win.x, fwu)
    .mul(band(fy, w.win.y, fwv))
    .mul(valid);
  const far = smoothstep(0.22, 0.65, max(fwu, fwv));
  const area = w.win.x.mul(w.win.y).mul(4);
  const h = hash21(id.add(vec2(w.seed.mul(3), w.seed.mul(7))));
  const floorBias = hash21(vec2(id.y, w.seed.add(41)))
    .mul(1.5)
    .add(0.25);
  const isLit = step(h, U.lit.mul(floorBias).mul(mix(float(1), float(0.8), w.glass)));
  const cool = mix(float(0.25), float(0.8), w.glass.add(w.park).min(1));
  const tint = lampTint(hash21(id.add(vec2(w.seed.mul(5).add(17), 3.7))), cool).toVar();
  const power = mix(0.3, 1.25, fract(h.mul(17.3)));
  // beyond the pixel grid keep some blockiness, so distant towers still sparkle
  const coarse = hash21(floor(vec2(cu.div(2), cv)).add(w.seed));
  const average = lampTint(float(0.5), cool).mul(0.5).mul(U.lit).mul(area).mul(valid).mul(coarse.mul(1.4).add(0.3));
  return { cu, cv, fwu, fwv, fx, fy, valid, id, pane, far, area, h, isLit, tint, power, average };
}

/** Ray into a box room behind the pane: returns brightness of what it lands on. */
function room(local: N, dir: N, size: N, depth: number, h: N): N {
  const inv = vec3(1).div(max(abs(dir), vec3(0.001)));
  const tx = select(dir.x.greaterThan(0), size.x.sub(local.x), local.x).mul(inv.x);
  const ty = select(dir.y.greaterThan(0), size.y.sub(local.y), local.y).mul(inv.y);
  const tz = float(depth).mul(inv.z);
  const t = min(tz, min(tx, ty));
  const hit = vec3(local, 0).add(dir.mul(t));
  const back = step(tz, t.add(0.001));
  const vertical = step(ty, t.add(0.001));
  const ceiling = vertical.mul(step(0, dir.y));
  const u = hit.x.div(size.x);
  const v = hit.y.div(size.y);
  // furniture and a doorway on the back wall
  const sofa = step(v, fract(h.mul(5.7)).mul(0.2).add(0.22)).mul(step(abs(u.sub(fract(h.mul(9.1)))), 0.28));
  const frame = step(v, 0.72).mul(step(abs(u.sub(fract(h.mul(13.7)))), 0.1));
  const wall = float(0.75).sub(sofa.mul(0.5)).sub(frame.mul(0.3)).mul(v.mul(0.35).add(0.7));
  const lampSpot = smoothstep(0.55, 0.05, length(vec2(u.sub(0.5), hit.z.div(depth).sub(0.35))));
  const flat = mix(float(0.22), float(0.55).add(lampSpot.mul(1.3)), ceiling);
  const side = float(0.45).mul(v.mul(0.4).add(0.6));
  const shade = mix(mix(side, flat, vertical), wall, back);
  return shade.mul(float(1).sub(hit.z.div(depth).mul(0.25)));
}

export function facadeMaterial(s: Shared, interiors: boolean): MeshLambertNodeMaterial {
  const m = new MeshLambertNodeMaterial();
  m.reflectivity = 0;
  const glowOut = property('vec3', 'facadeGlow');
  const normalOut = property('vec3', 'facadeNormal');

  m.colorNode = Fn(() => {
    const p = positionWorld;
    // the geometric normal: the shaded one is built from what this function decides
    const n = normalWorldGeometry.toVar();
    const uvw = attribute('aUv', 'vec4'); // u, v, wall width, wall height
    const st = attribute('aStyle', 'vec4'); // style, seed, cell width, cell height
    const win = attribute('aWin', 'vec2'); // window half extents as a share of the cell
    const base = attribute('color', 'vec3');
    const u = uvw.x;
    const v = uvw.y;
    const W = uvw.z;
    const H = uvw.w;
    const raw = floor(st.x.add(0.5));
    const shopfronts = step(19.5, raw);
    const style = raw.sub(shopfronts.mul(20));
    // whole numbers: a hash of an interpolated fraction turns into per-pixel noise
    const seed = floor(st.y.mul(89).add(0.5));
    const cw = st.z;
    const ch = st.w;

    const view = p.sub(cameraPosition);
    const dist = length(view);
    const V = view.div(dist);
    const T = vec3(n.z, 0, n.x.negate());

    const grime = texture(s.detail, vec2(u.add(seed.mul(53)), v).mul(0.045));
    const fine = texture(s.detail, vec2(u, v).mul(0.37));

    const isGlass = is(style, STYLE.glass);
    const isBrick = is(style, STYLE.brick);
    const isWare = is(style, STYLE.warehouse);
    const isCont = is(style, STYLE.container);
    const isTank = is(style, STYLE.tank);
    const isPark = is(style, STYLE.parking);
    const isRoof = is(style, STYLE.roof);
    const isTiles = is(style, STYLE.tiles);
    const isMetal = is(style, STYLE.metal);

    // --- wall surface -----------------------------------------------------
    const albedo = base
      .mul(mix(0.72, 1.18, grime.z))
      .mul(mix(0.85, 1.15, fine.x))
      .toVar();
    // brick courses
    const course = v.div(0.24);
    const bx = u.div(0.55).add(floor(course).mul(0.5));
    const fwb = fwidth(course);
    const mortar = max(pulse(course, 0.13, fwb), pulse(bx, 0.07, fwidth(bx)).mul(step(fwb, 0.4)));
    const brickTone = mix(0.7, 1.25, hash21(vec2(floor(bx), floor(course))));
    const brickFade = smoothstep(0.25, 0.7, fwb);
    albedo.mulAssign(mix(1, mix(mix(brickTone, float(1.5), mortar), float(1.05), brickFade), isBrick));
    // corrugated steel
    const ribs = isWare.add(isCont).add(isMetal);
    const pitch = select(isCont.greaterThan(0.5), float(0.32), float(0.55));
    const phase = u.div(pitch).mul(6.2832);
    const ribFade = smoothstep(0.22, 0.6, fwidth(u.div(pitch)));
    albedo.mulAssign(float(1).add(sin(phase).mul(0.22).mul(ribs).mul(float(1).sub(ribFade))));
    normalOut.assign(normalize(n.add(T.mul(cos(phase).mul(0.55).mul(ribs).mul(float(1).sub(ribFade))))));
    // rust and streaks running down
    const streak = texture(s.detail, vec2(u.mul(0.35).add(seed.mul(17)), v.mul(0.02))).w;
    const rust = smoothstep(0.55, 0.85, streak).mul(isCont.add(isTank).add(isWare.mul(0.6)));
    albedo.assign(mix(albedo, vec3(0.09, 0.035, 0.012), rust.mul(0.75)));
    albedo.mulAssign(float(1).sub(smoothstep(0.5, 0.9, streak).mul(0.25)));
    // tank hoops
    albedo.mulAssign(
      float(1).sub(
        pulse(v.div(2.2), 0.05, fwidth(v.div(2.2)))
          .mul(isTank)
          .mul(0.5),
      ),
    );
    // roofs: gravel, or rows of tiles
    const gravel = mix(0.6, 1.35, texture(s.detail, p.xz.mul(0.17)).x).mul(
      mix(0.7, 1.2, texture(s.detail, p.xz.mul(0.019)).z),
    );
    albedo.mulAssign(mix(float(1), gravel, isRoof));
    const tileRows = pulse(v.div(0.36), 0.25, fwidth(v.div(0.36)));
    albedo.mulAssign(float(1).sub(tileRows.mul(isTiles).mul(0.4)));

    // --- windows ------------------------------------------------------------
    const { cv, fwu, fwv, fx, fy, valid, id, pane, far, area, h, isLit, tint, power, average } = windowGrid({
      u,
      v,
      W,
      H,
      cw,
      ch,
      win,
      seed,
      glass: isGlass,
      park: isPark,
      ware: isWare,
      shopfronts,
    });
    const frame = band(fx, win.x.add(0.045), fwu)
      .mul(band(fy, win.y.add(0.045), fwv))
      .mul(valid)
      .sub(pane);

    // sill, lintel and the dark streak below each window
    const sill = band(fx, win.x.add(0.06), fwu)
      .mul(band(fy.add(win.y).add(0.05), 0.035, fwv))
      .mul(valid);
    const stone = float(1).sub(isGlass).mul(float(1).sub(isPark));
    albedo.assign(mix(albedo, base.mul(1.9).add(0.03), sill.mul(stone).mul(float(1).sub(far))));
    const drip = band(fx, win.x, fwu).mul(step(fy, win.y.negate())).mul(valid);
    albedo.mulAssign(float(1).sub(drip.mul(0.16).mul(stone).mul(float(1).sub(far))));
    // floor slabs on concrete towers
    const slab = pulse(cv.add(0.04), 0.09, fwv).mul(is(style, STYLE.tower)).mul(step(0, cv));
    albedo.mulAssign(float(1).add(slab.mul(0.35)));

    const frameCol = mix(vec3(0.02, 0.022, 0.028), vec3(0.16, 0.15, 0.14), isBrick.add(is(style, STYLE.house)).min(1));
    albedo.assign(mix(albedo, frameCol, frame.mul(float(1).sub(far))));
    // glazing bars on the small windows of houses
    const bars = max(band(fx, 0.012, fwu), band(fy.sub(win.y.mul(0.3)), 0.012, fwv))
      .mul(pane)
      .mul(is(style, STYLE.house))
      .mul(float(1).sub(far));
    albedo.assign(mix(albedo, frameCol, bars));

    // the room, seen through near panes
    const shade = float(0.62).toVar();
    if (interiors) {
      If(dist.lessThan(85).and(pane.greaterThan(0.01)).and(isPark.lessThan(0.5)), () => {
        const size = vec2(cw, ch);
        const local = vec2(fx.add(0.5), fy.add(0.5)).mul(size);
        const dir = vec3(dot(V, T), V.y, dot(V, n).negate());
        const inner = room(local, dir, size, 4.5, h);
        // blinds pulled part way down
        const blindAt = fract(h.mul(29.7)).mul(1.6).sub(0.6);
        const blind = step(blindAt, fy.div(win.y)).mul(step(fract(h.mul(41.3)), 0.45));
        const slats = pulse(fy.mul(ch).mul(9), 0.7, fwidth(fy.mul(ch).mul(9)))
          .mul(0.25)
          .add(0.45);
        shade.assign(mix(shade, mix(inner, slats, blind), smoothstep(85, 55, dist)));
      });
    }
    const paneLight = tint.mul(shade).mul(power).mul(isLit);
    const windowLight = mix(paneLight.mul(pane.sub(bars.mul(0.8))), average, far).mul(mix(0.22, 1.7, U.night));

    // glass: dark body, sky and city mirrored in it
    const R = reflect(V, n);
    const sky = skyColor(vec3(R.x, abs(R.y), R.z));
    // the block across the street, mirrored low down, with a few of its lights
    const az = atan(R.x, R.z).mul(9);
    const skyline = smoothstep(
      0.015,
      -0.015,
      R.y.sub(
        hash21(vec2(floor(az), 4.2))
          .mul(0.26)
          .add(0.02),
      ),
    );
    const lightCell = vec2(az.mul(3), R.y.mul(34));
    const townDots = step(0.86, hash21(floor(lightCell)))
      .mul(band(fract(lightCell.x).sub(0.5), 0.22, float(0.2)))
      .mul(band(fract(lightCell.y).sub(0.5), 0.2, float(0.2)))
      .mul(U.night)
      .mul(isGlass)
      .mul(float(1).sub(far));
    const mirrored = mix(sky, sky.mul(0.3).add(vec3(1, 0.62, 0.3).mul(townDots).mul(0.45)), skyline);
    const fres = pow(float(1).sub(clamp(dot(V, n).negate(), 0, 1)), 4)
      .mul(0.85)
      .add(mix(0.1, 0.3, isGlass));
    const glassArea = mix(pane, area.mul(valid), far);
    const paneTone = mix(
      0.82,
      1.15,
      hash21(id.add(seed.mul(2)))
        .mul(float(1).sub(far))
        .add(far.mul(0.5)),
    );
    const reflection = mirrored
      .mul(fres)
      .mul(glassArea)
      .mul(paneTone)
      .mul(float(1).sub(isLit.mul(0.6).mul(float(1).sub(far))));
    albedo.assign(mix(albedo, vec3(0.012, 0.016, 0.024), glassArea.mul(float(1).sub(isPark))));
    const emissive = windowLight.add(reflection.mul(float(1).sub(isPark))).toVar();
    // curtain-wall mullions catch the sky
    const mull = float(1)
      .sub(band(fx, 0.47, fwu))
      .mul(isGlass)
      .mul(valid)
      .mul(float(1).sub(far));
    emissive.addAssign(sky.mul(mull).mul(0.1));

    // open parking decks: black slots with a row of tube lights
    const slot = band(fy, win.y, fwv).mul(valid).mul(isPark);
    albedo.assign(mix(albedo, vec3(0.012), slot));
    const tube = band(fy.sub(win.y.mul(0.72)), 0.025, fwv).mul(band(fract(u.div(4)).sub(0.5), 0.18, fwidth(u.div(4))));
    emissive.addAssign(
      vec3(0.7, 0.92, 1)
        .mul(mix(tube.mul(slot).mul(2.6), slot.mul(0.05), far))
        .mul(mix(0.2, 1, U.night)),
    );
    emissive.addAssign(
      vec3(0.05, 0.06, 0.07)
        .mul(slot)
        .mul(smoothstep(win.y, win.y.negate(), fy)),
    );

    // --- ground floor shopfronts -------------------------------------------
    If(shopfronts.greaterThan(0.5).and(v.lessThan(4.5)), () => {
      const bays = max(floor(W.div(3.8)), 1);
      const bu = u.div(W).mul(bays);
      const bay = floor(bu);
      const bf = fract(bu).sub(0.5);
      const bw = W.div(bays);
      const sh = hash22(vec2(bay.add(seed.mul(3)), seed.add(5)));
      const fu = fwidth(bu);
      const fv = fwidth(v);
      const bx = bf.mul(bw); // metres from the middle of the bay
      const fm = fwidth(u);
      const glassR = band(bf, float(0.5).sub(float(0.22).div(bw)), fu).mul(band(v.sub(1.78), 1.32, fv));
      const open = step(sh.x, 0.74);
      const hue = sh.y;
      const shopCol = mix(
        mix(vec3(1, 0.62, 0.28), vec3(0.6, 0.82, 1), step(0.5, hue)),
        mix(vec3(1, 0.22, 0.48), vec3(0.18, 0.95, 0.68), step(0.86, hue)),
        step(0.74, hue),
      );
      const inner = float(0.6).toVar();
      if (interiors) {
        If(dist.lessThan(90), () => {
          const size = vec2(bw, float(3.4));
          const local = vec2(bf.add(0.5).mul(bw), v);
          const dir = vec3(dot(V, T), V.y, dot(V, n).negate());
          inner.assign(room(local, dir, size, 5, sh.x));
        });
      }
      // goods on shelves, resolved only while they are bigger than a pixel
      const close = float(1).sub(smoothstep(0.05, 0.2, fm));
      const row = v.sub(0.55).div(0.56);
      const item = vec2(floor(bx.div(0.24)).add(bay.mul(31)), floor(row).add(seed));
      const gh = hash21(item);
      const goods = step(fract(row), gh.mul(0.5).add(0.22))
        .mul(step(0.3, gh))
        .mul(step(0.55, v))
        .mul(step(v, 2.2))
        .mul(band(fract(bx.div(0.24)).sub(0.5), 0.4, fm.div(0.24)))
        .mul(close);
      const goodsCol = vec3(fract(gh.mul(7.1)), fract(gh.mul(13.3)), fract(gh.mul(3.7)))
        .mul(0.9)
        .add(0.1);
      const plank = band(fract(row).sub(0.02), 0.04, fv.div(0.56)).mul(step(v, 2.25)).mul(close);
      // somebody at the window
      const who = bx.sub(sh.y.sub(0.5).mul(bw).mul(0.5));
      const head = float(1).sub(smoothstep(0.13, 0.17, length(vec2(who, v.sub(1.66)))));
      const body = float(1)
        .sub(smoothstep(0.24, 0.29, abs(who).add(max(v.sub(1.25), 0).mul(1.1))))
        .mul(step(v, 1.48));
      const figure = max(head, body).mul(step(fract(sh.x.mul(11.3)), 0.4));
      // frames, transom and a door
      const door = bx.sub(bw.mul(0.27));
      const jamb = band(abs(door).sub(0.5), 0.035, fm).mul(step(v, 2.55));
      const posts = band(fract(bx.div(1.25)).sub(0.5), 0.022, fm.div(1.25)).mul(step(0.55, abs(door)));
      const mullion = max(max(posts, jamb), band(v.sub(2.55), 0.04, fv));
      const lamps = band(v.sub(2.92), 0.045, fv).mul(band(bf, 0.34, fu));
      const rise = smoothstep(0.3, 3.1, v).mul(0.65).add(0.4);
      const lit = mix(shopCol.mul(inner).mul(rise), goodsCol.mul(shopCol).mul(1.25), goods)
        .mul(float(1).sub(plank.mul(0.7)))
        .mul(float(1).sub(figure.mul(0.93)))
        .add(shopCol.add(0.6).mul(lamps).mul(0.9));
      const lightOut = lit
        .mul(mix(0.16, 0.8, U.night))
        .mul(open)
        .mul(glassR)
        .mul(float(1).sub(mullion));
      // closed bays pull down a ribbed steel shutter in whatever paint was cheap
      const rib = mix(pulse(v.div(0.14), 0.3, fv.div(0.14)), float(0.3), smoothstep(0.03, 0.09, fv));
      const paintPick = fract(sh.x.mul(29));
      const shutterCol = mix(
        mix(vec3(0.075, 0.08, 0.09), vec3(0.03, 0.07, 0.12), step(0.4, paintPick)),
        vec3(0.11, 0.045, 0.028),
        step(0.75, paintPick),
      ).mul(rib.mul(0.7).add(0.65));
      const wallCol = base.mul(0.55).mul(mix(0.8, 1.2, fine.x));
      const glassCol = mix(shutterCol, vec3(0.014), open);
      const col = mix(wallCol, mix(glassCol, vec3(0.03), mullion.mul(open)), glassR);
      // fascia with a painted name in light
      const fascia = band(v.sub(3.78), 0.36, fv).mul(band(bf, 0.46, fu));
      const letters = u.div(0.34);
      const lf = fract(letters).sub(0.5);
      const gid = floor(letters);
      const gx = floor(lf.add(0.5).mul(3));
      const gy = floor(v.sub(3.55).div(0.155));
      const dots = step(0.4, hash21(vec2(gid.mul(3).add(gx), gy.add(sh.y.mul(40)))));
      const word = band(bf, float(0.3).add(sh.x.mul(0.1)), fu)
        .mul(band(v.sub(3.78), 0.22, fv))
        .mul(band(lf, 0.34, fwidth(letters)))
        .mul(step(0.12, hash21(vec2(gid, sh.y))));
      const lettering = mix(word.mul(dots), word.mul(0.6), smoothstep(0.08, 0.25, fwidth(letters)));
      const hot = mix(vec3(1, 0.25, 0.3), vec3(0.2, 0.85, 1), step(0.5, sh.x.mul(7).fract()));
      const signCol = mix(hot, vec3(1, 0.7, 0.3), step(0.7, fract(sh.y.mul(5))));
      albedo.assign(mix(col, signCol.mul(0.05), fascia));
      emissive.assign(lightOut.add(sky.mul(fres).mul(glassR).mul(open).mul(0.3)));
      emissive.addAssign(
        signCol
          .mul(lettering)
          .mul(step(sh.y, 0.7))
          .mul(mix(0.5, 3.2, U.night)),
      );
      normalOut.assign(n);
    });

    // --- light spilling from the street ---------------------------------------
    const wall = float(1).sub(isRoof.add(isTiles).min(1));
    const ao = mix(float(1), smoothstep(-1.5, 3.5, v).mul(0.45).add(0.55), wall);
    albedo.mulAssign(ao);
    // street lamps fade up a wall; yard floodlights hang high, so steel stays lit well up the stack
    const reach = mix(float(2.2), float(9), isCont);
    const irr = lightAt(s, p.xz.add(n.xz.mul(2))).mul(
      mix(float(0.1).add(isCont.mul(0.5)), pow(float(2), max(v.sub(1.2), 0).div(reach.negate())), wall),
    );
    emissive.addAssign(albedo.add(0.004).mul(irr).mul(1.8));
    // red aircraft lamps are handled by the halo layer
    glowOut.assign(emissive);
    return albedo;
  })();

  m.emissiveNode = glowOut;
  m.normalNode = transformNormalToView(normalOut);
  return m;
}
