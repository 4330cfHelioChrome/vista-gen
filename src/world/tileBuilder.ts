import { World, makeSample } from './generator.ts';
import { EarthWorld, type EarthConfig, type TerrainSource } from './earth.ts';
import { BIOMES, biomeWeights, BIOME_GROUND, BIOME_ROCK, BIOME_FOLIAGE, BIOME_PATCH, hexToLinear } from './biomes.ts';
import { SPECIES, SPECIES_COUNT, Sp, MODELS, STAGE_HEIGHT, modelFor, stageOf } from './species.ts';
import { Ecology, MAX_YEAR, START_YEAR, eraAt, heightShare, lifeSpan, lookup, refugeDistance, seedEverywhere, makeSite, makeState, makeTrack, seedSupply, succession, survivesFire, trackEnd, type Era } from './ecology.ts';
import { GROWTH } from './traits.ts';
import { Noise, hash2, smoothstep, clamp, lerp } from './noise.ts';

/** Grid segments per tile side. Every LOD level uses the same count, so a tile half the size has twice the detail. */
export const TILE_RES = 64;
/** Tiles at or below this size get full 3D trees and rocks. */
export const FLORA_MAX_TILE = 512;
/** Tiles above FLORA_MAX_TILE up to this size get cheap distant tree impostors ("faked" trees). */
export const IMPOSTOR_MAX_TILE = 2048;
/** Flora candidate grid spacing in meters (world-aligned, so placement is stable across LOD levels). */
export const FLORA_CELL = 4;
/** At most this many plants per flora cell on average (dense stands + undergrowth). */
const MAX_PER_CELL = 0.3;
/** Biome tables give canopy trees per hectare of open stand; dense stands hold more. */
const TREE_DENSITY = 1.8;
export const IMPOSTOR_CELL = 24;
/** Tiles at or below this size also get grass tufts and flowers. */
export const GRASS_MAX_TILE = 128;
export const GRASS_CELL = 1.1;

/**
 * Plants of one tile, ready to copy into GPU buffers: matrices (16), leaf tints (3) and
 * lives (4: birth, death, growth rate, height share of the model), grouped into runs of one
 * model. Within a run plants are ordered tallest first, so a distant ring can take just the
 * leading ones and leave out plants too small to see.
 */
export interface Flora {
  /** Per run, RUN numbers: model key (species * MODELS + model), start, then counts: all, over HEIGHTS[1], over HEIGHTS[2]. */
  runs: Int32Array;
  matrix: Float32Array;
  tint: Float32Array;
  life: Float32Array;
}
export const RUN = 5;
/** Height limits (m) for the near, mid and far ring. */
export const HEIGHTS = [0, 1.3, 4.5];
const NO_FLORA = (): Flora => ({ runs: new Int32Array(0), matrix: new Float32Array(0), tint: new Float32Array(0), life: new Float32Array(0) });
export const IMPOSTOR_STRIDE = 8;

const BASE_LAYERS = 14;

export interface TileRequest {
  seed: number;
  /** Real place to load instead of generating a world. */
  earth?: EarthConfig | null;
  /** Tile origin (min corner) and edge length in meters. */
  x: number;
  z: number;
  size: number;
  /** Vegetation year (0 = bare ground), see ecology.ts. */
  year: number;
  /** Plants that sprout within this many years are already listed; the shader shows them in time. */
  ahead: number;
  /** Static fields from an earlier build of this tile: only the vegetation has to be redone. */
  base?: Float32Array;
}

export interface TileData {
  year: number;
  /** Real terrain: some data could not be loaded, a coarser stand-in was used. */
  missing?: boolean;
  /** Terrain samples that never change with time (BASE_LAYERS vertex layers, then the height grid). */
  base: Float32Array;
  positions: Float32Array; // local to tile origin
  normals: Float32Array;
  ground: Float32Array;
  rock: Float32Array;
  /** x: canopy tint for distant forests, y: snow potential, z: strata (badlands bands), w: wetness */
  params: Float32Array;
  /** Ground patches (podzol, coarse dirt, peat, leaf litter...): linear rgb + coverage. */
  patch: Float32Array;
  /** Biome foliage color (linear), for the distant canopy tint. */
  foliage: Float32Array;
  /** x: height offset to the parent LOD surface (for geomorphing), y: tile size, z: lake / river water level (-1e4 when none). */
  morph: Float32Array;
  /** Triangles, only for tiles with cliffs (see cliffIndex); all others use tileIndex(). */
  index?: Uint16Array;
  /** Lakes / rivers above sea level: local positions + indices (may be empty). */
  waterPos: Float32Array;
  waterIndex: Uint32Array;
  /** Per water vertex: current x, current z (m/s) and water depth (m). */
  waterData: Float32Array;
  /** Full 3D plants. Composed here in the worker so the main thread only copies blocks. */
  flora: Flora;
  /** Per impostor, IMPOSTOR_STRIDE floats: shape, x, y, z, scale, r, g, b (linear crown color). */
  impostors: Float32Array;
  /** Per grass tuft / flower patch: x, y, z, rotation, r, g, b, scale (world coords, linear color). */
  grass: Float32Array;
  flowers: Float32Array;
  minY: number;
  maxY: number;
}

/** A tile as it is sent to the main thread: vertex data in compact GPU formats, about half the size. */
export interface TileMesh extends Omit<TileData, 'normals' | 'ground' | 'rock' | 'params' | 'patch' | 'foliage' | 'morph'> {
  /** xyz as normalized 16-bit integers (+ padding). */
  normals: Int16Array;
  /** Square roots (8 bits then spend their precision on dark colors, like sRGB): ground + wetness, rock + canopy, patch + coverage, foliage + snow. */
  ground: Uint8Array;
  rock: Uint8Array;
  patch: Uint8Array;
  foliage: Uint8Array;
  /** As in TileData, plus w: strata. */
  morph: Float32Array;
}

export function packTile({ normals, ground, rock, params, patch, foliage, morph, ...rest }: TileData): TileMesh {
  const n = normals.length / 3;
  const N = new Int16Array(n * 4), G = new Uint8Array(n * 4), K = new Uint8Array(n * 4), P = new Uint8Array(n * 4), L = new Uint8Array(n * 4), O = new Float32Array(n * 4);
  const root = (v: number) => (v <= 0 ? 0 : v >= 1 ? 255 : (Math.sqrt(v) * 255 + 0.5) | 0);
  for (let i = 0; i < n; i++) {
    const a = i * 3, b = i * 4;
    for (let c = 0; c < 3; c++) {
      N[b + c] = Math.round(normals[a + c] * 32767);
      G[b + c] = root(ground[a + c]); K[b + c] = root(rock[a + c]); L[b + c] = root(foliage[a + c]);
      P[b + c] = root(patch[b + c]); O[b + c] = morph[a + c];
    }
    K[b + 3] = root(params[b]); L[b + 3] = root(params[b + 1]); O[b + 3] = params[b + 2]; G[b + 3] = root(params[b + 3]); P[b + 3] = root(patch[b + 3]);
  }
  return { ...rest, normals: N, ground: G, rock: K, patch: P, foliage: L, morph: O };
}

const R1 = TILE_RES + 1;
/** Grid vertices along the four edges, which the skirts hang from. */
const EDGE = Array.from({ length: 4 * R1 }, (_, e) => {
  const k = e % R1;
  return [k, TILE_RES * R1 + k, k * R1, k * R1 + TILE_RES][Math.floor(e / R1)];
});
/** Triangles of a tile (grid + skirts), with alternating diagonals: the same for every tile without cliffs. */
export function tileIndex(flip?: Uint8Array): Uint16Array {
  const R = TILE_RES, idx: number[] = [];
  for (let j = 0; j < R; j++) {
    for (let i = 0; i < R; i++) {
      const a = j * R1 + i, b = a + 1, c = a + R1, d = c + 1;
      if (((i + j) & 1) !== (flip ? flip[j * R + i] : 0)) idx.push(a, c, b, b, c, d);
      else idx.push(a, c, d, a, d, b);
    }
  }
  for (let side = 0; side < 4; side++) {
    for (let k = 0; k < R; k++) {
      const s0 = EDGE[side * R1 + k], s1 = EDGE[side * R1 + k + 1];
      const d0 = R1 * R1 + side * R1 + k, d1 = d0 + 1;
      idx.push(s0, d0, s1, s1, d0, d1, s0, s1, d0, s1, d1, d0);
    }
  }
  return new Uint16Array(idx);
}

