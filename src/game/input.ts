/**
 * Keyboard, gamepad and touch -> CarInput + one-shot actions.
 *
 * Menus belong to the UI: it listens for keys in the capture phase and for gamepad `bh-nav` events, and calls
 * preventDefault on what it consumes. Anything it consumed is ignored here.
 *
 * Touch controls are drawn by the UI; this module reads them by attribute:
 *   data-touch="left|right|throttle|brake|handbrake|nitro|slider"  held driving controls (multi-touch)
 *   data-action="pause|map|camera|reset|interact|codex"   one-shot
 *   data-hold="lookback"                                  held action
 */
import type { ReadonlySignal } from '@preact/signals';
import type { Settings } from '../contracts/game';
import type { CarInput } from '../contracts/sim';
import {
  type Action,
  type ActionEvent,
  bindingLabel,
  bindingsFor,
  device,
  type Input,
  layoutMap,
  type PressAction,
  padStyle,
  sticks,
} from '../ui/bindings';

export type { Action, ActionEvent, Input, PressAction };

export type NavKind = 'up' | 'down' | 'left' | 'right' | 'accept' | 'back' | 'prev' | 'next' | 'alt' | 'pause';
/** detail of the `bh-nav` window event sent for gamepad presses. */
export interface NavDetail {
  code: string;
  nav: NavKind | null;
}

const PRESS_ACTIONS: PressAction[] = ['interact', 'camera', 'lookback', 'reset', 'map', 'codex', 'pause'];

const PAD_NAV: Record<string, NavKind> = {
  Pad0: 'accept',
  Pad1: 'back',
  Pad2: 'alt',
  Pad4: 'prev',
  Pad5: 'next',
  Pad9: 'pause',
  Pad12: 'up',
  Pad13: 'down',
  Pad14: 'left',
  Pad15: 'right',
  'Axis0-': 'left',
  'Axis0+': 'right',
  'Axis1-': 'up',
  'Axis1+': 'down',
};

const STICK_DEADZONE = 0.12;
const TRIGGER_DEADZONE = 0.05;
const BUTTONS = 17;
const AXES = 4;
const AUTO_GAS_DELAY = 1.5;
const AXIS_CODES = ['Axis0-', 'Axis0+', 'Axis1-', 'Axis1+', 'Axis2-', 'Axis2+', 'Axis3-', 'Axis3+'];
const PAD_CODES = Array.from({ length: BUTTONS }, (_, i) => `Pad${i}`);

type Touch = 'left' | 'right' | 'throttle' | 'brake' | 'handbrake' | 'nitro' | 'slider';

const clamp1 = (v: number): number => Math.max(-1, Math.min(1, v));

/** Rescaled radial-style deadzone for one axis pair's x component. */
function stickX(x: number, y: number): number {
  const mag = Math.hypot(x, y);
  if (mag <= STICK_DEADZONE) return 0;
  const scaled = Math.min((mag - STICK_DEADZONE) / (1 - STICK_DEADZONE), 1);
  const nx = (x / mag) * scaled;
  // Curve: finer control around centre, full lock still reachable.
  return Math.sign(nx) * Math.abs(nx) ** 1.45;
}

