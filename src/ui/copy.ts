/** Player-facing wording that belongs to the UI (not story content). */
import type { EventDef, Settings, UpgradeSlot } from '../contracts/game';
import type { EventType } from '../contracts/sim';
import type { DistrictId } from '../contracts/world';

export const EVENT_TYPES: Record<EventType, { name: string; how: string }> = {
  circuit: { name: 'Circuit', how: 'Race laps around a loop. First across the line wins.' },
  sprint: { name: 'Sprint', how: 'One run from start to finish. Get there first.' },
  drag: { name: 'Drag', how: 'A flat-out straight. Time your gear changes to pull ahead.' },
  drift: { name: 'Drift', how: 'Slide through the corners to score points. Beat the target by the finish.' },
  timeattack: { name: 'Time attack', how: 'Just you and the clock. Finish inside a medal time.' },
  speedtrap: { name: 'Speed trap', how: 'Pass each camera as fast as you can. Your speeds add up.' },
  knockout: { name: 'Knockout', how: 'Last place drops out every lap. Be the last one driving.' },
  escape: { name: 'Escape', how: 'Police start on your tail. Get out of sight and stay there.' },
  outlaw: { name: 'Outlaw', how: 'Wreck police cars before the clock runs out.' },
  duel: { name: 'Keeper duel', how: 'One on one against a district boss, in stages. Win it to take the district.' },
  touge: { name: 'Canyon duel', how: 'One on one down a mountain road. Get ahead and stay there.' },
  delivery: { name: 'Delivery', how: 'Get there in time without smashing up the car.' },
};

export const DISTRICTS: Record<DistrictId, string> = {
  lantern: 'Lantern Row',
  sump: 'The Sump',
  saltway: 'Saltway',
  ridge: "Widow's Ridge",
  crown: 'The Crown',
};

export const UPGRADES: Record<UpgradeSlot, { name: string; what: string }> = {
  engine: { name: 'Engine', what: 'Pulls harder and reaches a higher top speed.' },
  tyres: { name: 'Tires', what: 'Holds the road tighter through corners.' },
  brakes: { name: 'Brakes', what: 'Stops in less distance.' },
  chassis: { name: 'Chassis', what: 'Turns in quicker and feels more settled.' },
  nitro: { name: 'Nitro', what: 'A harder boost that lasts longer.' },
};

export const DIFFICULTY: Record<Settings['difficulty'], { name: string; what: string }> = {
  easy: { name: 'Relaxed', what: 'Rivals make mistakes and police give up sooner. New to racing games? Start here.' },
  normal: { name: 'Standard', what: 'A fair fight. You will lose a few, then you will not.' },
  hard: { name: 'Ruthless', what: 'Rivals take every gap and police do not let go.' },
};

export const MEDALS = ['No medal', 'Bronze', 'Silver', 'Gold'] as const;

/** Unit of an event's medal targets. */
export function targetKind(type: EventDef['type']): 'time' | 'points' | 'speed' | 'none' {
  if (type === 'timeattack') return 'time';
  if (type === 'drift' || type === 'outlaw') return 'points';
  if (type === 'speedtrap') return 'speed';
  return 'none';
}

/** Shown while loading: things worth knowing before the first corner. [[key:x]] shows the binding. */
export const LOADING_TIPS: readonly string[] = [
  'Brake before the corner, turn in, then get back on the gas.',
  'Tap [[key:handbrake]] while turning to start a drift.',
  'Drifting, close passes and big air all refill your nitro.',
  'Press [[key:map]] for the city map. Pick an event and set a route to it.',
  'Rep you earn at night is yours once you reach a garage. Get caught first and you lose it.',
  'To shake the police, get out of sight and stay there until the meter fills.',
  'Stuck or upside down? Press [[key:reset]] to get back on the road.',
  'The codex explains everything in plain words. Open it with [[key:codex]].',
];