/**
 * Alternating diagonals turn a cliff edge into saw teeth. In steep cells the diagonal follows
 * the edge instead: it joins the two opposite corners that are closest in height.
 */
function cliffIndex(H: Float32Array, G: number, step: number): Uint16Array | undefined {
  const R = TILE_RES;
  let flip: Uint8Array | undefined;
  for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
    const k = (j + 1) * G + i + 1, ad = Math.abs(H[k] - H[k + G + 1]), bc = Math.abs(H[k + 1] - H[k + G]);
    if (Math.abs(ad - bc) < step * 0.7) continue;
    if ((bc < ad) !== (((i + j) & 1) === 1)) (flip ??= new Uint8Array(R * R))[j * R + i] = 1;
  }
  return flip && tileIndex(flip);
}

const lin = hexToLinear;
const BEACH = lin(0xd9c99a), GRAVEL = lin(0x8d8b84), MUD = lin(0x5b5440), SEABED = lin(0x9d8f6c), DEEP = lin(0x3b4a4a);
const ALPINE_GRASS = lin(0x77904c), SCREE = lin(0x8a8781), SCREE_ROCK = lin(0x77736d);
const BASALT = lin(0x3a3633), ASH = lin(0x5d5750), BASALT_ROCK = lin(0x2c2927), SCORIA = lin(0x6b3a2a);
const PALE_SAND = lin(0xd2bd92), PAN_CLAY = lin(0xc0a680), PAN_MUD = lin(0x9c8468), PAN_SALT = lin(0xe2d6bc), TERRACOTTA = lin(0xa4532e), SEAGRASS = lin(0x2f4a2a), CORAL = lin(0xa5806a);
/** Regional bedrock: gray, red granite, pale limestone, dark schist (multiplied into the biome's rock color). */
const RED_GRANITE = lin(0x8e5642), DARK_SCHIST = lin(0x45464a), PALE_STONE = lin(0xb3ab9a);
const BARE = lin(0x857458), CHAR = lin(0x2a2622);
const LIMESTONE = lin(0xa39c8a);
const ALPINE_FLOWERS = [0x7a6ff0, 0xf5f0ff, 0xf2d64b, 0xe86fa8].map(lin);

const CANOPY = BIOMES.map((b) => b.canopy);
const GROVES = BIOMES.map((b) => b.groves ?? 0.4);
const SIZE = BIOMES.map((b) => b.size ?? 1);
const STRATA = BIOMES.map((b) => b.strata ?? 0);
const GRASS = BIOMES.map((b) => b.cover ?? 0);
const FLOWERS = BIOMES.map((b) => b.flowers ?? 0);
const FLOWER_COLORS = BIOMES.map((b) => (b.flowerColors ?? [0xffffff]).map(lin));
const FLORA_DENS: Float32Array[] = BIOMES.map((b) => {
  const a = new Float32Array(SPECIES_COUNT);
  for (const [k, v] of Object.entries(b.flora)) a[Number(k)] = v as number;
  return a;
});
/** Species each biome actually uses (skips the zero entries in the inner loops). */
const BIOME_SPECIES = FLORA_DENS.map((a) => [...a.keys()].filter((f) => a[f] > 0));
const IS_TREE = SPECIES.map((s) => (s.kind === 'tree' ? 1 : 0));
const IS_CONIFER = SPECIES.map((s) => (s.conifer ? 1 : 0));
const IS_LOW = SPECIES.map((s) => (s.kind === 'low' ? 1 : 0));
const TREE_SPECIES = SPECIES.map((_, i) => i).filter((i) => SPECIES[i].impostor >= 0);
const LEAF = SPECIES.map((s) => hexToLinear(s.leaf));

/**
 * Ground of real places in summer: the snowy biomes lose their white ground there, and
 * snow lies only where it lasts (see zones).
 */
const THAWED = lin(0x6f7550);
const REAL_GROUND = BIOMES.map((b, i) => (b.t < 0.2 && BIOME_GROUND[i][0] > 0.3 ? THAWED : BIOME_GROUND[i]));

interface Fields { world: TerrainSource; stand: Noise; clump: Noise; eco: Ecology }
const worlds = new Map<string, Fields>();
function getFields({ seed, earth }: TileRequest): Fields {
  const key = earth ? `${earth.lat},${earth.lon},${earth.exag}` : String(seed);
  let w = worlds.get(key);
  if (!w) {
    w = { world: earth ? new EarthWorld(seed, earth) : new World(seed), stand: new Noise(seed ^ 0x2f17), clump: new Noise(seed ^ 0x6b43), eco: new Ecology(seed) };
    if (worlds.size > 1) worlds.delete(worlds.keys().next().value!);
    worlds.set(key, w);
  }
  return w;
}

/** Load what `buildTile` needs (real terrain only). False if some data could not be loaded. */
export async function prepareTile(req: TileRequest): Promise<boolean> {
  const { world } = getFields(req);
  return req.base || !(world instanceof EarthWorld) ? true : world.prepare(req.x, req.z, req.size, req.size / TILE_RES);
}

/**
 * Temperature that sets the altitude zones. Generated climates are for sea level and cool
 * with height here; real ones already are the temperature on site (0.17 = tree line).
 */
const zoneTemp = (t: number, h: number, real: boolean) => (real ? t * 1.5 - 0.08 : t - Math.max(h, 0) / 6500);

/**
 * Altitude zones from temperature cooled by altitude (~0.15 per 1000 m), only above
 * the lowlands so cold lowland biomes keep their identity:
 * forest -> subalpine -> alpine meadow -> scree -> snow.
 */
export interface Zones { sub: number; alp: number; scree: number; snow: number }
export function zones(t: number, h: number, out: Zones, real = false): Zones {
  const ta = zoneTemp(t, h, real);
  const hi = smoothstep(150, 550, h);
  out.snow = smoothstep(0.02, -0.06, ta);
  out.scree = smoothstep(0.06, 0.01, ta) * (1 - out.snow) * hi;
  out.alp = smoothstep(0.11, 0.06, ta) * (1 - out.scree - out.snow) * hi;
  out.sub = smoothstep(0.17, 0.11, ta) * (1 - out.alp - out.scree - out.snow) * hi;
  return out;
}

/** Blended grass cover at a vertex. */
function GRASS_AT(W: Float32Array, v: number, nb: number): number {
  let a = 0;
  for (let k = 0; k < nb; k++) a += GRASS[k] * W[v * nb + k];
  return a;
}

/** Per-vertex data the placement passes need. */
interface Grid {
  R: number; G: number; step: number; nb: number;
  H: Float32Array; WATER: Float32Array; W: Float32Array; T: Float32Array; M: Float32Array;
  RIV: Float32Array; VOL: Float32Array; KAR: Float32Array; N: Float32Array; params: Float32Array; ground: Float32Array;
  foliage: Float32Array; F: Fields;
  /** Site climate without vegetation effects: input of the succession model. */
  T0: Float32Array; M0: Float32Array; V0: Float32Array; VAL: Float32Array;
  /** Succession state in the tile's year. */
  COV: Float32Array; MAT: Float32Array; POT: Float32Array; HERB: Float32Array;
  /** Volcano influence and lake basin, independent of the year. */
  VOL0: Float32Array; LAKE: Float32Array;
  /** Bare bedrock bands and playas (see generator.ts). */
  OUT: Float32Array; PAN: Float32Array;
  /** Site variant noise. */
  SV: Float32Array;
  /** Real place (see zoneTemp). */
  real: boolean;
}

/** Plants colonize old lava from below: the bare zone starts lower at first and retreats upward. */
function bareLava(vol: number, year: number): number {
  if (vol <= 0) return 0;
  const up = 0.4 * smoothstep(START_YEAR, MAX_YEAR, year) - 0.12 * (1 - smoothstep(0, START_YEAR, year));
  return clamp(vol - up * (1 - smoothstep(0.6, 0.9, vol)), 0, 1);
}

