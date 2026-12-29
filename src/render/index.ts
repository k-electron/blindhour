/** The renderer: owns the WebGPU device, the scene and the frame. See contracts/render.ts. */
import { ACESFilmicToneMapping, Frustum, Group, Matrix4, Scene, Vector3, WebGPURenderer } from 'three/webgpu';
import type { Settings, TimeOfDay, Weather } from '../contracts/game';
import type { GameRenderer, RenderFrame, Tier } from '../contracts/render';
import type { World } from '../contracts/world';
import { CameraRig } from './camera';
import { type CarPose, Fleet } from './cars/fleet';
import { CarLibrary } from './cars/models';
import { type City, createCity } from './city';
import { Fx } from './fx';
import { Garage, SHOWROOM_Y } from './garage';
import { type Grade, gradeUniforms, Post } from './post';
import { Probe } from './probe';
import { AutoQuality, pickTier, TIERS } from './quality';
import { ResilientRenderer, type StageOptions } from './resilient';
import { noiseTexture, puffTexture } from './textures';
import { clamp, damp, smooth } from './util';

const ORDER: readonly Tier[] = ['low', 'medium', 'high', 'ultra'];
/** Metres in one frame that can only be a teleport. */
const JUMP = 150;

type SceneFog = Scene & { fogNode: City['fogNode'] | null };

const LOOK = {
  showroom: {
    exposure: 1.1,
    shadow: [0.94, 0.92, 1.08],
    high: [1.03, 1.0, 0.97],
    lift: [0.002, 0.0015, 0.005],
    saturation: 1.04,
    bloom: [0.3, 0.25, 1.2],
    night: 1,
    reflect: 1.2,
  },
  blindhour: {
    exposure: 1.15,
    shadow: [0.86, 0.82, 1.16],
    high: [1.05, 1.0, 0.96],
    lift: [0.0035, 0.002, 0.011],
    saturation: 1.08,
    bloom: [0.55, 0.3, 0.95],
    night: 1,
    reflect: 1.35,
  },
  dusk: {
    exposure: 1.0,
    shadow: [0.9, 0.84, 1.14],
    high: [1.14, 1.0, 0.86],
    lift: [0.004, 0.002, 0.008],
    saturation: 1.1,
    bloom: [0.34, 0.3, 1.25],
    night: 0.55,
    reflect: 2.1,
  },
  dawn: {
    exposure: 1.0,
    shadow: [0.94, 0.95, 1.08],
    high: [1.08, 1.0, 0.95],
    lift: [0.002, 0.002, 0.005],
    saturation: 1.02,
    bloom: [0.3, 0.3, 1.3],
    night: 0.3,
    reflect: 1.8,
  },
} as const;

class BlindhourRenderer implements GameRenderer {
  private renderer!: WebGPURenderer;
  private readonly scene = new Scene();
  private readonly rig = new CameraRig();
  private readonly grade: Grade = gradeUniforms();
  private readonly library = new CarLibrary();
  private readonly auto = new AutoQuality();
  private city!: City;
  private fleet!: Fleet;
  private fx!: Fx;
  private post!: Post;
  private world!: World;
  private settings!: Settings;
  private tier: Tier = 'medium';
  private webgpu = false;
  private time: TimeOfDay = 'blindhour';
  private weather: Weather = 'clear';
  private width = 960;
  private height = 540;
  private dpr = 1;
  private pixelRatio = 1;
  private hitFlash = 0;
  private streamed = false;
  /** Where the player was last frame outdoors; NaN until the first one. */
  private lastX = Number.NaN;
  private lastZ = Number.NaN;
  /** A fade over a jump across town: black until the near streets are built. */
  private cover: { since: number; ready: boolean; drawn: boolean; revealAt: number } | null = null;
  private garage!: Garage;
  private probe: Probe | null = null;
  private probeApplied = false;
  private probeTurn = false;
  private readonly fxGroup = new Group();
  private inShowroom = false;
  private cityFog: SceneFog['fogNode'] | null = null;
  private readonly frustum = new Frustum();
  private readonly viewProj = new Matrix4();
  private readonly camVel = new Vector3();
  private readonly lastCam = new Vector3();
  private readonly v = new Vector3();
  private readonly onTrauma = (a: number) => this.rig.addTrauma(a);
  private readonly options: StageOptions;
  private disposed = false;

