/** Night Division dispatch chatter. `{place}` is the district or street, `{n}` a unit number. */

import type { DistrictId } from '../contracts/world';
import { pick, type Rng } from '../core/rng';

export const DISTRICT_NAME: Record<DistrictId, string> = {
  crown: 'the Crown',
  lantern: 'Lantern Row',
  sump: 'the Sump',
  saltway: 'Saltway',
  ridge: "Widow's Ridge",
};

const LINES = {
  start: [
    'Dispatch, unit {n}: I have a runner on {place}. Lighting it up.',
    'All units, pursuit in progress, {place}. {n} is primary.',
    '{n}, got a racer on {place}, not stopping. Request backup.',
    'Contact on {place}. {n} in pursuit.',
  ],
  heat2: ['Second unit joining. Box it when you can.', 'Suspect is not slowing. PIT is authorised.'],
  heat3: ['Heavy units rolling. Set up a block ahead of him.', 'Ram units are clear to engage. Watch the civilians.'],
  heat4: ['Air one is up. Spikes are authorised.', 'Helicopter overhead. Lay strips on {place}.'],
  heat5: ['Interceptors away. Rusk has the channel.', 'This is Captain Rusk. Nobody sleeps until this one stops.'],
  lost: [
    'Lost visual near {place}. Fan out.',
    "{n}, I've lost them. Last seen {place}.",
    'No eyes on suspect. Check the side streets around {place}.',
  ],
  found: ['There they are, {place}! All units converge.', '{n} has visual again. Heading through {place}.'],
  escaped: [
    "All units, suspect's gone. Return to patrol.",
    'Call it. We lost them around {place}.',
    'Dispatch, nothing on the scopes. Stand down.',
  ],
  busted: ['Suspect in custody on {place}.', "{n}, engine's off and hands are visible. Code four."],
  wrecked: [
    '{n} is out of the fight! Medics to {place}.',
    'Unit down on {place}. Keep your distance.',
    '{n}, my front end is gone.',
  ],
  roadblock: ['Block is set on {place}. Drive them into it.', 'Roadblock in position. Hold your lanes.'],
  through: ['They went through the block!', 'Suspect cleared the barrier, still mobile.'],
  spike: ['Strips are a hit! Tyres are gone.', 'Good hit on the spikes. Close in.'],
  breaker: ['Debris across {place}! Units, brake!', 'Structure down on {place}, we are blocked.'],
  airout: ['Air one is bingo fuel, breaking off.', 'Helicopter returning to base. Ground units, keep eyes on.'],
} as const;

export type RadioKind = keyof typeof LINES;

export function radioLine(r: Rng, kind: RadioKind, place: string): string {
  return pick(r, LINES[kind])
    .replace('{n}', `Unit ${12 + Math.floor(r() * 80)}`)
    .replace('{place}', place);
}
