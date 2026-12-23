import { clamp, lerp, smoothstep } from './noise.ts';
import type { Habitat } from './birdSpecies.ts';

/** Rough continents, so that real places get animals that live (or lived) there. */
export type Region = 'NA' | 'SA' | 'EU' | 'AS' | 'AF' | 'AU' | 'NZ';
export function regionOf(lat: number, lon: number): Region {
  if (lon < -30) return lat > 12 || (lat > 7 && lon < -77) ? 'NA' : 'SA';
  if (lon > 165 && lat < -30) return 'NZ';
  if (lon > 110 && lat < -10) return 'AU';
  if (lon > 130 && lat < 0) return 'AU';
  if (lat < 37 && lon < 52 && !(lon > 34 && lat > 30) && !(lon > 43 && lat > 12) && !(lon > 36 + (28 - lat) * 0.55 && lat > 12) && !(lat > 34 && lon > 11)) return 'AF';
  return lon < 45 && lat > 34 && !(lon > 27 && lat < 41) ? 'EU' : 'AS';
}

/**
 * walk  - on four legs (gallops when it runs); hop - in jumps
 * haul  - slides or waddles on the shore
 * leap  - swims at the surface and jumps; breach - comes up to breathe
 */
export type Gait = 'walk' | 'hop' | 'haul' | 'leap' | 'breach';

export interface AnimalSpecies {
  name: string;
  gait: Gait;
  /** Voice in audio/calls.ts. */
  voice?: string;
  group: [number, number];
  /** Walking and running speed (m/s). */
  walk: number;
  run: number;
  /** Drawn this much larger than life (small animals would be invisible). */
  zoom?: number;
  /** Runs away from the camera when it comes this close (m); 0 = does not care. */
  shy: number;
  eats: 'graze' | 'browse' | 'meat';
  /** Enters water up to this depth (m), then swims. */
  wades?: number;
  /** Steepest ground it uses (rise / run). */
  climbs?: number;
  /** Real places: only on these continents, or by latitude. */
  regions?: Region[];
  lat?: (lat: number) => boolean;
  suits: (h: Habitat) => number;
  look: AnimalLook;
}

export type Horns = 'antlers' | 'palm' | 'ibex' | 'spear' | 'bovine' | 'ram' | 'knobs' | 'rhino' | 'tusks';
export type Pattern = 'stripes' | 'patches' | 'rosettes' | 'tiger';

/** Body measures in meters. Colors are sRGB hex. */
export interface AnimalLook {
  plan: 'quad' | 'fish' | 'penguin' | 'seal';
  /** Shoulder height, body length (chest to rump), half depth and half width of the trunk. */
  h: number;
  len: number;
  deep: number;
  wide: number;
  /** Hip height as a share of the shoulder height; hump over the shoulders. */
  hip?: number;
  hump?: number;
  neck: number;
  /** Neck angle above the horizon (rad) and thickness. */
  up: number;
  neckR: number;
  head: number;
  headR: number;
  /** Snout thickness as a share of the head. */
  snout: number;
  leg: number;
  tail: number;
  tailR?: number;
  tuft?: number;
  ear: number;
  horns?: Horns;
  horn?: number;
  mane?: number;
  /** Long hair hanging under the neck and belly. */
  shaggy?: number;
  trunk?: boolean;
  /** Small arms held off the ground, long hind legs. */
  upright?: boolean;
  /** Soft feet instead of dark hooves. */
  paw?: boolean;
  pattern?: Pattern;
  mark?: number;
  back: number;
  belly: number;
  headC: number;
  face?: number;
  legs: number;
}

const band = (x: number, a: number, b: number, c: number, d: number) => smoothstep(a, b, x) * (1 - smoothstep(c, d, x));
const land = (h: Habitat) => (h.sea ? 0 : 1);
const open = (h: Habitat) => 1 - h.trees;
const up = (h: Habitat) => smoothstep(0.55, 0.9, h.mountain);
const flat = (h: Habitat) => land(h) * (1 - 0.85 * up(h));

const quad = (o: Partial<AnimalLook>): AnimalLook => ({
  plan: 'quad', h: 1, len: 1.1, deep: 0.24, wide: 0.18, neck: 0.5, up: 0.7, neckR: 0.12, head: 0.36, headR: 0.1, snout: 0.6, leg: 0.05, tail: 0.15, ear: 0.13,
  back: 0x7a5a3a, belly: 0xb09a7a, headC: 0x7a5a3a, legs: 0x5a4430, ...o,
});

