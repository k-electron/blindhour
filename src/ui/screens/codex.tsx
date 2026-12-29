/** The in-game handbook: every icon, term and system in plain words. */
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { CODEX } from '../../content/codex';
import { WICK_TAPES } from '../../content/story';
import type { CodexEntry } from '../../contracts/game';
import { useUi } from '../ctx';
import { Markdown } from '../md';
import { Btn, Hints, ScreenFrame, Tabs } from '../parts';

/** Set by "read more" links before opening the codex. */
export const codexTarget = signal<string | null>(null);

type Section = CodexEntry['section'] | 'tapes';
const SECTIONS: Array<{ id: Section; label: string }> = [
  { id: 'basics', label: 'Basics' },
  { id: 'driving', label: 'Driving' },
  { id: 'events', label: 'Events' },
  { id: 'police', label: 'Police' },
  { id: 'garage', label: 'Garage' },
  { id: 'city', label: 'City' },
  { id: 'people', label: 'People' },
  { id: 'lore', label: 'Story' },
  { id: 'tapes', label: 'Tapes' },
];

export function Codex() {
  const { store, actions } = useUi();
  const save = store.save.value;
  const dev = store.inputKind.value;
  const bindings = store.settings.value.bindings;
  const open = (e: CodexEntry): boolean => !e.unlock || !!save?.beats.includes(e.unlock);
  const unread = (e: CodexEntry): boolean => !!save && open(e) && !save.codexRead.includes(e.id);
  const linked = CODEX.find((e) => e.id === codexTarget.peek());
  const [section, setSection] = useState<Section>(linked?.section ?? 'basics');
  const [id, setId] = useState<string | null>(linked?.id ?? null);
  const [query, setQuery] = useState('');
  useEffect(() => {
    codexTarget.value = null;
  }, []);

  const q = query.trim().toLowerCase();
  const shown = CODEX.filter((e) =>
    q ? open(e) && `${e.title} ${e.body}`.toLowerCase().includes(q) : e.section === section,
  );
  const entry = shown.find((e) => e.id === id) ?? shown.find(open) ?? null;

  // What is on the page counts as read.
  useEffect(() => {
    if (!entry || !unread(entry)) return;
    const t = setTimeout(() => {
      const s = store.save.peek();
      if (!s || s.codexRead.includes(entry.id)) return;
      // The array is shared with the game's copy of the save, so it persists.
      s.codexRead.push(entry.id);
      store.save.value = { ...s };
    }, 700);
    return () => clearTimeout(t);
  }, [entry?.id]);

  // Tapes come in order: every shard found, anywhere, unlocks the next one.
  const tapes = section === 'tapes' && !q;
  const world = store.roads.value;
  const heard = world?.pois.filter((p) => p.kind === 'shard' && save?.found.includes(p.id)).length ?? 0;
  const [picked, setTape] = useState(0);
  const tape = picked < heard ? WICK_TAPES[picked] : undefined;

  const locked = CODEX.filter((e) => e.section === section && !open(e)).length;
  return (
    <ScreenFrame
      name="codex"
      eyebrow="How it all works"
      title="Codex"
      hints={<Hints tabs />}
      right={
        <input
          class="search"
          type="search"
          data-nav="text"
          placeholder="Search"
          aria-label="Search the codex"
          value={query}
          onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
        />
      }
    >
      <div class="codex-top">
        <Tabs
          tabs={SECTIONS.map((s) => ({
            ...s,
            badge: CODEX.filter((e) => e.section === s.id && unread(e)).length,
          }))}
          value={section}
          onChange={(s) => {
            setSection(s);
            setQuery('');
          }}
          label="Codex sections"
        />
      </div>
      {tapes ? (
        <div class="codex tapes">
          <div class="scroll entries">
            {WICK_TAPES.map((t, i) =>
              i < heard ? (
                <button
                  type="button"
                  key={t.id}
                  class={`entry${picked === i ? ' sel' : ''}`}
                  data-nav=""
                  data-key={`codex-${t.id}`}
                  data-autofocus={i === 0 ? '' : undefined}
                  onFocus={() => setTape(i)}
                  onClick={() => setTape(i)}
                >
                  <span>
                    {i + 1}. {t.title}
                  </span>
                </button>
              ) : (
                <p key={t.id} class="entry off">
                  {i + 1}. Not found yet
                </p>
              ),
            )}
          </div>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focusable so a controller can scroll it */}
          <article class="scroll article" tabIndex={0} data-nav="">
            <h2>{tape ? tape.title : "Wick's tapes"}</h2>
            <p class="note">
              {heard} of {WICK_TAPES.length} found. Drive through the glowing shards around the city to find more.
            </p>
            {tape && (
              <>
                <Btn kind="go" onClick={() => actions.playTape(picked)}>
                  Play tape
                </Btn>
                {tape.lines.map((l) => (
                  <p key={l.id}>{l.text}</p>
                ))}
              </>
            )}
          </article>
        </div>
      ) : (
        <div class="codex">
          <div class="scroll entries">
            {shown.filter(open).map((e, i) => (
              <button
                type="button"
                key={e.id}
                class={`entry${entry?.id === e.id ? ' sel' : ''}`}
                data-nav=""
                data-key={`codex-${e.id}`}
                data-autofocus={i === 0 ? '' : undefined}
                onFocus={() => setId(e.id)}
                onClick={() => setId(e.id)}
              >
                <span>{e.title}</span>
                {unread(e) && <i class="unread" title="Unread" />}
              </button>
            ))}
            {!q && locked > 0 && (
              <p class="note">
                {locked} more {locked === 1 ? 'entry unlocks' : 'entries unlock'} as the story goes on.
              </p>
            )}
            {shown.length === 0 && <p class="note">Nothing matches "{query}". Try a shorter word.</p>}
          </div>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focusable so a controller can scroll it */}
          <article class="scroll article" tabIndex={0} data-nav="">
            {entry && (
              <>
                <h2>{entry.title}</h2>
                <Markdown text={entry.body} dev={dev} bindings={bindings} />
              </>
            )}
          </article>
        </div>
      )}
    </ScreenFrame>
  );
}
