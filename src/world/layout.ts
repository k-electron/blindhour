/**
 * The hand-planned skeleton of Port Solace: districts, coastline and every authored road.
 * Coordinates follow the world contract: +x east, +z south, metres.
 */

import type { DistrictId, RoadClass } from '../contracts/world';
import { type Rng, range } from '../core/rng';

/** [x, z] or [x, z, deck height]. */
export type Corner = [number, number] | [number, number, number];

export interface RoadDef {
  name: string;
  cls: RoadClass;
  width: number;
  lanes: number;
  pts: Corner[];
  /** Fillet radius used to round the corners. */
  r: number;
  /** Roads only form junctions with roads on the same layer: 0 ground, 1 ring, 2 ramp, -1 tunnel, -2 trench. */
  layer: number;
  closed?: boolean;
  bridge?: boolean;
  tunnel?: boolean;
  /** Explicit junctions for ramps and tunnel approaches. */
  startOn?: string;
  endOn?: string;
  /** Never auto-extend the ends onto nearby roads. */
  noSnap?: boolean;
  /** Clipped where it runs almost parallel to a bigger road. */
  minor?: boolean;
}

export const DISTRICT_CENTRES: Record<DistrictId, [number, number]> = {
  crown: [0, 0],
  lantern: [1350, -1050],
  sump: [900, 1800],
  saltway: [-2000, 400],
  ridge: [-1150, -2300],
};

export function districtAt(x: number, z: number): DistrictId {
  // Wobble the borders so they never read as straight lines.
  const wx = x + 60 * Math.sin(z / 310);
  const wz = z + 60 * Math.sin(x / 270);
  if (wz < -1560 || (wx < -1300 && wz < -1050)) return 'ridge';
  if (wx < -1050) return 'saltway';
  if (wz > 1050) return 'sump';
  if (wx > 820 && wz < -420) return 'lantern';
  if (wx > 1050) return 'sump';
  return 'crown';
}

/** Signed distance to the sea: positive on land. */
export function coastDistance(x: number, z: number): number {
  // Well inland nothing depends on the exact figure, and this runs for every terrain sample.
  if (x > -1400 && x < 2900 && z < 2000) return 1000;
  const west = x - (-2790 + 70 * Math.sin(z / 420) + 35 * Math.sin(z / 150));
  // The Sump ends in a straight quay; elsewhere the south shore wanders.
  const quay = x > -100 && x < 2600 ? 1 : Math.max(0, 1 - Math.min(Math.abs(x + 100), Math.abs(x - 2600)) / 300);
  const wavy = 2520 + 80 * Math.sin(x / 380) + 40 * Math.sin(x / 140);
  const south = wavy + (2480 - wavy) * quay - z;
  const bx = (x + 2790) / 960;
  const bz = (z - 900) / 560;
  const bay = (Math.sqrt(bx * bx + bz * bz) - 1) * 560;
  return Math.min(west, south, bay);
}

const HIGHWAY = 24;
const AVENUE = 22;
const ARTERIAL = 18;
const STREET = 13;

