import * as THREE from 'three';
import { WorkerPool } from '../world/workerPool.ts';
import { FLORA_MAX_TILE, type TileData } from '../world/tileBuilder.ts';
import type { Vegetation } from './vegetation.ts';
import type { Grass } from './grass.ts';

/** Largest tile edge in meters. Tiles split into 4 children recursively near the camera. */
export const ROOT_SIZE = 8192;
export const MIN_SIZE = 128;

interface Tile {
  key: string;
  x: number; z: number; size: number;
  mesh: THREE.Mesh | null;
  flora: Float32Array | null;
  grass: Float32Array | null;
  job: ReturnType<WorkerPool['submit']>['job'] | null;
  ready: boolean;
}

interface Want { key: string; x: number; z: number; size: number; dist: number }

const overlaps = (a: { x: number; z: number; size: number }, b: { x: number; z: number; size: number }) =>
  a.x < b.x + b.size && b.x < a.x + a.size && a.z < b.z + b.size && b.z < a.z + a.size;

/**
 * Quadtree level-of-detail terrain (the "Voxy" part): fine tiles near the camera,
 * progressively coarser ones out to the view distance. Old tiles stay visible
 * until their replacements are ready, so the ground never shows holes.
 */
export class Terrain {
  readonly group = new THREE.Group();
  private tiles = new Map<string, Tile>();
  private pool = new WorkerPool();
  private lastPos = new THREE.Vector3(Infinity, 0, 0);
  private floraDirty = false;
  private floraKeys = '';
  private grassKeys = '';
  private cam = new THREE.Vector3();
  /** Grass is uploaded only for tiles closer than this (meters). */
  grassRange = 190;
  seed = 0;
  /** Meters. */
  viewDistance = 24000;
  /** Split factor: a tile splits when the camera is closer than size * splitK. */
  splitK = 1.6;
  shadowMaxSize = 1024;

  constructor(private material: THREE.Material, private vegetation: Vegetation, private grass: Grass) {}

  get loading(): number { return this.pool.busy; }
  get tileCount(): number { return this.tiles.size; }
  /** Distance up to which instanced trees exist (used by the canopy tint). */
  get floraDistance(): number { return FLORA_MAX_TILE * 2 * this.splitK * 0.9; }

  setSeed(seed: number): void {
    this.seed = seed;
    for (const t of this.tiles.values()) this.dispose(t);
    this.tiles.clear();
    this.lastPos.set(Infinity, 0, 0);
    this.vegetation.rebuild([]);
    this.grass.rebuild([]);
    this.floraKeys = '';
    this.grassKeys = '';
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
      const dist = Math.sqrt(dx * dx + dz * dz + dy * dy);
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
    for (let i = r0; i <= r1; i++) {
      for (let j = c0; j <= c1; j++) {
        const x = i * ROOT_SIZE, z = j * ROOT_SIZE;
        const dx = Math.max(x - cam.x, 0, cam.x - (x + ROOT_SIZE));
        const dz = Math.max(z - cam.z, 0, cam.z - (z + ROOT_SIZE));
        if (dx * dx + dz * dz < vd * vd) visit(x, z, ROOT_SIZE);
      }
    }
    return out;
  }

  update(cam: THREE.Vector3, aboveGround: number): void {
    // Only recompute when the camera moved a meaningful amount.
    if (this.lastPos.distanceTo(cam) > 24) {
      this.lastPos.copy(cam);
      this.cam.copy(cam);
      this.floraDirty = true;
      const want = this.desired(cam, aboveGround);
      for (const w of want.values()) {
        let t = this.tiles.get(w.key);
        if (!t) {
          t = { key: w.key, x: w.x, z: w.z, size: w.size, mesh: null, flora: null, grass: null, job: null, ready: false };
          this.tiles.set(w.key, t);
          const sub = this.pool.submit({ seed: this.seed, x: w.x, z: w.z, size: w.size }, 0);
          t.job = sub.job;
          const tile = t;
          sub.promise.then((d) => this.onReady(tile, d));
        }
        if (t.job) t.job.priority = w.dist / w.size + (w.size >= ROOT_SIZE ? -10 : 0);
      }
      for (const t of this.tiles.values()) {
        (t as Tile & { wanted?: boolean }).wanted = want.has(t.key);
        if (!want.has(t.key) && !t.ready) {
          if (t.job) this.pool.cancel(t.job);
          this.tiles.delete(t.key);
        }
      }
      this.pool.pump();
      this.resolveVisibility();
    }
    if (this.floraDirty) this.refreshFlora();
  }

