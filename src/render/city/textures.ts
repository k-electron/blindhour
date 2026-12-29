/** Procedural textures: tiling surface detail, and the painted signs and billboards. */
import {
  CanvasTexture,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  type Texture,
} from 'three/webgpu';
import { hash2 } from '../../core/rng';

function valueNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const x0 = ((xi % period) + period) % period;
  const y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0, seed) + (hash2(x1, y0, seed) - hash2(x0, y0, seed)) * u;
  const b = hash2(x0, y1, seed) + (hash2(x1, y1, seed) - hash2(x0, y1, seed)) * u;
  return a + (b - a) * v;
}

function fbm(u: number, v: number, base: number, octaves: number, seed: number): number {
  let amp = 0.5;
  let f = base;
  let s = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    s += valueNoise(u * f, v * f, f, seed + o) * amp;
    norm += amp;
    f *= 2;
    amp *= 0.5;
  }
  return s / norm;
}

/** Distance to the border between the two nearest cells of a tiling Worley lattice. */
function cellEdge(u: number, v: number, cells: number, seed: number): number {
  const x = u * cells;
  const y = v * cells;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = (((xi + i) % cells) + cells) % cells;
      const cy = (((yi + j) % cells) + cells) % cells;
      const dx = xi + i + hash2(cx, cy, seed) - x;
      const dy = yi + j + hash2(cx, cy, seed + 1) - y;
      const d = Math.hypot(dx, dy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) f2 = d;
    }
  }
  return f2 - f1;
}

/** R grain, G cracks, B broad variation, A mid variation. All tile. */
export function detailTexture(size = 512): DataTexture {
  const d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const i = (y * size + x) * 4;
      const grain = hash2(x, y, 7) * 0.65 + valueNoise(u * 128, v * 128, 128, 3) * 0.35;
      const wu = u + (fbm(u, v, 8, 3, 11) - 0.5) * 0.09;
      const wv = v + (fbm(u, v, 8, 3, 19) - 0.5) * 0.09;
      // cracks only survive where a broad mask allows them, so they read as damage, not a net
      const keep = Math.max(0, Math.min(1, (fbm(u, v, 3, 3, 23) - 0.46) * 7));
      const crack = Math.max(0, 1 - cellEdge(wu, wv, 7, 5) / 0.045) * keep;
      d[i] = grain * 255;
      d[i + 1] = crack * 255;
      d[i + 2] = Math.max(0, Math.min(1, (fbm(u, v, 3, 5, 31) - 0.5) * 1.8 + 0.5)) * 255;
      d[i + 3] = Math.max(0, Math.min(1, (fbm(u, v, 12, 4, 41) - 0.5) * 1.7 + 0.5)) * 255;
    }
  }
  const t = new DataTexture(d, size, size, RGBAFormat);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

export interface Sign {
  /** Atlas rect in UV space (v up). */
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  color: number;
  /** Width over height. */
  aspect: number;
  /** Bare tubes on a wall, drawn additively, rather than a lit panel. */
  tube: boolean;
}

export interface SignAtlas {
  texture: Texture;
  wide: Sign[];
  tall: Sign[];
}

type Style = 'tube' | 'box' | 'dots' | 'gilt' | 'stripe';
type Icon = 'bowl' | 'moth' | 'bolt' | 'star' | 'wave' | 'eye' | 'glass' | 'flame' | 'none';

