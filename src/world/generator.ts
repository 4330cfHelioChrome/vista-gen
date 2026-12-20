import { Noise, clamp, lerp, smoothstep, hashSeed } from './noise.ts';
import { BIOMES, biomeWeights } from './biomes.ts';

export const SEA_LEVEL = 0;

export interface Sample {
  /** Terrain height in meters (sea level = 0). */
  h: number;
  /** Temperature / moisture 0..1 (before altitude cooling). */
  t: number;
  m: number;
  /** Blend weights per biome (normalized). */
  w: Float32Array;
  /** Index of the dominant biome. */
  biome: number;
  /** 0..1, 1 = deep inland. */
  land: number;
  /** 0..1 river strength at this point. */
  river: number;
  /** 0..1 mountain influence. */
  mountain: number;
}

export function makeSample(): Sample {
  return { h: 0, t: 0, m: 0, w: new Float32Array(BIOMES.length), biome: 0, land: 0, river: 0, mountain: 0 };
}

// Per-biome shaping coefficients, pre-extracted for speed.
const DUNES = BIOMES.map((b) => b.dunes ?? 0);
const MESA = BIOMES.map((b) => b.mesa ?? 0);
const FLATTEN = BIOMES.map((b) => b.flatten ?? 0);
const HILLS = BIOMES.map((b) => b.hills ?? 1);

/**
 * Deterministic world generator. Every function is pure in (seed, x, z), so the
 * main thread (camera collision) and the workers (meshes) always agree.
 */
export class World {
  readonly seed: number;
  private cont: Noise; private mnt: Noise; private ridge: Noise; private hill: Noise;
  private temp: Noise; private moist: Noise; private warp: Noise; private river: Noise;
  private detail: Noise; private dune: Noise; private mesa: Noise;

  constructor(seed: string | number) {
    this.seed = typeof seed === 'number' ? seed >>> 0 : hashSeed(seed);
    const s = this.seed;
    this.cont = new Noise(s ^ 0x1001); this.mnt = new Noise(s ^ 0x2002); this.ridge = new Noise(s ^ 0x3003);
    this.hill = new Noise(s ^ 0x4004); this.temp = new Noise(s ^ 0x5005); this.moist = new Noise(s ^ 0x6006);
    this.warp = new Noise(s ^ 0x7007); this.river = new Noise(s ^ 0x8008); this.detail = new Noise(s ^ 0x9009);
    this.dune = new Noise(s ^ 0xa00a); this.mesa = new Noise(s ^ 0xb00b);
  }

  sample(x: number, z: number, out: Sample): Sample {
    // Large-scale domain warp: bends coastlines and ranges so nothing looks grid-like.
    const wx = x + this.warp.fbm(x / 9000, z / 9000, 3) * 2600;
    const wz = z + this.warp.fbm(x / 9000 + 50, z / 9000 + 50, 3) * 2600;

    // --- Climate ---------------------------------------------------------
    const t = clamp(0.5 + this.temp.fbm(wx / 26000, wz / 26000, 3) * 1.15, 0, 1);
    const m = clamp(0.5 + this.moist.fbm(wx / 18000 + 9, wz / 18000 - 4, 3) * 1.15, 0, 1);
    out.t = t; out.m = m;
    out.biome = biomeWeights(t, m, out.w);
    let dunes = 0, mesa = 0, flatten = 0, hills = 0;
    for (let i = 0; i < BIOMES.length; i++) {
      const wi = out.w[i];
      dunes += DUNES[i] * wi; mesa += MESA[i] * wi; flatten += FLATTEN[i] * wi; hills += HILLS[i] * wi;
    }

    // --- Continents ------------------------------------------------------
    const c = this.cont.fbm(wx / 30000, wz / 30000, 5) * 1.5 + 0.17;
    const land = smoothstep(-0.02, 0.22, c);
    out.land = land;
    const oceanFloor = -20 - 260 * smoothstep(0.0, -0.45, c);
    const lowland = 2 + 70 * smoothstep(0.0, 0.8, c);

    // --- Mountains -------------------------------------------------------
    const mMask = smoothstep(0.18, 0.6, this.mnt.fbm(wx / 16000, wz / 16000, 4) * 1.4 + c * 0.45);
    const r = this.ridge.ridged(wx / 6500, wz / 6500, 6, 2.0, 0.45);
    const peaks = Math.pow(r, 2.1) * 2400 * mMask;
    out.mountain = mMask;

    // --- Hills -----------------------------------------------------------
    const hl = this.hill.fbm(wx / 1400, wz / 1400, 6) * 0.5 + 0.5;
    const hillH = hl * hl * 190 * hills * (1 - 0.75 * flatten) * (0.4 + 0.6 * smoothstep(0.0, 0.5, c));

    let h = lerp(oceanFloor, lowland + hillH + peaks, land);

    // --- Biome-specific shaping ------------------------------------------
    if (dunes > 0.01) {
      const d = this.dune.ridged(wx / 420 + this.dune.at(x / 2000, z / 2000) * 0.4, wz / 260, 3);
      h += d * 38 * dunes * land * (1 - mMask);
    }
    if (mesa > 0.01) {
      // Plateaus with stepped cliffs.
      const plateau = smoothstep(0.05, 0.25, this.mesa.fbm(wx / 2600, wz / 2600, 4)) * 260;
      let hm = h + plateau;
      const step = 34;
      const k = hm / step, fk = Math.floor(k), f = k - fk;
      hm = (fk + smoothstep(0.62, 0.95, f)) * step; // terraces
      h = lerp(h, hm, mesa * land);
    }
    if (flatten > 0.01) h = lerp(h, Math.min(h, 3 + (h - 3) * 0.35), flatten * 0.6 * (1 - mMask));

    // --- Rivers ----------------------------------------------------------
    const rx = wx + this.warp.at(x / 1500, z / 1500) * 300, rz = wz + this.warp.at(x / 1500 + 7, z / 1500) * 300;
    const rv = Math.abs(this.river.fbm(rx / 9000, rz / 9000, 4));
    const lowFactor = 1 - smoothstep(120, 700, h);
    const valley = (1 - smoothstep(0.0, 0.09, rv)) * lowFactor * land;
    const channel = (1 - smoothstep(0.004, 0.016, rv)) * lowFactor * land;
    h = lerp(h, 2 + (h - 2) * 0.25, valley * 0.8);
    h = lerp(h, -4.5, channel);
    out.river = channel;

    // --- Small detail ----------------------------------------------------
    h += this.detail.fbm(x / 90, z / 90, 3) * (2.5 + 6 * mMask) * land;

    out.h = h;
    return out;
  }

  private _tmp = makeSample();
  height(x: number, z: number): number {
    return this.sample(x, z, this._tmp).h;
  }
}
