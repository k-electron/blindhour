/** Save data: two rotating slots so a crash mid-write never costs progress. */
import type { CarDef, OwnedCar, SaveGame, Settings } from '../contracts/game';

const KEY = 'blindhour.save';
const SETTINGS_KEY = 'blindhour.settings';
export const SAVE_VERSION = 1;

export interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export function newSave(
  name: string,
  car: OwnedCar,
  cash: number,
  spawn: { x: number; y: number; z: number; heading: number },
  now = Date.now(),
): SaveGame {
  return {
    version: SAVE_VERSION,
    created: now,
    updated: now,
    playTime: 0,
    playerName: name.trim().slice(0, 16) || 'Stray',
    cash,
    rep: 0,
    level: 1,
    nightRep: 0,
    chapter: 1,
    beats: [],
    medals: {},
    bestTimes: {},
    cars: [car],
    activeCar: 0,
    found: [],
    discoveredTips: [],
    codexRead: [],
    tutorialStep: 0,
    stats: {},
    ...spawn,
    timeOfDay: 'blindhour',
  };
}

export function ownCar(def: CarDef): OwnedCar {
  return { carId: def.id, look: { ...def.look }, upgrades: { engine: 0, tyres: 0, brakes: 0, chassis: 0, nitro: 0 } };
}

function checksum(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function writeSave(store: Store, save: SaveGame): boolean {
  save.updated = Date.now();
  const body = JSON.stringify(save);
  const slot = (Number(store.getItem(`${KEY}.slot`) ?? 0) + 1) % 2;
  try {
    store.setItem(`${KEY}.${slot}`, `${checksum(body)}|${body}`);
    store.setItem(`${KEY}.slot`, String(slot));
    return true;
  } catch {
    return false;
  }
}

function readSlot(store: Store, slot: number): SaveGame | null {
  const raw = store.getItem(`${KEY}.${slot}`);
  if (!raw) return null;
  const cut = raw.indexOf('|');
  const body = raw.slice(cut + 1);
  if (Number(raw.slice(0, cut)) !== checksum(body)) return null;
  try {
    return migrate(JSON.parse(body));
  } catch {
    return null;
  }
}

/** Fill in anything a save from an older build is missing. */
function migrate(s: SaveGame): SaveGame | null {
  if (!s || typeof s !== 'object' || !Array.isArray(s.cars) || s.cars.length === 0) return null;
  const first = s.cars[0] as OwnedCar;
  const base = newSave(s.playerName ?? 'Stray', first, 0, { x: 0, y: 0, z: 0, heading: 0 }, s.created);
  return { ...base, ...s, version: SAVE_VERSION };
}

export function readSave(store: Store): SaveGame | null {
  const slot = Number(store.getItem(`${KEY}.slot`) ?? 0);
  return readSlot(store, slot) ?? readSlot(store, (slot + 1) % 2);
}

export function wipeSave(store: Store): void {
  for (const k of ['0', '1', 'slot']) store.removeItem(`${KEY}.${k}`);
}

export function readSettings(store: Store, defaults: Settings): Settings {
  try {
    const s = JSON.parse(store.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>;
    return { ...defaults, ...s, bindings: { ...defaults.bindings, ...s.bindings } };
  } catch {
    return defaults;
  }
}

export function writeSettings(store: Store, s: Settings): void {
  try {
    store.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Private mode or full storage: settings just won't persist.
  }
}
