/** Layered soundtrack: synchronized stems per piece, crossfaded on mood changes. */
import type { MusicMood } from '../contracts/render';
import { smoothstep } from '../core/math';
import { type PieceId, TRACKS } from './tracks';

type Mix = (intensity: number, stem: number) => number;

interface Cue {
  pieces: PieceId[];
  mix: Mix;
  fade: number;
}

const only: Mix = (_i, stem) => (stem === 0 ? 1 : 0);

const CUES: Record<Exclude<MusicMood, 'silence'>, Cue> = {
  title: { pieces: ['title'], mix: () => 1, fade: 2 },
  story: { pieces: ['title'], mix: only, fade: 2 },
  cruise: {
    pieces: ['cruise_a', 'cruise_b'],
    mix: (i, s) => (s === 0 ? 1 : s === 1 ? 0.62 + 0.38 * i : smoothstep(0.05, 0.45, i)),
    fade: 2.2,
  },
  garage: {
    pieces: ['cruise_a', 'cruise_b'],
    mix: (_i, s) => (s === 0 ? 1 : s === 1 ? 0.25 : 0),
    fade: 1.6,
  },
  race: {
    pieces: ['race_a', 'race_b'],
    mix: (i, s) => (s === 0 ? 1 : s === 1 ? 0.8 + 0.2 * i : smoothstep(0.25, 0.65, i)),
    fade: 1,
  },
  pursuit: {
    pieces: ['pursuit'],
    mix: (i, s) => (s === 0 ? 1 : s === 1 ? 0.55 + 0.45 * smoothstep(0, 0.4, i) : smoothstep(0.35, 0.75, i)),
    fade: 0.8,
  },
  boss: {
    pieces: ['boss'],
    mix: (i, s) => (s === 0 ? 1 : s === 1 ? 0.85 : 0.45 + 0.55 * smoothstep(0.2, 0.7, i)),
    fade: 0.8,
  },
};

interface Playing {
  piece: PieceId;
  out: GainNode;
  gains: GainNode[];
  sources: AudioBufferSourceNode[];
  started: number;
}

export class Music {
  private ctx: AudioContext;
  private out: AudioNode;
  private mood: MusicMood = 'silence';
  private intensity = 0;
  private applied = -1;
  private playing: Playing | null = null;
  private token = 0;
  private files = new Map<string, Promise<ArrayBuffer | null>>();
  private decoded = new Map<PieceId, AudioBuffer[]>();
  private turn: Partial<Record<MusicMood, number>> = {};

  constructor(ctx: AudioContext, out: AudioNode) {
    this.ctx = ctx;
    this.out = out;
  }

  /** Name of the piece currently sounding, for tests. */
  get piece(): PieceId | null {
    return this.playing?.piece ?? null;
  }

  set(mood: MusicMood, intensity: number): void {
    const level = intensity > 0 ? Math.min(1, intensity) : 0;
    if (mood !== this.mood) {
      this.mood = mood;
      this.intensity = level;
      void this.change();
      return;
    }
    this.intensity = level;
    if (Math.abs(level - this.applied) > 0.03) this.mixStems(1.2);
  }

  /** Call now and then: rotates between a mood's alternate pieces. */
  tick(): void {
    const p = this.playing;
    if (!p || this.mood === 'silence' || this.mood === 'garage') return;
    const cue = CUES[this.mood];
    if (cue.pieces.length < 2 || !cue.pieces.includes(p.piece)) return;
    if (this.ctx.currentTime - p.started > TRACKS[p.piece].seconds * 2) {
      p.started = this.ctx.currentTime;
      void this.change();
    }
  }

  private async change(): Promise<void> {
    const token = ++this.token;
    if (this.mood === 'silence') {
      this.fadeOut(1.2);
      return;
    }
    const cue = CUES[this.mood];
    const current = this.playing?.piece;
    // Same piece under a new mood (cruise to garage, title to story): just remix.
    if (current && (this.mood === 'garage' || this.mood === 'story') && cue.pieces.includes(current)) {
      this.mixStems(cue.fade);
      return;
    }
    const turn = this.turn[this.mood] ?? 0;
    this.turn[this.mood] = turn + 1;
    const piece = cue.pieces[turn % cue.pieces.length];
    if (piece === current) {
      this.mixStems(cue.fade);
      return;
    }
    const buffers = await this.load(piece);
    if (!buffers || token !== this.token) return;
    this.fadeOut(cue.fade);
    this.start(piece, buffers, cue.fade);
  }

  private start(piece: PieceId, buffers: AudioBuffer[], fade: number): void {
    const ctx = this.ctx;
    const track = TRACKS[piece];
    const out = ctx.createGain();
    const t = ctx.currentTime + 0.06;
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(1, t + fade * 0.7);
    out.connect(this.out);
    const gains: GainNode[] = [];
    const sources: AudioBufferSourceNode[] = [];
    const cue = CUES[this.mood as Exclude<MusicMood, 'silence'>];
    buffers.forEach((buffer, i) => {
      const gain = ctx.createGain();
      gain.gain.value = cue.mix(this.intensity, i);
      gain.connect(out);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      // Files carry wrap-around padding, so looping one period inside it is seamless.
      source.loopStart = track.pad;
      source.loopEnd = track.pad + track.seconds;
      source.connect(gain);
      source.start(t, track.pad);
      gains.push(gain);
      sources.push(source);
    });
    this.playing = { piece, out, gains, sources, started: t };
    this.applied = this.intensity;
  }

  private mixStems(seconds: number): void {
    const p = this.playing;
    if (!p || this.mood === 'silence') return;
    const cue = CUES[this.mood];
    this.applied = this.intensity;
    const now = this.ctx.currentTime;
    for (let i = 0; i < p.gains.length; i++) {
      p.gains[i].gain.setTargetAtTime(cue.mix(this.intensity, i), now, seconds / 3);
    }
  }

  private fadeOut(seconds: number): void {
    const p = this.playing;
    if (!p) return;
    this.playing = null;
    const now = this.ctx.currentTime;
    p.out.gain.cancelScheduledValues(now);
    p.out.gain.setValueAtTime(p.out.gain.value, now);
    p.out.gain.linearRampToValueAtTime(0, now + seconds);
    for (const s of p.sources) s.stop(now + seconds + 0.05);
    p.sources[0].onended = () => p.out.disconnect();
  }

  private fetchFile(url: string): Promise<ArrayBuffer | null> {
    let file = this.files.get(url);
    if (!file) {
      file = fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .catch(() => null);
      this.files.set(url, file);
      // Retry later if it failed (offline before the cache was warm).
      void file.then((data) => {
        if (!data) this.files.delete(url);
      });
    }
    return file;
  }

  private async load(piece: PieceId): Promise<AudioBuffer[] | null> {
    const hit = this.decoded.get(piece);
    if (hit) return hit;
    try {
      const buffers = await Promise.all(
        TRACKS[piece].stems.map(async (stem) => {
          const data = await this.fetchFile(`/audio/music/${piece}_${stem}.ogg`);
          if (!data) throw new Error('missing');
          // decodeAudioData detaches its input, so decode a copy.
          return this.ctx.decodeAudioData(data.slice(0));
        }),
      );
      // Decoded PCM is large: keep only this piece and the one before it.
      while (this.decoded.size >= 2) {
        const oldest = this.decoded.keys().next().value as PieceId;
        this.decoded.delete(oldest);
      }
      this.decoded.set(piece, buffers);
      return buffers;
    } catch {
      return null;
    }
  }
}
