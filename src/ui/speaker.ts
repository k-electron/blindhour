import { CHARACTERS } from '../content/story';
import type { SaveGame } from '../contracts/game';

export function speaker(who: string, save: SaveGame | null): { name: string; role: string; color: string } {
  if (who === 'player') return { name: save?.playerName || 'Stray', role: 'You', color: '#f2eee8' };
  const c = CHARACTERS.find((x) => x.id === who);
  if (!c) return { name: '', role: '', color: '#a8a4ba' };
  return { name: c.handle || c.name, role: c.role, color: c.color };
}