export function buildRoads(r: Rng): RoadDef[] {
  const roads: RoadDef[] = [];
  const add = (name: string, cls: RoadClass, width: number, pts: Corner[], extra: Partial<RoadDef> = {}): RoadDef => {
    const lanes = width >= 22 ? 3 : width >= 16 ? 2 : 1;
    const radius = cls === 'highway' ? 380 : cls === 'arterial' ? 110 : cls === 'alley' ? 12 : 32;
    const def: RoadDef = { name, cls, width, lanes, pts, r: radius, layer: 0, ...extra };
    roads.push(def);
    return def;
  };
  /** A straight road with a slight human wobble. */
  const street = (name: string, cls: RoadClass, width: number, a: Corner, b: Corner, wob = 9, extra = {}) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.round(len / 330));
    const pts: Corner[] = [a];
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const o = range(r, -wob, wob);
      pts.push([
        a[0] + (b[0] - a[0]) * t - ((b[1] - a[1]) / len) * o,
        a[1] + (b[1] - a[1]) * t + ((b[0] - a[0]) / len) * o,
      ]);
    }
    pts.push(b);
    return add(name, cls, width, pts, extra);
  };

  // ---- The Solace Orbital: the highway loop through all five districts ----
  add(
    'Solace Orbital',
    'highway',
    HIGHWAY,
    [
      [-2350, 200],
      [-2350, 80],
      [-2420, -650],
      [-2250, -1180],
      [-1650, -1420],
      [-640, -1440],
      [320, -1640],
      [1350, -1810],
      [2250, -1650],
      [2560, -900],
      [2620, 200],
      [2520, 1330],
      [2060, 1860],
      [900, 1890],
      [-220, 1840],
      [-1120, 1950],
      [-1900, 1980],
      [-2350, 1750],
      [-2350, 1600],
    ],
    { noSnap: true },
  );
  add(
    'Tenfold Bridge',
    'highway',
    HIGHWAY,
    [
      [-2350, 1600, 7],
      [-2350, 1300, 21],
      [-2350, 900, 26],
      [-2350, 500, 21],
      [-2350, 200, 8],
    ],
    { bridge: true, noSnap: true },
  );

  // ---- The Crown: the raised ring and its ramps ----
  add(
    'Halo Ring',
    'highway',
    18,
    [
      [0, -780],
      [840, -780],
      [840, 780],
      [-840, 780],
      [-840, -780],
    ],
    { layer: 1, closed: true, bridge: true, r: 330, noSnap: true },
  );
  const ramp = (name: string, pts: Corner[], endOn: string) =>
    add(name, 'highway', 10, pts, { layer: 2, bridge: true, startOn: 'Halo Ring', endOn, r: 90, noSnap: true });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const side = sx > 0 ? 'East' : 'West';
      const half = sz > 0 ? 'South' : 'North';
      ramp(
        `Halo ${side} Ramp`,
        [
          [840 * sx, 30 * sz],
          [872 * sx, 110 * sz],
          [878 * sx, 190 * sz],
          [878 * sx, 300 * sz],
        ],
        sz > 0 ? 'Foundry Avenue' : 'Meridian Avenue',
      );
      ramp(
        `Halo ${half} Ramp`,
        [
          [40 * sx, 780 * sz],
          [120 * sx, 812 * sz],
          [200 * sx, 818 * sz],
          [306 * sx, 818 * sz],
        ],
        sx > 0 ? 'Argent Boulevard' : 'Vesper Boulevard',
      );
    }
  }

  // ---- Crown grid ----
  const nsNames = [
    'Cordon Street',
    'Sable Street',
    'Vesper Boulevard',
    'Halcyon Street',
    'Lumen Street',
    'Argent Boulevard',
    'Ivory Street',
    'Warden Parade',
  ];
  const nsX = [-720, -560, -300, -140, 140, 300, 560, 720];
  for (let i = 0; i < nsX.length; i++) {
    const x = nsX[i];
    const main = Math.abs(x) === 300;
    const wide = Math.abs(x) === 560;
    street(
      nsNames[i],
      main || wide ? 'arterial' : 'street',
      main ? AVENUE : wide ? ARTERIAL : STREET,
      [x, -640],
      [x, 640],
      7,
    );
  }
  const ewNames = [
    'Curfew Street',
    'Signal Street',
    'Meridian Avenue',
    'Plaza North',
    'Plaza South',
    'Foundry Avenue',
    'Clerk Street',
    'Amber Parade',
  ];
  const ewZ = [-640, -480, -300, -130, 130, 300, 480, 640];
  for (let i = 0; i < ewZ.length; i++) {
    const z = ewZ[i];
    const main = Math.abs(z) === 300;
    street(ewNames[i], main ? 'arterial' : 'street', main ? AVENUE : STREET, [-720, z], [720, z], main ? 0 : 6);
  }
  add('Verdict Cut', 'arterial', ARTERIAL, [
    [140, -130],
    [560, -480],
    [720, -640],
  ]);
  add('Saint Imogen Way', 'arterial', ARTERIAL, [
    [-720, 640],
    [-300, 300],
    [-140, 130],
  ]);

  // The Undercroft: a tunnel straight under the core.
  add(
    'Undercroft Approach',
    'arterial',
    14,
    [
      [-560, 60],
      [-400, 60],
    ],
    { layer: -2, startOn: 'Sable Street', noSnap: true },
  );
  add(
    'The Undercroft',
    'arterial',
    14,
    [
      [-400, 60],
      [400, 60],
    ],
    { layer: -1, tunnel: true, noSnap: true },
  );
  add(
    'Undercroft Rise',
    'arterial',
    14,
    [
      [400, 60],
      [560, 60],
    ],
    { layer: -2, endOn: 'Ivory Street', noSnap: true },
  );

  // ---- Radials out of the Crown ----
  add('Vesper Boulevard', 'arterial', AVENUE, [
    [-300, -640],
    [-310, -880],
    [-420, -1100],
    [-600, -1440],
  ]);
  add('Argent Boulevard', 'arterial', AVENUE, [
    [300, -640],
    [310, -900],
    [450, -1200],
    [480, -1660],
  ]);
  add('Vesper Boulevard', 'arterial', AVENUE, [
    [-300, 640],
    [-300, 950],
    [-420, 1400],
    [-400, 1860],
  ]);
  add('Argent Boulevard', 'arterial', AVENUE, [
    [300, 640],
    [320, 1000],
    [620, 1420],
    [700, 1890],
  ]);
  add('Lantern Road', 'arterial', ARTERIAL, [
    [720, -480],
    [1000, -560],
    [1430, -900],
    [1960, -1090],
    [2490, -1085],
  ]);
  add('Meridian Avenue', 'arterial', AVENUE, [
    [720, -300],
    [1500, -330],
    [2000, -260],
    [2620, -280],
  ]);
  add('Foundry Avenue', 'arterial', AVENUE, [
    [720, 300],
    [1350, 420],
    [1900, 620],
    [2590, 620],
  ]);
  add('Meridian Avenue', 'arterial', AVENUE, [
    [-720, -300],
    [-1300, -340],
    [-1750, -220],
    [-2400, -270],
  ]);
  add('Foundry Avenue', 'arterial', AVENUE, [
    [-720, 300],
    [-1180, 390],
    [-1540, 720],
    [-1590, 1420],
    [-1810, 1980],
  ]);

  // ---- Lantern Row: a bent old-town lattice ----
  const lanternA = [
    'Paper Lane',
    'Moth Street',
    'Pinball Alley',
    'Saffron Walk',
    'Kettle Street',
    'Jade Lane',
    'Firefly Street',
    'Copper Row',
    'Magpie Street',
  ];
  const lanternB = [
    'Lantern Row',
    'Plum Street',
    'Tinker Lane',
    'Red Door Street',
    'Sparrow Way',
    'Ginger Street',
    'Old Mint Road',
    'Night Market',
  ];
  const nx = 9;
  const nz = 7;
  const ang = -0.3;
  const grid: Array<Array<[number, number]>> = [];
  for (let i = 0; i < nx; i++) {
    grid.push([]);
    for (let j = 0; j < nz; j++) {
      const lx = (i - (nx - 1) / 2) * 118 + range(r, -30, 30);
      const lz = (j - (nz - 1) / 2) * 112 + range(r, -26, 26) + 34 * Math.sin(i * 0.9);
      grid[i].push([1390 + lx * Math.cos(ang) - lz * Math.sin(ang), -1080 + lx * Math.sin(ang) + lz * Math.cos(ang)]);
    }
  }
  for (let i = 0; i < nx; i++) add(lanternA[i], 'street', 11, grid[i].slice(), { minor: true, r: 45 });
  for (let j = 0; j < nz; j++)
    add(
      lanternB[j],
      'street',
      j % 3 === 0 ? 13 : 11,
      grid.map((c) => c[j]),
      { minor: true, r: 45 },
    );
  const alleyNames = [
    'Eel Cut',
    'Wick Passage',
    'Soot Alley',
    'Bell Snicket',
    'Fish Gate',
    'Lamp Cut',
    'Cinder Alley',
    'Tallow Passage',
  ];
  const alleyCells = [
    [1, 1],
    [3, 2],
    [5, 1],
    [6, 3],
    [2, 4],
    [4, 4],
    [7, 2],
    [3, 0],
  ];
  for (let k = 0; k < alleyCells.length; k++) {
    const [i, j] = alleyCells[k];
    const mid = (a: [number, number], b: [number, number]): Corner => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    add(alleyNames[k], 'alley', 7, [mid(grid[i][j], grid[i + 1][j]), mid(grid[i][j + 1], grid[i + 1][j + 1])], {
      minor: true,
    });
  }

  // ---- Eastside (between Lantern Row and the Sump) ----
  street('Abacus Street', 'street', STREET, [1180, -320], [1180, 1250], 25);
  street('Tollhouse Road', 'arterial', ARTERIAL, [1760, -1060], [1700, 1870], 40);
  street('Ledger Street', 'street', STREET, [2130, -300], [2130, 1850], 30);
  street('Parcel Street', 'street', STREET, [720, 8], [2620, 10], 25);
  street('Cannery Road', 'street', STREET, [300, 880], [2560, 960], 30);

  // ---- The Sump ----
  street('Ballast Road', 'dock', 18, [-420, 1240], [2540, 1290], 30);
  street('Rivet Street', 'dock', 16, [-900, 1560], [2350, 1540], 30);
  street('Derrick Street', 'street', STREET, [60, 640], [60, 1870], 15);
  street('Winch Street', 'street', STREET, [1130, 1240], [1150, 1880], 12);
  street('Gantry Road', 'dock', 18, [-60, 2080], [2250, 2080], 8);
  street('Quay Nine', 'dock', 20, [-60, 2390], [2250, 2390], 0);
  street('Bunker Street', 'dock', 16, [-60, 2230], [2250, 2230], 6);
  const dockX = [-60, 380, 800, 1300, 1800, 2250];
  const dockNames = ['Slip One', 'Slip Two', 'Tug Road', 'Diesel Lane', 'Hawser Street', 'Breakwater Road'];
  for (let i = 0; i < dockX.length; i++)
    street(dockNames[i], 'dock', 16, [dockX[i], i === dockX.length - 1 ? 1620 : 1860], [dockX[i], 2390], 6);

  // ---- South-west approaches ----
  street('Cable Street', 'street', STREET, [-900, 390], [-930, 1960], 30);
  street('Tannery Road', 'arterial', ARTERIAL, [-1600, 1020], [-300, 990], 30);
  street('Spindle Street', 'street', STREET, [-1590, 1440], [-400, 1400], 20);
  street('Cutler Street', 'street', STREET, [-620, 640], [-640, 1410], 14);

  // ---- North belt, between the Crown and the Orbital ----
  add('Northgate Road', 'arterial', ARTERIAL, [
    [-1130, -1010],
    [-700, -1110],
    [-150, -1020],
    [380, -1180],
    [760, -1080],
    [1080, -760],
  ]);
  add(
    'Orchard Crescent',
    'street',
    STREET,
    [
      [-640, -1460],
      [-700, -1200],
      [-960, -860],
      [-760, -740],
      [-300, -880],
      [300, -900],
    ],
    { r: 90 },
  );
  add(
    'Lockkeeper Lane',
    'street',
    STREET,
    [
      [-20, -1020],
      [30, -1300],
      [-120, -1500],
    ],
    { r: 90 },
  );
  add(
    'Surveyor Street',
    'street',
    STREET,
    [
      [640, -1100],
      [700, -1400],
      [900, -1800],
    ],
    { r: 90 },
  );

  // ---- West side and Saltway ----
  street('Sorrow Hill Road', 'arterial', ARTERIAL, [-1120, -1430], [-1140, 390], 45);
  add(
    'Gullwing Street',
    'street',
    STREET,
    [
      [-1650, -1420],
      [-1500, -1000],
      [-1720, -640],
      [-1620, -200],
      [-1430, 120],
      [-1560, 720],
    ],
    { r: 120 },
  );
  add(
    'Kite Road',
    'street',
    STREET,
    [
      [-2350, -900],
      [-1950, -1020],
      [-1540, -820],
      [-1130, -880],
      [-720, -760],
    ],
    { r: 130 },
  );
  add(
    'Sandpiper Lane',
    'street',
    STREET,
    [
      [-2620, -540],
      [-2180, -640],
      [-1900, -520],
      [-1480, -640],
      [-1130, -590],
    ],
    { r: 120 },
  );
  add(
    'Conch Street',
    'street',
    STREET,
    [
      [-2650, -40],
      [-2260, 60],
      [-1880, -50],
      [-1500, 90],
      [-1140, 20],
    ],
    { r: 120 },
  );
  add(
    'Driftwood Avenue',
    'street',
    STREET,
    [
      [-1950, -1020],
      [-2080, -620],
      [-1900, -250],
      [-2060, 25],
    ],
    { r: 120 },
  );
  add('Palm Esplanade', 'arterial', ARTERIAL, [
    [-2390, -800],
    [-2610, -620],
    [-2640, -250],
    [-2650, 120],
    [-2520, 260],
    [-2340, 220],
  ]);
  add('Lowtide Drive', 'arterial', ARTERIAL, [
    [-2350, 1620],
    [-2580, 1760],
    [-2540, 2120],
    [-2180, 2300],
    [-1500, 2330],
    [-1080, 2200],
    [-900, 1950],
  ]);
  street('Shingle Street', 'street', STREET, [-2030, 1880], [-2060, 2300], 20);
  street('Netmender Road', 'street', STREET, [-1540, 1980], [-1510, 2330], 10);
  add(
    'Barnacle Street',
    'street',
    STREET,
    [
      [-2548, 2043],
      [-2465, 2054],
      [-2350, 2129],
      [-1950, 2140],
      [-1500, 2140],
    ],
    { r: 90 },
  );

  // ---- Widow's Ridge ----
  add(
    "Widow's Climb",
    'mountain',
    13,
    [
      [-1500, -1420, 8],
      [-1520, -1600, 18],
      [-1180, -1730, 48],
      [-880, -1700, 74],
      [-800, -1850, 90],
      [-1150, -1880, 118],
      [-1600, -1880, 152],
      [-1700, -2040, 168],
      [-1400, -2100, 190],
      [-920, -2100, 224],
      [-830, -2260, 240],
      [-1150, -2320, 262],
      [-1560, -2330, 290],
      [-1560, -2540, 304],
      [-1300, -2620, 312],
      [-1080, -2640, 316],
    ],
    { r: 55 },
  );
  add(
    "Widow's Descent",
    'mountain',
    13,
    [
      [-1080, -2640, 316],
      [-760, -2760, 298],
      [-420, -2730, 275],
      [-120, -2560, 244],
      [-330, -2420, 224],
      [-640, -2330, 204],
      [-560, -2160, 186],
      [-200, -2180, 160],
      [180, -2320, 134],
      [520, -2200, 108],
      [430, -2040, 90],
      [60, -2000, 68],
      [120, -1850, 52],
      [500, -1860, 34],
      [860, -1900, 18],
      [960, -1780, 8],
    ],
    { r: 55 },
  );
  add(
    'Metronome Pass',
    'mountain',
    12,
    [
      [-1600, -1880, 152],
      [-1950, -1960, 134],
      [-2320, -1850, 98],
      [-2070, -1630, 68],
      [-2340, -1430, 36],
      [-2290, -1120, 9],
    ],
    { r: 55 },
  );
  add(
    'Lookout Spur',
    'dirt',
    9,
    [
      [-1080, -2640, 316],
      [-900, -2530, 306],
      [-620, -2560, 290],
      [-420, -2730, 275],
    ],
    { r: 40 },
  );
  add(
    'Quarry Track',
    'dirt',
    9,
    [
      [-880, -1700, 74],
      [-500, -1780, 60],
      [-200, -1760, 40],
      [60, -2000, 68],
    ],
    { r: 40 },
  );

  return roads;
}
