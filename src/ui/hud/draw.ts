/** Canvas work for the HUD: speed dial and rotating minimap. No allocations per frame. */
import type { HudState } from '../../contracts/game';
import { WORLD_HALF } from '../../contracts/world';
import { ART_SCALE, type MapArt } from '../map/art';
import { drawMark, type MarkKind } from '../map/marks';

const START = Math.PI * 0.75;
const SWEEP = Math.PI * 1.5;
const RED = 0.86;

export function drawDial(g: CanvasRenderingContext2D, size: number, rpm: number, nitro: number, boost: boolean): void {
  const c = size / 2;
  const r = c - size * 0.06;
  g.clearRect(0, 0, size, size);
  g.lineCap = 'butt';
  // scale
  g.beginPath();
  g.arc(c, c, r, START, START + SWEEP);
  g.strokeStyle = 'rgba(242,238,232,.18)';
  g.lineWidth = size * 0.012;
  g.stroke();
  for (let i = 0; i <= 18; i++) {
    const a = START + (SWEEP * i) / 18;
    const long = i % 2 === 0 ? size * 0.05 : size * 0.028;
    const x = Math.cos(a);
    const y = Math.sin(a);
    g.beginPath();
    g.moveTo(c + x * (r - size * 0.012), c + y * (r - size * 0.012));
    g.lineTo(c + x * (r - long - size * 0.012), c + y * (r - long - size * 0.012));
    g.strokeStyle = i / 18 >= RED ? '#ff2d3f' : 'rgba(242,238,232,.45)';
    g.lineWidth = size * 0.008;
    g.stroke();
  }
  // revs
  g.beginPath();
  g.arc(c, c, r - size * 0.03, START, START + SWEEP * Math.max(0.001, rpm));
  g.strokeStyle = rpm >= RED ? '#ff2d3f' : '#ffb057';
  g.lineWidth = size * 0.045;
  g.stroke();
  // nitro, inner ring
  const nr = r - size * 0.12;
  g.beginPath();
  g.arc(c, c, nr, START, START + SWEEP);
  g.strokeStyle = 'rgba(54,224,255,.16)';
  g.lineWidth = size * 0.038;
  g.stroke();
  if (nitro > 0.001) {
    g.beginPath();
    g.arc(c, c, nr, START, START + SWEEP * nitro);
    if (boost) {
      g.strokeStyle = 'rgba(54,224,255,.35)';
      g.lineWidth = size * 0.085;
      g.stroke();
    }
    g.strokeStyle = boost ? '#e8fcff' : '#36e0ff';
    g.lineWidth = size * 0.038;
    g.stroke();
  }
}

const BLIP_KINDS: Record<string, MarkKind> = {
  event: 'event',
  'event-won': 'event-won',
  boss: 'boss',
  garage: 'garage',
  shop: 'shop',
  checkpoint: 'checkpoint',
  rival: 'rival',
  cop: 'cop',
};
/** These stay pinned to the rim when off the minimap. */
const PINNED: Record<string, boolean> = { boss: true, checkpoint: true, cop: true };

/** The game draws this much of a course ahead (metres), less a sample or two. */
const COURSE_SHOWN = 870;
const SOLID: number[] = [];
const dash = [0, 0];
const dashes = (unit: number): number[] => {
  dash[0] = unit * 0.02;
  dash[1] = unit * 0.07;
  return dash;
};

function stroke(g: CanvasRenderingContext2D, color: string, width: number): void {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}

function endsAtFinish(hud: HudState): boolean {
  if (hud.lap < hud.laps) return false;
  const gps = hud.gps;
  let length = 0;
  for (let i = 4; i < gps.length; i += 2) length += Math.hypot(gps[i]! - gps[i - 2]!, gps[i + 1]! - gps[i - 1]!);
  return length < COURSE_SHOWN;
}

let northSize = 0;
let northFont = '';

