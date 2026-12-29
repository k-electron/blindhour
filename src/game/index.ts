/** The game: owns the state machine, runs the sim, and glues world, render, audio, UI and story together. */

import { CARS, carById, defaultLook, RIVALS, tunedSpec, upgradePrice } from '../content/cars';
import { TIPS, TUTORIAL } from '../content/codex';
import { EVENTS, eventById, GHOST_SOURCES } from '../content/events';
import { levelForRep, medalPayout, nightMultiplier, START_CASH } from '../content/progression';
import { BARKS, BEATS, CHAPTERS, CHARACTERS, WICK_TAPES } from '../content/story';
import type {
  CarLook,
  GameActions,
  SaveGame,
  Screen,
  Settings,
  StoryBeat,
  TimeOfDay,
  Toast,
  UpgradeSlot,
  Weather,
} from '../contracts/game';
import { MAX_UPGRADE } from '../contracts/game';
import type { CameraRequest, GameAudio, GameRenderer, MusicMood, RenderFrame } from '../contracts/render';
import type { CarInput, EventDef, EventResult, EventRun, SimEvent } from '../contracts/sim';
import { STEP } from '../contracts/sim';
import type { Poi, RoadHit, World } from '../contracts/world';
import { clamp, damp } from '../core/math';
import { createSim, type Sim } from '../sim';
import { ghostFits } from '../sim/ghost';
import type { Input } from '../ui/bindings';
import type { UiStore } from '../ui/store';
import { Advisor } from './advisor';
import { Autopilot, project } from './autopilot';
import { availableEvents, hasWon, nextBeat, objectiveFor, type Trigger } from './director';
import { clearGhosts, loadGhost, saveGhostIfBest } from './ghosts';
import { Narrator } from './narrator';
import { newSave, ownCar, wipeSave, writeSave, writeSettings } from './save';

export const DISTRICT_NAMES: Record<string, string> = {
  crown: 'The Crown',
  lantern: 'Lantern Row',
  sump: 'The Sump',
  saltway: 'Saltway',
  ridge: "Widow's Ridge",
};

/** Screens during which the city keeps moving. */
const LIVE: ReadonlySet<Screen> = new Set<Screen>([
  'title',
  'newgame',
  'cutscene',
  'drive',
  'results',
  'busted',
  'escaped',
  'credits',
]);
const START_CAR = 'wick-coupe';
const NEUTRAL: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: true, nitro: false };
const EVENT_RADIUS = 16;
const PROMPT_HOLD = 45;
const GUIDE_ARRIVED = 12;
const POI_RADIUS = 13;

export class Game implements GameActions {
  readonly store: UiStore;
  readonly world: World;
  readonly renderer: GameRenderer;
  readonly audio: GameAudio;
  readonly input: Input;
  sim: Sim;
  readonly narrator: Narrator;
  readonly advisor: Advisor;
  readonly autopilot: Autopilot;
  autopilotOn = false;

