import { expect, test } from 'vitest';
import type { OwnedCar } from '../../src/contracts/game';
import { newSave, readSave, type Store, writeSave } from '../../src/game/save';

const memory = (): Store & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
};
const car = { carId: 'x', look: {}, upgrades: {} } as unknown as OwnedCar;
const fresh = () => newSave('Ada', car, 100, { x: 1, y: 2, z: 3, heading: 0 }, 1);

test('a corrupted latest write falls back to the previous save', () => {
  const s = memory();
  const save = fresh();
  writeSave(s, save);
  save.cash = 999;
  writeSave(s, save);
  const latest = `blindhour.save.${s.getItem('blindhour.save.slot')}`;
  s.setItem(latest, s.getItem(latest)!.slice(0, 40));
  expect(readSave(s)?.cash).toBe(100);
});

test('saves from an older build gain the fields they lack', () => {
  const s = memory();
  const old = fresh() as Partial<ReturnType<typeof fresh>>;
  delete old.found;
  writeSave(s, old as ReturnType<typeof fresh>);
  expect(readSave(s)).toMatchObject({ playerName: 'Ada', found: [], cash: 100 });
});

test('a full disk reports failure instead of throwing', () => {
  const s = memory();
  s.setItem = () => {
    throw new Error('quota');
  };
  expect(writeSave(s, fresh())).toBe(false);
});