export const ANIMALS: AnimalSpecies[] = [
  // ---------------------------------------------------------- cold
  { name: 'Polar bear', gait: 'walk', voice: 'Bear', group: [1, 2], walk: 1.3, run: 8, shy: 0, eats: 'meat', wades: 1.2, lat: (a) => a > 55,
    suits: (h) => land(h) * (1 - smoothstep(0.05, 0.1, h.t)) * (1 - up(h)) * (0.35 + h.coast),
    look: quad({ paw: true, h: 1.35, len: 1.9, deep: 0.46, wide: 0.38, hip: 1.05, neck: 0.55, up: 0.25, neckR: 0.27, head: 0.55, headR: 0.2, snout: 0.5, leg: 0.17, tail: 0.1, ear: 0.09, back: 0xeee6d2, belly: 0xf2ecdc, headC: 0xf0e8d6, face: 0x3a3632, legs: 0xe8dfc9 }) },
  { name: 'Reindeer', gait: 'walk', group: [6, 14], walk: 1.1, run: 12, shy: 28, eats: 'graze', climbs: 0.6, regions: ['NA', 'EU', 'AS'], lat: (a) => a > 50,
    suits: (h) => flat(h) * band(h.t, 0.05, 0.09, 0.17, 0.24) * 1.6,
    look: quad({ h: 1.1, len: 1.25, deep: 0.27, wide: 0.2, neck: 0.62, up: 0.5, neckR: 0.15, head: 0.42, headR: 0.1, horns: 'antlers', horn: 0.85, tail: 0.12, back: 0x6e5a48, belly: 0xd8cec0, headC: 0x7a6856, face: 0xb8aa98, legs: 0x55463a, shaggy: 0.12 }) },
  { name: 'Musk ox', gait: 'walk', voice: 'Bison', group: [4, 9], walk: 0.8, run: 8, shy: 0, eats: 'graze', regions: ['NA', 'EU', 'AS'], lat: (a) => a > 58,
    suits: (h) => flat(h) * band(h.t, 0.02, 0.05, 0.12, 0.16),
    look: quad({ h: 1.3, len: 1.6, deep: 0.45, wide: 0.36, hump: 0.12, neck: 0.4, up: 0.05, neckR: 0.28, head: 0.48, headR: 0.17, leg: 0.09, tail: 0.1, ear: 0.08, horns: 'bovine', horn: 0.45, shaggy: 0.4, back: 0x3a2a1e, belly: 0x2c2018, headC: 0x34261c, face: 0x8a7a66, legs: 0xb0a48e }) },
  { name: 'Arctic fox', gait: 'walk', voice: 'Fox', group: [1, 2], walk: 1.2, run: 10, zoom: 1.7, shy: 22, eats: 'meat', climbs: 0.7, lat: (a) => a > 55,
    suits: (h) => land(h) * (1 - smoothstep(0.1, 0.16, h.t)) * 0.4,
    look: quad({ paw: true, h: 0.3, len: 0.42, deep: 0.1, wide: 0.08, neck: 0.12, up: 0.6, neckR: 0.07, head: 0.17, headR: 0.06, snout: 0.35, leg: 0.022, tail: 0.32, tailR: 0.055, ear: 0.06, back: 0xf0efec, belly: 0xf6f5f2, headC: 0xf2f1ee, face: 0x2a2826, legs: 0xe8e6e2 }) },
  { name: 'Penguin', gait: 'haul', voice: 'Penguin', group: [9, 24], walk: 0.5, run: 1.2, zoom: 1.35, shy: 5, eats: 'meat', wades: 0.3, lat: (a) => a < -25,
    suits: (h) => land(h) * h.coast * (1 - smoothstep(0.12, 0.3, h.t)) * 2.5,
    look: quad({ plan: 'penguin', h: 0.75, back: 0x1c2026, belly: 0xf4f2ec, headC: 0x14161a, face: 0xe89a2c, legs: 0x2a2622 }) },
  { name: 'Seal', gait: 'haul', voice: 'Seal', group: [4, 11], walk: 0.4, run: 1.3, shy: 7, eats: 'meat', wades: 0.5,
    suits: (h) => land(h) * h.coast * (1 - smoothstep(0.4, 0.6, h.t)) * 1.3,
    look: quad({ plan: 'seal', h: 0.5, len: 1.7, deep: 0.27, wide: 0.3, back: 0x5c5a56, belly: 0xb4aca0, headC: 0x55534f, legs: 0x45433f, pattern: 'rosettes', mark: 0x2f2e2c }) },
  // ---------------------------------------------------------- temperate
  { name: 'Moose', gait: 'walk', voice: 'Moose', group: [1, 2], walk: 1.1, run: 11, shy: 20, eats: 'browse', wades: 1.2, regions: ['NA', 'EU', 'AS'], lat: (a) => a > 42,
    suits: (h) => flat(h) * band(h.t, 0.12, 0.18, 0.36, 0.44) * band(h.m, 0.5, 0.65, 2, 3) * (0.8 + h.lake),
    look: quad({ h: 1.95, len: 1.8, deep: 0.42, wide: 0.3, hip: 0.93, hump: 0.12, neck: 0.65, up: 0.35, neckR: 0.24, head: 0.68, headR: 0.17, snout: 0.85, leg: 0.085, tail: 0.1, ear: 0.24, horns: 'palm', horn: 0.85, back: 0x3c2c20, belly: 0x33261c, headC: 0x46362a, legs: 0x9a8c78 }) },
  { name: 'Red deer', gait: 'walk', voice: 'Elk', group: [3, 8], walk: 1.2, run: 13, shy: 30, eats: 'graze', climbs: 0.7, regions: ['NA', 'EU', 'AS'],
    suits: (h) => land(h) * band(h.t, 0.24, 0.34, 0.58, 0.68) * band(h.m, 0.38, 0.5, 2, 3) * (1 - 0.4 * up(h)),
    look: quad({ h: 1.25, len: 1.35, deep: 0.27, wide: 0.19, neck: 0.65, up: 0.85, neckR: 0.13, head: 0.4, headR: 0.1, horns: 'antlers', horn: 1, back: 0x8a5432, belly: 0xb89a78, headC: 0x7c5236, face: 0x4a382c, legs: 0x5e4230 }) },
  { name: 'Wolf', gait: 'walk', voice: 'Wolf', group: [3, 6], walk: 1.7, run: 13, shy: 16, eats: 'meat', climbs: 0.6, zoom: 1.15, regions: ['NA', 'EU', 'AS'],
    suits: (h) => land(h) * band(h.t, 0.06, 0.12, 0.46, 0.56) * (0.35 + 0.5 * h.night),
    look: quad({ paw: true, h: 0.8, len: 0.95, deep: 0.19, wide: 0.13, neck: 0.3, up: 0.5, neckR: 0.13, head: 0.31, headR: 0.1, snout: 0.42, leg: 0.045, tail: 0.45, tailR: 0.06, ear: 0.1, back: 0x625c54, belly: 0xb8ac9a, headC: 0x746a5e, face: 0x2c2a28, legs: 0x9a8c7a }) },
  { name: 'Brown bear', gait: 'walk', voice: 'Bear', group: [1, 2], walk: 1.2, run: 11, shy: 0, eats: 'graze', wades: 0.8, climbs: 0.6, regions: ['NA', 'EU', 'AS'],
    suits: (h) => land(h) * band(h.t, 0.14, 0.24, 0.48, 0.58) * (0.4 + 0.4 * h.trees + 0.3 * h.lake) * 0.7,
    look: quad({ paw: true, h: 1.15, len: 1.55, deep: 0.42, wide: 0.34, hump: 0.13, neck: 0.36, up: 0.25, neckR: 0.25, head: 0.46, headR: 0.19, snout: 0.45, leg: 0.14, tail: 0.08, ear: 0.1, back: 0x523420, belly: 0x432b1b, headC: 0x64432b, face: 0x2a201a, legs: 0x3a261a }) },
  { name: 'Wild boar', gait: 'walk', voice: 'Boar', group: [3, 8], walk: 1.1, run: 10, shy: 20, eats: 'graze', regions: ['EU', 'AS'],
    suits: (h) => flat(h) * h.trees * band(h.t, 0.42, 0.5, 0.74, 0.84) * 0.8,
    look: quad({ h: 0.8, len: 1.05, deep: 0.27, wide: 0.18, hip: 0.9, neck: 0.2, up: 0, neckR: 0.2, head: 0.45, headR: 0.14, snout: 0.35, leg: 0.045, tail: 0.2, tailR: 0.012, ear: 0.1, mane: 0x2a221c, back: 0x44382e, belly: 0x4e4236, headC: 0x3c3128, face: 0x6a5248, legs: 0x2a2320 }) },
  { name: 'Red fox', gait: 'walk', voice: 'Fox', group: [1, 2], walk: 1.3, run: 11, zoom: 1.5, shy: 24, eats: 'meat', climbs: 0.6, regions: ['NA', 'EU', 'AS'],
    suits: (h) => flat(h) * band(h.t, 0.2, 0.3, 0.66, 0.78) * 0.35,
    look: quad({ paw: true, h: 0.4, len: 0.5, deep: 0.1, wide: 0.075, neck: 0.16, up: 0.6, neckR: 0.065, head: 0.21, headR: 0.06, snout: 0.35, leg: 0.022, tail: 0.42, tailR: 0.055, ear: 0.085, back: 0xc05a20, belly: 0xf0e6da, headC: 0xc4622a, face: 0xf0e6da, legs: 0x2a1e1a }) },
  { name: 'Hare', gait: 'hop', group: [1, 4], walk: 1.6, run: 13, zoom: 1.7, shy: 18, eats: 'graze', climbs: 0.6,
    suits: (h) => flat(h) * open(h) * band(h.t, 0.08, 0.16, 0.7, 0.82) * 0.6,
    look: quad({ paw: true, h: 0.26, len: 0.36, deep: 0.095, wide: 0.075, hip: 1.1, neck: 0.07, up: 0.8, neckR: 0.05, head: 0.13, headR: 0.05, snout: 0.6, leg: 0.02, tail: 0.05, tailR: 0.025, ear: 0.14, back: 0x9a7e5a, belly: 0xe4dccc, headC: 0x9a7e5a, legs: 0x8a704e }) },
  { name: 'Bison', gait: 'walk', voice: 'Bison', group: [7, 18], walk: 1, run: 12, shy: 12, eats: 'graze', regions: ['NA', 'EU'],
    suits: (h) => flat(h) * open(h) * band(h.t, 0.32, 0.44, 0.6, 0.68) * band(h.m, 0.2, 0.27, 0.5, 0.58) * 2.4,
    look: quad({ h: 1.6, len: 2, deep: 0.46, wide: 0.34, hip: 0.82, hump: 0.32, neck: 0.42, up: -0.1, neckR: 0.36, head: 0.58, headR: 0.24, snout: 0.6, leg: 0.085, tail: 0.5, tailR: 0.02, tuft: 0x2a1c14, ear: 0.12, horns: 'bovine', horn: 0.4, shaggy: 0.32, back: 0x5c3e26, belly: 0x33221a, headC: 0x2a1c15, legs: 0x2c1e16 }) },
  { name: 'Wild horse', gait: 'walk', voice: 'Horse', group: [4, 11], walk: 1.5, run: 15, shy: 26, eats: 'graze', regions: ['NA', 'EU', 'AS'],
    suits: (h) => flat(h) * open(h) * band(h.t, 0.26, 0.34, 0.58, 0.7) * band(h.m, 0.12, 0.18, 0.48, 0.55) * 1.3,
    look: quad({ h: 1.42, len: 1.5, deep: 0.33, wide: 0.24, neck: 0.75, up: 0.8, neckR: 0.17, head: 0.58, headR: 0.14, snout: 0.6, leg: 0.06, tail: 0.75, tailR: 0.06, tuft: 0x241a14, ear: 0.13, mane: 0x241a14, back: 0xb08a58, belly: 0xd8c09a, headC: 0xa88252, face: 0x5a4838, legs: 0x3a2c22 }) },
  { name: 'Ibex', gait: 'walk', voice: 'Goat', group: [3, 8], walk: 1, run: 10, shy: 22, eats: 'graze', climbs: 1.4, regions: ['EU', 'AS', 'AF'],
    suits: (h) => land(h) * up(h) * band(h.t, 0.02, 0.06, 0.85, 1) * 2.2,
    look: quad({ h: 0.9, len: 1.05, deep: 0.24, wide: 0.17, neck: 0.36, up: 0.75, neckR: 0.12, head: 0.3, headR: 0.09, horns: 'ibex', horn: 0.85, back: 0x8a7458, belly: 0xc8b89c, headC: 0x86705a, legs: 0x4a3c30, tail: 0.1 }) },
  { name: 'Bighorn sheep', gait: 'walk', voice: 'Goat', group: [3, 8], walk: 1, run: 10, shy: 22, eats: 'graze', climbs: 1.3, regions: ['NA'],
    suits: (h) => land(h) * up(h) * band(h.t, 0.04, 0.1, 0.8, 0.95) * 1.6,
    look: quad({ h: 0.95, len: 1.15, deep: 0.27, wide: 0.2, neck: 0.32, up: 0.75, neckR: 0.15, head: 0.3, headR: 0.1, horns: 'ram', horn: 0.6, back: 0x86684a, belly: 0xe0d6c4, headC: 0x8c7052, face: 0xe0d6c4, legs: 0x6a5038, tail: 0.08 }) },
  { name: 'Guanaco', gait: 'walk', voice: 'Goat', group: [4, 10], walk: 1.2, run: 13, shy: 26, eats: 'graze', climbs: 0.9, regions: ['SA'],
    suits: (h) => land(h) * open(h) * band(h.t, 0.08, 0.15, 0.6, 0.75) * 1.4,
    look: quad({ h: 1.15, len: 1.2, deep: 0.26, wide: 0.19, neck: 0.8, up: 1.25, neckR: 0.1, head: 0.28, headR: 0.09, leg: 0.045, tail: 0.2, tailR: 0.05, ear: 0.13, back: 0xb8804a, belly: 0xf0e6d4, headC: 0x7c746c, legs: 0xd8bc94 }) },
  // ---------------------------------------------------------- dry and hot
  { name: 'Camel', gait: 'walk', voice: 'Camel', group: [2, 6], walk: 1.3, run: 10, shy: 0, eats: 'browse', regions: ['AF', 'AS', 'AU'],
    suits: (h) => flat(h) * open(h) * band(h.t, 0.3, 0.4, 2, 3) * (1 - smoothstep(0.12, 0.2, h.m)) * 1.3,
    look: quad({ h: 1.85, len: 1.6, deep: 0.38, wide: 0.27, hump: 0.42, neck: 1.05, up: 0.6, neckR: 0.13, head: 0.45, headR: 0.12, snout: 0.75, leg: 0.075, tail: 0.45, tailR: 0.02, ear: 0.08, back: 0xb88e5a, belly: 0xc49c6a, headC: 0xb48a58, legs: 0xa88050 }) },
  { name: 'Oryx', gait: 'walk', group: [3, 9], walk: 1.2, run: 15, shy: 30, eats: 'graze', regions: ['AF', 'AS'],
    suits: (h) => flat(h) * open(h) * smoothstep(0.76, 0.84, h.t) * (1 - smoothstep(0.2, 0.32, h.m)),
    look: quad({ h: 1.18, len: 1.35, deep: 0.28, wide: 0.2, neck: 0.5, up: 0.7, neckR: 0.14, head: 0.4, headR: 0.1, horns: 'spear', horn: 0.95, tail: 0.5, tailR: 0.02, tuft: 0x1a1614, back: 0xb09c86, belly: 0xf0ece4, headC: 0xf0ece4, face: 0x1c1816, legs: 0xe8e2d8 }) },
  { name: 'Pronghorn', gait: 'walk', group: [4, 12], walk: 1.2, run: 18, shy: 34, eats: 'graze', regions: ['NA'],
    suits: (h) => flat(h) * open(h) * band(h.t, 0.34, 0.42, 0.88, 0.96) * band(h.m, 0.04, 0.1, 0.36, 0.45) * 0.9,
    look: quad({ h: 0.95, len: 1.05, deep: 0.23, wide: 0.17, neck: 0.42, up: 0.85, neckR: 0.1, head: 0.32, headR: 0.09, horns: 'spear', horn: 0.3, tail: 0.1, back: 0xb07840, belly: 0xf4eee2, headC: 0xb88450, face: 0x2c221c, legs: 0xc89a66 }) },
  { name: 'Kangaroo', gait: 'hop', group: [4, 10], walk: 1.6, run: 13, shy: 24, eats: 'graze', regions: ['AU'],
    suits: (h) => flat(h) * smoothstep(0.55, 0.68, h.t) * band(h.m, 0.04, 0.1, 0.48, 0.6) * 0.8,
    look: quad({ paw: true, h: 1.05, len: 0.85, deep: 0.21, wide: 0.17, hip: 0.62, upright: true, neck: 0.25, up: 1.1, neckR: 0.08, head: 0.27, headR: 0.075, snout: 0.5, leg: 0.06, tail: 0.95, tailR: 0.075, ear: 0.17, back: 0xa8623a, belly: 0xe0c8a8, headC: 0xa8683f, legs: 0x9a5e3a }) },
  { name: 'Elephant', gait: 'walk', voice: 'Elephant', group: [3, 9], walk: 1.2, run: 6, shy: 0, eats: 'graze', wades: 1.5, regions: ['AF', 'AS'],
    suits: (h) => flat(h) * smoothstep(0.78, 0.85, h.t) * band(h.m, 0.14, 0.26, 0.8, 1) * 0.9,
    look: quad({ paw: true, h: 3, len: 2.8, deep: 0.85, wide: 0.72, hip: 0.95, neck: 0.55, up: 0.35, neckR: 0.55, head: 0.85, headR: 0.46, snout: 0.55, leg: 0.24, tail: 1.1, tailR: 0.03, tuft: 0x2a2624, ear: 0.95, horns: 'tusks', horn: 0.95, trunk: true, back: 0x7e766e, belly: 0x746c64, headC: 0x7e766e, legs: 0x6e665f }) },
  { name: 'Giraffe', gait: 'walk', group: [2, 6], walk: 1.4, run: 12, shy: 14, eats: 'browse', regions: ['AF'],
    suits: (h) => flat(h) * smoothstep(0.78, 0.84, h.t) * band(h.m, 0.22, 0.3, 0.45, 0.56) * 0.9,
    look: quad({ h: 3, len: 1.75, deep: 0.45, wide: 0.32, hip: 0.86, neck: 2.2, up: 1.05, neckR: 0.19, head: 0.62, headR: 0.15, snout: 0.6, leg: 0.1, tail: 0.95, tailR: 0.02, tuft: 0x241a14, ear: 0.18, horns: 'knobs', horn: 0.18, mane: 0x7a4a26, pattern: 'patches', mark: 0x8a4c20, back: 0xe8d2a4, belly: 0xf0e2c4, headC: 0xd8b47c, legs: 0xc8a878 }) },
  { name: 'Zebra', gait: 'walk', voice: 'Zebra', group: [5, 14], walk: 1.2, run: 15, shy: 26, eats: 'graze', regions: ['AF'],
    suits: (h) => flat(h) * smoothstep(0.76, 0.82, h.t) * band(h.m, 0.14, 0.26, 0.46, 0.56) * 1.2,
    look: quad({ h: 1.3, len: 1.4, deep: 0.33, wide: 0.24, neck: 0.62, up: 0.8, neckR: 0.17, head: 0.5, headR: 0.13, snout: 0.6, leg: 0.055, tail: 0.5, tailR: 0.025, tuft: 0x1a1816, ear: 0.16, mane: 0x1c1a18, pattern: 'stripes', mark: 0x161412, back: 0xf0ece4, belly: 0xf4f0ea, headC: 0xf0ece4, face: 0x1c1a18, legs: 0xf0ece4 }) },
  { name: 'Gazelle', gait: 'walk', group: [8, 20], walk: 1.1, run: 18, shy: 32, eats: 'graze', zoom: 1.15, regions: ['AF', 'AS'],
    suits: (h) => flat(h) * open(h) * smoothstep(0.74, 0.8, h.t) * band(h.m, 0.12, 0.2, 0.44, 0.52),
    look: quad({ h: 0.7, len: 0.78, deep: 0.16, wide: 0.115, neck: 0.36, up: 0.95, neckR: 0.065, head: 0.23, headR: 0.06, leg: 0.025, horns: 'spear', horn: 0.32, tail: 0.18, tailR: 0.02, tuft: 0x1c1613, back: 0xb8763a, belly: 0xf6f0e4, headC: 0xc08850, face: 0x6a4224, legs: 0xc89a6a }) },
  { name: 'Lion', gait: 'walk', voice: 'Lion', group: [2, 6], walk: 1.2, run: 14, shy: 0, eats: 'meat', regions: ['AF'],
    suits: (h) => flat(h) * smoothstep(0.78, 0.84, h.t) * band(h.m, 0.2, 0.28, 0.46, 0.56) * 0.5,
    look: quad({ paw: true, h: 1.05, len: 1.5, deep: 0.27, wide: 0.2, neck: 0.32, up: 0.4, neckR: 0.18, head: 0.36, headR: 0.16, snout: 0.6, leg: 0.075, tail: 0.85, tailR: 0.025, tuft: 0x33241a, ear: 0.08, shaggy: 0.24, mane: 0x6a4020, back: 0xc09458, belly: 0xdcc49a, headC: 0xc09458, face: 0xe0ceb0, legs: 0xc09a62 }) },
  { name: 'Rhinoceros', gait: 'walk', voice: 'Bison', group: [1, 2], walk: 1, run: 10, shy: 0, eats: 'graze', wades: 0.7, regions: ['AF', 'AS'],
    suits: (h) => flat(h) * smoothstep(0.78, 0.84, h.t) * band(h.m, 0.24, 0.32, 0.62, 0.72) * 0.35,
    look: quad({ paw: true, h: 1.7, len: 2.5, deep: 0.62, wide: 0.5, neck: 0.5, up: 0, neckR: 0.42, head: 0.8, headR: 0.27, snout: 0.75, leg: 0.17, tail: 0.6, tailR: 0.03, ear: 0.2, horns: 'rhino', horn: 0.6, back: 0x86807a, belly: 0x79736c, headC: 0x847e78, legs: 0x736d66 }) },
  // ---------------------------------------------------------- wet and hot
  { name: 'Hippopotamus', gait: 'walk', voice: 'Hippo', group: [3, 8], walk: 0.8, run: 7, shy: 0, eats: 'graze', wades: 1.1, regions: ['AF'],
    suits: (h) => flat(h) * h.lake * smoothstep(0.76, 0.84, h.t) * band(h.m, 0.25, 0.35, 0.8, 0.95) * 2,
    look: quad({ paw: true, h: 1.4, len: 2.3, deep: 0.62, wide: 0.55, neck: 0.42, up: 0.05, neckR: 0.46, head: 0.85, headR: 0.32, snout: 1.05, leg: 0.17, tail: 0.3, tailR: 0.03, ear: 0.09, back: 0x6e5a58, belly: 0xa87f78, headC: 0x7a625e, face: 0x9a7670, legs: 0x725c58 }) },
  { name: 'Tiger', gait: 'walk', voice: 'Tiger', group: [1, 1], walk: 1.3, run: 13, shy: 0, eats: 'meat', wades: 0.9, regions: ['AS'],
    suits: (h) => land(h) * h.trees * smoothstep(0.68, 0.78, h.t) * smoothstep(0.55, 0.66, h.m) * 0.5,
    look: quad({ paw: true, h: 1, len: 1.6, deep: 0.27, wide: 0.2, neck: 0.3, up: 0.35, neckR: 0.18, head: 0.36, headR: 0.17, snout: 0.6, leg: 0.08, tail: 0.95, tailR: 0.035, ear: 0.07, pattern: 'tiger', mark: 0x1a1512, back: 0xd07a28, belly: 0xf6eee0, headC: 0xd48434, face: 0xf4ece0, legs: 0xd89048 }) },
  { name: 'Jaguar', gait: 'walk', voice: 'Jaguar', group: [1, 1], walk: 1.3, run: 13, shy: 0, eats: 'meat', wades: 0.9, regions: ['SA'],
    suits: (h) => land(h) * h.trees * smoothstep(0.76, 0.86, h.t) * smoothstep(0.55, 0.68, h.m) * 0.5,
    look: quad({ paw: true, h: 0.75, len: 1.25, deep: 0.23, wide: 0.18, neck: 0.24, up: 0.35, neckR: 0.15, head: 0.31, headR: 0.145, snout: 0.6, leg: 0.07, tail: 0.65, tailR: 0.032, ear: 0.06, pattern: 'rosettes', mark: 0x1e1712, back: 0xcc9440, belly: 0xf2e8d2, headC: 0xcc9848, face: 0xf0e6d2, legs: 0xd2a256 }) },
  { name: 'Tapir', gait: 'walk', group: [1, 3], walk: 0.9, run: 9, shy: 20, eats: 'browse', wades: 1, regions: ['SA', 'AS'],
    suits: (h) => land(h) * h.trees * smoothstep(0.78, 0.88, h.t) * smoothstep(0.6, 0.72, h.m) * 0.8,
    look: quad({ h: 1, len: 1.5, deep: 0.34, wide: 0.27, hip: 1.05, neck: 0.36, up: 0.25, neckR: 0.22, head: 0.5, headR: 0.15, snout: 0.45, leg: 0.075, tail: 0.07, ear: 0.12, mane: 0x2a221e, back: 0x4a3a30, belly: 0x54443a, headC: 0x4e3e34, legs: 0x3c3029 }) },
  { name: 'Capybara', gait: 'walk', voice: 'Capybara', group: [5, 12], walk: 0.8, run: 8, zoom: 1.3, shy: 9, eats: 'graze', wades: 0.45, regions: ['SA'],
    suits: (h) => flat(h) * Math.max(h.lake, smoothstep(0.82, 0.92, h.m) * 0.5) * smoothstep(0.66, 0.76, h.t) * 2.2,
    look: quad({ paw: true, h: 0.55, len: 0.95, deep: 0.23, wide: 0.19, neck: 0.16, up: 0.4, neckR: 0.15, head: 0.32, headR: 0.12, snout: 0.95, leg: 0.045, tail: 0.02, ear: 0.045, back: 0x8a6238, belly: 0xa07c52, headC: 0x86603a, legs: 0x5c4228 }) },
  { name: 'Crocodile', gait: 'walk', voice: 'Crocodile', group: [1, 4], walk: 0.4, run: 3, shy: 0, eats: 'meat', wades: 0.3,
    suits: (h) => flat(h) * Math.max(h.lake * 0.8, smoothstep(0.86, 0.92, h.m)) * smoothstep(0.68, 0.76, h.t) * 0.9,
    look: quad({ paw: true, h: 0.34, len: 1.7, deep: 0.17, wide: 0.27, neck: 0.25, up: 0, neckR: 0.16, head: 0.7, headR: 0.15, snout: 0.45, leg: 0.055, tail: 1.9, tailR: 0.12, ear: 0, back: 0x4a5236, belly: 0xb8b088, headC: 0x4e563a, legs: 0x464c34, mane: 0x3a402a }) },
  // ---------------------------------------------------------- sea
  { name: 'Dolphin', gait: 'leap', voice: 'Dolphin', group: [4, 10], walk: 6, run: 9, shy: 0, eats: 'meat',
    suits: (h) => h.sea * smoothstep(0.2, 0.4, h.t) * 1.2,
    look: quad({ plan: 'fish', h: 0.5, len: 2.6, deep: 0.27, wide: 0.24, back: 0x4a5866, belly: 0xe4e6e6, headC: 0x55636f, legs: 0x3e4a56, horn: 0.34, snout: 0.3 }) },
  { name: 'Orca', gait: 'leap', voice: 'Dolphin', group: [2, 6], walk: 4.5, run: 9, shy: 0, eats: 'meat',
    suits: (h) => h.sea * (1 - smoothstep(0.3, 0.55, h.t)) * 0.9,
    look: quad({ plan: 'fish', h: 1, len: 6.4, deep: 0.85, wide: 0.75, back: 0x14161a, belly: 0xf2f2ee, headC: 0x14161a, legs: 0x101216, horn: 1.4, snout: 0.75, face: 0xf4f4f0 }) },
  { name: 'Humpback whale', gait: 'breach', voice: 'Whale', group: [1, 3], walk: 2.4, run: 4, shy: 0, eats: 'meat',
    suits: (h) => h.sea * (1 - h.coast) * 0.7,
    look: quad({ plan: 'fish', h: 2, len: 13.5, deep: 1.7, wide: 1.6, back: 0x2c333a, belly: 0xb8bcb8, headC: 0x2c333a, legs: 0xd0d4d2, horn: 0.5, snout: 0.8, tail: 1 }) },
];

