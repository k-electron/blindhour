/** Mounts the whole interface: menus, HUD, touch controls and the orientation gate. */
import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { GameActions } from '../contracts/game';
import type { EventDef } from '../contracts/sim';
import { type Action, bindingsFor, type Input } from './bindings';
import { type Ui, UiContext, useUi } from './ctx';
import { Gate } from './gate';
import { Hud } from './hud/hud';
import { Toasts } from './hud/overlays';
import { focusFirst, installNav } from './nav';
import { Dealer, Garage } from './screens/cars';
import { Codex } from './screens/codex';
import { Boot, Credits, Cutscene, NewGame, Title } from './screens/front';
import { MapScreen } from './screens/map';
import { Pause, SettingsScreen } from './screens/menu';
import { Outcome, PreRace, Results } from './screens/race';
import type { UiStore } from './store';
import './styles/base.css';
import './styles/screens.css';
import './styles/hud.css';

export function mountUI(root: HTMLElement, store: UiStore, actions: GameActions, input: Input): void {
  root.classList.add('bh');
  render(<App store={store} actions={actions} input={input} root={root} />, root);
}

function App({ store, actions, input, root }: Omit<Ui, 'setBack'> & { root: HTMLElement }) {
  const override = useRef<(() => void) | null>(null);
  const capture = useRef<((code: string) => boolean) | null>(null);
  const ui = useMemo<Ui>(
    () => ({
      store,
      actions,
      input,
      setBack: (fn) => {
        override.current = fn;
      },
    }),
    [],
  );
  const screen = store.screen.value;
  const gate = store.gate.value;
  const dev = store.inputKind.value;
  const memory = useRef(new Map<string, string>());

  // The event being raced, for the pause menu and HUD labels.
  const event = useRef<EventDef | null>(null);
  if (store.prerace.value) event.current = store.prerace.value;
  if (store.results.value) event.current = store.results.value.def;

  // Rep that becomes safe on a garage visit: compare with what it was out on the road.
  const onRoad = useRef<number | null>(null);
  const [banked, setBanked] = useState(0);
  const rep = store.save.value?.rep ?? null;
  useEffect(() => {
    if (screen === 'garage') {
      if (onRoad.current !== null && rep !== null && rep > onRoad.current) setBanked(rep - onRoad.current);
      onRoad.current = rep;
    } else {
      if (screen === 'drive') onRoad.current = rep;
      setBanked(0);
    }
  }, [screen, rep]);
  useEffect(() => {
    if (!banked) return;
    const t = setTimeout(() => setBanked(0), 3200);
    return () => clearTimeout(t);
  }, [banked]);

  useEffect(
    () =>
      installNav(root, {
        active: () => store.gate.peek() || (store.screen.peek() !== 'drive' && store.screen.peek() !== 'boot'),
        back: () => {
          if (store.gate.peek()) return;
          const s = store.screen.peek();
          if (override.current) override.current();
          else if (s === 'cutscene') actions.skipCutscene();
          else if (s !== 'title') actions.back();
        },
        capture: (code) => capture.current?.(code) ?? false,
        key: (code) => {
          const s = store.screen.peek();
          const b = store.settings.peek().bindings;
          const is = (a: Action): boolean => bindingsFor(b, a).includes(code);
          if ((s === 'map' && is('map')) || (s === 'codex' && is('codex'))) {
            actions.back();
            return true;
          }
          return false;
        },
      }),
    [],
  );

  // Focus follows the screen: back where you left it, else the screen's first choice.
  useEffect(() => {
    if (screen === 'drive') {
      (document.activeElement as HTMLElement | null)?.blur?.();
      return;
    }
    const raf = requestAnimationFrame(() => {
      const key = memory.current.get(screen);
      const el = key ? root.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) : null;
      // Menus that are opened fresh each time start at the top.
      if (el && screen !== 'pause') el.focus();
      else focusFirst(root);
    });
    return () => cancelAnimationFrame(raf);
  }, [screen, gate, event.current]);

  useEffect(() => {
    const onFocus = (e: FocusEvent): void => {
      const el = e.target as HTMLElement;
      const s = store.screen.peek();
      // Nothing in the HUD may hold focus, or Space would press it.
      if (s === 'drive') el.blur();
      else if (el.dataset.key && !el.dataset.key.startsWith('tab-')) memory.current.set(s, el.dataset.key);
    };
    root.addEventListener('focusin', onFocus);
    return () => root.removeEventListener('focusin', onFocus);
  }, []);

  // A finger or button that went down on one screen must not click whatever appears under it on the next:
  // a thumb on BRAKE as the results come up would otherwise press "Race again".
  useEffect(() => {
    let from = store.screen.peek();
    const down = (): void => {
      from = store.screen.peek();
    };
    const click = (e: MouseEvent): void => {
      // Keyboard and pad confirms are synthetic clicks with no press count.
      if (e.detail === 0 || from === store.screen.peek()) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('click', click, true);
    };
  }, []);

  // Phones: fill the screen and hold landscape from the first touch. Refusals are fine.
  useEffect(() => {
    const go = (e: PointerEvent): void => {
      if (e.pointerType !== 'touch' || document.fullscreenElement) return;
      if (matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches) return;
      document.documentElement
        .requestFullscreen?.({ navigationUI: 'hide' })
        .then(lockLandscape)
        .catch(() => {});
    };
    window.addEventListener('pointerup', go);
    return () => window.removeEventListener('pointerup', go);
  }, []);

  return (
    <UiContext.Provider value={ui}>
      <div class={`app dev-${dev}${store.settings.value.reduceFlashing ? ' calm' : ''}`} data-screen={screen}>
        <Screen event={event.current} banked={banked} capture={capture} />
        {(screen === 'garage' || screen === 'dealer' || screen === 'map' || screen === 'pause') && (
          <div class="global-toasts">
            <Toasts />
          </div>
        )}
      </div>
      <Gate />
    </UiContext.Provider>
  );
}

const lockLandscape = (): Promise<void> => {
  const o = window.screen.orientation as unknown as { lock?: (o: string) => Promise<void> } | undefined;
  return o?.lock?.('landscape') ?? Promise.resolve();
};

function Screen({
  event,
  banked,
  capture,
}: {
  event: EventDef | null;
  banked: number;
  capture: { current: ((code: string) => boolean) | null };
}) {
  const { store } = useUi();
  switch (store.screen.value) {
    case 'boot':
      return <Boot />;
    case 'title':
      return <Title />;
    case 'newgame':
      return <NewGame />;
    case 'cutscene':
      return <Cutscene />;
    case 'drive': {
      const h = store.hud;
      return <Hud event={h.racers > 0 || h.timeLeft >= 0 ? event : null} />;
    }
    case 'pause': {
      const h = store.hud;
      const inEvent = h.racers > 0 || h.timeLeft >= 0 || h.laps > 0;
      return <Pause inEvent={inEvent ? (event?.name ?? 'Current event') : null} />;
    }
    case 'map':
      return <MapScreen />;
    case 'garage':
      return <Garage banked={banked} />;
    case 'dealer':
      return <Dealer />;
    case 'codex':
      return <Codex />;
    case 'settings':
      return <SettingsScreen capture={capture} />;
    case 'prerace':
      return <PreRace />;
    case 'results':
      return <Results />;
    case 'busted':
      return <Outcome key="busted" kind="busted" />;
    case 'escaped':
      return <Outcome key="escaped" kind="escaped" />;
    case 'credits':
      return <Credits />;
  }
}

export type { Input };
