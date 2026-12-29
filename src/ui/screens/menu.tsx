/** Pause and settings. */
import { useEffect, useState } from 'preact/hooks';
import type { Settings } from '../../contracts/game';
import { ACTION_NAMES, ACTIONS, type Action, bindingsFor, isPadCode } from '../bindings';
import { DIFFICULTY, DISTRICTS } from '../copy';
import { useUi } from '../ctx';
import { money, num } from '../format';
import { CodeGlyph } from '../glyph';
import { Btn, Choice, Confirm, Hints, ScreenFrame, Slider, Tabs, Toggle } from '../parts';

export function Pause({ inEvent }: { inEvent: string | null }) {
  const { store, actions } = useUi();
  const save = store.save.value;
  const objective = store.objective.value;
  const hud = store.hud;
  const [ask, setAsk] = useState<'quit' | 'restart' | null>(null);
  const chased = hud.pursuit === 'chase' || hud.pursuit === 'search';
  return (
    <ScreenFrame
      name="pause"
      eyebrow={hud.district || (save ? `Level ${save.level}` : 'Paused')}
      title="Paused"
      scrim="left"
      right={save && <Wallet />}
    >
      <nav class="pause-menu" aria-label="Pause menu">
        <Btn kind="item" auto id="resume" onClick={actions.back}>
          Resume
        </Btn>
        {inEvent && (
          <>
            <Btn kind="item" id="restart" onClick={() => setAsk('restart')}>
              Restart event
            </Btn>
            <Btn kind="item" id="quit" onClick={() => setAsk('quit')}>
              Quit event
              <small>{inEvent}</small>
            </Btn>
          </>
        )}
        <Btn kind="item" id="map" onClick={() => actions.go('map')}>
          City map
        </Btn>
        <Btn kind="item" id="codex" onClick={() => actions.go('codex')}>
          Codex
          <small>How everything works</small>
        </Btn>
        <Btn kind="item" id="settings" onClick={() => actions.go('settings')}>
          Settings
        </Btn>
        {!inEvent && !chased && save && (
          <Btn
            kind="item"
            id="time"
            onClick={() => {
              actions.setTime(save.timeOfDay === 'dusk' ? 'blindhour' : 'dusk');
              actions.back();
            }}
          >
            {save.timeOfDay === 'dusk' ? 'Wait for the Blindhour' : 'Wait for dusk'}
            <small>
              {save.timeOfDay === 'dusk'
                ? '3 a.m. Earn rep, but police hunt and unbanked rep can be lost.'
                : 'Legal events pay cash and police are relaxed.'}
            </small>
          </Btn>
        )}
        <Btn kind="item" id="title" onClick={() => actions.go('title')}>
          Quit to title
          <small>Your progress is saved</small>
        </Btn>
      </nav>
      {objective && (
        <aside class="pause-objective">
          <p class="eyebrow">Current objective</p>
          <p>{objective.text}</p>
        </aside>
      )}
      {ask && (
        <Confirm
          title={ask === 'quit' ? 'Quit this event?' : 'Restart this event?'}
          body={ask === 'quit' ? 'You will keep nothing from this run.' : 'You will go back to the start line.'}
          yes={ask === 'quit' ? 'Quit event' : 'Restart'}
          no="Keep racing"
          onYes={() => (ask === 'quit' ? actions.quitEvent() : actions.restartEvent())}
          onNo={() => setAsk(null)}
        />
      )}
    </ScreenFrame>
  );
}

/** Cash, level and the rep at risk, shown in menu headers. */
export function Wallet() {
  const { store } = useUi();
  const save = store.save.value;
  if (!save) return null;
  return (
    <div class="wallet">
      <span>
        <small>Cash</small>
        <b>{money(save.cash)}</b>
      </span>
      <span>
        <small>Level</small>
        <b>{save.level}</b>
      </span>
      {save.nightRep > 0 && (
        <span class="risk">
          <small>Unbanked rep</small>
          <b>{num(save.nightRep)}</b>
        </span>
      )}
    </div>
  );
}

export const districtName = (id: string): string => DISTRICTS[id as keyof typeof DISTRICTS] ?? id;

type Tab = 'driving' | 'controls' | 'touch' | 'graphics' | 'audio' | 'access' | 'save';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'driving', label: 'Game' },
  { id: 'controls', label: 'Controls' },
  { id: 'touch', label: 'Touch' },
  { id: 'graphics', label: 'Graphics' },
  { id: 'audio', label: 'Audio' },
  { id: 'access', label: 'Accessibility' },
  { id: 'save', label: 'Save data' },
];

