import { Noise, clamp, lerp, smoothstep, hashSeed, hash2, worley, spline, type Cell } from './noise.ts';
import { BIOMES, biomeWeights } from './biomes.ts';

export const SEA_LEVEL = 0;
/** Bump when generation changes, so cached tiles from older versions are not reused. */
export const GENERATOR_VERSION = 9;

export interface Sample {
  /** Terrain height in meters (sea level = 0). */
  h: number;
  /** Water surface height above sea level for lakes, rivers and ponds; -Infinity when none. */
  water: number;
  /** Temperature / moisture 0..1 (before altitude cooling). */
  t: number;
  m: number;
  /** Variant noise 0..1 (picks between sub-biomes of one climate). */
  v: number;
  /** 0..1 river valley floor around the channel: damper, greener ground. */
  valley: number;
  /** Blend weights per biome (normalized). */
  w: Float32Array;
  /** Index of the dominant biome. */
  biome: number;
  /** 0..1 continentalness mapped to land: 0 open ocean, 1 deep inland. */
  land: number;
  /** 0..1 river channel strength. */
  river: number;
  /** 0..1 mountain range influence. */
  mountain: number;
  /** 0..1 karst tower region / tower body. */
  karst: number;
  /** 0..1 volcano cone influence (1 at the crater). */
  volcano: number;
  /** 0..1 lake basin. */
  lake: number;
  /** 0..1 bare bedrock band (shield country, rocky highlands). */
  outcrop: number;
  /** 0..1 dry lake bed (playa). */
  pan: number;
  /** River current (m/s, world x / z); 0 for still water. */
  fx: number;
  fz: number;
}

export function makeSample(): Sample {
  return {
    h: 0, water: -Infinity, t: 0, m: 0, v: 0, valley: 0, w: new Float32Array(BIOMES.length), biome: 0,
    land: 0, river: 0, mountain: 0, karst: 0, volcano: 0, lake: 0, outcrop: 0, pan: 0, fx: 0, fz: 0,
  };
}

const DUNES = BIOMES.map((b) => b.dunes ?? 0);
const MESA = BIOMES.map((b) => b.mesa ?? 0);
const FLATTEN = BIOMES.map((b) => b.flatten ?? 0);
const HILLS = BIOMES.map((b) => b.hills ?? 1);
const PONDS = BIOMES.map((b) => b.ponds ?? 0);
const SHIELD = BIOMES.map((b) => b.shield ?? 0);
const MOUNDS = BIOMES.map((b) => b.mounds ?? 0);
const PLAYA = BIOMES.map((b) => b.playa ?? 0);

/**
 * Base surface height from continentalness: deep oceans, a continental shelf,
 * gradual beaches and slowly rising inland plains.
 */
const COAST = spline([
  [-1.0, -560], [-0.5, -460], [-0.28, -190], [-0.12, -45], [-0.03, -8],
  [0.0, -1.5], [0.035, 2.5], [0.12, 14], [0.3, 45], [0.6, 95], [1.0, 150],
]);
/** Mountain amplitude from erosion: low erosion = extreme mountains, high = flat plains. */
const RELIEF = spline([
  [-1.0, 1.0], [-0.6, 0.88], [-0.35, 0.5], [-0.12, 0.2], [0.1, 0.07], [0.35, 0.015], [1.0, 0.0],
]);
/** Hill amplitude (meters) from erosion: rolling hills in the middle range. */
const HILL = spline([[-1.0, 90], [-0.3, 160], [0.0, 120], [0.3, 45], [0.6, 14], [1.0, 6]]);

const MAX_MOUNTAIN = 2000;
/** Distance between karst towers (m). */
const KARST_CELL = 260;

/**
 * Deterministic world generator, pure in (seed, x, z).
 *
 * Layout, from large to small:
 * - Climate (temperature, moisture) on ~50 km scales: big, coherent biome regions.
 * - Continentalness on ~90 km + ~20 km scales: giant continents, smaller ones,
 *   archipelagos, deep oceans between them.
 * - Erosion picks the landform class: extreme mountains, mountains, extreme hills,
 *   hills, flat plains.
 * - Long mountain ranges follow ridge "spines"; peaks are ridged noise blended
 *   with smooth noise so they are tall but not needle-shaped.
 * - Bedrock bands (shield country), dry lake beds, stepped river bluffs in dry country.
 * - Features: karst towers, volcanoes, lakes with islands, rivers that carve valleys
 *   even through high ground, dunes, mesas, swamp ponds.
 */
