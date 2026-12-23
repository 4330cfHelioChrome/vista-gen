import { clamp, lerp, smoothstep } from './noise.ts';
import { MAX_LAT, MIN_LAT, latOf, mercX, mercY } from './earth.ts';

const TILE = 256, MAX_ZOOM = 13;
const TOP = mercY(MAX_LAT), BOTTOM = mercY(MIN_LAT);

export interface TileSpot { z: number; x: number; y: number; /** Corner and size on the screen (px). */ sx: number; sy: number; size: number }

/** What part of the world map is on the screen. Pure math, in CSS pixels. */
export class MapView {
  /** Center in Web Mercator units (0..1). */
  cx = 0.5;
  cy = 0.4;
  zoom = 2;
  w = 1;
  h = 1;

  /** Pixels across the whole world. */
  get scale(): number { return TILE * 2 ** this.zoom; }
  /** Never show more than one world, nor beyond its usable top and bottom. */
  get minZoom(): number { return Math.log2(Math.max(this.w, this.h / (BOTTOM - TOP)) / TILE); }

  resize(w: number, h: number): void { this.w = Math.max(1, w); this.h = Math.max(1, h); this.settle(); }

  center(lat: number, lon: number, zoom = this.zoom): void {
    this.cx = mercX(lon); this.cy = mercY(clamp(lat, MIN_LAT, MAX_LAT)); this.zoom = zoom;
    this.settle();
  }

  pan(dx: number, dy: number): void { this.cx -= dx / this.scale; this.cy -= dy / this.scale; this.settle(); }

  /** Zoom while the place under (px, py) stays there. */
  zoomBy(d: number, px = this.w / 2, py = this.h / 2): void {
    const mx = this.cx + (px - this.w / 2) / this.scale, my = this.cy + (py - this.h / 2) / this.scale;
    this.zoom = clamp(this.zoom + d, this.minZoom, Math.max(this.minZoom, MAX_ZOOM));
    this.cx = mx - (px - this.w / 2) / this.scale; this.cy = my - (py - this.h / 2) / this.scale;
    this.settle();
  }

  private settle(): void {
    this.zoom = clamp(this.zoom, this.minZoom, Math.max(this.minZoom, MAX_ZOOM));
    this.cx -= Math.floor(this.cx);
    const half = this.h / 2 / this.scale;
    this.cy = clamp(this.cy, TOP + half, Math.max(TOP + half, BOTTOM - half));
  }

  toScreen(lat: number, lon: number): { x: number; y: number } {
    let dx = mercX(lon) - this.cx;
    dx -= Math.round(dx); // the copy nearest to the center
    return { x: this.w / 2 + dx * this.scale, y: this.h / 2 + (mercY(lat) - this.cy) * this.scale };
  }

  /** Null beyond the usable part of the map. */
  toGeo(px: number, py: number): { lat: number; lon: number } | null {
    const mx = this.cx + (px - this.w / 2) / this.scale, lat = latOf(this.cy + (py - this.h / 2) / this.scale);
    return lat < MIN_LAT || lat > MAX_LAT ? null : { lat, lon: (mx - Math.floor(mx)) * 360 - 180 };
  }

  /** Tiles that cover the screen, those in the middle first. */
  tiles(sharp = 1): TileSpot[] {
    const z = clamp(Math.round(this.zoom + Math.log2(sharp) * 0.5), 0, MAX_ZOOM), n = 2 ** z, size = this.scale / n, out: TileSpot[] = [];
    const left = this.cx * n - this.w / 2 / size, top = this.cy * n - this.h / 2 / size;
    for (let y = Math.max(0, Math.floor(top)); y < Math.min(n, top + this.h / size); y++) {
      for (let x = Math.floor(left); x < left + this.w / size; x++) out.push({ z, x: ((x % n) + n) % n, y, sx: (x - left) * size, sy: (y - top) * size, size });
    }
    const far = (t: TileSpot) => Math.hypot(t.sx + size / 2 - this.w / 2, t.sy + size / 2 - this.h / 2);
    return out.sort((a, b) => far(a) - far(b));
  }
}

type RGB = [number, number, number];
const mix = (a: RGB, b: RGB, k: number): RGB => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
const SAND: RGB = [219, 196, 148], STEPPE: RGB = [186, 180, 112], WOOD: RGB = [104, 146, 78], JUNGLE: RGB = [58, 118, 62];
const TUNDRA: RGB = [150, 156, 124], ROCK: RGB = [150, 138, 124], SNOW: RGB = [242, 246, 250];

/** Map color of land: `m` = moisture (0..1), `warm` = warmest month (C) at that height. */
export function landColor(m: number, warm: number, height: number): RGB {
  let c = mix(SAND, STEPPE, smoothstep(0.08, 0.3, m));
  c = mix(c, WOOD, smoothstep(0.3, 0.58, m));
  c = mix(c, JUNGLE, smoothstep(0.6, 0.9, m) * smoothstep(18, 25, warm));
  c = mix(c, TUNDRA, smoothstep(12, 6, warm));
  c = mix(c, ROCK, smoothstep(9, 4, warm) * smoothstep(900, 2500, height));
  return mix(c, SNOW, smoothstep(4, 0, warm));
}
export function seaColor(depth: number): RGB {
  return mix(mix([134, 184, 206], [72, 128, 170], smoothstep(0, 400, depth)), [34, 74, 118], smoothstep(300, 6000, depth));
}

/** Compass point (N, NE, ...) and distance (km) from a to b. */
export function bearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }): { km: number; to: string } {
  const r = Math.PI / 180, dl = (b.lon - a.lon) * r, p = a.lat * r, q = b.lat * r;
  const km = 12742 * Math.asin(Math.min(1, Math.sqrt(Math.sin((q - p) / 2) ** 2 + Math.cos(p) * Math.cos(q) * Math.sin(dl / 2) ** 2)));
  const at = Math.atan2(Math.sin(dl) * Math.cos(q), Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(dl)) / r;
  return { km, to: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][(Math.round(at / 45) + 8) % 8] };
}
