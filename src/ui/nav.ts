/**
 * Menu focus for keyboard, gamepad and mouse. Focusable things carry `data-nav`; a modal carries `data-scope`
 * and traps focus while it is open. Sliders and steppers (`data-nav="step"`) take left/right as `bh-step`.
 */
import type { NavDetail, NavKind } from '../game/input';

export interface NavHandlers {
  /** True while a menu owns the keys. */
  active(): boolean;
  back(): void;
  /** Escape / Start: defaults to back. */
  pause?(): void;
  /** A rebind is waiting for a key or button. Return true to swallow. */
  capture?(code: string): boolean;
  /** Screen-specific extra keys (map toggle). Return true if used. */
  key?(code: string): boolean;
}

export const sound = (name: 'move' | 'select' | 'back'): void => {
  window.dispatchEvent(new CustomEvent('bh-sound', { detail: name }));
};

function scope(root: HTMLElement): HTMLElement {
  const scopes = root.querySelectorAll<HTMLElement>('[data-scope]');
  return scopes[scopes.length - 1] ?? root;
}

function items(root: HTMLElement): HTMLElement[] {
  return [...scope(root).querySelectorAll<HTMLElement>('[data-nav]')].filter(
    (el) => !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0,
  );
}

export function focusFirst(root: HTMLElement): void {
  const list = items(root);
  const target =
    list.find((el) => el.hasAttribute('data-autofocus')) ?? list.find((el) => !el.hasAttribute('data-back')) ?? list[0];
  target?.focus({ preventScroll: false });
}

export function move(root: HTMLElement, dir: 'up' | 'down' | 'left' | 'right'): void {
  const list = items(root);
  if (!list.length) return;
  const cur = document.activeElement as HTMLElement | null;
  if (!cur || !list.includes(cur)) {
    focusFirst(root);
    return;
  }
  if ((dir === 'left' || dir === 'right') && cur.dataset.nav === 'step') {
    cur.dispatchEvent(new CustomEvent('bh-step', { detail: dir === 'left' ? -1 : 1 }));
    sound('move');
    return;
  }
  const a = cur.getBoundingClientRect();
  const vertical = dir === 'up' || dir === 'down';
  const sign = dir === 'down' || dir === 'right' ? 1 : -1;
  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const el of list) {
    if (el === cur) continue;
    const b = el.getBoundingClientRect();
    const main =
      sign * (vertical ? b.top + b.height / 2 - a.top - a.height / 2 : b.left + b.width / 2 - a.left - a.width / 2);
    if (main <= 4) continue;
    const gap = vertical
      ? Math.max(0, b.left - a.right, a.left - b.right)
      : Math.max(0, b.top - a.bottom, a.top - b.bottom);
    // Sideways moves should not jump rows.
    if (!vertical && gap > a.height) continue;
    const offset = vertical ? Math.abs(b.left - a.left) : Math.abs(b.top - a.top);
    const score = main + gap * 4 + offset * 0.15;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  if (!best && vertical) {
    // Wrap within the column.
    const column = list.filter((el) => {
      const b = el.getBoundingClientRect();
      return b.left < a.right && b.right > a.left;
    });
    best = (sign > 0 ? column[0] : column[column.length - 1]) ?? null;
  }
  if (best && best !== cur) {
    best.focus();
    best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    sound('move');
  } else if (vertical) {
    // Nothing further this way: scroll the surrounding panel so trailing text can be read.
    cur.closest<HTMLElement>('.scroll')?.scrollBy({ top: sign * 120 });
  }
}

/** Cycle the on-screen tab strip (`data-tabs`). */
export function cycleTabs(root: HTMLElement, delta: number): void {
  const strip = scope(root).querySelector<HTMLElement>('[data-tabs]');
  if (!strip) return;
  const tabs = [...strip.querySelectorAll<HTMLElement>('[role="tab"]')];
  const i = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
  const next = tabs[(i + delta + tabs.length) % tabs.length];
  if (!next) return;
  next.click();
  next.focus();
  next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  sound('move');
}

function accept(root: HTMLElement): void {
  const cur = document.activeElement as HTMLElement | null;
  if (cur && scope(root).contains(cur) && cur.hasAttribute('data-nav')) cur.click();
  else focusFirst(root);
}

const KEY_NAV: Record<string, NavKind> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  KeyW: 'up',
  KeyS: 'down',
  KeyA: 'left',
  KeyD: 'right',
  Enter: 'accept',
  NumpadEnter: 'accept',
  Space: 'accept',
  Escape: 'back',
  Backspace: 'back',
  KeyQ: 'prev',
  KeyE: 'next',
  PageUp: 'prev',
  PageDown: 'next',
};

export function installNav(root: HTMLElement, h: NavHandlers): () => void {
  const run = (nav: NavKind): void => {
    if (nav === 'up' || nav === 'down' || nav === 'left' || nav === 'right') move(root, nav);
    else if (nav === 'accept') accept(root);
    else if (nav === 'back') h.back();
    else if (nav === 'pause') (h.pause ?? h.back)();
    else if (nav === 'prev') cycleTabs(root, -1);
    else if (nav === 'next') cycleTabs(root, 1);
  };

  const onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const eat = (): void => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (h.capture?.(e.code)) {
      eat();
      return;
    }
    if (!h.active()) return;
    const typing = e.target instanceof HTMLInputElement && (e.target.type === 'text' || e.target.type === 'search');
    if (typing) {
      if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
        eat();
        move(root, e.code === 'ArrowUp' ? 'up' : 'down');
      } else if (e.code === 'Escape') {
        eat();
        h.back();
      }
      return;
    }
    if (h.key?.(e.code)) {
      eat();
      return;
    }
    const nav = KEY_NAV[e.code];
    if (!nav) return;
    eat();
    if (e.repeat && (nav === 'accept' || nav === 'back')) return;
    run(nav);
  };
  // Buttons click on Space keyup; nav already clicked on keydown.
  const onKeyUp = (e: KeyboardEvent): void => {
    if (h.active() && e.code === 'Space' && !(e.target instanceof HTMLInputElement)) e.preventDefault();
  };
  const onPad = (e: Event): void => {
    const { code, nav } = (e as CustomEvent<NavDetail>).detail;
    if (h.capture?.(code)) {
      e.preventDefault();
      return;
    }
    if (!h.active()) return;
    e.preventDefault();
    if (h.key?.(code)) return;
    if (nav) run(nav);
  };
  const onHover = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse' || !h.active() || !(e.target instanceof Element)) return;
    const el = e.target.closest<HTMLElement>('[data-nav]');
    if (el && el !== document.activeElement && el.dataset.nav !== 'text' && scope(root).contains(el)) {
      el.focus({ preventScroll: true });
    }
  };

  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('bh-nav', onPad, true);
  root.addEventListener('pointerover', onHover);
  return () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('bh-nav', onPad, true);
    root.removeEventListener('pointerover', onHover);
  };
}