export class World {
  readonly seed: number;
  private cont: Noise; private cont2: Noise; private eros: Noise; private weird: Noise; private spine: Noise;
  private ridge: Noise; private smooth: Noise; private hill: Noise;
  private temp: Noise; private moist: Noise; private warp: Noise; private river: Noise; private riverRegion: Noise;
  private detail: Noise; private dune: Noise; private mesa: Noise; private karstN: Noise; private lakeN: Noise; private variant: Noise;
  private cell: Cell = { d: 0, cx: 0, cz: 0, px: 0, pz: 0 };

  constructor(seed: string | number) {
    this.seed = typeof seed === 'number' ? seed >>> 0 : hashSeed(seed);
    const s = this.seed;
    const n = (k: number) => new Noise((s ^ Math.imul(k, 0x9e3779b1)) >>> 0);
    this.cont = n(1); this.cont2 = n(2); this.eros = n(3); this.weird = n(4); this.spine = n(5);
    this.ridge = n(6); this.smooth = n(7); this.hill = n(8); this.temp = n(9); this.moist = n(10);
    this.warp = n(11); this.river = n(12); this.riverRegion = n(13); this.detail = n(14); this.dune = n(15);
    this.mesa = n(16); this.karstN = n(17); this.lakeN = n(18); this.variant = n(19);
  }