export function buildTile(req: TileRequest): TileData {
  const F = getFields(req), real = !!req.earth;
  const world = F.world;
  const R = TILE_RES, G = R + 3; // grid with a 1-vertex border for normals
  const step = req.size / R;
  const nb = BIOMES.length;
  const H = new Float32Array(G * G);
  const vCount = (R + 1) * (R + 1);
  const W = new Float32Array(vCount * nb);
  const T = new Float32Array(vCount), M = new Float32Array(vCount), RIV = new Float32Array(vCount);
  const VOL = new Float32Array(vCount), KAR = new Float32Array(vCount), LAKE = new Float32Array(vCount), MTN = new Float32Array(vCount);
  const WATER = new Float32Array(vCount), FX = new Float32Array(vCount), FZ = new Float32Array(vCount);
  const T0 = new Float32Array(vCount), M0 = new Float32Array(vCount), V0 = new Float32Array(vCount), VAL = new Float32Array(vCount);
  const COV = new Float32Array(vCount), MAT = new Float32Array(vCount), POT = new Float32Array(vCount), HERB = new Float32Array(vCount), BURN = new Float32Array(vCount);
  const OUT = new Float32Array(vCount), PAN = new Float32Array(vCount);
  const s = makeSample();
  const year = clamp(req.year ?? START_YEAR, 0, MAX_YEAR);
  const site = makeSite(), st = makeState(), wv = new Float32Array(nb);
  const VOL0 = new Float32Array(vCount), SV = new Float32Array(vCount);

  const known = req.base !== undefined;
  const base = req.base ?? new Float32Array(vCount * BASE_LAYERS + G * G);
  for (let j = 0; j < G; j++) {
    for (let i = 0; i < G; i++) {
      const hi = vCount * BASE_LAYERS + j * G + i;
      if (known) s.h = base[hi];
      else { world.sample(req.x + (i - 1) * step, req.z + (j - 1) * step, s); base[hi] = s.h; s.h = base[hi]; }
      H[j * G + i] = s.h;
      if (i >= 1 && i <= R + 1 && j >= 1 && j <= R + 1) {
        const v = (j - 1) * (R + 1) + (i - 1);
        const b = v * BASE_LAYERS;
        if (!known) {
          base[b] = s.t; base[b + 1] = s.m; base[b + 2] = s.v; base[b + 3] = s.valley; base[b + 4] = s.river; base[b + 5] = s.volcano;
          base[b + 6] = s.karst; base[b + 7] = s.lake; base[b + 8] = s.mountain; base[b + 9] = s.water; base[b + 10] = s.fx; base[b + 11] = s.fz;
          base[b + 12] = s.outcrop; base[b + 13] = s.pan;
        }
        // Always continue from the stored (32-bit) values, so a regrown tile matches a fresh one exactly.
        s.t = base[b]; s.m = base[b + 1]; s.v = base[b + 2]; s.valley = base[b + 3]; s.river = base[b + 4]; s.volcano = base[b + 5];
        s.karst = base[b + 6]; s.lake = base[b + 7]; s.mountain = base[b + 8]; s.water = base[b + 9]; s.fx = base[b + 10]; s.fz = base[b + 11];
        const wx = req.x + (i - 1) * step, wz = req.z + (j - 1) * step;
        T0[v] = s.t; M0[v] = s.m; V0[v] = s.v; VAL[v] = s.valley;
        F.eco.state(F.eco.site(wx, wz, s.t, s.m, s.v, s.valley, year, site), year, st);
        biomeWeights(st.t, st.m, site.v, wv, true);
        W.set(wv, v * nb);
        COV[v] = st.cover; MAT[v] = st.maturity; POT[v] = st.potential; HERB[v] = st.herbs;
        BURN[v] = st.severity * (1 - smoothstep(4, 30, st.fireAge));
        T[v] = st.t; M[v] = st.m; RIV[v] = s.river;
        SV[v] = site.v;
        VOL0[v] = s.volcano;
        VOL[v] = bareLava(s.volcano, year); KAR[v] = s.karst; LAKE[v] = s.lake; MTN[v] = s.mountain;
        WATER[v] = s.water > s.h - 0.01 && Number.isFinite(s.water) ? s.water : -1e9;
        FX[v] = s.fx; FZ[v] = s.fz; OUT[v] = base[b + 12]; PAN[v] = base[b + 13];
      }
    }
  }

  // Never let a lake / river surface stand above a neighboring dry bank (it would look
  // like a floating slab): lower it to just under the lowest dry neighbor.
  {
    const W0 = WATER.slice();
    for (let j = 0; j <= R; j++) for (let i = 0; i <= R; i++) {
      const v = j * (R + 1) + i;
      if (W0[v] < -1e8) continue;
      let lim = W0[v];
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii > R || jj > R || W0[jj * (R + 1) + ii] > -1e8) continue;
        lim = Math.min(lim, H[(jj + 1) * G + ii + 1] - 0.25);
      }
      const hv = H[(j + 1) * G + i + 1];
      WATER[v] = lim > hv + 0.02 ? lim : -1e9;
    }
  }

  const skirtVerts = 4 * (R + 1);
  const total = vCount + skirtVerts;
  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const ground = new Float32Array(total * 3);
  const rock = new Float32Array(total * 3);
  const params = new Float32Array(total * 4);
  const patch = new Float32Array(total * 4);
  const foliage = new Float32Array(total * 3);
  const morph = new Float32Array(total * 3);
  let minY = Infinity, maxY = -Infinity;
  const z: Zones = { sub: 0, alp: 0, scree: 0, snow: 0 };

  // Which quadrant of the parent tile we are, for geomorph targets.
  const offI = Math.round((req.x - Math.floor(req.x / (2 * req.size)) * 2 * req.size) / req.size) * (R / 2);
  const offJ = Math.round((req.z - Math.floor(req.z / (2 * req.size)) * 2 * req.size) / req.size) * (R / 2);
  const Hg = (i: number, j: number) => H[(j + 1) * G + (i + 1)];

  for (let j = 0; j <= R; j++) {
    for (let i = 0; i <= R; i++) {
      const v = j * (R + 1) + i;
      const gi = (j + 1) * G + (i + 1);
      const h = H[gi];
      minY = Math.min(minY, h); maxY = Math.max(maxY, h);
      positions[v * 3] = i * step; positions[v * 3 + 1] = h; positions[v * 3 + 2] = j * step;
      const dx = H[gi + 1] - H[gi - 1], dz = H[gi + G] - H[gi - G];
      let nx = -dx, ny = 2 * step, nz = -dz;
      const nl = Math.sqrt(nx * nx + ny * ny + nz * nz); nx /= nl; ny /= nl; nz /= nl;
      normals[v * 3] = nx; normals[v * 3 + 1] = ny; normals[v * 3 + 2] = nz;

      // Geomorph target: the parent tile's surface at this vertex.
      let parentH = h;
      const oi = i & 1, oj = j & 1;
      if (oi && !oj) parentH = (Hg(i - 1, j) + Hg(i + 1, j)) * 0.5;
      else if (!oi && oj) parentH = (Hg(i, j - 1) + Hg(i, j + 1)) * 0.5;
      else if (oi && oj) {
        const I = (i >> 1) + offI, J = (j >> 1) + offJ;
        parentH = (I + J) & 1 ? (Hg(i + 1, j - 1) + Hg(i - 1, j + 1)) * 0.5 : (Hg(i - 1, j - 1) + Hg(i + 1, j + 1)) * 0.5;
      }
      morph[v * 3] = parentH - h;
      morph[v * 3 + 1] = req.size;
      // Lake / river surface level for underwater shading (neighbors' level on dry banks).
      let lv = WATER[v];
      if (lv < 0.3) {
        lv = -1e4;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const ii = i + di, jj = j + dj;
          if (ii >= 0 && jj >= 0 && ii <= R && jj <= R) lv = Math.max(lv, WATER[jj * (R + 1) + ii]);
        }
        if (lv < 0.3) lv = -1e4;
      }
      morph[v * 3 + 2] = lv;

      // Blend biome colors.
      let gr = 0, gg = 0, gb = 0, rr = 0, rg = 0, rb = 0, canopy = 0, strata = 0;
      let fr = 0, fg = 0, fb = 0, pr = 0, pg = 0, pb = 0, pa = 0;
      for (let k = 0; k < nb; k++) {
        const w = W[v * nb + k];
        if (w < 1e-4) continue;
        const g = (real ? REAL_GROUND : BIOME_GROUND)[k], r = BIOME_ROCK[k], f = BIOME_FOLIAGE[k], pc = BIOME_PATCH[k];
        gr += g[0] * w; gg += g[1] * w; gb += g[2] * w;
        rr += r[0] * w; rg += r[1] * w; rb += r[2] * w;
        fr += f[0] * w; fg += f[1] * w; fb += f[2] * w;
        // Patch color weighted by coverage, so a biome without patches doesn't dilute the color.
        pr += pc[0] * pc[3] * w; pg += pc[1] * pc[3] * w; pb += pc[2] * pc[3] * w; pa += pc[3] * w;
        canopy += CANOPY[k] * w; strata += STRATA[k] * w;
      }
      // Vegetation cover: bare soil before the herbs arrive, charred ground after a fire,
      // forest canopy only as far as trees have closed it.
      const mixG = (c: [number, number, number], a: number) => { gr += (c[0] - gr) * a; gg += (c[1] - gg) * a; gb += (c[2] - gb) * a; };
      const green = smoothstep(0.02, 0.2, GRASS_AT(W, v, nb));
      mixG(BARE, (1 - HERB[v]) * 0.85 * green);
      mixG(CHAR, BURN[v] * 0.75 * Math.max(green, POT[v]));
      canopy *= COV[v] * (0.55 + 0.45 * MAT[v]);
      pa *= 0.3 + 0.7 * COV[v]; // forest litter needs a forest
      foliage[v * 3] = fr; foliage[v * 3 + 1] = fg; foliage[v * 3 + 2] = fb;
      const patched = () => { if (pa > 1e-4) { patch[v * 4] = pr / pa; patch[v * 4 + 1] = pg / pa; patch[v * 4 + 2] = pb / pa; } };
      patched();
      const mix3 = (c: [number, number, number], a: number, rockToo?: [number, number, number]) => {
        gr += (c[0] - gr) * a; gg += (c[1] - gg) * a; gb += (c[2] - gb) * a;
        if (rockToo) { rr += (rockToo[0] - rr) * a; rg += (rockToo[1] - rg) * a; rb += (rockToo[2] - rb) * a; }
      };
      const t = T[v], X = req.x + i * step, Z = req.z + j * step;
      const mixR = (c: [number, number, number], a: number) => { rr += (c[0] - rr) * a; rg += (c[1] - rg) * a; rb += (c[2] - rb) * a; };
      const dryness = smoothstep(0.6, 0.74, T0[v]) * (1 - smoothstep(0.42, 0.56, M0[v]));
      if (!real) {
        // Whole mountain ranges share a bedrock.
        const q = F.stand.at(X / 11000 + 5, Z / 11000 - 3), q2 = F.stand.at(X / 13000 - 40, Z / 13000 + 12);
        const own = 1 - Math.min(1, strata);
        mixR(RED_GRANITE, smoothstep(0.12, 0.3, q) * 0.8 * own);
        mixR(DARK_SCHIST, smoothstep(0.12, 0.3, -q) * 0.65 * own * (1 - dryness));
        mixR(PALE_STONE, smoothstep(0.2, 0.38, q2) * 0.7 * own);
        // Dry country: terracotta river bluffs, pale sand at the foot of the mountains.
        mixR(TERRACOTTA, dryness * smoothstep(0.05, 0.4, VAL[v]) * 0.85);
        mixG(PALE_SAND, dryness * (1 - smoothstep(0.2, 0.36, M0[v])) * smoothstep(0.015, 0.06, MTN[v]) * (1 - smoothstep(0.16, 0.3, MTN[v])) * 0.75);
        if (OUT[v] > 0) { const o = OUT[v]; mixG([rr * 0.82, rg * 0.82, rb * 0.82], o * 0.92); canopy *= 1 - o * 0.85; pa *= 1 - o * 0.8; }
        if (PAN[v] > 0) { mixG(PAN_CLAY, smoothstep(0.02, 0.35, PAN[v]) * 0.85); mixG(PAN_SALT, smoothstep(0.75, 1, PAN[v]) * 0.75); canopy *= 1 - PAN[v]; pr = PAN_MUD[0] * 0.38; pg = PAN_MUD[1] * 0.38; pb = PAN_MUD[2] * 0.38; pa = 0.38; patched(); }
      }
      zones(t, h, z, real);
      // Altitude zones.
      mix3(ALPINE_GRASS, z.alp * 0.85);
      mix3(SCREE, z.scree, SCREE_ROCK);
      canopy *= 1 - z.alp - z.scree - z.snow * 0.9;
      canopy *= 1 - z.sub * 0.6;
      // Karst limestone and volcanic basalt.
      if (KAR[v] > 0) { mix3(lin(0x6f8f45), KAR[v] * 0.3, LIMESTONE); rr += (LIMESTONE[0] - rr) * KAR[v]; rg += (LIMESTONE[1] - rg) * KAR[v]; rb += (LIMESTONE[2] - rb) * KAR[v]; }
      if (VOL[v] > 0) {
        mix3(ASH, smoothstep(0.0, 0.5, VOL[v]), BASALT_ROCK);
        mix3(BASALT, smoothstep(0.5, 0.8, VOL[v]));
        mix3(SCORIA, smoothstep(0.8, 1, VOL[v]) * 0.6);
        canopy *= 1 - smoothstep(0.1, 0.4, VOL[v]);
        strata *= 1 - VOL[v];
      }
      // Shores: sand on warm coasts, gravel on cold ones; mud on river banks / lake shores.
      const wl = WATER[v] > -1e8 ? WATER[v] : 0;
      const shore = 1 - smoothstep(wl + 1.2, wl + 4.5, h);
      if (shore > 0) {
        const c = t < 0.25 || MTN[v] > 0.3 ? GRAVEL : RIV[v] > 0.05 || LAKE[v] > 0.1 || M[v] > 0.85 ? MUD : VOL[v] > 0.2 ? BASALT : BEACH;
        mix3(c, shore);
        canopy *= 1 - shore;
      }
      patch[v * 4 + 3] = pa * (1 - shore) * (1 - z.alp - z.scree - z.snow) * (1 - smoothstep(0.1, 0.4, VOL[v])) * (h < wl ? 0 : 1);
      if (h < wl) {
        const d = smoothstep(0, 40, wl - h);
        gr = lerp(SEABED[0], DEEP[0], d); gg = lerp(SEABED[1], DEEP[1], d); gb = lerp(SEABED[2], DEEP[2], d);
        // Warm shallows: seagrass meadows between bare sand, coral heads further out.
        const depth = wl - h;
        if (wl === 0 && t > 0.45 && depth < 26) {
          const n = F.clump.fbm(X / 90, Z / 90, 2);
          mixG(SEAGRASS, smoothstep(0.02, 0.09, n) * smoothstep(1.2, 3, depth) * (1 - smoothstep(12, 26, depth)) * 0.85);
          if (t > 0.72) mixG(CORAL, smoothstep(0.05, 0.13, -n) * smoothstep(3, 6, depth) * (1 - smoothstep(14, 24, depth)) * 0.8);
        }
      }
      ground[v * 3] = gr; ground[v * 3 + 1] = gg; ground[v * 3 + 2] = gb;
      rock[v * 3] = rr; rock[v * 3 + 1] = rg; rock[v * 3 + 2] = rb;
      params[v * 4] = clamp(canopy, 0, 1) * smoothstep(0.82, 0.92, ny);
      params[v * 4 + 1] = Math.max(z.snow, smoothstep(0.11, 0.0, zoneTemp(t, h, real)) * (1 - VOL[v] * 0.7)) * smoothstep(wl - 0.3, wl + 0.6, h);
      params[v * 4 + 2] = strata;
      params[v * 4 + 3] = clamp(M[v] * 1.2 - 0.3 + RIV[v] + LAKE[v] * 0.5, 0, 1);
    }
  }

  // Skirts: a curtain hanging below every edge hides cracks between LOD levels.
  const skirt = step * 3 + 6;
  EDGE.forEach((src, e) => {
    const d = vCount + e;
    positions[d * 3] = positions[src * 3];
    positions[d * 3 + 1] = positions[src * 3 + 1] - skirt;
    positions[d * 3 + 2] = positions[src * 3 + 2];
    for (let c = 0; c < 3; c++) {
      normals[d * 3 + c] = normals[src * 3 + c];
      ground[d * 3 + c] = ground[src * 3 + c];
      rock[d * 3 + c] = rock[src * 3 + c];
    }
    for (let c = 0; c < 4; c++) { params[d * 4 + c] = params[src * 4 + c]; patch[d * 4 + c] = patch[src * 4 + c]; }
    for (let c = 0; c < 3; c++) foliage[d * 3 + c] = foliage[src * 3 + c];
    morph[d * 3] = morph[src * 3]; morph[d * 3 + 1] = req.size; morph[d * 3 + 2] = morph[src * 3 + 2];
  });

  // Lake / river surfaces above sea level: one quad per wet grid cell.
  const wp: number[] = [], wi: number[] = [], wd: number[] = [];
  for (let j = 0; j < R; j++) {
    for (let i = 0; i < R; i++) {
      const vs = [j * (R + 1) + i, j * (R + 1) + i + 1, (j + 1) * (R + 1) + i, (j + 1) * (R + 1) + i + 1];
      let lvl = -1e9, wet = vs[0];
      for (const v of vs) if (WATER[v] > lvl) { lvl = WATER[v]; wet = v; }
      if (lvl < 0.3) continue;
      const base = wp.length / 3;
      for (let k = 0; k < 4; k++) {
        const v = vs[k];
        const l = WATER[v] > -1e8 ? Math.max(WATER[v], lvl - step * 0.5) : lvl;
        wp.push((i + (k & 1)) * step, l, (j + (k >> 1)) * step);
        const hv = H[(j + (k >> 1) + 1) * G + (i + (k & 1) + 1)];
        const fv = WATER[v] > -1e8 && (FX[v] !== 0 || FZ[v] !== 0) ? v : wet;
        wd.push(FX[fv], FZ[fv], Math.max(0, l - hv));
      }
      wi.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      maxY = Math.max(maxY, lvl);
    }
  }

  const grid: Grid = { R, G, step, nb, H, WATER, W, T, M, RIV, VOL, KAR, N: normals, params, ground, foliage, F, T0, M0, V0, VAL, COV, MAT, POT, HERB, VOL0, LAKE, SV, OUT, PAN, real };
  const flora = req.size <= FLORA_MAX_TILE ? placeFlora(req, grid) : NO_FLORA();
  const impostors = req.size > FLORA_MAX_TILE && req.size <= IMPOSTOR_MAX_TILE ? placeImpostors(req, grid) : new Float32Array(0);
  let grass: Float32Array = new Float32Array(0), flowers: Float32Array = new Float32Array(0);
  if (req.size <= GRASS_MAX_TILE) [grass, flowers] = placeGrass(req, grid);

  return {
    year, base, positions, normals, ground, rock, params, patch, foliage, morph, index: req.size <= 512 ? cliffIndex(H, G, step) : undefined,
    waterPos: new Float32Array(wp), waterIndex: new Uint32Array(wi), waterData: new Float32Array(wd),
    flora, impostors, grass, flowers, minY: minY - skirt, maxY,
  };
}

