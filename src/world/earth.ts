import { Noise, clamp, lerp, smoothstep } from './noise.ts';
import { biomeWeights } from './biomes.ts';
import type { Sample } from './generator.ts';
import { decodePng, type Png } from './png.ts';

/** A real place: the origin of the local map (x = east, z = south, in meters). */
export interface EarthConfig {
  lat: number;
  lon: number;
  /** Height scale, 1 = true. */
  exag: number;
  /** Absolute URL of the folder with climate.png and land.png. */
  base: string;
}

/** What tiles and the camera need from a world, generated or real. */
export interface TerrainSource {
  readonly seed: number;
  sample(x: number, z: number, out: Sample): Sample;
  height(x: number, z: number): number;
}

const TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
/** Pixels per elevation tile side. */
const N = 256;
const MIN_ZOOM = 5, MAX_ZOOM = 14;
/** Web Mercator: circumference at the equator (m). */
export const EQUATOR = 40075016.686;
/** Limits of usable data: farther south, coarse tiles hold the rock under the ice. */
export const MIN_LAT = -60, MAX_LAT = 84;
const DRY = -1e9;
/** Lift (m) of maps that contain land far below sea level, so the sea plane does not flood it. */
const LIFT = 500;
/** Regions below sea level: lat from, to, lon from, to. */
const DEPRESSIONS = [
  [29.5, 33.2, 34.9, 36.2], // Dead Sea, Jordan valley
  [35, 37.5, -118, -116], // Death Valley
  [32.5, 34, -116.5, -115], // Salton Sea
  [36, 48.5, 46, 55.5], // Caspian Sea
  [42, 43.5, 88, 90.5], // Turpan
  [11.3, 15, 39.8, 42.8], // Danakil, Lake Assal
  [28.5, 30.8, 25, 29.5], // Qattara
  [-30, -27.5, 136, 139], // Lake Eyre
];

/** Dry ground that the source levels like a lake: lat, lon, radius (deg). */
const NOT_LAKES = [
  [37.73, -119.62, 0.08], // Yosemite Valley floor
  [-20.2, -67.5, 0.9], // Salar de Uyuni
];

export const mercX = (lon: number) => (lon + 180) / 360;
export const mercY = (lat: number) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;
export const latOf = (my: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180) / Math.PI;

/** Level (m) of the open water in the land mask: the Caspian lies below the sea. */
export const seaAt = (lat: number, lon: number) => (lat > 36 && lat < 48.5 && lon > 46 && lon < 55.5 ? -29 : 0);
export const liftAt = (lat: number, lon: number) =>
  DEPRESSIONS.some(([a, b, c, d]) => lat >= a && lat <= b && lon >= c && lon <= d) ? LIFT : 0;

/**
 * Real climate -> the biome table's axes. `ann` and `warm` are the mean temperatures (C) of the
 * year and of the warmest month at the site's altitude, `rain` is mm per year.
 * The warmest month limits trees (tree line near 10 C), so summers count in cold climates.
 */
export function climateAxes(ann: number, warm: number, rain: number): { t: number; m: number } {
  const s = warm - 10;
  const low = 0.17 + s * (s > 0 ? 0.0125 : 0.017), high = 0.17 + s * (s > 0 ? 0.045 : 0.017);
  const t = clamp(Math.min(Math.max(0.292 + ann / 43, Math.min(low, 0.3)), high), 0, 1);
  // Humidity: rain against what warm air could evaporate (Holdridge).
  const wet = rain / (58.9 * clamp((ann + warm) / 2 - 1, 8, 27));
  let m = 0.93;
  for (let k = 1; k < HUMID.length; k++) {
    if (wet < HUMID[k][0]) { m = lerp(HUMID[k - 1][1], HUMID[k][1], (wet - HUMID[k - 1][0]) / (HUMID[k][0] - HUMID[k - 1][0])); break; }
  }
  return { t, m: clamp(m + 0.14 * smoothstep(0.75, 0.9, t) * smoothstep(0.95, 1.4, wet), 0, 1) };
}
const HUMID = [[0, 0.02], [0.05, 0.05], [0.2, 0.15], [0.5, 0.3], [0.75, 0.42], [1, 0.54], [1.5, 0.67], [2.5, 0.82], [4, 0.93]];

export interface HeightTile {
  /** Ground or bed height (m, lifted), and water level (DRY where none). */
  h: Float32Array;
  water: Float32Array;
  /** Built from a coarser tile because the download failed. */
  missing: boolean;
  time: number;
}

