/**
 * Biome table, in the spirit of Still Life: realistic climate biomes plus
 * transitional ones between them (forest edge, mixed forest, shrubland, seasonal
 * tropical forest...), dense but simple vegetation and flowers.
 *
 * Climate biomes are picked by temperature T and moisture M (both 0..1). Every point
 * blends all biomes with Gaussian weights around each biome's climate center, so
 * colors, vegetation and terrain shape transition smoothly. Altitude zones
 * (subalpine, alpine meadow, scree, snow) and landforms (volcano, karst, beach) are
 * layered on top in the tile builder.
 */

export const Flora = {
  Pine: 0, Oak: 1, Palm: 2, Acacia: 3, Cactus: 4, SnowPine: 5, Boulder: 6, Bush: 7,
  Birch: 8, Spruce: 9, Cypress: 10, DeadTree: 11, Willow: 12, JungleTree: 13, Olive: 14,
} as const;
export type Flora = (typeof Flora)[keyof typeof Flora];
export const FLORA_COUNT = 15;
/** Flora types that count as trees (for forest density, tree line and distant impostors). */
export const TREE_FLORA: readonly number[] = [0, 1, 2, 3, 5, 8, 9, 10, 12, 13, 14];
/** Which distant impostor shape stands in for each tree type: 0 conifer, 1 broadleaf, 2 palm. */
export const IMPOSTOR_OF: readonly number[] = [0, 1, 2, 1, -1, 0, -1, -1, 1, 0, 0, -1, 1, 1, 1];

export interface Biome {
  name: string;
  /** Climate center. */
  t: number;
  m: number;
  /** Ground albedo (sRGB hex). */
  ground: number;
  /** Rock/cliff albedo (sRGB hex). */
  rock: number;
  /** Instances per hectare (100 m x 100 m) for each flora type. */
  flora: Partial<Record<Flora, number>>;
  /** How much far-away terrain is tinted as forest canopy (0..1). */
  canopy: number;
  /** Grass tuft density near the camera (0..1). */
  grass?: number;
  /** Flower patch density near the camera (0..1) and their colors. */
  flowers?: number;
  flowerColors?: number[];
  /** Terrain shaping weights. */
  dunes?: number;
  mesa?: number;
  flatten?: number;
  hills?: number;
  ponds?: number;
  /** Red/orange horizontal rock strata (badlands). */
  strata?: number;
}

const WILD = [0xf2e35c, 0xffffff, 0xc884e8, 0x6f8cf0, 0xf07a5a];
const ALPINE = [0x7a6ff0, 0xf5f0ff, 0xf2d64b, 0xe86fa8];
const DRY = [0xf0b040, 0xe8d070, 0xd46a3a];

