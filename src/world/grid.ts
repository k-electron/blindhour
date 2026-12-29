/** Static uniform grid over the world, built once into typed arrays so queries never allocate. */
import { WORLD_HALF } from '../contracts/world';

export const GCELL = 32;
export const GN = (WORLD_HALF * 2) / GCELL;

export const cellIndex = (v: number): number => {
  const c = ((v + WORLD_HALF) / GCELL) | 0;
  return c < 0 ? 0 : c >= GN ? GN - 1 : c;
};

export class GridBuilder {
  private readonly lists: number[][] = [];

  add(id: number, x0: number, z0: number, x1: number, z1: number): void {
    const i1 = cellIndex(x1);
    const j1 = cellIndex(z1);
    for (let j = cellIndex(z0); j <= j1; j++)
      for (let i = cellIndex(x0); i <= i1; i++) {
        const k = j * GN + i;
        let l = this.lists[k];
        if (!l) this.lists[k] = l = [];
        l.push(id);
      }
  }

  build(): StaticGrid {
    const start = new Int32Array(GN * GN + 1);
    for (let k = 0; k < GN * GN; k++) start[k + 1] = start[k] + (this.lists[k]?.length ?? 0);
    const items = new Int32Array(start[GN * GN]);
    for (let k = 0; k < GN * GN; k++) if (this.lists[k]) items.set(this.lists[k], start[k]);
    return { start, items };
  }
}

export interface StaticGrid {
  start: Int32Array;
  items: Int32Array;
}