/** Bilinear height on the rendered surface at fractional grid coords. */
function surface(g: Grid, fx: number, fz: number): number {
  const { R, G, H } = g;
  const ix = Math.min(R - 1, Math.max(0, Math.floor(fx))), iz = Math.min(R - 1, Math.max(0, Math.floor(fz)));
  const tx = fx - ix, tz = fz - iz;
  const k = (iz + 1) * G + (ix + 1);
  return (H[k] * (1 - tx) + H[k + 1] * tx) * (1 - tz) + (H[k + G] * (1 - tx) + H[k + G + 1] * tx) * tz;
}

/**
 * Species mix of a climate: per-hectare densities, then groves and size. Blending all the biomes
 * is the costly part of placing a plant, and neighbors share nearly the same climate, so
 * results are cached on a fine climate grid (steps of 0.008).
 */
const mixes = new Map<number, Float32Array>();
const mixW = new Float32Array(BIOMES.length);
const Q = 125;
function speciesMix(t: number, m: number, v: number): Float32Array {
  const a = Math.round(t * Q), b = Math.round(m * Q), c = Math.round(v * Q), key = (a * 256 + b) * 256 + c;
  let mix = mixes.get(key);
  if (mix) return mix;
  mix = new Float32Array(SPECIES_COUNT + 2);
  biomeWeights(a / Q, b / Q, c / Q, mixW, true);
  for (let k = 0; k < BIOMES.length; k++) {
    const w = mixW[k];
    if (w < 0.004) continue;
    const fd = FLORA_DENS[k];
    for (const f of BIOME_SPECIES[k]) mix[f] += fd[f] * w;
    mix[SPECIES_COUNT] += GROVES[k] * w; mix[SPECIES_COUNT + 1] += SIZE[k] * w;
  }
  // Species that are a trace of the mix would each cost draw calls for a handful of plants.
  let total = 0;
  for (let f = 0; f < SPECIES_COUNT; f++) total += mix[f];
  for (let f = 0; f < SPECIES_COUNT; f++) if (mix[f] < total * 0.02) mix[f] = 0;
  if (mixes.size > 20000) mixes.clear();
  mixes.set(key, mix);
  return mix;
}