/**
 * Make one raw elevation tile usable: drop broken pixels, find sea and lakes, carve beds.
 * `inland` is 0 for open sea, 0.5 near a coast, 1 inland; `px` is the pixel size in meters,
 * `sea` the level of open water, `dry` tells flat ground that is no lake.
 */
export function cleanTile(raw: Float32Array, inland: Float32Array, px: number, lift: number, sea = 0, dry: (x: number, y: number) => boolean = () => false): { h: Float32Array; water: Float32Array } {
  const h = Float32Array.from(raw), water = new Float32Array(N * N).fill(DRY);
  // Broken pixels: impossible depths on land, and lone spikes. Filled from their neighbors.
  const bad = new Uint8Array(N * N);
  let left = 0;
  for (let k = 0; k < N * N; k++) {
    if (h[k] > 9000 || (inland[k] > 0.75 && h[k] < (lift ? -440 : -30))) { bad[k] = 1; left++; }
  }
  for (let pass = 0; left > 0 && pass < N; pass++) {
    const done: number[] = [];
    for (let k = 0; k < N * N; k++) {
      if (!bad[k]) continue;
      const i = k % N;
      let s = 0, c = 0;
      if (i > 0 && !bad[k - 1]) { s += h[k - 1]; c++; }
      if (i < N - 1 && !bad[k + 1]) { s += h[k + 1]; c++; }
      if (k >= N && !bad[k - N]) { s += h[k - N]; c++; }
      if (k < N * N - N && !bad[k + N]) { s += h[k + N]; c++; }
      if (c) { h[k] = s / c; done.push(k); }
    }
    if (!done.length) { for (let k = 0; k < N * N; k++) if (bad[k]) h[k] = 0; break; }
    for (const k of done) bad[k] = 0;
    left -= done.length;
  }
  const spike = 40 + 6 * px;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i;
    const q = [h[i > 0 ? k - 1 : k + 1], h[i < N - 1 ? k + 1 : k - 1], h[j > 0 ? k - N : k + N], h[j < N - 1 ? k + N : k - N]].sort((a, b) => a - b);
    const mid = (q[1] + q[2]) / 2;
    if (Math.abs(h[k] - mid) > spike) h[k] = mid;
  }

  // Sources level water bodies: exactly flat areas of some size are lakes or wide rivers.
  const flat = new Uint8Array(N * N), even = px > 100 ? 0.12 : 0.02;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    let lo = Infinity, hi = -Infinity;
    for (let b = Math.max(0, j - 1); b <= Math.min(N - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(N - 1, i + 1); a++) {
      const v = h[b * N + a];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (hi - lo < even) flat[j * N + i] = 1;
  }
  const wet = new Uint8Array(N * N); // 1 lake, 2 sea
  const isSea = (k: number) => inland[k] < 0.75 && h[k] <= sea + (inland[k] < 0.25 ? 1 : 0.3);
  for (let k = 0; k < N * N; k++) if (isSea(k)) wet[k] = 2;
  const need = Math.max(25, 120000 / (px * px)), stack: number[] = [], body: number[] = [];
  for (let k0 = 0; k0 < N * N; k0++) {
    if (flat[k0] !== 1) continue;
    body.length = 0; stack.push(k0); flat[k0] = 2;
    while (stack.length) {
      const k = stack.pop()!, i = k % N;
      body.push(k);
      for (const [q, ok] of [[k - 1, i > 0], [k + 1, i < N - 1], [k - N, k >= N], [k + N, k < N * N - N]] as [number, boolean][]) {
        if (ok && flat[q] === 1 && Math.abs(h[q] - h[k]) < even) { flat[q] = 2; stack.push(q); }
      }
    }
    if (body.length < need) continue;
    // Water would run off: ground just outside a real lake is hardly ever lower.
    let around = 0, lower = 0, sx = 0, sy = 0;
    for (const k of body) {
      const i = k % N, j = (k - i) / N;
      sx += i; sy += j;
      for (const [a, b] of [[i - 3, j], [i + 3, j], [i, j - 3], [i, j + 3]]) {
        if (a < 0 || b < 0 || a >= N || b >= N || flat[b * N + a]) continue; // other level water surfaces do not count
        around++;
        if (h[b * N + a] < h[k] - 0.3) lower++;
      }
    }
    if (lower > around * 0.25 || dry(sx / body.length, sy / body.length)) continue;
    for (const k of body) {
      const i = k % N, j = (k - i) / N;
      for (let b = Math.max(0, j - 1); b <= Math.min(N - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(N - 1, i + 1); a++) {
        if (!wet[b * N + a]) { wet[b * N + a] = 1; water[b * N + a] = h[k]; }
      }
    }
  }

  // Distance to the shore (in pixels, two sweeps) gives beds a slope.
  const dist = new Float32Array(N * N);
  for (let k = 0; k < N * N; k++) dist[k] = wet[k] ? 60 : 0;
  for (let k = 0; k < N * N; k++) { const i = k % N; if (i > 0) dist[k] = Math.min(dist[k], dist[k - 1] + 1); if (k >= N) dist[k] = Math.min(dist[k], dist[k - N] + 1); }
  for (let k = N * N - 1; k >= 0; k--) { const i = k % N; if (i < N - 1) dist[k] = Math.min(dist[k], dist[k + 1] + 1); if (k < N * N - N) dist[k] = Math.min(dist[k], dist[k + N] + 1); }
  for (let k = 0; k < N * N; k++) {
    const depth = 1.2 + Math.min(45, (dist[k] - 0.5) * px * 0.05);
    if (wet[k] === 2) {
      // Coarse depth data runs up to the shore: no abyss next to the beach.
      h[k] = Math.min(sea - depth, Math.max(h[k], inland[k] > 0.05 ? sea - 60 : -12000));
      if (lift) water[k] = sea; // on lifted maps the sea is drawn like a lake
    } else {
      // Low plains count as beach near sea level, so inland ground stays a little higher.
      const floor = lift ? -1e4 : 5 * smoothstep(0.55, 1, inland[k]);
      if (wet[k] === 1) { water[k] = Math.max(water[k], floor); h[k] = water[k] - depth; }
      else h[k] = Math.max(h[k], floor, lift ? -1e4 : 0.4);
    }
    h[k] += lift;
    if (water[k] > DRY / 2) water[k] += lift;
  }
  return { h, water };
}

/** Sub-biomes with a known home; elsewhere slow noise picks them: lat, lon, radius (deg), variant. */
const HOMES = [
  [37, -111, 4.5, 0.88], // Colorado Plateau: banded, wooded badlands
  [35.2, -116, 2.2, 0.88], // Mojave: Joshua trees
  [40.5, -124, 2.5, 0.12], // California coast: redwoods
  [47, -72, 6, 0.9], // New England, Quebec: maples
  [62, 125, 16, 0.85], // Yakutia: larches
  [35.5, 137, 4, 0.12], // Honshu: cherries
  [30, 104, 5, 0.9], // Sichuan: bamboo
  [-20, 46, 5, 0.9], // Madagascar: baobabs
];

export interface Env { climate: Png; land: Png }
const envs = new Map<string, Promise<Env | null>>();
async function get(url: string): Promise<Uint8Array> {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return new Uint8Array(await r.arrayBuffer());
    } catch (e) {
      if (attempt >= 1) throw e;
      await new Promise((ok) => setTimeout(ok, 700));
    }
  }
}
export function loadEnv(base: string): Promise<Env | null> {
  let p = envs.get(base);
  if (!p) {
    p = Promise.all(['climate.png', 'land.png'].map(async (f) => decodePng(await get(base + f))))
      .then(([climate, land]) => ({ climate, land }))
      .catch(() => { envs.delete(base); return null; });
    envs.set(base, p);
  }
  return p;
}

