/** Event briefing, results, busted and escaped. */
import { useEffect, useRef } from 'preact/hooks';
import { repForLevel } from '../../content/progression';
import type { EventDef, Settings } from '../../contracts/game';
import type { World } from '../../contracts/world';
import { WORLD_HALF } from '../../contracts/world';
import { useCountUp } from '../anim';
import { DISTRICTS, EVENT_TYPES, MEDALS, targetKind } from '../copy';
import { useUi } from '../ctx';
import { clock, money, num, speed, speedUnit } from '../format';
import { HeatPips } from '../heat';
import { ART_SCALE, mapArt } from '../map/art';
import { Btn, Hints, ScreenFrame } from '../parts';

const isClosed = (d: EventDef): boolean => d.type === 'circuit' || d.type === 'knockout' || d.laps > 1;

/** A name tag beside a point, kept inside the canvas. `checks` draws the finish flag. */
function tag(g: CanvasRenderingContext2D, label: string, x: number, y: number, dpr: number, checks: boolean): void {
  g.beginPath();
  g.arc(x, y, 6 * dpr, 0, Math.PI * 2);
  g.fillStyle = '#f2eee8';
  g.fill();
  g.lineWidth = 2 * dpr;
  g.strokeStyle = '#07070b';
  g.stroke();
  g.font = `800 ${14 * dpr}px 'Barlow Condensed', sans-serif`;
  g.textBaseline = 'middle';
  const flag = checks ? 16 * dpr : 0;
  const w = g.measureText(label).width + 14 * dpr + flag;
  const h = 20 * dpr;
  const left = Math.min(g.canvas.width - w - 2, Math.max(2, x - w / 2));
  const top = y > h + 14 * dpr ? y - h - 9 * dpr : y + 9 * dpr;
  g.fillStyle = checks ? '#f2eee8' : '#ffb057';
  g.fillRect(left, top, w, h);
  g.fillStyle = '#07070b';
  g.fillText(label, left + 7 * dpr + flag, top + h / 2 + dpr);
  const cell = 4 * dpr;
  for (let i = 0; checks && i < 6; i++) {
    if ((i + Math.floor(i / 3)) % 2 === 0)
      g.fillRect(left + 5 * dpr + (i % 3) * cell, top + 6 * dpr + Math.floor(i / 3) * cell, cell, cell);
  }
}

