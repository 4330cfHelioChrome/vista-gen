import type { EarthConfig } from '../world/earth.ts';
import * as THREE from 'three';
import { WorkerPool } from '../world/workerPool.ts';
import { FLORA_MAX_TILE, IMPOSTOR_MAX_TILE, RUN, tileIndex, type TileMesh } from '../world/tileBuilder.ts';
import { START_YEAR } from '../world/ecology.ts';
import { modelTops, type Vegetation } from './vegetation.ts';
import type { Tree } from './perches.ts';
import { MODELS, SPECIES, stageOf } from '../world/species.ts';
import type { Grass } from './grass.ts';
import type { Impostors } from './impostors.ts';

/** Tiles without cliffs have the same triangles, so they share one index buffer. */
const INDEX = new THREE.BufferAttribute(tileIndex(), 1);

/** Largest tile edge in meters (32 km). Tiles split into 4 children recursively near the camera. */
export const ROOT_SIZE = 32768;
export const MIN_SIZE = 128;
/** Longest tree shadow considered (m), at a low sun. */
const SHADOW_REACH = 300;
/** Tiles kept in memory after they leave the view, for instant reuse (like Distant Horizons' saved LODs). */
const CACHE_LIMIT = 192;

interface Tile {
  key: string;
  x: number; z: number; size: number;
  mesh: THREE.Mesh | null;
  water: THREE.Mesh | null;
  data: TileMesh | null;
  job: ReturnType<WorkerPool['submit']>['job'] | null;
  ready: boolean;
  wanted: boolean;
  /** Vegetation update in progress (the tile stays visible meanwhile). */
  regrow: Job | null;
}
type Job = ReturnType<WorkerPool['submit']>['job'];

interface Want { key: string; x: number; z: number; size: number; dist: number }

const overlaps = (a: { x: number; z: number; size: number }, b: { x: number; z: number; size: number }) =>
  a.x < b.x + b.size && b.x < a.x + a.size && a.z < b.z + b.size && b.z < a.z + a.size;

export interface Renderers { vegetation: Vegetation; midVegetation: Vegetation; farVegetation: Vegetation; grass: Grass; flowers: Grass; impostors: Impostors }

/**
 * Quadtree level-of-detail terrain, built after LoD mods like Voxy and Distant Horizons:
 * - fine tiles near the camera, coarse 32 km tiles out to 128 km;
 * - vertices geomorph towards the parent level before a swap (no popping);
 * - old tiles stay visible until their replacements are ready (no holes);
 * - recently seen tiles are cached, and when the workers are idle, tiles the camera
 *   is flying towards are generated ahead of time (like Voxygen's background generation);
 * - everything comes straight from the seed (like SeedGen), including faked distant trees.
 */
export class Terrain {
  readonly group = new THREE.Group();
  private tiles = new Map<string, Tile>();
  private pool = new WorkerPool();
  private cache = new Map<string, TileMesh>();
  private prefetching = new Set<string>();
  private lastPos = new THREE.Vector3(Infinity, 0, 0);
  private cam = new THREE.Vector3();
  private aboveGround = 0;
  private floraDirty = false;
  /** Tiles became ready: their visibility is settled once per frame, not once per tile. */
  private arrived = false;
  private keys = { flora: '', mid: '', far: '', grass: '', imp: '' };
  /** Plants within this distance get full models and cast shadows (set by the quality preset). */
  detailRange = 140;
  /** Up to here: lighter models without shadows; beyond: trunk + crown solids. */
  midRange = 360;
  private prefetchTimer = 0;
  private regrowTimer = 0;
  private refreshTimer = 0;
  private grown = false;
  /** Vegetation year; tiles are regrown in the background as it moves. */
  year = START_YEAR;
  seed = 0;
  /** Real place shown instead of a generated world. */
  earth: EarthConfig | null = null;
  /** Counts world changes, so results for an old world are dropped. */
  private epoch = 0;
  private retryTimer = 0;
  /** The last retry got real data: the connection is back. */
  private retried = false;
  /** Time is running: tiles may lag a few years behind. */
  playing = false;
  /** Years per second while playing. */
  speed = 8;
  /** Meters. */
  viewDistance = 32000;
  /** Split factor: a tile splits when the camera is closer than size * splitK. */
  splitK = 1.6;
  shadowMaxSize = 512;
  /** Grass is uploaded only for tiles closer than this (meters). */
  grassRange = 190;

