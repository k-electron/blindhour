/**
 * The driving HUD. Preact lays it out once; the numbers are written straight to the DOM from `store.hud`
 * in our own frame loop, so driving never re-renders components.
 */
import { useEffect, useRef } from 'preact/hooks';
import type { EventDef } from '../../contracts/sim';
import { bindingCode } from '../bindings';
import { EVENT_TYPES, targetKind } from '../copy';
import { useUi } from '../ctx';
import { clock, num, speedFactor, speedUnit } from '../format';
import { CodeGlyph } from '../glyph';
import { HeatPips } from '../heat';
import { mapArt } from '../map/art';
import { drawDial, drawMinimap } from './draw';
import { Call, Toasts, Tutorial } from './overlays';
import { TouchControls } from './touch';

const DRIVING_LESSONS = new Set(['throttle', 'steer', 'brake', 'drift', 'nitro']);
const lapText = (v: number): string => `${Math.floor(v / 100)}/${v % 100}`;
const targetText = (v: number): string => (v > 0 ? `/ ${num(v)}` : '');
const multText = (v: number): string => `×${v.toFixed(1)}`;
const driftMultText = (v: number): string => (v > 1 ? multText(v) : '');
const bountyText = (v: number): string => (v > 0 ? `$${num(v)}` : '');
const unitsText = (v: number): string => (v > 0 ? `${v} ${v === 1 ? 'unit' : 'units'}` : '');

