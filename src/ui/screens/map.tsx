/** City map: pan, zoom, filter, pick an event, set a route, jump to a garage. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { EVENTS } from '../../content/events';
import type { EventDef } from '../../contracts/sim';
import type { Poi, World } from '../../contracts/world';
import { WORLD_HALF } from '../../contracts/world';
import { sticks } from '../bindings';
import { DISTRICTS, EVENT_TYPES, MEDALS } from '../copy';
import { useUi } from '../ctx';
import { money, num } from '../format';
import { mapArt } from '../map/art';
import { drawMark, MarkIcon, type MarkKind } from '../map/marks';
import { Btn, Hints, ScreenFrame } from '../parts';

type Filter = 'events' | 'garages' | 'shops' | 'speed' | 'finds';
const FILTERS: Array<{ id: Filter; label: string; mark: MarkKind }> = [
  { id: 'events', label: 'Events', mark: 'event' },
  { id: 'garages', label: 'Garages', mark: 'garage' },
  { id: 'shops', label: 'Dealers', mark: 'shop' },
  { id: 'speed', label: 'Cameras and jumps', mark: 'speedcam' },
  { id: 'finds', label: 'Finds', mark: 'shard' },
];

interface Pin {
  key: string;
  kind: MarkKind;
  x: number;
  z: number;
  name: string;
  event?: EventDef;
  poi?: Poi;
}

const MIN_ZOOM = 0.08;
const MAX_ZOOM = 1.4;

function pins(
  world: World,
  available: string[],
  medals: Record<string, number>,
  found: string[],
  filters: Set<Filter>,
): Pin[] {
  const out: Pin[] = [];
  for (const p of world.pois) {
    const seen = found.includes(p.id);
    let kind: MarkKind | null = null;
    if (p.kind === 'garage' && filters.has('garages')) kind = 'garage';
    else if (p.kind === 'shop' && filters.has('shops')) kind = 'shop';
    else if ((p.kind === 'speedcam' || p.kind === 'jump') && filters.has('speed')) kind = p.kind;
    else if ((p.kind === 'shard' || p.kind === 'billboard') && filters.has('finds') && seen) kind = p.kind;
    if (kind) out.push({ key: p.id, kind, x: p.x, z: p.z, name: p.name, poi: p });
  }
  if (filters.has('events')) {
    for (const id of available) {
      const e = EVENTS.find((v) => v.id === id);
      const w = e?.waypoints[0];
      if (!e || !w) continue;
      const kind: MarkKind = e.boss ? 'boss' : medals[e.id] ? 'event-won' : 'event';
      out.push({ key: e.id, kind, x: w.x, z: w.z, name: e.name, event: e });
    }
  }
  return out;
}

export function MapScreen() {
  const { store, actions } = useUi();
  const world = store.roads.value;
  const save = store.save.value;
  const available = store.available.value;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const view = useRef({ x: store.hud.x, z: store.hud.z, zoom: 0.28, dirty: true });
  const [filters, setFilters] = useState<Set<Filter>>(() => new Set<Filter>(['events', 'garages', 'shops', 'speed']));
  const [sel, setSel] = useState<Pin | null>(null);
  // Same figures as the briefing: dusk pays more cash and less rep.
  const dusk = save?.timeOfDay === 'dusk';

  const all = world ? pins(world, available, save?.medals ?? {}, save?.found ?? [], filters) : [];
  const state = useRef({ all, sel });
  state.current = { all, sel };
  view.current.dirty = true;

  const zoomAt = (k: number, sx?: number, sy?: number): void => {
    const v = view.current;
    const c = canvasRef.current;
    if (!c) return;
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * k));
    const ox = (sx ?? c.clientWidth / 2) - c.clientWidth / 2;
    const oy = (sy ?? c.clientHeight / 2) - c.clientHeight / 2;
    v.x += ox / v.zoom - ox / next;
    v.z += oy / v.zoom - oy / next;
    v.zoom = next;
    v.dirty = true;
  };
  const pan = (dx: number, dy: number): void => {
    const v = view.current;
    v.x = Math.min(WORLD_HALF, Math.max(-WORLD_HALF, v.x - dx / v.zoom));
    v.z = Math.min(WORLD_HALF, Math.max(-WORLD_HALF, v.z - dy / v.zoom));
    v.dirty = true;
  };

  // The first row takes focus on open: the map should still start on you.
  const opened = useRef(false);
  const focusPin = (p: Pin): void => {
    setSel(p);
    if (!opened.current) {
      opened.current = true;
      return;
    }
    const v = view.current;
    v.x = p.x;
    v.z = p.z;
    v.dirty = true;
  };

  // ---- drawing
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !world) return;
    const art = mapArt(world);
    const g = canvas.getContext('2d')!;
    let raf = 0;
    let last = performance.now();
    const draw = (now: number): void => {
      raf = requestAnimationFrame(draw);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (sticks.rx || sticks.ry) pan(-sticks.rx * 700 * dt, -sticks.ry * 700 * dt);
      const v = view.current;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.round(canvas.clientWidth * dpr);
      const h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        v.dirty = true;
      }
      if (!v.dirty) return;
      v.dirty = false;
      const k = v.zoom * dpr;
      const sx = (x: number): number => w / 2 + (x - v.x) * k;
      const sy = (z: number): number => h / 2 + (z - v.z) * k;
      g.clearRect(0, 0, w, h);
      g.drawImage(art.canvas, sx(-WORLD_HALF), sy(-WORLD_HALF), WORLD_HALF * 2 * k, WORLD_HALF * 2 * k);

      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `italic 800 ${Math.round(Math.max(14, Math.min(34, v.zoom * 90)) * dpr)}px 'Barlow Condensed', sans-serif`;
      for (const d of art.districts) {
        const name = DISTRICTS[d.id].toUpperCase();
        g.lineWidth = 5 * dpr;
        g.strokeStyle = 'rgba(7,7,11,.8)';
        g.strokeText(name, sx(d.x), sy(d.z));
        g.fillStyle = 'rgba(242,238,232,.72)';
        g.fillText(name, sx(d.x), sy(d.z));
      }

      const hud = store.hud;
      const gps = hud.gps;
      if (gps.length >= 4) {
        g.beginPath();
        g.moveTo(sx(gps[0]!), sy(gps[1]!));
        for (let i = 2; i < gps.length; i += 2) g.lineTo(sx(gps[i]!), sy(gps[i + 1]!));
        g.lineJoin = 'round';
        g.lineCap = 'round';
        g.strokeStyle = 'rgba(54,224,255,.35)';
        g.lineWidth = 10 * dpr;
        g.stroke();
        g.strokeStyle = '#36e0ff';
        g.lineWidth = 4 * dpr;
        g.stroke();
        drawMark(g, 'waypoint', sx(gps[gps.length - 2]!), sy(gps[gps.length - 1]!) - 12 * dpr, 28 * dpr);
      }

      const { all: list, sel: picked } = state.current;
      const size = Math.max(15, Math.min(24, 11 + v.zoom * 20)) * dpr;
      for (const p of list) drawMark(g, p.kind, sx(p.x), sy(p.z), p.kind === 'boss' ? size * 1.35 : size);
      if (picked) {
        g.beginPath();
        g.arc(sx(picked.x), sy(picked.z), size * 1.1, 0, Math.PI * 2);
        g.strokeStyle = '#ffffff';
        g.lineWidth = 2 * dpr;
        g.stroke();
      }

      // You: an arrow pointing the way the car faces.
      g.save();
      g.translate(sx(hud.x), sy(hud.z));
      g.rotate(Math.PI - hud.heading);
      g.beginPath();
      g.moveTo(0, -13 * dpr);
      g.lineTo(9 * dpr, 10 * dpr);
      g.lineTo(0, 5 * dpr);
      g.lineTo(-9 * dpr, 10 * dpr);
      g.closePath();
      g.fillStyle = '#ffffff';
      g.strokeStyle = '#07070b';
      g.lineWidth = 3 * dpr;
      g.stroke();
      g.fill();
      g.restore();
    };
    raf = requestAnimationFrame(draw);
    document.fonts.ready.then(() => {
      view.current.dirty = true;
    });
    const resize = (): void => {
      view.current.dirty = true;
    };
    window.addEventListener('resize', resize);
    const pad = (e: Event): void => {
      const code = (e as CustomEvent<{ code: string }>).detail.code;
      if (code === 'Pad7') zoomAt(1.3);
      else if (code === 'Pad6') zoomAt(1 / 1.3);
    };
    window.addEventListener('bh-nav', pad);
    const key = (e: KeyboardEvent): void => {
      if (e.code === 'Equal' || e.code === 'NumpadAdd') zoomAt(1.3);
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract') zoomAt(1 / 1.3);
    };
    window.addEventListener('keydown', key);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('bh-nav', pad);
      window.removeEventListener('keydown', key);
    };
  }, [world]);

  // ---- pointer: drag to pan, pinch to zoom, tap to pick
  const pointers = useRef(new Map<number, { x: number; y: number; sx: number; sy: number; moved: boolean }>());
  const down = (e: PointerEvent): void => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      sx: e.clientX,
      sy: e.clientY,
      moved: pointers.current.size > 0,
    });
  };
  const moveP = (e: PointerEvent): void => {
    const p = pointers.current.get(e.pointerId);
    if (!p) return;
    if (pointers.current.size === 1) pan(e.clientX - p.x, e.clientY - p.y);
    else {
      let other = p;
      for (const [id, q] of pointers.current) if (id !== e.pointerId) other = q;
      const before = Math.hypot(p.x - other.x, p.y - other.y);
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      const r = canvasRef.current!.getBoundingClientRect();
      if (before > 10) zoomAt(after / before, (e.clientX + other.x) / 2 - r.left, (e.clientY + other.y) / 2 - r.top);
      p.moved = other.moved = true;
    }
    p.x = e.clientX;
    p.y = e.clientY;
    if (Math.hypot(p.x - p.sx, p.y - p.sy) > 8) p.moved = true;
  };
  const up = (e: PointerEvent): void => {
    const p = pointers.current.get(e.pointerId);
    pointers.current.delete(e.pointerId);
    if (!p || p.moved || e.type === 'pointercancel') return;
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    const v = view.current;
    const x = v.x + (e.clientX - r.left - r.width / 2) / v.zoom;
    const z = v.z + (e.clientY - r.top - r.height / 2) / v.zoom;
    let best: Pin | null = null;
    let bd = (26 / v.zoom) ** 2;
    for (const pin of state.current.all) {
      const d = (pin.x - x) ** 2 + (pin.z - z) ** 2;
      if (d < bd) {
        bd = d;
        best = pin;
      }
    }
    setSel(best ?? { key: 'point', kind: 'waypoint', x, z, name: 'Marked spot' });
    view.current.dirty = true;
  };

  const garagesFound = world?.pois.filter((p) => p.kind === 'garage' && save?.found.includes(p.id)) ?? [];
  const events = all.filter((p) => p.event);
  const e = sel?.event;
  const canTravel = sel?.poi?.kind === 'garage' && !!save?.found.includes(sel.poi.id);

  return (
    <ScreenFrame
      name="map"
      title="City map"
      scrim="clear"
      hints={
        <Hints
          extra={[
            ['Pad7', 'Equal', 'Zoom in'],
            ['Pad6', 'Minus', 'Zoom out'],
          ]}
        />
      }
    >
      <canvas
        ref={canvasRef}
        class="citymap"
        aria-label="Map of Port Solace"
        role="img"
        onPointerDown={down}
        onPointerMove={moveP}
        onPointerUp={up}
        onPointerCancel={up}
        onWheel={(ev) => {
          const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
          zoomAt(ev.deltaY > 0 ? 1 / 1.18 : 1.18, ev.clientX - r.left, ev.clientY - r.top);
        }}
      />
      <fieldset class="legend" aria-label="Show on map">
        {FILTERS.map((f) => (
          <button
            type="button"
            key={f.id}
            class="chip"
            data-nav=""
            data-key={`filter-${f.id}`}
            aria-pressed={filters.has(f.id)}
            onClick={() => {
              const next = new Set(filters);
              if (!next.delete(f.id)) next.add(f.id);
              setFilters(next);
            }}
          >
            <MarkIcon kind={f.mark} />
            <span>{f.label}</span>
          </button>
        ))}
      </fieldset>
      <div class="zoom">
        <button type="button" aria-label="Zoom in" onClick={() => zoomAt(1.35)}>
          +
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.35)}>
          −
        </button>
      </div>
      <aside class="map-side">
        {sel && (
          <div class="map-sel" aria-live="polite">
            <p class="eyebrow">
              <MarkIcon kind={sel.kind} />
              {e
                ? e.boss
                  ? 'Keeper duel'
                  : EVENT_TYPES[e.type].name
                : sel.poi
                  ? DISTRICTS[sel.poi.district]
                  : 'Waypoint'}
            </p>
            <h2>{sel.name}</h2>
            {e && (
              <>
                <p>{EVENT_TYPES[e.type].how}</p>
                <p class="meta">
                  {money(Math.round(e.cash * (dusk ? 1.5 : 1)))} · {num(Math.round(e.rep * (dusk ? 0.5 : 1)))} rep
                  {save?.medals[e.id] ? ` · best: ${MEDALS[save.medals[e.id]!]}` : ''}
                </p>
              </>
            )}
            <div class="actions">
              <Btn kind="go" id="gps" onClick={() => actions.setGps(sel.x, sel.z)}>
                Set route
              </Btn>
              {canTravel && (
                <Btn id="travel" onClick={() => actions.fastTravel(sel.poi!.id)}>
                  Fast travel
                </Btn>
              )}
              {store.hud.gps.length > 0 && (
                <Btn
                  id="cleargps"
                  onClick={() => {
                    actions.clearGps();
                    view.current.dirty = true;
                  }}
                >
                  Clear route
                </Btn>
              )}
            </div>
          </div>
        )}
        <div class="scroll map-list">
          {events.length > 0 && <p class="eyebrow">Events open to you</p>}
          {events.map((p, i) => (
            <button
              type="button"
              key={p.key}
              class={`maprow${sel?.key === p.key ? ' sel' : ''}`}
              data-nav=""
              data-key={`map-${p.key}`}
              data-autofocus={i === 0 ? '' : undefined}
              onFocus={() => focusPin(p)}
              onClick={() => {
                focusPin(p);
                actions.setGps(p.x, p.z);
              }}
            >
              <MarkIcon kind={p.kind} />
              <span>
                <b>{p.name}</b>
                <small>
                  {EVENT_TYPES[p.event!.type].name} · {DISTRICTS[p.event!.district]}
                </small>
              </span>
            </button>
          ))}
          <p class="eyebrow">Your garages</p>
          {garagesFound.map((p) => (
            <button
              type="button"
              key={p.id}
              class={`maprow${sel?.key === p.id ? ' sel' : ''}`}
              data-nav=""
              data-key={`map-${p.id}`}
              onFocus={() => focusPin({ key: p.id, kind: 'garage', x: p.x, z: p.z, name: p.name, poi: p })}
              onClick={() => focusPin({ key: p.id, kind: 'garage', x: p.x, z: p.z, name: p.name, poi: p })}
            >
              <MarkIcon kind="garage" />
              <span>
                <b>{p.name}</b>
                <small>{DISTRICTS[p.district]}</small>
              </span>
            </button>
          ))}
          {garagesFound.length === 0 && (
            <p class="note">Drive into a garage once and you can jump back to it from here.</p>
          )}
        </div>
      </aside>
    </ScreenFrame>
  );
}
