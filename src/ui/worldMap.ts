import { EQUATOR, climateAt, climateAxes, inlandAt, latOf, loadEnv, loadRaw, mercX, mercY, seaAt, type Env } from '../world/earth.ts';
import { MapView, bearing, landColor, seaColor } from '../world/mapView.ts';
import { PLACES, type Place } from '../world/places.ts';
import { smoothstep } from '../world/noise.ts';

type LatLon = { lat: number; lon: number };
/** names.json, see scripts/bake-map.py. */
interface Names { countries: [string, number, number, number][]; cities: [string, number, number, number][]; borders: number[][] }
interface Tile { image: HTMLCanvasElement; h: Float32Array; used: number }

const N = 256, KEEP = 160, AT_ONCE = 8;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** The tile that holds a place, and where in it (0..1). */
function tileAt(at: LatLon, z: number): { z: number; x: number; y: number; u: number; v: number } {
  const n = 2 ** z, u = (mercX(at.lon) % 1) * n, v = mercY(at.lat) * n;
  return { z, x: Math.floor(u), y: Math.floor(v), u: u % 1, v: v % 1 };
}

/**
 * World map to choose a real place on. It is painted here, from the same elevation tiles and climate
 * data the terrain uses, so it needs no map service.
 */
export class WorldMap {
  private view = new MapView();
  private dialog = $<HTMLDialogElement>('map');
  private canvas = $<HTMLCanvasElement>('map-canvas');
  private g = this.canvas.getContext('2d')!;
  private env: Env | null = null;
  private names: Names | null = null;
  private tiles = new Map<string, Tile>();
  private loading = new Set<string>();
  /** When a failed tile may be asked for again. */
  private failed = new Map<string, number>();
  private wanted: { z: number; x: number; y: number }[] = [];
  private here: (LatLon & { yaw: number }) | null = null;
  private pick: LatLon | Place | null = null;
  private hover: Place | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private moved = 0;
  private started = false;
  private queued = false;
  private frame = 0;
  private base: string;
  private onPick: (at: LatLon | Place) => void;