  private onReady(t: Tile, d: TileData): void {
    t.job = null;
    if (this.tiles.get(t.key) !== t) return; // cancelled meanwhile
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(d.normals, 3));
    g.setAttribute('ground', new THREE.BufferAttribute(d.ground, 3));
    g.setAttribute('rock', new THREE.BufferAttribute(d.rock, 3));
    g.setAttribute('params', new THREE.BufferAttribute(d.params, 4));
    g.setIndex(new THREE.BufferAttribute(d.index, 1));
    g.boundingBox = new THREE.Box3(new THREE.Vector3(0, d.minY, 0), new THREE.Vector3(t.size, d.maxY, t.size));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const m = new THREE.Mesh(g, this.material);
    m.position.set(t.x, 0, t.z);
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    m.castShadow = t.size <= this.shadowMaxSize;
    m.receiveShadow = true;
    m.visible = false;
    t.mesh = m;
    t.flora = d.flora.length ? d.flora : null;
    t.grass = d.grass.length ? d.grass : null;
    t.ready = true;
    this.group.add(m);
    this.resolveVisibility();
  }

  /**
   * An unwanted tile is kept (and drawn) until every wanted tile overlapping it is ready.
   * A wanted ready tile is drawn only once no kept unwanted tile overlaps it.
   */
  private resolveVisibility(): void {
    const all = [...this.tiles.values()] as (Tile & { wanted?: boolean })[];
    const wanted = all.filter((t) => t.wanted);
    const stale = all.filter((t) => !t.wanted && t.ready);
    const kept: Tile[] = [];
    for (const s of stale) {
      const cover = wanted.filter((w) => overlaps(w, s));
      if (cover.length && !cover.every((w) => w.ready)) kept.push(s);
      else { this.dispose(s); this.tiles.delete(s.key); }
    }
    for (const w of wanted) {
      if (!w.mesh) continue;
      w.mesh.visible = !kept.some((k) => overlaps(k, w));
    }
    for (const k of kept) if (k.mesh) k.mesh.visible = true;
    this.floraDirty = true;
  }

  private refreshFlora(): void {
    this.floraDirty = false;
    const vis = [...this.tiles.values()].filter((t) => t.mesh?.visible && (t.flora || t.grass));
    const c = this.cam;
    const grassTiles = vis.filter((t) => {
      if (!t.grass) return false;
      const dx = Math.max(t.x - c.x, 0, c.x - (t.x + t.size)), dz = Math.max(t.z - c.z, 0, c.z - (t.z + t.size));
      return dx * dx + dz * dz < this.grassRange * this.grassRange;
    });
    const floraKeys = vis.filter((t) => t.flora).map((t) => t.key).sort().join('|');
    const grassKeys = grassTiles.map((t) => t.key).sort().join('|');
    if (floraKeys !== this.floraKeys) {
      this.floraKeys = floraKeys;
      this.vegetation.rebuild(vis.filter((t) => t.flora).map((t) => t.flora!));
    }
    if (grassKeys !== this.grassKeys) {
      this.grassKeys = grassKeys;
      this.grass.rebuild(grassTiles.map((t) => t.grass!));
    }
  }

  private dispose(t: Tile): void {
    if (t.job) this.pool.cancel(t.job);
    if (t.mesh) { this.group.remove(t.mesh); t.mesh.geometry.dispose(); }
  }
}
