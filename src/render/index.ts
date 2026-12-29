/** The renderer: owns the WebGPU device, the scene and the frame. See contracts/render.ts. */
import { ACESFilmicToneMapping, Frustum, Matrix4, Scene, Vector3, WebGPURenderer } from 'three/webgpu';
import type { Settings, TimeOfDay, Weather } from '../contracts/game';
import type { GameRenderer, RenderFrame, Tier } from '../contracts/render';
import type { World } from '../contracts/world';
import { CameraRig } from './camera';
import { type CarPose, Fleet } from './cars/fleet';
import { CarLibrary } from './cars/models';
import { type City, createCity } from './city';
import { Fx } from './fx';
import { type Grade, gradeUniforms, Post } from './post';
import { AutoQuality, pickTier, TIERS } from './quality';
import { noiseTexture, puffTexture } from './textures';
import { clamp, damp, smooth } from './util';

const LOOK = {
  blindhour: {
    exposure: 1.15,
    shadow: [0.86, 0.82, 1.16],
    high: [1.05, 1.0, 0.96],
    lift: [0.0035, 0.002, 0.011],
    saturation: 1.08,
    bloom: [0.55, 0.3, 0.95],
    night: 1,
  },
  dusk: {
    exposure: 1.0,
    shadow: [0.9, 0.84, 1.14],
    high: [1.14, 1.0, 0.86],
    lift: [0.004, 0.002, 0.008],
    saturation: 1.1,
    bloom: [0.34, 0.3, 1.25],
    night: 0.55,
  },
  dawn: {
    exposure: 1.0,
    shadow: [0.94, 0.95, 1.08],
    high: [1.08, 1.0, 0.95],
    lift: [0.002, 0.002, 0.005],
    saturation: 1.02,
    bloom: [0.3, 0.3, 1.3],
    night: 0.3,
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
  private readonly frustum = new Frustum();
  private readonly viewProj = new Matrix4();
  private readonly camVel = new Vector3();
  private readonly lastCam = new Vector3();
  private readonly v = new Vector3();
  private readonly onTrauma = (a: number) => this.rig.addTrauma(a);

  async init(
    canvas: HTMLCanvasElement,
    world: World,
    settings: Settings,
    onProgress: (p: number, label: string) => void,
  ): Promise<void> {
    this.world = world;
    this.settings = settings;
    onProgress(0.02, 'Warming up the graphics card');
    const renderer = new WebGPURenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    await renderer.init();
    this.renderer = renderer;
    this.webgpu = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.info.autoReset = false;
    this.tier = pickTier(settings.quality, this.webgpu);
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
    this.fleet = new Fleet(this.scene, this.library, noiseTexture(), cfg);
    this.fx = new Fx(this.scene, puffTexture(), cfg);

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
    const look = LOOK[time];
    this.city.setAtmosphere(time, weather, instant);
    this.fx.setAtmosphere(time, weather, instant);
    this.renderer.toneMappingExposure = look.exposure;
    const g = this.grade;
    g.shadow.value.fromArray(look.shadow);
    g.high.value.fromArray(look.high);
    g.lift.value.fromArray(look.lift);
    g.saturation.value = look.saturation * (weather === 'fog' ? 0.9 : 1);
    this.post.setBloom(look.bloom[0] * (weather === 'clear' ? 1 : 1.18), look.bloom[1], look.bloom[2]);
    this.fleet.uniforms.night.value = look.night;
  }

  applySettings(settings: Settings): void {
    const previous = this.settings;
    this.settings = settings;
    if (!this.post) return;
    this.fleet.uniforms.calm.value = settings.reduceFlashing ? 1 : 0;
    const tier = pickTier(settings.quality, this.webgpu);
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
    this.setAtmosphere(this.time, this.weather, false);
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
    this.renderer.setSize(this.width, this.height, true);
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

    const camera = this.rig.camera;
    this.rig.update(frame.camera, player, this.rival(frame), this.world, this.settings, frame.time, dt);
    if (this.rig.cut || !this.streamed) {
      this.streamed = true;
      void this.city.preload(player.x, player.z, () => {});
      this.camVel.set(0, 0, 0);
      this.lastCam.copy(camera.position);
    } else if (dt > 0) {
      this.v.copy(camera.position).sub(this.lastCam).divideScalar(dt);
      this.camVel.lerp(this.v, 1 - Math.exp(-8 * dt));
      this.lastCam.copy(camera.position);
    }
    this.city.update(player.x, player.z, camera, dt, frame.time);

    this.viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProj, camera.coordinateSystem);
    const night = LOOK[this.time].night;
    fleet.uniforms.wet.value = damp(fleet.uniforms.wet.value, this.fx.rainAmount, 1, dt);
    fleet.draw(
      frame,
      this.frustum,
      camera.position,
      TIERS[this.tier].lodDistance,
      night,
      this.weather === 'clear' ? 0 : 1,
    );
    this.fx.update(frame, fleet, this.world, this.camVel);
    fleet.lights.commit();
    this.updatePost(frame, player, dt);
    this.post.render();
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
    return {
      backend: this.webgpu ? ('webgpu' as const) : ('webgl2' as const),
      calls: info?.drawCalls ?? 0,
      triangles: info?.triangles ?? 0,
      tier: this.tier,
      pixelRatio: this.pixelRatio,
    };
  }

  dispose(): void {
    this.post?.dispose();
    this.fx?.dispose();
    this.fleet?.dispose();
    this.library.dispose();
    this.city?.dispose();
    this.renderer?.dispose();
  }
}

export function createRenderer(): GameRenderer {
  return new BlindhourRenderer();
}