/** 0 open sea, 0.5 near a coast, 1 inland (from the 0.05 degree mask, two bits per cell). */
export function inlandAt(env: Env | null, lat: number, lon: number): number {
  const p = env?.land;
  if (!p) return 0.5;
  const at = (x: number, y: number) => {
    x = ((x % p.width) + p.width) % p.width; y = clamp(y, 0, p.height - 1);
    return ((p.data[y * p.stride + (x >> 2)] >> (6 - 2 * (x & 3))) & 3) / 2;
  };
  const fx = ((lon + 180) / 360) * p.width - 0.5, fy = ((90 - lat) / 180) * p.height - 0.5;
  const x = Math.floor(fx), y = Math.floor(fy), tx = fx - x, ty = fy - y;
  return lerp(lerp(at(x, y), at(x + 1, y), tx), lerp(at(x, y + 1), at(x + 1, y + 1), tx), ty);
}

/** Sea-level temperatures (C; year, warmest month) and yearly rain (mm). */
export function climateAt(env: Env | null, lat: number, lon: number, out: number[]): void {
  const p = env?.climate;
  if (!p) { out[0] = 10; out[1] = 19; out[2] = 900; return; }
  const fx = ((lon + 180) / 360) * p.width, fy = ((90 - lat) / 180) * (p.height - 1);
  const x = Math.floor(fx), y = Math.min(p.height - 2, Math.floor(fy)), tx = fx - x, ty = fy - y;
  const a = (x % p.width) * 3, b = ((x + 1) % p.width) * 3, r = y * p.stride, s = r + p.stride;
  for (let c = 0; c < 3; c++) out[c] = lerp(lerp(p.data[r + a + c], p.data[r + b + c], tx), lerp(p.data[s + a + c], p.data[s + b + c], tx), ty);
  out[0] = out[0] / 2 - 70; out[1] = out[1] / 2 - 70; out[2] = (out[2] / 2.2) ** 2;
}

