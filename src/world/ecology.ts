import { Noise, clamp, hash2, lerp, smoothstep, worley, type Cell } from './noise.ts';
import { SPECIES, Sp, SPECIES_COUNT } from './species.ts';
import { SHADE, SPREAD, TRAITS } from './traits.ts';

/**
 * Vegetation dynamics: what grows at a place in a given year.
 *
 * Each site runs a small succession model in 20-year steps from bare ground (year 0):
 *
 *   herbs -> soil -> pioneer trees -> shade-tolerant (climax) trees
 *
 * - Pioneers need light: they only fill the space climax trees leave open.
 * - Climax trees need soil, which herbs and trees build up over centuries.
 * - Trees recycle rain: as cover closes, the site's effective moisture rises. Moisture
 *   picks the biome, so growing plants turn e.g. a prairie into a forest.
 * - The climate drifts slowly (warm and cold, wet and dry periods); biomes follow with a lag.
 * - Fires (often in dry land, rare in wet land) reset patches, which then start over.
 *
 * - Species differ in seed dispersal, growth, life span, vigor and fire resistance (traits.ts):
 *   each spreads outward from its own surviving mother trees at its own pace.
 *
 * Everything is a pure function of (seed, position, year), so any tile at any LOD, in
 * any worker, computes the same history without exchanging data with its neighbors.
 */

export const MAX_YEAR = 3000;
/** Year shown at start: mature vegetation with a few recovering burns. */
export const START_YEAR = 600;
const STEP = 20;

/** Global climate offsets in a year; zero at START_YEAR. */
export const climateT = (year: number) => 0.07 * Math.sin(((year - START_YEAR) / 2400) * Math.PI * 2);
export const climateM = (year: number) => 0.06 * Math.sin(((year - START_YEAR) / 1700) * Math.PI * 2);

/** 0..1 tree cover a climate can carry. Warm land needs more rain; it is too cold near t = 0. */
export function treePotential(t: number, m: number): number {
  const need = 0.16 + 0.28 * t;
  return smoothstep(need, need + 0.28, m) * smoothstep(0.05, 0.18, t);
}

const FIRE_PERIOD = 110;
const DRIFT_T = Float64Array.from({ length: MAX_YEAR / STEP + 12 }, (_, i) => climateT(i * STEP));
const DRIFT_M = Float64Array.from(DRIFT_T, (_, i) => climateM(i * STEP));
const MAX_FIRES = Math.ceil(MAX_YEAR / FIRE_PERIOD) + 1;
const FIRE_CELL = 1100;

/** A location with its own climate and fire history. */
export interface Site {
  t: number; m: number; v: number;
  fires: number;
  fireYear: Float32Array;
  /** 0..1 share of plants killed. */
  severity: Float32Array;
  /** Meters to the unburnt edge, where new seed comes from. */
  fireEdge: Float32Array;
}
export const makeSite = (): Site => ({ t: 0, m: 0, v: 0, fires: 0, fireYear: new Float32Array(MAX_FIRES), severity: new Float32Array(MAX_FIRES), fireEdge: new Float32Array(MAX_FIRES) });

export interface SiteState {
  /** Effective temperature / moisture that the vegetation has adapted to: selects the biome. */
  t: number; m: number;
  potential: number;
  /** 0..1 tree cover relative to the potential, and the climax trees' part of it. */
  cover: number; maturity: number;
  herbs: number; soil: number;
  /** Years since the last fire and its severity (severity 0 when none yet). */
  fireAge: number; severity: number;
}
export const makeState = (): SiteState => ({ t: 0, m: 0, potential: 0, cover: 0, maturity: 0, herbs: 0, soil: 0, fireAge: 1e4, severity: 0 });

export class Ecology {
  private seed: number;
  private n: Noise;
  constructor(seed: number) { this.seed = seed; this.n = new Noise((seed ^ 0x3ec0) >>> 0); }