  private save: SaveGame | null = null;
  private acc = 0;
  private time = 0;
  private events: SimEvent[] = [];
  private readonly control: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };
  private readonly camera: CameraRequest = { mode: 'title' };
  private readonly looks = new Map<number, CarLook>();
  private readonly frameData: RenderFrame;
  private readonly road: RoadHit = { edge: -1, s: 0, lateral: 0, dist: 0, x: 0, y: 0, z: 0, heading: 0 };
  private history: Screen[] = [];
  private unlocked: string[] = [];
  private weather: Weather = 'rain';
  private weatherLeft = 240;
  private sinceBank = 0;
  private autosave = 0;
  private slow = 0;
  /** `auto`: drawn by the game to the current objective, not chosen on the map. */
  private onCourse = false;
  private gps: { x: number; z: number; route: ReturnType<World['route']>; next: number; auto?: boolean } | null = null;
  /** Objective whose automatic route the player cleared. */
  private dismissed = '';
  private lastEvent: EventDef | null = null;
  private near: { kind: 'garage' | 'shop'; poi: Poi } | { kind: 'event'; def: EventDef } | null = null;
  private toastId = 0;
  private roamDelay = 0;
  private lastNag = 0;
  /** Beats playing or queued right now. */
  private readonly inFlight = new Set<string>();
  /** True once the car is where the player left it, not where the title screen drove it. */
  private roaming = false;
  private launching = 0;
  private tapeTurn = 0;
  private water = 0;
  private lookback = false;

  constructor(p: {
    store: UiStore;
    world: World;
    renderer: GameRenderer;
    audio: GameAudio;
    input: Input;
    save: SaveGame | null;
  }) {
    this.store = p.store;
    this.world = p.world;
    this.renderer = p.renderer;
    this.audio = p.audio;
    this.input = p.input;
    this.save = p.save;
    this.store.save.value = p.save;
    this.store.hasSave.value = p.save !== null;
    this.autopilot = new Autopilot(p.world);
    this.sim = this.makeSim();
    this.narrator = new Narrator(p.store, p.audio);
    this.advisor = new Advisor(TIPS, TUTORIAL, {
      tip: (t) => {
        if (!this.store.settings.value.tips || !this.save || this.save.discoveredTips.includes(t.id)) return false;
        this.save.discoveredTips.push(t.id);
        this.toast({
          kind: 'tip',
          title: 'Bash',
          body: t.text,
          ttl: 9,
          who: 'bash',
          ...(t.codex ? { codex: t.codex } : {}),
        });
        return true;
      },
      step: (i) => {
        if (this.save) this.save.tutorialStep = i;
        this.store.tutorial.value = i >= 0 ? (TUTORIAL[i] ?? null) : null;
        if (i !== 0) this.audio.ui('reward');
      },
    });
    this.frameData = {
      sim: this.sim.state,
      alpha: 0,
      dt: 0,
      time: 0,
      camera: this.camera,
      events: this.events,
      looks: this.looks,
      extras: { spikes: this.sim.spikes, helicopter: this.sim.helicopter, markers: [], gps: [] },
    };
    this.input.onAction((e) => {
      if (e.action === 'lookback') {
        this.lookback = e.down;
        return;
      }
      if (!e.down) return;
      const s = this.store.screen.value;
      if (e.action === 'pause') {
        if (s === 'drive') this.go('pause');
        else if (s === 'cutscene') this.skipCutscene();
        else if (s === 'pause' || s === 'map' || s === 'codex' || s === 'prerace') this.back();
      } else if (s === 'drive') {
        if (e.action === 'map') this.go('map');
        else if (e.action === 'codex') this.go('codex');
        else if (e.action === 'reset') this.resetCar();
        else if (e.action === 'interact') this.interact();
        else if (e.action === 'camera') this.cycleCamera();
      } else if ((s === 'map' && e.action === 'map') || (s === 'codex' && e.action === 'codex')) this.back();
      else if (s === 'cutscene' && e.action === 'interact') this.advanceDialogue();
    });
    this.refreshProgress();
    this.atmosphere(this.save?.timeOfDay ?? 'blindhour', 'rain', true);
  }

  // ---------------------------------------------------------------- setup

  private makeSim(): Sim {
    const s = this.save;
    const owned = s?.cars[s.activeCar] ?? ownCar(carById(START_CAR));
    const def = carById(owned.carId);
    const spawn = s ?? this.spawnPoint();
    const y = this.groundY(spawn.x, spawn.z, s ? s.y : 400);
    const sim = createSim(this.world, {
      seed: 7,
      player: {
        spec: tunedSpec(def, owned.upgrades),
        model: def.id,
        paint: owned.look.paint,
        name: s?.playerName ?? 'Stray',
      },
      x: spawn.x,
      y,
      z: spawn.z,
      heading: spawn.heading,
    });
    this.looks.set(0, owned.look);
    return sim;
  }

  private groundY(x: number, z: number, hint: number): number {
    return this.world.ground(x, z, hint, { y: 0, nx: 0, ny: 1, nz: 0, surface: 'asphalt', edge: -1 }).y;
  }

  /** On the road outside the first garage, pointing along it. */
  private spawnPoint(poi?: Poi) {
    const g =
      poi ??
      this.world.pois.find((p) => p.kind === 'garage' && p.district === 'lantern') ??
      this.world.pois.find((p) => p.kind === 'garage');
    if (!g) return { x: 0, y: 0, z: 0, heading: 0 };
    const hit = this.world.nearestRoad(g.x, g.z, g.y, 120, this.road);
    if (!hit) return { x: g.x, y: g.y, z: g.z, heading: g.rot };
    const e = this.world.edges[hit.edge]!;
    const off = Math.min(e.width / 2 - 2, e.width * 0.27);
    return {
      x: hit.x - Math.cos(hit.heading) * off,
      y: hit.y,
      z: hit.z + Math.sin(hit.heading) * off,
      heading: hit.heading,
    };
  }

  private rebuildSim(): void {
    this.sim = this.makeSim();
    this.frameData.sim = this.sim.state;
    this.frameData.extras.spikes = this.sim.spikes;
    this.frameData.extras.helicopter = this.sim.helicopter;
    this.autopilot.reset();
    this.gps = null;
    this.store.hud.gps = [];
  }

  // ---------------------------------------------------------------- frame

  /** One rendered frame. dt in real seconds. */
  frame(dt: number): void {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    const screen = this.store.screen.value;
    // A chase waits while a scene or a results screen is up: nobody gets busted by a menu.
    const chased = screen !== 'drive' && this.sim.state.pursuit.phase !== 'none';
    const paused = this.store.gate.value || !LIVE.has(screen) || chased;
    if (!paused) this.advance(dt, screen);
    if (!this.store.gate.value && (screen === 'drive' || screen === 'cutscene')) this.narrator.update(dt);

    const f = this.frameData;
    f.sim = this.sim.state;
    f.alpha = paused ? 1 : clamp(this.acc / STEP, 0, 1);
    f.dt = paused ? 0 : dt;
    f.time = this.time;
    this.aimCamera(screen);
    this.renderer.render(f);
    const car = this.sim.state.player.car;
    const def = carById(this.sim.state.player.model);
    this.audio.update({
      player: car,
      engine: def.engine,
      sim: this.sim.state,
      events: this.events,
      dt,
      listener: car,
      paused: paused || screen === 'title' || screen === 'newgame',
    });
    this.events.length = 0;
    this.updateHud(dt, screen);
  }

  /** Fixed steps plus the slower rules, without drawing. */
  advance(dt: number, screen = this.store.screen.value): void {
    const s = this.sim;
    const driving = screen === 'drive';
    this.input.setEnabled(driving);
    if (driving && !this.autopilotOn) this.input.read(dt, this.control);
    else if (driving || screen === 'title' || screen === 'newgame' || screen === 'credits' || screen === 'results')
      this.autopilot.drive(s.state, dt, this.control, driving ? 95 : 24);
    else Object.assign(this.control, NEUTRAL);
    if (this.autopilot.needsReset) {
      this.autopilot.needsReset = false;
      this.resetCar();
    }

    this.acc += dt;
    while (this.acc >= STEP) {
      this.acc -= STEP;
      s.step(this.control);
      if (s.state.events.length) {
        for (const e of s.state.events) {
          this.events.push(e);
          this.onSimEvent(e);
        }
        s.state.events.length = 0;
      }
    }
    if (this.save && driving) this.tickRules(dt);
    this.tickWeather(dt);
  }

  private tickRules(dt: number): void {
    const save = this.save!;
    const sim = this.sim.state;
    const car = sim.player.car;
    save.playTime += dt;
    save.stats.distance = (save.stats.distance ?? 0) + Math.abs(car.speed) * dt;
    save.stats.topSpeed = Math.max(save.stats.topSpeed ?? 0, car.speed * 3.6);
    if (save.timeOfDay === 'blindhour') this.sinceBank += dt / 60;

    // Driving into the sea puts you back on the road after a beat.
    this.water = car.surface === 'water' ? this.water + dt : 0;
    if (this.water > 1.2) {
      this.water = 0;
      this.sim.resetToRoad();
    }

    this.advisor.setFlag(
      'boss-ready',
      !!this.store.available.value.find((id) => eventById(id)?.boss && !hasWon(save, id)),
    );
    this.advisor.update(dt, sim, save, this.control, this.gps !== null, !!this.store.call.value);

    this.slow += dt;
    if (this.slow < 0.25) return;
    this.slow = 0;
    sim.copsEnabled = this.copsOn;
    this.findPrompt();
    this.guide();
    this.updateGps();
    this.updateMarkers();
    this.updateMusic();
    const free = !sim.run && sim.pursuit.phase === 'none';
    this.roamDelay = free ? this.roamDelay + 0.25 : 0;
    if (free && save.nightRep > 400 + save.level * 120 && this.time - this.lastNag > 300) {
      this.lastNag = this.time;
      this.narrator.bark(BARKS['night-bank-reminder'], 30);
    }
    if (this.roamDelay > 3 && !this.narrator.busy) this.trigger('roam');
    this.autosave += 0.25;
    if (this.autosave > 20 && free) this.persist();
  }

  private tickWeather(dt: number): void {
    this.weatherLeft -= dt;
    if (this.weatherLeft <= 0 && !this.sim.state.run) {
      const night = this.tod === 'blindhour';
      const r = Math.random();
      this.weather = r < (night ? 0.55 : 0.15) ? 'rain' : r < (night ? 0.7 : 0.3) ? 'fog' : 'clear';
      this.weatherLeft = 200 + Math.random() * 200;
      this.renderer.setAtmosphere(this.tod, this.weather, false);
    }
    const wet = gripFor(this.tod, this.weather);
    this.sim.state.wetness = damp(this.sim.state.wetness, wet, 0.05, dt);
  }

  private get tod(): TimeOfDay {
    return this.save?.timeOfDay ?? 'blindhour';
  }

  atmosphere(t: TimeOfDay, w: Weather, instant: boolean): void {
    if (this.save) this.save.timeOfDay = t;
    this.weather = w;
    this.renderer.setAtmosphere(t, w, instant);
    this.sim.state.wetness = gripFor(t, w);
    this.sim.state.trafficDensity = t === 'blindhour' ? 0.55 : 1;
    this.applyDifficulty();
    this.sim.state.copsEnabled = this.copsOn;
  }

  /** No police until a new driver has finished a first event: nobody learns to steer while being chased. */
  private get copsOn(): boolean {
    const stats = this.save?.stats;
    return !!stats && Object.keys(stats).some((k) => k === 'wins' || k.startsWith('lost:'));
  }

  private applyDifficulty(): void {
    const d = this.store.settings.value.difficulty;
    this.sim.state.copEase = d === 'easy' ? 1.6 : d === 'hard' ? 0.8 : 1;
  }

  private aimCamera(screen: Screen): void {
    const c = this.camera;
    const o = this.store.orbit;
    c.lookBack = this.lookback && screen === 'drive';
    if (
      screen === 'drive' ||
      screen === 'pause' ||
      screen === 'map' ||
      screen === 'codex' ||
      screen === 'settings' ||
      screen === 'prerace'
    ) {
      const cam = this.store.settings.value.camera;
      c.mode = this.store.save.value ? (cam === 'hood' ? 'hood' : cam === 'bumper' ? 'bumper' : 'chase') : 'title';
    } else if (screen === 'garage' || screen === 'dealer') {
      c.mode = 'garage';
      c.yaw = o.yaw;
      c.pitch = o.pitch;
      c.zoom = o.zoom;
      const prev = this.store.preview.value;
      if (prev) {
        this.looks.set(0, prev.look);
        this.sim.state.player.model = prev.carId;
      }
    } else if (screen === 'cutscene') {
      c.mode = 'cutscene';
      c.shot = this.store.dialogue.value?.line.shot ?? 'orbit';
    } else if (screen === 'results' || screen === 'busted' || screen === 'escaped') c.mode = 'results';
    else c.mode = 'title';
  }

  // ---------------------------------------------------------------- sim events

  private onSimEvent(e: SimEvent): void {
    const save = this.save;
    if (!save || this.store.screen.value !== 'drive') return;
    const stat = (k: string, n = 1) => {
      save.stats[k] = (save.stats[k] ?? 0) + n;
    };
    this.advisor.onEvent(e);
    switch (e.t) {
      case 'impact':
        if (e.impact.a === 0 || e.impact.b === 0) {
          const f = e.impact.force;
          this.input.rumble(clamp(f / 18, 0.15, 1), 60 + f * 8);
          if (f > 14 && e.impact.kind !== 'land') this.narrator.bark(BARKS.crash, 40);
        }
        break;
      case 'nearmiss':
        if (e.agent !== 0) break;
        stat('nearMisses');
        this.earnRep(8);
        this.narrator.bark(BARKS['near-miss'], 60);
        break;
      case 'drift-end':
        stat('driftPoints', e.points);
        save.stats.bestDrift = Math.max(save.stats.bestDrift ?? 0, e.points);
        this.earnRep(Math.min(120, e.points / 60));
        if (e.points > 4000) this.narrator.bark(BARKS['big-drift'], 45);
        break;
      case 'jump':
        if (e.time > 0.8) {
          stat('jumps');
          this.earnRep(e.time * 25);
        }
        break;
      case 'speedcam': {
        const key = `cam:${e.id}`;
        const best = save.bestTimes[key] ?? 0;
        if (e.kmh > best + 1) {
          save.bestTimes[key] = Math.round(e.kmh);
          this.earnRep(20 + e.kmh / 4);
          this.toast({
            kind: 'reward',
            title: `Speed camera: ${this.speed(e.kmh)}`,
            body: best ? `Old best ${this.speed(best)}` : 'New record',
            ttl: 3,
          });
        }
        break;
      }
      case 'poi':
        this.foundPoi(e.id);
        break;
      case 'countdown':
        if (e.n === 0)
          this.narrator.bark(
            this.lastEvent?.boss ? BARKS[`boss-taunt-${this.lastEvent.boss}`] : BARKS['race-start'],
            0,
          );
        break;
      case 'event-end':
        this.finishEvent(e.result);
        break;
      case 'pursuit-start':
        this.trigger('first-pursuit');
        this.narrator.bark(BARKS['heat-1'], 0);
        break;
      case 'heat':
        if (e.level > 1) this.narrator.bark(BARKS[`heat-${e.level}`], 5);
        break;
      case 'cop-wrecked':
        stat('copsWrecked');
        this.narrator.bark(BARKS['cop-wrecked'], 20);
        this.earnRep(60);
        break;
      case 'breaker':
        stat('breakers');
        this.narrator.bark(BARKS.breaker, 0);
        break;
      case 'spike':
        if (e.agent !== 0) break;
        this.input.rumble(1, 400);
        this.narrator.bark(BARKS.spiked, 0);
        break;
      case 'radio':
        this.toast({ kind: 'radio', title: 'Night Division', body: e.line, ttl: 4 });
        break;
      case 'escaped':
        this.onEscaped(e.heat, e.bounty);
        break;
      case 'busted':
        this.onBusted(e.heat, e.bounty);
        break;
    }
  }

  /** Free-roam rep. At night it's at risk; at dusk it's banked at once and worth half. */
  private earnRep(n: number): void {
    const s = this.save;
    if (!s) return;
    if (this.tod === 'blindhour') s.nightRep += n * nightMultiplier(this.sinceBank);
    else this.bankRep(n * 0.5);
  }

  private bankRep(n: number): void {
    const s = this.save;
    if (!s || n <= 0) return;
    const before = s.level;
    s.rep += n;
    s.level = levelForRep(s.rep);
    if (s.level > before) {
      this.refreshProgress();
      this.audio.ui('levelup');
      this.toast({
        kind: 'unlock',
        title: `Level ${s.level}`,
        body: 'New events and cars may be open. Check the map.',
        ttl: 5,
      });
    }
  }

  private foundPoi(id: string): void {
    const s = this.save!;
    if (s.found.includes(id)) return;
    const poi = this.world.pois.find((p) => p.id === id);
    if (!poi) return;
    s.found.push(id);
    const count = (k: Poi['kind']) => {
      let n = 0;
      let all = 0;
      for (const p of this.world.pois) {
        if (p.kind !== k) continue;
        all++;
        if (s.found.includes(p.id)) n++;
      }
      return [n, all] as const;
    };
    if (poi.kind === 'shard') {
      const [n, all] = count('shard');
      const tape = WICK_TAPES[n - 1];
      this.audio.ui('reward');
      this.earnRep(80);
      this.toast({ kind: 'unlock', title: `Wick's tape ${n} of ${all}`, body: tape?.title ?? '', ttl: 5 });
      if (tape) this.narrator.tape(tape.lines);
    } else if (poi.kind === 'billboard') {
      const [n, all] = count('billboard');
      s.cash += 400;
      this.toast({ kind: 'reward', title: `Lumen billboard ${n} of ${all}`, body: '+$400', ttl: 3 });
    } else if (poi.kind === 'garage' || poi.kind === 'shop' || poi.kind === 'landmark')
      this.toast({
        kind: 'info',
        title: poi.name,
        body: poi.kind === 'garage' ? 'Garage found. You can fast travel here.' : 'Discovered',
        ttl: 4,
      });
    this.publish();
  }

  // ---------------------------------------------------------------- pursuit outcomes

  private onEscaped(heat: number, bounty: number): void {
    const s = this.save!;
    const gained = Math.round(60 * heat + bounty / 40);
    s.stats.escapes = (s.stats.escapes ?? 0) + 1;
    s.stats.bestHeat = Math.max(s.stats.bestHeat ?? 0, heat);
    this.earnRep(gained);
    if (!this.sim.state.run) {
      this.toast({
        kind: 'reward',
        title: 'You lost them',
        body: `Heat ${Math.max(1, Math.floor(heat))}. +${gained} rep`,
        ttl: 5,
      });
      this.audio.ui('reward');
      this.trigger('first-escape');
    }
    this.narrator.bark(BARKS.escaped, 0);
  }

  private onBusted(heat: number, bounty: number): void {
    const s = this.save!;
    if (this.sim.state.run) this.sim.abortEvent();
    const repLost = Math.round(s.nightRep);
    const fine = Math.round(Math.min(s.cash * 0.1, 400 * Math.max(1, heat)));
    s.nightRep = 0;
    s.cash -= fine;
    s.stats.busts = (s.stats.busts ?? 0) + 1;
    this.sinceBank = 0;
    this.narrator.suspend();
    this.store.outcome.value = { kind: 'busted', heat, bounty, repLost, fine, repGained: 0 };
    this.persist();
    this.show('busted');
  }

  private leaveBusted(): void {
    this.sim.clearPursuit();
    const p = this.spawnPoint(this.nearestGarage(false));
    this.sim.teleport(p.x, p.y, p.z, p.heading);
    this.store.outcome.value = null;
    this.show('drive');
    this.trigger('first-busted');
    this.narrator.bark(BARKS.busted, 0);
  }

  private nearestGarage(foundOnly: boolean): Poi | undefined {
    const c = this.sim.state.player.car;
    let best: Poi | undefined;
    let bd = Infinity;
    for (const p of this.world.pois) {
      if (p.kind !== 'garage' || (foundOnly && !this.save?.found.includes(p.id))) continue;
      const d = (p.x - c.x) ** 2 + (p.z - c.z) ** 2;
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- events

  startEvent(id: string): void {
    const def = eventById(id);
    if (!def || !this.save) return;
    if (!this.sim.state.run && this.sim.state.pursuit.phase !== 'none') {
      this.audio.ui('deny');
      this.toast({ kind: 'warn', title: 'Lose the cops first', ttl: 3 });
      return;
    }
    const beat = nextBeat(this.save, this.waiting(), EVENTS, 'pre-event', id);
    this.store.prerace.value = null;
    if (beat) {
      this.playBeat(beat, () => void this.launch(def));
      if (beat.kind !== 'cutscene') void this.launch(def);
    } else void this.launch(def);
  }

  private async launch(def: EventDef): Promise<void> {
    const diff = this.store.settings.value.difficulty;
    // Every loss here eases the rivals a little, so nobody gets stuck on one boss. Not on Ruthless.
    const losses = diff === 'hard' ? 0 : (this.save?.stats[`lost:${def.id}`] ?? 0);
    const scale = diff === 'easy' ? 0.7 : diff === 'hard' ? 1.2 : 1;
    const difficulty = clamp(def.difficulty * scale * (1 - Math.min(0.5, losses * 0.1)), 0, 1);
    const turn = ++this.launching;
    const save = this.save;
    let ghost: Awaited<ReturnType<typeof loadGhost>> = null;
    if (def.id === 'final-pale') {
      const course = this.world.route(def.waypoints, false);
      for (const src of GHOST_SOURCES) {
        const track = await loadGhost(src);
        if (!track || !course || !ghostFits(course, track)) continue;
        ghost = track;
        break;
      }
    }
    // The player may have quit or picked something else while the recording loaded.
    if (turn !== this.launching || save !== this.save || this.store.screen.value === 'title') return;
    this.lastEvent = def;
    this.gps = null;
    this.store.hud.gps = [];
    const ok = this.sim.startEvent(def, {
      difficulty,
      rivals: this.pickRivals(def, difficulty),
      ...(ghost ? { ghost } : {}),
    });
    if (!ok) {
      this.toast({ kind: 'warn', title: 'That road is closed right now', ttl: 3 });
      return;
    }
    this.syncLooks();
    this.show('drive');
    this.history = [];
  }

  /** Rivals near the class of the player's car, bosses in their own ride. */
  private pickRivals(def: EventDef, difficulty: number) {
    const out: Array<{ name: string; model: string; spec: ReturnType<typeof tunedSpec>; paint: number }> = [];
    const add = (name: string, carId: string, paint: number, lvl: number) => {
      const c = carById(carId);
      out.push({
        name,
        model: c.id,
        paint,
        spec: tunedSpec(c, { engine: lvl, tyres: lvl, brakes: lvl, chassis: lvl, nitro: lvl }),
      });
    };
    const lvl = Math.round(difficulty * MAX_UPGRADE);
    if (def.boss) {
      const who = CHARACTERS.find((c) => c.id === def.boss);
      const ride =
        CARS.find((c) => c.id === `${def.boss}-car`) ?? CARS.find((c) => c.storyOnly && c.id.includes(def.boss!));
      if (ride) add(who?.handle || who?.name || def.boss, ride.id, ride.look.paint, lvl);
    }
    const mine = carById(this.active().carId).spec.topSpeed;
    const pool = RIVALS.map((r) => ({
      r,
      d: Math.abs(carById(r.carId).spec.topSpeed - mine * (0.96 + def.difficulty * 0.08)),
    })).sort((a, b) => a.d - b.d);
    for (let i = 0; out.length < def.rivals && i < pool.length; i++) {
      const { r } = pool[i]!;
      add(r.name, r.carId, r.paint, lvl);
    }
    return out;
  }

  /** Give story cars and rivals their own looks. */
  private syncLooks(): void {
    for (const k of [...this.looks.keys()]) if (k !== 0) this.looks.delete(k);
    this.sim.state.agents.forEach((a) => {
      if (a.kind !== 'rival') return;
      this.looks.set(a.car.id, { ...defaultLook(carById(a.model)), paint: a.paint });
    });
  }

  private finishEvent(result: EventResult): void {
    const save = this.save!;
    const def = this.lastEvent;
    if (!def) return;
    const cashBefore = save.cash;
    const repBefore = save.rep;
    const levelBefore = save.level;
    const old = save.medals[def.id] ?? 0;
    const before = new Set(this.store.available.value);
    const won = result.won;
    const pay = medalPayout(def, result.medal);
    // Repeat wins pay less so replaying one easy race isn't the best plan.
    const paidKey = `paid:${def.id}`;
    const share = (save.stats[paidKey] ?? 0) >= result.medal ? 0.35 : 1;
    save.stats[paidKey] = Math.max(save.stats[paidKey] ?? 0, result.medal);
    const dusk = this.tod === 'dusk';
    const cash = Math.round(pay.cash * share * (dusk ? 1.5 : 1));
    const rep = Math.round(pay.rep * share * (dusk ? 0.5 : nightMultiplier(this.sinceBank)));
    save.cash += cash;
    if (dusk) this.bankRep(rep);
    else save.nightRep += rep;
    if (won) {
      save.medals[def.id] = Math.max(old, result.medal) as 0 | 1 | 2 | 3;
      save.stats.wins = (save.stats.wins ?? 0) + 1;
    } else save.stats[`lost:${def.id}`] = (save.stats[`lost:${def.id}`] ?? 0) + 1;
    const timed = result.time > 0 && def.type !== 'drift' && def.type !== 'speedtrap';
    const value = timed ? result.time : result.score;
    const prev = save.bestTimes[def.id];
    const newBest = won && (prev === undefined || (timed ? value < prev : value > prev));
    if (newBest) save.bestTimes[def.id] = value;
    const rec = this.sim.recording();
    // Only the lines the Pale Car can drive are worth keeping.
    const course = GHOST_SOURCES.includes(def.id) ? this.world.route(def.waypoints, false) : null;
    if (rec && won && course)
      void saveGhostIfBest({ ...rec, eventId: def.id, time: result.time }, (t) => ghostFits(course, t));
    this.refreshProgress();
    const unlocked = this.store.available.value.filter((id) => !before.has(id)).map((id) => eventById(id)?.name ?? id);
    this.store.results.value = {
      result: { ...result, cash, rep },
      def,
      cashBefore,
      repBefore,
      levelBefore,
      levelAfter: save.level,
      newBest,
      unlocked,
    };
    this.persist();
    this.narrator.suspend();
    this.audio.ui(won ? 'reward' : 'deny');
    this.show('results');
    if (!def.boss) this.narrator.bark(won ? BARKS.win : BARKS.lose, 0);
  }

  private leaveResults(): void {
    const def = this.store.results.value?.def;
    const won = this.store.results.value?.result.won;
    this.store.results.value = null;
    this.sim.abortEvent();
    // The finish may have left the car against a wall: hand it back on the road, facing along it.
    this.sim.resetToRoad();
    this.autopilot.reset();
    this.show('drive');
    this.persist();
    if (def && won) this.trigger('post-event', def.id);
  }

  restartEvent(): void {
    const def = this.lastEvent;
    this.store.results.value = null;
    this.narrator.suspend();
    this.sim.abortEvent();
    if (def) void this.launch(def);
  }

  quitEvent(): void {
    this.sim.abortEvent();
    this.sim.resetToRoad();
    this.store.results.value = null;
    this.show('drive');
  }

  // ---------------------------------------------------------------- story

  private dropStory(): void {
    this.narrator.hush();
    this.inFlight.clear();
  }

  private waiting(): StoryBeat[] {
    return this.inFlight.size ? BEATS.filter((b) => !this.inFlight.has(b.id)) : BEATS;
  }

  private trigger(t: Trigger, eventId?: string): boolean {
    if (!this.save) return false;
    const beat = nextBeat(this.save, this.waiting(), EVENTS, t, eventId);
    if (!beat) return false;
    this.playBeat(beat, () => {});
    return true;
  }

  private playBeat(beat: StoryBeat, then: () => void): void {
    const save = this.save!;
    if (save.beats.includes(beat.id) || this.inFlight.has(beat.id)) return;
    // Marked as played only once it finishes, so closing the tab halfway never loses a chapter.
    this.inFlight.add(beat.id);
    const from = this.store.screen.value;
    const done = () => {
      this.inFlight.delete(beat.id);
      if (this.save !== save) return;
      save.beats.push(beat.id);
      const ended = this.applyEffects(beat);
      if (beat.kind === 'cutscene' && this.store.screen.value === 'cutscene')
        this.show(ended ? 'credits' : from === 'garage' || from === 'dealer' ? 'garage' : 'drive');
      if (beat.kind === 'cutscene') then();
      this.persist();
    };
    if (beat.kind === 'cutscene') {
      this.show('cutscene');
      this.narrator.cutscene(beat, done);
    } else this.narrator.play(beat, done);
  }

  /** Returns true if the story just ended. */
  private applyEffects(beat: StoryBeat): boolean {
    const s = this.save!;
    let ended = false;
    for (const e of beat.effects ?? []) {
      if (e.type === 'chapter') {
        if (e.chapter > s.chapter) {
          s.chapter = e.chapter;
          const c = CHAPTERS.find((x) => x.n === e.chapter);
          if (c)
            this.toast({
              kind: 'unlock',
              title: `Chapter ${c.n}: ${c.title}`,
              body: DISTRICT_NAMES[c.district] ?? '',
              ttl: 7,
            });
        }
      } else if (e.type === 'car') {
        if (!s.cars.some((c) => c.carId === e.carId)) {
          const def = carById(e.carId);
          s.cars.push(ownCar(def));
          this.toast({
            kind: 'unlock',
            title: `${def.make} ${def.model}`,
            body: 'Waiting for you in the garage',
            ttl: 6,
          });
        }
      } else if (e.type === 'cash') s.cash += e.amount;
      else if (e.type === 'unlock-event') this.unlocked.push(e.eventId);
      else if (e.type === 'time') this.atmosphere(e.time, this.weather, false);
      else if (e.type === 'ending') ended = true;
    }
    this.refreshProgress();
    const goal = (beat.effects ?? []).find((e) => e.type === 'objective');
    if (goal?.type === 'objective')
      this.store.objective.value = {
        text: goal.text,
        ...(goal.eventId ? { eventId: goal.eventId } : {}),
        ...(goal.poi ? { poi: goal.poi } : {}),
      };
    return ended;
  }

  /** Recompute what's open and what to do next. */
  private refreshProgress(): void {
    const s = this.save;
    if (!s) return;
    // Beats already played keep their unlocks across sessions.
    this.unlocked = [];
    for (const b of BEATS)
      if (s.beats.includes(b.id))
        for (const e of b.effects ?? []) if (e.type === 'unlock-event') this.unlocked.push(e.eventId);
    this.store.available.value = availableEvents(s, EVENTS, CHAPTERS, this.unlocked);
    this.store.objective.value = objectiveFor(s, EVENTS, CHAPTERS, BEATS, this.store.available.value, (id) => {
      const c = CHARACTERS.find((x) => x.id === id);
      return c ? c.handle || c.name : id;
    });
    this.publish();
  }

  // ---------------------------------------------------------------- roaming

  private findPrompt(): void {
    const sim = this.sim.state;
    const car = sim.player.car;
    const hud = this.store.hud;
    const last = this.near;
    this.near = null;
    hud.prompt = '';
    if (sim.run) return;
    // A start prompt stays up a little past its circle: with automatic gas the circle is gone in a second.
    if (last?.kind === 'event' && sim.pursuit.phase === 'none') {
      const w = last.def.waypoints[0]!;
      if ((w.x - car.x) ** 2 + (w.z - car.z) ** 2 < PROMPT_HOLD ** 2) {
        this.near = last;
        hud.prompt = `Start: ${last.def.name}`;
        hud.promptAction = 'interact';
        return;
      }
    }
    if (Math.abs(car.speed) > 22) return;
    for (const p of this.world.pois) {
      if (p.kind !== 'garage' && p.kind !== 'shop') continue;
      // The first drive starts beside a garage: keep the very first lesson uncluttered.
      if (this.save!.tutorialStep === 0) continue;
      if ((p.x - car.x) ** 2 + (p.z - car.z) ** 2 > POI_RADIUS ** 2) continue;
      if (sim.pursuit.phase !== 'none') {
        hud.prompt = 'Lose the cops before you go inside';
        hud.promptAction = '';
        return;
      }
      this.near = { kind: p.kind, poi: p };
      hud.prompt =
        p.kind === 'garage'
          ? this.save!.nightRep >= 1
            ? 'Enter garage and bank your rep'
            : 'Enter garage'
          : 'Enter dealership';
      hud.promptAction = 'interact';
      return;
    }
    if (sim.pursuit.phase !== 'none') return;
    for (const id of this.store.available.value) {
      const e = eventById(id);
      const w = e?.waypoints[0];
      if (!e || !w || (w.x - car.x) ** 2 + (w.z - car.z) ** 2 > EVENT_RADIUS ** 2) continue;
      this.near = { kind: 'event', def: e };
      hud.prompt = `Start: ${e.name}`;
      hud.promptAction = 'interact';
      return;
    }
  }

  private updateMarkers(): void {
    const { extras } = this.frameData;
    const m = extras.markers;
    const car = this.sim.state.player.car;
    m.length = 0;
    extras.gps = this.store.hud.gps;
    if (this.sim.state.run) return;
    const close = (x: number, z: number, r: number) => (x - car.x) ** 2 + (z - car.z) ** 2 < r * r;
    for (const id of this.store.available.value) {
      const e = eventById(id);
      const w = e?.waypoints[0];
      if (e && w && close(w.x, w.z, 900))
        m.push({ x: w.x, y: this.groundY(w.x, w.z, 400), z: w.z, kind: e.boss ? 'boss' : 'event' });
    }
    for (const p of this.world.pois) {
      if (p.kind === 'garage' || p.kind === 'shop') {
        if (close(p.x, p.z, 900)) m.push({ x: p.x, y: p.y, z: p.z, kind: p.kind });
      } else if (
        (p.kind === 'shard' || p.kind === 'billboard') &&
        close(p.x, p.z, 260) &&
        !this.save?.found.includes(p.id)
      )
        m.push({ x: p.x, y: p.y, z: p.z, kind: p.kind });
    }
  }

  interact(): void {
    const n = this.near;
    if (!n || this.store.screen.value !== 'drive') return;
    if (n.kind === 'event') {
      this.store.prerace.value = n.def;
      this.go('prerace');
    } else {
      this.sim.state.player.car.vx = 0;
      this.sim.state.player.car.vz = 0;
      if (n.kind === 'garage') this.enterGarage(n.poi);
      else this.go('dealer');
    }
  }

  private enterGarage(poi: Poi): void {
    const s = this.save!;
    if (!s.found.includes(poi.id)) s.found.push(poi.id);
    const car = this.sim.state.player.car;
    car.spiked = false;
    car.damage = 0;
    this.sinceBank = 0;
    this.narrator.suspend();
    this.store.preview.value = { carId: this.active().carId, look: this.active().look };
    this.go('garage');
    this.advisor.onGarage();
    const banked = Math.round(s.nightRep);
    s.nightRep = 0;
    this.bankRep(banked);
    this.refreshProgress();
    this.persist();
    this.trigger('enter-garage');
  }

  private updateGps(): void {
    const hud = this.store.hud;
    const car = this.sim.state.player.car;
    if (!this.gps) return;
    const { x, z } = this.gps;
    // The automatic line reaches right into the start circle, so it never ends short of the prompt.
    if ((x - car.x) ** 2 + (z - car.z) ** 2 < (this.gps.auto ? GUIDE_ARRIVED : 25) ** 2) {
      this.dropGps();
      return;
    }
    this.gps.next -= 0.25;
    const r = this.gps.route;
    const off = r ? offRoute(r, car.x, car.z) : Infinity;
    if (this.gps.next <= 0 && (off > 40 || !r)) {
      this.gps.route = this.world.route(
        [
          { x: car.x, z: car.z },
          { x, z },
        ],
        false,
      );
      this.gps.next = 2;
    }
    const route = this.gps.route;
    if (!route) return;
    const s = project(route, car.x, car.z);
    const line: number[] = [car.x, car.z];
    for (let i = 0; i < route.cum.length; i++)
      if (route.cum[i]! > s + 4) line.push(route.pts[i * 3]!, route.pts[i * 3 + 2]!);
    hud.gps = line;
  }

  setGps(x: number, z: number): void {
    this.gps = { x, z, route: null, next: 0 };
    this.updateGps();
    this.advisor.onGps();
  }
  clearGps(): void {
    this.dismissed = this.store.objective.value?.eventId ?? '';
    this.dropGps();
  }
  private dropGps(): void {
    this.gps = null;
    this.store.hud.gps = [];
  }
  /** Nobody has to open the map to find their way: with no route of their own, one leads to the objective. */
  private guide(): void {
    if (this.gps && !this.gps.auto) return;
    const sim = this.sim.state;
    const id = this.store.objective.value?.eventId;
    const open = id && id !== this.dismissed && this.store.available.value.includes(id);
    const w = open && !sim.run && sim.pursuit.phase === 'none' ? eventById(id)?.waypoints[0] : undefined;
    const car = sim.player.car;
    if (!w || (w.x - car.x) ** 2 + (w.z - car.z) ** 2 < GUIDE_ARRIVED ** 2) {
      if (this.gps) this.dropGps();
    } else if (this.gps?.x !== w.x || this.gps.z !== w.z)
      this.gps = { x: w.x, z: w.z, route: null, next: 0, auto: true };
  }

  fastTravel(poiId: string): void {
    const p = this.world.pois.find((x) => x.id === poiId);
    const sim = this.sim.state;
    if (!p || !this.save?.found.includes(poiId) || sim.run || sim.pursuit.phase !== 'none') {
      this.audio.ui('deny');
      return;
    }
    const s = this.spawnPoint(p);
    this.sim.teleport(s.x, s.y, s.z, s.heading);
    this.dropGps();
    this.show('drive');
  }

  resetCar(): void {
    if (this.sim.state.pursuit.phase === 'chase' && this.sim.state.pursuit.busted > 0) return;
    this.sim.resetToRoad();
  }

  private cycleCamera(): void {
    const order: Settings['camera'][] = ['close', 'far', 'hood', 'bumper'];
    this.updateSettings({ camera: order[(order.indexOf(this.store.settings.value.camera) + 1) % order.length]! });
  }

  // ---------------------------------------------------------------- garage

  private active() {
    const s = this.save;
    return s?.cars[s.activeCar] ?? ownCar(carById(START_CAR));
  }

  private applyCar(): void {
    const c = this.active();
    const def = carById(c.carId);
    this.sim.setPlayerSpec(tunedSpec(def, c.upgrades), def.id, c.look.paint);
    this.looks.set(0, c.look);
    this.store.preview.value = { carId: c.carId, look: c.look };
    this.publish();
  }

  buyCar(id: string): boolean {
    const s = this.save;
    const def = CARS.find((c) => c.id === id);
    if (
      !s ||
      !def ||
      def.storyOnly ||
      s.cars.some((c) => c.carId === id) ||
      s.cash < def.price ||
      s.level < def.unlockLevel
    ) {
      this.audio.ui('deny');
      return false;
    }
    s.cash -= def.price;
    s.cars.push(ownCar(def));
    s.activeCar = s.cars.length - 1;
    this.applyCar();
    this.audio.ui('buy');
    this.persist();
    return true;
  }
  selectCar(index: number): void {
    if (!this.save?.cars[index]) return;
    this.save.activeCar = index;
    this.applyCar();
    this.audio.ui('select');
    this.persist();
  }
  buyUpgrade(slot: UpgradeSlot): boolean {
    const s = this.save;
    const c = this.active();
    const next = c.upgrades[slot] + 1;
    const price = upgradePrice(carById(c.carId), slot, next);
    if (!s || next > MAX_UPGRADE || s.cash < price) {
      this.audio.ui('deny');
      return false;
    }
    s.cash -= price;
    c.upgrades[slot] = next;
    this.applyCar();
    this.audio.ui('buy');
    this.persist();
    return true;
  }
  setLook(patch: Partial<CarLook>, commit: boolean): void {
    const c = this.active();
    const look = { ...c.look, ...patch };
    if (commit) {
      c.look = look;
      this.applyCar();
      this.persist();
    } else this.store.preview.value = { carId: c.carId, look };
  }
  setTime(t: TimeOfDay): void {
    if (this.tod === t) return;
    this.sinceBank = 0;
    this.atmosphere(t, t === 'blindhour' ? 'rain' : 'clear', true);
    this.publish();
    this.persist();
  }

  // ---------------------------------------------------------------- screens

  start(): void {
    void this.audio.unlock();
    this.audio.applySettings(this.store.settings.value);
    if (this.store.screen.value === 'boot') this.show('title');
  }

  newGame(name: string): void {
    this.start();
    this.dropStory();
    void clearGhosts();
    this.save = newSave(name, ownCar(carById(START_CAR)), START_CASH, this.spawnPoint());
    this.sinceBank = 0;
    this.rebuildSim();
    this.atmosphere('blindhour', 'rain', true);
    this.refreshProgress();
    this.advisor.begin(0);
    this.roaming = true;
    this.persist();
    this.show('drive');
    this.trigger('new-game');
  }

  continueGame(): void {
    this.start();
    if (!this.save) return;
    this.rebuildSim();
    this.atmosphere(this.save.timeOfDay, this.weather, true);
    this.refreshProgress();
    this.advisor.begin(this.save.tutorialStep);
    this.roaming = true;
    this.show('drive');
    if (!this.trigger('new-game') && (this.save.stats.wanted ?? 0) >= 1)
      this.sim.setHeat(this.save.stats.wanted!, 'Suspect vehicle sighted again. Resume pursuit.');
  }

  go(screen: Screen): void {
    const from = this.store.screen.value;
    if (from === screen) return;
    if (from === 'results' && screen === 'drive') return this.leaveResults();
    if (from === 'busted' && screen === 'drive') return this.leaveBusted();
    if (from === 'cutscene' && screen === 'drive') return this.skipCutscene();
    if (screen === 'title') {
      this.persist();
      this.roaming = false;
      this.dropStory();
      this.sim.abortEvent();
      this.sim.clearPursuit();
      this.history = [];
      this.show('title');
      return;
    }
    if (screen === 'drive') this.history = [];
    else this.history.push(from);
    // Looking at the map is the map lesson, route or no route.
    if (screen === 'map') this.advisor.onGps();
    if (screen === 'garage' || screen === 'dealer')
      this.store.preview.value = { carId: this.active().carId, look: this.active().look };
    this.show(screen);
  }

  back(): void {
    const s = this.store.screen.value;
    if (s === 'results') return this.leaveResults();
    if (s === 'busted') return this.leaveBusted();
    if (s === 'prerace') this.store.prerace.value = null;
    this.show(this.history.pop() ?? (this.save && s !== 'title' && s !== 'newgame' ? 'drive' : 'title'));
  }

  private show(screen: Screen): void {
    const from = this.store.screen.value;
    if ((from === 'garage' || from === 'dealer') && screen !== 'garage' && screen !== 'dealer') this.applyCar();
    if (from === 'codex' && screen !== 'codex') {
      this.tapeTurn++;
      this.audio.stopSpeech();
    }
    this.store.screen.value = screen;
    if (screen !== 'drive') this.input.setEnabled(false);
    this.updateMusic();
    this.publish();
  }

  advanceDialogue(): void {
    this.narrator.advance();
  }
  /** Replay a found tape from the Codex. */
  playTape(index: number): void {
    const tape = WICK_TAPES[index];
    if (!tape) return;
    const turn = ++this.tapeTurn;
    this.audio.stopSpeech();
    void (async () => {
      for (const line of tape.lines) {
        if (turn !== this.tapeTurn || this.store.screen.value !== 'codex') return;
        await this.audio.speak(line.id);
      }
    })();
  }
  skipCutscene(): void {
    this.narrator.skip();
  }

  updateSettings(patch: Partial<Settings>): void {
    const s = { ...this.store.settings.value, ...patch };
    this.store.settings.value = s;
    writeSettings(localStorage, s);
    this.applyDifficulty();
    this.renderer.applySettings(s);
    this.audio.applySettings(s);
  }

  wipeSave(): void {
    wipeSave(localStorage);
    void clearGhosts();
    this.save = null;
    this.roaming = false;
    this.dropStory();
    this.advisor.begin(-1);
    this.store.hasSave.value = false;
    this.store.available.value = [];
    this.store.objective.value = null;
    this.rebuildSim();
    this.history = [];
    this.show('title');
    this.publish();
  }

  // ---------------------------------------------------------------- plumbing

  private updateMusic(): void {
    const screen = this.store.screen.value;
    const sim = this.sim.state;
    let mood: MusicMood = 'cruise';
    let k = 0.4 + clamp(sim.player.car.speed / 90, 0, 0.5);
    if (screen === 'title' || screen === 'newgame' || screen === 'boot' || screen === 'credits') mood = 'title';
    else if (screen === 'garage' || screen === 'dealer') mood = 'garage';
    else if (screen === 'cutscene') mood = 'story';
    else if (sim.run && sim.run.phase !== 'done') {
      mood = sim.run.def.boss ? 'boss' : 'race';
      const p = sim.run.racers.find((r) => r.agent === 0);
      k =
        0.6 +
        (p && sim.run.route.length > 0
          ? 0.4 * clamp(p.dist / (sim.run.route.length * Math.max(1, sim.run.def.laps)), 0, 1)
          : 0);
    } else if (sim.pursuit.phase === 'chase' || sim.pursuit.phase === 'search') {
      mood = 'pursuit';
      k = sim.pursuit.phase === 'search' ? 0.35 : clamp(0.4 + sim.pursuit.heat * 0.13, 0, 1);
    }
    this.audio.setMood(mood, k);
  }

  private toast(t: Omit<Toast, 'id'>): void {
    const toast = { ...t, id: ++this.toastId };
    this.store.toasts.value = [...this.store.toasts.value.slice(-3), toast];
    setTimeout(() => {
      this.store.toasts.value = this.store.toasts.value.filter((x) => x.id !== toast.id);
    }, t.ttl * 1000);
  }

  private speed(kmh: number): string {
    return this.store.settings.value.units === 'mph' ? `${Math.round(kmh * 0.6214)} mph` : `${Math.round(kmh)} km/h`;
  }

  /** Hand the UI a fresh reference so signals notice the change. */
  private publish(): void {
    this.store.save.value = this.save ? { ...this.save, cars: [...this.save.cars] } : null;
  }

  persist(): void {
    this.autosave = 0;
    const s = this.save;
    if (!s) return;
    const c = this.sim.state.player.car;
    if (this.roaming)
      s.stats.wanted = ['chase', 'search'].includes(this.sim.state.pursuit.phase)
        ? Math.max(1, this.sim.state.pursuit.heat)
        : 0;
    if (this.roaming && !this.sim.state.run && c.surface !== 'water') {
      s.x = c.x;
      s.y = c.y;
      s.z = c.z;
      s.heading = c.heading;
    }
    if (!writeSave(localStorage, s))
      this.toast({ kind: 'warn', title: "Couldn't save", body: 'Browser storage is full or blocked.', ttl: 6 });
    this.store.hasSave.value = true;
    this.publish();
  }

  currentSave = (): SaveGame | null => this.save;

  private updateHud(dt: number, screen: Screen): void {
    const h = this.store.hud;
    const sim = this.sim.state;
    const car = sim.player.car;
    h.fps = damp(h.fps || 60, 1 / Math.max(dt, 1e-3), 2, dt);
    h.x = car.x;
    h.z = car.z;
    h.heading = car.heading;
    if (screen !== 'drive') return;
    h.kmh = Math.hypot(car.vx, car.vz) * 3.6;
    h.rpm = clamp(car.rpm / car.spec.redline, 0, 1);
    h.gear = car.gear;
    h.nitro = car.nitro;
    h.nitroOn = car.nitroOn;
    h.drifting = car.drifting;
    h.driftScore = this.sim.drift?.points ?? 0;
    h.driftMult = this.sim.drift?.mult ?? 1;
    const p = sim.pursuit;
    h.heat = p.heat;
    h.pursuit = p.phase;
    h.busted = p.busted;
    h.evade = p.evade;
    h.units = p.units;
    h.bounty = p.bounty;
    h.nightRep = this.save?.nightRep ?? 0;
    h.repMult = this.tod === 'blindhour' ? nightMultiplier(this.sinceBank) : 1;
    h.objective = this.store.objective.value?.text ?? '';
    const run = sim.run;
    if (run) {
      const me = run.racers.find((r) => r.agent === 0);
      h.position = me?.position ?? 1;
      h.racers = run.racers.length;
      h.lap = Math.min((me?.lap ?? 0) + 1, run.def.laps);
      h.laps = run.def.laps;
      h.time = run.time;
      h.timeLeft = run.timeLeft;
      h.score = run.score;
      h.target = run.def.targets?.[0] ?? 0;
      h.progress = me ? clamp(me.dist / (run.route.length * Math.max(1, run.def.laps)), 0, 1) : 0;
      h.wrongWay = run.wrongWay;
      h.offRoute = run.offRoute;
      this.nextTurn(h, run);
      h.gps = courseAhead(run, car.x, car.z);
      this.onCourse = true;
      h.countdown =
        run.phase === 'countdown' ? Math.ceil(run.countdown) : run.phase === 'live' && run.time < 1 ? 0 : -1;
    } else {
      h.position = h.racers = h.laps = 0;
      h.timeLeft = h.countdown = -1;
      h.wrongWay = false;
      h.offRoute = 0;
      h.turnDist = -1;
      if (this.onCourse) {
        this.onCourse = false;
        if (!this.gps) h.gps = [];
      }
    }
    this.blips(h);
    const hit = this.world.nearestRoad(car.x, car.z, car.y, 30, this.road);
    if (hit) h.street = this.world.edges[hit.edge]?.name ?? '';
    h.district = DISTRICT_NAMES[this.world.district(car.x, car.z)] ?? '';
  }

  /** The next corner worth calling out on a race route. */
  private nextTurn(h: UiStore['hud'], run: EventRun): void {
    h.turnDist = -1;
    if (run.phase === 'done' || run.offRoute > 0) return;
    const L = run.route.length;
    let best = TURN_NOTICE;
    for (const t of run.turns) {
      let d = t.s - run.routeS;
      if (run.route.closed && d < 0) d += L;
      if (d < 0 || d >= best) continue;
      best = d;
      h.turnDist = d;
      h.turnAngle = t.angle;
    }
  }

  private blips(h: UiStore['hud']): void {
    const b = h.blips;
    let n = 0;
    const put = (x: number, z: number, kind: string, heading?: number, color?: string) => {
      const o = b[n] ?? (b[n] = { x: 0, z: 0, kind: '' });
      o.x = x;
      o.z = z;
      o.kind = kind;
      if (heading === undefined) delete o.heading;
      else o.heading = heading;
      if (color === undefined) delete o.color;
      else o.color = color;
      n++;
    };
    const sim = this.sim.state;
    for (const a of sim.agents) {
      if (!a.alive || a.kind === 'player' || a.kind === 'traffic') continue;
      put(a.car.x, a.car.z, a.kind === 'rival' ? 'rival' : 'cop', a.car.heading);
    }
    if (sim.run) {
      const c = sim.run.checkpoints[sim.run.nextCheckpoint];
      if (c) put(c.x, c.z, 'checkpoint');
    } else {
      for (const id of this.store.available.value) {
        const e = eventById(id);
        const w = e?.waypoints[0];
        if (e && w) put(w.x, w.z, e.boss ? 'boss' : hasWon(this.save!, e.id) ? 'event-won' : 'event');
      }
      for (const p of this.world.pois) if (p.kind === 'garage' || p.kind === 'shop') put(p.x, p.z, p.kind);
    }
    b.length = n;
  }
}

/** SimWorld.wetness is a grip multiplier: 1 is dry. */
const gripFor = (t: TimeOfDay, w: Weather) => (w === 'rain' ? 0.88 : t === 'blindhour' ? 0.95 : 1);

/** Metres before a corner at which the HUD starts announcing it. */
const TURN_NOTICE = 260;
/** How much of the course the minimap shows ahead of the car. */
const COURSE_AHEAD = 900;

/** The course from the car onward as flat x,z pairs. Empty when the event has no fixed route. */
function courseAhead(run: EventRun, x: number, z: number): number[] {
  if (run.phase === 'done' || run.def.type === 'escape' || run.def.type === 'outlaw') return [];
  const { pts, cum, length, closed } = run.route;
  const n = cum.length;
  const line = [x, z];
  let i = 0;
  while (i < n && cum[i]! <= run.routeS + 4) i++;
  const lastLap = (run.racers.find((r) => r.agent === 0)?.lap ?? 0) + 1 >= run.def.laps;
  for (let k = 0; k < n; k++, i++) {
    const wraps = i >= n;
    if (wraps && (!closed || lastLap)) break;
    const j = i % n;
    if (cum[j]! + (wraps ? length : 0) - run.routeS > COURSE_AHEAD) break;
    line.push(pts[j * 3]!, pts[j * 3 + 2]!);
  }
  return line.length >= 4 ? line : [];
}

function offRoute(r: NonNullable<ReturnType<World['route']>>, x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < r.cum.length; i++) best = Math.min(best, (r.pts[i * 3]! - x) ** 2 + (r.pts[i * 3 + 2]! - z) ** 2);
  return Math.sqrt(best);
}