/** One raw elevation tile: 256 x 256 heights (m). */
export async function loadRaw(zoom: number, i: number, j: number): Promise<Float32Array> {
  const png = await decodePng(await get(`${TILES}/${zoom}/${i}/${j}.png`));
  if (png.width !== N || png.height !== N || png.channels < 3 || png.depth !== 8) throw new Error('unexpected tile format');
  const raw = new Float32Array(N * N);
  for (let k = 0, o = 0; k < N * N; k++, o += png.channels) raw[k] = png.data[o] * 256 + png.data[o + 1] + png.data[o + 2] / 256 - 32768;
  return raw;
}

/** Real terrain with the same interface as the generated World. Data must be loaded first: `prepare`. */
export class EarthWorld implements TerrainSource {
  readonly seed: number;
  readonly cfg: EarthConfig;
  /** Meters added to real heights on this map. */
  readonly lift: number;
  private x0: number; private y0: number;
  /** Mercator units per local meter. */
  private k: number;
  private env: Env | null = null;
  private tiles = new Map<string, HeightTile>();
  private pending = new Map<string, Promise<HeightTile>>();
  private rough: Noise; private variant: Noise;
  private limit: number;

  constructor(seed: number, cfg: EarthConfig, limit = 48) {
    this.seed = seed; this.cfg = cfg; this.limit = limit;
    this.lift = liftAt(cfg.lat, cfg.lon);
    this.x0 = mercX(cfg.lon); this.y0 = mercY(cfg.lat);
    this.k = 1 / (EQUATOR * Math.cos((cfg.lat * Math.PI) / 180));
    this.rough = new Noise(seed ^ 0x71c3); this.variant = new Noise(seed ^ 0x2b5d);
  }

  /** Local position -> latitude, longitude. */
  geo(x: number, z: number): { lat: number; lon: number } {
    const mx = this.x0 + x * this.k;
    return { lat: latOf(clamp(this.y0 + z * this.k, 0, 1)), lon: (mx - Math.floor(mx)) * 360 - 180 };
  }

  /** Pixel size (m) at a zoom level. */
  private px(zoom: number): number { return 1 / (this.k * 2 ** zoom * N); }
  /**
   * Zoom level for a vertex spacing: pixels are a bit finer, because coarse levels come from
   * poorer sources. Over Greenland only level 10 and up show the ice surface.
   */
  zoomFor(step: number): number {
    const { lat, lon } = this.cfg, ice = lat > 59 && lon > -74 && lon < -11 && !(lat < 67 && lon > -25);
    return clamp(Math.ceil(Math.log2(1 / (this.k * N * step * (step > 100 ? 0.6 : 1.2)))), ice ? 10 : MIN_ZOOM, MAX_ZOOM);
  }

  /** Load everything needed to sample a square with the given vertex spacing. False if data is missing. */
  async prepare(x: number, z: number, size: number, step: number): Promise<boolean> {
    const zoom = this.zoomFor(step), n = 2 ** zoom, pad = step + this.px(zoom) * 2;
    const i0 = Math.floor((this.x0 + (x - pad) * this.k) * n), i1 = Math.floor((this.x0 + (x + size + pad) * this.k) * n);
    const j0 = Math.floor((this.y0 + (z - pad) * this.k) * n), j1 = Math.floor((this.y0 + (z + size + pad) * this.k) * n);
    const jobs: Promise<HeightTile>[] = [];
    for (let j = Math.max(0, j0); j <= Math.min(n - 1, j1); j++) for (let i = i0; i <= i1; i++) jobs.push(this.load(zoom, ((i % n) + n) % n, j));
    const got = await Promise.all(jobs);
    return this.env !== null && !got.some((t) => t.missing);
  }

