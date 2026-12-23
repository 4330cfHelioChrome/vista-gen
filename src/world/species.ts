/**
 * Plant / rock species. Shared by the worker (placement rules) and the renderer
 * (procedural models in src/render/treeGen.ts).
 *
 * Every species is drawn as several procedurally grown variants; each placed
 * instance also gets its own height, width, lean and foliage tint, so no two
 * trees look the same.
 */

export const Sp = {
  // Conifers
  Spruce: 0, Fir: 1, DouglasFir: 2, ScotsPine: 3, Ponderosa: 4, Larch: 5, Redwood: 6, Cedar: 7,
  Cypress: 8, BaldCypress: 9, SnowSpruce: 10,
  // Broadleaf
  Oak: 11, OldOak: 12, Beech: 13, Birch: 14, Aspen: 15, Maple: 16, Linden: 17, Willow: 18,
  LiveOak: 19, Olive: 20, Cherry: 21,
  // Tropical / dry
  Acacia: 22, Baobab: 23, Palm: 24, Kapok: 25, Mahogany: 26, Mangrove: 27, Bamboo: 28, JoshuaTree: 29,
  DeadTree: 30,
  // Low plants and rocks
  Bush: 31, Juniper: 32, Fern: 33, Reed: 34, Heather: 35, Log: 36, Cactus: 37, Boulder: 38, Yucca: 39, DryBush: 40,
  // More trees (new species go at the end: the number seeds the models)
  OldSpruce: 41, SlashPine: 42, BlackPine: 43, PaleOak: 44, Banyan: 45, BrazilNut: 46, Teak: 47,
  TrumpetTree: 48, Balsa: 49, GumboLimbo: 50, Marula: 51, Mopane: 52,
  // More low plants
  Thicket: 53, Sagebrush: 54, Azalea: 55, WaterLily: 56,
} as const;
export type Sp = (typeof Sp)[keyof typeof Sp];

export type SpeciesKind = 'tree' | 'low' | 'rock';

export interface Species {
  name: string;
  kind: SpeciesKind;
  /** Needle-leaved: survives higher up (tree line) than broadleaf trees. */
  conifer?: boolean;
  /** Leaf color in the model (sRGB). */
  leaf: number;
  /** 0..1: how much the biome's foliage color replaces the species' own leaf color. */
  tint: number;
  /** Distant impostor shape (see Impostors), -1 for none. */
  impostor: number;
  /** Typical height in meters (impostor size). */
  height: number;
}

