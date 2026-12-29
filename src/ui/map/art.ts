/** One pre-rendered picture of the road network, shared by the minimap, the city map and event previews. */
import { type DistrictId, type RoadClass, SEA_LEVEL, WORLD_HALF, type World } from '../../contracts/world';

/** Pixels per metre in the cached canvas. */
export const ART_SCALE = 0.32;
export const ART_SIZE = Math.round(WORLD_HALF * 2 * ART_SCALE);

export interface MapArt {
  canvas: HTMLCanvasElement;
  districts: Array<{ id: DistrictId; x: number; z: number }>;
}

const ORDER: RoadClass[] = ['dirt', 'alley', 'dock', 'street', 'mountain', 'arterial', 'highway'];
const INK: Record<RoadClass, string> = {
  dirt: '#6d5a52',
  alley: '#5b5674',
  dock: '#6c678a',
  street: '#8a84a8',
  mountain: '#a49dbe',
  arterial: '#cfc9e8',
  highway: '#ffb057',
};

const cache = new WeakMap<World, MapArt>();

export function mapArt(world: World): MapArt {
  const hit = cache.get(world);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ART_SIZE;
  const g = canvas.getContext('2d')!;
  const px = (v: number): number => (v + WORLD_HALF) * ART_SCALE;

  // Sea and river.
  const cells = 160;
  const cell = (WORLD_HALF * 2) / cells;
  g.fillStyle = '#10243a';
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      const x = -WORLD_HALF + i * cell;
      const z = -WORLD_HALF + j * cell;
      if (world.terrain(x + cell / 2, z + cell / 2) < SEA_LEVEL - 0.4) {
        g.fillRect(px(x), px(z), cell * ART_SCALE + 0.6, cell * ART_SCALE + 0.6);
      }
    }
  }

  g.fillStyle = 'rgba(150, 138, 205, 0.16)';
  for (const b of world.buildings) {
    g.save();
    g.translate(px(b.x), px(b.z));
    g.rotate(-b.rot);
    g.fillRect(-b.hx * ART_SCALE, -b.hz * ART_SCALE, b.hx * 2 * ART_SCALE, b.hz * 2 * ART_SCALE);
    g.restore();
  }

  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const cls of ORDER) {
    g.strokeStyle = INK[cls];
    for (const e of world.edges) {
      if (e.cls !== cls) continue;
      g.lineWidth = Math.max(1.6, e.width * ART_SCALE * (cls === 'highway' || cls === 'arterial' ? 1.15 : 0.95));
      g.beginPath();
      for (let k = 0; k < e.pts.length; k += 3) {
        if (k === 0) g.moveTo(px(e.pts[k]!), px(e.pts[k + 2]!));
        else g.lineTo(px(e.pts[k]!), px(e.pts[k + 2]!));
      }
      g.stroke();
    }
  }

  // Label anchors: length-weighted middle of each district's roads.
  const sum = new Map<DistrictId, { x: number; z: number; w: number }>();
  for (const e of world.edges) {
    const mid = Math.floor(e.pts.length / 6) * 3;
    const s = sum.get(e.district) ?? { x: 0, z: 0, w: 0 };
    s.x += e.pts[mid]! * e.length;
    s.z += e.pts[mid + 2]! * e.length;
    s.w += e.length;
    sum.set(e.district, s);
  }
  const districts = [...sum].map(([id, s]) => ({ id, x: s.x / s.w, z: s.z / s.w }));

  const art = { canvas, districts };
  cache.set(world, art);
  return art;
}
