/**
 * WORLD CONTRACT — pure data + queries. No three.js, no DOM. Runs in node for tests.
 *
 * Coordinates: metres, Y up, +X east, +Z south (so -Z is north). World spans [-WORLD_HALF, WORLD_HALF] in x and z.
 * Heading h (radians): forward = (sin h, cos h) in (x, z). object3D.rotation.y = h. Car models face +Z.
 * Facing forward, RIGHT = (-cos h, sin h) in (x, z). Steering right (+1) DECREASES heading.
 */
export const WORLD_HALF = 3200;
export const CHUNK = 256;
export const SEA_LEVEL = 0;

export type DistrictId = 'crown' | 'lantern' | 'sump' | 'saltway' | 'ridge';
export type RoadClass = 'highway' | 'arterial' | 'street' | 'alley' | 'mountain' | 'dock' | 'dirt';
export type Surface = 'asphalt' | 'concrete' | 'dirt' | 'grass' | 'sand' | 'water';

export interface RoadNode {
  id: number;
  x: number;
  y: number;
  z: number;
  edges: number[];
  /** Radius of the flat intersection pad, 0 for a plain joint between two edges. */
  pad: number;
  signal: boolean;
}

export interface RoadEdge {
  id: number;
  a: number;
  b: number;
  cls: RoadClass;
  district: DistrictId;
  /** Full drivable width in metres (kerb to kerb). */
  width: number;
  /** Lanes per direction. Traffic drives on the RIGHT. */
  lanes: number;
  /** Centreline samples [x,y,z,...] roughly every 6 m, from node a to node b. */
  pts: Float32Array;
  /** Cumulative length at each sample; last entry === length. */
  cum: Float32Array;
  length: number;
  /** Elevated deck (bridge / flyover): not carved into the terrain, has barriers and pillars. */
  bridge: boolean;
  tunnel: boolean;
  /** Guard rails / barriers on [left, right] looking a→b. */
  rails: [boolean, boolean];
  name: string;
}

export type BuildingStyle =
  'tower' | 'glass' | 'brick' | 'shop' | 'warehouse' | 'house' | 'container' | 'tank' | 'parking';

export interface Building {
  x: number;
  z: number;
  /** Ground y at base (lowest corner). */
  y: number;
  /** Half extents along local axes; rot is rotation.y. */
  hx: number;
  hz: number;
  h: number;
  rot: number;
  style: BuildingStyle;
  district: DistrictId;
  seed: number;
}

export type PropKind =
  | 'lamp'
  | 'signal'
  | 'tree'
  | 'palm'
  | 'pine'
  | 'bollard'
  | 'hydrant'
  | 'bench'
  | 'billboard'
  | 'neon'
  | 'cone'
  | 'barrier'
  | 'crate'
  | 'crane'
  | 'busstop'
  | 'rock'
  | 'fence'
  | 'gantry';

export interface Prop {
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  rot: number;
  scale: number;
  seed: number;
  /** true = knocked over by cars (light collider); false = solid or purely visual, see `radius`. */
  breakable: boolean;
  /** Collision radius; 0 = visual only. */
  radius: number;
}

/** Destructible set-piece that disables police: gas station canopy, scaffold, billboard, crane load, water tower. */
export interface PursuitBreaker {
  id: number;
  kind: 'gas' | 'scaffold' | 'billboard' | 'crane' | 'watertower';
  x: number;
  y: number;
  z: number;
  rot: number;
  /** Trigger radius for the player car. Debris kills cops within killRadius. */
  trigger: number;
  killRadius: number;
}

export interface Poi {
  id: string;
  kind: 'garage' | 'shop' | 'speedcam' | 'jump' | 'billboard' | 'shard' | 'hideout' | 'landmark';
  name: string;
  x: number;
  y: number;
  z: number;
  rot: number;
  district: DistrictId;
}

export interface GroundHit {
  y: number;
  nx: number;
  ny: number;
  nz: number;
  surface: Surface;
  /** Edge id if on a road deck/pad, else -1. */
  edge: number;
}

export interface RoadHit {
  edge: number;
  /** Distance along edge from node a. */
  s: number;
  /** Signed offset from centreline, + = right of a→b travel. */
  lateral: number;
  /** Distance from centreline (abs lateral, or more past the ends). */
  dist: number;
  x: number;
  y: number;
  z: number;
  /** Tangent heading a→b at s. */
  heading: number;
}

/** 2D wall: segment with thickness. Cars collide as an oriented box; push out along the normal. */
export interface Wall {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  yMin: number;
  yMax: number;
  kind: 'building' | 'rail' | 'barrier' | 'rock';
}

/** A polyline route over the road graph, sampled every ~6 m. */
export interface Route {
  pts: Float32Array;
  cum: Float32Array;
  /** Usable width at each sample. */
  width: Float32Array;
  length: number;
  closed: boolean;
  /** [edgeId, dir(1|-1)] in order. */
  edges: Array<[number, 1 | -1]>;
}

export interface World {
  seed: number;
  nodes: RoadNode[];
  edges: RoadEdge[];
  buildings: Building[];
  props: Prop[];
  breakers: PursuitBreaker[];
  pois: Poi[];
  /** Bare terrain height (carved under roads), ignoring decks. */
  terrain(x: number, z: number): number;
  /** Highest drivable surface at or below yHint + 1.5 (so bridges and underpasses both work). */
  ground(x: number, z: number, yHint: number, out: GroundHit): GroundHit;
  nearestRoad(x: number, z: number, yHint: number, maxDist: number, out: RoadHit): RoadHit | null;
  district(x: number, z: number): DistrictId;
  /** Visit walls overlapping the circle. */
  walls(x: number, z: number, r: number, visit: (w: Wall) => void): void;
  /** Visit indices into `props` overlapping the circle (only props with radius > 0). */
  propsNear(x: number, z: number, r: number, visit: (i: number) => void): void;
  /** Shortest drivable route visiting the waypoints in order (A* on road graph). closed joins last→first. */
  route(points: Array<{ x: number; z: number }>, closed: boolean): Route | null;
  /** Indices of content per chunk key `${cx},${cz}`, cx = floor((x+WORLD_HALF)/CHUNK). */
  chunk(cx: number, cz: number): { buildings: number[]; props: number[]; edges: number[] };
}