/** Per-hectare density of every species at a vertex, with zone / landform rules applied. */
interface Local { groves: number; size: number }
function floraDensity(g: Grid, v: number, mix: Float32Array, t: number, year: number, h: number, out: Float32Array, z: Zones, loc: Local): void {
  for (let f = 0; f < SPECIES_COUNT; f++) out[f] = mix[f];
  loc.groves = mix[SPECIES_COUNT]; loc.size = mix[SPECIES_COUNT + 1];
  loc.size = loc.size || 1;
  if (g.real) { out[Sp.Spruce] += out[Sp.SnowSpruce]; out[Sp.SnowSpruce] = 0; }
  zones(t, h, z, g.real);
  const ny = g.N[v * 3 + 1];
  const slopeTrees = smoothstep(0.76, 0.9, ny);
  const vol = smoothstep(0.15, 0.45, bareLava(g.VOL0[v], year));
  const open = 1 - z.alp - z.scree - z.snow;
  for (let f = 0; f < SPECIES_COUNT; f++) {
    if (out[f] === 0) continue;
    let k = 1;
    // Conifers reach the tree line; broadleaf trees give up lower, in the subalpine zone.
    if (IS_TREE[f]) k = (IS_CONIFER[f] ? open * (1 - z.sub * 0.6) : open * (1 - z.sub * 0.85)) * slopeTrees;
    else if (IS_LOW[f]) k = (1 - z.scree - z.snow) * smoothstep(0.7, 0.85, ny);
    else k = (1 + z.alp + z.scree * 3) * smoothstep(0.5, 0.65, ny); // boulders
    if (g.OUT[v] > 0 || g.PAN[v] > 0) {
      const o = g.OUT[v], p = 1 - smoothstep(0.02, 0.3, g.PAN[v]);
      k *= IS_TREE[f] ? (1 - o * 0.93) * p : IS_LOW[f] ? (1 - o * 0.6) * p : (1 + o * 1.5) * lerp(0.15, 1, p);
    }
    out[f] *= k * (1 - vol * (f === Sp.Boulder || f === Sp.DeadTree ? 0 : 0.95));
  }
  // Subalpine: stunted spruce and fir take over near the tree line.
  if (z.sub > 0.2 && slopeTrees > 0) { out[Sp.Spruce] += 6 * z.sub * slopeTrees; out[Sp.Fir] += 4 * z.sub * slopeTrees; }
  if (vol > 0) { out[Sp.DeadTree] += 0.4 * vol; out[Sp.Boulder] += 2 * vol; }
  if (z.alp > 0.3) { out[Sp.Bush] += 2 * z.alp; out[Sp.Heather] += 6 * z.alp; out[Sp.Juniper] += 1.5 * z.alp; }
  // Reeds on wet ground next to lakes and rivers.
  // (From the lasting climate: a plant's identity must not depend on the year shown.)
  const wet = clamp(g.M0[v] * 1.2 - 0.3 + g.RIV[v] + g.LAKE[v] * 0.5, 0, 1);
  if (wet > 0.75 && t > 0.15) out[Sp.Reed] += (wet - 0.75) * 120 * (1 - vol);
}

