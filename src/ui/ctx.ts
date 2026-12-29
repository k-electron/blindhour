import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { GameActions } from '../contracts/game';
import type { Input } from './bindings';
import type { UiStore } from './store';

export interface Ui {
  store: UiStore;
  actions: GameActions;
  input: Input;
  /** A screen may take over Back while it is mounted (modals, sub-pages). */
  setBack(fn: (() => void) | null): void;
}

export const UiContext = createContext<Ui | null>(null);
export const useUi = (): Ui => useContext(UiContext)!;