/** The route drawn over the city, framed to fit, with where it starts, where it ends and which way it runs. */
function RoutePreview({ world, def }: { world: World; def: EventDef }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    // Escape and outlaw have a start but no set course.
    const free = def.type === 'escape' || def.type === 'outlaw';
    const closed = isClosed(def);
    const route = free ? null : world.route(def.waypoints, closed);
    const pts: number[] = [];
    if (route) for (let i = 0; i < route.pts.length; i += 3) pts.push(route.pts[i]!, route.pts[i + 2]!);
    else for (const w of free ? def.waypoints.slice(0, 1) : def.waypoints) pts.push(w.x, w.z);
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      x0 = Math.min(x0, pts[i]!);
      x1 = Math.max(x1, pts[i]!);
      z0 = Math.min(z0, pts[i + 1]!);
      z1 = Math.max(z1, pts[i + 1]!);
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = (canvas.width = Math.round(canvas.clientWidth * dpr));
    const h = (canvas.height = Math.round(canvas.clientHeight * dpr));
    const g = canvas.getContext('2d')!;
    // Room around the edge for the start and finish tags.
    const k = Math.min((w - 40 * dpr) / (x1 - x0 + 160), (h - 60 * dpr) / (z1 - z0 + 160), 1.2 * dpr);
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const sx = (i: number): number => w / 2 + (pts[i]! - cx) * k;
    const sy = (i: number): number => h / 2 + (pts[i + 1]! - cz) * k;
    g.save();
    g.translate(w / 2, h / 2);
    g.scale(k, k);
    g.translate(-cx, -cz);
    g.globalAlpha = 0.45;
    g.drawImage(mapArt(world).canvas, -WORLD_HALF, -WORLD_HALF, WORLD_HALF * 2, WORLD_HALF * 2);
    g.restore();
    g.lineJoin = 'round';
    g.lineCap = 'round';
    if (!free) {
      g.beginPath();
      for (let i = 0; i < pts.length; i += 2) {
        if (i === 0) g.moveTo(sx(i), sy(i));
        else g.lineTo(sx(i), sy(i));
      }
      if (closed) g.closePath();
      for (const [color, width] of [
        ['#07070b', 8],
        ['#36e0ff', 4],
      ] as const) {
        g.strokeStyle = color;
        g.lineWidth = width * dpr;
        g.stroke();
      }
      // Arrowheads along the line, the first one close to the start, show which way round to go.
      let next = 24 * dpr;
      for (let i = 2; i < pts.length; i += 2) {
        const dx = sx(i) - sx(i - 2);
        const dy = sy(i) - sy(i - 2);
        const len = Math.hypot(dx, dy);
        if (!len) continue;
        while (next <= len) {
          g.save();
          g.translate(sx(i - 2) + (dx * next) / len, sy(i - 2) + (dy * next) / len);
          g.rotate(Math.atan2(dy, dx));
          g.beginPath();
          g.moveTo(7 * dpr, 0);
          g.lineTo(-5 * dpr, -6 * dpr);
          g.lineTo(-2 * dpr, 0);
          g.lineTo(-5 * dpr, 6 * dpr);
          g.closePath();
          g.lineWidth = 2.5 * dpr;
          g.strokeStyle = '#07070b';
          g.stroke();
          g.fillStyle = '#f2eee8';
          g.fill();
          g.restore();
          next += 64 * dpr;
        }
        next -= len;
      }
    }
    if (!free && !closed) tag(g, 'FINISH', sx(pts.length - 2), sy(pts.length - 2), dpr, true);
    tag(g, free ? 'START' : closed ? 'START + FINISH' : 'START', sx(0), sy(0), dpr, false);
  }, [world, def]);
  const label = def.type === 'escape' || def.type === 'outlaw' ? 'Start point' : 'Route map with start and finish';
  return <canvas ref={ref} class="route" data-scale={ART_SCALE} aria-label={label} role="img" />;
}

function targetText(def: EventDef, value: number, units: Settings['units']): string {
  const kind = targetKind(def.type);
  if (kind === 'time') return clock(value);
  if (kind === 'speed') return `${speed(value, units)} ${speedUnit(units)}`;
  return num(value);
}