/** What else the choice depends on: the place on the real Earth, if any. */
export interface Where { lat: number; region: Region }

/** Pick a species for a place, like chooseBird. -1 = none. */
export function chooseAnimal(h: Habitat, where: Where | null, present: ArrayLike<number>, r: number): number {
  // The high plains of tropical Africa are as mild as Europe in summer, but have no winter: still savanna.
  if (where?.region === 'AF' && Math.abs(where.lat) < 28) h = { ...h, t: h.t + 0.12 * band(h.t, 0.55, 0.66, 0.8, 0.9) };
  // The warm grasslands of South America are home to animals that elsewhere keep to jungles and rivers.
  if (where?.region === 'SA' && h.t > 0.6) h = { ...h, m: Math.max(h.m, lerp(h.m, 0.66, smoothstep(0.26, 0.4, h.m))), lake: Math.max(h.lake, 0.25) };
  const w = ANIMALS.map((a, i) => {
    if (where && ((a.regions && !a.regions.includes(where.region)) || (a.lat && !a.lat(where.lat)))) return 0;
    const s = a.suits(h) * (a.gait === 'leap' || a.gait === 'breach' || a.gait === 'haul' ? 1 : h.life ?? 1);
    return s < 0.03 ? 0 : s / (1 + 2.5 * present[i]);
  });
  const total = w.reduce((a, b) => a + b, 0), some = clamp(total * 1.6, 0, 1);
  if (total === 0 || r >= some) return -1;
  let pick = (r / some) * total;
  for (let i = 0; i < w.length; i++) { pick -= w[i]; if (pick < 0) return i; }
  return -1;
}
