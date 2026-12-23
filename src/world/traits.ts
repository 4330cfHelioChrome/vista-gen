import { SPECIES, SPECIES_COUNT, Sp } from './species.ts';

/**
 * Life traits per species. They decide who arrives first, who wins and who survives:
 * aspen seed flies far and grows fast but dies young; beech creeps a few dozen meters per
 * generation yet outlives and outshades the rest. Rounded from typical forestry values.
 */
export interface Traits {
  /** Shade tolerance: 0 = pioneer (needs full light), 1 = climax species. */
  shade: number;
  /** Years until about 2/3 of the full height is reached. */
  growth: number;
  /** Typical life span in years. */
  life: number;
  /** Seed dispersal radius (m) and the age (years) at which a plant first sets seed. */
  disperse: number;
  mature: number;
  /** Vitality 0..1: chance that a seedling survives the crowding of a young stand. */
  vigor: number;
  /** 0..1: chance to survive a fire (thick bark, high crown, resprouting). */
  fire: number;
}
type Row = [shade: number, growth: number, life: number, disperse: number, mature: number, vigor: number, fire: number];
const T: Partial<Record<number, Row>> = {
  //                 shade growth life  seed m  age  vigor fire
  [Sp.Spruce]:       [0.8,  45,   300,  110,   25,  0.6,  0.05],
  [Sp.SnowSpruce]:   [0.8,  60,   280,  100,   30,  0.7,  0.05],
  [Sp.Fir]:          [0.95, 50,   250,  60,    25,  0.55, 0.05],
  [Sp.DouglasFir]:   [0.5,  38,   600,  130,   15,  0.7,  0.6],
  [Sp.ScotsPine]:    [0.2,  30,   300,  160,   12,  0.65, 0.5],
  [Sp.Ponderosa]:    [0.3,  40,   450,  90,    15,  0.7,  0.8],
  [Sp.Larch]:        [0.15, 28,   350,  130,   15,  0.6,  0.6],
  [Sp.Redwood]:      [0.9,  70,   1500, 60,    20,  0.85, 0.85],
  [Sp.Cedar]:        [0.7,  60,   800,  60,    25,  0.7,  0.3],
  [Sp.Cypress]:      [0.5,  35,   600,  60,    12,  0.65, 0.2],
  [Sp.BaldCypress]:  [0.7,  55,   900,  150,   25,  0.8,  0.15],
  [Sp.Oak]:          [0.5,  50,   500,  70,    30,  0.7,  0.55],
  [Sp.OldOak]:       [0.95, 80,   800,  60,    35,  0.85, 0.6],
  [Sp.Beech]:        [1.0,  60,   350,  35,    40,  0.7,  0.05],
  [Sp.Birch]:        [0.1,  17,   110,  420,   10,  0.45, 0.1],
  [Sp.Aspen]:        [0.05, 14,   90,   650,   9,   0.4,  0.15],
  [Sp.Maple]:        [0.65, 35,   250,  100,   18,  0.6,  0.1],
  [Sp.Linden]:       [0.8,  42,   450,  60,    22,  0.65, 0.1],
  [Sp.Willow]:       [0.15, 12,   80,   900,   7,   0.5,  0.3],
  [Sp.LiveOak]:      [0.7,  55,   600,  60,    20,  0.8,  0.6],
  [Sp.Olive]:        [0.5,  40,   900,  90,    15,  0.85, 0.5],
  [Sp.Cherry]:       [0.4,  18,   90,   220,   8,   0.5,  0.05],
  [Sp.Acacia]:       [0.2,  13,   80,   160,   6,   0.65, 0.5],
  [Sp.Baobab]:       [0.85, 120,  1500, 120,   40,  0.95, 0.85],
  [Sp.Palm]:         [0.3,  22,   110,  70,    9,   0.6,  0.6],
  [Sp.Kapok]:        [0.6,  35,   350,  320,   12,  0.7,  0.05],
  [Sp.Mahogany]:     [0.9,  50,   400,  70,    22,  0.7,  0.05],
  [Sp.Mangrove]:     [0.35, 18,   120,  500,   6,   0.6,  0.0],
  [Sp.Bamboo]:       [0.3,  5,    70,   30,    4,   0.9,  0.4],
  [Sp.JoshuaTree]:   [0.3,  60,   200,  50,    30,  0.8,  0.1],
  [Sp.Bush]:         [0.4,  6,    60,   260,   4,   0.6,  0.3],
  [Sp.Juniper]:      [0.4,  40,   400,  200,   15,  0.85, 0.05],
  [Sp.Fern]:         [0.9,  3,    50,   2000,  3,   0.8,  0.5],
  [Sp.Reed]:         [0.2,  2,    40,   1000,  2,   0.9,  0.7],
  [Sp.Heather]:      [0.2,  8,    40,   150,   4,   0.7,  0.4],
  [Sp.Cactus]:       [0.3,  50,   180,  150,   30,  0.8,  0.0],
  [Sp.Yucca]:        [0.3,  15,   90,   120,   8,   0.8,  0.4],
  [Sp.DryBush]:      [0.2,  5,    50,   300,   3,   0.75, 0.2],
  [Sp.OldSpruce]:    [0.95, 75,   600,  90,    40,  0.75, 0.1],
  [Sp.SlashPine]:    [0.2,  18,   200,  90,    10,  0.65, 0.85],
  [Sp.BlackPine]:    [0.25, 35,   400,  120,   18,  0.7,  0.6],
  [Sp.PaleOak]:      [0.8,  60,   500,  60,    30,  0.7,  0.2],
  [Sp.Banyan]:       [0.6,  45,   700,  300,   15,  0.9,  0.1],
  [Sp.BrazilNut]:    [0.95, 70,   800,  50,    35,  0.8,  0.05],
  [Sp.Teak]:         [0.5,  25,   250,  90,    15,  0.65, 0.6],
  [Sp.TrumpetTree]:  [0.35, 20,   180,  350,   10,  0.55, 0.3],
  [Sp.Balsa]:        [0.05, 6,    35,   700,   4,   0.35, 0.0],
  [Sp.GumboLimbo]:   [0.3,  15,   100,  200,   6,   0.65, 0.2],
  [Sp.Marula]:       [0.4,  28,   200,  250,   10,  0.75, 0.6],
  [Sp.Mopane]:       [0.4,  22,   200,  100,   8,   0.9,  0.7],
  [Sp.Thicket]:      [0.5,  10,   70,   200,   5,   0.7,  0.3],
  [Sp.Sagebrush]:    [0.2,  12,   80,   60,    4,   0.85, 0.05],
  [Sp.Azalea]:       [0.7,  12,   80,   120,   5,   0.6,  0.15],
  [Sp.WaterLily]:    [0.2,  2,    40,   1500,  2,   0.9,  1.0],
};
const FALLBACK: Row = [0.5, 1, 60, 5000, 1, 1, 0]; // rocks, logs, snags
export const TRAITS: Traits[] = SPECIES.map((_, f) => {
  const [shade, growth, life, disperse, mature, vigor, fire] = T[f] ?? FALLBACK;
  return { shade, growth, life, disperse, mature, vigor, fire };
});
const column = (g: (t: Traits) => number) => Float32Array.from({ length: SPECIES_COUNT }, (_, f) => g(TRAITS[f]));
export const SHADE = column((t) => t.shade);
/** Height growth rate, 1 / years. */
export const GROWTH = column((t) => 1 / t.growth);
/** Speed of a species' front in m / year: one dispersal radius per generation. */
export const SPREAD = column((t) => t.disperse / t.mature);