/**
 * Forest structure noise at a world position: `mask` is 0 in clearings and ~1.7 in
 * dense stands (averaging about 1), `edge` is 0 at a stand edge and 1 deep inside.
 */
function stand(F: Fields, x: number, z: number, groves: number): { mask: number; edge: number } {
  const n = F.stand.fbm(x / 260, z / 260, 3) + F.stand.at(x / 70 + 40, z / 70) * 0.15;
  const inside = smoothstep(-0.18, 0.22, n);
  return { mask: lerp(1, inside * 1.75, groves), edge: lerp(1, smoothstep(-0.1, 0.4, n), groves) };
}

/** Species grow in clumps: a slow per-species noise multiplies its weight (x0.3 .. x3.5). */
function clump(F: Fields, f: number, x: number, z: number): number {
  return Math.exp(1.25 * F.clump.at(x / 170 + f * 13.7, z / 170 - f * 7.3));
}

/** Leaf tint for a species under a biome foliage color: ratio of the target color to the model's leaf color. */
function leafTint(f: number, fol: Float32Array, v: number, jitter: number, out: number[]): void {
  const s = SPECIES[f], L = LEAF[f];
  for (let c = 0; c < 3; c++) {
    const base = L[c];
    if (base <= 0) { out[c] = 1; continue; }
    const target = lerp(base, fol[v * 3 + c], s.tint);
    out[c] = clamp((target / base) * jitter, 0.25, 4);
  }
}

/**
 * Individual plants. Every 4 m cell is a slot holding one plant after another: a seed
 * arrives, its species is drawn from what establishes at this succession stage *in its
 * birth year*, it grows, dies (thinned out, of age or in a fire), and the gap is seeded
 * again. A plant's identity is fixed at birth, so forests change species only as fast as
 * trees are replaced, and each species only as fast as its seed travels (traits.ts).
 */