  sample(x: number, z: number, out: Sample): Sample {
    // Large-scale domain warp bends coastlines and ranges so nothing looks grid-like.
    const wx = x + this.warp.fbm(x / 14000, z / 14000, 3) * 3500;
    const wz = z + this.warp.fbm(x / 14000 + 50, z / 14000 + 50, 3) * 3500;

    // --- Climate --------------------------------------------------------------
    const t = clamp(0.5 + this.temp.fbm(wx / 52000, wz / 52000, 3) * 1.25 + this.temp.at(x / 7000, z / 7000) * 0.04, 0, 1);
    const m = clamp(0.5 + this.moist.fbm(wx / 40000 + 9, wz / 40000 - 4, 3) * 1.25 + this.moist.at(x / 6000, z / 6000) * 0.04, 0, 1);
    const v = clamp(0.5 + this.variant.fbm(wx / 21000 - 17, wz / 21000 + 31, 3) * 1.2, 0, 1);
    out.t = t; out.m = m; out.v = v;
    out.biome = biomeWeights(t, m, v, out.w);
    let dunes = 0, mesa = 0, flatten = 0, hills = 0, ponds = 0, shield = 0, playa = 0, mounds = 0;
    for (let i = 0; i < BIOMES.length; i++) {
      const wi = out.w[i];
      if (wi === 0) continue;
      dunes += DUNES[i] * wi; mesa += MESA[i] * wi; flatten += FLATTEN[i] * wi; hills += HILLS[i] * wi; ponds += PONDS[i] * wi; shield += SHIELD[i] * wi; playa += PLAYA[i] * wi; mounds += MOUNDS[i] * wi;
    }

    // --- Continents -----------------------------------------------------------
    const c = this.cont.fbm(wx / 90000, wz / 90000, 5) * 1.7 + 0.2 + this.cont2.fbm(wx / 21000, wz / 21000, 4) * 0.33;
    const base = COAST(c);
    const land = smoothstep(-0.02, 0.3, c);
    out.land = land;

    // --- Landform class from erosion -----------------------------------------
    const e = this.eros.fbm(wx / 30000, wz / 30000, 4) * 1.5;
    // Ranges: mountains concentrate along long winding spines.
    const sp = 1 - Math.abs(this.spine.fbm(wx / 34000, wz / 34000, 3)) * 2.2;
    const spineMask = smoothstep(0.0, 0.85, sp);
    const coastFade = smoothstep(-0.04, 0.14, c); // lets ranges meet the sea as cliffs
    const relief = RELIEF(e) * (0.25 + 0.75 * spineMask) * coastFade;
    out.mountain = relief;

    // Peaks and valleys: folded noise, like a ridge line seen from far away.
    const pvRaw = this.weird.fbm(wx / 9000, wz / 9000, 3);
    const pv = 1 - Math.abs(3 * Math.abs(pvRaw) - 1); // 0 valleys .. 1 peaks

    let h = base;
    if (relief > 0.005) {
      const r = this.ridge.ridged(wx / 7500, wz / 7500, 6, 2.0, 0.42);
      const s = this.smooth.fbm(wx / 5200, wz / 5200, 4) * 0.5 + 0.5;
      const shape = Math.pow(lerp(s, r, 0.68), 1.35);
      h += relief * MAX_MOUNTAIN * shape * (0.6 + 0.4 * pv);
    }

    // Hills (less where mountains already dominate, flattened in plains biomes).
    const hl = this.hill.fbm(wx / 1600, wz / 1600, 5) * 0.5 + 0.5;
    h += hl * hl * HILL(e) * hills * (1 - 0.8 * flatten) * smoothstep(-0.02, 0.2, c) * (1 - relief);

    // --- Biome-specific shaping ----------------------------------------------
    if (dunes > 0.01) {
      const d = this.dune.ridged(wx / 420 + this.dune.at(x / 2000, z / 2000) * 0.4, wz / 260, 3);
      h += d * 38 * dunes * land * (1 - relief);
    }
    if (mounds > 0.02) {
      // Soft clay weathers into rows of rounded, gullied hills.
      const d = this.dune.fbm(wx / 900 + 60, wz / 900, 2) * 0.5 + 0.5, g = 1 - Math.abs(this.ridge.fbm(x / 210, z / 210, 3)) * 1.6;
      h += (smoothstep(0.42, 0.66, d) * 60 + 14) * Math.max(0.15, 1 - g * g * 0.7) * mounds * land * (1 - relief);
    }
    if (mesa > 0.01) {
      const plateau = smoothstep(0.05, 0.25, this.mesa.fbm(wx / 2600, wz / 2600, 4)) * 240;
      let hm = h + plateau;
      const k = hm / 34, fk = Math.floor(k);
      hm = (fk + smoothstep(0.45, 0.97, k - fk)) * 34;
      h = lerp(h, hm, mesa * land * (1 - relief));
    }
    if (flatten > 0.01) h = lerp(h, Math.min(h, 3 + (h - 3) * 0.35), flatten * 0.6 * (1 - relief));

    // Shield country: old bedrock scraped by ice breaks through the soil in long, low,
    // winding bands with steps on their flanks; soil, trees and pools lie between them.
    out.outcrop = 0;
    if (shield > 0.03) {
      const bend = this.detail.at(x / 1100 + 13, z / 1100) * 1.4;
      // Stretched along one axis: the direction of the ice.
      const a = this.dune.fbm((x * 0.8 + z * 0.6) / 1500 + 40, (z * 0.8 - x * 0.6) / 260 + bend, 3);
      // Broken up along its length, with ragged edges.
      const b = this.detail.fbm(x / 520 - 30, z / 520 + 8, 2) * 0.4 + this.dune.fbm(x / 75 + 9, z / 75 - 9, 3) * 0.24;
      const band = smoothstep(0.06, 0.2, a + b) * smoothstep(0.03, 0.35, shield) * land;
      out.outcrop = band;
      // Rock breaks along joints: low steps instead of a round back.
      const k = (band * (3 + 9 * smoothstep(0.1, 0.6, a + b)) + this.hill.fbm(x / 60, z / 60, 2) * 2.5 * band) / 3.2, fk = Math.floor(k);
      h += lerp(k, fk + smoothstep(0.55, 0.95, k - fk), 0.75) * 3.2 * Math.min(1.2, 0.5 + shield * 0.5);
    }
    // Playas: the lowest parts of dry basins hold a dead level pan of clay and salt.
    out.pan = 0;
    if (playa > 0.05) {
      const n = this.mesa.fbm(wx / 5200 + 21, wz / 5200 - 8, 3) + this.detail.fbm(x / 420, z / 420, 2) * 0.05;
      const pan = smoothstep(0.05, 0.11, n) * smoothstep(0.05, 0.4, playa) * smoothstep(0.08, 0.2, c) * (1 - smoothstep(0.05, 0.16, relief));
      // Alluvial fans: the ground slopes gently down to the pan.
      const fan = smoothstep(-0.2, 0.09, n) * smoothstep(0.05, 0.4, playa) * smoothstep(0.08, 0.2, c) * (1 - smoothstep(0.05, 0.3, relief));
      h = lerp(h, Math.min(h, base + 3 + (h - base) * 0.12), fan * 0.75);
      h = lerp(h, base + 1.5, pan);
      out.pan = pan * (0.6 + 0.4 * smoothstep(0.17, 0.24, n)); // salt crust in the middle
    }

    // Volcano influence first: karst towers, lakes and rivers stay off the cone.
    const vc = worley(x / 26000, z / 26000, this.seed ^ 0xb01c, this.cell);
    let volR = 0, volD = 0, volPeak = 0, offCone = 1;
    if (hash2(vc.cx, vc.cz, this.seed ^ 0x99) < 0.06) {
      volR = 0.16 + 0.08 * hash2(vc.cx, vc.cz, this.seed ^ 0x9a);
      volD = vc.d + this.detail.fbm(x / 1800, z / 1800, 2) * 0.012;
      volPeak = 1300 + 700 * hash2(vc.cx, vc.cz, this.seed ^ 0x9b);
      offCone = 1 - smoothstep(-0.12, 0.12, 1 - volD / volR);
    }

    // --- Karst towers (Ha Long Bay on coasts, buttes in dry land) ------------
    out.karst = 0;
    const kr = smoothstep(0.5, 0.68, this.karstN.fbm(wx / 26000, wz / 26000, 3)) * smoothstep(-0.25, -0.05, c) * (1 - smoothstep(0.2, 0.5, relief)) * offCone;
    if (kr > 0.01) {
      // The highest of all towers around, not just the nearest one: neighbors of different
      // height meet in a valley instead of a sheer break. Walls widen with the height, so
      // they stay steep (about 70 degrees) without outrunning the 2 m ground mesh.
      const X = x / KARST_CELL, Z = z / KARST_CELL, ix = Math.floor(X), iz = Math.floor(Z), seed = this.seed ^ 0x51ed;
      const jag = this.detail.fbm(x / 75, z / 75, 3) * 0.07 + this.detail.at(x / 24, z / 24) * 0.012;
      let tower = 0, body = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const cx = ix + i, cz = iz + j;
        const dx = cx + 0.15 + 0.7 * hash2(cx, cz, seed) - X, dz = cz + 0.15 + 0.7 * hash2(cx, cz, seed + 1) - Z;
        const hc = hash2(cx, cz, this.seed ^ 0x77), high = 70 + hc * 190, wall = high / (KARST_CELL * 2.4);
        const u = clamp((Math.max(0.33 + hc * 0.12, wall + 0.05) - Math.sqrt(dx * dx + dz * dz) - jag) / wall, 0, 1);
        if (u === 0) continue;
        // A short scree foot, a steep wall, a rounded top.
        const f = u * u * (3 - 2 * u) * 0.35 + (1 - Math.pow(1 - u, 1.5)) * 0.65;
        tower = Math.max(tower, high * f); body = Math.max(body, f);
      }
      if (tower > 0) {
        // Ledges along the bedding, at slightly wandering heights.
        const k = tower / 23 + this.detail.at(x / 130 + 3, z / 130) * 0.6, fk = Math.floor(k);
        tower += (fk + smoothstep(0.3, 0.95, k - fk) - k) * 23 * 0.45 * Math.min(1, tower / 23) * (1 - smoothstep(0.85, 1, body));
        h = Math.max(h, lerp(h, Math.max(h, 0) + tower, kr));
      }
      out.karst = kr * (0.4 + 0.6 * body);
    }

