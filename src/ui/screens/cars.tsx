/** Garage (upgrades and looks) and the dealership. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { CARS, carById, defaultLook, tunedSpec, upgradePrice } from '../../content/cars';
import {
  type CarDef,
  type CarLook,
  MAX_UPGRADE,
  type OwnedCar,
  UPGRADE_SLOTS,
  type UpgradeSlot,
} from '../../contracts/game';
import type { CarSpec } from '../../contracts/sim';
import { sticks } from '../bindings';
import { UPGRADES } from '../copy';
import { useUi } from '../ctx';
import { hex, money, num, speed, speedUnit } from '../format';
import { Btn, Choice, Confirm, Hints, ScreenFrame, Slider, StatBar, Tabs } from '../parts';
import { Wallet } from './menu';

// ---------------------------------------------------------------- stats

const STATS: Array<{ label: string; get: (s: CarSpec) => number }> = [
  { label: 'Top speed', get: (s) => s.topSpeed },
  { label: 'Acceleration', get: (s) => s.accel },
  { label: 'Braking', get: (s) => s.brake },
  { label: 'Grip', get: (s) => s.grip },
  { label: 'Handling', get: (s) => s.handling },
  { label: 'Nitro', get: (s) => s.nitroPower * s.nitroTank },
];

const MAXED: Record<UpgradeSlot, number> = { engine: 4, tyres: 4, brakes: 4, chassis: 4, nitro: 4 };
let ceiling: number[] | null = null;
const fraction = (i: number, spec: CarSpec): number => {
  ceiling ??= STATS.map((s) => Math.max(...CARS.map((c) => s.get(tunedSpec(c, MAXED)))));
  return Math.min(1, STATS[i]!.get(spec) / ceiling[i]!);
};

function Stats({ spec, next, units }: { spec: CarSpec; next?: CarSpec | undefined; units: 'kmh' | 'mph' }) {
  return (
    <div class="stats">
      {STATS.map((s, i) => (
        <StatBar
          key={s.label}
          label={s.label}
          value={fraction(i, spec)}
          {...(next ? { next: fraction(i, next) } : {})}
          text={i === 0 ? `${speed(spec.topSpeed * 3.6, units)} ${speedUnit(units)}` : ''}
          {...(i === 0 && next ? { nextText: `→ ${speed(next.topSpeed * 3.6, units)}` } : {})}
        />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- the car on stage

/** Drag, pinch, scroll or right stick to walk around the car. */
function Stage() {
  const { store } = useUi();
  const o = store.orbit;
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number): void => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      o.yaw += sticks.rx * 2.4 * dt;
      o.pitch = Math.min(0.7, Math.max(0, o.pitch + sticks.ry * 1.2 * dt));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const zoom = (k: number): void => {
    o.zoom = Math.min(1.6, Math.max(0.65, o.zoom * k));
  };
  const up = (e: PointerEvent): void => {
    pointers.current.delete(e.pointerId);
  };
  return (
    <div
      class="stage"
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }}
      onPointerMove={(e) => {
        const p = pointers.current.get(e.pointerId);
        if (!p) return;
        if (pointers.current.size === 1) {
          o.yaw -= (e.clientX - p.x) * 0.008;
          o.pitch = Math.min(0.7, Math.max(0, o.pitch + (e.clientY - p.y) * 0.004));
        } else {
          let other = p;
          for (const [id, q] of pointers.current) if (id !== e.pointerId) other = q;
          const before = Math.hypot(p.x - other.x, p.y - other.y);
          const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
          if (before > 10) zoom(before / Math.max(10, after));
        }
        p.x = e.clientX;
        p.y = e.clientY;
      }}
      onPointerUp={up}
      onPointerCancel={up}
      onWheel={(e) => zoom(e.deltaY > 0 ? 1.08 : 0.92)}
    >
      <p class="stage-hint">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 12a8 4 0 1 0 8-4M12 8L9 5M12 8L9 11" />
        </svg>
        Drag to look around
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- garage