export function drawMinimap(
  g: CanvasRenderingContext2D,
  size: number,
  art: MapArt | null,
  hud: HudState,
  range: number,
  time: number,
  calm: boolean,
): void {
  const c = size / 2;
  const r = c - 2;
  const k = r / range;
  g.clearRect(0, 0, size, size);
  g.save();
  g.beginPath();
  g.arc(c, c, r, 0, Math.PI * 2);
  g.fillStyle = 'rgba(10,8,20,.78)';
  g.fill();
  g.clip();

  const turn = hud.heading - Math.PI;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  g.translate(c, c * 1.18);
  g.rotate(turn);
  g.scale(k, k);
  g.translate(-hud.x, -hud.z);
  if (art) {
    g.drawImage(art.canvas, -WORLD_HALF, -WORLD_HALF, art.canvas.width / ART_SCALE, art.canvas.height / ART_SCALE);
  }
  const gps = hud.gps;
  // In an event the line is the course itself: heavy, outlined and cored, unlike the thin free-roam GPS.
  const course = hud.racers > 0;
  if (gps.length >= 4) {
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.beginPath();
    const from = course ? 2 : 0;
    g.moveTo(gps[from]!, gps[from + 1]!);
    for (let i = from + 2; i < gps.length; i += 2) g.lineTo(gps[i]!, gps[i + 1]!);
    if (course) {
      stroke(g, '#07070b', (size * 0.11) / k);
      stroke(g, '#36e0ff', (size * 0.072) / k);
      stroke(g, '#eafcff', (size * 0.022) / k);
      if (hud.offRoute > 0) {
        // the short way back
        g.beginPath();
        g.moveTo(hud.x, hud.z);
        g.lineTo(gps[2]!, gps[3]!);
        g.setLineDash(dashes(size / k));
        stroke(g, '#ffb057', (size * 0.035) / k);
        g.setLineDash(SOLID);
      }
    } else stroke(g, '#36e0ff', 6 / k / 1.4);
  }
  g.restore();

  // Blips are placed in screen space so their icons stay upright.
  const mark = size * 0.1;
  const rim = r - mark * 0.6;
  const cy = c * 1.18;
  for (let i = 0; i < hud.blips.length; i++) {
    const b = hud.blips[i]!;
    const dx = (b.x - hud.x) * k;
    const dz = (b.z - hud.z) * k;
    let x = c + dx * cos - dz * sin;
    let y = cy + dx * sin + dz * cos;
    const far = Math.hypot(x - c, y - c);
    if (far > rim) {
      if (!PINNED[b.kind]) continue;
      x = c + ((x - c) / far) * rim;
      y = c + ((y - c) / far) * rim;
    }
    const kind = BLIP_KINDS[b.kind] ?? 'rival';
    if (kind === 'cop') {
      const blue = !calm && Math.floor(time * 4 + i) % 2 === 0;
      g.beginPath();
      g.arc(x, y, mark * 0.42, 0, Math.PI * 2);
      g.fillStyle = blue ? '#3f7bff' : '#ff2d3f';
      g.fill();
    } else if (kind === 'rival') {
      g.beginPath();
      g.arc(x, y, mark * 0.4, 0, Math.PI * 2);
      g.fillStyle = b.color ?? '#ffb057';
      g.strokeStyle = '#07070b';
      g.lineWidth = 2;
      g.fill();
      g.stroke();
    } else drawMark(g, kind, x, y, mark);
  }
  // A course that stops at the drawing horizon has no destination there.
  if (gps.length >= 4 && (!course || endsAtFinish(hud))) {
    const dx = (gps[gps.length - 2]! - hud.x) * k;
    const dz = (gps[gps.length - 1]! - hud.z) * k;
    let x = c + dx * cos - dz * sin;
    let y = cy + dx * sin + dz * cos;
    const far = Math.hypot(x - c, y - c);
    if (far > rim) {
      x = c + ((x - c) / far) * rim;
      y = c + ((y - c) / far) * rim;
    }
    drawMark(g, 'waypoint', x, y, mark);
  }

  // you
  g.beginPath();
  g.moveTo(c, cy - size * 0.065);
  g.lineTo(c + size * 0.045, cy + size * 0.05);
  g.lineTo(c, cy + size * 0.022);
  g.lineTo(c - size * 0.045, cy + size * 0.05);
  g.closePath();
  g.fillStyle = '#fff';
  g.fill();

  // ring and north pip
  g.beginPath();
  g.arc(c, c, r, 0, Math.PI * 2);
  g.strokeStyle = 'rgba(232,228,255,.45)';
  g.lineWidth = 1.5;
  g.stroke();
  const nx = c + sin * r * 0.86;
  const ny = c - cos * r * 0.86;
  g.fillStyle = '#ffb057';
  if (size !== northSize) {
    northSize = size;
    northFont = `800 ${Math.round(size * 0.085)}px 'Barlow Condensed', sans-serif`;
  }
  g.font = northFont;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('N', nx, ny);
}
