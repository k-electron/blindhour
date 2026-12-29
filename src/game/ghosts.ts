/** The player's best lines, kept so the Pale Car can drive them back at them. */
import type { GhostTrack } from '../contracts/sim';

const DB = 'blindhour';
const STORE = 'ghosts';

function open(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  try {
    const db = await open();
    return await new Promise((ok, fail) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
  } catch {
    return null;
  }
}
export const loadGhost = (eventId: string) => tx<GhostTrack | undefined>('readonly', (s) => s.get(eventId));
export const clearGhosts = () => tx('readwrite', (s) => s.clear());
/** `fits` tells whether a stored line belongs to today's course: a line from an older course never blocks a new one. */
export async function saveGhostIfBest(track: GhostTrack, fits: (t: GhostTrack) => boolean): Promise<void> {
  const old = await loadGhost(track.eventId);
  if (!old || track.time < old.time || !fits(old)) await tx('readwrite', (s) => s.put(track, track.eventId));
}