    // --- Volcanoes (rare; may form volcanic islands) -------------------------
    out.volcano = 0;
    if (volR > 0) {
      const d = volD, R = volR;
      if (d < R) {
        const k = 1 - d / R;
        const peak = volPeak;
        let cone = Math.pow(k, 1.7) * peak;
        const crater = 0.07;
        if (k > 1 - crater) cone -= Math.pow((k - (1 - crater)) / crater, 2) * 220;
        // Lava lobes and eroded hollows: plain noise, no angular term. (Radial gullies bent
        // by noise turned into zigzag "lightning" lines and met in a star at the summit.)
        const flank = smoothstep(0.0, 0.3, k) * (1 - smoothstep(0.6, 0.9, k));
        cone += peak * flank * (this.hill.fbm(x / 1100 + 31, z / 1100 - 17, 4) * 0.04 + this.smooth.fbm(x / 260, z / 260, 2) * 0.008);
        const base0 = Math.max(h, -60);
        const v = base0 + cone;
        const blend = smoothstep(0, 0.25, k);
        h = Math.max(h, lerp(h, v, blend));
        out.volcano = smoothstep(0.1, 0.6, k);
      }
    }

    // --- Lakes with islands ---------------------------------------------------
    out.water = -Infinity;
    out.lake = 0;
    const lk = this.lakeN.fbm(wx / 15000, wz / 15000, 3);
    const lakeMask = smoothstep(0.42, 0.5, lk) * smoothstep(0.08, 0.25, c) * (1 - smoothstep(0.25, 0.45, relief)) * offCone;
    if (lakeMask > 0.001) {
      const level = base + 6 + 30 * relief; // smooth (large scale) -> almost flat surface
      const depth = 4 + 30 * smoothstep(0.5, 0.65, lk);
      const island = Math.max(0, this.detail.fbm(x / 350, z / 350, 3) - 0.35) * 80;
      const floor = level - depth + island;
      if (h > floor) h = lerp(h, floor, lakeMask);
      out.lake = lakeMask;
      if (lakeMask > 0.2) out.water = level;
    }