export function Hud({ event }: { event: EventDef | null }) {
  const { store, actions } = useUi();
  const root = useRef<HTMLDivElement>(null);
  const dev = store.inputKind.value;
  const settings = store.settings.value;
  const touch = dev === 'touch';
  const units = settings.units;
  const tutorial = store.tutorial.value;
  const interactCode = bindingCode(settings.bindings, 'interact', dev);
  const kind = event ? targetKind(event.type) : 'none';

  useEffect(() => {
    const el = root.current!;
    const q = <T extends HTMLElement = HTMLElement>(name: string): T => el.querySelector<T>(`[data-h="${name}"]`)!;
    const mini = el.querySelector<HTMLCanvasElement>('.mapbox canvas')!;
    const dial = el.querySelector<HTMLCanvasElement>('.speedo canvas')!;
    const mg = mini.getContext('2d')!;
    const dg = dial.getContext('2d')!;
    const n = {
      race: q('race'),
      pos: q('pos'),
      racers: q('racers'),
      posBox: q('posbox'),
      lap: q('lap'),
      time: q('time'),
      left: q('left'),
      score: q('score'),
      target: q('target'),
      scoreBox: q('scorebox'),
      prog: q('prog'),
      roam: q('roam'),
      night: q('night'),
      mult: q('mult'),
      objective: q('objective'),
      police: q('police'),
      pips: el.querySelector<HTMLElement>('.police .heat-pips')!,
      bounty: q('bounty'),
      units: q('units'),
      state: q('state'),
      meter: q('meter'),
      meterFill: q('meterfill'),
      speed: q('speed'),
      gear: q('gear'),
      drift: q('drift'),
      dscore: q('dscore'),
      dmult: q('dmult'),
      dcombo: q('dcombo'),
      prompt: q('prompt'),
      promptText: q('prompttext'),
      count: q('count'),
      wrong: q('wrong'),
      street: q('street'),
      district: q('district'),
      hint: q('hint'),
    };
    const nitroPad = el.querySelector<HTMLElement>('.pad.nitro');
    const shown = new Map<HTMLElement, string | number>();
    const text = (node: HTMLElement, v: string | number): void => {
      if (shown.get(node) === v) return;
      shown.set(node, v);
      node.textContent = String(v);
    };
    const flags = new Map<string, boolean>();
    const show = (key: string, node: HTMLElement, on: boolean): void => {
      if (flags.get(key) === on) return;
      flags.set(key, on);
      node.classList.toggle('on', on);
    };
    // Formats only when the number changes, so a steady HUD builds no strings per frame.
    const put = (node: HTMLElement, v: number, format: (v: number) => string): void => {
      if (shown.get(node) === v) return;
      shown.set(node, v);
      node.textContent = format(v);
    };
    const bar = (node: HTMLElement, v: number): void => {
      const step = Math.round(Math.min(1, Math.max(0, v)) * 500);
      if (shown.get(node) === step) return;
      shown.set(node, step);
      node.style.transform = `scaleX(${step / 500})`;
    };
    const factor = speedFactor(units);

    let lastRpm = -1;
    let lastNitro = -1;
    let lastBoost = false;
    let range = 220;
    let frame = 0;
    let raf = 0;
    let lastCount = -2;
    let lastHeat = -1;
    let lastPursuit = '';
    let lastTime = -1;
    let lastLeft = -1;
    let lastDrift = 0;
    let driftUntil = 0;
    let mapSize = 0;
    let dialSize = 0;

    const fit = (canvas: HTMLCanvasElement): number => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const s = Math.round(canvas.clientWidth * dpr);
      if (s && canvas.width !== s) canvas.width = canvas.height = s;
      // Zero while CSS hides it (touch screens show plain digits instead of the dial).
      return s;
    };
    const resize = (): void => {
      mapSize = fit(mini);
      dialSize = fit(dial);
      lastRpm = -1;
    };
    resize();
    window.addEventListener('resize', resize);

    const tick = (now: number): void => {
      raf = requestAnimationFrame(tick);
      const h = store.hud;
      frame++;

      // speed, gear, dial
      text(n.speed, Math.round(Math.abs(h.kmh) * factor));
      text(n.gear, h.gear < 0 ? 'R' : h.gear === 0 ? 'N' : h.gear);
      const rpm = Math.round(h.rpm * 120) / 120;
      const nitro = Math.round(h.nitro * 120) / 120;
      if (rpm !== lastRpm || nitro !== lastNitro || h.nitroOn !== lastBoost) {
        // The NITRO button is its own gauge on touch screens.
        if (nitro !== lastNitro) nitroPad?.style.setProperty('--nitro', `${Math.round(nitro * 100)}%`);
        lastRpm = rpm;
        lastNitro = nitro;
        lastBoost = h.nitroOn;
        if (dialSize) drawDial(dg, dialSize, rpm, nitro, h.nitroOn);
      }

      // minimap at half rate
      if (frame & 1) {
        const world = store.roads.peek();
        range += (200 + Math.min(180, Math.abs(h.kmh)) - range) * 0.06;
        drawMinimap(mg, mapSize, world ? mapArt(world) : null, h, range, now / 1000, settings.reduceFlashing);
      }
      text(n.street, h.street);
      text(n.district, h.district);

      // race block
      const racing = h.racers > 1 || h.laps > 1 || h.timeLeft >= 0 || h.target > 0 || (h.racers === 1 && h.time > 0);
      show('race', n.race, racing);
      show('roam', n.roam, !racing && h.nightRep >= 1);
      if (racing) {
        show('pos', n.posBox, h.racers > 1);
        text(n.pos, h.position);
        text(n.racers, h.racers);
        show('lap', n.lap, h.laps > 1);
        if (h.laps > 1) put(n.lap.lastElementChild as HTMLElement, Math.max(1, h.lap) * 100 + h.laps, lapText);
        const t = Math.floor(h.time * 100);
        if (t !== lastTime) {
          lastTime = t;
          n.time.textContent = clock(h.time);
        }
        show('left', n.left, h.timeLeft >= 0);
        const left = Math.ceil(h.timeLeft);
        if (left !== lastLeft) {
          lastLeft = left;
          (n.left.lastElementChild as HTMLElement).textContent = clock(left, false);
          n.left.classList.toggle('low', left >= 0 && left <= 10);
        }
        show('score', n.scoreBox, h.target > 0 || h.score > 0);
        const conv = kind === 'speed' ? factor : 1;
        text(n.score, Math.round(h.score * conv));
        put(n.target, h.target > 0 ? h.target * conv : 0, targetText);
        bar(n.prog, h.progress);
      } else {
        text(n.night, Math.round(h.nightRep));
        put(n.mult, h.repMult, multText);
      }
      text(n.objective.lastElementChild as HTMLElement, h.objective);
      show('objective', n.objective, !!h.objective && !racing && h.pursuit === 'none');

      // police
      const heat = Math.floor(h.heat);
      show('police', n.police, h.pursuit === 'chase' || h.pursuit === 'search' || heat > 0);
      if (heat !== lastHeat) {
        lastHeat = heat;
        const pips = n.pips.children;
        for (let i = 0; i < pips.length; i++) pips[i]!.classList.toggle('on', i < heat);
        n.pips.setAttribute('aria-label', `Heat ${heat} of 5`);
      }
      if (h.pursuit !== lastPursuit) {
        lastPursuit = h.pursuit;
        el.dataset.pursuit = h.pursuit;
        n.state.textContent = h.pursuit === 'chase' ? 'Pursuit' : h.pursuit === 'search' ? 'Stay out of sight' : 'Heat';
      }
      put(n.bounty, h.bounty, bountyText);
      put(n.units, h.units, unitsText);
      const bust = h.pursuit === 'chase' && h.busted > 0.01;
      const evade = h.pursuit === 'search';
      show('meter', n.meter, bust || evade);
      if (bust || evade) {
        n.meter.classList.toggle('bust', bust);
        text(n.meter.firstElementChild as HTMLElement, bust ? 'Busted! Keep moving' : 'Escaping');
        bar(n.meterFill, bust ? h.busted : h.evade);
      }

      // drift
      const score = Math.round(h.driftScore);
      if (h.drifting || score > lastDrift) driftUntil = now + 900;
      lastDrift = score;
      const drifting = score > 0 && now < driftUntil;
      show('drift', n.drift, drifting);
      if (drifting) {
        text(n.dscore, score);
        put(n.dmult, h.driftMult, driftMultText);
        text(n.dcombo, h.combo);
      }

      // prompt, countdown, wrong way
      show('prompt', n.prompt, !!h.prompt);
      if (h.prompt) text(n.promptText, h.prompt);
      const count = h.countdown < 0 ? -1 : Math.ceil(h.countdown);
      if (count !== lastCount) {
        lastCount = count;
        show('count', n.count, count >= 0);
        if (count >= 0) {
          n.count.textContent = count === 0 ? 'GO' : String(count);
          n.count.animate(
            [
              { transform: 'scale(1.7)', opacity: 0 },
              { transform: 'scale(1)', opacity: 1, offset: 0.25 },
              { transform: 'scale(.94)', opacity: 1, offset: 0.8 },
              { transform: 'scale(.9)', opacity: count === 0 ? 0 : 0.7 },
            ],
            { duration: 1000, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' },
          );
        }
      }
      show('wrong', n.wrong, h.wrongWay);

      // A lesson only shows when it can be read and acted on: one message at a time.
      const goal = store.tutorial.peek()?.goal;
      const chased = h.pursuit === 'chase' || h.pursuit === 'search';
      const quiet =
        h.countdown >= 0 ||
        h.wrongWay ||
        !!store.call.peek() ||
        (goal === 'escape' ? !chased : chased) ||
        (racing && !DRIVING_LESSONS.has(goal ?? ''));
      if (flags.get('nolesson') !== quiet) {
        flags.set('nolesson', quiet);
        el.classList.toggle('nolesson', quiet);
      }

      // Say what to do the first time the police come.
      const stats = store.save.peek()?.stats;
      const green = chased && !stats?.escapes && !stats?.busts;
      show('hint', n.hint, green);
      if (green)
        text(n.hint, h.pursuit === 'search' ? 'Hide until the bar fills' : 'Turn corners to get out of their sight');
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [units, kind, settings.reduceFlashing, touch]);

  const goal = tutorial?.goal;
  return (
    <div
      ref={root}
      class={`hud${goal ? ` goal-${goal}` : ''}${settings.reduceFlashing ? ' calm' : ''}`}
      style={{ '--ts': settings.touchScale }}
      data-pursuit="none"
    >
      <div class="edge-glow" aria-hidden="true" />

      <button type="button" class="mapbox" aria-label="Open the city map" onClick={() => actions.go('map')}>
        <canvas />
        <span class="place">
          <b data-h="street" />
          <small data-h="district" />
        </span>
      </button>

      <div class="topleft">
        <div class="race" data-h="race">
          <div class="posbox" data-h="posbox">
            <b data-h="pos" />
            <span>
              /<i data-h="racers" />
            </span>
          </div>
          <div class="race-info">
            <p class="lapline" data-h="lap">
              <small>Lap</small>
              <b />
            </p>
            <p class="timeline">
              <b data-h="time" />
            </p>
            <p class="leftline" data-h="left">
              <small>Time left</small>
              <b />
            </p>
          </div>
          <p class="scorebox" data-h="scorebox">
            <small>{event?.type === 'speedtrap' ? `Total ${speedUnit(units)}` : 'Score'}</small>
            <b data-h="score" /> <i data-h="target" />
          </p>
          <span class="progress">
            <i data-h="prog" />
          </span>
          {event && <p class="eventname">{EVENT_TYPES[event.type].name}</p>}
        </div>
        <div class="roam" data-h="roam">
          <small>Unbanked rep</small>
          <p>
            <b data-h="night" /> <i data-h="mult" />
          </p>
          <span>Reach a garage to keep it</span>
        </div>
      </div>

      <div class="topmid">
        <p class="objective" data-h="objective">
          <i aria-hidden="true" />
          <span />
        </p>
        <Tutorial />
        {touch && <Call />}
        {touch && <Toasts />}
      </div>

      <div class="topright">
        {touch && (
          <div class="sysbar">
            <button type="button" data-action="reset" aria-label="Back on road">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 12a7 7 0 1 0 2.5-5.4M7 2v5h5" />
              </svg>
            </button>
            <button type="button" data-action="camera" aria-label="Change camera">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 7h4l2-3h6l2 3h4v12H3zM12 9.5a3.5 3.5 0 1 0 .01 0z" />
              </svg>
            </button>
            <button type="button" aria-label="Pause" onClick={() => actions.go('pause')}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M7 5h3v14H7zM14 5h3v14h-3z" class="solid" />
              </svg>
            </button>
          </div>
        )}
        <div class="police" data-h="police">
          <p class="state" data-h="state" />
          <p class="cophint" data-h="hint" />
          <HeatPips level={0} />
          <p class="bounty">
            <b data-h="bounty" />
            <span data-h="units" />
          </p>
          <div class="meter" data-h="meter">
            <span />
            <i>
              <em data-h="meterfill" />
            </i>
          </div>
        </div>
        {!touch && <Toasts />}
      </div>

      <div class="speedo">
        <canvas />
        <p class="readout">
          <b data-h="speed">0</b>
          <small>{speedUnit(units)}</small>
        </p>
        <p class="gear">
          <small>Gear</small>
          <b data-h="gear">1</b>
        </p>
        <p class="nitro-label">Nitro</p>
      </div>

      <div class="center" aria-live="assertive">
        <p class="count" data-h="count" />
        <p class="wrong" data-h="wrong">
          Wrong way
          <small>Turn around</small>
        </p>
      </div>

      <div class="bottommid">
        <div class="drift" data-h="drift">
          <p class="dcombo" data-h="dcombo" />
          <p>
            <b data-h="dscore" />
            <i data-h="dmult" />
          </p>
          <small>Drift</small>
        </div>
        <button type="button" class="prompt" data-h="prompt" data-action="interact">
          {!touch && interactCode && <CodeGlyph code={interactCode} />}
          <span data-h="prompttext" />
          {touch && <em>Tap</em>}
        </button>
      </div>

      {!touch && <Call />}
      {touch && <TouchControls />}
    </div>
  );
}