  /**
   * Climate + fire events of a location, up to `until`. Two scales of noise shift the
   * local climate (soil, exposure), so neighboring biomes interlock in tongues and
   * outlying groves instead of meeting along a line; valley floors are damper.
   */
  site(x: number, z: number, t: number, m: number, v: number, valley: number, until: number, out: Site): Site {
    const n = this.n;
    const a = n.at(x / 1300, z / 1300), b = n.at(x / 240 + 71, z / 240);
    const c = n.at(x / 1100 - 37, z / 1100 + 19), d = n.at(x / 210, z / 210 + 53);
    out.t = clamp(t + a * 0.03 + b * 0.016, 0, 1);
    out.m = clamp(m + c * 0.04 + d * 0.022 + valley * 0.09, 0, 1);
    out.v = clamp(v + (b - d) * 0.035 + (c - a) * 0.03, 0, 1);

    // Fires: at most one per cell and period; ragged discs that fit inside their cell.
    const wx = x + (a - d) * 150 + n.at(x / 90, z / 90) * 45, wz = z + (c + b) * 150 + n.at(x / 90 + 9, z / 90) * 45;
    const chance = lerp(0.6, 0.12, smoothstep(0.3, 0.8, m));
    let k = 0;
    for (let p = 0; p * FIRE_PERIOD <= until && k < MAX_FIRES; p++) {
      const s = (this.seed + p * 101) | 0;
      const gx = wx / FIRE_CELL + hash2(p, 1, s), gz = wz / FIRE_CELL + hash2(p, 2, s);
      const cx = Math.floor(gx), cz = Math.floor(gz);
      const h = hash2(cx, cz, s);
      if (h > chance) continue;
      const r = 0.2 + 0.25 * hash2(cx, cz, s + 1), j = 0.95 - 2 * r;
      const dx = gx - cx - 0.5 - (hash2(cx, cz, s + 2) - 0.5) * j, dz = gz - cz - 0.5 - (hash2(cx, cz, s + 3) - 0.5) * j;
      const d = Math.sqrt(dx * dx + dz * dz) / r;
      const sev = (1 - smoothstep(0.5, 1, d)) * smoothstep(0, 0.05, chance - h);
      if (sev < 0.02) continue;
      out.fireYear[k] = (p + 0.1 + 0.8 * hash2(cx, cz, s + 4)) * FIRE_PERIOD;
      out.fireEdge[k] = Math.max(0, 0.8 - d) * r * FIRE_CELL;
      out.severity[k++] = sev;
    }
    out.fires = k;
    return out;
  }