  constructor(private material: THREE.Material, private waterMaterial: THREE.Material, private r: Renderers) {}

  get loading(): number { return this.pool.busy; }
  get tileCount(): number { return this.tiles.size; }
  get cached(): number { return this.cache.size; }
  /** Distance up to which full 3D trees exist (used by the canopy tint). */
  get floraDistance(): number { return FLORA_MAX_TILE * 2 * this.splitK * 0.9; }

  /** Tiles shown with stand-in data because a download failed. */
  get missing(): number { let n = 0; for (const t of this.tiles.values()) if (t.data?.missing) n++; return n; }

  /**
   * Grown trees within `r` meters of a point, for birds to sit on and animals to walk around.
   * Null while the tile there is not ready or has no single trees (too far away).
   */
  trees(x: number, z: number, r: number): Tree[] | null {
    const out: Tree[] = [];
    let here = false;
    for (const t of this.tiles.values()) {
      if (!t.mesh?.visible || !t.data || t.x > x + r || t.x + t.size < x - r || t.z > z + r || t.z + t.size < z - r) continue;
      if (t.size <= FLORA_MAX_TILE && x >= t.x && x < t.x + t.size && z >= t.z && z < t.z + t.size) here = true;
      const { runs, matrix, life } = t.data.flora;
      for (let i = 0; i < runs.length; i += RUN) {
        const key = runs[i];
        if (stageOf(key % MODELS) > 0 || SPECIES[Math.floor(key / MODELS)].kind !== 'tree') continue;
        let tops: Tree['tops'] | null = null;
        for (let k = runs[i + 1], end = k + runs[i + 2]; k < end; k++) {
          const dx = matrix[k * 16 + 12] - x, dz = matrix[k * 16 + 14] - z;
          if (dx * dx + dz * dz > r * r || life[k * 4] >= this.year || life[k * 4 + 1] < this.year) continue;
          if (!(tops ??= modelTops(key))) break;
          out.push({ m: matrix.subarray(k * 16, k * 16 + 16), life: life.subarray(k * 4, k * 4 + 4), tops });
        }
      }
    }
    return here ? out : null;
  }

  /** True once the ground within `r` meters of the camera has no gaps. */
  covered(r: number): boolean {
    const c = this.cam;
    let any = false;
    for (const t of this.tiles.values()) {
      if (!t.wanted) continue;
      any = true;
      if (!t.ready && Math.hypot(Math.max(t.x - c.x, 0, c.x - t.x - t.size), Math.max(t.z - c.z, 0, c.z - t.z - t.size)) < r) return false;
    }
    return any;
  }

  setWorld(seed: number, earth: EarthConfig | null): void {
    this.seed = seed; this.earth = earth; this.epoch++;
    this.pool.slots = earth ? 3 : 1;
    for (const t of this.tiles.values()) this.dispose(t, false);
    this.tiles.clear();
    this.cache.clear();
    this.prefetching.clear();
    this.lastPos.set(Infinity, 0, 0);
    this.r.vegetation.rebuild([]); this.r.midVegetation.rebuild([]); this.r.farVegetation.rebuild([]); this.r.grass.rebuild([]); this.r.flowers.rebuild([]); this.r.impostors.rebuild([]);
    this.keys = { flora: '', mid: '', far: '', grass: '', imp: '' };
  }

  /** Force the next update to recompute the tile set (after settings change). */
  invalidate(): void { this.lastPos.set(Infinity, 0, 0); }

