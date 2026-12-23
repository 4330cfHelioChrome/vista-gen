import { clamp, smoothstep } from './noise.ts';

/** What a place offers to birds. All values 0..1 except `alt` (real meters above sea level). */
export interface Habitat {
  /** Temperature / moisture on site, same axes as the biome table. */
  t: number;
  m: number;
  alt: number;
  /** Open salt water here; land and sea both within reach; fresh water here or close by. */
  sea: number;
  coast: number;
  lake: number;
  /** High or steep ground. */
  mountain: number;
  /** Tree cover. */
  trees: number;
  night: number;
  /** Plant cover grown since year 0 (0..1): bare ground feeds no animals. */
  life?: number;
}

/**
 * How a group moves:
 * soar   - circles in rising air, wings held still
 * gull   - loops over the shore and waves, glides between a few beats
 * skim   - long arcs just above the waves (albatross)
 * vee    - crosses the land in a V or a line
 * swarm  - a dense, folding cloud
 * dart   - quick, low zigzags
 * roam   - unhurried flapping from place to place
 */
export type Flight = 'soar' | 'gull' | 'skim' | 'vee' | 'swarm' | 'dart' | 'roam';

export interface BirdSpecies {
  name: string;
  flight: Flight;
  /** Real wingspan (m) and how much larger it is drawn, so small birds stay visible. */
  span: number;
  zoom: number;
  /** Cruising speed (m/s) and wing beats per second. */
  speed: number;
  beat: number;
  /** Birds per group, height above ground or water (m), and the highest it follows the camera up to. */
  group: [number, number];
  height: [number, number];
  ceiling: number;
  /** Where a group settles; `swims`: it can also float on water. */
  rests: 'tree' | 'land';
  swims?: boolean;
  /** Nests: in tree tops (or on a crag where there are none), or on the ground, with this many together. */
  nest?: { on: 'tree' | 'ground'; together?: number };
  /** How well a place suits the species; 0 = never there. */
  suits: (h: Habitat) => number;
  look: BirdLook;
}

/** Proportions as shares of the wingspan. Colors are sRGB hex. */
export interface BirdLook {
  /** Wing depth at the body, and at the tip as a share of that. */
  chord: number;
  tip: number;
  /** Tips swept back; slotted "finger" feathers. */
  sweep: number;
  fingers?: boolean;
  body: number;
  girth: number;
  neck?: number;
  legs?: number;
  tail: number;
  fork?: boolean;
  beak: number;
  back: number;
  belly: number;
  head: number;
  bill: number;
  leg?: number;
  /** Wing from above, its rear feathers, from below, and the outer part. */
  wing: number;
  rear?: number;
  under: number;
  tips?: number;
  tailColor?: number;
}

const band = (x: number, a: number, b: number, c: number, d: number) => smoothstep(a, b, x) * (1 - smoothstep(c, d, x));
const land = (h: Habitat) => 1 - h.sea;
const day = (h: Habitat) => 1 - h.night;
const warm = (h: Habitat, a: number, b: number) => smoothstep(a, b, h.t);