const PAINTS = [
  0xf2f0ec, 0xc9ccd4, 0x6d7280, 0x22242b, 0x0c0c0e, 0xc8102e, 0xff2d3f, 0xff6a1f, 0xffb057, 0xffd400, 0x8ad13f,
  0x0f7a4a, 0x0d8c8c, 0x36e0ff, 0x1f6feb, 0x16265c, 0x2a1650, 0x8b3dd6, 0xff4fa3, 0x7a3b1d,
];
const PAINT_NAMES = [
  'Chalk',
  'Silver',
  'Gunmetal',
  'Graphite',
  'Black',
  'Crimson',
  'Signal red',
  'Ember',
  'Sodium',
  'Taxi yellow',
  'Lime',
  'Harbor green',
  'Teal',
  'Cyan',
  'Cobalt',
  'Navy',
  'Midnight violet',
  'Violet',
  'Neon pink',
  'Rust',
];
const GLOWS = [0, 0x36e0ff, 0x1f6feb, 0x8b3dd6, 0xff4fa3, 0xff2d3f, 0xffb057, 0x8ad13f, 0xf2f0ec];
const FINISHES: CarLook['finish'][] = ['gloss', 'metallic', 'matte', 'pearl', 'chrome'];
export const LIVERIES = [
  'Clean',
  'Twin stripes',
  'Side swoosh',
  'Two-tone',
  'Flames',
  'Tail slashes',
  'Broken checks',
  'Door panels',
  'Data bars',
];
const RIMS = ['Style 1', 'Style 2', 'Style 3', 'Style 4'];
const SPOILERS = ['None', 'Lip', 'Ducktail', 'Big wing'];
const KITS = ['Stock', 'Street', 'Wide'];

const cap = (s: string): string => s[0]!.toUpperCase() + s.slice(1);
const list = (names: string[]) => names.map((label, value) => ({ value, label }));

type Tab = 'cars' | 'upgrades' | 'paint' | 'livery' | 'wheels' | 'body' | 'glow' | 'plate';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'upgrades', label: 'Upgrades' },
  { id: 'cars', label: 'My cars' },
  { id: 'paint', label: 'Paint' },
  { id: 'livery', label: 'Livery' },
  { id: 'wheels', label: 'Wheels' },
  { id: 'body', label: 'Body' },
  { id: 'glow', label: 'Glow' },
  { id: 'plate', label: 'Plate' },
];

function Swatches({
  label,
  colors,
  names,
  value,
  field,
}: {
  label: string;
  colors: number[];
  names?: string[];
  value: number;
  field: 'paint' | 'accent' | 'rimColor' | 'underglow';
}) {
  const { actions } = useUi();
  return (
    <fieldset class="swatches">
      <legend class="eyebrow">{label}</legend>
      {colors.map((c, i) => (
        <button
          type="button"
          key={c}
          class={`swatch${c === 0 && field === 'underglow' ? ' off' : ''}`}
          data-nav=""
          data-key={`${field}-${c}`}
          aria-label={`${label}: ${field === 'underglow' && c === 0 ? 'off' : (names?.[i] ?? hex(c))}`}
          aria-pressed={c === value}
          style={{ '--c': hex(c) }}
          onFocus={() => actions.setLook({ [field]: c }, false)}
          onClick={() => actions.setLook({ [field]: c }, true)}
        />
      ))}
    </fieldset>
  );
}

function Upgrades({ owned, def }: { owned: OwnedCar; def: CarDef }) {
  const { store, actions } = useUi();
  const save = store.save.value!;
  const [slot, setSlot] = useState<UpgradeSlot>('engine');
  const spec = tunedSpec(def, owned.upgrades);
  const level = owned.upgrades[slot];
  const next = level < MAX_UPGRADE ? tunedSpec(def, { ...owned.upgrades, [slot]: level + 1 }) : undefined;
  return (
    <div class="upgrades">
      <div class="slots">
        {UPGRADE_SLOTS.map((s, i) => {
          const have = owned.upgrades[s];
          const price = have < MAX_UPGRADE ? upgradePrice(def, s, have + 1) : 0;
          const poor = price > save.cash;
          return (
            <button
              type="button"
              key={s}
              class={`slot${slot === s ? ' sel' : ''}`}
              data-nav=""
              data-key={`slot-${s}`}
              data-autofocus={i === 0 ? '' : undefined}
              aria-label={`${UPGRADES[s].name}, level ${have} of ${MAX_UPGRADE}${price ? `, upgrade for ${money(price)}` : ''}`}
              onFocus={() => setSlot(s)}
              onClick={(e) => {
                // A tap or click only chooses (the Buy button spends). Enter and pad confirm, which
                // arrive as synthetic clicks, buy the focused part.
                if (slot !== s) setSlot(s);
                else if (price && e.detail === 0) actions.buyUpgrade(s);
              }}
            >
              <b>{UPGRADES[s].name}</b>
              <span class="pips" aria-hidden="true">
                {Array.from({ length: MAX_UPGRADE }, (_, n) => (
                  <i key={n} class={n < have ? 'on' : ''} />
                ))}
              </span>
              <span class={`price${poor ? ' poor' : ''}`}>{price ? money(price) : 'Maxed'}</span>
            </button>
          );
        })}
      </div>
      <div class="slot-detail">
        <p>{UPGRADES[slot].what}</p>
        <Stats spec={spec} next={next} units={store.settings.value.units} />
        {next && (
          <Btn
            kind="go"
            disabled={upgradePrice(def, slot, level + 1) > save.cash}
            onClick={() => actions.buyUpgrade(slot)}
          >
            {upgradePrice(def, slot, level + 1) > save.cash
              ? `Need ${money(upgradePrice(def, slot, level + 1) - save.cash)} more`
              : `Buy ${UPGRADES[slot].name} ${level + 1}`}
          </Btn>
        )}
      </div>
    </div>
  );
}