function placeFlora(req: TileRequest, g: Grid): Flora {
  const { R, step, F } = g;
  const year = clamp(req.year ?? START_YEAR, 0, MAX_YEAR);
  const cells = Math.round(req.size / FLORA_CELL);
  const cx0 = Math.round(req.x / FLORA_CELL), cz0 = Math.round(req.z / FLORA_CELL);
  const out: number[] = [];
  const cellArea = (FLORA_CELL * FLORA_CELL) / 10000;
  const dens = new Float32Array(SPECIES_COUNT), refuge = new Float32Array(SPECIES_COUNT), clumps = new Float32Array(SPECIES_COUNT);
  const z: Zones = { sub: 0, alp: 0, scree: 0, snow: 0 };
  const loc: Local = { groves: 0, size: 1 };
  const tint = [1, 1, 1];
  const site = makeSite(), state = makeState(), end = makeState(), track = makeTrack();
  const seed = req.seed;
  const horizon = year + req.ahead;

  // The slot being processed.
  let flat = false; // lies on water: no lean
  let gx = 0, gz = 0, px = 0, pz = 0, h = 0, v = 0, edge = 1;
  let st = { mask: 1, edge: 1 };

  /** Species that sprouts here in a year (-1: none), `since` years after an era began. */
  const establish = (birth: number, era: Era, id: number): number => {
    lookup(track, birth, state);
    floraDensity(g, v, speciesMix(state.t, state.m, site.v), state.t, birth, h, dens, z, loc);
    succession(dens, state);
    // Seed comes from the edge of the burn, or from the mother trees of year 0.
    const age = era.from >= 0 ? birth - site.fireYear[era.from] : birth;
    const edgeDist = era.from >= 0 ? site.fireEdge[era.from] : -1;
    st = stand(F, px, pz, loc.groves);
    edge = st.edge;
    let total = 0;
    for (let f = 0; f < SPECIES_COUNT; f++) {
      if (dens[f] === 0) continue;
      if (f === Sp.Boulder) { dens[f] = 0; continue; }
      if (clumps[f] === 0) clumps[f] = clump(F, f, px, pz);
      let d = dens[f] * clumps[f];
      if (IS_TREE[f]) d *= st.mask * TREE_DENSITY;
      else if (f === Sp.Bush || f === Sp.Fern || f === Sp.Thicket) d *= lerp(1.4, 0.8, st.edge); // undergrowth thrives at stand edges
      if (f !== Sp.DeadTree && f !== Sp.Log) {
        if (edgeDist < 0 && refuge[f] < 0 && !seedEverywhere(f, age)) refuge[f] = refugeDistance(f, px, pz, seed);
        d *= seedSupply(f, age, edgeDist < 0 ? refuge[f] : edgeDist);
      }
      dens[f] = d;
      total += d;
    }
    // The slot's fixed draw decides whether it is occupied, a new draw which species wins.
    if (hash2(gx, gz, seed) >= total * cellArea) return -1;
    let pick = hash2(gx, gz, seed + 60 + id * 31) * total;
    for (let f = 0; f < SPECIES_COUNT; f++) if (dens[f] > 0 && (pick -= dens[f]) <= 0) return f;
    return -1;
  };

  const emit = (type: number, birth: number, death: number, rate: number, id: number) => {
    const s = seed + id * 31;
    const tree = IS_TREE[type] === 1;
    // Full-grown size: genes and site; smaller at stand edges and near the tree line.
    let hs = (0.75 + 0.4 * hash2(gx, gz, s + 3)) * (tree ? loc.size * (0.7 + 0.3 * edge) : 0.8 + 0.4 * hash2(gx, gz, s + 9));
    if (tree && z.sub > 0.2) hs *= 1 - z.sub * 0.4;
    const ws = hs * (0.8 + 0.4 * hash2(gx, gz, s + 6));
    const share = heightShare(year + 1 - birth, rate);
    const model = modelFor(tree && type !== Sp.DeadTree ? share : 1, hash2(gx, gz, s + 5));
    // Lean: trees tilt a little downhill and at random; low plants follow the ground.
    const nx = g.N[v * 3], nz = g.N[v * 3 + 2];
    const follow = tree ? 0.22 : 0.8, wob = tree ? 0.05 : 0.12;
    const lx = flat ? 0 : nx * follow + (hash2(gx, gz, s + 7) - 0.5) * wob;
    const lz = flat ? 0 : nz * follow + (hash2(gx, gz, s + 8) - 0.5) * wob;
    leafTint(type, g.foliage, v, 0.85 + 0.3 * hash2(gx, gz, s + 10), tint);
    // Hue drift per tree: some a touch warmer, some cooler.
    const hue = (hash2(gx, gz, s + 11) - 0.5) * 0.16;
    out.push(type * MODELS + model, px, h, pz, hs, ws, hash2(gx, gz, s + 4) * Math.PI * 2,
      lx, lz, tint[0] * (1 + hue), tint[1], tint[2] * (1 - hue), birth, death, rate, STAGE_HEIGHT[stageOf(model)], hs * SPECIES[type].height * share);
  };

  /** Resist draw of the occupant of this slot against fire k. */
  const resists = (type: number, k: number) => IS_TREE[type] === 1 && survivesFire(type, site.severity[k], hash2(gx, gz, seed + 90 + k));

  /**
   * Follow the generations of an era. Calls `emit` for the plants alive between `from` and
   * `to` when `show` is set; returns the plant alive at `to` in `last`.
   */
  const last = { type: -1, birth: 0, death: 0, id: 0 };
  const walk = (era: Era, from: number, to: number, show: boolean, depth: number): void => {
    let b = era.start + 4 + 60 * hash2(gx, gz, seed + 20 + era.id), id = era.id * 40;
    last.type = -1;
    // A tree that survived the fire keeps its slot until it dies.
    if (era.from >= 0 && depth < 3) {
      const at = site.fireYear[era.from] - 0.01;
      walk(eraAt(site, gx, gz, seed, at, { start: 0, end: 0, from: -1, to: -1, id: 0 }), at, at, false, depth + 1);
      if (last.type >= 0) {
        if (resists(last.type, era.from)) {
          const { type, birth, death, id: i } = last;
          if (show && birth <= to && death + 14 > from) emit(type, birth, death, GROWTH[type], i);
          if (birth <= to && death > to) return;
          b = Math.max(b, death + 8);
        } else if (show && IS_TREE[last.type] && at - last.birth > 25) {
          // A burnt tree stands as a dead snag for a few decades before it falls.
          const falls = at + 8 + 30 * hash2(gx, gz, seed + 12);
          if (from < falls + 14) emit(Sp.DeadTree, at - 200, falls, 1, last.id);
        }
        last.type = -1;
      }
    }
    for (let n = 0; n < 30 && b <= to && b < era.end; n++, id++) {
      const type = establish(b, era, id);
      if (type < 0) { b += 130 + 90 * hash2(gx, gz, seed + 24 + id); continue; }
      const span = type === Sp.DeadTree || type === Sp.Log ? 90 : lifeSpan(type, state.maturity, hash2(gx, gz, seed + 25 + id), hash2(gx, gz, seed + 26 + id));
      // In a settled stand short-lived plants are followed by their own offspring for up to
      // 400 years. (The number of cycles must not depend on the year shown.)
      const cycle = span + 8, cycles = state.maturity > 0.7 ? Math.max(1, Math.floor(400 / cycle)) : 1;
      const skip = Math.min(cycles - 1, Math.max(0, Math.floor((from - 14 - b) / cycle)));
      const next = b + cycles * cycle;
      b += skip * cycle;
      if (b >= era.end) break;
      let death = b + span;
      if (death > era.end && !(era.to >= 0 && resists(type, era.to))) death = era.end;
      if (show && death + 14 > from) {
        // Snags and logs are left over from older trees: they lie there, they do not grow.
        if (type === Sp.DeadTree || type === Sp.Log) emit(type, b - 200, death, 1, id);
        else emit(type, b, death, GROWTH[type], id);
      }
      if (b > to) return;
      if (death > to) { last.type = type; last.birth = b; last.death = death; last.id = id; return; }
      // The next offspring may sprout within the look-ahead.
      if (show && skip + 1 < cycles && death + 8 <= to && death + 8 < era.end) emit(type, death + 8, Math.min(death + 8 + span, era.end), GROWTH[type], id);
      b = next;
    }
  };

  /** Still, shallow water: lily pads in patches, reeds and drowned snags near the banks. */
  const waterPlants = (): void => {
    const top = g.WATER[v], depth = top - h, t = g.T0[v];
    if (g.RIV[v] > 0.05 || depth > 3 || t < 0.16 || year < 15) return;
    const n = F.clump.fbm(px / 45, pz / 45, 2), r = hash2(gx, gz, seed);
    // Fixed plants: they do not take part in the succession on land.
    loc.size = 1; z.sub = 0; edge = 1;
    if (t > 0.27 && depth > 0.35 && n > 0.04) { if (r < 0.2) { h = top + 0.02; flat = true; emit(Sp.WaterLily, 10, 1e6, 1, 0); flat = false; } }
    else if (depth < 1.3 && n < -0.02) { if (r < 0.24) emit(Sp.Reed, 8, 1e6, 0.5, 0); }
    else if (r < 0.006) emit(Sp.DeadTree, -200, 1e6, 1, 0);
  };

  const era: Era = { start: 0, end: 0, from: -1, to: -1, id: 0 };
  for (let cj = 0; cj < cells; cj++) {
    for (let ci = 0; ci < cells; ci++) {
      gx = cx0 + ci; gz = cz0 + cj;
      if (hash2(gx, gz, seed) > MAX_PER_CELL) continue;
      px = (gx + hash2(gx, gz, seed + 1)) * FLORA_CELL;
      pz = (gz + hash2(gx, gz, seed + 2)) * FLORA_CELL;
      const fx = (px - req.x) / step, fz = (pz - req.z) / step;
      h = surface(g, fx, fz);
      v = Math.round(fz) * (R + 1) + Math.round(fx);
      if (g.WATER[v] > h + 0.15 && h > 0.3) { waterPlants(); continue; }
      if (h < 1.6 || h < g.WATER[v] + 0.8 || g.RIV[v] > 0.2) continue;
      F.eco.site(px, pz, g.T0[v], g.M0[v], g.V0[v], g.VAL[v], horizon + 110, site);
      clumps.fill(0); refuge.fill(-1);
      // Rocks do not live or die; half of the slots may hold one.
      if (IS_ROCK_SLOT(gx, gz, seed)) {
        floraDensity(g, v, speciesMix(site.t, site.m, site.v), g.T0[v], START_YEAR, h, dens, z, loc);
        if (hash2(gx, gz, seed) < dens[Sp.Boulder] * clump(F, Sp.Boulder, px, pz) * cellArea * ROCK_SHARE) { emit(Sp.Boulder, -1e4, 1e6, 1, 0); continue; }
      }
      F.eco.state(site, trackEnd(horizon), end, track);
      walk(eraAt(site, gx, gz, seed, year, era), year, horizon, true, 0);
      // The next era may begin within the look-ahead.
      if (era.end < horizon) walk(eraAt(site, gx, gz, seed, era.end + 0.01, era), Math.max(year, era.start), horizon, true, 2);
    }
  }
  return packFlora(out);
}
const ROCK_SHARE = 2;
/** Half of the slots may hold a rock (at twice the density), so rocks and plants share the grid. */
const IS_ROCK_SLOT = (gx: number, gz: number, seed: number) => hash2(gx, gz, seed + 13) < 1 / ROCK_SHARE;

const RAW = 17; // key, x, y, z, height, width, rotation, lean x, lean z, r, g, b, birth, death, growth rate, model height share, height now (m)

/** Group plants by model (tallest first) and compose their instance matrices (same math as THREE.Matrix4.compose). */
function packFlora(raw: number[]): Flora {
  const n = raw.length / RAW;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => raw[a * RAW] - raw[b * RAW] || raw[b * RAW + 16] - raw[a * RAW + 16]);
  const out = new Float32Array(n * 16), tint = new Float32Array(n * 3), life = new Float32Array(n * 4);
  const runs: number[] = [];
  let k = 0;
  let o = 0;
  for (const i of order) {
    const b = i * RAW;
    const hs = raw[b + 4], ws = raw[b + 5], rot = raw[b + 6], lx = raw[b + 7], lz = raw[b + 8];
    // Yaw about y, then lean about the horizontal axis perpendicular to (lx, lz).
    const sy = Math.sin(rot / 2), cy = Math.cos(rot / 2);
    let qx = 0, qy = sy, qz = 0, qw = cy;
    const ang = Math.min(Math.hypot(lx, lz), 0.9);
    if (ang > 1e-4) {
      const al = Math.hypot(lz, lx), ax = lz / al, az = -lx / al;
      const st = Math.sin(ang / 2), ct = Math.cos(ang / 2);
      const tx = ax * st, tz = az * st, tw = ct; // tilt quaternion (tx, 0, tz, tw)
      // q = tilt * yaw
      qx = tw * 0 + tx * cy + 0 * 0 - tz * sy;
      qy = tw * sy + 0 * cy + tz * 0 - tx * 0;
      qz = tw * 0 + tz * cy + tx * sy - 0 * 0;
      qw = tw * cy - tx * 0 - 0 * sy - tz * 0;
    }
    const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
    const xx = qx * x2, xy = qx * y2, xz = qx * z2, yy = qy * y2, yz = qy * z2, zz = qz * z2;
    const wx = qw * x2, wy = qw * y2, wz = qw * z2;
    out[o] = (1 - (yy + zz)) * ws; out[o + 1] = (xy + wz) * ws; out[o + 2] = (xz - wy) * ws;
    out[o + 4] = (xy - wz) * hs; out[o + 5] = (1 - (xx + zz)) * hs; out[o + 6] = (yz + wx) * hs;
    out[o + 8] = (xz + wy) * ws; out[o + 9] = (yz - wx) * ws; out[o + 10] = (1 - (xx + yy)) * ws;
    out[o + 12] = raw[b + 1]; out[o + 13] = raw[b + 2] - 0.15; out[o + 14] = raw[b + 3]; out[o + 15] = 1;
    o += 16;
    for (let c = 0; c < 3; c++) tint[k * 3 + c] = raw[b + 9 + c];
    for (let c = 0; c < 4; c++) life[k * 4 + c] = raw[b + 12 + c];
    let q = runs.length - RUN;
    if (q < 0 || runs[q] !== raw[b]) { q = runs.length; runs.push(raw[b], k, 0, 0, 0); }
    for (let c = 0; c < HEIGHTS.length; c++) if (raw[b + 16] >= HEIGHTS[c]) runs[q + 2 + c]++;
    k++;
  }
  return { runs: new Int32Array(runs), matrix: out, tint, life };
}

