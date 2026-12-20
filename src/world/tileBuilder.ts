import { World, makeSample } from './generator.ts';
import { BIOMES, BIOME_GROUND, BIOME_ROCK, FLORA_COUNT, hexToLinear } from './biomes.ts';
import { hash2, smoothstep, clamp } from './noise.ts';

/** Grid segments per tile side. Every LOD level uses the same count, so a tile half the size has twice the detail. */
export const TILE_RES = 64;
/** Tiles at or below this size also get trees and rocks. */
export const FLORA_MAX_TILE = 512;
/** Flora candidate grid spacing in meters (world-aligned, so placement is stable across LOD levels). */
export const FLORA_CELL = 4;
/** Tiles at or below this size also get grass tufts. */
export const GRASS_MAX_TILE = 128;
/** Grass candidate grid spacing in meters. */
export const GRASS_CELL = 1.1;

export interface TileRequest {
  seed: number;
  /** Tile origin (min corner) and edge length in meters. */
  x: number;
  z: number;
  size: number;
}

export interface TileData {
  positions: Float32Array; // local to tile origin
  normals: Float32Array;
  ground: Float32Array;
  rock: Float32Array;
  /** x: canopy tint for distant forests, y: snow potential, z: strata (badlands bands), w: wetness */
  params: Float32Array;
  index: Uint16Array;
  /** Per instance: type, x, y, z, scale, rotation, tint (world coords). */
  flora: Float32Array;
  /** Per grass tuft: x, y, z, rotation, r, g, b, scale (world coords, linear color). */
  grass: Float32Array;
  minY: number;
  maxY: number;
}

const BEACH = hexToLinear(0xd9c99a);
const GRAVEL = hexToLinear(0x8d8b84);
const MUD = hexToLinear(0x5b5440);
const SEABED = hexToLinear(0x9d8f6c);
const DEEP = hexToLinear(0x3b4a4a);

const CANOPY = BIOMES.map((b) => b.canopy);
const GRASS = BIOMES.map((b) => b.grass ?? 0);
const STRATA = BIOMES.map((b) => b.strata ?? 0);
const FLORA_DENS: Float32Array[] = BIOMES.map((b) => {
  const a = new Float32Array(FLORA_COUNT);
  for (const [k, v] of Object.entries(b.flora)) a[Number(k)] = v as number;
  return a;
});

const worlds = new Map<number, World>();
function getWorld(seed: number): World {
  let w = worlds.get(seed);
  if (!w) { w = new World(seed); worlds.clear(); worlds.set(seed, w); }
  return w;
}

