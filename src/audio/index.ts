/** Blindhour audio: implements the GameAudio contract on WebAudio. Fails silently by design. */
import type { Settings } from '../contracts/game';
import type { AudioFrame, GameAudio, MusicMood } from '../contracts/render';
import { EventAudio } from './events';
import { Graph } from './graph';
import { Music } from './music';
import { PlayerAudio } from './player';
import { TrafficAudio } from './traffic';
import { Voice } from './voice';

interface Engine {
  graph: Graph;
  music: Music;
  voice: Voice;
  player: PlayerAudio;
  traffic: TrafficAudio;
  events: EventAudio;
}

const UI_SOUNDS = {
  move: 'uiMove',
  select: 'uiSelect',
  back: 'uiBack',
  buy: 'uiBuy',
  deny: 'uiDeny',
  reward: 'uiReward',
  call: 'phone',
  levelup: 'uiLevel',
} as const;

export function createAudio(): GameAudio {
  let engine: Engine | null = null;
  let settings: Settings | null = null;
  // The game may not set a mood before the first tap on the title screen.
  let mood: MusicMood = 'title';
  let intensity = 1;
  let lastFrame = 0;
  let paused = false;
  let worldOn = -1;
  let duck = -1;
  let filter = -1;

  /** World sounds stop when paused or when the game stops feeding frames (menus). */
  function mix(e: Engine): void {
    const now = e.graph.ctx.currentTime;
    const live = !paused && performance.now() - lastFrame < 350;
    const world = live ? 1 : 0;
    if (world !== worldOn) {
      worldOn = world;
      e.graph.world.gain.setTargetAtTime(world, now, live ? 0.08 : 0.05);
    }
    const level = e.voice.speaking ? 0.32 : now < e.events.duckUntil ? 0.5 : 1;
    if (level !== duck) {
      e.graph.musicDuck.gain.setTargetAtTime(level, now, level < duck ? 0.06 : 0.4);
      duck = level;
    }
    // The game also reports "paused" on the title screens, which should sound open.
    const cutoff = paused && mood !== 'title' && mood !== 'garage' ? 1800 : 20000;
    if (cutoff !== filter) {
      filter = cutoff;
      e.graph.musicFilter.frequency.setTargetAtTime(cutoff, now, 0.12);
    }
  }

  function build(): Engine | null {
    try {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      const graph = new Graph(ctx);
      graph.bank.load(ctx);
      const player = new PlayerAudio(graph);
      const built: Engine = {
        graph,
        player,
        music: new Music(ctx, graph.music),
        voice: new Voice(graph),
        traffic: new TrafficAudio(graph),
        events: new EventAudio(graph, player),
      };
      if (settings) graph.applySettings(settings);
      // Chrome only counts the end of a touch as activation, so a context created on
      // pointerdown can stay suspended: retry on any later gesture.
      const wake = () => {
        if (!document.hidden && ctx.state !== 'running') void ctx.resume().catch(() => {});
      };
      for (const type of ['pointerup', 'touchend', 'click', 'keydown']) {
        window.addEventListener(type, wake, { capture: true, passive: true });
      }
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) void ctx.suspend().catch(() => {});
        else void ctx.resume().catch(() => {});
      });
      setInterval(() => {
        if (ctx.state !== 'running') return;
        mix(built);
        built.music.tick();
      }, 120);
      return built;
    } catch (err) {
      console.warn('audio unavailable', err);
      return null;
    }
  }

  return {
    async unlock() {
      const first = !engine;
      engine ??= build();
      if (!engine) return;
      // Queue the soundtrack now; it starts as soon as the context runs.
      if (first) engine.music.set(mood, intensity);
      try {
        if (!document.hidden && engine.graph.ctx.state !== 'running') await engine.graph.ctx.resume();
      } catch {
        // Autoplay policy: the gesture listeners above will retry.
      }
    },
    applySettings(s) {
      settings = s;
      engine?.graph.applySettings(s);
    },
    update(frame: AudioFrame) {
      const e = engine;
      if (e?.graph.ctx.state !== 'running') return;
      lastFrame = performance.now();
      paused = frame.paused;
      mix(e);
      if (paused) return;
      e.player.update(frame);
      e.traffic.update(frame);
      const events = frame.events;
      for (let i = 0; i < events.length; i++) e.events.handle(frame, events[i]);
    },
    setMood(next, level) {
      mood = next;
      intensity = level;
      engine?.music.set(next, level);
    },
    ui(sound) {
      engine?.graph.play(UI_SOUNDS[sound], 0.8, 0, 1, 'ui', sound === 'call' ? 1.5 : 0.04);
    },
    speak(lineId) {
      return engine ? engine.voice.speak(lineId) : Promise.resolve();
    },
    stopSpeech() {
      engine?.voice.stop();
    },
  };
}