export function PreRace() {
  const { store, actions } = useUi();
  const def = store.prerace.value;
  const save = store.save.value;
  const units = store.settings.value.units;
  const world = store.roads.value;
  if (!def) return <section class="screen" />;
  const type = EVENT_TYPES[def.type];
  const night = save?.timeOfDay !== 'dusk';
  const cash = Math.round(def.cash * (night ? 1 : 1.5));
  const rep = Math.round(def.rep * (night ? store.hud.repMult : 0.5));
  const medal = save?.medals[def.id] ?? 0;
  const facts: Array<[string, string]> = [];
  if (def.laps > 1) facts.push(['Laps', String(def.laps)]);
  if (def.rivals > 0) facts.push([def.rivals === 1 ? 'Rival' : 'Rivals', String(def.rivals)]);
  if (medal) facts.push(['Your best', MEDALS[medal]]);
  return (
    <ScreenFrame name="prerace" eyebrow={`${type.name} · ${DISTRICTS[def.district]}`} title={def.name} scrim="full">
      <div class="brief">
        <div class="brief-text">
          <p class="how">{type.how}</p>
          <p class="blurb">{def.blurb}</p>
          {facts.length > 0 && (
            <dl class="facts">
              {facts.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {def.targets && targetKind(def.type) !== 'none' && (
            <ol class="targets" aria-label="Medal targets">
              {([2, 1, 0] as const).map((i) => (
                <li key={i} class={`m${i + 1}`}>
                  <i aria-hidden="true" />
                  <span>{MEDALS[i + 1]}</span>
                  <b>{targetText(def, def.targets![i], units)}</b>
                </li>
              ))}
            </ol>
          )}
          <dl class="pay">
            <div>
              <dt>Cash, up to</dt>
              <dd>{money(cash)}</dd>
            </div>
            <div>
              <dt>Rep, up to</dt>
              <dd class="rep">{num(rep)}</dd>
            </div>
          </dl>
          <p class="note">
            {night
              ? 'Blindhour: rep stays at risk until you reach a garage.'
              : 'Dusk: more cash, less rep, banked straight away.'}
          </p>
          {def.heat > 0 && (
            <p class="warn">
              <HeatPips level={def.heat} /> Police are already looking for you.
            </p>
          )}
          <div class="actions">
            <Btn kind="go" auto onClick={() => actions.startEvent(def.id)}>
              {def.rivals > 0 ? 'Start race' : 'Start'}
            </Btn>
            <Btn onClick={actions.back}>Not now</Btn>
          </div>
        </div>
        {world && <RoutePreview world={world} def={def} />}
      </div>
    </ScreenFrame>
  );
}

function Medal({ medal }: { medal: 0 | 1 | 2 | 3 }) {
  return (
    <div class={`medal m${medal}`}>
      <svg viewBox="0 0 100 112" aria-hidden="true">
        <path class="medal-outer" d="M50 3L95 29V83L50 109L5 83V29Z" />
        <path class="medal-inner" d="M50 14L85 34V78L50 98L15 78V34Z" />
        {medal > 0 ? (
          <text x="50" y="72" text-anchor="middle">
            {4 - medal}
          </text>
        ) : (
          <path class="medal-x" d="M35 41L65 71M65 41L35 71" />
        )}
      </svg>
      <span>{MEDALS[medal]}</span>
    </div>
  );
}

const ordinal = (n: number): string => {
  const t = n % 100;
  const s = t > 10 && t < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
};

export function Results() {
  const { store, actions } = useUi();
  const r = store.results.value;
  const save = store.save.value;
  const cash = useCountUp(r?.result.cash ?? 0, 450);
  const rep = useCountUp(r?.result.rep ?? 0, 800);
  if (!r) return <section class="screen" />;
  const { result, def } = r;
  let finished = save?.stats.wins ?? 0;
  for (const [k, n] of Object.entries(save?.stats ?? {})) if (k.startsWith('lost:')) finished += n;
  const firstEver = finished === 1;
  const units = store.settings.value.units;
  const racing = result.standings.length > 1;
  // Blindhour rep is not banked yet, so the level bar only moves when it was.
  const banked = !!save && save.rep > r.repBefore;
  const level = save?.level ?? r.levelAfter;
  const floor = repForLevel(level);
  const ceil = repForLevel(level + 1);
  const at = (v: number): number => Math.min(1, Math.max(0, (v - floor) / Math.max(1, ceil - floor)));
  const headline = result.won
    ? racing && result.position === 1
      ? 'You won'
      : racing
        ? `${ordinal(result.position)} place`
        : 'Target beaten'
    : racing
      ? `${ordinal(result.position)} place`
      : 'Not this time';
  return (
    <ScreenFrame name="results" eyebrow={def.name} title={headline} onBack={null} hints={<Hints />}>
      <div class={`results${result.won ? ' won' : ''}`}>
        <div class="results-medal">
          <Medal medal={result.medal} />
          <dl class="facts">
            {result.time > 0 && (
              <div>
                <dt>Time</dt>
                <dd>{clock(result.time)}</dd>
              </div>
            )}
            {result.score > 0 && (
              <div>
                <dt>Score</dt>
                <dd>{targetText(def, result.score, units)}</dd>
              </div>
            )}
            {result.bestLap > 0 && def.laps > 1 && (
              <div>
                <dt>Best lap</dt>
                <dd>{clock(result.bestLap)}</dd>
              </div>
            )}
          </dl>
          {r.newBest && <p class="new-best">New personal best</p>}
        </div>
        <div class="results-pay">
          <p class="payline">
            <span>Cash</span>
            <b>+{money(cash)}</b>
          </p>
          <p class="payline rep">
            <span>{banked || !result.rep ? 'Rep' : 'Rep, unbanked'}</span>
            <b>+{num(rep)}</b>
          </p>
          {!banked && result.rep > 0 && <p class="note">Reach a garage to keep it.</p>}
          {firstEver && <p class="note">Cash buys parts and cars. Rep raises your level and opens new events.</p>}
          {!result.won && (
            <p class="note">
              {racing ? 'Only 1st place moves the story on.' : 'Only a medal moves the story on.'} You can race again
              now or later.
            </p>
          )}
          {banked && (
            <div class="levelbar">
              <span>Level {level}</span>
              <span class="track">
                <i style={{ width: `${at(Math.min(save!.rep, r.repBefore + rep)) * 100}%` }} />
              </span>
              <span>{r.levelAfter > r.levelBefore ? 'Level up' : `${num(ceil - save!.rep)} to go`}</span>
            </div>
          )}
          {r.unlocked.length > 0 && (
            <div class="unlocked">
              <p class="eyebrow">Unlocked</p>
              <p>{r.unlocked.slice(0, 3).join(' · ')}</p>
            </div>
          )}
        </div>
        {racing && (
          <ol class="standings" aria-label="Final standings">
            {result.standings
              .slice()
              .sort((a, b) => a.position - b.position)
              .slice(0, 8)
              .map((s) => (
                <li key={s.agent} class={s.agent === 0 ? 'me' : ''}>
                  <span>{s.position}</span>
                  <b>{s.agent === 0 ? save?.playerName || s.name : s.name}</b>
                  <em>{s.eliminated ? 'Out' : s.finished ? clock(s.time) : '—'}</em>
                </li>
              ))}
          </ol>
        )}
        <div class="actions">
          <Btn kind="go" auto onClick={actions.back}>
            Continue
          </Btn>
          <Btn onClick={actions.restartEvent}>Race again</Btn>
        </div>
      </div>
    </ScreenFrame>
  );
}

export function Outcome({ kind }: { kind: 'busted' | 'escaped' }) {
  const { store, actions } = useUi();
  const o = store.outcome.value;
  const bounty = useCountUp(o?.bounty ?? 0, 500);
  const got = useCountUp(o?.repGained ?? 0, 800);
  const busted = kind === 'busted';
  const first = store.save.value?.stats.busts === 1;
  return (
    <section class={`screen screen-outcome ${kind}${store.settings.value.reduceFlashing ? ' calm' : ''}`}>
      <div class="outcome">
        <p class="eyebrow">{busted ? 'Night Division has you' : 'They lost you'}</p>
        <h1>{busted ? 'Busted' : 'Escaped'}</h1>
        {o && (
          <>
            <HeatPips level={o.heat} />
            <dl class="pay">
              <div>
                <dt>{busted ? 'Bounty on you' : 'Bounty'}</dt>
                <dd>{money(bounty)}</dd>
              </div>
              {busted ? (
                <>
                  <div class="loss">
                    <dt>Fine paid</dt>
                    <dd>−{money(o.fine)}</dd>
                  </div>
                  <div class="loss">
                    <dt>Rep lost</dt>
                    <dd>−{num(o.repLost)}</dd>
                  </div>
                </>
              ) : (
                <div>
                  <dt>Rep earned</dt>
                  <dd class="rep">+{num(got)}</dd>
                </div>
              )}
            </dl>
            <p class="note">
              {busted
                ? `${
                    first ? 'Police arrest you if you stop or get boxed in near them. ' : ''
                  }${o.repLost > 0 ? 'Only unbanked rep is lost.' : 'Your banked rep is safe.'} You restart by a garage.`
                : 'Rep is safe once you reach a garage.'}
            </p>
          </>
        )}
        <div class="actions">
          <Btn kind="go" auto onClick={actions.back}>
            Keep driving
          </Btn>
        </div>
      </div>
      <Hints />
    </section>
  );
}