  private load(zoom: number, i: number, j: number): Promise<HeightTile> {
    const key = `${zoom}/${i}/${j}`;
    const old = this.tiles.get(key);
    if (old && !(old.missing && Date.now() - old.time > 8000)) {
      this.tiles.delete(key); this.tiles.set(key, old); // most recently used last
      return Promise.resolve(old);
    }
    let p = this.pending.get(key);
    if (!p) {
      p = this.build(zoom, i, j).then((t) => {
        this.pending.delete(key);
        this.tiles.set(key, t);
        while (this.tiles.size > this.limit) this.tiles.delete(this.tiles.keys().next().value!);
        return t;
      });
      this.pending.set(key, p);
    }
    return p;
  }

  private async build(zoom: number, i: number, j: number): Promise<HeightTile> {
    this.env = (await loadEnv(this.cfg.base)) ?? this.env;
    let raw: Float32Array;
    try {
      raw = await loadRaw(zoom, i, j);
    } catch {
      return this.fromParent(zoom, i, j);
    }
    const n = 2 ** zoom, inland = new Float32Array(N * N), C = 16; // land mask on a coarse grid, interpolated
    const g = new Float32Array((C + 1) * (C + 1));
    for (let b = 0; b <= C; b++) for (let a = 0; a <= C; a++) g[b * (C + 1) + a] = this.inland(latOf((j + b / C) / n), ((i + a / C) / n) * 360 - 180);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) inland[y * N + x] = bilinear(g, C + 1, (x + 0.5) / N * C, (y + 0.5) / N * C);
    const dry = (x: number, y: number) => {
      const la = latOf((j + y / N) / n), lo = ((i + x / N) / n) * 360 - 180;
      return NOT_LAKES.some(([a, b, r]) => Math.hypot(la - a, (lo - b) * Math.cos((a * Math.PI) / 180)) < r);
    };
    return { ...cleanTile(raw, inland, this.px(zoom), this.lift, this.lift ? seaAt(latOf((j + 0.5) / n), ((i + 0.5) / n) * 360 - 180) : 0, dry), missing: false, time: Date.now() };
  }

  /** Stand-in for a tile that failed to load: the matching quarter of the coarser one. */
  private async fromParent(zoom: number, i: number, j: number): Promise<HeightTile> {
    const h = new Float32Array(N * N).fill(this.lift + 5), water = new Float32Array(N * N).fill(DRY);
    if (zoom > MIN_ZOOM) {
      const p = await this.load(zoom - 1, i >> 1, j >> 1), ox = (i & 1) * N / 2, oy = (j & 1) * N / 2;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        h[y * N + x] = bilinear(p.h, N, ox + x / 2 - 0.25, oy + y / 2 - 0.25);
        water[y * N + x] = p.water[(oy + (y >> 1)) * N + ox + (x >> 1)];
      }
    }
    return { h, water, missing: true, time: Date.now() };
  }

  private inland(lat: number, lon: number): number { return inlandAt(this.env, lat, lon); }

  private c = [0, 0, 0];
  private hit = { h: 0, water: DRY, slope: 0 };
  /** Height from the finest loaded level (down from `zoom`), smooth between pixels. */
  private read(x: number, z: number, zoom: number): void {
    const out = this.hit, mx = this.x0 + x * this.k, my = this.y0 + z * this.k;
    out.h = this.lift; out.water = DRY; out.slope = 0;
    for (let l = zoom; l >= MIN_ZOOM; l--) {
      const n = 2 ** l, u = (mx - Math.floor(mx)) * n, v = clamp(my, 0, 0.999999) * n;
      const i = Math.min(n - 1, Math.floor(u)), j = Math.floor(v), t = this.tiles.get(`${l}/${i}/${j}`);
      if (!t) continue;
      const fx = (u - i) * N - 0.5, fy = (v - j) * N - 0.5;
      const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      // Cubic B-spline over 4x4 pixels: no visible facets where vertices are denser than the data.
      const wx = spline3(tx, WX), wy = spline3(ty, WY);
      let h = 0, lo = Infinity, hi = -Infinity;
      for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) {
        let px = ix + a - 1, py = iy + b - 1, q: HeightTile | undefined = t;
        if (px < 0 || py < 0 || px >= N || py >= N) {
          const ti = i + (px < 0 ? -1 : px >= N ? 1 : 0), tj = j + (py < 0 ? -1 : py >= N ? 1 : 0);
          q = this.tiles.get(`${l}/${(ti + n) % n}/${tj}`);
          if (q) { px = (px + N) % N; py = (py + N) % N; } else { q = t; px = clamp(px, 0, N - 1); py = clamp(py, 0, N - 1); }
        }
        const o = py * N + px, e = q.h[o];
        h += e * wx[a] * wy[b];
        if (e < lo) lo = e;
        if (e > hi) hi = e;
        if (a > 0 && a < 3 && b > 0 && b < 3 && q.water[o] > out.water) out.water = q.water[o];
      }
      out.h = h; out.slope = (hi - lo) / (3 * this.px(l));
      return;
    }
  }

  sample(x: number, z: number, out: Sample, zoom = MAX_ZOOM): Sample {
    this.read(x, z, zoom);
    const { water, slope } = this.hit;
    const level = water > DRY / 2 ? water : -Infinity, shore = Math.max(level, 0);
    // Relief finer than the source data, rougher on steep ground; none near water.
    let h = this.hit.h;
    h += this.rough.fbm(x / 26, z / 26, 3) * Math.min(3.5, 0.25 + slope * 4) * smoothstep(shore + 0.5, shore + 5, h);
    const { lat, lon } = this.geo(x, z), real = h - this.lift, c = this.c;
    climateAt(this.env, lat, lon, c);
    const cool = Math.max(0, real) * 0.0065;
    const { t, m: rain } = climateAxes(c[0] - cool, c[1] - cool, c[2]);
    const m = rain - Math.max(0, rain - 0.74) * smoothstep(0.08, 0.3, slope); // bogs and swamps need level ground
    let v = clamp(0.5 + this.variant.fbm(x / 21000 - 17, z / 21000 + 31, 3) * 1.2, 0, 1);
    for (const [la, lo, r, to] of HOMES) {
      const d = Math.hypot(lat - la, (lon - lo) * Math.cos((lat * Math.PI) / 180)) / r;
      if (d < 1) v = lerp(v, to, smoothstep(1, 0.6, d));
    }
    const e = this.cfg.exag;
    out.h = h * e; out.water = level * e;
    out.t = t; out.m = m; out.v = v;
    out.biome = biomeWeights(t, m, v, out.w);
    out.land = real > 0 ? 1 : 0;
    out.lake = level > h ? 1 : 0;
    out.mountain = smoothstep(600, 2200, real);
    out.valley = out.river = out.karst = out.volcano = out.outcrop = out.pan = out.fx = out.fz = 0;
    return out;
  }

  height(x: number, z: number): number {
    this.read(x, z, MAX_ZOOM);
    return this.hit.h * this.cfg.exag;
  }
}

const WX = new Float64Array(4), WY = new Float64Array(4);
function spline3(t: number, w: Float64Array): Float64Array {
  const s = 1 - t;
  w[0] = (s * s * s) / 6; w[1] = (3 * t * t * t - 6 * t * t + 4) / 6; w[2] = (3 * s * s * s - 6 * s * s + 4) / 6; w[3] = (t * t * t) / 6;
  return w;
}
function bilinear(a: Float32Array, w: number, x: number, y: number): number {
  x = clamp(x, 0, w - 1.001); y = clamp(y, 0, w - 1.001);
  const i = Math.floor(x), j = Math.floor(y), k = j * w + i, tx = x - i, ty = y - j;
  return lerp(lerp(a[k], a[k + 1], tx), lerp(a[k + w], a[k + w + 1], tx), ty);
}

/** "37.5, 127" or a map link with "@37.5,127": null when it is not a place on the map. */
export function parsePlace(text: string): { lat: number; lon: number } | null {
  const m = /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/.exec(text) ?? /^\s*(-?\d+(?:\.\d+)?)°?\s*[,\s]\s*(-?\d+(?:\.\d+)?)°?\s*$/.exec(text);
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  return lat >= MIN_LAT && lat <= MAX_LAT && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