    // --- Rivers: rarer, carving valleys through high ground -------------------
    out.river = 0; out.valley = 0; out.fx = 0; out.fz = 0;
    const region = smoothstep(-0.15, 0.15, this.riverRegion.fbm(wx / 45000, wz / 45000, 2)) * offCone;
    if (region > 0.01 && c > -0.05) {
      const rs = this.riverValue(x, z, wx, wz);
      const rv = Math.abs(rs);
      const valley = (1 - smoothstep(0.0, 0.07, rv)) * region;
      const dry = smoothstep(0.6, 0.74, t) * (1 - smoothstep(0.42, 0.56, m)) * (1 - relief) * (1 - 0.8 * Math.min(1, ponds));
      // The plains of dry country stand above their rivers.
      if (dry > 0.02) h += dry * region * 30 * smoothstep(0.012, 0.05, rv) * smoothstep(0.06, 0.18, c) * (1 - out.pan);
      out.valley = valley;
      if (valley > 0.001) {
        const rawLevel = base + 8 + relief * 380;
        // The large-scale level can sit above the local ground (lowlands between hills):
        // keep the surface below the banks, or the river floats above its own channel.
        const level = Math.min(rawLevel, h - 1.5);
        const channel = (1 - smoothstep(0.0022, 0.0055, rv)) * region;
        // The valley floor sinks towards the river, so a gorge in high mountains ends in slopes
        // and not in a wall at the water's edge.
        if (h > level) h = lerp(h, level + (h - level) * (0.05 + 0.17 * smoothstep(0.004, 0.04, rv)), Math.pow(valley, 1.3));
        // Dry country: the river has cut a stepped valley - flood plain, benches, bluffs.
        if (dry > 0.02 && h > level) {
          const k = (h - level + this.detail.at(x / 160, z / 160) * 2.5) / 11, fk = Math.floor(k);
          const step = level + 0.8 + Math.max(0, fk + smoothstep(0.55, 0.95, k - fk)) * 11;
          h = lerp(h, step, dry * smoothstep(0.02, 0.2, valley));
          // Flood plain: no step may stand in the channel.
          h = lerp(h, Math.min(h, level + 0.8), smoothstep(0, 0.25, channel) * smoothstep(0, 0.4, dry));
        }
        const bed = level - 2 - 4 * channel;
        h = lerp(h, Math.min(h, bed), channel);
        out.river = channel;
        // Near the coast the sea takes over (no river surface above sea level water).
        if (channel > 0.12 && level > 0.8) {
          out.water = Math.max(out.water, level);
          this.riverFlow(x, z, rs, rawLevel, out);
        }
      }
    }

