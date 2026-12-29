/** Shared menu building blocks. */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { useUi } from './ctx';
import { CodeGlyph } from './glyph';
import { sound } from './nav';

export function Btn({
  children,
  onClick,
  kind = 'line',
  auto,
  disabled,
  id,
  back,
  class: cls,
  label,
}: {
  children: ComponentChildren;
  onClick?: () => void;
  kind?: 'go' | 'line' | 'item' | 'ghost' | 'danger';
  auto?: boolean;
  disabled?: boolean;
  /** Focus memory key. */
  id?: string;
  back?: boolean;
  class?: string;
  label?: string;
}) {
  return (
    <button
      type="button"
      class={`btn btn-${kind}${cls ? ` ${cls}` : ''}`}
      data-nav=""
      data-autofocus={auto ? '' : undefined}
      data-back={back ? '' : undefined}
      data-key={id}
      disabled={disabled}
      aria-label={label}
      onClick={() => {
        sound(back ? 'back' : 'select');
        onClick?.();
      }}
    >
      <span>{children}</span>
    </button>
  );
}

export function Hints({
  extra,
  tabs,
  back = true,
}: {
  extra?: Array<[pad: string, key: string, text: string]>;
  tabs?: boolean;
  back?: boolean;
}) {
  const { store } = useUi();
  const dev = store.inputKind.value;
  if (dev === 'touch') return null;
  const pad = dev === 'gamepad';
  return (
    <footer class="hints" aria-hidden="true">
      <span>
        <CodeGlyph code={pad ? 'Pad0' : 'Enter'} /> Select
      </span>
      {back && (
        <span>
          <CodeGlyph code={pad ? 'Pad1' : 'Escape'} /> Back
        </span>
      )}
      {tabs && (
        <span>
          <CodeGlyph code={pad ? 'Pad4' : 'KeyQ'} />
          <CodeGlyph code={pad ? 'Pad5' : 'KeyE'} /> Switch tab
        </span>
      )}
      {extra?.map(([p, k, text]) => (
        <span key={text}>
          <CodeGlyph code={pad ? p : k} /> {text}
        </span>
      ))}
    </footer>
  );
}

export function ScreenFrame({
  name,
  eyebrow,
  title,
  onBack,
  right,
  hints,
  scrim = 'full',
  children,
}: {
  name: string;
  eyebrow?: string;
  title: ComponentChildren;
  onBack?: (() => void) | null;
  right?: ComponentChildren;
  hints?: ComponentChildren;
  scrim?: 'full' | 'left' | 'clear';
  children: ComponentChildren;
}) {
  const { actions } = useUi();
  return (
    <section class={`screen screen-${name} scrim-${scrim}`}>
      <header class="head">
        {onBack !== null && (
          <button
            type="button"
            class="back"
            data-nav=""
            data-back=""
            aria-label="Back"
            onClick={() => {
              sound('back');
              (onBack ?? actions.back)();
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M15 4L7 12l8 8" />
            </svg>
          </button>
        )}
        <div class="head-text">
          {eyebrow && <p class="eyebrow">{eyebrow}</p>}
          <h1>{title}</h1>
        </div>
        {right && <div class="head-right">{right}</div>}
      </header>
      <div class="body">{children}</div>
      {hints === undefined ? <Hints /> : hints}
    </section>
  );
}

export interface TabDef<T extends string> {
  id: T;
  label: string;
  badge?: number;
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: TabDef<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div class="tabs" role="tablist" aria-label={label} data-tabs="">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={t.id === value ? 'true' : 'false'}
          class="tab"
          data-nav=""
          data-key={`tab-${t.id}`}
          onClick={() => {
            sound('select');
            onChange(t.id);
          }}
        >
          {t.label}
          {!!t.badge && <i class="badge">{t.badge}</i>}
        </button>
      ))}
    </div>
  );
}

/** Left/right from keys or pad arrive as `bh-step` on the focused row. */
function useStep(fn: (dir: number) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const on = (e: Event): void => latest.current((e as CustomEvent<number>).detail);
    el.addEventListener('bh-step', on);
    return () => el.removeEventListener('bh-step', on);
  }, []);
  return ref;
}