export const BIRDS: BirdSpecies[] = [
  { name: 'Golden eagle', flight: 'soar', span: 2.2, zoom: 1.6, speed: 13, beat: 2.4, group: [1, 2], height: [50, 160], ceiling: 1200, rests: 'tree', nest: { on: 'tree' },
    suits: (h) => day(h) * land(h) * h.mountain * 4,
    look: { chord: 0.2, tip: 0.75, sweep: 0.02, fingers: true, body: 0.36, girth: 0.05, tail: 0.17, beak: 0.03,
      back: 0x4a3220, belly: 0x3c2819, head: 0xa8783a, bill: 0x3a3a38, wing: 0x54391f, rear: 0x33241a, under: 0x5e4630, tips: 0x241a14, tailColor: 0x3a2a1e } },
  { name: 'Vulture', flight: 'soar', span: 2.5, zoom: 1.5, speed: 12, beat: 2, group: [2, 5], height: [70, 220], ceiling: 1200, rests: 'tree',
    suits: (h) => day(h) * land(h) * warm(h, 0.55, 0.7) * (1 - smoothstep(0.35, 0.55, h.m)) * 2,
    look: { chord: 0.21, tip: 0.85, sweep: 0, fingers: true, body: 0.32, girth: 0.055, tail: 0.1, beak: 0.03,
      back: 0x8a7250, belly: 0xa08866, head: 0xd9cdb8, bill: 0x5a5a50, wing: 0x8a7250, rear: 0x2a221c, under: 0x9a8668, tips: 0x1f1a17, tailColor: 0x2a221c } },
  { name: 'Hawk', flight: 'soar', span: 1.3, zoom: 1.8, speed: 11, beat: 3.4, group: [1, 2], height: [30, 90], ceiling: 500, rests: 'tree', nest: { on: 'tree' },
    suits: (h) => day(h) * land(h) * (1 - h.mountain * 0.8) * smoothstep(0.15, 0.3, h.t) * 0.8,
    look: { chord: 0.2, tip: 0.7, sweep: 0.03, fingers: true, body: 0.38, girth: 0.055, tail: 0.18, beak: 0.025,
      back: 0x6a4a30, belly: 0xcdb898, head: 0x6a4a30, bill: 0x3a3a38, wing: 0x6a4a30, rear: 0x4d3724, under: 0xd4c4a8, tips: 0x33271d, tailColor: 0xa0552e } },
  { name: 'Gull', flight: 'gull', span: 1.35, zoom: 1.7, speed: 11, beat: 2.8, group: [4, 11], height: [5, 40], ceiling: 260, rests: 'land', swims: true, nest: { on: 'ground', together: 6 },
    suits: (h) => day(h) * (h.coast * 5 + h.sea * 1.6 + h.lake * (1 - h.mountain) * 0.8),
    look: { chord: 0.13, tip: 0.35, sweep: 0.12, body: 0.36, girth: 0.05, tail: 0.1, beak: 0.04,
      back: 0xaab4bc, belly: 0xf6f6f2, head: 0xf8f8f4, bill: 0xe8b020, wing: 0xa6b0b9, rear: 0xe8ecee, under: 0xf2f3f2, tips: 0x1c1e20, tailColor: 0xf6f6f2 } },
  { name: 'Tern', flight: 'dart', span: 0.85, zoom: 2, speed: 11, beat: 3.6, group: [3, 8], height: [4, 18], ceiling: 120, rests: 'land', nest: { on: 'ground', together: 5 },
    suits: (h) => day(h) * h.coast * 1.3,
    look: { chord: 0.11, tip: 0.25, sweep: 0.16, body: 0.36, girth: 0.04, tail: 0.2, fork: true, beak: 0.055,
      back: 0xc4ccd2, belly: 0xf4f4f2, head: 0x1a1a1c, bill: 0xd8401c, wing: 0xc4ccd2, rear: 0xdde2e6, under: 0xf4f4f2, tips: 0x6a7076, tailColor: 0xf4f4f2 } },
  { name: 'Albatross', flight: 'skim', span: 3.2, zoom: 1.4, speed: 17, beat: 1.6, group: [1, 3], height: [2, 14], ceiling: 60, rests: 'land', swims: true,
    suits: (h) => day(h) * h.sea * (1 - h.coast) * (0.5 + 1.2 * (1 - smoothstep(0.5, 0.8, h.t))),
    look: { chord: 0.075, tip: 0.45, sweep: 0.05, body: 0.3, girth: 0.04, tail: 0.06, beak: 0.045,
      back: 0xf4f3ee, belly: 0xf8f7f2, head: 0xf8f7f2, bill: 0xe8b890, wing: 0x26282b, rear: 0x33363a, under: 0xf0f0ec, tips: 0x1a1b1d, tailColor: 0x33363a } },
  { name: 'Pelican', flight: 'vee', span: 2.6, zoom: 1.4, speed: 12, beat: 1.8, group: [4, 9], height: [8, 45], ceiling: 250, rests: 'land', swims: true, nest: { on: 'ground', together: 4 },
    suits: (h) => day(h) * (h.coast + h.lake * 0.5) * warm(h, 0.5, 0.65) * 1.2,
    look: { chord: 0.15, tip: 0.75, sweep: 0.03, fingers: true, body: 0.34, girth: 0.06, tail: 0.06, beak: 0.14,
      back: 0xf0ece2, belly: 0xf4f0e6, head: 0xf6f0de, bill: 0xe8a83c, wing: 0xf0ece2, rear: 0x222222, under: 0xf0ece2, tips: 0x1c1c1c } },
  { name: 'Goose', flight: 'vee', span: 1.6, zoom: 1.6, speed: 17, beat: 3.8, group: [7, 17], height: [60, 150], ceiling: 1000, rests: 'land', swims: true, nest: { on: 'ground', together: 2 },
    suits: (h) => day(h) * (land(h) * 0.5 + h.lake) * band(h.t, 0.05, 0.15, 0.55, 0.7) * (1 - h.mountain * 0.7),
    look: { chord: 0.15, tip: 0.5, sweep: 0.07, body: 0.36, girth: 0.065, neck: 0.16, tail: 0.07, beak: 0.03,
      back: 0x7c6a56, belly: 0xc8b8a0, head: 0x1c1a18, bill: 0x1c1a18, wing: 0x7c6a56, rear: 0x4a4036, under: 0x9a8c7a, tips: 0x3a322a, tailColor: 0x1c1a18 } },
  { name: 'Duck', flight: 'vee', span: 0.95, zoom: 1.9, speed: 18, beat: 6.5, group: [3, 8], height: [12, 45], ceiling: 250, rests: 'land', swims: true,
    suits: (h) => day(h) * Math.max(h.lake, smoothstep(0.8, 0.9, h.m) * land(h) * 0.6) * band(h.t, 0.1, 0.25, 0.8, 0.95) * 1.6 * (1 - h.mountain),
    look: { chord: 0.15, tip: 0.35, sweep: 0.08, body: 0.44, girth: 0.08, neck: 0.1, tail: 0.08, beak: 0.05,
      back: 0x8a8478, belly: 0xb8b2a4, head: 0x17553a, bill: 0xd8b838, wing: 0x857c6c, rear: 0x2c4fa0, under: 0xdedacf, tips: 0x5c5548, tailColor: 0xe4e0d6 } },
  { name: 'Crane', flight: 'vee', span: 2.3, zoom: 1.4, speed: 14, beat: 2.2, group: [3, 9], height: [50, 160], ceiling: 900, rests: 'land', nest: { on: 'ground', together: 1 },
    suits: (h) => day(h) * land(h) * smoothstep(0.55, 0.75, h.m) * band(h.t, 0.2, 0.35, 0.65, 0.8) * (1 - h.mountain) * 0.5,
    look: { chord: 0.17, tip: 0.8, sweep: 0, fingers: true, body: 0.3, girth: 0.05, neck: 0.24, legs: 0.26, tail: 0.06, beak: 0.05,
      back: 0xf2f2ee, belly: 0xf6f6f2, head: 0x222222, bill: 0x8a8a70, leg: 0x2a2a28, wing: 0xf4f4f0, rear: 0x1e1e1e, under: 0xf4f4f0, tips: 0xf0f0ec } },
  { name: 'Flamingo', flight: 'vee', span: 1.5, zoom: 1.6, speed: 15, beat: 3.8, group: [6, 15], height: [10, 50], ceiling: 300, rests: 'land', nest: { on: 'ground', together: 8 },
    suits: (h) => day(h) * Math.max(h.lake, h.coast * 0.6) * warm(h, 0.68, 0.8) * 1.6,
    look: { chord: 0.16, tip: 0.5, sweep: 0.03, body: 0.28, girth: 0.05, neck: 0.36, legs: 0.38, tail: 0.04, beak: 0.05,
      back: 0xf4b0a8, belly: 0xf6bcb4, head: 0xf4a8a0, bill: 0x2a2424, leg: 0xe87880, wing: 0xe8505a, rear: 0x1c1818, under: 0xe8606a, tips: 0x1c1818 } },
  { name: 'Starling', flight: 'swarm', span: 0.4, zoom: 2.2, speed: 15, beat: 8, group: [45, 90], height: [25, 70], ceiling: 200, rests: 'tree',
    suits: (h) => day(h) * land(h) * (1 - h.mountain) * band(h.m, 0.2, 0.32, 0.65, 0.75) * band(h.t, 0.35, 0.45, 0.8, 0.9) * 0.7,
    look: { chord: 0.2, tip: 0.2, sweep: 0.1, body: 0.5, girth: 0.09, tail: 0.13, beak: 0.06,
      back: 0x22242a, belly: 0x2c2c34, head: 0x202228, bill: 0xd8b840, wing: 0x2a2826, under: 0x4a443e } },
  { name: 'Swallow', flight: 'dart', span: 0.34, zoom: 2.4, speed: 13, beat: 7, group: [4, 9], height: [3, 16], ceiling: 60, rests: 'tree',
    suits: (h) => day(h) * land(h) * (1 - h.mountain) * (1 - h.trees * 0.6) * band(h.t, 0.35, 0.5, 0.9, 1) * 0.9,
    look: { chord: 0.16, tip: 0.15, sweep: 0.2, body: 0.46, girth: 0.07, tail: 0.26, fork: true, beak: 0.02,
      back: 0x1c2e5c, belly: 0xf0e4d2, head: 0x1c2e5c, bill: 0x1a1a1a, wing: 0x1c2848, under: 0x8a8480, tailColor: 0x1a2648 } },
  { name: 'Raven', flight: 'roam', span: 1.3, zoom: 1.6, speed: 11, beat: 3.2, group: [2, 6], height: [18, 60], ceiling: 400, rests: 'tree', nest: { on: 'tree' },
    suits: (h) => day(h) * land(h) * (1 - smoothstep(0.65, 0.8, h.t)) * (0.5 + 0.5 * h.trees),
    look: { chord: 0.2, tip: 0.65, sweep: 0.05, fingers: true, body: 0.4, girth: 0.06, tail: 0.17, beak: 0.06,
      back: 0x17181c, belly: 0x1a1a1e, head: 0x15161a, bill: 0x121212, wing: 0x17181e, under: 0x24252a } },
  { name: 'Finch', flight: 'dart', span: 0.26, zoom: 2.6, speed: 9, beat: 9, group: [5, 12], height: [14, 30], ceiling: 60, rests: 'tree', nest: { on: 'tree' },
    suits: (h) => day(h) * land(h) * h.trees * band(h.t, 0.12, 0.25, 0.8, 0.9) * 1.1,
    look: { chord: 0.24, tip: 0.4, sweep: 0.05, body: 0.56, girth: 0.11, tail: 0.18, beak: 0.045,
      back: 0x6a7a34, belly: 0xe4c840, head: 0xd8b830, bill: 0xc8a888, wing: 0x3a3a2c, rear: 0xd8c050, under: 0xb8b078 } },
  { name: 'Macaw', flight: 'roam', span: 1.1, zoom: 1.7, speed: 13, beat: 4.6, group: [2, 7], height: [26, 55], ceiling: 200, rests: 'tree', nest: { on: 'tree' },
    suits: (h) => day(h) * land(h) * warm(h, 0.72, 0.85) * smoothstep(0.5, 0.65, h.m) * (0.3 + h.trees) * 2,
    look: { chord: 0.19, tip: 0.35, sweep: 0.07, body: 0.4, girth: 0.065, tail: 0.42, beak: 0.045,
      back: 0xc81e1a, belly: 0xd4261e, head: 0xd4261e, bill: 0xe8e0d0, wing: 0xd8a818, rear: 0x1c4cb0, under: 0xb8301c, tips: 0x1c4cb0, tailColor: 0xc81e1a } },
  { name: 'Owl', flight: 'roam', span: 1.1, zoom: 1.7, speed: 8, beat: 2.6, group: [1, 1], height: [10, 26], ceiling: 60, rests: 'tree',
    suits: (h) => h.night * land(h) * (0.25 + h.trees) * smoothstep(0.05, 0.15, h.t) * (1 - h.mountain * 0.7),
    look: { chord: 0.23, tip: 0.8, sweep: 0.02, body: 0.38, girth: 0.085, tail: 0.11, beak: 0.012,
      back: 0xa88450, belly: 0xf0e6d4, head: 0xf0e2cc, bill: 0xd8c8a8, wing: 0xb48e58, rear: 0x8a6c44, under: 0xf4ecdc } },
];

/** Pick a species for a place; ones already around (`present` groups each) come up less often. -1 = none. */
export function chooseBird(h: Habitat, present: ArrayLike<number>, r: number): number {
  const w = BIRDS.map((b, i) => { const s = b.suits(h); return s < 0.03 ? 0 : s / (1 + 2 * present[i]); });
  const total = w.reduce((a, b) => a + b, 0);
  // Poor places (ice sheets, bare rock) stay mostly empty.
  if (total === 0 || r >= clamp(total * 1.5, 0, 1)) return -1;
  let pick = (r / clamp(total * 1.5, 0, 1)) * total;
  for (let i = 0; i < w.length; i++) { pick -= w[i]; if (pick < 0) return i; }
  return -1;
}