/** Impostor shapes: 0 narrow conifer, 1 open conifer, 2 round broadleaf, 3 flat-topped, 4 palm, 5 column, 6 giant conifer. */
export const SPECIES: Species[] = [
  { name: 'Spruce', kind: 'tree', conifer: true, leaf: 0x2c4a32, tint: 0.2, impostor: 0, height: 22 },
  { name: 'Fir', kind: 'tree', conifer: true, leaf: 0x284838, tint: 0.15, impostor: 0, height: 20 },
  { name: 'Douglas fir', kind: 'tree', conifer: true, leaf: 0x34502e, tint: 0.2, impostor: 1, height: 30 },
  { name: 'Scots pine', kind: 'tree', conifer: true, leaf: 0x3d5a30, tint: 0.25, impostor: 1, height: 20 },
  { name: 'Ponderosa pine', kind: 'tree', conifer: true, leaf: 0x4a6232, tint: 0.25, impostor: 1, height: 26 },
  { name: 'Larch', kind: 'tree', conifer: true, leaf: 0x6f8a3a, tint: 0.75, impostor: 0, height: 20 },
  { name: 'Redwood', kind: 'tree', conifer: true, leaf: 0x2e4a2c, tint: 0.2, impostor: 6, height: 48 },
  { name: 'Cedar', kind: 'tree', conifer: true, leaf: 0x3e5a3e, tint: 0.2, impostor: 3, height: 18 },
  { name: 'Cypress', kind: 'tree', conifer: true, leaf: 0x2c4430, tint: 0.15, impostor: 5, height: 16 },
  { name: 'Bald cypress', kind: 'tree', conifer: true, leaf: 0x5a7038, tint: 0.6, impostor: 1, height: 22 },
  { name: 'Snowy spruce', kind: 'tree', conifer: true, leaf: 0x2c4a32, tint: 0.25, impostor: 0, height: 18 },
  { name: 'Oak', kind: 'tree', leaf: 0x46702c, tint: 0.85, impostor: 2, height: 15 },
  { name: 'Old oak', kind: 'tree', leaf: 0x426a2a, tint: 0.85, impostor: 3, height: 19 },
  { name: 'Beech', kind: 'tree', leaf: 0x5a8a32, tint: 0.85, impostor: 2, height: 24 },
  { name: 'Birch', kind: 'tree', leaf: 0x6a9a3a, tint: 0.75, impostor: 5, height: 16 },
  { name: 'Aspen', kind: 'tree', leaf: 0xd8b034, tint: 0.55, impostor: 5, height: 15 },
  { name: 'Maple', kind: 'tree', leaf: 0xc84a22, tint: 0.35, impostor: 2, height: 16 },
  { name: 'Linden', kind: 'tree', leaf: 0x527e30, tint: 0.85, impostor: 2, height: 22 },
  { name: 'Willow', kind: 'tree', leaf: 0x6a8a3a, tint: 0.7, impostor: 2, height: 13 },
  { name: 'Live oak', kind: 'tree', leaf: 0x3e5e2c, tint: 0.7, impostor: 3, height: 12 },
  { name: 'Olive', kind: 'tree', leaf: 0x77845a, tint: 0.4, impostor: 2, height: 7 },
  { name: 'Cherry', kind: 'tree', leaf: 0xf0a8c6, tint: 0.1, impostor: 2, height: 9 },
  { name: 'Acacia', kind: 'tree', leaf: 0x5e7030, tint: 0.7, impostor: 3, height: 9 },
  { name: 'Baobab', kind: 'tree', leaf: 0x627a34, tint: 0.6, impostor: 3, height: 14 },
  { name: 'Palm', kind: 'tree', leaf: 0x4a7a2a, tint: 0.6, impostor: 4, height: 12 },
  { name: 'Kapok', kind: 'tree', leaf: 0x3a6a24, tint: 0.8, impostor: 3, height: 40 },
  { name: 'Mahogany', kind: 'tree', leaf: 0x34622a, tint: 0.85, impostor: 2, height: 24 },
  { name: 'Mangrove', kind: 'tree', leaf: 0x355e2a, tint: 0.7, impostor: 2, height: 8 },
  { name: 'Bamboo', kind: 'tree', leaf: 0x6a9a3a, tint: 0.5, impostor: 5, height: 13 },
  { name: 'Joshua tree', kind: 'low', leaf: 0x667a44, tint: 0.3, impostor: -1, height: 6 },
  { name: 'Dead tree', kind: 'tree', leaf: 0x000000, tint: 0, impostor: -1, height: 10 },
  { name: 'Bush', kind: 'low', leaf: 0x46682c, tint: 0.9, impostor: -1, height: 1.5 },
  { name: 'Juniper', kind: 'low', conifer: true, leaf: 0x3c5236, tint: 0.4, impostor: -1, height: 3 },
  { name: 'Fern', kind: 'low', leaf: 0x4a8630, tint: 0.7, impostor: -1, height: 0.8 },
  { name: 'Reeds', kind: 'low', leaf: 0x7a8a3a, tint: 0.5, impostor: -1, height: 2 },
  { name: 'Heather', kind: 'low', leaf: 0x8a5a8a, tint: 0.2, impostor: -1, height: 0.5 },
  { name: 'Fallen log', kind: 'low', leaf: 0x4a6a2a, tint: 0.5, impostor: -1, height: 0.8 },
  { name: 'Cactus', kind: 'low', leaf: 0x4c7438, tint: 0, impostor: -1, height: 4 },
  { name: 'Boulder', kind: 'rock', leaf: 0x000000, tint: 0, impostor: -1, height: 2 },
  { name: 'Yucca', kind: 'low', leaf: 0x7a8a5a, tint: 0.2, impostor: -1, height: 1.2 },
  { name: 'Dry bush', kind: 'low', leaf: 0x8a7a4a, tint: 0.5, impostor: -1, height: 1 },
  { name: 'Old spruce', kind: 'tree', conifer: true, leaf: 0x2a4630, tint: 0.2, impostor: 1, height: 36 },
  { name: 'Slash pine', kind: 'tree', conifer: true, leaf: 0x4c6e34, tint: 0.3, impostor: 1, height: 22 },
  { name: 'Black pine', kind: 'tree', conifer: true, leaf: 0x2f4a30, tint: 0.2, impostor: 3, height: 15 },
  { name: 'Pale oak', kind: 'tree', leaf: 0x7c8470, tint: 0.3, impostor: 2, height: 13 },
  { name: 'Banyan', kind: 'tree', leaf: 0x3c6a28, tint: 0.7, impostor: 3, height: 17 },
  { name: 'Brazil nut', kind: 'tree', leaf: 0x3e6e2a, tint: 0.7, impostor: 3, height: 44 },
  { name: 'Teak', kind: 'tree', leaf: 0x5a8234, tint: 0.7, impostor: 5, height: 24 },
  { name: 'Pink trumpet tree', kind: 'tree', leaf: 0xe07ab8, tint: 0.05, impostor: 2, height: 14 },
  { name: 'Balsa', kind: 'tree', leaf: 0x5c8c38, tint: 0.6, impostor: 3, height: 16 },
  { name: 'Gumbo limbo', kind: 'tree', leaf: 0x4e7a30, tint: 0.7, impostor: 3, height: 9 },
  { name: 'Marula', kind: 'tree', leaf: 0x6a8034, tint: 0.7, impostor: 2, height: 11 },
  { name: 'Mopane', kind: 'tree', leaf: 0x7a7c34, tint: 0.5, impostor: 3, height: 6 },
  { name: 'Thicket', kind: 'low', leaf: 0x42642a, tint: 0.9, impostor: -1, height: 2 },
  { name: 'Sagebrush', kind: 'low', leaf: 0x8c9678, tint: 0.2, impostor: -1, height: 0.9 },
  { name: 'Azalea', kind: 'low', leaf: 0x3e6430, tint: 0.4, impostor: -1, height: 1.8 },
  { name: 'Water lilies', kind: 'low', leaf: 0x4a7c34, tint: 0.4, impostor: -1, height: 0.2 },
];
export const SPECIES_COUNT = SPECIES.length;
/** Procedural variants per species (models are grown with different seeds). */
export const VARIANTS = 6;
/**
 * Models per species: a tree is a different shape at every age (saplings are leafy to the
 * ground, old trees have shed their lower branches), so besides the mature variants there
 * are models of young trees and saplings.
 */
export const YOUNG_VARIANTS = 3, SAPLING_VARIANTS = 2;
export const MODELS = VARIANTS + YOUNG_VARIANTS + SAPLING_VARIANTS;
/** Share of the full height at which each stage's model is drawn: mature, young, sapling. */
export const STAGE_HEIGHT = [1, 0.45, 0.18];
export const stageOf = (model: number) => (model < VARIANTS ? 0 : model < VARIANTS + YOUNG_VARIANTS ? 1 : 2);
/** Model index for a tree at a share of its full height; `r` (0..1) picks the variant. */
export function modelFor(share: number, r: number): number {
  if (share > 0.65) return Math.floor(r * VARIANTS);
  if (share > 0.28) return VARIANTS + Math.floor(r * YOUNG_VARIANTS);
  return VARIANTS + YOUNG_VARIANTS + Math.floor(r * SAPLING_VARIANTS);
}