function Plate({ look }: { look: CarLook }) {
  const { actions } = useUi();
  const [text, setText] = useState(look.plate);
  return (
    <div class="plate">
      <label class="field">
        <span class="eyebrow">Number plate</span>
        <input
          type="text"
          data-nav="text"
          maxLength={8}
          value={text}
          spellcheck={false}
          autocomplete="off"
          onInput={(e) => {
            const v = (e.currentTarget as HTMLInputElement).value.toUpperCase().replace(/[^A-Z0-9 -]/g, '');
            setText(v);
            actions.setLook({ plate: v }, false);
          }}
        />
      </label>
      <p class="plate-view" aria-hidden="true">
        <small>Port Solace</small>
        {text || ' '}
      </p>
      <Btn kind="go" onClick={() => actions.setLook({ plate: text.trim() }, true)}>
        Fit plate
      </Btn>
    </div>
  );
}

export function Garage({ banked }: { banked: number }) {
  const { store, actions } = useUi();
  const save = store.save.value;
  const [tab, setTab] = useState<Tab>('upgrades');
  // Unconfirmed previews are dropped when leaving a tab.
  useEffect(() => () => actions.setLook({}, false), [tab]);
  if (!save) return <section class="screen" />;
  const owned = save.cars[save.activeCar]!;
  const def = carById(owned.carId);
  const look = owned.look;
  const set = (patch: Partial<CarLook>): void => actions.setLook(patch, true);
  return (
    <ScreenFrame
      name="garage"
      eyebrow={`Garage · Class ${def.cls}`}
      title={`${def.make} ${def.model}`}
      scrim="left"
      right={<Wallet />}
      hints={<Hints tabs />}
    >
      <div class="garage">
        <div class="side">
          <Tabs tabs={TABS} value={tab} onChange={setTab} label="Garage sections" />
          <div class="scroll panel" key={tab}>
            {tab === 'upgrades' && <p class="note howto">Spend cash on parts to make your car faster.</p>}
            {tab === 'upgrades' && <Upgrades owned={owned} def={def} />}
            {tab === 'cars' && (
              <div class="carlist">
                {save.cars.map((c, i) => {
                  const d = carById(c.carId);
                  return (
                    <button
                      type="button"
                      key={c.carId}
                      class="carrow"
                      data-nav=""
                      data-key={`car-${c.carId}`}
                      aria-pressed={i === save.activeCar}
                      onClick={() => actions.selectCar(i)}
                    >
                      <i class={`cls cls-${d.cls}`}>{d.cls}</i>
                      <span>
                        <b>
                          {d.make} {d.model}
                        </b>
                        <small>{i === save.activeCar ? 'Driving now' : 'In the garage'}</small>
                      </span>
                    </button>
                  );
                })}
                <p class="note">Visit a dealership on the map to buy more.</p>
              </div>
            )}
            {tab === 'paint' && (
              <>
                <Swatches label="Paint" colors={PAINTS} names={PAINT_NAMES} value={look.paint} field="paint" />
                <Choice
                  label="Finish"
                  value={look.finish}
                  options={FINISHES.map((f) => ({ value: f, label: cap(f) }))}
                  onChange={(finish) => set({ finish })}
                />
              </>
            )}
            {tab === 'livery' && (
              <>
                <Choice
                  label="Design"
                  value={look.livery}
                  options={list(LIVERIES)}
                  onChange={(livery) => set({ livery })}
                />
                <Swatches label="Design color" colors={PAINTS} names={PAINT_NAMES} value={look.accent} field="accent" />
              </>
            )}
            {tab === 'wheels' && (
              <>
                <Choice label="Rims" value={look.rims} options={list(RIMS)} onChange={(rims) => set({ rims })} />
                <Swatches
                  label="Rim color"
                  colors={PAINTS}
                  names={PAINT_NAMES}
                  value={look.rimColor}
                  field="rimColor"
                />
              </>
            )}
            {tab === 'body' && (
              <>
                <Choice
                  label="Spoiler"
                  value={look.spoiler}
                  options={list(SPOILERS)}
                  onChange={(spoiler) => set({ spoiler })}
                />
                <Choice label="Body kit" value={look.kit} options={list(KITS)} onChange={(kit) => set({ kit })} />
                <p class="note">Looks only. Nothing here changes how the car drives.</p>
              </>
            )}
            {tab === 'glow' && (
              <>
                <Swatches label="Underglow" colors={GLOWS} value={look.underglow} field="underglow" />
                <Slider label="Window tint" value={look.tint} onChange={(tint) => set({ tint })} />
              </>
            )}
            {tab === 'plate' && <Plate look={look} />}
          </div>
          <div class="side-foot">
            <Btn onClick={actions.back}>Drive out</Btn>
            <Btn onClick={() => actions.setTime(save.timeOfDay === 'dusk' ? 'blindhour' : 'dusk')}>
              {save.timeOfDay === 'dusk' ? 'Wait for the Blindhour' : 'Wait for dusk'}
            </Btn>
          </div>
        </div>
        <Stage />
      </div>
      {banked > 0 && <Banked amount={banked} />}
    </ScreenFrame>
  );
}

