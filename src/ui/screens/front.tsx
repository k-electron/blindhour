/** Boot, title, new game, cutscene and credits. */
import { useEffect, useState } from 'preact/hooks';
import CREDITS from '../../../CREDITS.md?raw';
import type { Settings } from '../../contracts/game';
import { Mark, Wordmark } from '../brand';
import { DIFFICULTY, LOADING_TIPS } from '../copy';
import { useUi } from '../ctx';
import { CodeGlyph } from '../glyph';
import { install, installOffer } from '../install';
import { inline } from '../md';
import { Btn, Confirm, Hints, ScreenFrame } from '../parts';
import { speaker } from '../speaker';

export function Boot() {
  const { store, actions } = useUi();
  const { p, label, done } = store.loading.value;
  const dev = store.inputKind.value;
  const [tip, setTip] = useState(() => Math.floor(Math.random() * 1000));
  useEffect(() => {
    const t = setInterval(() => setTip((n) => n + 1), 6000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!done) return;
    const go = (): void => actions.start();
    const key = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      go();
    };
    const pad = (e: Event): void => {
      e.preventDefault();
      go();
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('bh-nav', pad);
    window.addEventListener('click', go);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('bh-nav', pad);
      window.removeEventListener('click', go);
    };
  }, [done]);
  const t = LOADING_TIPS[tip % LOADING_TIPS.length]!;
  return (
    <section class="screen screen-boot">
      <div class="boot-brand">
        <Mark class="mark" />
        <Wordmark class="wordmark" />
      </div>
      <div class="boot-foot">
        <p class="boot-tip" key={tip}>
          <span class="eyebrow">Tip</span>
          {inline(t, dev, store.settings.value.bindings)}
        </p>
        <div class="boot-bar" role="progressbar" aria-label="Loading" aria-valuenow={Math.round(p * 100)}>
          <i style={{ transform: `scaleX(${done ? 1 : p})` }} />
        </div>
        <p class={`boot-state${done ? ' ready' : ''}`}>
          {done
            ? dev === 'touch'
              ? 'Tap to start'
              : dev === 'gamepad'
                ? 'Press any button'
                : 'Press any key'
            : `${label || 'Waking the city'} ${Math.round(p * 100)}%`}
        </p>
      </div>
    </section>
  );
}

export function Title() {
  const { store, actions } = useUi();
  const has = store.hasSave.value;
  const save = store.save.value;
  return (
    <section class="screen screen-title scrim-left">
      <div class="title-col">
        <div class="title-brand">
          <Mark class="mark" />
          <Wordmark class="wordmark" />
          <p class="tagline">At 3:00, Port Solace closes its eyes.</p>
        </div>
        <nav class="title-menu" aria-label="Main menu">
          {has && (
            <Btn kind="item" auto id="continue" onClick={actions.continueGame} label="Continue">
              Continue
              {save && (
                <small>
                  {save.playerName} · Level {save.level} · Chapter {save.chapter}
                </small>
              )}
            </Btn>
          )}
          <Btn kind="item" id="new" auto={!has} onClick={() => actions.go('newgame')}>
            New game
          </Btn>
          <Btn kind="item" id="settings" onClick={() => actions.go('settings')}>
            Settings
          </Btn>
          <Btn kind="item" id="codex" onClick={() => actions.go('codex')}>
            Codex
          </Btn>
          <Btn kind="item" id="credits" onClick={() => actions.go('credits')}>
            Credits
          </Btn>
          {installOffer.value && (
            <Btn kind="item" id="install" onClick={install}>
              Install app
              <small>Full screen, works offline</small>
            </Btn>
          )}
        </nav>
      </div>
      <Hints back={false} />
    </section>
  );
}