    // --- Swamp ponds ------------------------------------------------------------
    const low = ponds > 0.2 ? 1 - smoothstep(30 + 90 * smoothstep(0.7, 1, ponds), 45 + 130 * smoothstep(0.7, 1, ponds), h) : 0;
    if (low > 0 && h > 0.5 && relief < 0.1) {
      // Above 1 the land is flooded: pools join into sheets of shallow water full of islets.
      const flood = clamp(ponds - 1, 0, 0.6), p = this.detail.fbm(x / 140, z / 140, 2) + flood * 0.42;
      const islets = 1 - smoothstep(0.2, 0.38, this.detail.fbm(x / 34 + 77, z / 34, 2));
      const pm = smoothstep(0.08, 0.18, p) * Math.min(1, (ponds - 0.2) * 1.25) * islets * low;
      if (pm > 0.01) {
        const level = h + 0.6;
        h = lerp(h, level - 1.6, pm);
        if (pm > 0.3) out.water = Math.max(out.water, level);
      }
    }

    // --- Small detail ------------------------------------------------------------
    // (Faded out in river channels so the bed stays under the water surface.)
    h += this.detail.fbm(x / 90, z / 90, 3) * (2.0 + 7 * relief) * land * (1 - out.river);

    out.h = h;
    return out;
  }

  /** Signed river noise: the channel runs along its zero line. */
  private riverValue(x: number, z: number, wx: number, wz: number): number {
    const rx = wx + this.warp.at(x / 1700, z / 1700) * 350, rz = wz + this.warp.at(x / 1700 + 7, z / 1700) * 350;
    return this.river.fbm(rx / 16000, rz / 16000, 4);
  }

  /** River water level before clamping, and the signed river noise, at any point (used for flow gradients). */
  private riverAt(x: number, z: number): [number, number] {
    const wx = x + this.warp.fbm(x / 14000, z / 14000, 3) * 3500;
    const wz = z + this.warp.fbm(x / 14000 + 50, z / 14000 + 50, 3) * 3500;
    const c = this.cont.fbm(wx / 90000, wz / 90000, 5) * 1.7 + 0.2 + this.cont2.fbm(wx / 21000, wz / 21000, 4) * 0.33;
    const e = this.eros.fbm(wx / 30000, wz / 30000, 4) * 1.5;
    const sp = 1 - Math.abs(this.spine.fbm(wx / 34000, wz / 34000, 3)) * 2.2;
    const relief = RELIEF(e) * (0.25 + 0.75 * smoothstep(0.0, 0.85, sp)) * smoothstep(-0.04, 0.14, c);
    return [COAST(c) + 8 + relief * 380, this.riverValue(x, z, wx, wz)];
  }

  /**
   * Current along the channel: the channel direction is the zero line of the river
   * noise (perpendicular to its gradient); it flows towards the lower water level.
   * Speed grows with the slope of the water surface (rapids in the mountains).
   */
  private riverFlow(x: number, z: number, rs: number, level: number, out: Sample): void {
    const e = 24;
    const [lx, sx] = this.riverAt(x + e, z);
    const [lz, sz] = this.riverAt(x, z + e);
    const gx = (sx - rs) / e, gz = (sz - rs) / e;
    let tx = -gz, tz = gx;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    const dlx = (lx - level) / e, dlz = (lz - level) / e;
    const down = -(tx * dlx + tz * dlz);
    if (down < 0) { tx = -tx; tz = -tz; }
    const speed = clamp(0.7 + Math.abs(down) * 160, 0.7, 4.5);
    out.fx = tx * speed; out.fz = tz * speed;
  }

  private _tmp = makeSample();
  height(x: number, z: number): number {
    return this.sample(x, z, this._tmp).h;
  }
}
