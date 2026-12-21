/**
 * Biome table, in the spirit of Still Life: realistic climate biomes plus
 * transitional ones between them (forest edge, mixed forest, shrubland, seasonal
 * tropical forest...) and regional variants, dense but simple vegetation and flowers.
 *
 * Biomes are picked by temperature T, moisture M and a slow "variant" noise V
 * (all 0..1), so the same climate can hold different sub-biomes. Every point
 * blends all biomes with Gaussian weights around each biome's climate center, so
 * colors, vegetation and terrain shape transition smoothly. Altitude zones
 * (subalpine, alpine meadow, scree, snow) and landforms (volcano, karst, beach) are
 * layered on top in the tile builder.
 */

export const Flora = {
  Pine: 0, Oak: 1, Palm: 2, Acacia: 3, Cactus: 4, SnowPine: 5, Boulder: 6, Bush: 7,
  Birch: 8, Spruce: 9, Cypress: 10, DeadTree: 11, Willow: 12, JungleTree: 13, Olive: 14,
  Baobab: 15, Bamboo: 16, Cherry: 17, Redwood: 18, Mangrove: 19, Maple: 20, Aspen: 21,
  Juniper: 22, Fern: 23, Reed: 24, Heather: 25, JoshuaTree: 26, Log: 27,
} as const;
export type Flora = (typeof Flora)[keyof typeof Flora];
export const FLORA_COUNT = 28;
/** Flora types that count as trees (for forest density, tree line and distant impostors). */
export const TREE_FLORA: readonly number[] = [0, 1, 2, 3, 5, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
/**
 * Which distant impostor shape stands in for each tree type: 0 conifer, 1 broadleaf,
 * 2 palm, 3 autumn broadleaf, 4 blossom, 5 golden broadleaf, 6 giant conifer; -1 none.
 */
export const IMPOSTOR_OF: readonly number[] = [
  0, 1, 2, 1, -1, 0, -1, -1, 1, 0, 0, -1, 1, 1, 1,
  1, 1, 4, 6, 1, 3, 5, -1, -1, -1, -1, -1, -1,
];
/** Low plants: no trunk, follow the ground cover rules (gone on scree / snow). */
export const LOW_FLORA: readonly number[] = [7, 22, 23, 24, 25, 27];

export interface Biome {
  name: string;
  /** Climate center: temperature, moisture and variant (0..1 each; variant defaults to 0.5). */
  t: number;
  m: number;
  v?: number;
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
const PINKS = [0xf6b6d0, 0xffffff, 0xf08cb8];
const LAVENDER = [0x8f6fd8, 0xa58ae6, 0x7a5cc8];
const POPPY = [0xe8402a, 0xf2e35c, 0xffffff, 0x6f8cf0, 0xe86fa8, 0xf0a030];

/**
 * Climate biomes plus variants: every climate region can hold up to three biomes
 * picked by a slow "variant" noise (Still Life-style sub-biomes), e.g. a temperate
 * region may be mixed forest, aspen groves or cherry groves.
 */
export const BIOMES: Biome[] = [
  // --- Polar ---------------------------------------------------------------
  { name: 'Ice plains', t: 0.03, m: 0.3, ground: 0xe9eff4, rock: 0x777b80, canopy: 0.05, grass: 0.02,
    flora: { [Flora.SnowPine]: 0.3, [Flora.Boulder]: 0.5 }, hills: 0.6 },
  { name: 'Glacier fields', t: 0.02, m: 0.7, ground: 0xdde9f2, rock: 0x6f7a86, canopy: 0.0,
    flora: { [Flora.Boulder]: 0.3 }, hills: 1.3 },
  { name: 'Polar desert', t: 0.05, m: 0.08, ground: 0x9c9a94, rock: 0x6c6a66, canopy: 0.0, grass: 0.03,
    flora: { [Flora.Boulder]: 3 }, hills: 0.5, flatten: 0.4 },
  { name: 'Tundra', t: 0.12, m: 0.45, ground: 0x87875f, rock: 0x6f7378, canopy: 0.05, grass: 0.5, flowers: 0.08, flowerColors: ALPINE,
    flora: { [Flora.Boulder]: 1.5, [Flora.Bush]: 4, [Flora.SnowPine]: 0.4 }, hills: 0.7 },
  { name: 'Lichen tundra', t: 0.13, m: 0.42, v: 0.12, ground: 0x9a8a5a, rock: 0x7a6e62, canopy: 0.02, grass: 0.35, flowers: 0.05, flowerColors: ALPINE,
    flora: { [Flora.Boulder]: 5, [Flora.Heather]: 14, [Flora.Juniper]: 2 }, hills: 0.9 },
  { name: 'Snowy taiga', t: 0.12, m: 0.75, ground: 0xdde5ea, rock: 0x6b6e70, canopy: 0.8, grass: 0.05,
    flora: { [Flora.SnowPine]: 30, [Flora.Spruce]: 6, [Flora.Boulder]: 0.6 } },
  { name: 'Snowy birch grove', t: 0.15, m: 0.7, v: 0.88, ground: 0xe2e8ec, rock: 0x6f7072, canopy: 0.55, grass: 0.05,
    flora: { [Flora.Birch]: 16, [Flora.SnowPine]: 6, [Flora.Bush]: 2 } },
  // --- Boreal --------------------------------------------------------------
  { name: 'Taiga', t: 0.27, m: 0.55, ground: 0x4c5f3a, rock: 0x6b6b68, canopy: 0.85, grass: 0.35,
    flora: { [Flora.Pine]: 22, [Flora.Spruce]: 10, [Flora.Bush]: 3, [Flora.Boulder]: 0.8, [Flora.Fern]: 6 } },
  { name: 'Old-growth taiga', t: 0.3, m: 0.82, ground: 0x4a4f2f, rock: 0x666660, canopy: 0.95, grass: 0.4,
    flora: { [Flora.Spruce]: 30, [Flora.Pine]: 6, [Flora.Bush]: 7, [Flora.Boulder]: 1.2, [Flora.Fern]: 20, [Flora.Log]: 4 } },
  { name: 'Muskeg bog', t: 0.24, m: 0.9, v: 0.85, ground: 0x6b6a3c, rock: 0x5e5c50, canopy: 0.2, grass: 0.9,
    flora: { [Flora.Spruce]: 3, [Flora.DeadTree]: 1, [Flora.Reed]: 25, [Flora.Heather]: 10 }, flatten: 1, hills: 0.2, ponds: 1 },
  { name: 'Cold steppe', t: 0.28, m: 0.18, ground: 0x8f8a5e, rock: 0x77746c, canopy: 0.05, grass: 0.8, flowers: 0.05, flowerColors: DRY,
    flora: { [Flora.Pine]: 0.5, [Flora.Boulder]: 1.5, [Flora.Bush]: 3 }, hills: 0.7 },
  { name: 'Juniper steppe', t: 0.32, m: 0.2, v: 0.88, ground: 0x9a9064, rock: 0x857a6c, canopy: 0.1, grass: 0.7, flowers: 0.04, flowerColors: DRY,
    flora: { [Flora.Juniper]: 10, [Flora.Boulder]: 2, [Flora.Bush]: 2 }, hills: 1.0 },
  { name: 'Highland moor', t: 0.35, m: 0.55, v: 0.12, ground: 0x6e6a40, rock: 0x6a665e, canopy: 0.03, grass: 0.8, flowers: 0.15, flowerColors: [0xb070c8, 0xd890e0],
    flora: { [Flora.Heather]: 30, [Flora.Boulder]: 2.5, [Flora.Juniper]: 1 }, hills: 1.4 },
  // --- Temperate -----------------------------------------------------------
  { name: 'Mixed forest', t: 0.4, m: 0.6, ground: 0x4f6c33, rock: 0x6d6b66, canopy: 0.85, grass: 0.5, flowers: 0.05, flowerColors: WILD,
    flora: { [Flora.Pine]: 8, [Flora.Oak]: 8, [Flora.Birch]: 6, [Flora.Bush]: 6, [Flora.Boulder]: 0.5, [Flora.Fern]: 6 } },
  { name: 'Aspen grove', t: 0.36, m: 0.5, v: 0.88, ground: 0x7a7a3a, rock: 0x716e66, canopy: 0.7, grass: 0.8, flowers: 0.1, flowerColors: [0xf2e35c, 0xffffff],
    flora: { [Flora.Aspen]: 20, [Flora.Spruce]: 2, [Flora.Bush]: 4 } },
  { name: 'Temperate rainforest', t: 0.42, m: 0.92, v: 0.15, ground: 0x3e5a2a, rock: 0x5f625a, canopy: 1.0, grass: 0.3,
    flora: { [Flora.Redwood]: 9, [Flora.Spruce]: 8, [Flora.Fern]: 40, [Flora.Log]: 6, [Flora.Bush]: 6 }, hills: 1.2 },
  { name: 'Autumn maple forest', t: 0.48, m: 0.64, v: 0.88, ground: 0x8a6a34, rock: 0x6d6760, canopy: 0.9, grass: 0.3, flowers: 0.03, flowerColors: DRY,
    flora: { [Flora.Maple]: 18, [Flora.Oak]: 5, [Flora.Birch]: 3, [Flora.Bush]: 5, [Flora.Log]: 2 } },
  { name: 'Meadow', t: 0.45, m: 0.45, ground: 0x6f9a48, rock: 0x74726c, canopy: 0.05, grass: 1, flowers: 0.65, flowerColors: WILD,
    flora: { [Flora.Oak]: 0.6, [Flora.Birch]: 0.4, [Flora.Bush]: 3 }, hills: 0.7 },
  { name: 'Flower fields', t: 0.5, m: 0.48, v: 0.88, ground: 0x78a04a, rock: 0x74726c, canopy: 0.03, grass: 0.8, flowers: 1, flowerColors: POPPY,
    flora: { [Flora.Oak]: 0.3, [Flora.Bush]: 1.5 }, hills: 0.6, flatten: 0.3 },
  { name: 'Plains', t: 0.55, m: 0.32, ground: 0x7d9a4a, rock: 0x77756f, canopy: 0.08, grass: 1, flowers: 0.2, flowerColors: WILD,
    flora: { [Flora.Oak]: 0.8, [Flora.Bush]: 4, [Flora.Boulder]: 0.3 }, flatten: 0.5, hills: 0.5 },
  { name: 'Tallgrass prairie', t: 0.6, m: 0.26, v: 0.15, ground: 0xa59c52, rock: 0x7f786a, canopy: 0.02, grass: 1, flowers: 0.25, flowerColors: [0xc884e8, 0xf2e35c, 0xf07a5a],
    flora: { [Flora.Bush]: 1, [Flora.Oak]: 0.15 }, flatten: 0.8, hills: 0.4 },
  { name: 'Woodland', t: 0.55, m: 0.5, ground: 0x5f8a3e, rock: 0x74726c, canopy: 0.5, grass: 0.8, flowers: 0.15, flowerColors: WILD,
    flora: { [Flora.Oak]: 7, [Flora.Birch]: 2, [Flora.Bush]: 9 } },
  { name: 'Deciduous forest', t: 0.55, m: 0.68, ground: 0x4f7433, rock: 0x6d6b66, canopy: 0.95, grass: 0.45, flowers: 0.05, flowerColors: WILD,
    flora: { [Flora.Oak]: 22, [Flora.Birch]: 5, [Flora.Bush]: 9, [Flora.Boulder]: 0.4, [Flora.Fern]: 8, [Flora.Log]: 1.5 } },
  { name: 'Cherry grove', t: 0.56, m: 0.6, v: 0.12, ground: 0x78a050, rock: 0x77736c, canopy: 0.55, grass: 0.9, flowers: 0.5, flowerColors: PINKS,
    flora: { [Flora.Cherry]: 10, [Flora.Bush]: 3 }, hills: 1.1 },
  { name: 'Birch forest', t: 0.45, m: 0.8, ground: 0x5d8238, rock: 0x6f6d68, canopy: 0.8, grass: 0.6, flowers: 0.2, flowerColors: WILD,
    flora: { [Flora.Birch]: 24, [Flora.Oak]: 2, [Flora.Bush]: 6, [Flora.Fern]: 5 } },
  { name: 'Fen', t: 0.55, m: 0.9, v: 0.12, ground: 0x6a7a3a, rock: 0x5e6052, canopy: 0.1, grass: 1,
    flora: { [Flora.Reed]: 45, [Flora.Willow]: 1, [Flora.Bush]: 4 }, flatten: 1, hills: 0.15, ponds: 1 },
  // --- Warm ----------------------------------------------------------------
  { name: 'Swamp', t: 0.68, m: 0.93, ground: 0x3f4f2a, rock: 0x575a4c, canopy: 0.6, grass: 0.9,
    flora: { [Flora.Willow]: 6, [Flora.Oak]: 3, [Flora.Bush]: 12, [Flora.Reed]: 15 }, flatten: 1.0, hills: 0.2, ponds: 1 },
  { name: 'Mangrove swamp', t: 0.88, m: 0.92, v: 0.12, ground: 0x4a4a2c, rock: 0x55524a, canopy: 0.8, grass: 0.3,
    flora: { [Flora.Mangrove]: 14, [Flora.Reed]: 6, [Flora.Fern]: 4 }, flatten: 1.0, hills: 0.1, ponds: 1 },
  { name: 'Mediterranean', t: 0.7, m: 0.35, ground: 0x9a9450, rock: 0xa89a80, canopy: 0.3, grass: 0.6, flowers: 0.15, flowerColors: [0xd070e0, 0xffffff, 0xf2d64b],
    flora: { [Flora.Cypress]: 4, [Flora.Olive]: 5, [Flora.Bush]: 9, [Flora.Boulder]: 0.6 } },
  { name: 'Lavender hills', t: 0.68, m: 0.32, v: 0.88, ground: 0x8a7c9a, rock: 0xa89a82, canopy: 0.1, grass: 0.5, flowers: 1, flowerColors: LAVENDER,
    flora: { [Flora.Olive]: 2, [Flora.Cypress]: 1.5, [Flora.Bush]: 2 }, hills: 1.0 },
  { name: 'Shrubland', t: 0.82, m: 0.2, ground: 0xb3a066, rock: 0xa08260, canopy: 0.05, grass: 0.35, flowers: 0.05, flowerColors: DRY,
    flora: { [Flora.Bush]: 7, [Flora.Acacia]: 0.4, [Flora.Cactus]: 0.2, [Flora.Boulder]: 0.6 } },
  { name: 'Savanna', t: 0.82, m: 0.38, ground: 0xa49a4f, rock: 0x8a6e55, canopy: 0.15, grass: 1, flowers: 0.05, flowerColors: DRY,
    flora: { [Flora.Acacia]: 2.2, [Flora.Bush]: 3, [Flora.Boulder]: 0.3 }, flatten: 0.4, hills: 0.8 },
  { name: 'Baobab savanna', t: 0.88, m: 0.32, v: 0.12, ground: 0xb09a52, rock: 0x8f6f52, canopy: 0.1, grass: 0.9, flowers: 0.03, flowerColors: DRY,
    flora: { [Flora.Baobab]: 0.9, [Flora.Acacia]: 0.6, [Flora.Bush]: 2, [Flora.Boulder]: 0.4 }, flatten: 0.5, hills: 0.6 },
  { name: 'Seasonal forest', t: 0.85, m: 0.6, ground: 0x587a2a, rock: 0x6a6450, canopy: 0.8, grass: 0.7, flowers: 0.05, flowerColors: [0xf07a5a, 0xf2e35c],
    flora: { [Flora.Oak]: 8, [Flora.Palm]: 4, [Flora.JungleTree]: 4, [Flora.Bush]: 10 } },
  { name: 'Bamboo forest', t: 0.76, m: 0.74, v: 0.88, ground: 0x6a8a3a, rock: 0x666656, canopy: 0.9, grass: 0.5,
    flora: { [Flora.Bamboo]: 30, [Flora.Fern]: 10, [Flora.JungleTree]: 1 }, hills: 1.3 },
  { name: 'Rainforest', t: 0.9, m: 0.85, ground: 0x3b6b22, rock: 0x5d5d50, canopy: 1.0, grass: 0.7, flowers: 0.04, flowerColors: [0xe0405a, 0xf07a2a],
    flora: { [Flora.JungleTree]: 14, [Flora.Palm]: 6, [Flora.Oak]: 6, [Flora.Bush]: 16, [Flora.Fern]: 25 }, hills: 1.2 },
  { name: 'Jungle hills', t: 0.94, m: 0.78, v: 0.88, ground: 0x416e24, rock: 0x6a6a58, canopy: 1.0, grass: 0.6,
    flora: { [Flora.JungleTree]: 10, [Flora.Bamboo]: 6, [Flora.Palm]: 3, [Flora.Fern]: 20, [Flora.Bush]: 10 }, hills: 2.2 },
  // --- Arid ----------------------------------------------------------------
  { name: 'Desert', t: 0.95, m: 0.06, ground: 0xd8bd85, rock: 0xb08a5e, canopy: 0.0,
    flora: { [Flora.Cactus]: 0.5, [Flora.Boulder]: 0.2, [Flora.DeadTree]: 0.05 }, dunes: 1, flatten: 0.6, hills: 0.4 },
  { name: 'Dune sea', t: 0.98, m: 0.03, v: 0.15, ground: 0xe0c088, rock: 0xb89060, canopy: 0.0,
    flora: {}, dunes: 1.8, flatten: 0.8, hills: 0.3 },
  { name: 'Joshua tree desert', t: 0.86, m: 0.1, v: 0.88, ground: 0xc2ab80, rock: 0x9a8670, canopy: 0.0, grass: 0.1, flowers: 0.03, flowerColors: DRY,
    flora: { [Flora.JoshuaTree]: 2.5, [Flora.Boulder]: 2.5, [Flora.Bush]: 2, [Flora.Cactus]: 0.3 }, hills: 0.8, mesa: 0.2 },
  { name: 'Salt flats', t: 0.72, m: 0.03, ground: 0xe8e4da, rock: 0xa49a8c, canopy: 0.0,
    flora: {}, flatten: 1.0, hills: 0.05 },
  { name: 'Badlands', t: 0.8, m: 0.12, ground: 0xb5653a, rock: 0xa8552c, canopy: 0.0, grass: 0.05,
    flora: { [Flora.Cactus]: 0.2, [Flora.Bush]: 0.6, [Flora.DeadTree]: 0.2 }, mesa: 1, strata: 1, hills: 0.5 },
  { name: 'Wooded badlands', t: 0.74, m: 0.22, v: 0.88, ground: 0x9a6a3e, rock: 0xa45a30, canopy: 0.2, grass: 0.3,
    flora: { [Flora.Juniper]: 6, [Flora.Pine]: 1.5, [Flora.Bush]: 2 }, mesa: 0.9, strata: 0.9, hills: 0.6 },
  { name: 'Red rock canyons', t: 0.86, m: 0.16, v: 0.12, ground: 0xc06a3c, rock: 0xb0582c, canopy: 0.0, grass: 0.03,
    flora: { [Flora.Juniper]: 0.6, [Flora.DeadTree]: 0.2, [Flora.Boulder]: 1 }, mesa: 1.6, strata: 1.2, hills: 0.7 },
];

export const BIOME_SIGMA = 0.1;
/** How strongly the variant axis separates biomes compared with temperature / moisture. */
const VARIANT_WEIGHT = 0.55;
const BV = BIOMES.map((b) => b.v ?? 0.5);

/** Fill `out` with normalized blend weights for a climate point. Returns index of the dominant biome. */
export function biomeWeights(t: number, m: number, v: number, out: Float32Array): number {
  let sum = 0, best = 0, bestW = -1;
  const inv = 1 / (2 * BIOME_SIGMA * BIOME_SIGMA);
  for (let i = 0; i < BIOMES.length; i++) {
    const b = BIOMES[i];
    const dt = t - b.t, dm = m - b.m, dv = (v - BV[i]) * VARIANT_WEIGHT;
    const w = Math.exp(-(dt * dt + dm * dm + dv * dv) * inv) + 1e-7;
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
