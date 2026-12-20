/**
 * Biome table. A biome is picked by climate (temperature T, moisture M, both 0..1).
 * Instead of hard borders every point blends all biomes with Gaussian weights around
 * each biome's climate center, so colors, vegetation and terrain shape transition smoothly.
 */

export const Flora = {
  Pine: 0, Oak: 1, Palm: 2, Acacia: 3, Cactus: 4, SnowPine: 5, Boulder: 6, Bush: 7, Birch: 8,
} as const;
export type Flora = (typeof Flora)[keyof typeof Flora];
export const FLORA_COUNT = 9;

export interface Biome {
  name: string;
  /** Climate center. */
  t: number;
  m: number;
  /** Ground albedo (sRGB hex). */
  ground: number;
  /** Rock/cliff albedo (sRGB hex). */
  rock: number;
  /** Instances per 100 m x 100 m for each flora type. */
  flora: Partial<Record<Flora, number>>;
  /** Grass tuft density near the camera (0..1). Defaults to 0. */
  grass?: number;
  /** How much far-away terrain is tinted as forest canopy (0..1). */
  canopy: number;
  /** Terrain shaping weights. */
  dunes?: number;
  mesa?: number;
  flatten?: number;
  hills?: number;
  /** Red/orange horizontal rock strata (badlands). */
  strata?: number;
}

export const BIOMES: Biome[] = [
  { name: 'Tundra', grass: 0.08, t: 0.05, m: 0.45, ground: 0xdfe6ee, rock: 0x6f7378, canopy: 0.05,
    flora: { [Flora.SnowPine]: 1.2, [Flora.Boulder]: 0.6 }, hills: 0.8 },
  { name: 'Taiga', grass: 0.35, t: 0.25, m: 0.6, ground: 0x4c5f3a, rock: 0x6b6b68, canopy: 0.85,
    flora: { [Flora.Pine]: 26, [Flora.SnowPine]: 3, [Flora.Boulder]: 0.8, [Flora.Bush]: 2 } },
  { name: 'Cold steppe', grass: 0.7, t: 0.25, m: 0.2, ground: 0x8c8a5c, rock: 0x77746c, canopy: 0.05,
    flora: { [Flora.Pine]: 0.6, [Flora.Boulder]: 1.2, [Flora.Bush]: 2 }, hills: 0.7 },
  { name: 'Plains', grass: 1, t: 0.5, m: 0.35, ground: 0x6f9445, rock: 0x77756f, canopy: 0.1,
    flora: { [Flora.Oak]: 1.2, [Flora.Bush]: 4, [Flora.Boulder]: 0.3 }, flatten: 0.5, hills: 0.6 },
  { name: 'Forest', grass: 0.55, t: 0.5, m: 0.62, ground: 0x4f7433, rock: 0x6d6b66, canopy: 0.9,
    flora: { [Flora.Oak]: 20, [Flora.Birch]: 6, [Flora.Bush]: 6, [Flora.Boulder]: 0.4 } },
  { name: 'Birch forest', grass: 0.8, t: 0.4, m: 0.78, ground: 0x5d8238, rock: 0x6f6d68, canopy: 0.75,
    flora: { [Flora.Birch]: 22, [Flora.Oak]: 3, [Flora.Bush]: 5 } },
  { name: 'Swamp', grass: 0.9, t: 0.62, m: 0.95, ground: 0x3f4f2a, rock: 0x575a4c, canopy: 0.6,
    flora: { [Flora.Oak]: 8, [Flora.Bush]: 10 }, flatten: 1.0, hills: 0.2 },
  { name: 'Savanna', grass: 1, t: 0.78, m: 0.32, ground: 0xa49a4f, rock: 0x8a6e55, canopy: 0.15,
    flora: { [Flora.Acacia]: 2.2, [Flora.Bush]: 3, [Flora.Boulder]: 0.3 }, flatten: 0.4, hills: 0.8 },
  { name: 'Jungle', grass: 0.75, t: 0.85, m: 0.8, ground: 0x3b6b22, rock: 0x5d5d50, canopy: 1.0,
    flora: { [Flora.Palm]: 14, [Flora.Oak]: 16, [Flora.Bush]: 14 }, hills: 1.3 },
  { name: 'Desert', grass: 0.02, t: 0.9, m: 0.08, ground: 0xd8bd85, rock: 0xb08a5e, canopy: 0.0,
    flora: { [Flora.Cactus]: 0.5, [Flora.Boulder]: 0.2 }, dunes: 1, flatten: 0.6, hills: 0.4 },
  { name: 'Badlands', grass: 0.06, t: 0.75, m: 0.16, ground: 0xb5653a, rock: 0xa8552c, canopy: 0.0,
    flora: { [Flora.Cactus]: 0.2, [Flora.Bush]: 0.6 }, mesa: 1, strata: 1, hills: 0.5 },
];

export const BIOME_SIGMA = 0.13;

/** Fill `out` with normalized blend weights for a climate point. Returns index of the dominant biome. */
export function biomeWeights(t: number, m: number, out: Float32Array): number {
  let sum = 0, best = 0, bestW = -1;
  const inv = 1 / (2 * BIOME_SIGMA * BIOME_SIGMA);
  for (let i = 0; i < BIOMES.length; i++) {
    const b = BIOMES[i];
    const dt = t - b.t, dm = m - b.m;
    const w = Math.exp(-(dt * dt + dm * dm) * inv) + 1e-6;
    out[i] = w;
    sum += w;
    if (w > bestW) { bestW = w; best = i; }
  }
  // Sharpen a little so biomes keep a recognizable core, then normalize.
  let sum2 = 0;
  for (let i = 0; i < BIOMES.length; i++) { const w = out[i] / sum; out[i] = w * w * w; sum2 += out[i]; }
  for (let i = 0; i < BIOMES.length; i++) out[i] /= sum2;
  return best;
}

/** sRGB hex -> linear RGB triple (three.js lighting works in linear space). */
export function hexToLinear(hex: number): [number, number, number] {
  const f = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return [f((hex >> 16) & 255), f((hex >> 8) & 255), f(hex & 255)];
}

export const BIOME_GROUND = BIOMES.map((b) => hexToLinear(b.ground));
export const BIOME_ROCK = BIOMES.map((b) => hexToLinear(b.rock));