  /** `onClose` runs whenever the map closes, also without a choice. */
  constructor(base: string, onPick: (at: LatLon | Place) => void, onClose: () => void) {
    this.base = base; this.onPick = onPick;
    const c = this.canvas, d = this.dialog;
    $('map-close').onclick = () => d.close();
    $('map-go').onclick = () => this.go();
    $('map-in').onclick = () => { this.view.zoomBy(1); this.redraw(); };
    $('map-out').onclick = () => { this.view.zoomBy(-1); this.redraw(); };
    d.addEventListener('close', () => { this.pointers.clear(); onClose(); });
    // The keys belong to the map now, not to the camera behind it.
    d.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.target === c) this.key(e); });
    window.addEventListener('resize', () => { if (this.isOpen) this.resize(); });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const step = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
      this.view.zoomBy(Math.max(-0.6, Math.min(0.6, -step / 240)), e.offsetX, e.offsetY);
      this.redraw();
    }, { passive: false });
    c.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      c.setPointerCapture(e.pointerId);
      if (!this.pointers.size) this.moved = 0; else this.moved = 99; // a second finger: no choice
      this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    });
    c.addEventListener('pointermove', (e) => this.move(e));
    const up = (e: PointerEvent) => {
      if (!this.pointers.delete(e.pointerId)) return;
      c.classList.remove('dragging');
      if (e.type === 'pointerup' && !this.pointers.size && this.moved < 8) this.choose(e.offsetX, e.offsetY, e.pointerType === 'mouse' ? 11 : 20);
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('dblclick', (e) => { this.view.zoomBy(1.5, e.offsetX, e.offsetY); this.redraw(); });
  }

  get isOpen(): boolean { return this.dialog.open; }

  /** `here`: where the camera is, if it is on Earth. */
  open(here: (LatLon & { yaw: number }) | null): void {
    if (this.isOpen) return;
    document.exitPointerLock?.();
    this.here = here; this.pick = this.hover = null;
    this.dialog.showModal();
    this.canvas.focus();
    this.resize();
    if (here) this.view.center(here.lat, here.lon, Math.max(this.view.zoom, 5.5));
    else if (!this.started) this.view.center(25, 20, this.view.minZoom + 0.3);
    this.started = true;
    this.describe();
    if (!this.env) loadEnv(this.base).then((e) => {
      if (!e) return;
      this.env = e; this.tiles.clear(); // painted without land mask and climate so far
      this.describe(); this.redraw();
    });
    if (!this.names) fetch(`${this.base}names.json`).then((r) => (r.ok ? r.json() : null)).then((n: Names | null) => { this.names = n; this.describe(); this.redraw(); }).catch(() => { /* the map works without names */ });
  }

  private go(): void {
    const at = this.pick;
    if (!at) return;
    this.dialog.close();
    this.onPick('name' in at ? at : { lat: Number(at.lat.toFixed(4)), lon: Number(at.lon.toFixed(4)) });
  }

  // ---------------------------------------------------------------- input
  private key(e: KeyboardEvent): void {
    const v = this.view, step = 90;
    if (e.key === 'ArrowLeft') v.pan(step, 0);
    else if (e.key === 'ArrowRight') v.pan(-step, 0);
    else if (e.key === 'ArrowUp') v.pan(0, step);
    else if (e.key === 'ArrowDown') v.pan(0, -step);
    else if (e.key === '+' || e.key === '=') v.zoomBy(0.5);
    else if (e.key === '-') v.zoomBy(-0.5);
    else if (e.key === ' ') this.choose(v.w / 2, v.h / 2, 11);
    else if (e.key === 'Enter') { this.go(); return; }
    else return;
    e.preventDefault();
    this.redraw();
  }

  private move(e: PointerEvent): void {
    const last = this.pointers.get(e.pointerId);
    if (!last) {
      const over = e.pointerType === 'mouse' ? this.landmark(e.offsetX, e.offsetY, 11) : null;
      if (over !== this.hover) { this.hover = over; this.redraw(); }
      return;
    }
    const dx = e.offsetX - last.x, dy = e.offsetY - last.y;
    this.moved += Math.abs(dx) + Math.abs(dy);
    if (this.pointers.size === 1) {
      if (this.moved >= 8) { this.canvas.classList.add('dragging'); this.view.pan(dx, dy); }
    } else {
      // Two fingers: move with their middle, zoom with their distance.
      const other = [...this.pointers].find(([id]) => id !== e.pointerId)![1];
      const before = Math.hypot(last.x - other.x, last.y - other.y), now = Math.hypot(e.offsetX - other.x, e.offsetY - other.y);
      this.view.pan(dx / 2, dy / 2);
      if (before > 1 && now > 1) this.view.zoomBy(Math.log2(now / before), (e.offsetX + other.x) / 2, (e.offsetY + other.y) / 2);
    }
    last.x = e.offsetX; last.y = e.offsetY;
    this.redraw();
  }

  private landmark(x: number, y: number, reach: number): Place | null {
    let best: Place | null = null;
    for (const p of PLACES) {
      const s = this.view.toScreen(p.lat, p.lon), d = Math.hypot(s.x - x, s.y - y);
      if (d < reach) { reach = d; best = p; }
    }
    return best;
  }

  private choose(x: number, y: number, reach: number): void {
    const at = this.landmark(x, y, reach) ?? this.view.toGeo(x, y);
    if (!at) return;
    this.pick = at;
    this.describe();
    this.redraw();
  }

  // ---------------------------------------------------------------- chosen place
  /** Height at a place from the sharpest tile at hand. */
  private heightAt(at: LatLon): number | null {
    for (let z = 13; z >= 0; z--) {
      const { x, y, u, v } = tileAt(at, z), t = this.tiles.get(`${z}/${x}/${y}`);
      if (t) return t.h[Math.floor(v * N) * N + Math.floor(u * N)];
    }
    return null;
  }

  private describe(): void {
    const at = this.pick;
    $<HTMLButtonElement>('map-go').disabled = !at;
    if (!at) {
      $('map-name').textContent = 'Click or tap anywhere on the map';
      $('map-facts').textContent = 'Drag to move, scroll or pinch to zoom. Yellow dots are landmarks.';
      return;
    }
    const coords = `${Math.abs(at.lat).toFixed(3)}° ${at.lat < 0 ? 'S' : 'N'}, ${Math.abs(at.lon).toFixed(3)}° ${at.lon < 0 ? 'W' : 'E'}`;
    let name = 'name' in at ? at.name : coords;
    const facts: string[] = 'name' in at ? [coords] : [];
    if (!('name' in at) && this.names) {
      let near = { km: 300, to: '' }, city = '';
      for (const [n, lat, lon] of this.names.cities) { const b = bearing({ lat, lon }, at); if (b.km < near.km) { near = b; city = n; } }
      if (city) { facts.push(name); name = near.km < 8 ? city : `${near.km.toFixed(0)} km ${near.to} of ${city}`; }
    }
    const h = this.heightAt(at);
    if (h !== null) {
      const level = seaAt(at.lat, at.lon), sea = this.env && inlandAt(this.env, at.lat, at.lon) < 0.75 && h <= level + 0.5;
      const c = [0, 0, 0];
      climateAt(this.env, at.lat, at.lon, c);
      facts.push(sea ? `sea, about ${(level - h).toFixed(0)} m deep` : `about ${h.toFixed(0)} m high` + (this.env ? ` · ${(c[0] - Math.max(0, h) * 0.0065).toFixed(0)} °C · ${c[2].toFixed(0)} mm rain a year` : ''));
    }
    $('map-name').textContent = name;
    $('map-facts').textContent = facts.join('\n');
  }

  // ---------------------------------------------------------------- tiles
  private fetchTiles(): void {
    for (const { z, x, y } of this.wanted) {
      if (this.loading.size >= AT_ONCE) return;
      const key = `${z}/${x}/${y}`;
      if (this.tiles.has(key) || this.loading.has(key) || (this.failed.get(key) ?? 0) > performance.now()) continue;
      this.loading.add(key);
      const env = this.env;
      loadRaw(z, x, y).then((h) => {
        this.loading.delete(key);
        if (env === this.env) {
          this.tiles.set(key, { image: this.paint(h, z, x, y), h, used: this.frame });
          if (this.pick) this.describe();
        }
        this.redraw();
      }).catch(() => {
        this.loading.delete(key);
        this.failed.set(key, performance.now() + 5000);
        setTimeout(() => this.redraw(), 5100);
      });
    }
  }

  private paint(h: Float32Array, z: number, x: number, y: number): HTMLCanvasElement {
    const n = 2 ** z, C = 32, px = (EQUATOR * Math.cos((latOf((y + 0.5) / n) * Math.PI) / 180)) / (n * N);
    // Climate on a coarse grid; heights decide the rest per pixel.
    const grid = new Float32Array((C + 1) * (C + 1) * 3), c = [0, 0, 0];
    for (let b = 0; b <= C; b++) for (let a = 0; a <= C; a++) {
      climateAt(this.env, latOf((y + b / C) / n), ((x + a / C) / n) * 360 - 180, c);
      grid.set([climateAxes(c[0], c[1], c[2]).m, c[1], 0], (b * (C + 1) + a) * 3);
    }
    const read = (o: number, fx: number, fy: number) => {
      const a = Math.min(C - 1, Math.floor(fx)), b = Math.min(C - 1, Math.floor(fy)), u = fx - a, v = fy - b, k = (b * (C + 1) + a) * 3 + o, r = (C + 1) * 3;
      return (grid[k] * (1 - u) + grid[k + 3] * u) * (1 - v) + (grid[k + r] * (1 - u) + grid[k + r + 3] * u) * v;
    };
    const image = document.createElement('canvas');
    image.width = image.height = N;
    const g = image.getContext('2d')!, img = g.createImageData(N, N), d = img.data;
    // Small scales flatten the relief: exaggerate it there.
    const steep = (px / 60) ** 0.55 / px;
    for (let j = 0; j < N; j++) {
      const lat = latOf((y + (j + 0.5) / N) / n);
      for (let i = 0; i < N; i++) {
        const k = j * N + i, lon = ((x + (i + 0.5) / N) / n) * 360 - 180, e = h[k], level = seaAt(lat, lon);
        const wet = e <= level + 0.5 && inlandAt(this.env, lat, lon) < 0.75;
        const dx = h[i < N - 1 ? k + 1 : k] - h[i > 0 ? k - 1 : k], dy = h[j < N - 1 ? k + N : k] - h[j > 0 ? k - N : k];
        const col = wet ? seaColor(level - e) : landColor(read(0, (i + 0.5) / N * C, (j + 0.5) / N * C), read(1, (i + 0.5) / N * C, (j + 0.5) / N * C) - Math.max(0, e) * 0.0065, e);
        // Light from the northwest.
        const s = Math.max(-1, Math.min(1, ((dx + dy) / 2) * steep * (wet ? 0.35 : 1))), light = 1 + s * (s > 0 ? 0.22 : 0.5);
        d[k * 4] = col[0] * light; d[k * 4 + 1] = col[1] * light; d[k * 4 + 2] = col[2] * light; d[k * 4 + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return image;
  }

  // ---------------------------------------------------------------- drawing
  private resize(): void {
    const w = this.dialog.clientWidth, h = this.dialog.clientHeight, r = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(w * r); this.canvas.height = Math.round(h * r);
    this.view.resize(w, h);
    this.redraw();
  }

  private redraw(): void {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; if (this.isOpen) this.draw(); });
  }

  private draw(): void {
    const { g, view: v } = this, r = this.canvas.width / v.w;
    this.frame++;
    g.setTransform(r, 0, 0, r, 0, 0);
    g.fillStyle = '#22436b';
    g.fillRect(0, 0, v.w, v.h);
    g.imageSmoothingEnabled = true;
    const spots = v.tiles(r);
    for (const { z, x, y, sx, sy, size } of spots) {
      // Until a tile is there, the matching part of a coarser one fills its place.
      for (let up = 0; up <= z; up++) {
        const t = this.tiles.get(`${z - up}/${x >> up}/${y >> up}`);
        if (!t) continue;
        const part = N / 2 ** up;
        t.used = this.frame;
        g.drawImage(t.image, (x % 2 ** up) * part, (y % 2 ** up) * part, part, part, sx, sy, size + 0.6, size + 0.6);
        break;
      }
    }
    // Coarse stand-ins first, they are few and quickly there.
    const low = new Map<string, { z: number; x: number; y: number }>();
    for (const { z, x, y } of spots) if (z > 3) low.set(`${x >> (z - 3)}/${y >> (z - 3)}`, { z: 3, x: x >> (z - 3), y: y >> (z - 3) });
    this.wanted = [...low.values(), ...spots];
    // A sharp tile at the chosen place, for its true height.
    if (this.pick) this.wanted.unshift(tileAt(this.pick, 11));
    this.fetchTiles();
    if (this.tiles.size > KEEP) for (const [key] of [...this.tiles].sort((a, b) => a[1].used - b[1].used).slice(0, this.tiles.size - KEEP)) this.tiles.delete(key);

    this.drawBorders();
    this.drawNames();
    if (this.here) this.drawHere(this.here);
    if (this.pick) this.drawPin(this.pick);
  }

  private drawBorders(): void {
    const { g, view: v } = this;
    // They are drawn for overview maps: too coarse from close up.
    const alpha = 0.5 * (1 - smoothstep(6.5, 8.5, v.zoom));
    if (!this.names || alpha <= 0) return;
    g.strokeStyle = `rgba(40, 34, 48, ${alpha})`;
    g.lineWidth = 1;
    g.beginPath();
    for (const b of this.names.borders) {
      let x = b[0], y = b[1], last = v.toScreen(y / 100, x / 100);
      g.moveTo(last.x, last.y);
      for (let k = 2; k < b.length; k += 2) {
        x += b[k]; y += b[k + 1];
        const p = v.toScreen(y / 100, x / 100);
        if (Math.abs(p.x - last.x) > v.scale / 2) g.moveTo(p.x, p.y); else g.lineTo(p.x, p.y); // not across the whole map
        last = p;
      }
    }
    g.stroke();
  }

  private drawNames(): void {
    const { g, view: v } = this, taken: number[][] = [];
    const free = (x: number, y: number, w: number, h: number): boolean => {
      if (x < 2 || y < 2 || x + w > v.w - 2 || y + h > v.h - 2 || taken.some(([a, b, c, d]) => x < a + c && a < x + w && y < b + d && b < y + h)) return false;
      taken.push([x, y, w, h]);
      return true;
    };
    const text = (s: string, x: number, y: number, color: string) => { g.lineWidth = 3; g.strokeStyle = 'rgba(12, 18, 26, 0.75)'; g.strokeText(s, x, y); g.fillStyle = color; g.fillText(s, x, y); };
    g.lineJoin = 'round'; g.textBaseline = 'middle'; g.textAlign = 'left';
    const seen = (p: { x: number; y: number }) => p.x > -10 && p.y > -10 && p.x < v.w + 10 && p.y < v.h + 10;

    const marks = PLACES.map((p) => ({ p, s: v.toScreen(p.lat, p.lon) })).filter((m) => seen(m.s));
    for (const { p, s } of marks) {
      const big = p === this.hover || p === this.pick;
      taken.push([s.x - 6, s.y - 6, 12, 12]);
      g.beginPath(); g.arc(s.x, s.y, big ? 7 : 5, 0, 7);
      g.fillStyle = '#ffd257'; g.fill();
      g.lineWidth = 1.5; g.strokeStyle = 'rgba(12, 18, 26, 0.85)'; g.stroke();
    }
    const label = (p: Place, s: { x: number; y: number }, always: boolean) => {
      const name = p.name.split(',')[0], w = g.measureText(name).width;
      const x = s.x + 10 + w > v.w - 4 ? s.x - 10 - w : s.x + 10;
      if (free(x, s.y - 8, w, 16) || always) text(name, x, s.y, '#ffe39a');
    };
    g.font = '600 12px system-ui, sans-serif';
    for (const { p, s } of marks) if (p === this.hover || p === this.pick) label(p, s, true);
    if (!this.names) return;
    g.font = '600 13px system-ui, sans-serif';
    for (const [name, lat, lon, from] of this.names.countries) {
      if (v.zoom < from - 0.2 || v.zoom > 8) continue;
      const s = v.toScreen(lat, lon), w = g.measureText(name).width;
      if (seen(s) && free(s.x - w / 2 - 3, s.y - 9, w + 6, 18)) text(name, s.x - w / 2, s.y, '#ffffff');
    }
    g.font = '600 12px system-ui, sans-serif';
    if (v.zoom > 3.6) for (const { p, s } of marks) if (p !== this.hover && p !== this.pick) label(p, s, false);
    g.font = '12px system-ui, sans-serif';
    for (const [name, lat, lon, rank] of this.names.cities) {
      if (v.zoom < 3.4 + rank * 0.6) break; // sorted by importance
      const s = v.toScreen(lat, lon);
      if (!seen(s)) continue;
      const w = g.measureText(name).width;
      if (!free(s.x - 3, s.y - 8, w + 10, 16)) continue;
      g.beginPath(); g.arc(s.x, s.y, 2.2, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 1; g.strokeStyle = '#1a222c'; g.stroke();
      text(name, s.x + 6, s.y, '#e3e9ee');
    }
  }

  /** The camera: an arrow in the direction it looks. */
  private drawHere(at: LatLon & { yaw: number }): void {
    const { g } = this, s = this.view.toScreen(at.lat, at.lon);
    g.save();
    g.translate(s.x, s.y); g.rotate(-at.yaw);
    g.beginPath(); g.moveTo(0, -11); g.lineTo(8, 9); g.lineTo(0, 4); g.lineTo(-8, 9); g.closePath();
    g.fillStyle = '#4aa8ff'; g.fill();
    g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke();
    g.restore();
  }

  private drawPin(at: LatLon): void {
    const { g } = this, s = this.view.toScreen(at.lat, at.lon);
    g.beginPath(); g.moveTo(s.x, s.y);
    g.bezierCurveTo(s.x - 3, s.y - 12, s.x - 11, s.y - 15, s.x - 11, s.y - 24);
    g.arc(s.x, s.y - 24, 11, Math.PI, 0);
    g.bezierCurveTo(s.x + 11, s.y - 15, s.x + 3, s.y - 12, s.x, s.y);
    g.fillStyle = '#e8483f'; g.fill();
    g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke();
    g.beginPath(); g.arc(s.x, s.y - 24, 4, 0, 7); g.fillStyle = '#fff'; g.fill();
  }
}
