/**
 * Survives a lost GPU. The first loss rebuilds the renderer, the second rebuilds it on WebGL2, and
 * after that the player is told to reload instead of being left looking at a frozen picture.
 * Each rebuild gets a new canvas because a canvas cannot change the kind of context it gave out.
 * A `bh-graphics` window event ('lost' | 'restored' | 'dead') lets the game pause if it wants to.
 */
import type { Settings, TimeOfDay, Weather } from '../contracts/game';
import type { GameRenderer, RenderFrame, Tier } from '../contracts/render';
import type { World } from '../contracts/world';

export interface StageOptions {
  forceWebGL: boolean;
  /** Ceiling on the quality tier after a loss, which is often the card running out of memory. */
  maxTier: Tier | null;
  onLost(): void;
}

export class ResilientRenderer implements GameRenderer {
  private stage: GameRenderer | null = null;
  private readonly make: (options: StageOptions) => GameRenderer;
  private canvas!: HTMLCanvasElement;
  private world!: World;
  private settings!: Settings;
  private time: TimeOfDay = 'blindhour';
  private weather: Weather = 'clear';
  private width = 0;
  private height = 0;
  private dpr = 1;
  private losses = 0;
  private busy = false;
  private lostWhileBusy = false;
  private banner: HTMLElement | null = null;
  private bannerTimer = 0;

  constructor(make: (options: StageOptions) => GameRenderer) {
    this.make = make;
  }

  async init(
    canvas: HTMLCanvasElement,
    world: World,
    settings: Settings,
    onProgress: (p: number, label: string) => void,
  ): Promise<void> {
    this.canvas = canvas;
    this.world = world;
    this.settings = settings;
    this.busy = true;
    try {
      await this.build(onProgress);
    } catch (e) {
      console.warn('render: WebGPU start failed, trying WebGL2', e);
      this.losses = 2;
      this.freshCanvas();
      await this.build(onProgress);
      this.say('Running in compatibility graphics mode (WebGL2).', 7000);
    }
    this.busy = false;
    if (this.lostWhileBusy) void this.recover();
  }

  private async build(onProgress: (p: number, label: string) => void): Promise<void> {
    const stage = this.make({
      forceWebGL: this.losses >= 2,
      maxTier: this.losses === 0 ? null : this.losses === 1 ? 'medium' : 'low',
      onLost: () => {
        // a late report from a stage already thrown away is not news
        if (stage === this.stage) void this.recover();
      },
    });
    this.stage = stage;
    await stage.init(this.canvas, this.world, this.settings, onProgress);
    stage.setAtmosphere(this.time, this.weather, true);
    if (this.width) stage.resize(this.width, this.height, this.dpr);
  }

  private async recover(): Promise<void> {
    if (this.busy) {
      this.lostWhileBusy = true;
      return;
    }
    this.busy = true;
    this.lostWhileBusy = false;
    this.losses++;
    this.discard();
    this.signal('lost');
    if (this.losses > 2) {
      this.dead();
      return;
    }
    this.say('Graphics reset. Restoring Port Solace…');
    try {
      // give the driver a moment to come back
      await new Promise((r) => setTimeout(r, 600));
      this.freshCanvas();
      await this.build(() => {});
    } catch (e) {
      console.warn('render: could not rebuild', e);
      this.busy = false;
      void this.recover();
      return;
    }
    this.busy = false;
    if (this.losses === 2) this.say('Graphics driver trouble: running in compatibility mode (WebGL2).', 7000);
    else this.say('');
    this.signal('restored');
    if (this.lostWhileBusy) void this.recover();
  }

  private discard(): void {
    const old = this.stage;
    this.stage = null;
    try {
      old?.dispose();
    } catch (e) {
      // freeing things that belonged to a dead device is allowed to fail
      console.warn('render: dispose after loss', e);
    }
  }

  private freshCanvas(): void {
    const next = this.canvas.cloneNode(false) as HTMLCanvasElement;
    this.canvas.replaceWith(next);
    this.canvas = next;
  }

  private signal(state: 'lost' | 'restored' | 'dead'): void {
    window.dispatchEvent(new CustomEvent('bh-graphics', { detail: state }));
  }

  private say(text: string, ms = 0): void {
    window.clearTimeout(this.bannerTimer);
    this.banner?.remove();
    this.banner = null;
    if (!text) return;
    const el = document.createElement('div');
    el.setAttribute('role', 'status');
    el.textContent = text;
    el.style.cssText =
      'position:fixed;left:50%;top:max(16px,env(safe-area-inset-top));transform:translateX(-50%);z-index:1000;' +
      'max-width:90vw;padding:10px 18px;background:#0b0a12ee;color:#f2eefc;border:1px solid #36e0ff66;' +
      'border-radius:6px;font:600 15px/1.4 system-ui,sans-serif;text-align:center';
    document.body.append(el);
    this.banner = el;
    if (ms) this.bannerTimer = window.setTimeout(() => this.say(''), ms);
  }

  private dead(): void {
    this.say('The graphics driver stopped responding. Your progress is saved. ');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Reload';
    button.style.cssText = 'margin-left:8px;padding:6px 14px;font:inherit;cursor:pointer';
    button.onclick = () => location.reload();
    this.banner?.append(button);
    this.signal('dead');
  }

  setAtmosphere(time: TimeOfDay, weather: Weather, instant: boolean): void {
    this.time = time;
    this.weather = weather;
    if (!this.busy) this.stage?.setAtmosphere(time, weather, instant);
  }

  applySettings(settings: Settings): void {
    this.settings = settings;
    if (!this.busy) this.stage?.applySettings(settings);
  }

  resize(w: number, h: number, dpr: number): void {
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    if (!this.busy) this.stage?.resize(w, h, dpr);
  }

  render(frame: RenderFrame): void {
    if (!this.busy) this.stage?.render(frame);
  }

  stats(): ReturnType<GameRenderer['stats']> {
    return this.stage?.stats() ?? { backend: 'webgl2', calls: 0, triangles: 0, tier: 'low', pixelRatio: 1, aspect: 0 };
  }

  dispose(): void {
    this.say('');
    this.discard();
  }
}
