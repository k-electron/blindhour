/** Buildings, props, pursuit breakers and points of interest. */
import type { Building, Poi, Prop, PursuitBreaker, Wall } from '../contracts/world';

export interface Features {
  buildings: Building[];
  props: Prop[];
  breakers: PursuitBreaker[];
  pois: Poi[];
  walls: Wall[];
}

export function buildFeatures(): Features {
  return { buildings: [], props: [], breakers: [], pois: [], walls: [] };
}
