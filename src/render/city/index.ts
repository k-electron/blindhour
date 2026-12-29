/**
 * Port Solace on screen: chunk streaming around a focus point, the far city, and the shared sky,
 * light and weather. `createCity` is the only export the renderer needs.
 */
import {
  type BufferGeometry,
  type Camera,
  type DirectionalLight,
  Group,
  HalfFloatType,
  type InstancedBufferAttribute,
  type Material,
  Mesh,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  RenderTarget,
  Scene,
  type Texture,
  Vector3,
  type WebGPURenderer,
} from 'three/webgpu';
import type { TimeOfDay, Weather } from '../../contracts/game';
import type { Tier } from '../../contracts/render';
import { CHUNK, WORLD_HALF, type World } from '../../contracts/world';
import { Atmosphere } from './atmosphere';
import { Breakers } from './breakers';
import {
  type Atlases,
  buildBuilding,
  facadeGeo,
  floodlitStacks,
  type Halo,
  type Plan,
  planBuilding,
  signGeo,
} from './buildings';
import { buildCliffs, planCliffs } from './cliffs';
import { facadeMaterial } from './facadeMaterial';
import type { Geo } from './geo';
import { type Emitter, LightField } from './lights';
import {
  cardMaterial,
  furnitureMaterial,
  haloMaterial,
  seaMaterial,
  signMaterial,
  skylineMaterial,
  stencilMaterial,
  terrainMaterial,
} from './materials';
import { Props } from './props';
import { roadMaterial } from './roadMaterial';
import { furnitureGeo, RoadNet, roadGeo } from './roads';
import { buildRoadside, planRoadside } from './roadside';
import type { Shared } from './shading';
import { halos, landmarks, skyline } from './skyline';
import { GRID, maskData, maskTexture, U } from './state';
import { buildStreet, planStreet } from './street';
import { groundGeo, seaPlane, Terrain } from './terrain';
import { adAtlas, detailTexture, signAtlas, stencilAtlas } from './textures';
import type { N } from './tsl';

export interface City {
  group: Group;
  /** Call every frame with the world position to stream around. */
  update(x: number, z: number, camera: Camera, dt: number, time: number): void;
  setAtmosphere(time: TimeOfDay, weather: Weather, instant: boolean): void;
  setTier(tier: Tier): void;
  breakProp(index: number, vx: number, vz: number): void;
  triggerBreaker(id: number): void;
  preload(x: number, z: number, onProgress?: (p: number) => void): Promise<void>;
  environment: Texture | null;
  sun: DirectionalLight;
  /** Applied to the parent scene automatically when the group is added. */
  fogNode: N;
  dispose(): void;
}

interface Config {
  /** Chunks of full detail around the focus. */
  radius: number;
  /** Ground grid spacing in the nearest ring and beyond. */
  step: [number, number];
  interiors: boolean;
  reflections: number;
  shadow: number;
}

const CONFIG: Record<Tier, Config> = {
  low: { radius: 1, step: [8, 8], interiors: false, reflections: 10, shadow: 0 },
  medium: { radius: 2, step: [4, 8], interiors: true, reflections: 22, shadow: 1024 },
  high: { radius: 2, step: [4, 8], interiors: true, reflections: 32, shadow: 2048 },
  ultra: { radius: 3, step: [4, 8], interiors: true, reflections: 40, shadow: 2048 },
};

/** Main-thread milliseconds a frame may spend building geometry. */
const BUDGET = 3;
/** ...and while the ground around the player is missing, after a jump across the map. */
const CATCH_UP = 9;

interface Cell {
  buildings: number[];
  props: number[];
  edges: number[];
  nodes: number[];
}

interface Chunk {
  cx: number;
  cz: number;
  group: Group;
  step: number;
  ground: Mesh | null;
  casters: Mesh[];
  /** Road and ground are up. */
  based: boolean;
  /** Buildings are up too. */
  ready: boolean;
}

interface Job {
  key: number;
  kind: 'base' | 'upper' | 'ground';
  run: Generator<void>;
}