export function createInput(source: Settings | ReadonlySignal<Settings>, el: HTMLElement): Input {
  const settings = (): Settings => ('value' in source ? source.value : source);
  const keys = new Set<string>();
  const listeners = new Set<(e: ActionEvent) => void>();
  const touchCount: Record<Touch, number> = {
    left: 0,
    right: 0,
    throttle: 0,
    brake: 0,
    handbrake: 0,
    nitro: 0,
    slider: 0,
  };
  const pointers = new Map<number, { control: Touch | 'lookback'; el: HTMLElement }>();
  const padValue = new Float32Array(BUTTONS);
  const padDown = new Uint8Array(BUTTONS);
  const axisDown = new Uint8Array(AXIS_CODES.length);
  const repeatAt = new Float64Array(BUTTONS + AXIS_CODES.length);
  let padX = 0;
  let padY = 0;
  let padIndex = -1;
  let sliderX = 0;
  let sliderCentre = 0;
  let sliderHalf = 1;
  let tilt = 0;
  let steer = 0;
  let enabled = true;
  /** Seconds since driving began or resumed, and whether a finger has been on a control since. */
  let since = 0;
  let touched = false;
  let raf = 0;

  const emit = (action: PressAction, down: boolean): void => {
    const e: ActionEvent = { action, down };
    for (const cb of listeners) cb(e);
  };
  const actionFor = (code: string): PressAction | undefined =>
    PRESS_ACTIONS.find((a) => bindingsFor(settings().bindings, a).includes(code));

  // ---------- keyboard ----------
  const typing = (t: EventTarget | null): boolean =>
    t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);

  const isBound = (code: string): boolean => {
    const b = settings().bindings;
    return (
      actionFor(code) !== undefined ||
      bindingsFor(b, 'throttle').includes(code) ||
      bindingsFor(b, 'brake').includes(code) ||
      bindingsFor(b, 'left').includes(code) ||
      bindingsFor(b, 'right').includes(code) ||
      bindingsFor(b, 'handbrake').includes(code) ||
      bindingsFor(b, 'nitro').includes(code)
    );
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || typing(e.target)) return;
    // Leave browser shortcuts (Ctrl+R, Cmd+W...) alone.
    if ((e.ctrlKey && !e.code.startsWith('Control')) || e.metaKey) return;
    if (!isBound(e.code)) return;
    e.preventDefault();
    device.value = 'keyboard';
    keys.add(e.code);
    if (e.repeat) return;
    const a = actionFor(e.code);
    if (a) emit(a, true);
  };
  const onKeyUp = (e: KeyboardEvent): void => {
    if (!keys.delete(e.code)) return;
    if (actionFor(e.code) === 'lookback') emit('lookback', false);
  };

  // ---------- touch ----------
  const press = (id: number, control: Touch | 'lookback', target: HTMLElement): void => {
    pointers.set(id, { control, el: target });
    touched = true;
    target.classList.add('is-down');
    if (control === 'lookback') emit('lookback', true);
    else touchCount[control]++;
  };
  const release = (id: number): void => {
    const p = pointers.get(id);
    if (!p) return;
    pointers.delete(id);
    if (p.control === 'lookback') emit('lookback', false);
    else touchCount[p.control]--;
    if (p.control === 'slider') {
      sliderX = 0;
      p.el.style.setProperty('--v', '0');
    }
    let held = false;
    for (const other of pointers.values()) if (other.el === p.el) held = true;
    if (!held) p.el.classList.remove('is-down');
  };
  const moveSlider = (target: HTMLElement, x: number): void => {
    sliderX = clamp1((x - sliderCentre) / sliderHalf);
    target.style.setProperty('--v', sliderX.toFixed(3));
  };

  const onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') device.value = 'touch';
    if (!(e.target instanceof Element)) return;
    const t = e.target.closest<HTMLElement>('[data-touch],[data-action],[data-hold]');
    if (!t) return;
    e.preventDefault();
    const action = t.dataset.action as PressAction | undefined;
    if (action) {
      emit(action, true);
      return;
    }
    const control = (t.dataset.hold ?? t.dataset.touch) as Touch | 'lookback';
    release(e.pointerId);
    press(e.pointerId, control, t);
    if (control === 'slider') {
      const r = t.getBoundingClientRect();
      sliderCentre = r.left + r.width / 2;
      sliderHalf = Math.max(1, r.width * 0.38);
      moveSlider(t, e.clientX);
    }
    if (settings().touchSteer === 'tilt') askTilt();
  };
  const onPointerMove = (e: PointerEvent): void => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (p.control === 'slider') {
      moveSlider(p.el, e.clientX);
      return;
    }
    // A thumb rocking between the two steer pads (or gas/brake) moves with it.
    if (p.control === 'lookback') return;
    const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-touch]');
    if (!under || under === p.el) return;
    const next = under.dataset.touch as Touch;
    if (next === 'slider') return;
    release(e.pointerId);
    press(e.pointerId, next, under);
  };
  const onPointerUp = (e: PointerEvent): void => release(e.pointerId);
  const onContextMenu = (e: Event): void => {
    if (e.target instanceof Element && e.target.closest('[data-touch],[data-action],[data-hold]')) e.preventDefault();
  };

  // ---------- tilt ----------
  let tiltAsked = false;
  const askTilt = (): void => {
    if (tiltAsked) return;
    tiltAsked = true;
    const D = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
    D?.requestPermission?.().catch(() => {});
  };
  const onTilt = (e: DeviceOrientationEvent): void => {
    if (e.beta === null) return;
    const angle = screen.orientation?.angle ?? 90;
    const deg = angle === 270 ? -e.beta : e.beta;
    tilt = Math.abs(deg) < 2 ? 0 : clamp1((deg - Math.sign(deg) * 2) / 24);
  };

  // ---------- gamepad ----------
  const firePad = (code: string): void => {
    device.value = 'gamepad';
    const ev = new CustomEvent<NavDetail>('bh-nav', {
      cancelable: true,
      detail: { code, nav: PAD_NAV[code] ?? null },
    });
    window.dispatchEvent(ev);
    if (ev.defaultPrevented) return;
    const a = actionFor(code);
    if (a) emit(a, true);
  };

  /** Edge detection with auto-repeat for menu directions. */
  const edge = (slot: number, was: number, down: boolean, code: string, now: number): void => {
    const dir = PAD_NAV[code];
    const repeats = dir === 'up' || dir === 'down' || dir === 'left' || dir === 'right';
    if (down && !was) {
      repeatAt[slot] = now + 420;
      firePad(code);
    } else if (down && repeats && now >= repeatAt[slot]) {
      repeatAt[slot] = now + 130;
      // Repeats only drive menus, never driving actions.
      window.dispatchEvent(new CustomEvent<NavDetail>('bh-nav', { cancelable: true, detail: { code, nav: dir } }));
    } else if (!down && was && actionFor(code) === 'lookback') {
      emit('lookback', false);
    }
  };

  const poll = (now: number): void => {
    raf = requestAnimationFrame(poll);
    if (!navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    let pad: Gamepad | null = null;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p?.connected) {
        pad = p;
        break;
      }
    }
    if (!pad) {
      if (padIndex >= 0) {
        padIndex = -1;
        padValue.fill(0);
        padDown.fill(0);
        axisDown.fill(0);
        padX = padY = sticks.lx = sticks.ly = sticks.rx = sticks.ry = 0;
        if (device.value === 'gamepad') device.value = 'keyboard';
      }
      return;
    }
    if (pad.index !== padIndex) {
      padIndex = pad.index;
      padStyle.value = /054c|dualsense|dualshock|playstation/i.test(pad.id) ? 'ps' : 'xbox';
    }
    for (let i = 0; i < BUTTONS; i++) {
      const b = pad.buttons[i];
      const v = b ? b.value : 0;
      padValue[i] = v;
      const down = b?.pressed === true && (i === 6 || i === 7 ? v > 0.35 : true);
      const was = padDown[i] ?? 0;
      padDown[i] = down ? 1 : 0;
      edge(i, was, down, PAD_CODES[i] as string, now);
    }
    padX = pad.axes[0] ?? 0;
    padY = pad.axes[1] ?? 0;
    sticks.lx = Math.abs(padX) > 0.18 ? padX : 0;
    sticks.ly = Math.abs(padY) > 0.18 ? padY : 0;
    sticks.rx = Math.abs(pad.axes[2] ?? 0) > 0.18 ? (pad.axes[2] as number) : 0;
    sticks.ry = Math.abs(pad.axes[3] ?? 0) > 0.18 ? (pad.axes[3] as number) : 0;
    for (let i = 0; i < AXES * 2; i++) {
      const v = (pad.axes[i >> 1] ?? 0) * (i & 1 ? 1 : -1);
      const was = axisDown[i] ?? 0;
      const down = v > (was ? 0.4 : 0.6);
      axisDown[i] = down ? 1 : 0;
      edge(BUTTONS + i, was, down, AXIS_CODES[i] as string, now);
    }
  };

  // ---------- sampling ----------
  const held = (action: Action): number => {
    const list = bindingsFor(settings().bindings, action);
    let v = 0;
    for (let i = 0; i < list.length; i++) {
      const code = list[i] as string;
      if (code.charCodeAt(0) === 80 /* P */ && code.startsWith('Pad')) {
        const b = +code.slice(3);
        const raw = padValue[b] ?? 0;
        const dz = raw > TRIGGER_DEADZONE ? (raw - TRIGGER_DEADZONE) / (1 - TRIGGER_DEADZONE) : 0;
        if (dz > v) v = dz;
      } else if (code.startsWith('Axis')) {
        // Left-stick steering is handled as a true analog axis below.
        if (code.startsWith('Axis0') && (action === 'left' || action === 'right')) continue;
        if (axisDown[AXIS_CODES.indexOf(code)]) v = 1;
      } else if (keys.has(code)) {
        v = 1;
      }
    }
    return v;
  };

  const read = (dt: number, out: CarInput): void => {
    if (!enabled) {
      out.throttle = out.brake = out.steer = 0;
      out.handbrake = out.nitro = false;
      return;
    }
    const s = settings();
    let throttle = Math.max(held('throttle'), touchCount.throttle > 0 ? 1 : 0);
    const brake = Math.max(held('brake'), touchCount.brake > 0 ? 1 : 0);
    // Automatic gas waits a moment after a cutscene, menu or resume, unless a thumb is already there.
    since += dt;
    if (device.value === 'touch' && s.autoThrottle)
      throttle = brake === 0 && (touched || since > AUTO_GAS_DELAY) ? 1 : 0;
    out.throttle = throttle;
    out.brake = brake;
    out.handbrake = held('handbrake') > 0.5 || touchCount.handbrake > 0;
    out.nitro = held('nitro') > 0.5 || touchCount.nitro > 0;

    const digital = clamp1(
      held('right') - held('left') + (touchCount.right > 0 ? 1 : 0) - (touchCount.left > 0 ? 1 : 0),
    );
    // The pad stick only counts when left/right are still bound to it.
    let analog = bindingsFor(s.bindings, 'right').includes('Axis0+') ? stickX(padX, padY) : 0;
    if (touchCount.slider > 0) analog = sliderX;
    else if (device.value === 'touch' && s.touchSteer === 'tilt') analog = tilt;

    if (digital === 0 && analog !== 0) {
      // Analog: nearly direct, just enough smoothing to hide sensor jitter.
      steer += (analog - steer) * (1 - Math.exp(-22 * dt));
    } else {
      // Digital: ramp in, snap back faster, counter-steer fastest.
      const rate = digital === 0 ? 7.5 : digital * steer < 0 ? 11 : 3.4 + 2.2 * (1 - Math.abs(steer));
      const diff = digital - steer;
      const step = rate * dt;
      steer = Math.abs(diff) <= step ? digital : steer + Math.sign(diff) * step;
    }
    out.steer = clamp1(steer);
  };

  const drop = (): void => {
    // A held look-back must be let go too, or the camera stays looking back after a pause or tab switch.
    for (const code of keys) if (actionFor(code) === 'lookback') emit('lookback', false);
    keys.clear();
    for (const id of [...pointers.keys()]) release(id);
    steer = 0;
  };
  const onHidden = (): void => {
    if (document.hidden) drop();
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', drop);
  document.addEventListener('visibilitychange', onHidden);
  el.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  el.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('deviceorientation', onTilt);
  raf = requestAnimationFrame(poll);
  const kb = (navigator as unknown as { keyboard?: { getLayoutMap(): Promise<ReadonlyMap<string, string>> } }).keyboard;
  kb?.getLayoutMap()
    .then((m) => {
      layoutMap.value = m;
    })
    .catch(() => {});

  return {
    read,
    onAction(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    last: device,
    label: (action) => bindingLabel(settings().bindings, action, device.value),
    rumble(strength, ms) {
      if (!settings().vibration || strength <= 0) return;
      if (device.value === 'gamepad' && padIndex >= 0) {
        const m = Math.min(1, strength);
        navigator
          .getGamepads()
          [padIndex]?.vibrationActuator?.playEffect('dual-rumble', {
            duration: ms,
            strongMagnitude: m,
            weakMagnitude: m * 0.6,
          })
          .catch(() => {});
      } else if (device.value === 'touch' && strength > 0.25) {
        navigator.vibrate?.(Math.round(ms * Math.min(1, strength)));
      }
    },
    setEnabled(on) {
      if (enabled === on) return;
      enabled = on;
      if (!on) drop();
      since = 0;
      // Fingers still on a control carry over a resume.
      touched = pointers.size > 0;
    },
    dispose() {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', drop);
      document.removeEventListener('visibilitychange', onHidden);
      el.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      el.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('deviceorientation', onTilt);
      listeners.clear();
    },
  };
}