  constructor(options: StageOptions) {
    this.options = options;
  }

  private tierFor(quality: Settings['quality']): Tier {
    const tier = pickTier(quality, this.webgpu);
    const cap = this.options.maxTier;
    return cap && ORDER.indexOf(tier) > ORDER.indexOf(cap) ? cap : tier;
  }

  private watchForLoss(renderer: WebGPURenderer): void {
    const lost = () => {
      if (!this.disposed) this.options.onLost();
    };
    // WebGPU: listen on the device itself, three ignores some loss reasons
    const device = (renderer.backend as { device?: { lost?: Promise<unknown> } }).device;
    void device?.lost?.then(lost);
    const target = renderer as unknown as { onDeviceLost(info: unknown): void };
    const base = target.onDeviceLost;
    target.onDeviceLost = (info) => {
      base.call(renderer, info);
      lost();
    };
  }

  async init(
    canvas: HTMLCanvasElement,
    world: World,
    settings: Settings,
    onProgress: (p: number, label: string) => void,
  ): Promise<void> {
    this.world = world;
    this.settings = settings;
    onProgress(0.02, 'Warming up the graphics card');
    const renderer = new WebGPURenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      forceWebGL: this.options.forceWebGL,
    });
    await renderer.init();
    this.renderer = renderer;
    this.watchForLoss(renderer);
    this.webgpu = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.info.autoReset = false;
    this.tier = this.tierFor(settings.quality);
    this.auto.reset(settings.quality === 'auto', this.tier);
    const cfg = TIERS[this.tier];
    this.width = canvas.clientWidth || window.innerWidth;
    this.height = canvas.clientHeight || window.innerHeight;
    this.dpr = window.devicePixelRatio || 1;

    onProgress(0.1, 'Building Port Solace');
    this.city = createCity(world, this.tier, renderer);
    // adding the group also hands the scene its sky environment and fog
    this.scene.add(this.city.group);

    onProgress(0.55, 'Rolling the cars out');
    await this.library.load((p) => onProgress(0.55 + p * 0.3, 'Rolling the cars out'));
    const noise = noiseTexture();
    this.fleet = new Fleet(this.scene, this.library, noise, cfg);
    this.scene.add(this.fxGroup);
    this.fx = new Fx(this.fxGroup, puffTexture(), cfg);
    this.cityFog = (this.scene as SceneFog).fogNode;
    this.garage = new Garage(renderer, noise, cfg.mirror);
    this.scene.add(this.garage.group);
    if (cfg.reflections) this.probe = new Probe(renderer, cfg.reflections, this.rig.camera.far);

    onProgress(0.9, 'Tuning the lights');
    this.post = new Post(renderer, this.scene, this.rig.camera, cfg, this.grade, settings.motionBlur);
    this.applySettings(settings);
    this.setAtmosphere(this.time, this.weather, true);
    this.resize(this.width, this.height, this.dpr);
    onProgress(1, 'Ready');
  }

  setAtmosphere(time: TimeOfDay, weather: Weather, instant: boolean): void {
    this.time = time;
    this.weather = weather;
    if (!this.city) return;
    this.city.setAtmosphere(time, weather, instant);
    this.fx.setAtmosphere(time, weather, instant);
    this.applyLook();
  }

  /** Exposure, grade and bloom for wherever the camera is. */
  private applyLook(): void {
    const look = LOOK[this.inShowroom ? 'showroom' : this.time];
    const clear = this.inShowroom || this.weather === 'clear';
    this.renderer.toneMappingExposure = look.exposure;
    const g = this.grade;
    g.shadow.value.fromArray(look.shadow);
    g.high.value.fromArray(look.high);
    g.lift.value.fromArray(look.lift);
    g.saturation.value = look.saturation * (!this.inShowroom && this.weather === 'fog' ? 0.9 : 1);
    this.post.setBloom(look.bloom[0] * (clear ? 1 : 1.18), look.bloom[1], look.bloom[2]);
    this.fleet.uniforms.night.value = look.night;
    this.fleet.setHeroReflection(look.reflect);
    this.scene.environmentIntensity = this.inShowroom ? 1.3 : 1;
  }

  private setShowroom(on: boolean): void {
    this.inShowroom = on;
    this.city.group.visible = !on;
    this.fxGroup.visible = !on;
    this.garage.group.visible = on;
    (this.scene as SceneFog).fogNode = on ? null : this.cityFog;
    this.scene.environment = on ? this.garage.environment : this.city.environment;
    if (!on) this.rig.camera.clearViewOffset();
    this.rig.reset();
    // in the showroom the paint mirrors the studio's softboxes, outdoors the live probe
    if (this.probe && this.probeApplied) {
      this.probeApplied = false;
      this.probe.invalidate();
      this.fleet.setHeroEnvironment(null);
    }
    this.cover = null;
    this.grade.fade.value = 0;
    this.applyLook();
  }

  applySettings(settings: Settings): void {
    const previous = this.settings;
    this.settings = settings;
    if (!this.post) return;
    this.fleet.uniforms.calm.value = settings.reduceFlashing ? 1 : 0;
    const tier = this.tierFor(settings.quality);
    const tierChanged = previous.quality !== settings.quality && tier !== this.tier;
    if (previous.quality !== settings.quality) this.auto.reset(settings.quality === 'auto', tier);
    if (tierChanged) this.setTier(tier);
    else if (previous.motionBlur !== settings.motionBlur) this.rebuildPost();
    this.resize(this.width, this.height, this.dpr);
  }

  private rebuildPost(): void {
    this.post.dispose();
    this.post = new Post(
      this.renderer,
      this.scene,
      this.rig.camera,
      TIERS[this.tier],
      this.grade,
      this.settings.motionBlur,
    );
    this.applyLook();
  }

  private setTier(tier: Tier): void {
    this.tier = tier;
    this.city.setTier(tier);
    this.rebuildPost();
  }

  resize(w: number, h: number, dpr: number): void {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    this.dpr = dpr || 1;
    if (!this.renderer) return;
    const cfg = TIERS[this.tier];
    this.pixelRatio = Math.max(0.5, Math.min(this.dpr, cfg.maxPixelRatio) * this.auto.scale);
    this.renderer.setPixelRatio(this.pixelRatio);
    // the style sheet sizes the canvas; a size written here would go stale when a phone turns
    this.renderer.setSize(this.width, this.height, false);
    this.rig.camera.aspect = this.width / this.height;
    this.rig.camera.updateProjectionMatrix();
  }

  private adapt(dt: number): void {
    const change = this.auto.sample(dt);
    if (!change) return;
    if (change === 'tier') this.setTier(this.auto.tier);
    this.resize(this.width, this.height, this.dpr);
  }

  private rival(frame: RenderFrame): CarPose | null {
    const list = this.fleet.list;
    let best: CarPose | null = null;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.agent === frame.sim.player) continue;
      const rank = p.agent!.kind === 'rival' ? 0 : p.agent!.kind === 'traffic' ? 2 : 1;
      const bestRank = !best ? 9 : best.agent!.kind === 'rival' ? 0 : best.agent!.kind === 'traffic' ? 2 : 1;
      if (rank < bestRank) best = p;
    }
    return best;
  }

  private handleEvents(frame: RenderFrame): void {
    for (let i = 0; i < frame.events.length; i++) {
      const e = frame.events[i];
      if (e.t === 'impact') {
        const hit = e.impact;
        if (hit.kind === 'prop' && hit.propIndex >= 0) {
          const car = this.fleet.poses.get(hit.a)?.agent?.car;
          this.city.breakProp(hit.propIndex, car?.vx ?? 0, car?.vz ?? 0);
        }
        if (hit.force > 16 && (hit.a === frame.sim.player.car.id || hit.b === frame.sim.player.car.id)) {
          this.hitFlash = 1;
        }
      } else if (e.t === 'breaker') this.city.triggerBreaker(e.id);
      else if (e.t === 'nitro' && e.on && e.agent === frame.sim.player.car.id) this.rig.addTrauma(0.22);
    }
    this.fx.events(frame, this.fleet, this.world, this.onTrauma);
  }

  render(frame: RenderFrame): void {
    if (!this.post) return;
    const dt = clamp(frame.dt, 0, 0.05);
    this.adapt(frame.dt);
    this.renderer.info.reset();
    const fleet = this.fleet;
    fleet.solve(frame, this.world);
    const player = fleet.player;
    if (!player) return;
    this.handleEvents(frame);
    const outdoors = frame.camera.mode !== 'garage' && frame.camera.mode !== 'title';
    if (outdoors && this.jumped(player)) this.startCover(player);
    // already black on screen: leave the machine to the city builder
    if (outdoors && this.cover?.drawn && !this.uncover()) return;

    const camera = this.rig.camera;
    const mode = frame.camera.mode;
    const showroom = mode === 'garage' || mode === 'title';
    const switched = showroom !== this.inShowroom;
    if (switched) this.setShowroom(showroom);
    if (!this.streamed) {
      this.streamed = true;
      this.stream(player);
    }
    const night = showroom ? 1 : LOOK[this.time].night;
    const { lodDistance: lod, drawDistance: reach, wheelDistance: wheelReach } = TIERS[this.tier];
    const hazy = this.weather === 'clear' ? 0 : 1;

    if (showroom) {
      fleet.showroom(SHOWROOM_Y, 0);
      this.garage.camera(camera, frame.camera, frame.time, dt, Math.max(1, player.kind.hz / 2.3), switched);
    } else {
      this.rig.update(frame.camera, player, this.rival(frame), this.world, this.settings, frame.time, dt);
      if (this.rig.cut || switched) {
        this.stream(player);
        this.camVel.set(0, 0, 0);
        this.lastCam.copy(camera.position);
      } else if (dt > 0) {
        this.v.copy(camera.position).sub(this.lastCam).divideScalar(dt);
        this.camVel.lerp(this.v, 1 - Math.exp(-8 * dt));
        this.lastCam.copy(camera.position);
      }
      this.city.update(player.x, player.z, camera, dt, frame.time);
    }

    this.viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProj, camera.coordinateSystem);
    fleet.uniforms.wet.value = damp(fleet.uniforms.wet.value, showroom ? 0.3 : this.fx.rainAmount, 1, dt);
    fleet.draw(frame, this.frustum, camera.position, lod, reach, wheelReach, night, hazy, showroom);
    if (!showroom) this.fx.update(frame, fleet, this.world, this.camVel, camera.position);
    fleet.lights.commit();
    this.reflect(player);
    this.updatePost(frame, player, dt);
    this.post.render();
    if (this.cover) this.cover.drawn = true;
  }

  private jumped(player: CarPose): boolean {
    const far = !(Math.hypot(player.x - this.lastX, player.z - this.lastZ) <= JUMP);
    this.lastX = player.x;
    this.lastZ = player.z;
    return far;
  }

  private startCover(player: CarPose): void {
    const cover = { since: performance.now(), ready: false, drawn: false, revealAt: 0 };
    this.cover = cover;
    this.grade.fade.value = 1;
    this.rig.reset();
    this.probe?.invalidate();
    const done = () => {
      cover.ready = true;
    };
    this.city
      // the nearest chunks are built first, so half way is everything within sight of the road
      .preload(player.x, player.z, (p) => {
        if (p >= 0.5) done();
      })
      .then(done, (e) => {
        done();
        if (!this.disposed) console.error(e);
      });
  }

  /** Advance the fade back in. False while the screen should stay black. */
  private uncover(): boolean {
    const cover = this.cover!;
    const now = performance.now();
    if (!cover.revealAt) {
      if (!cover.ready && now - cover.since < 1500) return false;
      cover.revealAt = now;
    }
    const left = 1 - (now - cover.revealAt) / 350;
    this.grade.fade.value = Math.max(0, left);
    if (left <= 0) this.cover = null;
    return true;
  }

  private stream(player: CarPose): void {
    this.city
      .preload(player.x, player.z, () => {})
      .catch((e) => {
        // a build still running when the stage was torn down has nothing left to build into
        if (!this.disposed) console.error(e);
      });
  }

  private reflect(player: CarPose): void {
    const probe = this.probe;
    if (!probe || this.inShowroom) return;
    this.probeTurn = !this.probeTurn;
    // every other frame is plenty for a reflection, once it exists
    if (probe.ready && this.probeTurn) return;
    this.fleet.setReflectionPass(true);
    this.fx.setReflectionPass(true);
    this.v.set(player.x, player.y + 1, player.z);
    // never more than one face a frame: a face is a whole extra view of the city
    probe.step(this.renderer, this.scene, this.v);
    this.fleet.setReflectionPass(false);
    this.fx.setReflectionPass(false);
    // until all six have been seen the paint keeps the sky environment
    if (probe.ready && !this.probeApplied) {
      this.probeApplied = true;
      this.fleet.setHeroEnvironment(probe.target.texture);
    }
  }

  private updatePost(frame: RenderFrame, p: CarPose, dt: number): void {
    const g = this.grade;
    const mode = frame.camera.mode;
    const driving = mode === 'chase' || mode === 'hood' || mode === 'bumper';
    const car = p.agent!.car;
    const boost = driving && car.nitroOn ? 1 : 0;
    g.time.value = frame.time % 1000;
    g.speed.value = damp(
      g.speed.value,
      driving && this.settings.motionBlur ? smooth(28, 88, Math.abs(car.speed)) + boost * 0.35 : 0,
      6,
      dt,
    );
    g.nitro.value = damp(g.nitro.value, boost, 8, dt);
    g.lens.value = damp(g.lens.value, mode === 'hood' || mode === 'bumper' ? this.fx.rainAmount : 0, 3, dt);
    this.hitFlash = Math.max(0, this.hitFlash - dt * 7);
    g.flash.value = this.settings.reduceFlashing ? 0 : this.hitFlash * 0.05;
    if (driving) {
      const back = frame.camera.lookBack ? -1 : 1;
      this.v
        .set(p.x + Math.sin(p.heading) * 45 * back, p.y + 0.6, p.z + Math.cos(p.heading) * 45 * back)
        .project(this.rig.camera);
      g.center.value.set(clamp(this.v.x * 0.5 + 0.5, 0.25, 0.75), clamp(0.5 - this.v.y * 0.5, 0.3, 0.7));
    } else g.center.value.set(0.5, 0.5);
  }

  stats() {
    const info = this.renderer?.info.render;
    const lens = this.rig?.camera.projectionMatrix.elements;
    return {
      backend: this.webgpu ? ('webgpu' as const) : ('webgl2' as const),
      calls: info?.drawCalls ?? 0,
      triangles: info?.triangles ?? 0,
      tier: this.tier,
      pixelRatio: this.pixelRatio,
      aspect: lens ? lens[5]! / lens[0]! : 0,
    };
  }

  dispose(): void {
    this.disposed = true;
    this.post?.dispose();
    this.probe?.dispose();
    this.garage?.dispose();
    this.fx?.dispose();
    this.fleet?.dispose();
    this.library.dispose();
    this.city?.dispose();
    this.renderer?.dispose();
  }
}

export function createRenderer(): GameRenderer {
  return new ResilientRenderer((options) => new BlindhourRenderer(options));
}