/** The night's rep going into the safe. */
function Banked({ amount }: { amount: number }) {
  return (
    <div class="banked" role="status">
      <p class="eyebrow">Safe in the garage</p>
      <b>+{num(amount)}</b>
      <span>Rep banked. Police can't take it now.</span>
    </div>
  );
}

// ---------------------------------------------------------------- dealer

export function Dealer() {
  const { store, actions } = useUi();
  const save = store.save.value;
  const stock = CARS.filter((c) => !c.storyOnly).sort((a, b) => a.price - b.price);
  const active = save?.cars[save.activeCar];
  const [id, setId] = useState(() => stock.find((c) => !save?.cars.some((o) => o.carId === c.id))?.id ?? stock[0]!.id);
  const [ask, setAsk] = useState(false);
  const def = carById(id);
  useEffect(() => {
    const owned = store.save.value?.cars.find((c) => c.carId === id);
    store.preview.value = { carId: id, look: owned?.look ?? defaultLook(carById(id)) };
  }, [id]);
  if (!save || !active) return <section class="screen" />;
  const index = save.cars.findIndex((c) => c.carId === id);
  const locked = save.level < def.unlockLevel;
  const short = def.price - save.cash;
  const mine = carById(active.carId);
  return (
    <ScreenFrame name="dealer" eyebrow="Dealership" title="Cars for sale" scrim="left" right={<Wallet />}>
      <div class="dealer">
        <div class="scroll stock">
          {stock.map((c) => {
            const owned = save.cars.some((o) => o.carId === c.id);
            const lock = save.level < c.unlockLevel;
            return (
              <button
                type="button"
                key={c.id}
                class={`carrow${lock ? ' locked' : ''}`}
                data-nav=""
                data-key={`dealer-${c.id}`}
                data-autofocus={c.id === id ? '' : undefined}
                aria-pressed={c.id === id}
                onFocus={() => setId(c.id)}
                onClick={() => setId(c.id)}
              >
                <i class={`cls cls-${c.cls}`}>{c.cls}</i>
                <span>
                  <b>
                    {c.make} {c.model}
                  </b>
                  <small>{owned ? 'Owned' : lock ? `Level ${c.unlockLevel}` : money(c.price)}</small>
                </span>
              </button>
            );
          })}
        </div>
        <Stage />
        <div class="scroll spec">
          <h2>
            {def.make} {def.model}
          </h2>
          <p class="blurb">{def.blurb}</p>
          <p class="eyebrow">
            Compared with your {mine.make} {mine.model}
          </p>
          <Stats
            spec={tunedSpec(mine, active.upgrades)}
            next={tunedSpec(def, save.cars[index]?.upgrades ?? {})}
            units={store.settings.value.units}
          />
          {index >= 0 ? (
            <Btn kind="go" disabled={index === save.activeCar} onClick={() => actions.selectCar(index)}>
              {index === save.activeCar ? 'You are driving it' : 'Drive this one'}
            </Btn>
          ) : (
            <Btn kind="go" disabled={locked || short > 0} onClick={() => setAsk(true)}>
              {locked
                ? `Unlocks at level ${def.unlockLevel}`
                : short > 0
                  ? `Need ${money(short)} more`
                  : `Buy for ${money(def.price)}`}
            </Btn>
          )}
        </div>
      </div>
      {ask && (
        <Confirm
          title={`Buy the ${def.make} ${def.model}?`}
          body={`${money(def.price)} from your ${money(save.cash)}. It becomes the car you drive.`}
          yes="Buy it"
          no="Not yet"
          onYes={() => {
            actions.buyCar(id);
            setAsk(false);
          }}
          onNo={() => setAsk(false)}
        />
      )}
    </ScreenFrame>
  );
}
