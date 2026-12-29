/** Actions, default bindings, device tracking and the Input interface. Shared by ui and game/input. */
import { type Signal, signal } from '@preact/signals';
import type { CarInput } from '../contracts/sim';

export type Action =
  | 'throttle'
  | 'brake'
  | 'left'
  | 'right'
  | 'handbrake'
  | 'nitro'
  | 'interact'
  | 'camera'
  | 'lookback'
  | 'reset'
  | 'map'
  | 'codex'
  | 'pause';

export type Device = 'keyboard' | 'gamepad' | 'touch';

/** Actions that fire once on press (the rest are held and sampled by read()). */
export type PressAction = 'interact' | 'camera' | 'lookback' | 'reset' | 'map' | 'codex' | 'pause';

export interface ActionEvent {
  action: PressAction;
  /** false only for held actions (lookback) being released. */
  down: boolean;
}

export interface Input {
  /** Sample the driving controls into `out`. No allocations. */
  read(dt: number, out: CarInput): void;
  onAction(cb: (e: ActionEvent) => void): () => void;
  /** Which device was used last (same signal as UiStore.inputKind). */
  last: Signal<Device>;
  /** Human label of the binding for the current device, e.g. "Shift", "RT". */
  label(action: Action): string;
  /** strength 0..1, duration in ms. No-op when vibration is off. */
  rumble(strength: number, ms: number): void;
  /** When false, read() returns neutral input and held state is dropped. */
  setEnabled(on: boolean): void;
  dispose(): void;
}

export const ACTIONS: Action[] = [
  'throttle',
  'brake',
  'left',
  'right',
  'handbrake',
  'nitro',
  'interact',
  'camera',
  'lookback',
  'reset',
  'map',
  'codex',
  'pause',
];

export const ACTION_NAMES: Record<Action, string> = {
  throttle: 'Accelerate',
  brake: 'Brake / reverse',
  left: 'Steer left',
  right: 'Steer right',
  handbrake: 'Drift (handbrake)',
  nitro: 'Nitro boost',
  interact: 'Use / enter',
  camera: 'Change camera',
  lookback: 'Look behind',
  reset: 'Back on road',
  map: 'City map',
  codex: 'Codex (help)',
  pause: 'Pause',
};

/** Keyboard entries are KeyboardEvent.code; "PadN" is a standard-mapping button; "AxisN+/-" a stick direction. */
export const DEFAULT_BINDINGS: Record<Action, string[]> = {
  throttle: ['KeyW', 'ArrowUp', 'Pad7'],
  brake: ['KeyS', 'ArrowDown', 'Pad6'],
  left: ['KeyA', 'ArrowLeft', 'Axis0-', 'Pad14'],
  right: ['KeyD', 'ArrowRight', 'Axis0+', 'Pad15'],
  handbrake: ['Space', 'Pad0'],
  nitro: ['ShiftLeft', 'ShiftRight', 'Pad2', 'Pad5'],
  interact: ['KeyE', 'Enter', 'Pad3'],
  camera: ['KeyC', 'Pad4'],
  lookback: ['KeyB', 'Pad11'],
  reset: ['KeyR', 'Pad13'],
  map: ['KeyM', 'Pad8'],
  codex: ['KeyH', 'Pad12'],
  pause: ['Escape', 'KeyP', 'Pad9'],
};

export const isPadCode = (code: string): boolean => code.startsWith('Pad') || code.startsWith('Axis');

export const bindingsFor = (overrides: Record<string, string[]>, action: Action): string[] =>
  overrides[action] ?? DEFAULT_BINDINGS[action];

const touchFirst = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Last-used device. Written by game/input, read everywhere for prompts. */
export const device = signal<Device>(touchFirst ? 'touch' : 'keyboard');
/** "ps" switches gamepad glyphs to PlayStation shapes. */
export const padStyle = signal<'xbox' | 'ps'>('xbox');
/** Live gamepad stick positions for menus (map pan, garage orbit). Written by game/input. */
export const sticks = { lx: 0, ly: 0, rx: 0, ry: 0 };
/** Layout-aware key names (AZERTY etc.), filled by game/input when the browser supports it. */
export const layoutMap = signal<ReadonlyMap<string, string> | null>(null);

const KEY_NAMES: Record<string, string> = {
  Space: 'Space',
  ShiftLeft: 'Shift',
  ShiftRight: 'R Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'R Ctrl',
  AltLeft: 'Alt',
  AltRight: 'Alt Gr',
  Enter: 'Enter',
  Escape: 'Esc',
  Tab: 'Tab',
  Backspace: 'Backspace',
  CapsLock: 'Caps',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Equal: '+',
  Minus: '-',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
};

const PAD_XBOX = [
  'A',
  'B',
  'X',
  'Y',
  'LB',
  'RB',
  'LT',
  'RT',
  'View',
  'Menu',
  'LS',
  'RS',
  'D-Up',
  'D-Down',
  'D-Left',
  'D-Right',
  'Home',
];
const PAD_PS = [
  'Cross',
  'Circle',
  'Square',
  'Triangle',
  'L1',
  'R1',
  'L2',
  'R2',
  'Create',
  'Options',
  'L3',
  'R3',
  'D-Up',
  'D-Down',
  'D-Left',
  'D-Right',
  'PS',
];
const AXIS_NAMES: Record<string, string> = {
  'Axis0-': 'L-stick left',
  'Axis0+': 'L-stick right',
  'Axis1-': 'L-stick up',
  'Axis1+': 'L-stick down',
  'Axis2-': 'R-stick left',
  'Axis2+': 'R-stick right',
  'Axis3-': 'R-stick up',
  'Axis3+': 'R-stick down',
};

export function codeName(code: string): string {
  if (code.startsWith('Pad')) return (padStyle.value === 'ps' ? PAD_PS : PAD_XBOX)[+code.slice(3)] ?? code;
  if (code.startsWith('Axis')) return AXIS_NAMES[code] ?? code;
  const named = KEY_NAMES[code];
  if (named) return named;
  const mapped = layoutMap.value?.get(code);
  if (mapped) return mapped.toUpperCase();
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}

const TOUCH_NAMES: Record<Action, string> = {
  throttle: 'GAS',
  brake: 'BRAKE',
  left: 'LEFT',
  right: 'RIGHT',
  handbrake: 'DRIFT',
  nitro: 'NITRO',
  interact: 'ON-SCREEN PROMPT',
  camera: 'CAMERA',
  lookback: 'LOOK BACK',
  reset: 'RESET',
  map: 'MAP',
  codex: 'CODEX',
  pause: 'PAUSE',
};

/** First binding of an action for a device; touch uses the on-screen button's name. */
export function bindingCode(overrides: Record<string, string[]>, action: Action, dev: Device): string {
  if (dev === 'touch') return '';
  const list = bindingsFor(overrides, action);
  const pad = dev === 'gamepad';
  return list.find((c) => isPadCode(c) === pad) ?? '';
}

export function bindingLabel(overrides: Record<string, string[]>, action: Action, dev: Device): string {
  if (dev === 'touch') return TOUCH_NAMES[action];
  const code = bindingCode(overrides, action, dev);
  return code ? codeName(code) : 'Not set';
}