export function createCity(world: World, tier: Tier, renderer: WebGPURenderer): City {
  let config = CONFIG[tier];
  const group = new Group();
  group.name = 'city';

  const shared: Shared = { detail: detailTexture(), lightMap: null as unknown as Texture };
  const field = new LightField(renderer);
  shared.lightMap = field.map;
  const signs = signAtlas();
  const ads = adAtlas();
  const stencils = stencilAtlas();
  const atlas: Atlases = { wide: signs.wide, tall: signs.tall, ads: ads.ads, marks: stencils.marks };

  const shadows = () => config.shadow > 0;
  renderer.shadowMap.enabled = shadows();
  renderer.shadowMap.type = PCFShadowMap;

  const atmosphere = new Atmosphere(shared, shadows(), config.shadow || 1024);
  group.add(atmosphere.sky, atmosphere.hemi, atmosphere.sun, atmosphere.sun.target);

  const mats = {
    road: roadMaterial(shared),
    facade: facadeMaterial(shared, config.interiors),
    furniture: furnitureMaterial(shared),
    panel: signMaterial(signs.texture, false),
    tube: signMaterial(signs.texture, true),
    ad: signMaterial(ads.texture, false),
    stencil: stencilMaterial(shared, stencils.texture),
    ground: terrainMaterial(shared, false),
    far: terrainMaterial(shared, true),
    sea: seaMaterial(shared),
    skyline: skylineMaterial(),
    halo: haloMaterial(),
    adCard: cardMaterial(ads.texture, 1, 8, 1.5),
    neonCard: cardMaterial(signs.texture, 4, 8, 1.7),
  };

  // named so a slow pipeline can be traced in GPU captures
  for (const [name, m] of Object.entries(mats)) m.name = name;

  // ---- indices: every item belongs to exactly one chunk -----------------------
  const cells: Cell[] = Array.from({ length: GRID * GRID }, () => ({ buildings: [], props: [], edges: [], nodes: [] }));
  const clampChunk = (v: number) => Math.max(0, Math.min(GRID - 1, Math.floor((v + WORLD_HALF) / CHUNK)));
  const keyOf = (x: number, z: number) => clampChunk(z) * GRID + clampChunk(x);
  const landmarkProps: number[] = [];
  for (let i = 0; i < world.buildings.length; i++) {
    const b = world.buildings[i];
    cells[keyOf(b.x, b.z)].buildings.push(i);
  }
  world.props.forEach((p, i) => {
    if (p.kind === 'crane' || p.kind === 'gantry') landmarkProps.push(i);
    else cells[keyOf(p.x, p.z)].props.push(i);
  });
  for (const e of world.edges) {
    const mid = (e.cum.length >> 1) * 3;
    cells[keyOf(e.pts[mid], e.pts[mid + 2])].edges.push(e.id);
  }
  for (const n of world.nodes) cells[keyOf(n.x, n.z)].nodes.push(n.id);

  // ---- everything that emits light is known up front ---------------------------
  const boards = world.props.filter((p) => p.kind === 'neon');
  const boardGrid = new Map<number, typeof boards>();
  for (const p of boards) {
    const k = keyOf(p.x, p.z);
    const list = boardGrid.get(k);
    if (list) list.push(p);
    else boardGrid.set(k, [p]);
  }
  const flood = floodlitStacks(world);
  const plans: Plan[] = world.buildings.map((b, i) => {
    const reach = Math.max(b.hx, b.hz) + 1;
    const taken = !!boardGrid.get(keyOf(b.x, b.z))?.some((p) => Math.hypot(p.x - b.x, p.z - b.z) < reach);
    return planBuilding(world, i, atlas, taken, flood.has(i));
  });
  const haloList: Halo[] = [];
  for (const plan of plans) {
    for (const e of plan.emitters) field.add(e);
    haloList.push(...plan.halos);
  }

  const props = new Props(
    world,
    { furniture: mats.furniture, ad: mats.adCard, neon: mats.neonCard },
    signs.wide,
    shadows(),
  );
  for (const e of props.emitters) field.add(e);
  const haloBase = haloList.length;
  haloList.push(...props.halos);
  for (const p of props.pools) group.add(p.mesh);
  props.near = config.radius > 1 ? 1 : 0;

  const net = new RoadNet(world);
  // tunnel lamps come out of the road builder, so run it once for tunnels now
  for (const e of world.edges) {
    if (e.tunnel) net.edge(e.id, roadGeo(), furnitureGeo(), (x) => field.add(x));
  }

  const bore = U.hole.value.set(1e9, 1e9, -1e9, -1e9);
  for (const e of world.edges) {
    if (!e.tunnel) continue;
    for (let i = 0; i < e.pts.length; i += 3) {
      if (e.pts[i + 1] > 1) continue;
      const r = e.width / 2 + 2;
      bore.set(
        Math.min(bore.x, e.pts[i] - r),
        Math.min(bore.y, e.pts[i + 2] - r),
        Math.max(bore.z, e.pts[i] + r),
        Math.max(bore.w, e.pts[i + 2] + r),
      );
    }
  }

  const breakers = new Breakers(world, mats.furniture, shadows());
  for (const e of breakers.emitters) field.add(e);
  haloList.push(...breakers.halos);
  const roadside = planRoadside(world, net);
  haloList.push(...roadside.halos);
  for (const e of roadside.emitters) field.add(e);
  const street = planStreet(world, shared, mats.furniture, keyOf);
  haloList.push(...street.halos);
  for (const e of street.emitters) field.add(e);
  group.add(street.group, breakers.group);
  group.add(landmarks(world, net, mats.furniture, haloList));

  const halo = halos(haloList, mats.halo);
  group.add(halo.mesh);
  const haloAt: InstancedBufferAttribute = halo.at;

  const far = skyline(world, mats.skyline, (i) => plans[i].shopfront);
  group.add(far);

  const terrain = new Terrain(world);
  const cliffs = planCliffs(world, GRID);
  const sectors = new Group();
  sectors.name = 'far-land';
  for (let z = 0; z < 5; z++) {
    for (let x = 0; x < 5; x++) {
      const g = terrain.sector(x, z);
      if (g) sectors.add(new Mesh(g, mats.far));
    }
  }
  group.add(sectors);
  const sea = new Mesh(seaPlane(), mats.sea);
  sea.position.y = -0.25;
  sea.name = 'sea';
  group.add(sea);

  // ---- streaming ----------------------------------------------------------------
  const chunks = new Map<number, Chunk>();
  const jobs: Job[] = [];
  let centreX = Number.NaN;
  let centreZ = Number.NaN;
  let propsDirty = true;

  const ringOf = (cx: number, cz: number) => Math.max(Math.abs(cx - centreX), Math.abs(cz - centreZ));
  const stepFor = (ring: number) => config.step[ring <= 1 ? 0 : 1];

  function add(chunk: Chunk, geo: BufferGeometry | null, material: Material, name: string, cast: boolean): Mesh | null {
    if (!geo) return null;
    const mesh = new Mesh(geo, material);
    mesh.name = name;
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = shadows();
    if (cast) {
      mesh.castShadow = shadows() && ringOf(chunk.cx, chunk.cz) <= 1;
      chunk.casters.push(mesh);
    }
    chunk.group.add(mesh);
    return mesh;
  }

  function* buildGround(chunk: Chunk, step: number): Generator<void> {
    const geo = groundGeo();
    yield* terrain.chunk(chunk.cx, chunk.cz, step, geo);
    yield* buildCliffs(world, cliffs, chunk.cz * GRID + chunk.cx, geo);
    yield;
    const old = chunk.ground;
    chunk.ground = add(chunk, geo.build(), mats.ground, 'ground', false);
    chunk.step = step;
    if (old) {
      chunk.group.remove(old);
      old.geometry.dispose();
    }
  }

  /** What a car needs under it: roads and ground. */
  function* buildBase(chunk: Chunk, key: number): Generator<void> {
    const cell = cells[key];
    const road = roadGeo();
    const deck = furnitureGeo();
    for (const id of cell.edges) {
      net.edge(id, road, deck, noLight);
      const beside = roadside.items.get(id);
      if (beside) buildRoadside(beside, deck);
      yield;
    }
    const kerb = street.chunks.get(key);
    if (kerb) buildStreet(kerb, deck);
    yield;
    for (const id of cell.nodes) {
      net.node(id, road);
      yield;
    }
    add(chunk, road.build(), mats.road, 'road', false);
    yield;
    add(chunk, deck.build(), mats.furniture, 'deck', true);
    yield;
    yield* buildGround(chunk, stepFor(ringOf(chunk.cx, chunk.cz)));
    chunk.based = true;
    mark(key, 0, true);
  }

  function* buildUpper(chunk: Chunk, key: number): Generator<void> {
    const cell = cells[key];
    const out = {
      facade: facadeGeo(),
      furniture: furnitureGeo(),
      panel: signGeo(),
      tube: signGeo(),
      ad: signGeo(),
      stencil: signGeo(),
    };
    for (const i of cell.buildings) {
      buildBuilding(world, i, plans[i], atlas, out);
      yield;
    }
    add(chunk, out.facade.build(), mats.facade, 'facade', true);
    yield;
    add(chunk, out.furniture.build(), mats.furniture, 'trim', true);
    yield;
    add(chunk, out.panel.build(), mats.panel, 'signs', false);
    add(chunk, out.tube.build(), mats.tube, 'neon', false);
    add(chunk, out.ad.build(), mats.ad, 'ads', false);
    add(chunk, out.stencil.build(), mats.stencil, 'stencil', false);
    chunk.ready = true;
    mark(key, 1, true);
  }

  /** Hide the far stand-ins: channel 0 is the ground, 1 the buildings. */
  function mark(key: number, channel: 0 | 1, built: boolean): void {
    maskData[key * 2 + channel] = built ? 255 : 0;
    maskTexture.needsUpdate = true;
  }

  const forward = new Vector3();
  let focusX = 0;
  let focusZ = 0;
  let disposed = false;
  let preloads = 0;
  let warmed = false;
  // stands in for the frame the post stack renders into, so pipelines compile for that format
  const warmTarget = new RenderTarget(4, 4, { type: HalfFloatType, samples: renderer.samples });
  const warmCamera = new PerspectiveCamera(60, 16 / 9, 0.5, 9000);

  /**
   * Compile every city pipeline while the loading screen is up, so nothing stalls the first time
   * it comes into view. Culling and visibility are lifted only for the synchronous survey.
   */
  function warm(): Promise<unknown> {
    const scene = group.parent as Scene | null;
    if (!scene) return Promise.resolve();
    warmed = true;
    // the fog, sky light and lamps the game frame will use, even if the garage is up right now
    const stage = new Scene() as Scene & { fogNode: N };
    stage.fogNode = atmosphere.fogNode;
    stage.environment = atmosphere.environment;
    stage.traverseVisible = (visit) => {
      const walk = (o: Object3D) => {
        if (!o.visible && o !== group) return;
        visit(o);
        for (const child of o.children) walk(child);
      };
      walk(scene);
    };
    // no block stands yet, so a speck of each kind stands in for the blocks' meshes
    const specks = new Group();
    const speck = (geo: Geo, material: Material) => {
      for (let i = 0; i < 3; i++) geo.v();
      geo.tri(0, 1, 2);
      const mesh = new Mesh(geo.build() as BufferGeometry, material);
      mesh.receiveShadow = shadows();
      specks.add(mesh);
    };
    speck(roadGeo(), mats.road);
    speck(furnitureGeo(), mats.furniture);
    speck(facadeGeo(), mats.facade);
    speck(groundGeo(), mats.ground);
    for (const m of [mats.panel, mats.tube, mats.ad, mats.stencil]) speck(signGeo(), m);
    group.add(specks);
    const culled: Object3D[] = [];
    group.traverse((o) => {
      if (!o.frustumCulled) return;
      o.frustumCulled = false;
      culled.push(o);
    });
    const shown = group.visible;
    group.visible = true;
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(warmTarget);
    const done = renderer.compileAsync(group, warmCamera, stage);
    renderer.setRenderTarget(target);
    group.visible = shown;
    for (const o of culled) o.frustumCulled = true;
    group.remove(specks);
    // the compile carries on after this returns, so the specks must outlive it
    return done.finally(() => {
      for (const o of specks.children) (o as Mesh).geometry.dispose();
    });
  }

  /** Pieces still to build in the chunks within `reach` of the centre; `ground` counts only those. */
  function missing(reach: number, ground: boolean): number {
    let n = 0;
    for (const chunk of chunks.values()) {
      if (ringOf(chunk.cx, chunk.cz) > reach) continue;
      if (!chunk.based) n++;
      if (!ground && !chunk.ready) n++;
    }
    return n;
  }

  function drop(key: number, chunk: Chunk): void {
    group.remove(chunk.group);
    chunk.group.traverse((o) => (o as Mesh).geometry?.dispose());
    chunks.delete(key);
    mark(key, 0, false);
    mark(key, 1, false);
  }

  /** Metres from the focus point to a chunk, with those behind the camera put back a little. */
  function distanceTo(chunk: Chunk): number {
    const x0 = chunk.cx * CHUNK - WORLD_HALF;
    const z0 = chunk.cz * CHUNK - WORLD_HALF;
    const dx = Math.max(x0 - focusX, 0, focusX - x0 - CHUNK);
    const dz = Math.max(z0 - focusZ, 0, focusZ - z0 - CHUNK);
    const ahead = (x0 + CHUNK / 2 - focusX) * forward.x + (z0 + CHUNK / 2 - focusZ) * forward.z;
    return Math.hypot(dx, dz) + (ahead < 0 ? CHUNK / 2 : 0);
  }

  /** The 3x3 first (ground, then buildings), then the rest the same way, then finer ground. */
  function rank(job: Job): number {
    const chunk = chunks.get(job.key)!;
    const far = ringOf(chunk.cx, chunk.cz) > 1 ? 2 : 0;
    const order = job.kind === 'ground' ? 4 : far + (job.kind === 'base' ? 0 : 1);
    return order * 1e5 + distanceTo(chunk);
  }

  /** Decide what should exist around the focus chunk and queue the missing work. */
  function retarget(cx: number, cz: number): void {
    centreX = cx;
    centreZ = cz;
    const R = config.radius;
    for (const [key, chunk] of chunks) {
      if (ringOf(chunk.cx, chunk.cz) > R + 1 || (!chunk.ready && ringOf(chunk.cx, chunk.cz) > R)) {
        for (let j = jobs.length - 1; j >= 0; j--) if (jobs[j].key === key) jobs.splice(j, 1);
        drop(key, chunk);
      }
    }
    for (let z = Math.max(0, cz - R); z <= Math.min(GRID - 1, cz + R); z++) {
      for (let x = Math.max(0, cx - R); x <= Math.min(GRID - 1, cx + R); x++) {
        const key = z * GRID + x;
        if (chunks.has(key)) continue;
        const chunk: Chunk = {
          cx: x,
          cz: z,
          group: new Group(),
          step: 0,
          ground: null,
          casters: [],
          based: false,
          ready: false,
        };
        chunk.group.matrixAutoUpdate = false;
        chunks.set(key, chunk);
        group.add(chunk.group);
        jobs.push({ key, kind: 'base', run: buildBase(chunk, key) });
        jobs.push({ key, kind: 'upper', run: buildUpper(chunk, key) });
      }
    }
    for (const [key, chunk] of chunks) {
      const ring = ringOf(chunk.cx, chunk.cz);
      for (const m of chunk.casters) m.castShadow = shadows() && ring <= 1;
      if (chunk.based && chunk.step > stepFor(ring) && !jobs.some((j) => j.key === key && j.kind === 'ground')) {
        jobs.push({ key, kind: 'ground', run: buildGround(chunk, stepFor(ring)) });
      }
    }
    jobs.sort((a, b) => rank(a) - rank(b));
    propsDirty = true;
  }

  function work(ms: number): void {
    const until = performance.now() + ms;
    while (jobs.length) {
      if (jobs[0].run.next().done) jobs.shift();
      if (performance.now() >= until) return;
    }
  }

  const refillList: Array<{ props: number[]; ring: number }> = [];
  function refill(): void {
    refillList.length = 0;
    refillList.push({ props: landmarkProps, ring: 0 });
    for (const [key, chunk] of chunks) refillList.push({ props: cells[key].props, ring: ringOf(chunk.cx, chunk.cz) });
    props.refill(refillList);
    propsDirty = false;
  }

  function focus(x: number, z: number): void {
    focusX = x;
    focusZ = z;
    const cx = clampChunk(x);
    const cz = clampChunk(z);
    if (cx !== centreX || cz !== centreZ) retarget(cx, cz);
  }

  const onAdded = () => {
    const scene = group.parent as (Scene & { fogNode?: N }) | null;
    if (!scene?.isScene) return;
    scene.fogNode = atmosphere.fogNode;
    scene.environment = atmosphere.environment;
  };
  group.addEventListener('added', onAdded);

  return {
    group,
    sun: atmosphere.sun,
    environment: atmosphere.environment,
    fogNode: atmosphere.fogNode,

    update(x, z, camera, dt, time) {
      if (disposed) return;
      U.time.value = time % 3600;
      focus(x, z);
      // the ring that only a teleport leaves unbuilt: driving into new chunks never does
      work(missing(Math.min(1, config.radius - 1), true) ? CATCH_UP : BUDGET);
      if (propsDirty) refill();
      props.update(dt);
      street.update(x, camera.position.y - 2.5, z, dt);
      breakers.update(dt, camera.position.x, camera.position.z);
      field.stream(camera.position.x, camera.position.z, 1);
      field.select(camera, config.reflections, 1);
      camera.getWorldDirection(forward);
      U.ahead.value.set(forward.x, forward.z).normalize();
      atmosphere.update(
        dt,
        camera,
        camera.position.x + forward.x * 45,
        camera.position.y - 3,
        camera.position.z + forward.z * 45,
      );
      sea.position.x = camera.position.x;
      sea.position.z = camera.position.z;
    },

    // Resolves once the 3x3 around the point stands; update() streams the rest. A newer
    // call, leaving the area or dispose() ends it early.
    async preload(x, z, onProgress) {
      if (disposed) return;
      const run = ++preloads;
      focus(x, z);
      const cx = centreX;
      const cz = centreZ;
      const total = missing(1, false) || 1;
      // pipelines compile alongside the building; a failed warm-up only means first-use stalls
      const warming = warmed ? null : warm().catch((e) => console.warn(e));
      let last = performance.now();
      while (jobs.length && missing(1, false)) {
        work(12);
        if (performance.now() - last < 30) continue;
        onProgress?.(1 - missing(1, false) / total);
        await new Promise((r) => setTimeout(r, 0));
        if (disposed || run !== preloads || Math.abs(centreX - cx) > 1 || Math.abs(centreZ - cz) > 1) return;
        last = performance.now();
      }
      field.stream(x, z, 16);
      if (propsDirty) refill();
      await warming;
      onProgress?.(1);
    },

    setAtmosphere(time, weather, instant) {
      atmosphere.set(time, weather, instant);
    },

    setTier(next) {
      if (disposed || CONFIG[next] === config) return;
      const interiors = config.interiors;
      config = CONFIG[next];
      renderer.shadowMap.enabled = shadows();
      atmosphere.setShadows(config.shadow);
      props.setShadows(shadows());
      props.near = config.radius > 1 ? 1 : 0;
      breakers.setShadows(shadows());
      warmed = false;
      if (interiors !== config.interiors) {
        mats.facade.dispose();
        mats.facade = facadeMaterial(shared, config.interiors);
      }
      for (const [key, chunk] of chunks) drop(key, chunk);
      jobs.length = 0;
      const cx = centreX;
      const cz = centreZ;
      centreX = centreZ = Number.NaN;
      if (!Number.isNaN(cx)) retarget(cx, cz);
    },

    breakProp(index, vx, vz) {
      if (disposed) return;
      const light: Emitter | null = props.knock(index, vx, vz);
      if (light) field.dirty(light.x, light.z);
      const h = props.haloOf.get(index);
      if (h !== undefined) {
        (haloAt.array as Float32Array)[(haloBase + h) * 4 + 3] = 0;
        // a zero size is floored to a pixel in the shader, so move it underground too
        (haloAt.array as Float32Array)[(haloBase + h) * 4 + 1] = -500;
        haloAt.needsUpdate = true;
      }
    },

    triggerBreaker(id) {
      if (disposed) return;
      for (const e of breakers.trigger(id)) field.dirty(e.x, e.z);
    },

    dispose() {
      disposed = true;
      group.removeEventListener('added', onAdded);
      for (const [key, chunk] of chunks) drop(key, chunk);
      jobs.length = 0;
      props.dispose();
      breakers.dispose();
      atmosphere.dispose();
      field.clear();
      group.traverse((o) => (o as Mesh).geometry?.dispose());
      warmTarget.dispose();
      for (const m of Object.values(mats)) m.dispose();
      shared.detail.dispose();
      signs.texture.dispose();
      ads.texture.dispose();
      stencils.texture.dispose();
    },
  };
}

function noLight(): void {}