const WIDE: Array<[string, string, number, Style, Icon]> = [
  ['NOODLE HALO', 'open all hour', 0xff4d6d, 'tube', 'bowl'],
  ['MOTH & LANTERN', 'late bar', 0xffb057, 'tube', 'moth'],
  ['KESTREL 24', 'tyres . brakes . bodies', 0x36e0ff, 'box', 'bolt'],
  ['PINBALL PARLOUR', 'free play tuesdays', 0xc86bff, 'tube', 'star'],
  ['TIDEWATER LOANS', 'cash today', 0x4dffa6, 'box', 'wave'],
  ['SALT & SMOKE', 'grill', 0xff7a2f, 'tube', 'flame'],
  ['ORCHID ARCADE', 'tokens . prizes', 0xff5ad1, 'dots', 'star'],
  ['PILOT LIGHT', 'motor works', 0xffd25a, 'gilt', 'flame'],
  ['NIGHTJAR', 'records & radios', 0x5aa9ff, 'tube', 'moth'],
  ["ODILE'S", 'book keeping', 0xffd9a0, 'gilt', 'glass'],
  ['BRINE CO.', 'cold storage', 0x9fe8ff, 'stripe', 'wave'],
  ['MIRADOR', 'rooms by the night', 0xff3b46, 'box', 'eye'],
  ['UMBRA HOTEL', 'quiet guaranteed', 0x8c7bff, 'gilt', 'star'],
  ['LUMEN CIVIC', 'we see you home', 0xbfefff, 'box', 'eye'],
  ['SODIUM ROW', 'pawn . repair', 0xffa21f, 'dots', 'bolt'],
  ['COLD STAR ICE', 'since before you', 0x7df3ff, 'tube', 'star'],
];
const TALL: Array<[string, number, Style]> = [
  ['HOTEL', 0xff3b46, 'box'],
  ['NOODLES', 0xff4d6d, 'tube'],
  ['KARAOKE', 0xc86bff, 'tube'],
  ['PAWN', 0xffb057, 'box'],
  ['ARCADE', 0x36e0ff, 'tube'],
  ['CLINIC', 0x4dffa6, 'box'],
  ['TATTOO', 0xff5ad1, 'tube'],
  ['PARKING', 0x5aa9ff, 'box'],
];

const css = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
const CONDENSED = '"Arial Narrow", "Roboto Condensed", "Liberation Sans Narrow", Impact, sans-serif';

export function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d') as CanvasRenderingContext2D];
}