  private desired(cam: THREE.Vector3, aboveGround: number): Map<string, Want> {
    const out = new Map<string, Want>();
    const vd = this.viewDistance;
    const dy = Math.max(0, aboveGround);
    const visit = (x: number, z: number, size: number) => {
      const dx = Math.max(x - cam.x, 0, cam.x - (x + size));
      const dz = Math.max(z - cam.z, 0, cam.z - (z + size));
      const flat = dx * dx + dz * dz;
      if (flat > vd * vd) return; // beyond the view distance
      const dist = Math.sqrt(flat + dy * dy);
      if (size > MIN_SIZE && dist < size * this.splitK) {
        const h = size / 2;
        visit(x, z, h); visit(x + h, z, h); visit(x, z + h, h); visit(x + h, z + h, h);
      } else {
        const key = `${size}:${x}:${z}`;
        out.set(key, { key, x, z, size, dist });
      }
    };
    const r0 = Math.floor((cam.x - vd) / ROOT_SIZE), r1 = Math.floor((cam.x + vd) / ROOT_SIZE);
    const c0 = Math.floor((cam.z - vd) / ROOT_SIZE), c1 = Math.floor((cam.z + vd) / ROOT_SIZE);
    for (let i = r0; i <= r1; i++) for (let j = c0; j <= c1; j++) visit(i * ROOT_SIZE, j * ROOT_SIZE, ROOT_SIZE);
    return out;
  }

  update(camera: THREE.PerspectiveCamera, aboveGround: number, velocity: THREE.Vector3, dt: number): void {
    const cam = camera.position;
    if (this.lastPos.distanceTo(cam) > 24) {
      this.lastPos.copy(cam);
      this.cam.copy(cam);
      this.aboveGround = aboveGround;
      this.floraDirty = true;
      const want = this.desired(cam, aboveGround);
      for (const w of want.values()) {
        let t = this.tiles.get(w.key);
        if (!t) {
          t = { key: w.key, x: w.x, z: w.z, size: w.size, mesh: null, water: null, data: null, job: null, ready: false, wanted: true, regrow: null };
          this.tiles.set(w.key, t);
          const cached = this.cache.get(w.key);
          if (cached) {
            this.cache.delete(w.key);
            this.onReady(t, cached);
          } else {
            const sub = this.pool.submit({ seed: this.seed, earth: this.earth, x: w.x, z: w.z, size: w.size, year: this.year, ahead: this.ahead }, 0);
            t.job = sub.job;
            const tile = t;
            sub.promise.then((d) => this.onReady(tile, d));
          }
        }
        // Coarse tiles first (they cover the most screen), then near before far.
        if (t.job) t.job.priority = w.dist / w.size + (w.size >= ROOT_SIZE ? -10 : 0);
      }
      for (const t of this.tiles.values()) {
        t.wanted = want.has(t.key);
        if (!t.wanted && !t.ready) {
          if (t.job) this.pool.cancel(t.job);
          this.tiles.delete(t.key);
        }
      }
      this.pool.pump();
      this.arrived = true;
    }
    if (this.arrived) this.resolveVisibility();
    this.prefetchTimer += dt;
    if (this.prefetchTimer > 0.5) { this.prefetchTimer = 0; this.prefetch(velocity); }
    this.retryTimer += dt;
    if (this.retryTimer > 4) { this.retryTimer = 0; this.retry(); }
    this.regrowTimer += dt;
    if (this.regrowTimer > 0.1) { this.regrowTimer = 0; this.regrow(); }
    // Vegetation updates are collected and uploaded a few times a second.
    this.refreshTimer += dt;
    // Turning the camera brings other tiles into the (padded) view: that cannot wait.
    camera.getWorldDirection(this.dir);
    const turned = this.dir.dot(this.viewDir) < Math.cos(0.2) || this.light.dot(this.lastLight) < Math.cos(0.05);
    const models = this.r.vegetation.outdated || this.r.midVegetation.outdated || this.r.farVegetation.outdated;
    if (turned || (models && this.refreshTimer > 0.15) || (this.floraDirty && this.refreshTimer > 0.15) || (this.grown && this.refreshTimer > 0.35)) this.refreshInstances(camera);
  }

  /** Ask again for tiles whose data failed to load; the stand-in stays until the real one is here. */
  private retry(): void {
    const bad = [...this.tiles.values()].filter((t) => t.wanted && t.ready && t.data?.missing);
    if (bad.some((t) => t.regrow)) return; // still asking
    const dist = (t: Tile) => Math.hypot(t.x + t.size / 2 - this.cam.x, t.z + t.size / 2 - this.cam.z);
    const due = bad.sort((a, b) => dist(a) - dist(b)).slice(0, this.retried ? 80 : 8); // a few first, to test the connection
    this.retried = false;
    for (const t of due) {
      const { promise, job } = this.pool.submit({ seed: this.seed, earth: this.earth, x: t.x, z: t.z, size: t.size, year: this.year, ahead: this.ahead }, 100);
      t.regrow = job;
      promise.then((d) => {
        t.regrow = null;
        if (d.missing) return;
        this.retried = true;
        if (this.tiles.get(t.key) !== t) return;
        this.dispose(t, false);
        t.mesh = t.water = null; t.ready = false;
        this.onReady(t, d);
      });
    }
    if (due.length) this.pool.pump();
  }