export function buildTile(req: TileRequest): TileData {
  const world = getWorld(req.seed);
  const R = TILE_RES, G = R + 3; // grid with a 1-vertex border for normals
  const step = req.size / R;
  const nb = BIOMES.length;
  const H = new Float32Array(G * G);
  const vCount = (R + 1) * (R + 1);
  const W = new Float32Array(vCount * nb); // biome weights for interior vertices
  const T = new Float32Array(vCount), M = new Float32Array(vCount), RIV = new Float32Array(vCount);
  const s = makeSample();

  for (let j = 0; j < G; j++) {
    for (let i = 0; i < G; i++) {
      const wx = req.x + (i - 1) * step, wz = req.z + (j - 1) * step;
      const interior = i >= 1 && i <= R + 1 && j >= 1 && j <= R + 1;
      world.sample(wx, wz, s);
      H[j * G + i] = s.h;
      if (interior) {
        const v = (j - 1) * (R + 1) + (i - 1);
        W.set(s.w, v * nb);
        T[v] = s.t; M[v] = s.m; RIV[v] = s.river;
      }
    }
  }

  const skirtVerts = 4 * (R + 1);
  const total = vCount + skirtVerts;
  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const ground = new Float32Array(total * 3);
  const rock = new Float32Array(total * 3);
  const params = new Float32Array(total * 4);
  let minY = Infinity, maxY = -Infinity;

  for (let j = 0; j <= R; j++) {
    for (let i = 0; i <= R; i++) {
      const v = j * (R + 1) + i;
      const gi = (j + 1) * G + (i + 1);
      const h = H[gi];
      minY = Math.min(minY, h); maxY = Math.max(maxY, h);
      positions[v * 3] = i * step; positions[v * 3 + 1] = h; positions[v * 3 + 2] = j * step;
      // Central-difference normal.
      const dx = H[gi + 1] - H[gi - 1], dz = H[gi + G] - H[gi - G];
      let nx = -dx, ny = 2 * step, nz = -dz;
      const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      normals[v * 3] = nx; normals[v * 3 + 1] = ny; normals[v * 3 + 2] = nz;

      // Blend biome colors.
      let gr = 0, gg = 0, gb = 0, rr = 0, rg = 0, rb = 0, canopy = 0, strata = 0;
      for (let k = 0; k < nb; k++) {
        const w = W[v * nb + k];
        const g = BIOME_GROUND[k], r = BIOME_ROCK[k];
        gr += g[0] * w; gg += g[1] * w; gb += g[2] * w;
        rr += r[0] * w; rg += r[1] * w; rb += r[2] * w;
        canopy += CANOPY[k] * w; strata += STRATA[k] * w;
      }
      const t = T[v];
      // Shores: sand on warm coasts, gravel on cold ones; mud on river banks.
      const shore = 1 - smoothstep(1.2, 4.5, h);
      if (shore > 0) {
        const c = t < 0.25 ? GRAVEL : RIV[v] > 0.05 || M[v] > 0.85 ? MUD : BEACH;
        gr += (c[0] - gr) * shore; gg += (c[1] - gg) * shore; gb += (c[2] - gb) * shore;
        canopy *= 1 - shore;
      }
      if (h < 0) {
        const d = smoothstep(0, 60, -h);
        const a = SEABED, b = DEEP;
        gr = a[0] + (b[0] - a[0]) * d; gg = a[1] + (b[1] - a[1]) * d; gb = a[2] + (b[2] - a[2]) * d;
      }
      ground[v * 3] = gr; ground[v * 3 + 1] = gg; ground[v * 3 + 2] = gb;
      rock[v * 3] = rr; rock[v * 3 + 1] = rg; rock[v * 3 + 2] = rb;
      // Snow potential: temperature cooled by altitude (~0.15 per 1000 m).
      const coldness = clamp(t - Math.max(h, 0) / 6500, -1, 1);
      const snow = smoothstep(0.11, 0.0, coldness);
      params[v * 4] = canopy * smoothstep(0.82, 0.92, ny) * (1 - snow);
      params[v * 4 + 1] = snow;
      params[v * 4 + 2] = strata;
      params[v * 4 + 3] = clamp(M[v] * 1.2 - 0.3, 0, 1);
    }
  }

  // Skirts: a curtain hanging below every edge hides cracks between LOD levels.
  const skirt = step * 3 + 6;
  const edge: number[] = [];
  for (let i = 0; i <= R; i++) edge.push(i);                     // north (j=0)
  for (let i = 0; i <= R; i++) edge.push(R * (R + 1) + i);       // south
  for (let j = 0; j <= R; j++) edge.push(j * (R + 1));           // west
  for (let j = 0; j <= R; j++) edge.push(j * (R + 1) + R);       // east
  edge.forEach((src, e) => {
    const d = vCount + e;
    positions[d * 3] = positions[src * 3];
    positions[d * 3 + 1] = positions[src * 3 + 1] - skirt;
    positions[d * 3 + 2] = positions[src * 3 + 2];
    for (let c = 0; c < 3; c++) {
      normals[d * 3 + c] = normals[src * 3 + c];
      ground[d * 3 + c] = ground[src * 3 + c];
      rock[d * 3 + c] = rock[src * 3 + c];
    }
    for (let c = 0; c < 4; c++) params[d * 4 + c] = params[src * 4 + c];
  });

  const idx: number[] = [];
  for (let j = 0; j < R; j++) {
    for (let i = 0; i < R; i++) {
      const a = j * (R + 1) + i, b = a + 1, c = a + R + 1, d = c + 1;
      // Alternate the diagonal to reduce directional artifacts.
      if ((i + j) & 1) idx.push(a, c, b, b, c, d);
      else idx.push(a, c, d, a, d, b);
    }
  }
  // Skirt quads (both windings, so orientation doesn't matter).
  for (let side = 0; side < 4; side++) {
    for (let k = 0; k < R; k++) {
      const s0 = edge[side * (R + 1) + k], s1 = edge[side * (R + 1) + k + 1];
      const d0 = vCount + side * (R + 1) + k, d1 = d0 + 1;
      idx.push(s0, d0, s1, s1, d0, d1, s0, s1, d0, s1, d1, d0);
    }
  }

  const flora = req.size <= FLORA_MAX_TILE ? placeFlora(req, H, W, T, RIV, normals) : new Float32Array(0);
  const grass = req.size <= GRASS_MAX_TILE ? placeGrass(req, H, W, ground, params, normals) : new Float32Array(0);

  return { positions, normals, ground, rock, params, index: new Uint16Array(idx), flora, grass, minY: minY - skirt, maxY };
}