export function SettingsScreen({ capture }: { capture: { current: ((code: string) => boolean) | null } }) {
  const { store, actions } = useUi();
  const s = store.settings.value;
  const [tab, setTab] = useState<Tab>('driving');
  const [wipe, setWipe] = useState(false);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]): void => actions.updateSettings({ [k]: v });
  return (
    <ScreenFrame name="settings" title="Settings" hints={<Hints tabs />}>
      <Tabs tabs={TABS} value={tab} onChange={setTab} label="Settings sections" />
      <div class="scroll panel" key={tab}>
        {tab === 'driving' && (
          <>
            <Choice
              label="Difficulty"
              help={DIFFICULTY[s.difficulty].what}
              value={s.difficulty}
              options={(['easy', 'normal', 'hard'] as const).map((v) => ({ value: v, label: DIFFICULTY[v].name }))}
              onChange={(v) => set('difficulty', v)}
            />
            <Slider
              label="Steering assist"
              help="Gently keeps you out of walls. Turn it down for full control."
              value={s.steerAssist}
              step={0.25}
              onChange={(v) => set('steerAssist', v)}
            />
            <Toggle
              label="Advisor tips"
              help="Bash speaks up when something could help."
              value={s.tips}
              onChange={(v) => set('tips', v)}
            />
            <Choice
              label="Speed units"
              value={s.units}
              options={[
                { value: 'mph', label: 'Miles per hour' },
                { value: 'kmh', label: 'Kilometers per hour' },
              ]}
              onChange={(v) => set('units', v)}
            />
            <Choice
              label="Camera"
              value={s.camera}
              options={[
                { value: 'close', label: 'Chase, close' },
                { value: 'far', label: 'Chase, far' },
                { value: 'hood', label: 'Hood' },
                { value: 'bumper', label: 'Bumper' },
              ]}
              onChange={(v) => set('camera', v)}
            />
          </>
        )}
        {tab === 'controls' && <Controls capture={capture} />}
        {tab === 'touch' && (
          <>
            <Choice
              label="Steering"
              help={
                s.touchSteer === 'tilt'
                  ? 'Tilt the phone like a wheel.'
                  : s.touchSteer === 'slider'
                    ? 'Slide your left thumb along a bar.'
                    : 'Two big arrows under your left thumb.'
              }
              value={s.touchSteer}
              options={[
                { value: 'buttons', label: 'Arrows' },
                { value: 'slider', label: 'Slider' },
                { value: 'tilt', label: 'Tilt' },
              ]}
              onChange={(v) => set('touchSteer', v)}
            />
            <Toggle
              label="Auto accelerate"
              help="The car drives forward by itself. You steer and brake."
              value={s.autoThrottle}
              onChange={(v) => set('autoThrottle', v)}
            />
            <Slider
              label="Button size"
              value={s.touchScale}
              min={0.8}
              max={1.3}
              step={0.1}
              onChange={(v) => set('touchScale', v)}
            />
            <Toggle label="Vibration" value={s.vibration} onChange={(v) => set('vibration', v)} />
          </>
        )}
        {tab === 'graphics' && (
          <>
            <Choice
              label="Quality"
              help={s.quality === 'auto' ? 'Picks a level your device can hold smoothly.' : undefined}
              value={s.quality}
              options={(['auto', 'low', 'medium', 'high', 'ultra'] as const).map((v) => ({
                value: v,
                label: v[0]!.toUpperCase() + v.slice(1),
              }))}
              onChange={(v) => set('quality', v)}
            />
            <Toggle label="Motion blur" value={s.motionBlur} onChange={(v) => set('motionBlur', v)} />
            <Slider label="Camera shake" value={s.shake} step={0.1} onChange={(v) => set('shake', v)} />
          </>
        )}
        {tab === 'audio' && (
          <>
            <Slider label="Master volume" value={s.master} onChange={(v) => set('master', v)} />
            <Slider label="Music" value={s.music} onChange={(v) => set('music', v)} />
            <Slider label="Engine and effects" value={s.sfx} onChange={(v) => set('sfx', v)} />
            <Slider label="Voices" value={s.voice} onChange={(v) => set('voice', v)} />
          </>
        )}
        {tab === 'access' && (
          <>
            <Toggle label="Subtitles" value={s.subtitles} onChange={(v) => set('subtitles', v)} />
            <Toggle
              label="Reduce flashing"
              help="Softens police lights on screen and full-screen flashes."
              value={s.reduceFlashing}
              onChange={(v) => set('reduceFlashing', v)}
            />
            <Slider label="Camera shake" value={s.shake} step={0.1} onChange={(v) => set('shake', v)} />
            <Toggle label="Motion blur" value={s.motionBlur} onChange={(v) => set('motionBlur', v)} />
            <Toggle label="Vibration" value={s.vibration} onChange={(v) => set('vibration', v)} />
          </>
        )}
        {tab === 'save' && (
          <div class="save-data">
            <p>Your career is saved on this device, in this browser. It saves by itself.</p>
            <Btn kind="danger" disabled={!store.hasSave.value} onClick={() => setWipe(true)}>
              Delete saved game
            </Btn>
          </div>
        )}
      </div>
      {wipe && (
        <Confirm
          title="Delete your saved game?"
          body="Your cars, cash, rep and story progress will be gone for good."
          yes="Delete saved game"
          no="Keep it"
          danger
          onYes={() => {
            actions.wipeSave();
            setWipe(false);
          }}
          onNo={() => setWipe(false)}
        />
      )}
    </ScreenFrame>
  );
}