export function Choice<T>({
  label,
  help,
  value,
  options,
  onChange,
  id,
  auto,
}: {
  label: string;
  help?: ComponentChildren;
  value: T;
  options: Array<{ value: NoInfer<T>; label: string }>;
  onChange: (v: T) => void;
  id?: string;
  auto?: boolean;
}) {
  const at = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const step = (dir: number): void => {
    const next = options[(at + dir + options.length) % options.length];
    if (next) onChange(next.value);
  };
  const ref = useStep(step);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: ui/nav turns keys into clicks and bh-step
    <div
      ref={ref}
      class="row row-choice"
      data-nav="step"
      data-key={id}
      data-autofocus={auto ? '' : undefined}
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuetext={options[at]?.label}
      aria-valuenow={at}
      onClick={() => step(1)}
    >
      <div class="row-label">
        <b>{label}</b>
        {help && <small>{help}</small>}
      </div>
      <div class="stepper">
        <button
          type="button"
          tabIndex={-1}
          aria-label={`${label}: previous`}
          onClick={(e) => {
            e.stopPropagation();
            step(-1);
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 4L7 12l8 8" />
          </svg>
        </button>
        <span>{options[at]?.label}</span>
        <button
          type="button"
          tabIndex={-1}
          aria-label={`${label}: next`}
          onClick={(e) => {
            e.stopPropagation();
            step(1);
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 4l8 8-8 8" />
          </svg>
        </button>
      </div>
    </div>
  );
}

export function Slider({
  label,
  help,
  value,
  min = 0,
  max = 1,
  step = 0.1,
  format = (v) => `${Math.round(v * 100)}%`,
  onChange,
  id,
}: {
  label: string;
  help?: ComponentChildren;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
  id?: string;
}) {
  const set = (v: number): void => {
    const snapped = Math.round(v / step) * step;
    const next = Math.min(max, Math.max(min, Number(snapped.toFixed(3))));
    if (next !== value) onChange(next);
  };
  const ref = useStep((dir) => set(value + dir * step));
  const drag = (e: PointerEvent): void => {
    const el = e.currentTarget as HTMLElement;
    const r = el.getBoundingClientRect();
    set(min + ((e.clientX - r.left) / r.width) * (max - min));
  };
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div
      ref={ref}
      class="row row-slider"
      data-nav="step"
      data-key={id}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={format(value)}
    >
      <div class="row-label">
        <b>{label}</b>
        {help && <small>{help}</small>}
      </div>
      <div class="slider">
        <div
          class="track"
          onPointerDown={(e) => {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            drag(e);
          }}
          onPointerMove={(e) => {
            if (e.buttons) drag(e);
          }}
        >
          <i style={{ width: `${pct}%` }} />
          <s style={{ left: `${pct}%` }} />
        </div>
        <span>{format(value)}</span>
      </div>
    </div>
  );
}

export function Toggle({
  label,
  help,
  value,
  onChange,
  id,
}: {
  label: string;
  help?: ComponentChildren;
  value: boolean;
  onChange: (v: boolean) => void;
  id?: string;
}) {
  return (
    <Choice
      label={label}
      help={help}
      id={id}
      value={value}
      options={[
        { value: false, label: 'Off' },
        { value: true, label: 'On' },
      ]}
      onChange={onChange}
    />
  );
}

export function Confirm({
  title,
  body,
  yes,
  no,
  onYes,
  onNo,
  danger,
}: {
  title: string;
  body: ComponentChildren;
  yes: string;
  no: string;
  onYes: () => void;
  onNo: () => void;
  danger?: boolean;
}) {
  const { setBack } = useUi();
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    setBack(onNo);
    return () => {
      setBack(null);
      requestAnimationFrame(() => before?.focus());
    };
  }, []);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
  }, []);
  return (
    <div class="modal" data-scope="" ref={box}>
      <div class="modal-box" role="alertdialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <p>{body}</p>
        <div class="actions">
          <Btn kind={danger ? 'danger' : 'go'} onClick={onYes}>
            {yes}
          </Btn>
          <Btn auto onClick={onNo}>
            {no}
          </Btn>
        </div>
      </div>
    </div>
  );
}

/** Stat bar; `next` draws what a purchase would add or take away. */
export function StatBar({
  label,
  value,
  next,
  text,
  nextText,
}: {
  label: string;
  value: number;
  next?: number;
  text?: string;
  nextText?: string;
}) {
  const up = next !== undefined && next > value + 0.001;
  const down = next !== undefined && next < value - 0.001;
  return (
    <div class={`stat${up ? ' up' : ''}${down ? ' down' : ''}`}>
      <span class="stat-label">{label}</span>
      <span class="stat-track">
        <i style={{ width: `${Math.min(value, next ?? value) * 100}%` }} />
        {(up || down) && (
          <em style={{ left: `${Math.min(value, next) * 100}%`, width: `${Math.abs(next - value) * 100}%` }} />
        )}
      </span>
      <span class="stat-value">
        {text}
        {(up || down) && nextText ? <b> {nextText}</b> : null}
      </span>
    </div>
  );
}