  /**
   * Run the succession model of a site from bare ground to `year`. With `track`, the state
   * after every step is recorded, so many birth years can be looked up from one run.
   */
  state(s: Site, year: number, out: SiteState, track?: Float32Array): SiteState {
    let te = s.t + climateT(0), mb = s.m + climateM(0);
    let herbs = 0, soil = 0, pioneers = 0, climax = 0, pot = treePotential(te, mb), me = mb - WATER_FEEDBACK * pot;
    let f = 0;
    out.fireAge = 1e4; out.severity = 0;
    for (let y = 0; y < year; y += STEP) {
      const dt = Math.min(STEP, year - y), q = dt / STEP;
      const lag = dt / 90;
      te += (s.t + DRIFT_T[y / STEP] - te) * lag;
      mb += (s.m + DRIFT_M[y / STEP] - mb) * lag;
      pot = treePotential(te, mb);
      const rel = pot > 0.01 ? Math.min(1, (pioneers + climax) / pot) : 1;
      me = mb - WATER_FEEDBACK * pot * (1 - rel);
      // Trees need part of the rain they recycle themselves, so closing forests speed up.
      const room = lerp(treePotential(te, me), pot, 0.6);
      herbs += (1 - herbs) * HERB_RATE * q;
      soil += (1 - soil) * 0.09 * (0.3 + 0.7 * herbs) * q;
      pioneers += (Math.max(0, room - climax) - pioneers) * PIONEER_RATE * herbs * q;
      climax += (room - climax) * CLIMAX_RATE * (0.2 + 0.8 * soil) * q;
      while (f < s.fires && s.fireYear[f] <= y + dt) {
        const sev = s.severity[f];
        pioneers *= 1 - sev; climax *= 1 - sev * 0.95; herbs *= 1 - sev * 0.9; soil *= 1 - sev * 0.25;
        out.fireAge = year - s.fireYear[f]; out.severity = sev;
        f++;
      }
      if (track) {
        const o = (y / STEP + 1) * TRACK;
        const c = pot > 0.01 ? Math.min(1, (pioneers + climax) / pot) : 1, wood = smoothstep(0.01, 0.12, pot);
        track[o] = clamp(te, 0, 1); track[o + 1] = clamp(mb - WATER_FEEDBACK * pot * (1 - c), 0, 1); track[o + 2] = pot;
        track[o + 3] = 1 - (1 - c) * wood; track[o + 4] = pot > 0.01 ? 1 - (1 - Math.min(1, climax / pot)) * wood : 1; track[o + 5] = herbs;
      }
    }
    const rel = pot > 0.01 ? Math.min(1, (pioneers + climax) / pot) : 1;
    out.t = clamp(te, 0, 1);
    out.m = clamp(mb - WATER_FEEDBACK * pot * (1 - rel), 0, 1);
    out.potential = pot;
    // Where hardly any trees can grow, the open land is the mature state (faded in, no hard edge).
    const wooded = smoothstep(0.01, 0.12, pot);
    out.cover = 1 - (1 - rel) * wooded;
    out.maturity = pot > 0.01 ? 1 - (1 - Math.min(1, climax / pot)) * wooded : 1;
    out.herbs = herbs; out.soil = soil;
    return out;
  }
}
const TRACK = 6;
/** Buffer for Ecology.state's `track`: one record per step up to MAX_YEAR (plus look-ahead). */
export const makeTrack = () => new Float32Array((Math.ceil(MAX_YEAR / STEP) + 12) * TRACK);
/** Interpolated state from a recorded run (valid from the first step on). */
export function lookup(track: Float32Array, year: number, out: SiteState): SiteState {
  const p = Math.max(1, year / STEP), i = Math.floor(p), q = p - i, a = i * TRACK, b = a + TRACK;
  const at = (k: number) => track[a + k] + (track[b + k] - track[a + k]) * q;
  out.t = at(0); out.m = at(1); out.potential = at(2); out.cover = at(3); out.maturity = at(4); out.herbs = at(5);
  return out;
}
/** Year to run a track to, so that `year` can be looked up. */
export const trackEnd = (year: number) => (Math.floor(year / STEP) + 2) * STEP;
const WATER_FEEDBACK = 0.16;
const HERB_RATE = 1 - Math.exp(-STEP / 18);
const PIONEER_RATE = 1 - Math.exp(-STEP / 40);
const CLIMAX_RATE = 1 - Math.exp(-STEP / 90);

/** Short name of the succession stage, for the info panel. */
export function stageName(s: SiteState): string {
  if (s.severity > 0.4 && s.fireAge < 25) return 'recently burnt';
  if (s.herbs < 0.5) return 'bare ground';
  if (s.potential < 0.08) return 'open land';
  if (s.cover < 0.35) return 'herbs and shrubs';
  if (s.maturity < 0.35) return 'pioneer trees';
  if (s.maturity < 0.75) return 'young stand';
  return 'mature stand';
}

// ------------------------------------------------------------------ species mix

/** Share of its full height a plant has reached at an age (Chapman-Richards growth curve; same in the shader). */
export const heightShare = (age: number, k: number) => (age <= 0 ? 0 : Math.pow(1 - Math.exp(-age * k), 1.3));

/** Turn a biome's climax species mix into the mix that establishes at this succession stage. */
export function succession(dens: Float32Array, s: SiteState): void {
  const { maturity: mu, cover, potential, herbs } = s;
  for (let f = 0; f < SPECIES_COUNT; f++) {
    if (dens[f] === 0) continue;
    const kind = SPECIES[f].kind;
    if (kind === 'rock') continue;
    let k: number;
    if (f === Sp.DeadTree || f === Sp.Log) k = potential > 0.08 ? mu : 1;
    else if (kind === 'tree') {
      const early = lerp(1.6, 0.06, smoothstep(0.1, 0.8, SHADE[f]));
      k = lerp(early, 1, mu);
    } else if (f === Sp.Fern) k = lerp(0.2, 1, cover);
    else k = lerp(1.3, 1, cover) * herbs;
    dens[f] *= k;
  }
  // Wind-blown seed of pioneer species reaches every opening that could carry trees.
  const open = potential * (1 - mu) * (1 - mu) * (0.35 + 0.65 * herbs);
  if (open > 0.02) {
    const t = s.t, cold = 1 - smoothstep(0.25, 0.4, t), hot = smoothstep(0.6, 0.75, t), mid = (1 - cold) * (1 - hot);
    dens[Sp.Birch] += open * (12 * cold + 9 * mid);
    dens[Sp.ScotsPine] += open * (7 * cold + 4 * mid);
    dens[Sp.Aspen] += open * 6 * mid;
    dens[Sp.Acacia] += open * 8 * hot;
    dens[Sp.Bush] += open * 6;
  }
}