/** The new list for `action` after capturing `code`: replaces only the same device class. */
function rebound(bindings: Record<string, string[]>, action: Action, code: string): string[] {
  const keep = bindingsFor(bindings, action).filter((c) => isPadCode(c) !== isPadCode(code));
  return [...keep, code];
}

function Controls({ capture }: { capture: { current: ((code: string) => boolean) | null } }) {
  const { store, actions } = useUi();
  const bindings = store.settings.value.bindings;
  const [waiting, setWaiting] = useState<{ action: Action; pad: boolean } | null>(null);
  const [clash, setClash] = useState<{ action: Action; other: Action; code: string } | null>(null);

  const apply = (next: Record<string, string[]>): void => actions.updateSettings({ bindings: next });

  useEffect(() => {
    if (!waiting) return;
    capture.current = (code) => {
      // Escape / Menu always cancel so pause can never be lost.
      if (code === 'Escape' || code === 'Pad9') {
        setWaiting(null);
        return true;
      }
      if (isPadCode(code) !== waiting.pad) return true;
      const other = ACTIONS.find((a) => a !== waiting.action && bindingsFor(bindings, a).includes(code));
      if (other) setClash({ action: waiting.action, other, code });
      else apply({ ...bindings, [waiting.action]: rebound(bindings, waiting.action, code) });
      setWaiting(null);
      return true;
    };
    return () => {
      capture.current = null;
    };
  }, [waiting, bindings]);

  const cell = (action: Action, pad: boolean) => {
    const codes = bindingsFor(bindings, action).filter((c) => isPadCode(c) === pad);
    const on = waiting?.action === action && waiting.pad === pad;
    return (
      <button
        type="button"
        class={`bind${on ? ' waiting' : ''}`}
        data-nav=""
        data-key={`${action}-${pad ? 'pad' : 'key'}`}
        aria-label={`Change ${pad ? 'controller' : 'keyboard'} control for ${ACTION_NAMES[action]}`}
        onClick={() => setWaiting({ action, pad })}
      >
        {on ? (
          <em>{pad ? 'Press a button' : 'Press a key'}</em>
        ) : codes.length ? (
          codes.slice(0, 2).map((c) => <CodeGlyph key={c} code={c} />)
        ) : (
          <em>Not set</em>
        )}
      </button>
    );
  };

  return (
    <div class="controls">
      <p class="controls-help">
        Choose a box, then press the new key or button. <CodeGlyph code="Escape" /> cancels.
      </p>
      <div class="controls-row controls-head">
        <span>Action</span>
        <span>Keyboard</span>
        <span>Controller</span>
      </div>
      {ACTIONS.map((a) => (
        <div class="controls-row" key={a}>
          <span>{ACTION_NAMES[a]}</span>
          {cell(a, false)}
          {cell(a, true)}
        </div>
      ))}
      <Btn onClick={() => apply({})}>Restore default controls</Btn>
      {clash && (
        <Confirm
          title="Already in use"
          body={
            <>
              <CodeGlyph code={clash.code} /> already does <b>{ACTION_NAMES[clash.other]}</b>. Use it for{' '}
              <b>{ACTION_NAMES[clash.action]}</b> instead?
            </>
          }
          yes="Use it here"
          no="Cancel"
          onYes={() => {
            const { action, other, code } = clash;
            const old = bindingsFor(bindings, action).find((c) => isPadCode(c) === isPadCode(code));
            const theirs = bindingsFor(bindings, other).filter((c) => c !== code);
            if (old && !theirs.some((c) => isPadCode(c) === isPadCode(code))) theirs.push(old);
            apply({ ...bindings, [action]: rebound(bindings, action, code), [other]: theirs });
            setClash(null);
          }}
          onNo={() => setClash(null)}
        />
      )}
    </div>
  );
}
