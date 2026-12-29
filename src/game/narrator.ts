/** Plays story beats, calls, texts and barks: one voice at a time, never blocking play. */
import type { DialogueLine, StoryBeat } from '../contracts/game';
import type { GameAudio } from '../contracts/render';
import type { UiStore } from '../ui/store';

interface Queued {
  beat: StoryBeat | null;
  lines: DialogueLine[];
  kind: 'call' | 'text' | 'radio';
  /** Line to start from, when picking up after an interruption. */
  from?: number;
  done?: () => void;
}

/** Comfortable reading time for a line with no audio. */
const readTime = (text: string) => 1.4 + text.length * 0.055;

export class Narrator {
  private queue: Queued[] = [];
  private current: Queued | null = null;
  private index = 0;
  private token = 0;
  private wait = 0;
  private spoken = true;
  private cut: { beat: StoryBeat; index: number; done: () => void } | null = null;
  private lastBark = -99;
  private clock = 0;
  private readonly store: UiStore;
  private readonly audio: GameAudio;

  constructor(store: UiStore, audio: GameAudio) {
    this.store = store;
    this.audio = audio;
  }

  get busy(): boolean {
    return this.cut !== null || this.current !== null || this.queue.length > 0;
  }

  cutscene(beat: StoryBeat, done: () => void): void {
    this.suspend();
    this.cut = { beat, index: 0, done };
    this.showCut();
  }

  private showCut(): void {
    const c = this.cut;
    if (!c) return;
    const line = c.beat.lines[c.index];
    if (!line) {
      this.finishCut();
      return;
    }
    this.store.dialogue.value = { beat: c.beat, index: c.index, line };
    this.say(line);
  }

  private say(line: DialogueLine): void {
    const t = ++this.token;
    const begun = performance.now();
    this.spoken = false;
    this.wait = readTime(line.text);
    void this.audio.speak(line.id).then(() => {
      if (t !== this.token) return;
      this.spoken = true;
      const took = (performance.now() - begun) / 1000;
      // A missing file resolves at once: fall back to reading time.
      this.wait = took > 0.5 ? 0.45 : Math.max(0, readTime(line.text) - took);
    });
  }

  advance(): void {
    if (this.cut) {
      this.audio.stopSpeech();
      this.cut.index++;
      this.showCut();
    } else if (this.current) this.nextLine();
  }

  skip(): void {
    if (this.cut) this.finishCut();
  }

  private finishCut(): void {
    const done = this.cut?.done;
    this.cut = null;
    this.token++;
    this.audio.stopSpeech();
    this.store.dialogue.value = null;
    done?.();
  }

  /** Queue a phone call or a text conversation. */
  play(beat: StoryBeat, done: () => void): void {
    this.queue.push({ beat, lines: beat.lines, kind: beat.kind === 'text' ? 'text' : 'call', done });
  }

  tape(lines: DialogueLine[]): void {
    this.queue.push({ beat: null, lines, kind: 'call' });
  }

  /** Short situational line. Dropped rather than queued when someone is already talking. */
  bark(lines: readonly DialogueLine[] | undefined, gap = 14): boolean {
    if (!lines?.length || this.busy || this.clock - this.lastBark < gap) return false;
    this.lastBark = this.clock;
    const line = lines[Math.floor(Math.random() * lines.length)];
    if (line) this.queue.push({ beat: null, lines: [line], kind: 'radio' });
    return true;
  }

  /** Forget everything queued. Beats cut off here were never marked as played, so they come back later. */
  hush(): void {
    this.queue = [];
    this.current = null;
    this.cut = null;
    this.token++;
    this.audio.stopSpeech();
    this.store.call.value = null;
    this.store.dialogue.value = null;
  }

  /** Take the overlay down for now. Calls and tapes resume at the same line; passing remarks are dropped. */
  suspend(): void {
    const q = this.current;
    this.queue = this.queue.filter((x) => x.kind !== 'radio');
    if (q && q.kind !== 'radio') this.queue.unshift({ ...q, from: Math.max(0, this.index) });
    this.current = null;
    this.token++;
    this.audio.stopSpeech();
    this.store.call.value = null;
  }

  private nextLine(): void {
    const q = this.current;
    if (!q) return;
    this.index++;
    const line = q.lines[this.index];
    if (!line) {
      this.current = null;
      this.token++;
      this.audio.stopSpeech();
      this.store.call.value = null;
      q.done?.();
      return;
    }
    this.showCall(q, line);
  }

  private showCall(q: Queued, line: DialogueLine): void {
    this.store.call.value = { beat: q.beat, index: this.index, line, kind: q.kind };
    if (q.kind === 'text') {
      this.token++;
      this.audio.ui('move');
      this.spoken = true;
      this.wait = readTime(line.text);
    } else this.say(line);
  }

  update(dt: number): void {
    this.clock += dt;
    if (!this.cut && !this.current && this.queue.length) {
      this.current = this.queue.shift()!;
      this.index = (this.current.from ?? 0) - 1;
      if (this.current.beat && this.current.kind === 'call') this.audio.ui('call');
      this.nextLine();
      return;
    }
    if (!this.cut && !this.current) return;
    if (this.spoken) {
      this.wait -= dt;
      if (this.wait <= 0) this.advance();
    }
  }
}
