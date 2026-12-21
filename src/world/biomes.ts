import { Sp } from './species.ts';

/**
 * Biome table. The design is inspired by the Still Life datapack, which gives every
 * biome its own look rather than one shared green: its own grass color, its own
 * foliage color (so the same oak is deep green in a rainforest, olive in a dry
 * woodland and golden in an aspen parkland), patches of bare forest floor (podzol,
 * coarse dirt, peat, leaf litter) and a characteristic mix of tree species.
 * No files or code from Still Life are used; all values here are our own.
 *
 * Biomes are picked by temperature T, moisture M and a slow "variant" noise V
 * (all 0..1), so the same climate can hold different sub-biomes. Every point
 * blends all biomes with Gaussian weights around each biome's climate center, so
 * colors, vegetation and terrain shape transition smoothly. Altitude zones
 * (subalpine, alpine meadow, scree, snow) and landforms (volcano, karst, beach) are
 * layered on top in the tile builder.
 */

export interface Biome {
  name: string;
  /** Climate center: temperature, moisture and variant (0..1 each; variant defaults to 0.5). */
  t: number;
  m: number;
  v?: number;
  /** Grass color as a tint (sRGB hex, bright; scaled down to an albedo by GRASS_ALBEDO). */
  grass: number;
  /** Tree foliage tint (sRGB hex, bright; scaled down by FOLIAGE_ALBEDO). */
  foliage: number;
  /** Bare ground albedo instead of grass (deserts, snow, salt): sRGB hex. */
  ground?: number;
  /** Rock / cliff albedo (sRGB hex). */
  rock: number;
  /** Ground patches: albedo (sRGB hex) and coverage 0..1. */
  patch?: [number, number];
  /** Instances per hectare (100 m x 100 m) of each species. */
  flora: Partial<Record<number, number>>;
  /** 0..1: how much the forest breaks into groves and clearings (default 0.4). */
  groves?: number;
  /** Tree size multiplier (old growth > 1, scrubby woods < 1). */
  size?: number;
  /** How much far-away terrain is tinted as forest canopy (0..1). */
  canopy: number;
  /** Grass tuft density near the camera (0..1). */
  cover?: number;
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
const PRAIRIE = [0xc884e8, 0xf2e35c, 0xf07a5a, 0xffffff];
const TROPIC = [0xe0405a, 0xf07a2a, 0xffffff];

// Ground patch colors (sRGB albedo).
const PODZOL = 0x4a3a26, COARSE = 0x6e5a3c, ROOTED = 0x7a6444, PEAT = 0x4a3c2a, MOSS = 0x3c5420;
const LITTER = 0x6a5032, NEEDLES = 0x6a4c30, SAND = 0xb8a070, RED_EARTH = 0x9a5a34, GRAVEL = 0x8a847a;
const SNOW = 0xe4ebf0;

/**
 * Every climate region holds up to three sub-biomes picked by the variant noise
 * (low V, mid V, high V), e.g. a temperate humid region may be old-growth forest,
 * temperate forest or an autumn maple forest.
 */
export const BIOMES: Biome[] = [
  // --- Polar ---------------------------------------------------------------
  { name: 'Ice sheet', t: 0.02, m: 0.65, grass: 0xb09773, foliage: 0x997550, ground: 0xdde9f2, rock: 0x6f7a86, canopy: 0,
    flora: { [Sp.Boulder]: 0.3 }, hills: 1.3 },
  { name: 'Polar desert', t: 0.05, m: 0.1, grass: 0xb48f73, foliage: 0xa5a689, ground: 0x9c9a94, rock: 0x6c6a66, canopy: 0, cover: 0.03,
    flora: { [Sp.Boulder]: 3 }, hills: 0.5, flatten: 0.4 },
  { name: 'Frozen tundra', t: 0.1, m: 0.38, v: 0.2, grass: 0xa07e55, foliage: 0x997550, rock: 0x6f7378, canopy: 0.02, cover: 0.35,
    flowers: 0.04, flowerColors: ALPINE, patch: [GRAVEL, 0.35],
    flora: { [Sp.Boulder]: 3, [Sp.Heather]: 10, [Sp.Bush]: 2 }, hills: 0.8 },
  { name: 'Lush tundra', t: 0.13, m: 0.5, v: 0.8, grass: 0xaea96f, foliage: 0xb97346, rock: 0x6f6a62, canopy: 0.03, cover: 0.6,
    flowers: 0.12, flowerColors: ALPINE, patch: [PEAT, 0.3],
    flora: { [Sp.Heather]: 22, [Sp.Bush]: 8, [Sp.Boulder]: 1, [Sp.Juniper]: 1 }, hills: 0.6, ponds: 0.5 },
  { name: 'Wooded tundra', t: 0.15, m: 0.45, v: 0.5, grass: 0xa2a563, foliage: 0xc8b23f, rock: 0x6e6c66, canopy: 0.15, cover: 0.5,
    flowers: 0.04, flowerColors: ALPINE, groves: 0.8, size: 0.6,
    flora: { [Sp.Larch]: 4, [Sp.Spruce]: 2, [Sp.Bush]: 7, [Sp.Juniper]: 2, [Sp.Heather]: 8, [Sp.Boulder]: 1 } },
  { name: 'Snowy taiga', t: 0.12, m: 0.75, v: 0.5, grass: 0x868e55, foliage: 0xa19546, ground: SNOW, rock: 0x6b6e70, canopy: 0.8, cover: 0.04,
    flora: { [Sp.SnowSpruce]: 30, [Sp.Fir]: 3, [Sp.Boulder]: 0.6, [Sp.Log]: 1 } },
  { name: 'Frozen taiga', t: 0.1, m: 0.7, v: 0.15, grass: 0xb3996b, foliage: 0x997550, ground: 0xd8dcd8, rock: 0x6a6866, canopy: 0.4, cover: 0.1,
    groves: 0.7, size: 0.7, patch: [PODZOL, 0.25],
    flora: { [Sp.SnowSpruce]: 12, [Sp.Larch]: 4, [Sp.DeadTree]: 1, [Sp.Bush]: 2, [Sp.Boulder]: 1 } },
  { name: 'Snowy birch grove', t: 0.15, m: 0.72, v: 0.88, grass: 0x99a055, foliage: 0xa19546, ground: 0xe2e8ec, rock: 0x6f7072, canopy: 0.55,
    cover: 0.05, groves: 0.6,
    flora: { [Sp.Birch]: 18, [Sp.SnowSpruce]: 5, [Sp.Bush]: 2 } },
  // --- Boreal --------------------------------------------------------------
  { name: 'Evergreen taiga', t: 0.27, m: 0.62, v: 0.5, grass: 0x789555, foliage: 0x798b46, rock: 0x6b6b68, canopy: 0.9, cover: 0.3,
    patch: [PODZOL, 0.4],
    flora: { [Sp.Spruce]: 24, [Sp.Fir]: 9, [Sp.Birch]: 1.5, [Sp.Bush]: 4, [Sp.Fern]: 8, [Sp.Log]: 3, [Sp.Boulder]: 0.8 } },
  { name: 'Larch taiga', t: 0.23, m: 0.55, v: 0.85, grass: 0x868e55, foliage: 0xc2a544, rock: 0x6e6a64, canopy: 0.75, cover: 0.45,
    patch: [COARSE, 0.3], groves: 0.55,
    flora: { [Sp.Larch]: 22, [Sp.Spruce]: 4, [Sp.Birch]: 3, [Sp.Bush]: 5, [Sp.Log]: 2 } },
  { name: 'Pine taiga', t: 0.28, m: 0.48, v: 0.15, grass: 0x8ca159, foliage: 0x76a052, rock: 0x77726a, canopy: 0.7, cover: 0.4,
    patch: [NEEDLES, 0.4], groves: 0.5,
    flora: { [Sp.ScotsPine]: 20, [Sp.Spruce]: 4, [Sp.Juniper]: 3, [Sp.Heather]: 8, [Sp.Boulder]: 1 } },
  { name: 'Muskeg', t: 0.22, m: 0.88, v: 0.3, grass: 0x9ea252, foliage: 0x9fa24c, rock: 0x5e5c50, canopy: 0.2, cover: 0.9,
    patch: [MOSS, 0.4], groves: 0.9, size: 0.55,
    flora: { [Sp.Spruce]: 5, [Sp.Larch]: 2, [Sp.DeadTree]: 1, [Sp.Reed]: 20, [Sp.Heather]: 10 }, flatten: 1, hills: 0.2, ponds: 1 },
  { name: 'Bog', t: 0.3, m: 0.92, v: 0.85, grass: 0xbb7e60, foliage: 0x91453e, rock: 0x5e5a50, canopy: 0.1, cover: 0.9,
    patch: [PEAT, 0.45], groves: 0.9, size: 0.5,
    flora: { [Sp.Birch]: 2, [Sp.Spruce]: 2, [Sp.DeadTree]: 1.5, [Sp.Heather]: 25, [Sp.Reed]: 10 }, flatten: 1, hills: 0.15, ponds: 1 },
  { name: 'Cold steppe', t: 0.28, m: 0.18, v: 0.5, grass: 0xb5b56e, foliage: 0x82ac55, rock: 0x77746c, canopy: 0.03, cover: 0.85,
    flowers: 0.05, flowerColors: DRY, patch: [GRAVEL, 0.15],
    flora: { [Sp.Bush]: 3, [Sp.Boulder]: 1.5, [Sp.Juniper]: 1, [Sp.ScotsPine]: 0.3 }, hills: 0.7 },
  { name: 'Aspen parkland', t: 0.35, m: 0.45, v: 0.85, grass: 0xb5b663, foliage: 0xf0c64e, rock: 0x716e66, canopy: 0.45, cover: 0.85,
    flowers: 0.1, flowerColors: [0xf2e35c, 0xffffff], patch: [COARSE, 0.2], groves: 0.9,
    flora: { [Sp.Aspen]: 18, [Sp.DouglasFir]: 2, [Sp.Juniper]: 2, [Sp.Bush]: 4 } },
  { name: 'Highland moor', t: 0.34, m: 0.58, v: 0.12, grass: 0x8f8a55, foliage: 0x8a6a40, rock: 0x6a665e, canopy: 0.03, cover: 0.8,
    flowers: 0.15, flowerColors: [0xb070c8, 0xd890e0], patch: [PEAT, 0.3],
    flora: { [Sp.Heather]: 30, [Sp.Boulder]: 2.5, [Sp.Juniper]: 1 }, hills: 1.4 },
  { name: 'Cold desert', t: 0.36, m: 0.06, v: 0.3, grass: 0xc8b887, foliage: 0xa5957b, ground: 0xb4a684, rock: 0x8a7e6e, canopy: 0, cover: 0.08,
    flora: { [Sp.DryBush]: 4, [Sp.Boulder]: 2 }, hills: 0.6, flatten: 0.4 },
  { name: 'Shrub steppe', t: 0.4, m: 0.15, v: 0.85, grass: 0xc5bd7d, foliage: 0xa5a689, rock: 0x857a6c, canopy: 0.05, cover: 0.6,
    flowers: 0.04, flowerColors: DRY, patch: [COARSE, 0.2],
    flora: { [Sp.DryBush]: 12, [Sp.Juniper]: 2, [Sp.Boulder]: 1 }, hills: 0.9 },
  // --- Temperate -----------------------------------------------------------
  { name: 'Spruce-fir forest', t: 0.36, m: 0.72, v: 0.3, grass: 0x9eac66, foliage: 0x85a85c, rock: 0x6a6a66, canopy: 0.9, cover: 0.35,
    patch: [PODZOL, 0.3],
    flora: { [Sp.Spruce]: 14, [Sp.Fir]: 14, [Sp.Birch]: 3, [Sp.Fern]: 8, [Sp.Bush]: 3, [Sp.Log]: 2 } },
  { name: 'Coniferous woodlands', t: 0.42, m: 0.42, v: 0.5, grass: 0x9cad63, foliage: 0x8e9c53, rock: 0x77726a, canopy: 0.5, cover: 0.7,
    patch: [COARSE, 0.3], groves: 0.6, flowers: 0.05, flowerColors: WILD,
    flora: { [Sp.DouglasFir]: 6, [Sp.Ponderosa]: 6, [Sp.Fir]: 3, [Sp.Bush]: 3, [Sp.Boulder]: 0.6 } },
  { name: 'Birch forest', t: 0.42, m: 0.76, v: 0.85, grass: 0x94b866, foliage: 0x76a052, rock: 0x6f6d68, canopy: 0.8, cover: 0.6,
    flowers: 0.15, flowerColors: WILD, patch: [ROOTED, 0.15],
    flora: { [Sp.Birch]: 26, [Sp.Spruce]: 2, [Sp.Bush]: 4, [Sp.Fern]: 6, [Sp.Log]: 1 } },
  { name: 'Mixed wood forest', t: 0.45, m: 0.62, v: 0.5, grass: 0x95af5f, foliage: 0x7aa852, rock: 0x6d6b66, canopy: 0.85, cover: 0.5,
    flowers: 0.05, flowerColors: WILD, patch: [ROOTED, 0.15],
    flora: { [Sp.Oak]: 6, [Sp.Birch]: 5, [Sp.Fir]: 4, [Sp.Spruce]: 4, [Sp.Linden]: 4, [Sp.Maple]: 2, [Sp.Bush]: 5, [Sp.Fern]: 5, [Sp.Log]: 1 } },
  { name: 'Temperate forest', t: 0.53, m: 0.68, v: 0.5, grass: 0x84ab55, foliage: 0x6fa14d, rock: 0x6d6b66, canopy: 0.95, cover: 0.45,
    flowers: 0.04, flowerColors: WILD, patch: [LITTER, 0.25],
    flora: { [Sp.Beech]: 10, [Sp.Oak]: 8, [Sp.OldOak]: 2, [Sp.Birch]: 3, [Sp.Spruce]: 2, [Sp.Bush]: 6, [Sp.Fern]: 6, [Sp.Log]: 2 } },
  { name: 'Old-growth forest', t: 0.5, m: 0.78, v: 0.15, grass: 0x849f55, foliage: 0x5e9244, rock: 0x666660, canopy: 1, cover: 0.3,
    patch: [PODZOL, 0.4], size: 1.3, groves: 0.2,
    flora: { [Sp.Beech]: 12, [Sp.OldOak]: 6, [Sp.Linden]: 4, [Sp.Spruce]: 2, [Sp.Fern]: 16, [Sp.Log]: 5, [Sp.Bush]: 3 } },
  { name: 'Autumn maple forest', t: 0.48, m: 0.62, v: 0.9, grass: 0xa09a55, foliage: 0xc8862e, rock: 0x6d6760, canopy: 0.9, cover: 0.3,
    flowers: 0.03, flowerColors: DRY, patch: [LITTER, 0.55],
    flora: { [Sp.Maple]: 16, [Sp.Oak]: 4, [Sp.Birch]: 4, [Sp.Beech]: 3, [Sp.Bush]: 5, [Sp.Log]: 2 } },
  { name: 'Temperate rainforest', t: 0.42, m: 0.9, v: 0.5, grass: 0x769855, foliage: 0x608149, rock: 0x5f625a, canopy: 1, cover: 0.3,
    patch: [MOSS, 0.45], size: 1.1,
    flora: { [Sp.DouglasFir]: 7, [Sp.Spruce]: 7, [Sp.Redwood]: 3, [Sp.Fern]: 40, [Sp.Log]: 6, [Sp.Bush]: 6 }, hills: 1.2 },
  { name: 'Redwood grove', t: 0.46, m: 0.88, v: 0.12, grass: 0x6e9050, foliage: 0x5a7a44, rock: 0x5f5e58, canopy: 1, cover: 0.25,
    patch: [NEEDLES, 0.5], size: 1.15,
    flora: { [Sp.Redwood]: 14, [Sp.DouglasFir]: 3, [Sp.Fern]: 35, [Sp.Log]: 5 }, hills: 1.1 },
  { name: 'Montane meadow', t: 0.45, m: 0.45, v: 0.5, grass: 0xa7be69, foliage: 0x8bb560, rock: 0x74726c, canopy: 0.05, cover: 1,
    flowers: 0.7, flowerColors: WILD, groves: 0.9,
    flora: { [Sp.Fir]: 0.5, [Sp.Birch]: 0.4, [Sp.Bush]: 2 }, hills: 0.7 },
  { name: 'Flower fields', t: 0.5, m: 0.48, v: 0.9, grass: 0xa0bc5e, foliage: 0x82ac55, rock: 0x74726c, canopy: 0.03, cover: 0.8,
    flowers: 1, flowerColors: POPPY,
    flora: { [Sp.Oak]: 0.3, [Sp.Bush]: 1.5 }, hills: 0.6, flatten: 0.3 },
  { name: 'Prairie', t: 0.56, m: 0.3, v: 0.5, grass: 0xcfc674, foliage: 0x9fb059, rock: 0x7f786a, canopy: 0.02, cover: 1,
    flowers: 0.25, flowerColors: PRAIRIE,
    flora: { [Sp.Bush]: 1, [Sp.Oak]: 0.15 }, flatten: 0.8, hills: 0.4 },
  { name: 'Wooded prairie', t: 0.58, m: 0.37, v: 0.15, grass: 0xc1c671, foliage: 0x98b059, rock: 0x7f786a, canopy: 0.3, cover: 1,
    flowers: 0.15, flowerColors: PRAIRIE, groves: 0.85,
    flora: { [Sp.Oak]: 5, [Sp.OldOak]: 1, [Sp.Bush]: 4 }, flatten: 0.5, hills: 0.5 },
  { name: 'Lush plains', t: 0.53, m: 0.4, v: 0.85, grass: 0xacc369, foliage: 0x89b060, rock: 0x77756f, canopy: 0.06, cover: 1,
    flowers: 0.3, flowerColors: WILD, groves: 0.9,
    flora: { [Sp.Oak]: 0.7, [Sp.Linden]: 0.3, [Sp.Bush]: 3, [Sp.Boulder]: 0.3 }, flatten: 0.5, hills: 0.5 },
  { name: 'Fen', t: 0.5, m: 0.9, v: 0.85, grass: 0x8f9263, foliage: 0x978e46, rock: 0x5e6052, canopy: 0.12, cover: 1,
    patch: [MOSS, 0.3], groves: 0.9,
    flora: { [Sp.Reed]: 40, [Sp.Willow]: 1, [Sp.Birch]: 2, [Sp.Bush]: 4 }, flatten: 1, hills: 0.15, ponds: 1 },
  { name: 'Temperate marsh', t: 0.56, m: 0.93, v: 0.15, grass: 0x9fb86f, foliage: 0x88ac63, rock: 0x5e6052, canopy: 0.08, cover: 1,
    flora: { [Sp.Reed]: 50, [Sp.Willow]: 2, [Sp.Bush]: 3 }, flatten: 1, hills: 0.1, ponds: 1 },
  { name: 'Cherry grove', t: 0.56, m: 0.58, v: 0.12, grass: 0xa0b35f, foliage: 0x82b056, rock: 0x77736c, canopy: 0.5, cover: 0.9,
    flowers: 0.5, flowerColors: PINKS, groves: 0.7,
    flora: { [Sp.Cherry]: 11, [Sp.Bush]: 3 }, hills: 1.1 },
  { name: 'Pine woods', t: 0.62, m: 0.5, v: 0.15, grass: 0x8ca159, foliage: 0x76a052, rock: 0x7a746a, canopy: 0.6, cover: 0.6,
    patch: [NEEDLES, 0.45], groves: 0.5,
    flora: { [Sp.ScotsPine]: 12, [Sp.Ponderosa]: 5, [Sp.Bush]: 4, [Sp.Heather]: 4 } },
  { name: 'Warm temperate woodlands', t: 0.64, m: 0.58, v: 0.5, grass: 0xaab660, foliage: 0x91ad49, rock: 0x76716a, canopy: 0.65, cover: 0.7,
    flowers: 0.08, flowerColors: WILD, groves: 0.6,
    flora: { [Sp.Oak]: 8, [Sp.LiveOak]: 4, [Sp.Linden]: 2, [Sp.Bush]: 8, [Sp.Log]: 1 } },
  { name: 'Humid subtropical woods', t: 0.7, m: 0.72, v: 0.5, grass: 0xa2b45c, foliage: 0x7fa442, rock: 0x6e6a5e, canopy: 0.85, cover: 0.6,
    patch: [NEEDLES, 0.25],
    flora: { [Sp.LiveOak]: 8, [Sp.ScotsPine]: 4, [Sp.Palm]: 1, [Sp.Bush]: 8, [Sp.Fern]: 6 } },
  { name: 'Bayou', t: 0.72, m: 0.9, v: 0.5, grass: 0x78964c, foliage: 0x7e984d, rock: 0x575a4c, canopy: 0.7, cover: 0.7,
    patch: [PODZOL, 0.3],
    flora: { [Sp.BaldCypress]: 12, [Sp.Willow]: 3, [Sp.LiveOak]: 2, [Sp.Reed]: 15, [Sp.Fern]: 4 }, flatten: 1, hills: 0.2, ponds: 1 },
  { name: 'Swamp', t: 0.64, m: 0.93, v: 0.85, grass: 0x5e6d3e, foliage: 0x74884e, rock: 0x575a4c, canopy: 0.6, cover: 0.9,
    patch: [PEAT, 0.3],
    flora: { [Sp.Willow]: 6, [Sp.BaldCypress]: 3, [Sp.Oak]: 2, [Sp.Bush]: 10, [Sp.Reed]: 15, [Sp.DeadTree]: 0.6 }, flatten: 1, hills: 0.2, ponds: 1 },
  // --- Mediterranean -------------------------------------------------------
  { name: 'Mediterranean forest', t: 0.7, m: 0.42, v: 0.5, grass: 0xb7c16c, foliage: 0x95b04d, rock: 0xa89a80, canopy: 0.45, cover: 0.6,
    flowers: 0.12, flowerColors: [0xd070e0, 0xffffff, 0xf2d64b], patch: [COARSE, 0.3], groves: 0.6,
    flora: { [Sp.Cypress]: 3, [Sp.Olive]: 4, [Sp.LiveOak]: 4, [Sp.ScotsPine]: 3, [Sp.Bush]: 8, [Sp.Boulder]: 0.6 } },
  { name: 'Mediterranean shrubland', t: 0.74, m: 0.3, v: 0.15, grass: 0xcfca79, foliage: 0x95b04d, rock: 0xb0a080, canopy: 0.12, cover: 0.5,
    flowers: 0.1, flowerColors: [0xd070e0, 0xffffff, 0xf2d64b], patch: [RED_EARTH, 0.25],
    flora: { [Sp.Bush]: 10, [Sp.DryBush]: 4, [Sp.Olive]: 1, [Sp.Cypress]: 1, [Sp.Boulder]: 0.8 }, hills: 0.9 },
  { name: 'Lavender hills', t: 0.68, m: 0.32, v: 0.9, grass: 0xa8a090, foliage: 0x95a060, ground: 0x8a7c9a, rock: 0xa89a82, canopy: 0.1, cover: 0.5,
    flowers: 1, flowerColors: LAVENDER,
    flora: { [Sp.Olive]: 2, [Sp.Cypress]: 1.5, [Sp.Bush]: 2 }, hills: 1.0 },
  { name: 'Mediterranean steppe', t: 0.76, m: 0.22, v: 0.5, grass: 0xe1c781, foliage: 0xa39660, rock: 0xa89676, canopy: 0.04, cover: 0.7,
    flowers: 0.06, flowerColors: DRY,
    flora: { [Sp.Olive]: 1.5, [Sp.DryBush]: 4, [Sp.Boulder]: 1 }, hills: 0.7 },
  // --- Tropical ------------------------------------------------------------
  { name: 'Savanna', t: 0.84, m: 0.35, v: 0.5, grass: 0xf2da8a, foliage: 0xa5b350, rock: 0x8a6e55, canopy: 0.12, cover: 1,
    flowers: 0.04, flowerColors: DRY, groves: 0.7,
    flora: { [Sp.Acacia]: 2.2, [Sp.Bush]: 2, [Sp.Boulder]: 0.3 }, flatten: 0.4, hills: 0.8 },
  { name: 'Wooded savanna', t: 0.86, m: 0.42, v: 0.15, grass: 0xdfd482, foliage: 0xa5b350, rock: 0x8a6e55, canopy: 0.3, cover: 1,
    flowers: 0.03, flowerColors: DRY, groves: 0.6,
    flora: { [Sp.Acacia]: 5, [Sp.Baobab]: 0.6, [Sp.Bush]: 3, [Sp.DryBush]: 2 }, flatten: 0.4, hills: 0.7 },
  { name: 'Baobab savanna', t: 0.9, m: 0.32, v: 0.9, grass: 0xe8cc80, foliage: 0xabae62, rock: 0x8f6f52, canopy: 0.08, cover: 0.9,
    flowers: 0.03, flowerColors: DRY, patch: [RED_EARTH, 0.2],
    flora: { [Sp.Baobab]: 1, [Sp.Acacia]: 0.6, [Sp.DryBush]: 2, [Sp.Boulder]: 0.4 }, flatten: 0.5, hills: 0.6 },
  { name: 'Tropical dry forest', t: 0.82, m: 0.52, v: 0.5, grass: 0xb5b564, foliage: 0x819e2f, rock: 0x7a6a52, canopy: 0.6, cover: 0.6,
    patch: [COARSE, 0.3], groves: 0.5,
    flora: { [Sp.Acacia]: 4, [Sp.Mahogany]: 4, [Sp.LiveOak]: 3, [Sp.DryBush]: 6, [Sp.Bush]: 3 } },
  { name: 'Thorn forest', t: 0.88, m: 0.24, v: 0.5, grass: 0xb1b85f, foliage: 0x879540, rock: 0x8a6e55, canopy: 0.25, cover: 0.5,
    patch: [RED_EARTH, 0.3],
    flora: { [Sp.Acacia]: 7, [Sp.DryBush]: 10, [Sp.Cactus]: 0.5 }, hills: 0.8 },
  { name: 'Humid savanna', t: 0.9, m: 0.6, v: 0.15, grass: 0xa0bc5a, foliage: 0x719c36, rock: 0x7a6a52, canopy: 0.25, cover: 1,
    flowers: 0.05, flowerColors: TROPIC, groves: 0.8,
    flora: { [Sp.Palm]: 3, [Sp.Acacia]: 2, [Sp.Bush]: 5 } },
  { name: 'Monsoon forest', t: 0.84, m: 0.66, v: 0.85, grass: 0x8aab43, foliage: 0x719c36, rock: 0x6a6450, canopy: 0.85, cover: 0.6,
    flora: { [Sp.Mahogany]: 8, [Sp.Kapok]: 1.5, [Sp.Bamboo]: 6, [Sp.Palm]: 2, [Sp.Fern]: 10, [Sp.Bush]: 6 }, hills: 1.1 },
  { name: 'Bamboo forest', t: 0.74, m: 0.8, v: 0.9, grass: 0x8aac48, foliage: 0x82ac44, rock: 0x666656, canopy: 0.9, cover: 0.5,
    flora: { [Sp.Bamboo]: 30, [Sp.Fern]: 10, [Sp.Mahogany]: 1 }, hills: 1.3 },
  { name: 'Tropical rainforest', t: 0.92, m: 0.85, v: 0.5, grass: 0x8bb346, foliage: 0x719c36, rock: 0x5d5d50, canopy: 1, cover: 0.6,
    flowers: 0.04, flowerColors: TROPIC,
    flora: { [Sp.Mahogany]: 12, [Sp.Kapok]: 4, [Sp.Palm]: 4, [Sp.Bush]: 14, [Sp.Fern]: 25 }, hills: 1.2 },
  { name: 'Old-growth rainforest', t: 0.94, m: 0.92, v: 0.15, grass: 0x76a13d, foliage: 0x5e8c2e, rock: 0x5a5a4c, canopy: 1, cover: 0.4,
    patch: [PODZOL, 0.25], size: 1.2,
    flora: { [Sp.Kapok]: 8, [Sp.Mahogany]: 12, [Sp.Palm]: 2, [Sp.Fern]: 30, [Sp.Bush]: 10, [Sp.Log]: 2 }, hills: 1.3 },
  { name: 'Jungle hills', t: 0.95, m: 0.78, v: 0.88, grass: 0x80a83e, foliage: 0x6a9632, rock: 0x6a6a58, canopy: 1, cover: 0.6,
    flora: { [Sp.Mahogany]: 10, [Sp.Bamboo]: 6, [Sp.Palm]: 3, [Sp.Fern]: 20, [Sp.Bush]: 10 }, hills: 2.2 },
  { name: 'Mangrove swamp', t: 0.9, m: 0.95, v: 0.85, grass: 0xa5b15d, foliage: 0x79a531, rock: 0x55524a, canopy: 0.8, cover: 0.3,
    patch: [PEAT, 0.35],
    flora: { [Sp.Mangrove]: 14, [Sp.Reed]: 6, [Sp.Fern]: 4 }, flatten: 1, hills: 0.1, ponds: 1 },
  // --- Arid ----------------------------------------------------------------
  { name: 'Desert', t: 0.95, m: 0.06, v: 0.5, grass: 0xf2d699, foliage: 0xb1b374, ground: 0xd8bd85, rock: 0xb08a5e, canopy: 0,
    flora: { [Sp.Cactus]: 0.5, [Sp.Boulder]: 0.2, [Sp.DeadTree]: 0.05, [Sp.DryBush]: 0.4 }, dunes: 1, flatten: 0.6, hills: 0.4 },
  { name: 'Dune sea', t: 0.98, m: 0.03, v: 0.15, grass: 0xf2d699, foliage: 0xb1b374, ground: 0xe0c088, rock: 0xb89060, canopy: 0,
    flora: {}, dunes: 1.8, flatten: 0.8, hills: 0.3 },
  { name: 'Joshua tree desert', t: 0.86, m: 0.1, v: 0.88, grass: 0xecce8e, foliage: 0xc0a870, ground: 0xc2ab80, rock: 0x9a8670, canopy: 0, cover: 0.1,
    flowers: 0.03, flowerColors: DRY, patch: [GRAVEL, 0.2],
    flora: { [Sp.JoshuaTree]: 2.5, [Sp.Yucca]: 3, [Sp.Boulder]: 2.5, [Sp.DryBush]: 2, [Sp.Cactus]: 0.3 }, hills: 0.8, mesa: 0.2 },
  { name: 'Yucca scrubland', t: 0.82, m: 0.16, v: 0.3, grass: 0xe0c888, foliage: 0xb8a870, ground: 0xc8ad82, rock: 0x9a8670, canopy: 0.02, cover: 0.25,
    flowers: 0.04, flowerColors: DRY,
    flora: { [Sp.Yucca]: 8, [Sp.DryBush]: 6, [Sp.Cactus]: 1, [Sp.Boulder]: 1 }, hills: 0.7 },
  { name: 'Salt flats', t: 0.72, m: 0.03, v: 0.5, grass: 0xf2d699, foliage: 0xb1b374, ground: 0xe8e4da, rock: 0xa49a8c, canopy: 0,
    flora: {}, flatten: 1, hills: 0.05 },
  { name: 'Badlands', t: 0.8, m: 0.1, v: 0.6, grass: 0xd0a070, foliage: 0xa49b5f, ground: 0xb5653a, rock: 0xa8552c, canopy: 0, cover: 0.05,
    flora: { [Sp.Cactus]: 0.2, [Sp.DryBush]: 0.6, [Sp.DeadTree]: 0.2 }, mesa: 1, strata: 1, hills: 0.5 },
  { name: 'Wooded badlands', t: 0.74, m: 0.22, v: 0.88, grass: 0xb8a068, foliage: 0x92a15c, ground: 0x9a6a3e, rock: 0xa45a30, canopy: 0.2, cover: 0.3,
    groves: 0.6,
    flora: { [Sp.Juniper]: 6, [Sp.Ponderosa]: 1.5, [Sp.DryBush]: 2 }, mesa: 0.9, strata: 0.9, hills: 0.6 },
  { name: 'Red rock canyons', t: 0.86, m: 0.16, v: 0.12, grass: 0xd0a070, foliage: 0xa49b5f, ground: 0xc06a3c, rock: 0xb0582c, canopy: 0, cover: 0.03,
    flora: { [Sp.Juniper]: 0.6, [Sp.DeadTree]: 0.2, [Sp.Boulder]: 1, [Sp.Yucca]: 0.5 }, mesa: 1.6, strata: 1.2, hills: 0.7 },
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

/** Bright tint colors -> plausible albedos (linear). */
export const GRASS_ALBEDO = 0.34;
export const FOLIAGE_ALBEDO = 0.24;
/** Skylight is blue; tints are warmed a little so grass reads as olive / golden rather than teal. */
const WARM = [1.0, 0.96, 0.72];
const scaled = (hex: number, k: number): [number, number, number] => hexToLinear(hex).map((c, i) => c * k * WARM[i]) as [number, number, number];

export const BIOME_GROUND = BIOMES.map((b) => (b.ground !== undefined ? hexToLinear(b.ground) : scaled(b.grass, GRASS_ALBEDO)));
export const BIOME_ROCK = BIOMES.map((b) => hexToLinear(b.rock));
export const BIOME_FOLIAGE = BIOMES.map((b) => scaled(b.foliage, FOLIAGE_ALBEDO));
export const BIOME_PATCH = BIOMES.map((b) => (b.patch ? [...hexToLinear(b.patch[0]), b.patch[1]] : [0, 0, 0, 0]));