// ------------------------------------------------------------------ seed dispersal

/** Mother trees that survived year 0 are about this far apart (m), at different places for each species. */
const REFUGE_CELL = 420;
const MAX_REFUGE_DISTANCE = 380;
const cell: Cell = { d: 0, cx: 0, cz: 0, px: 0, pz: 0 };

/** Distance (m) to the nearest tree of a species that survived year 0. */
export const refugeDistance = (f: number, x: number, z: number, seed: number) =>
  Math.min(MAX_REFUGE_DISTANCE, worley(x / REFUGE_CELL, z / REFUGE_CELL, (seed ^ 0x6d1) + f * 977, cell).d * REFUGE_CELL);
/** After this many years a species has reached every place from its refuges. */
export const seedEverywhere = (f: number, age: number) => age > MAX_REFUGE_DISTANCE / SPREAD[f] + TRAITS[f].mature;

/**
 * 0..1 share of a species' normal seed supply `age` years after the ground was cleared,
 * `dist` meters from the seed source (a mother tree, or the unburnt edge). The front moves
 * one dispersal radius per generation; a little seed always arrives by wind and birds.
 */
export function seedSupply(f: number, age: number, dist: number): number {
  const gen = TRAITS[f].mature;
  return Math.max(0.03, smoothstep(0, 1, (age - Math.max(0, dist) / SPREAD[f] + gen * 0.3) / (gen * 1.3)));
}

// ------------------------------------------------------------------ life of one plant slot

/** A stretch of time between two events that clear a slot: a fire, or old age of the stand. */
export interface Era {
  start: number; end: number;
  /** Fire that began / ends it (index into Site.fireYear), -1 for none. */
  from: number; to: number;
  id: number;
}
export function eraAt(s: Site, gx: number, gz: number, seed: number, year: number, out: Era): Era {
  let base = 0, from = -1, to = -1, end = Infinity;
  for (let k = 0; k < s.fires; k++) {
    if (s.severity[k] < 0.1 + 0.8 * hash2(gx, gz, seed + 40 + k)) continue; // the fire missed this slot
    if (s.fireYear[k] <= year) { base = s.fireYear[k]; from = k; } else { end = s.fireYear[k]; to = k; break; }
  }
  const period = 800 + 500 * hash2(gx, gz, seed + 22);
  const first = period * (0.6 + 0.4 * hash2(gx, gz, seed + 23));
  let start = base, id = (from + 1) * 64;
  if (year - base >= first) {
    const n = Math.floor((year - base - first) / period);
    start = base + first + n * period; from = -1; id += 32 + n;
    if (start + period < end) { end = start + period; to = -1; }
  } else if (base + first < end) { end = base + first; to = -1; }
  out.start = start; out.end = end; out.from = from; out.to = to; out.id = id;
  return out;
}

/** Does a tree survive the fire that reached it? Bark protects it unless the fire is severe. */
export const survivesFire = (f: number, severity: number, r: number) => r < TRAITS[f].fire * (1.35 - severity * 0.7);

/**
 * Age at which a plant dies. In a young, crowded stand seedlings of low vigor are thinned
 * out early; the others live out their species' life span.
 */
export function lifeSpan(f: number, maturity: number, r1: number, r2: number): number {
  const t = TRAITS[f];
  if (r1 > lerp(t.vigor, 1, smoothstep(0.4, 0.85, maturity))) return t.mature * 0.5 + (0.3 + r2) * t.growth;
  return t.life * (0.75 + 0.5 * r2);
}