  private get ahead(): number { return this.playing ? 25 * Math.max(1, this.speed / 8) : 10; }

  /**
   * Rebuild the vegetation of tiles whose year is out of date, nearest first. The terrain
   * samples are sent back to the worker, so only the ecology is computed again. Between
   * two rebuilds the vertex shader keeps the plants growing.
   */
  private regrow(): void {
    const free = this.pool.size * 3 - this.pool.busy; // a short queue keeps the workers busy between frames
    if (free <= 0) return;
    const c = this.cam;
    const due: { t: Tile; score: number }[] = [];
    for (const t of this.tiles.values()) {
      if (!t.wanted || !t.ready || t.regrow || !t.data) continue;
      const lag = Math.abs(t.data.year - this.year);
      const tol = (t.size <= 512 ? 20 : t.size <= 2048 ? 30 : 50) * Math.max(1, this.speed / 8);
      // Exact once time stands still; otherwise wait until the change is visible.
      if (lag === 0 || (this.playing && lag < tol)) continue;
      const dist = Math.hypot(t.x + t.size / 2 - c.x, t.z + t.size / 2 - c.z);
      due.push({ t, score: (lag / tol + 0.1) ** 2 / (1 + dist / 4000) });
    }
    due.sort((a, b) => b.score - a.score);
    for (const { t } of due.slice(0, free)) {
      const { promise, job } = this.pool.submit({ seed: this.seed, earth: this.earth, x: t.x, z: t.z, size: t.size, year: this.year, ahead: this.ahead, base: t.data!.base }, 500);
      t.regrow = job;
      promise.then((d) => {
        t.regrow = null;
        if (this.tiles.get(t.key) !== t || !t.mesh) return;
        const g = t.mesh.geometry;
        for (const [name, src] of [['ground', d.ground], ['rock', d.rock], ['groundPatch', d.patch], ['foliage', d.foliage], ['morph', d.morph]] as const) {
          const a = g.getAttribute(name) as THREE.BufferAttribute;
          a.array.set(src);
          a.needsUpdate = true;
        }
        // Keep the arrays the geometry already uses; take the new plants.
        Object.assign(t.data!, { year: d.year, base: d.base, flora: d.flora, impostors: d.impostors, grass: d.grass, flowers: d.flowers });
        if (t.size <= IMPOSTOR_MAX_TILE) this.grown = true;
      });
    }
    this.pool.pump();
  }