export function canvasTexture(c: HTMLCanvasElement): CanvasTexture {
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function fit(g: CanvasRenderingContext2D, text: string, max: number, px: number, font: string): number {
  g.font = font.replace('#', String(px));
  const w = g.measureText(text).width;
  if (w > max) px = Math.floor((px * max) / w);
  g.font = font.replace('#', String(px));
  return px;
}

function icon(g: CanvasRenderingContext2D, kind: Icon, x: number, y: number, r: number): void {
  g.beginPath();
  if (kind === 'bowl') {
    g.arc(x, y, r, 0, Math.PI);
    g.closePath();
    g.moveTo(x - r * 0.2, y - r * 0.2);
    g.lineTo(x + r * 0.9, y - r);
    g.moveTo(x - r * 0.5, y - r * 0.2);
    g.lineTo(x + r * 0.5, y - r * 1.05);
  } else if (kind === 'moth') {
    g.ellipse(x - r * 0.55, y - r * 0.2, r * 0.55, r * 0.35, 0.5, 0, Math.PI * 2);
    g.moveTo(x + r * 1.1, y);
    g.ellipse(x + r * 0.55, y - r * 0.2, r * 0.55, r * 0.35, -0.5, 0, Math.PI * 2);
    g.moveTo(x, y - r * 0.6);
    g.lineTo(x, y + r * 0.7);
  } else if (kind === 'bolt') {
    g.moveTo(x + r * 0.3, y - r);
    g.lineTo(x - r * 0.5, y + r * 0.1);
    g.lineTo(x + r * 0.05, y + r * 0.1);
    g.lineTo(x - r * 0.3, y + r);
    g.lineTo(x + r * 0.6, y - r * 0.2);
    g.lineTo(x, y - r * 0.2);
    g.closePath();
  } else if (kind === 'star') {
    for (let i = 0; i <= 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const q = i % 2 ? r * 0.45 : r;
      g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
  } else if (kind === 'wave') {
    for (let k = -1; k <= 1; k++) {
      for (let i = 0; i <= 20; i++) {
        const px = x - r + (i / 20) * r * 2;
        const py = y + k * r * 0.5 + Math.sin((i / 20) * Math.PI * 3) * r * 0.18;
        if (i) g.lineTo(px, py);
        else g.moveTo(px, py);
      }
    }
  } else if (kind === 'eye') {
    g.moveTo(x - r, y);
    g.quadraticCurveTo(x, y + r * 0.9, x + r, y);
    g.moveTo(x - r * 0.6, y + r * 0.45);
    g.lineTo(x - r * 0.8, y + r * 0.8);
    g.moveTo(x, y + r * 0.55);
    g.lineTo(x, y + r);
    g.moveTo(x + r * 0.6, y + r * 0.45);
    g.lineTo(x + r * 0.8, y + r * 0.8);
  } else if (kind === 'glass') {
    g.moveTo(x - r, y - r * 0.8);
    g.lineTo(x + r, y - r * 0.8);
    g.lineTo(x, y + r * 0.1);
    g.closePath();
    g.moveTo(x, y + r * 0.1);
    g.lineTo(x, y + r);
    g.moveTo(x - r * 0.5, y + r);
    g.lineTo(x + r * 0.5, y + r);
  } else if (kind === 'flame') {
    g.moveTo(x, y - r);
    g.bezierCurveTo(x + r, y - r * 0.1, x + r * 0.7, y + r, x, y + r);
    g.bezierCurveTo(x - r * 0.7, y + r, x - r * 0.9, y + r * 0.1, x - r * 0.3, y - r * 0.2);
    g.quadraticCurveTo(x, y - r * 0.4, x, y - r);
  }
  g.stroke();
}

/** Stroke a path-or-text soft and then hot: reads as a gas tube. */
function glowStroke(g: CanvasRenderingContext2D, color: string, draw: () => void, width: number): void {
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.strokeStyle = color;
  g.shadowColor = color;
  g.shadowBlur = width * 3;
  g.lineWidth = width;
  draw();
  g.shadowBlur = 0;
  g.globalAlpha = 0.7;
  g.strokeStyle = '#ffffff';
  g.lineWidth = width * 0.3;
  draw();
  g.globalAlpha = 1;
}

/** Filled lettering with a halo: what a tube word looks like from the street. */
function glowText(g: CanvasRenderingContext2D, color: string, text: string, x: number, y: number): void {
  g.fillStyle = color;
  g.shadowColor = color;
  g.shadowBlur = 16;
  g.fillText(text, x, y);
  g.shadowBlur = 0;
  g.strokeStyle = 'rgba(255,255,255,0.6)';
  g.lineWidth = 1.6;
  g.strokeText(text, x, y);
}

/** The dark board that tubes are mounted on, so they read against a lit wall. */
function backing(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  g.shadowBlur = 0;
  g.fillStyle = '#0c0a13';
  g.fillRect(x, y, w, h);
}

export function signAtlas(): SignAtlas {
  const S = 2048;
  const [c, g] = canvas(S, S);
  const wide: Sign[] = [];
  const tall: Sign[] = [];
  const rect = (x: number, y: number, w: number, h: number, color: number, tube: boolean): Sign => ({
    u0: (x + 2) / S,
    v0: 1 - (y + h - 2) / S,
    u1: (x + w - 2) / S,
    v1: 1 - (y + 2) / S,
    color,
    aspect: w / h,
    tube,
  });
  WIDE.forEach(([name, sub, color, style, ic], i) => {
    const w = 512;
    const h = 256;
    const x = (i % 4) * w;
    const y = Math.floor(i / 4) * h;
    const col = css(color);
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const tube = style === 'tube';
    if (style === 'box') {
      g.fillStyle = col;
      g.fillRect(x + 12, y + 28, w - 24, h - 56);
      g.fillStyle = '#0b0a12';
      g.fillRect(x + 22, y + 38, 120, h - 76);
      g.strokeStyle = col;
      g.lineWidth = 9;
      icon(g, ic, x + 82, y + 128, 40);
      g.fillStyle = '#0b0a12';
      fit(g, name, w - 190, 96, `italic 900 #px ${CONDENSED}`);
      g.fillText(name, x + 322, y + 110);
      fit(g, sub.toUpperCase(), w - 190, 34, `700 #px ${CONDENSED}`);
      g.fillText(sub.toUpperCase(), x + 322, y + 178);
    } else if (tube) {
      backing(g, x, y + 20, w, h - 40);
      glowStroke(g, col, () => icon(g, ic, x + 76, y + 120, 46), 7);
      fit(g, name, w - 160, 104, `italic 800 #px ${CONDENSED}`);
      glowText(g, col, name, x + 318, y + 106);
      g.fillStyle = '#fff4e6';
      g.shadowColor = col;
      g.shadowBlur = 14;
      fit(g, sub, w - 180, 42, `italic 700 #px Georgia, serif`);
      g.fillText(sub, x + 318, y + 184);
    } else if (style === 'dots') {
      g.fillStyle = '#0d0a14';
      g.fillRect(x + 8, y + 24, w - 16, h - 48);
      fit(g, name, w - 60, 108, `900 #px "Courier New", monospace`);
      g.fillStyle = col;
      g.fillText(name, x + w / 2, y + 112);
      fit(g, sub, w - 60, 40, `700 #px "Courier New", monospace`);
      g.fillStyle = '#ffe9c4';
      g.fillText(sub, x + w / 2, y + 188);
      // punch the dot matrix
      g.fillStyle = 'rgba(8,6,14,0.82)';
      g.fillStyle = 'rgba(8,6,14,0.55)';
      for (let q = y + 24; q < y + h - 24; q += 7) g.fillRect(x + 8, q, w - 16, 2);
      for (let q = x + 8; q < x + w - 8; q += 7) g.fillRect(q, y + 24, 2, h - 48);
      g.fillStyle = col;
      for (let q = x + 26; q < x + w - 20; q += 30) {
        g.beginPath();
        g.arc(q, y + 34, 5, 0, 7);
        g.arc(q, y + h - 34, 5, 0, 7);
        g.fill();
      }
    } else if (style === 'gilt') {
      g.fillStyle = '#120d10';
      g.fillRect(x + 10, y + 26, w - 20, h - 52);
      g.strokeStyle = col;
      g.lineWidth = 5;
      g.strokeRect(x + 22, y + 38, w - 44, h - 76);
      g.lineWidth = 2;
      g.strokeRect(x + 32, y + 48, w - 64, h - 96);
      g.fillStyle = col;
      g.shadowColor = col;
      g.shadowBlur = 12;
      fit(g, name, w - 100, 92, `700 #px Georgia, "Times New Roman", serif`);
      g.fillText(name, x + w / 2, y + 112);
      fit(g, sub.toUpperCase(), w - 120, 34, `italic 400 #px Georgia, serif`);
      g.fillText(sub.toUpperCase(), x + w / 2, y + 180);
    } else {
      g.fillStyle = '#e9f4f7';
      g.fillRect(x + 8, y + 36, w - 16, h - 72);
      g.fillStyle = col;
      g.fillRect(x + 8, y + 36, w - 16, 30);
      g.fillRect(x + 8, y + h - 66, w - 16, 30);
      g.fillStyle = '#123247';
      fit(g, name, w - 60, 104, `900 #px ${CONDENSED}`);
      g.fillText(name, x + w / 2, y + 122);
      fit(g, sub.toUpperCase(), w - 60, 30, `700 #px ${CONDENSED}`);
      g.fillText(sub.toUpperCase(), x + w / 2, y + 177);
    }
    g.restore();
    wide.push(rect(x, y, w, h, color, tube));
  });
  TALL.forEach(([name, color, style], i) => {
    const w = 256;
    const h = 1024;
    const x = i * w;
    const y = 1024;
    const col = css(color);
    const tube = style === 'tube';
    g.save();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const step = Math.min(140, (h - 80) / name.length);
    const top = y + h / 2 - (step * (name.length - 1)) / 2;
    if (tube) backing(g, x, y, w, h);
    else {
      g.fillStyle = col;
      g.fillRect(x + 30, y + 10, w - 60, h - 20);
      g.fillStyle = '#0b0a12';
      g.fillRect(x + 42, y + 22, w - 84, h - 44);
    }
    g.font = `900 ${Math.floor(step * 0.95)}px ${CONDENSED}`;
    for (let k = 0; k < name.length; k++) {
      const cy = top + k * step;
      if (tube) glowText(g, col, name[k], x + w / 2, cy);
      else {
        g.fillStyle = col;
        g.shadowColor = col;
        g.shadowBlur = 16;
        g.fillText(name[k], x + w / 2, cy);
      }
    }
    if (tube) glowStroke(g, col, () => g.strokeRect(x + 36, y + 16, w - 72, h - 32), 5);
    g.restore();
    tall.push(rect(x, y, w, h, color, tube));
  });
  return { texture: canvasTexture(c), wide, tall };
}

const STENCILS: Array<[string, string]> = [
  ['HALVARD', '#e8e2d0'],
  ['NORDTIDE LINE', '#f4f4ee'],
  ['BALLAST & SONS', '#1a1a1c'],
  ['QUAY 9 FREIGHT', '#f2c41f'],
  ['SOLACE PORT AUTH.', '#e8e2d0'],
  ['KEEP CLEAR', '#f2c41f'],
  ['MERIDIAN COLD', '#f4f4ee'],
  ['LC-7 SECURE', '#1a1a1c'],
];

export function stencilAtlas(): { texture: Texture; marks: Sign[] } {
  const W = 1024;
  const H = 1024;
  const [c, g] = canvas(W, H);
  const marks: Sign[] = [];
  STENCILS.forEach(([name, color], i) => {
    const h = 128;
    const y = i * h;
    g.fillStyle = color;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    fit(g, name, W - 60, 104, `900 #px ${CONDENSED}`);
    g.fillText(name, W / 2, y + h / 2);
    // stencil bridges
    for (let x = 20; x < W; x += 46) g.clearRect(x, y, 5, h);
    marks.push({ u0: 0, v0: 1 - (y + h - 2) / H, u1: 1, v1: 1 - (y + 2) / H, color: 0xffffff, aspect: 8, tube: false });
  });
  return { texture: canvasTexture(c), marks };
}

const ADS: Array<[string, string, string, string, 'eye' | 'car' | 'can' | 'sun' | 'wave']> = [
  ['WE SEE YOU HOME.', 'LUMEN CIVIC . WARDEN', '#06141c', '#bfefff', 'eye'],
  ['SLEEP SOUNDLY.', 'SAFEST CITY ON EARTH . LUMEN CIVIC', '#0b1d33', '#e8f6ff', 'eye'],
  ['STAY AWAKE.', 'KICKDOWN ENERGY', '#f2541b', '#140a06', 'can'],
  ['88.1 AFTER DARK', 'TALLYMAN RADIO', '#1a0f2e', '#ffb057', 'wave'],
  ['GRIP IS A CHOICE', 'GRIPWORTH TYRES', '#0d0d0f', '#ffd21f', 'car'],
  ['COME DOWN TO SALTWAY', 'THE TIDE IS FREE', '#0f6c78', '#fff1d6', 'sun'],
  ['YOUR PLATE. OUR PROMISE.', 'SOLACE MUTUAL', '#101b16', '#7dffb0', 'car'],
  ['CURFEW IS CARE', 'A LUMEN CIVIC MESSAGE', '#e9eef2', '#0a1b2a', 'eye'],
];

export interface AdAtlas {
  texture: Texture;
  ads: Sign[];
}

export function adAtlas(): AdAtlas {
  const W = 1024;
  const H = 2048;
  const [c, g] = canvas(W, H);
  const ads: Sign[] = [];
  ADS.forEach(([head, sub, bg, fg, art], i) => {
    const w = 1024;
    const h = 256;
    const y = i * h;
    g.save();
    g.beginPath();
    g.rect(0, y, w, h);
    g.clip();
    const grad = g.createLinearGradient(0, y, w, y + h);
    grad.addColorStop(0, bg);
    grad.addColorStop(1, '#05060a');
    g.fillStyle = bg;
    g.fillRect(0, y, w, h);
    g.globalAlpha = bg.startsWith('#e') || bg.startsWith('#f') ? 0.12 : 0.55;
    g.fillStyle = grad;
    g.fillRect(0, y, w, h);
    g.globalAlpha = 1;
    g.strokeStyle = fg;
    g.fillStyle = fg;
    g.lineWidth = 12;
    g.lineCap = 'round';
    const ax = 860;
    const ay = y + 122;
    if (art === 'eye') {
      g.beginPath();
      g.moveTo(ax - 120, ay);
      g.quadraticCurveTo(ax, ay - 110, ax + 120, ay);
      g.quadraticCurveTo(ax, ay + 110, ax - 120, ay);
      g.stroke();
      g.beginPath();
      g.arc(ax, ay, 36, 0, 7);
      g.fill();
    } else if (art === 'car') {
      g.beginPath();
      g.moveTo(ax - 130, ay + 40);
      g.lineTo(ax - 110, ay);
      g.quadraticCurveTo(ax - 20, ay - 70, ax + 50, ay - 30);
      g.lineTo(ax + 130, ay + 5);
      g.lineTo(ax + 130, ay + 40);
      g.closePath();
      g.fill();
      g.fillStyle = bg;
      for (const k of [-70, 75]) {
        g.beginPath();
        g.arc(ax + k, ay + 42, 28, 0, 7);
        g.fill();
        g.stroke();
      }
    } else if (art === 'can') {
      g.fillRect(ax - 45, ay - 90, 90, 185);
      g.fillStyle = bg;
      g.beginPath();
      g.moveTo(ax + 12, ay - 70);
      g.lineTo(ax - 28, ay + 14);
      g.lineTo(ax, ay + 14);
      g.lineTo(ax - 12, ay + 74);
      g.lineTo(ax + 30, ay - 12);
      g.lineTo(ax + 2, ay - 12);
      g.fill();
    } else if (art === 'sun') {
      g.beginPath();
      g.arc(ax, ay + 40, 80, Math.PI, Math.PI * 2);
      g.fill();
      for (let k = 0; k < 3; k++) g.fillRect(ax - 120 + k * 16, ay + 52 + k * 22, 240 - k * 32, 9);
    } else {
      for (let k = 0; k < 15; k++) {
        const hh = 24 + Math.abs(Math.sin(k * 1.9)) * 140;
        g.fillRect(ax - 130 + k * 18, ay - hh / 2, 10, hh);
      }
    }
    g.fillStyle = fg;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    fit(g, head, 650, 104, `italic 900 #px ${CONDENSED}`);
    g.fillText(head, 48, y + 108);
    fit(g, sub, 640, 36, `700 #px ${CONDENSED}`);
    g.fillText(sub, 52, y + 192);
    g.restore();
    ads.push({
      u0: 0.002,
      v0: 1 - (y + h - 3) / H,
      u1: 0.998,
      v1: 1 - (y + 3) / H,
      color: 0xffffff,
      aspect: 4,
      tube: false,
    });
  });
  return { texture: canvasTexture(c), ads };
}