export function NewGame() {
  const { store, actions } = useUi();
  const [name, setName] = useState('');
  const [confirm, setConfirm] = useState(false);
  const difficulty = store.settings.value.difficulty;
  const begin = (): void => actions.newGame(name.trim() || 'Stray');
  return (
    <ScreenFrame name="newgame" eyebrow="New game" title="Who's driving?" scrim="left">
      <div class="newgame">
        <label class="field">
          <span class="eyebrow">Driver name</span>
          <input
            type="text"
            data-nav="text"
            maxLength={16}
            placeholder="Stray"
            autocomplete="off"
            spellcheck={false}
            value={name}
            onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
            }}
          />
          <small>The crew calls you Stray. Use your own name if you like.</small>
        </label>
        <fieldset class="picks">
          <legend class="eyebrow">Difficulty (you can change it later)</legend>
          {(Object.keys(DIFFICULTY) as Settings['difficulty'][]).map((d) => (
            <button
              type="button"
              key={d}
              class="pick"
              data-nav=""
              data-key={`diff-${d}`}
              aria-pressed={d === difficulty}
              onClick={() => actions.updateSettings({ difficulty: d })}
            >
              <b>{DIFFICULTY[d].name}</b>
              <small>{DIFFICULTY[d].what}</small>
            </button>
          ))}
        </fieldset>
        <Btn kind="go" auto onClick={() => (store.hasSave.value ? setConfirm(true) : begin())}>
          Start driving
        </Btn>
      </div>
      {confirm && (
        <Confirm
          title="Erase your current career?"
          body="Starting a new game deletes your saved cars, cash and story progress. This can't be undone."
          yes="Start over"
          no="Keep my career"
          danger
          onYes={begin}
          onNo={() => setConfirm(false)}
        />
      )}
    </ScreenFrame>
  );
}

export function Cutscene() {
  const { store, actions } = useUi();
  const d = store.dialogue.value;
  const s = store.settings.value;
  const dev = store.inputKind.value;
  if (!d) return <section class="screen screen-cutscene" />;
  const who = speaker(d.line.who, store.save.value);
  return (
    <section class="screen screen-cutscene">
      <div class="bar bar-top">
        <p class="cine-title">
          <span class="eyebrow">Chapter {d.beat.chapter}</span>
          {d.beat.title}
        </p>
        <Btn class="skip" kind="ghost" onClick={actions.skipCutscene} label="Skip">
          Skip
          {dev !== 'touch' && <CodeGlyph code={dev === 'gamepad' ? 'Pad1' : 'Escape'} />}
        </Btn>
      </div>
      {/* tap anywhere between the bars to move on */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: pointer shortcut; Next is the accessible way */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above */}
      <div class="cine-tap" onClick={() => actions.advanceDialogue()} />
      <div class="bar bar-bottom">
        <div class="subtitle" key={d.line.id} aria-live="polite">
          {who.name && (
            <p class="who" style={{ color: who.color }}>
              {who.name}
              <small>{who.role}</small>
            </p>
          )}
          {s.subtitles && <p class={`said${d.line.who === 'narrator' ? ' narrator' : ''}`}>{d.line.text}</p>}
        </div>
        <Btn class="next" auto onClick={actions.advanceDialogue}>
          {d.index + 1 >= d.beat.lines.length ? 'Done' : 'Next'}
          <small>
            {d.index + 1}/{d.beat.lines.length}
          </small>
        </Btn>
      </div>
    </section>
  );
}

/** Table rows of CREDITS.md: | Asset | Author | Licence | Source | */
const ROWS = CREDITS.split('\n')
  .filter((l) => l.startsWith('|') && !l.includes('---'))
  .slice(1)
  .map((l) =>
    l
      .split('|')
      .slice(1, -1)
      .map((c) =>
        c
          .trim()
          .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
          .replaceAll('`', ''),
      ),
  )
  .filter((c) => c[0]);

export function Credits() {
  return (
    <ScreenFrame name="credits" eyebrow="Blindhour" title="Credits">
      <div class="scroll credits">
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focus scrolls the list on a controller */}
        <p data-nav="" tabIndex={0} data-autofocus="">
          Port Solace, Warden, the Pilots, the Keepers and every car badge in this game are invented for Blindhour.
          Built with Three.js, Preact and Vite.
        </p>
        <ul>
          {ROWS.map((r, i) => (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: as above
            <li key={`${i}-${r[0]}`} data-nav="" tabIndex={0}>
              <b>{r[0]}</b>
              <span>{r[1]}</span>
              <small>{r[2]}</small>
            </li>
          ))}
        </ul>
      </div>
    </ScreenFrame>
  );
}