/**
 * Distant trees, faked: one cheap low-poly shape stands in for a small cluster of
 * trees so forests keep a 3D silhouette beyond the real-tree range. Each takes the
 * crown color its species has in this biome.
 */
function placeImpostors(req: TileRequest, g: Grid): Float32Array {
  const { R, step, F } = g;
  const C = IMPOSTOR_CELL;
  const cells = Math.round(req.size / C);
  const cx0 = Math.round(req.x / C), cz0 = Math.round(req.z / C);
  const dens = new Float32Array(SPECIES_COUNT);
  const z: Zones = { sub: 0, alp: 0, scree: 0, snow: 0 };
  const loc: Local = { groves: 0, size: 1 };
  const tint = [1, 1, 1];
  const state = makeState();
  const out: number[] = [];
  const year = clamp(req.year ?? START_YEAR, 0, MAX_YEAR);
  const area = (C * C) / 10000;
  const seed = req.seed ^ 0x1abc;
  for (let cj = 0; cj < cells; cj++) {
    for (let ci = 0; ci < cells; ci++) {
      const gx = cx0 + ci, gz = cz0 + cj;
      const px = (gx + 0.1 + 0.8 * hash2(gx, gz, seed + 1)) * C;
      const pz = (gz + 0.1 + 0.8 * hash2(gx, gz, seed + 2)) * C;
      const fx = (px - req.x) / step, fz = (pz - req.z) / step;
      const v = Math.round(fz) * (R + 1) + Math.round(fx);
      const h = surface(g, fx, fz);
      if (h < 2 || h < g.WATER[v] + 1) continue;
      floraDensity(g, v, speciesMix(g.T[v], g.M[v], g.SV[v]), g.T[v], year, h, dens, z, loc);
      state.t = g.T[v]; state.cover = g.COV[v]; state.maturity = g.MAT[v]; state.potential = g.POT[v]; state.herbs = g.HERB[v];
      const pot = state.potential, grown = pot > 0.08 ? 0.35 + 0.65 * state.maturity : 1;
      succession(dens, state);
      const st = stand(F, px, pz, loc.groves);
      let trees = 0;
      for (const f of TREE_SPECIES) { if (dens[f] > 0) { dens[f] *= clump(F, f, px, pz) * st.mask * (seedEverywhere(f, year) ? 1 : seedSupply(f, year, refugeDistance(f, px, pz, req.seed))); trees += dens[f]; } }
      const p = Math.min(1, trees * area * 0.3 * (pot > 0.08 ? state.cover * grown : 1));
      const r = hash2(gx, gz, seed);
      if (r > p) continue;
      // Pick the species proportionally, then use its impostor shape and crown color.
      let pick = hash2(gx, gz, seed + 3) * trees, type = TREE_SPECIES[0];
      for (const f of TREE_SPECIES) { pick -= dens[f]; if (pick <= 0) { type = f; break; } }
      const S = SPECIES[type];
      const scale = grown * (S.height / 16) * (0.8 + hash2(gx, gz, seed + 4) * 0.5) * loc.size * (0.7 + 0.3 * st.edge) * (1 - z.sub * 0.35);
      leafTint(type, g.foliage, v, 0.9 + 0.2 * hash2(gx, gz, seed + 5), tint);
      const L = LEAF[type];
      out.push(S.impostor, px, h, pz, scale, L[0] * tint[0], L[1] * tint[1], L[2] * tint[2]);
    }
  }
  return new Float32Array(out);
}

function placeGrass(req: TileRequest, g: Grid): [Float32Array, Float32Array] {
  const { R, step, nb } = g;
  const cells = Math.floor(req.size / GRASS_CELL);
  const out: number[] = [], fl: number[] = [];
  const seed = req.seed ^ 0x5bd1e995;
  const z: Zones = { sub: 0, alp: 0, scree: 0, snow: 0 };
  for (let cj = 0; cj < cells; cj++) {
    for (let ci = 0; ci < cells; ci++) {
      const gx = Math.round(req.x / GRASS_CELL) + ci, gz = Math.round(req.z / GRASS_CELL) + cj;
      const px = (gx + hash2(gx, gz, seed)) * GRASS_CELL, pz = (gz + hash2(gx, gz, seed + 1)) * GRASS_CELL;
      const fx = (px - req.x) / step, fz = (pz - req.z) / step;
      if (fx < 0 || fz < 0 || fx >= R || fz >= R) continue;
      const v = Math.round(fz) * (R + 1) + Math.round(fx);
      const h = surface(g, fx, fz);
      if (h < 2.2 || h < g.WATER[v] + 0.6) continue;
      zones(g.T[v], h, z, g.real);
      let dens = 0, fdens = 0, fbest = 0, fw = -1;
      for (let k = 0; k < nb; k++) {
        const w = g.W[v * nb + k];
        dens += GRASS[k] * w; fdens += FLOWERS[k] * w;
        if (FLOWERS[k] * w > fw) { fw = FLOWERS[k] * w; fbest = k; }
      }
      dens *= g.HERB[v]; fdens *= g.HERB[v] * lerp(1.7, 1, g.COV[v]); // meadows bloom before trees close in
      dens = lerp(dens, 0.9, z.alp) * (1 - z.scree - z.snow);
      fdens = lerp(fdens, 0.45, z.alp) * (1 - z.scree - z.snow);
      // Patchy meadows.
      const patch = 0.55 + 0.45 * Math.sin(px * 0.031 + Math.sin(pz * 0.017) * 3) * Math.sin(pz * 0.027 + Math.sin(px * 0.013) * 2);
      const ok = (1 - g.params[v * 4 + 1]) * smoothstep(0.8, 0.9, g.N[v * 3 + 1]) * (1 - smoothstep(0.1, 0.3, g.VOL[v])) * (1 - g.OUT[v] * 0.9) * (1 - smoothstep(0.02, 0.3, g.PAN[v]));
      const r = hash2(gx, gz, seed + 2);
      const var1 = 0.8 + hash2(gx, gz, seed + 3) * 0.45;
      const rot = hash2(gx, gz, seed + 4) * 6.283, sc = 0.55 + hash2(gx, gz, seed + 5) * 0.8;
      // Flowers cluster where the patch field is high.
      const fp = fdens * ok * smoothstep(0.6, 0.95, patch) * 0.55;
      if (r < fp) {
        const pal = z.alp > 0.5 ? ALPINE_FLOWERS : FLOWER_COLORS[fbest];
        const c = pal[Math.floor(hash2(gx >> 3, gz >> 3, seed + 6) * pal.length)];
        fl.push(px, h, pz, rot, c[0], c[1], c[2], 0.8 + sc * 0.4);
        continue;
      }
      if (r - fp > dens * patch * ok) continue;
      const gr = g.ground;
      out.push(px, h, pz, rot, gr[v * 3] * var1 * 1.05, gr[v * 3 + 1] * var1 * 1.1, gr[v * 3 + 2] * var1 * 0.9, sc);
    }
  }
  return [new Float32Array(out), new Float32Array(fl)];
}