function placeFlora(req: TileRequest, H: Float32Array, W: Float32Array, T: Float32Array, RIV: Float32Array, N: Float32Array): Float32Array {
  const R = TILE_RES, G = R + 3, nb = BIOMES.length;
  const step = req.size / R;
  const cells = Math.round(req.size / FLORA_CELL);
  const cx0 = Math.round(req.x / FLORA_CELL), cz0 = Math.round(req.z / FLORA_CELL);
  const out: number[] = [];
  const cellArea = (FLORA_CELL * FLORA_CELL) / 10000;
  const dens = new Float32Array(FLORA_COUNT);
  for (let cj = 0; cj < cells; cj++) {
    for (let ci = 0; ci < cells; ci++) {
      const gx = cx0 + ci, gz = cz0 + cj;
      const r0 = hash2(gx, gz, req.seed);
      if (r0 > 0.12) continue; // fast reject: max total density is ~0.12 per cell
      const px = (gx + hash2(gx, gz, req.seed + 1)) * FLORA_CELL;
      const pz = (gz + hash2(gx, gz, req.seed + 2)) * FLORA_CELL;
      // Bilinear height from the tile grid, i.e. on the rendered surface.
      const fx = (px - req.x) / step, fz = (pz - req.z) / step;
      const ix = Math.min(R - 1, Math.floor(fx)), iz = Math.min(R - 1, Math.floor(fz));
      const tx = fx - ix, tz = fz - iz;
      const g = (iz + 1) * G + (ix + 1);
      const h = (H[g] * (1 - tx) + H[g + 1] * tx) * (1 - tz) + (H[g + G] * (1 - tx) + H[g + G + 1] * tx) * tz;
      if (h < 1.6) continue;
      const v = Math.round(fz) * (R + 1) + Math.round(fx);
      const ny = N[v * 3 + 1];
      if (RIV[v] > 0.2) continue;
      const t = T[v] - h / 6500;
      // Per-type density blended across biomes.
      dens.fill(0);
      for (let k = 0; k < nb; k++) {
        const w = W[v * nb + k];
        if (w < 0.01) continue;
        const fd = FLORA_DENS[k];
        for (let f = 0; f < FLORA_COUNT; f++) dens[f] += fd[f] * w;
      }
      // Tree line: trees thin out with altitude cold, on steep slopes and near peaks.
      const treeOk = smoothstep(0.0, 0.08, t + 0.05) * smoothstep(0.78, 0.9, ny);
      let acc = 0;
      let type = -1;
      for (let f = 0; f < FLORA_COUNT; f++) {
        const slopeOk = f === 6 ? smoothstep(0.55, 0.7, ny) : treeOk;
        acc += dens[f] * cellArea * slopeOk;
        if (r0 < acc) { type = f; break; }
      }
      if (type < 0) continue;
      const scale = 0.65 + hash2(gx, gz, req.seed + 3) * 0.7;
      const rot = hash2(gx, gz, req.seed + 4) * Math.PI * 2;
      const tint = hash2(gx, gz, req.seed + 5);
      out.push(type, px, h, pz, scale, rot, tint);
    }
  }
  return new Float32Array(out);
}

function placeGrass(req: TileRequest, H: Float32Array, W: Float32Array, ground: Float32Array, params: Float32Array, N: Float32Array): Float32Array {
  const R = TILE_RES, G = R + 3, nb = BIOMES.length;
  const step = req.size / R;
  const cells = Math.floor(req.size / GRASS_CELL);
  const out: number[] = [];
  const seed = req.seed ^ 0x5bd1e995;
  for (let cj = 0; cj < cells; cj++) {
    for (let ci = 0; ci < cells; ci++) {
      const gx = Math.round(req.x / GRASS_CELL) + ci, gz = Math.round(req.z / GRASS_CELL) + cj;
      const px = (gx + hash2(gx, gz, seed)) * GRASS_CELL, pz = (gz + hash2(gx, gz, seed + 1)) * GRASS_CELL;
      const fx = (px - req.x) / step, fz = (pz - req.z) / step;
      if (fx < 0 || fz < 0 || fx >= R || fz >= R) continue;
      const v = Math.round(fz) * (R + 1) + Math.round(fx);
      let dens = 0;
      for (let k = 0; k < nb; k++) dens += GRASS[k] * W[v * nb + k];
      // Patchy meadows: a slow noise-like hash field modulates density.
      const patch = 0.55 + 0.45 * Math.sin(px * 0.031 + Math.sin(pz * 0.017) * 3) * Math.sin(pz * 0.027 + Math.sin(px * 0.013) * 2);
      dens *= patch * (1 - params[v * 4 + 1]) * smoothstep(0.8, 0.9, N[v * 3 + 1]);
      if (hash2(gx, gz, seed + 2) > dens) continue;
      const ix = Math.min(R - 1, Math.floor(fx)), iz = Math.min(R - 1, Math.floor(fz));
      const tx = fx - ix, tz = fz - iz;
      const g = (iz + 1) * G + (ix + 1);
      const h = (H[g] * (1 - tx) + H[g + 1] * tx) * (1 - tz) + (H[g + G] * (1 - tx) + H[g + G + 1] * tx) * tz;
      if (h < 2.2) continue;
      const var1 = 0.8 + hash2(gx, gz, seed + 3) * 0.45;
      out.push(px, h, pz, hash2(gx, gz, seed + 4) * 6.283,
        ground[v * 3] * var1 * 1.05, ground[v * 3 + 1] * var1 * 1.1, ground[v * 3 + 2] * var1 * 0.9,
        0.55 + hash2(gx, gz, seed + 5) * 0.8);
    }
  }
  return new Float32Array(out);
}