  /** While workers are idle, generate the tiles needed a few seconds ahead along the flight path. */
  private prefetch(velocity: THREE.Vector3): void {
    if (this.pool.busy > 1 || velocity.lengthSq() < 4) return;
    const ahead = velocity.clone().multiplyScalar(4);
    if (ahead.length() > 4000) ahead.setLength(4000);
    const p = this.cam.clone().add(ahead);
    const want = [...this.desired(p, this.aboveGround).values()]
      .filter((w) => !this.tiles.has(w.key) && !this.cache.has(w.key) && !this.prefetching.has(w.key))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 6);
    for (const w of want) {
      this.prefetching.add(w.key);
      const epoch = this.epoch;
      this.pool.submit({ seed: this.seed, earth: this.earth, x: w.x, z: w.z, size: w.size, year: this.year, ahead: this.ahead }, 1000 + w.dist / w.size).promise.then((d) => {
        if (epoch !== this.epoch) return;
        this.prefetching.delete(w.key);
        const t = this.tiles.get(w.key);
        if (t && !t.ready) { if (t.job) this.pool.cancel(t.job); this.onReady(t, d); }
        else if (!t && !d.missing) this.remember(w.key, d);
      });
    }
    this.pool.pump();
  }

  private remember(key: string, d: TileMesh): void {
    this.cache.delete(key);
    this.cache.set(key, d);
    while (this.cache.size > CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value!);
  }

  private onReady(t: Tile, d: TileMesh): void {
    t.job = null;
    if (this.tiles.get(t.key) !== t || t.ready) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(d.normals, 4, true));
    g.setAttribute('ground', new THREE.BufferAttribute(d.ground, 4, true));
    g.setAttribute('rock', new THREE.BufferAttribute(d.rock, 4, true));
    g.setAttribute('groundPatch', new THREE.BufferAttribute(d.patch, 4, true));
    g.setAttribute('foliage', new THREE.BufferAttribute(d.foliage, 4, true));
    g.setAttribute('morph', new THREE.BufferAttribute(d.morph, 4));
    g.setIndex(d.index ? new THREE.BufferAttribute(d.index, 1) : INDEX);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(0, d.minY - 50, 0), new THREE.Vector3(t.size, d.maxY + 50, t.size));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const m = new THREE.Mesh(g, this.material);
    m.position.set(t.x, 0, t.z);
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    m.castShadow = t.size <= this.shadowMaxSize;
    m.receiveShadow = true;
    m.visible = false;
    this.group.add(m);
    t.mesh = m;
    if (d.waterIndex.length) {
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.BufferAttribute(d.waterPos, 3));
      const n = new Float32Array(d.waterPos.length);
      for (let i = 1; i < n.length; i += 3) n[i] = 1;
      wg.setAttribute('normal', new THREE.BufferAttribute(n, 3));
      wg.setAttribute('wdata', new THREE.BufferAttribute(d.waterData, 3));
      wg.setIndex(new THREE.BufferAttribute(d.waterIndex, 1));
      wg.computeBoundingSphere();
      const wm = new THREE.Mesh(wg, this.waterMaterial);
      wm.position.copy(m.position);
      wm.matrixAutoUpdate = false;
      wm.updateMatrix();
      wm.renderOrder = 1;
      wm.receiveShadow = true;
      wm.visible = false;
      this.group.add(wm);
      t.water = wm;
    }
    t.data = d;
    t.ready = true;
    this.arrived = true;
  }

  /**
   * An unwanted tile is kept (and drawn) until every wanted tile overlapping it is ready.
   * A wanted ready tile is drawn only once no kept unwanted tile overlaps it.
   */
  private resolveVisibility(): void {
    this.arrived = false;
    const all = [...this.tiles.values()];
    const wanted = all.filter((t) => t.wanted);
    const stale = all.filter((t) => !t.wanted && t.ready);
    const kept: Tile[] = [];
    for (const s of stale) {
      const cover = wanted.filter((w) => overlaps(w, s));
      if (cover.length && !cover.every((w) => w.ready)) kept.push(s);
      else { this.dispose(s, true); this.tiles.delete(s.key); }
    }
    const setVis = (t: Tile, v: boolean) => { if (t.mesh) t.mesh.visible = v; if (t.water) t.water.visible = v; };
    for (const w of wanted) if (w.mesh) setVis(w, !kept.some((k) => overlaps(k, w)));
    for (const k of kept) setVis(k, true);
    this.floraDirty = true;
  }

  private dir = new THREE.Vector3();
  private viewDir = new THREE.Vector3();
  private wide = new THREE.PerspectiveCamera();
  private frustum = new THREE.Frustum();
  private box = new THREE.Box3();
  /** Direction of the light (away from the sun), set every frame. */
  readonly light = new THREE.Vector3(0, -1, 0);
  private lastLight = new THREE.Vector3();
  /** The tiles of the near ring, in the order they were uploaded. */
  private nearTiles: Tile[] = [];
  /** View frustum widened by 18 degrees on every side, so small turns need no new upload. */
  private updateFrustum(camera: THREE.PerspectiveCamera): void {
    camera.getWorldDirection(this.viewDir);
    const pad = 0.32, half = (camera.fov * Math.PI) / 360;
    const v = Math.min(1.45, half + pad), h = Math.min(1.45, Math.atan(Math.tan(half) * camera.aspect) + pad);
    const w = this.wide;
    w.position.copy(camera.position); w.quaternion.copy(camera.quaternion);
    w.fov = (v * 360) / Math.PI; w.aspect = Math.tan(h) / Math.tan(v); w.near = 0.1; w.far = 1e6;
    w.updateProjectionMatrix(); w.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(w.projectionMatrix.clone().multiply(w.matrixWorldInverse));
  }

  private refreshInstances(camera: THREE.PerspectiveCamera): void {
    this.updateFrustum(camera);
    this.lastLight.copy(this.light);
    const seen = (t: Tile, sx = 0, sz = 0) => {
      const m = 30; // tree crowns and the 24 m the camera may move before the next update
      this.box.min.set(t.x - m + Math.min(sx, 0), t.data!.minY - m, t.z - m + Math.min(sz, 0));
      this.box.max.set(t.x + t.size + m + Math.max(sx, 0), t.data!.maxY + 60, t.z + t.size + m + Math.max(sz, 0));
      return this.frustum.intersectsBox(this.box);
    };
    // How far the shadow of a 40 m tree falls: near trees outside the view still shade what is in it.
    const flat = Math.hypot(this.light.x, this.light.z) || 1;
    const reach = Math.min(SHADOW_REACH, (40 * flat) / Math.max(0.01, -this.light.y));
    const sx = (this.light.x / flat) * reach, sz = (this.light.z / flat) * reach;
    this.floraDirty = false; this.grown = false; this.refreshTimer = 0;
    const vis = [...this.tiles.values()].filter((t) => t.mesh?.visible && t.data);
    const c = this.cam;
    const within = (t: Tile, r: number) => {
      const dx = Math.max(t.x - c.x, 0, c.x - (t.x + t.size)), dz = Math.max(t.z - c.z, 0, c.z - (t.z + t.size));
      return dx * dx + dz * dz < r * r;
    };
    const allFlora = vis.filter((t) => t.data!.flora.runs.length);
    // Farthest first: the outer shadow cascades need only the far end of the list.
    const edge = (t: Tile) => Math.hypot(Math.max(c.x - t.x, t.x + t.size - c.x), Math.max(c.z - t.z, t.z + t.size - c.z));
    const flora = allFlora.filter((t) => within(t, this.detailRange) && seen(t, sx, sz)).sort((a, b) => edge(b) - edge(a));
    const mid = allFlora.filter((t) => seen(t) && !within(t, this.detailRange) && within(t, this.midRange));
    const far = allFlora.filter((t) => seen(t) && !within(t, this.midRange));
    const grass = vis.filter((t) => (t.data!.grass.length || t.data!.flowers.length) && within(t, this.grassRange) && seen(t));
    const imp = vis.filter((t) => t.data!.impostors.length && seen(t));
    const key = (l: Tile[]) => l.map((t) => `${t.key}@${t.data!.year}`).sort().join('|');
    const kf = key(flora), km = key(mid), kr = key(far), kg = key(grass), ki = key(imp);
    if (kf !== this.keys.flora || this.r.vegetation.outdated) { this.keys.flora = kf; this.nearTiles = flora; this.r.vegetation.rebuild(flora.map((t) => t.data!.flora)); }
    this.r.vegetation.reach = this.nearTiles.map((t) => edge(t) + reach + 24);
    if (km !== this.keys.mid || this.r.midVegetation.outdated) { this.keys.mid = km; this.r.midVegetation.rebuild(mid.map((t) => t.data!.flora)); }
    if (kr !== this.keys.far || this.r.farVegetation.outdated) { this.keys.far = kr; this.r.farVegetation.rebuild(far.map((t) => t.data!.flora)); }
    if (kg !== this.keys.grass) {
      this.keys.grass = kg;
      this.r.grass.rebuild(grass.map((t) => t.data!.grass));
      this.r.flowers.rebuild(grass.map((t) => t.data!.flowers));
    }
    if (ki !== this.keys.imp) { this.keys.imp = ki; this.r.impostors.rebuild(imp.map((t) => t.data!.impostors)); }
  }

  private dispose(t: Tile, keep: boolean): void {
    if (t.job) this.pool.cancel(t.job);
    if (t.regrow) this.pool.cancel(t.regrow);
    if (t.mesh) {
      this.group.remove(t.mesh);
      if (t.mesh.geometry.index === INDEX) t.mesh.geometry.setIndex(null); // shared: must survive this tile
      t.mesh.geometry.dispose();
    }
    if (t.water) { this.group.remove(t.water); t.water.geometry.dispose(); }
    if (keep && t.data && !t.data.missing) this.remember(t.key, t.data);
  }
}
