/** Map symbols, drawn the same way on the minimap, the city map and its legend. */
export type MarkKind =
  | 'event'
  | 'event-won'
  | 'boss'
  | 'garage'
  | 'shop'
  | 'speedcam'
  | 'jump'
  | 'shard'
  | 'billboard'
  | 'hideout'
  | 'checkpoint'
  | 'waypoint'
  | 'rival'
  | 'cop';

export const MARK_COLOR: Record<MarkKind, string> = {
  event: '#ffb057',
  'event-won': '#8d86a8',
  boss: '#ff2d3f',
  garage: '#36e0ff',
  shop: '#7df0b0',
  speedcam: '#f2eee8',
  jump: '#c99bff',
  shard: '#ffe27a',
  billboard: '#ff8fd0',
  hideout: '#36e0ff',
  checkpoint: '#36e0ff',
  waypoint: '#ffffff',
  rival: '#ffb057',
  cop: '#ff2d3f',
};

/** 24x24 outlines, centred on 12,12. Shared by canvas (Path2D) and SVG legend. */
export const MARK_PATH: Record<MarkKind, string> = {
  event: 'M12 2L22 12L12 22L2 12Z',
  'event-won': 'M12 2L22 12L12 22L2 12Z M7 12L11 16L17 8L15 7L11 13L9 10Z',
  boss: 'M12 1L23 12L12 23L1 12Z M7 8L12 11L17 8L15 16L9 16Z',
  garage: 'M12 2L22 10V21H2V10Z M6 13H18V21H16V15H8V21H6Z',
  shop: 'M3 3H21V21H3Z M9 8V16H11V13.8H12.5L14 16H16.5L14.6 13.4C15.8 12.9 16.4 12 16.4 10.9C16.4 9.1 15 8 13 8Z M11 9.8H13C13.9 9.8 14.4 10.2 14.4 10.9C14.4 11.6 13.9 12 13 12H11Z',
  speedcam: 'M3 7H15V17H3Z M15 10L21 7V17L15 14Z',
  jump: 'M2 20L22 20L22 8Z M9 5L16 3L14 10Z',
  shard: 'M12 2L17 10L12 22L7 10Z',
  billboard: 'M3 4H21V15H3Z M7 15H9V22H7Z M15 15H17V22H15Z',
  hideout: 'M12 3L21 21H3Z',
  checkpoint: 'M12 4A8 8 0 1 0 12.01 4Z M12 8A4 4 0 1 1 11.99 8Z',
  waypoint: 'M12 23L5 11A8 8 0 1 1 19 11Z M12 6A3 3 0 1 0 12.01 6Z',
  rival: 'M12 4A8 8 0 1 0 12.01 4Z',
  cop: 'M12 4A8 8 0 1 0 12.01 4Z',
};

const paths = new Map<MarkKind, Path2D>();
export function drawMark(g: CanvasRenderingContext2D, kind: MarkKind, x: number, y: number, size: number): void {
  let p = paths.get(kind);
  if (!p) {
    p = new Path2D(MARK_PATH[kind] ?? MARK_PATH.rival);
    paths.set(kind, p);
  }
  const k = size / 24;
  g.translate(x, y);
  g.scale(k, k);
  g.translate(-12, -12);
  g.lineWidth = 4;
  g.strokeStyle = '#07070b';
  g.stroke(p);
  g.fillStyle = MARK_COLOR[kind] ?? '#f2eee8';
  g.fill(p, 'evenodd');
  g.translate(12, 12);
  g.scale(1 / k, 1 / k);
  g.translate(-x, -y);
}

export function MarkIcon({ kind }: { kind: MarkKind }) {
  return (
    <svg class="mark-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={MARK_PATH[kind]} fill={MARK_COLOR[kind]} fill-rule="evenodd" />
    </svg>
  );
}