export const BIOMES: Biome[] = [
  { name: 'Ice plains', t: 0.03, m: 0.3, ground: 0xe9eff4, rock: 0x777b80, canopy: 0.05, grass: 0.02,
    flora: { [Flora.SnowPine]: 0.3, [Flora.Boulder]: 0.5 }, hills: 0.6 },
  { name: 'Tundra', t: 0.12, m: 0.45, ground: 0x87875f, rock: 0x6f7378, canopy: 0.05, grass: 0.5, flowers: 0.08, flowerColors: ALPINE,
    flora: { [Flora.Boulder]: 1.5, [Flora.Bush]: 4, [Flora.SnowPine]: 0.4 }, hills: 0.7 },
  { name: 'Snowy taiga', t: 0.12, m: 0.75, ground: 0xdde5ea, rock: 0x6b6e70, canopy: 0.8, grass: 0.05,
    flora: { [Flora.SnowPine]: 30, [Flora.Spruce]: 6, [Flora.Boulder]: 0.6 } },
  { name: 'Taiga', t: 0.27, m: 0.55, ground: 0x4c5f3a, rock: 0x6b6b68, canopy: 0.85, grass: 0.35,
    flora: { [Flora.Pine]: 22, [Flora.Spruce]: 10, [Flora.Bush]: 3, [Flora.Boulder]: 0.8 } },
  { name: 'Old-growth taiga', t: 0.3, m: 0.82, ground: 0x4a4f2f, rock: 0x666660, canopy: 0.95, grass: 0.4,
    flora: { [Flora.Spruce]: 30, [Flora.Pine]: 6, [Flora.Bush]: 7, [Flora.Boulder]: 1.2 } },
  { name: 'Cold steppe', t: 0.28, m: 0.18, ground: 0x8f8a5e, rock: 0x77746c, canopy: 0.05, grass: 0.8, flowers: 0.05, flowerColors: DRY,
    flora: { [Flora.Pine]: 0.5, [Flora.Boulder]: 1.5, [Flora.Bush]: 3 }, hills: 0.7 },
  { name: 'Mixed forest', t: 0.4, m: 0.6, ground: 0x4f6c33, rock: 0x6d6b66, canopy: 0.85, grass: 0.5, flowers: 0.05, flowerColors: WILD,
    flora: { [Flora.Pine]: 8, [Flora.Oak]: 8, [Flora.Birch]: 6, [Flora.Bush]: 6, [Flora.Boulder]: 0.5 } },
  { name: 'Meadow', t: 0.45, m: 0.45, ground: 0x6f9a48, rock: 0x74726c, canopy: 0.05, grass: 1, flowers: 0.65, flowerColors: WILD,
    flora: { [Flora.Oak]: 0.6, [Flora.Birch]: 0.4, [Flora.Bush]: 3 }, hills: 0.7 },
  { name: 'Plains', t: 0.55, m: 0.32, ground: 0x7d9a4a, rock: 0x77756f, canopy: 0.08, grass: 1, flowers: 0.2, flowerColors: WILD,
    flora: { [Flora.Oak]: 0.8, [Flora.Bush]: 4, [Flora.Boulder]: 0.3 }, flatten: 0.5, hills: 0.5 },
  { name: 'Woodland', t: 0.55, m: 0.5, ground: 0x5f8a3e, rock: 0x74726c, canopy: 0.5, grass: 0.8, flowers: 0.15, flowerColors: WILD,
    flora: { [Flora.Oak]: 7, [Flora.Birch]: 2, [Flora.Bush]: 9 } },
  { name: 'Deciduous forest', t: 0.55, m: 0.68, ground: 0x4f7433, rock: 0x6d6b66, canopy: 0.95, grass: 0.45, flowers: 0.05, flowerColors: WILD,
    flora: { [Flora.Oak]: 22, [Flora.Birch]: 5, [Flora.Bush]: 9, [Flora.Boulder]: 0.4 } },
  { name: 'Birch forest', t: 0.45, m: 0.8, ground: 0x5d8238, rock: 0x6f6d68, canopy: 0.8, grass: 0.6, flowers: 0.2, flowerColors: WILD,
    flora: { [Flora.Birch]: 24, [Flora.Oak]: 2, [Flora.Bush]: 6 } },
  { name: 'Swamp', t: 0.68, m: 0.93, ground: 0x3f4f2a, rock: 0x575a4c, canopy: 0.6, grass: 0.9,
    flora: { [Flora.Willow]: 6, [Flora.Oak]: 3, [Flora.Bush]: 12 }, flatten: 1.0, hills: 0.2, ponds: 1 },
  { name: 'Mediterranean', t: 0.7, m: 0.35, ground: 0x9a9450, rock: 0xa89a80, canopy: 0.3, grass: 0.6, flowers: 0.15, flowerColors: [0xd070e0, 0xffffff, 0xf2d64b],
    flora: { [Flora.Cypress]: 4, [Flora.Olive]: 5, [Flora.Bush]: 9, [Flora.Boulder]: 0.6 } },
  { name: 'Shrubland', t: 0.82, m: 0.2, ground: 0xb3a066, rock: 0xa08260, canopy: 0.05, grass: 0.35, flowers: 0.05, flowerColors: DRY,
    flora: { [Flora.Bush]: 7, [Flora.Acacia]: 0.4, [Flora.Cactus]: 0.2, [Flora.Boulder]: 0.6 } },
  { name: 'Savanna', t: 0.82, m: 0.38, ground: 0xa49a4f, rock: 0x8a6e55, canopy: 0.15, grass: 1, flowers: 0.05, flowerColors: DRY,
    flora: { [Flora.Acacia]: 2.2, [Flora.Bush]: 3, [Flora.Boulder]: 0.3 }, flatten: 0.4, hills: 0.8 },
  { name: 'Seasonal forest', t: 0.85, m: 0.6, ground: 0x587a2a, rock: 0x6a6450, canopy: 0.8, grass: 0.7, flowers: 0.05, flowerColors: [0xf07a5a, 0xf2e35c],
    flora: { [Flora.Oak]: 8, [Flora.Palm]: 4, [Flora.JungleTree]: 4, [Flora.Bush]: 10 } },
  { name: 'Rainforest', t: 0.9, m: 0.85, ground: 0x3b6b22, rock: 0x5d5d50, canopy: 1.0, grass: 0.7, flowers: 0.04, flowerColors: [0xe0405a, 0xf07a2a],
    flora: { [Flora.JungleTree]: 14, [Flora.Palm]: 6, [Flora.Oak]: 6, [Flora.Bush]: 16 }, hills: 1.2 },
  { name: 'Desert', t: 0.95, m: 0.06, ground: 0xd8bd85, rock: 0xb08a5e, canopy: 0.0,
    flora: { [Flora.Cactus]: 0.5, [Flora.Boulder]: 0.2, [Flora.DeadTree]: 0.05 }, dunes: 1, flatten: 0.6, hills: 0.4 },
  { name: 'Badlands', t: 0.8, m: 0.12, ground: 0xb5653a, rock: 0xa8552c, canopy: 0.0, grass: 0.05,
    flora: { [Flora.Cactus]: 0.2, [Flora.Bush]: 0.6, [Flora.DeadTree]: 0.2 }, mesa: 1, strata: 1, hills: 0.5 },
];

export const BIOME_SIGMA = 0.11;

/** Fill `out` with normalized blend weights for a climate point. Returns index of the dominant biome. */
export function biomeWeights(t: number, m: number, out: Float32Array): number {
  let sum = 0, best = 0, bestW = -1;
  const inv = 1 / (2 * BIOME_SIGMA * BIOME_SIGMA);
  for (let i = 0; i < BIOMES.length; i++) {
    const b = BIOMES[i];
    const dt = t - b.t, dm = m - b.m;
    const w = Math.exp(-(dt * dt + dm * dm) * inv) + 1e-7;
    out[i] = w;
    sum += w;
    if (w > bestW) { bestW = w; best = i; }
  }
  // Sharpen so biomes keep a recognizable core, then normalize.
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
