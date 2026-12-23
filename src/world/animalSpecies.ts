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
 *         cruise - glides just under the surface
 */
export type Gait = 'walk' | 'hop' | 'haul' | 'leap' | 'breach' | 'cruise';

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
  /** Rolls at the surface without real leaps. */
  calm?: boolean;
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
export type Pattern = 'stripes' | 'patches' | 'rosettes' | 'tiger' | 'spots';

/** Body measures in meters. Colors are sRGB hex. */
export interface AnimalLook {
  plan: 'quad' | 'strider' | 'fish' | 'turtle' | 'penguin' | 'seal';
  /** Shoulder height, body length (chest to rump), half depth and half width of the trunk. */
  h: number;
  len: number;
  deep: number;
  wide: number;
  /** Hip height as a share of the shoulder height; hump over the shoulders. */
  hip?: number;
  hump?: number;
  humps?: number;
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
  /** Colors of the ears, of dark patches around the eyes, and of a shell. */
  earC?: number;
  mask?: number;
  shell?: number;
  /** Upright tail fin (fish) instead of flukes; length of the front fins as a share of the body. */
  upTail?: boolean;
  fins?: number;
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

/** Large birds that run instead of flying: `tuft` = wing and tail plumes, `horn` = casque. */
const strider = (o: Partial<AnimalLook>): AnimalLook => quad({ plan: 'strider', ...o });
const savanna = (h: Habitat) => flat(h) * smoothstep(0.77, 0.83, h.t) * band(h.m, 0.18, 0.28, 0.46, 0.56);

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
  { name: 'Emperor penguin', gait: 'haul', voice: 'Penguin', group: [10, 26], walk: 0.45, run: 1, shy: 4, eats: 'meat', wades: 0.3, lat: (a) => a < -60,
    suits: (h) => land(h) * h.coast * (1 - smoothstep(0.06, 0.12, h.t)) * 2.5,
    look: quad({ plan: 'penguin', h: 1.2, back: 0x3a4450, belly: 0xf6f0dc, headC: 0x121316, face: 0xf0b040, legs: 0x1e1c1a }) },
  { name: 'Walrus', gait: 'haul', voice: 'Walrus', group: [4, 12], walk: 0.4, run: 1.1, shy: 0, eats: 'meat', wades: 0.8, lat: (a) => a > 58,
    suits: (h) => land(h) * h.coast * (1 - smoothstep(0.12, 0.2, h.t)) * 1.6,
    look: quad({ plan: 'seal', h: 1, len: 3, deep: 0.52, wide: 0.58, back: 0x8a5c44, belly: 0xa87a5e, headC: 0x8a5c44, legs: 0x5e4034, horns: 'tusks', horn: 0.6 }) },
  { name: 'Arctic hare', gait: 'hop', group: [2, 7], walk: 1.6, run: 14, zoom: 1.7, shy: 18, eats: 'graze', climbs: 0.7, regions: ['NA', 'EU'], lat: (a) => a > 58,
    suits: (h) => flat(h) * (1 - smoothstep(0.1, 0.16, h.t)) * 0.5,
    look: quad({ paw: true, h: 0.3, len: 0.42, deep: 0.11, wide: 0.09, hip: 1.08, neck: 0.07, up: 0.8, neckR: 0.055, head: 0.14, headR: 0.055, leg: 0.022, tail: 0.05, tailR: 0.028, ear: 0.12, back: 0xf0efeb, belly: 0xf8f7f4, headC: 0xf0efeb, legs: 0xe6e4de }) },
  { name: 'Yak', gait: 'walk', voice: 'Bison', group: [4, 12], walk: 0.9, run: 9, shy: 0, eats: 'graze', climbs: 0.8, regions: ['AS'], lat: (a) => a > 26 && a < 41,
    suits: (h) => land(h) * open(h) * smoothstep(0.35, 0.8, h.mountain) * band(h.t, 0.03, 0.07, 0.34, 0.45) * 1.8,
    look: quad({ h: 1.6, len: 1.9, deep: 0.46, wide: 0.34, hip: 0.92, hump: 0.16, neck: 0.45, up: 0, neckR: 0.28, head: 0.55, headR: 0.18, leg: 0.085, tail: 0.6, tailR: 0.06, tuft: 0x1c1613, ear: 0.13, horns: 'bovine', horn: 0.75, shaggy: 0.42, back: 0x33261e, belly: 0x1e1714, headC: 0x2e231c, face: 0x8a8078, legs: 0x241b17 }) },
  { name: 'Snow leopard', gait: 'walk', voice: 'Jaguar', group: [1, 1], walk: 1.2, run: 14, shy: 12, eats: 'meat', climbs: 1.4, zoom: 1.15, regions: ['AS'], lat: (a) => a > 26,
    suits: (h) => land(h) * up(h) * band(h.t, 0.02, 0.05, 0.36, 0.5) * 0.6,
    look: quad({ paw: true, h: 0.6, len: 1.1, deep: 0.19, wide: 0.15, neck: 0.2, up: 0.35, neckR: 0.13, head: 0.24, headR: 0.115, leg: 0.06, tail: 0.95, tailR: 0.05, ear: 0.045, pattern: 'rosettes', mark: 0x5c5854, back: 0xc4beb2, belly: 0xf2efe8, headC: 0xc8c2b6, face: 0xf0ece4, legs: 0xccc6ba }) },
  { name: 'Mountain goat', gait: 'walk', voice: 'Goat', group: [2, 7], walk: 0.9, run: 8, shy: 14, eats: 'graze', climbs: 1.6, regions: ['NA'], lat: (a) => a > 40,
    suits: (h) => land(h) * up(h) * band(h.t, 0.02, 0.05, 0.3, 0.42) * 1.5,
    look: quad({ h: 0.98, len: 1.15, deep: 0.3, wide: 0.22, hump: 0.08, neck: 0.32, up: 0.45, neckR: 0.17, head: 0.36, headR: 0.1, horns: 'spear', horn: 0.24, shaggy: 0.18, tail: 0.1, back: 0xeeeae0, belly: 0xf4f1ea, headC: 0xeeeae0, legs: 0xe2ddd0 }) },
  { name: 'Chamois', gait: 'walk', voice: 'Goat', group: [3, 9], walk: 1, run: 12, shy: 26, eats: 'graze', climbs: 1.5, regions: ['EU', 'NZ'],
    suits: (h) => land(h) * up(h) * band(h.t, 0.04, 0.09, 0.5, 0.62) * 1.2,
    look: quad({ h: 0.78, len: 0.95, deep: 0.2, wide: 0.15, neck: 0.36, up: 0.8, neckR: 0.1, head: 0.26, headR: 0.08, horns: 'spear', horn: 0.22, leg: 0.036, tail: 0.08, mask: 0x2a1e18, back: 0x7c5638, belly: 0xb89a74, headC: 0xe0ceb0, face: 0xe8dac0, legs: 0x2e221b }) },
  // ---------------------------------------------------------- temperate
  { name: 'Moose', gait: 'walk', voice: 'Moose', group: [1, 2], walk: 1.1, run: 11, shy: 20, eats: 'browse', wades: 1.2, regions: ['NA', 'EU', 'AS'], lat: (a) => a > 42,
    suits: (h) => flat(h) * band(h.t, 0.12, 0.18, 0.36, 0.44) * band(h.m, 0.5, 0.65, 2, 3) * (0.8 + h.lake),
    look: quad({ h: 1.95, len: 1.8, deep: 0.42, wide: 0.3, hip: 0.93, hump: 0.12, neck: 0.65, up: 0.35, neckR: 0.24, head: 0.68, headR: 0.17, snout: 0.85, leg: 0.085, tail: 0.1, ear: 0.24, horns: 'palm', horn: 0.85, back: 0x3c2c20, belly: 0x33261c, headC: 0x46362a, legs: 0x9a8c78 }) },
  { name: 'Red deer', gait: 'walk', voice: 'Elk', group: [3, 8], walk: 1.2, run: 13, shy: 30, eats: 'graze', climbs: 0.7, regions: ['NA', 'EU', 'AS'], lat: (a) => a > 20,
    suits: (h) => land(h) * band(h.t, 0.24, 0.34, 0.58, 0.68) * band(h.m, 0.38, 0.5, 2, 3) * (1 - 0.4 * up(h)),
    look: quad({ h: 1.25, len: 1.35, deep: 0.27, wide: 0.19, neck: 0.65, up: 0.85, neckR: 0.13, head: 0.4, headR: 0.1, horns: 'antlers', horn: 1, back: 0x8a5432, belly: 0xb89a78, headC: 0x7c5236, face: 0x4a382c, legs: 0x5e4230 }) },
  { name: 'Wolf', gait: 'walk', voice: 'Wolf', group: [3, 6], walk: 1.7, run: 13, shy: 16, eats: 'meat', climbs: 0.6, zoom: 1.15, regions: ['NA', 'EU', 'AS'], lat: (a) => a > 20,
    suits: (h) => land(h) * band(h.t, 0.06, 0.12, 0.46, 0.56) * (0.35 + 0.5 * h.night),
    look: quad({ paw: true, h: 0.8, len: 0.95, deep: 0.19, wide: 0.13, neck: 0.3, up: 0.5, neckR: 0.13, head: 0.31, headR: 0.1, snout: 0.42, leg: 0.045, tail: 0.45, tailR: 0.06, ear: 0.1, back: 0x625c54, belly: 0xb8ac9a, headC: 0x746a5e, face: 0x2c2a28, legs: 0x9a8c7a }) },
  { name: 'Brown bear', gait: 'walk', voice: 'Bear', group: [1, 2], walk: 1.2, run: 11, shy: 0, eats: 'graze', wades: 0.8, climbs: 0.6, regions: ['NA', 'EU', 'AS'], lat: (a) => a > 20,
    suits: (h) => land(h) * band(h.t, 0.14, 0.24, 0.48, 0.58) * (0.4 + 0.4 * h.trees + 0.3 * h.lake) * 0.7,
    look: quad({ paw: true, h: 1.15, len: 1.55, deep: 0.42, wide: 0.34, hump: 0.13, neck: 0.36, up: 0.25, neckR: 0.25, head: 0.46, headR: 0.19, snout: 0.45, leg: 0.14, tail: 0.08, ear: 0.1, back: 0x523420, belly: 0x432b1b, headC: 0x64432b, face: 0x2a201a, legs: 0x3a261a }) },
  { name: 'Wild boar', gait: 'walk', voice: 'Boar', group: [3, 8], walk: 1.1, run: 10, shy: 20, eats: 'graze', regions: ['EU', 'AS'],
    suits: (h) => flat(h) * h.trees * band(h.t, 0.42, 0.5, 0.74, 0.84) * 0.8,
    look: quad({ h: 0.8, len: 1.05, deep: 0.27, wide: 0.18, hip: 0.9, neck: 0.2, up: 0, neckR: 0.2, head: 0.45, headR: 0.14, snout: 0.35, leg: 0.045, tail: 0.2, tailR: 0.012, ear: 0.1, mane: 0x2a221c, back: 0x44382e, belly: 0x4e4236, headC: 0x3c3128, face: 0x6a5248, legs: 0x2a2320 }) },
  { name: 'Red fox', gait: 'walk', voice: 'Fox', group: [1, 2], walk: 1.3, run: 11, zoom: 1.5, shy: 24, eats: 'meat', climbs: 0.6, regions: ['NA', 'EU', 'AS'], lat: (a) => a > 20,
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
  { name: 'Ibex', gait: 'walk', voice: 'Goat', group: [3, 8], walk: 1, run: 10, shy: 22, eats: 'graze', climbs: 1.4, regions: ['EU', 'AS', 'AF'], lat: (a) => a > 11,
    suits: (h) => land(h) * up(h) * band(h.t, 0.02, 0.06, 0.85, 1) * 2.2,
    look: quad({ h: 0.9, len: 1.05, deep: 0.24, wide: 0.17, neck: 0.36, up: 0.75, neckR: 0.12, head: 0.3, headR: 0.09, horns: 'ibex', horn: 0.85, back: 0x8a7458, belly: 0xc8b89c, headC: 0x86705a, legs: 0x4a3c30, tail: 0.1 }) },
  { name: 'Bighorn sheep', gait: 'walk', voice: 'Goat', group: [3, 8], walk: 1, run: 10, shy: 22, eats: 'graze', climbs: 1.3, regions: ['NA'],
    suits: (h) => land(h) * up(h) * band(h.t, 0.04, 0.1, 0.8, 0.95) * 1.6,
    look: quad({ h: 0.95, len: 1.15, deep: 0.27, wide: 0.2, neck: 0.32, up: 0.75, neckR: 0.15, head: 0.3, headR: 0.1, horns: 'ram', horn: 0.6, back: 0x86684a, belly: 0xe0d6c4, headC: 0x8c7052, face: 0xe0d6c4, legs: 0x6a5038, tail: 0.08 }) },
  { name: 'Guanaco', gait: 'walk', voice: 'Goat', group: [4, 10], walk: 1.2, run: 13, shy: 26, eats: 'graze', climbs: 0.9, regions: ['SA'],
    suits: (h) => land(h) * open(h) * band(h.t, 0.08, 0.15, 0.6, 0.75) * 1.4,
    look: quad({ h: 1.15, len: 1.2, deep: 0.26, wide: 0.19, neck: 0.8, up: 1.25, neckR: 0.1, head: 0.28, headR: 0.09, leg: 0.045, tail: 0.2, tailR: 0.05, ear: 0.13, back: 0xb8804a, belly: 0xf0e6d4, headC: 0x7c746c, legs: 0xd8bc94 }) },
  { name: 'Saiga', gait: 'walk', group: [8, 20], walk: 1.2, run: 18, shy: 30, eats: 'graze', regions: ['AS'], lat: (a) => a > 40,
    suits: (h) => flat(h) * open(h) * band(h.t, 0.24, 0.32, 0.6, 0.72) * band(h.m, 0.08, 0.14, 0.36, 0.46),
    look: quad({ h: 0.72, len: 0.95, deep: 0.2, wide: 0.15, neck: 0.32, up: 0.35, neckR: 0.09, head: 0.32, headR: 0.09, snout: 1.05, leg: 0.028, horns: 'spear', horn: 0.3, tail: 0.08, back: 0xc49a66, belly: 0xf0e8da, headC: 0xc8a272, face: 0xb09070, legs: 0xc8a478 }) },
  { name: 'Roe deer', gait: 'walk', voice: 'Deer', group: [1, 4], walk: 1.1, run: 13, shy: 32, eats: 'graze', climbs: 0.6, zoom: 1.1, regions: ['EU', 'AS'], lat: (a) => a > 20,
    suits: (h) => flat(h) * band(h.t, 0.26, 0.36, 0.62, 0.72) * band(h.m, 0.36, 0.46, 2, 3) * 0.7,
    look: quad({ h: 0.72, len: 0.9, deep: 0.18, wide: 0.13, hip: 1.06, neck: 0.4, up: 0.95, neckR: 0.075, head: 0.24, headR: 0.07, horns: 'antlers', horn: 0.24, leg: 0.028, tail: 0.03, ear: 0.14, back: 0xa8602c, belly: 0xd8b088, headC: 0x9c6438, face: 0x3a2c24, legs: 0xa87040 }) },
  { name: 'Sika deer', gait: 'walk', voice: 'Elk', group: [3, 9], walk: 1.1, run: 13, shy: 26, eats: 'graze', climbs: 0.6, regions: ['AS'], lat: (a) => a > 10,
    suits: (h) => flat(h) * (0.4 + h.trees) * band(h.t, 0.36, 0.46, 0.74, 0.84) * band(h.m, 0.4, 0.5, 2, 3) * 0.7,
    look: quad({ h: 0.95, len: 1.1, deep: 0.22, wide: 0.16, neck: 0.48, up: 0.9, neckR: 0.095, head: 0.3, headR: 0.08, horns: 'antlers', horn: 0.6, leg: 0.036, tail: 0.14, tailR: 0.03, ear: 0.14, pattern: 'spots', mark: 0xf4e8d4, back: 0xa45c2c, belly: 0xe8d8c0, headC: 0xa06a40, legs: 0xa87a50 }) },
  { name: 'Water deer', gait: 'walk', voice: 'Deer', group: [1, 3], walk: 1, run: 13, shy: 30, eats: 'graze', wades: 0.4, zoom: 1.2, regions: ['AS'], lat: (a) => a > 26 && a < 44,
    suits: (h) => flat(h) * (0.5 + h.lake) * band(h.t, 0.42, 0.5, 0.66, 0.76) * band(h.m, 0.44, 0.52, 2, 3) * 0.7,
    look: quad({ h: 0.52, len: 0.78, deep: 0.16, wide: 0.12, hip: 1.1, neck: 0.28, up: 0.85, neckR: 0.07, head: 0.2, headR: 0.065, leg: 0.024, tail: 0.06, ear: 0.12, back: 0xb0824e, belly: 0xe8dac0, headC: 0xa88458, face: 0x2c2420, legs: 0xa67c50 }) },
  { name: 'Lynx', gait: 'walk', voice: 'Jaguar', group: [1, 1], walk: 1.2, run: 14, shy: 20, eats: 'meat', climbs: 0.8, zoom: 1.2, regions: ['NA', 'EU', 'AS'], lat: (a) => a > 20,
    suits: (h) => land(h) * h.trees * band(h.t, 0.14, 0.22, 0.52, 0.62) * 0.35,
    look: quad({ paw: true, h: 0.65, len: 0.85, deep: 0.16, wide: 0.12, hip: 1.08, neck: 0.18, up: 0.5, neckR: 0.11, head: 0.2, headR: 0.1, leg: 0.05, tail: 0.18, tailR: 0.04, tuft: 0x1c1816, ear: 0.12, pattern: 'spots', mark: 0x5a4030, back: 0xb08a60, belly: 0xf0e6d6, headC: 0xb89268, face: 0xf2eadc, legs: 0xc0a078 }) },
  { name: 'Raccoon', gait: 'walk', group: [1, 4], walk: 0.9, run: 6, zoom: 1.7, shy: 12, eats: 'graze', wades: 0.3, regions: ['NA'],
    suits: (h) => flat(h) * (0.3 + 0.7 * h.trees) * band(h.t, 0.34, 0.44, 0.8, 0.9) * band(h.m, 0.36, 0.46, 2, 3) * (0.4 + 0.4 * h.night),
    look: quad({ paw: true, h: 0.28, len: 0.48, deep: 0.13, wide: 0.11, hip: 1.12, neck: 0.1, up: 0.2, neckR: 0.08, head: 0.18, headR: 0.075, snout: 0.35, leg: 0.028, tail: 0.3, tailR: 0.05, tuft: 0x2a2624, ear: 0.055, mask: 0x1a1818, back: 0x6c645c, belly: 0x9a9084, headC: 0xb8b0a4, face: 0xe8e2d8, legs: 0x4a4440 }) },
  { name: 'Badger', gait: 'walk', voice: 'Boar', group: [1, 3], walk: 0.8, run: 6, zoom: 1.6, shy: 14, eats: 'graze', regions: ['EU', 'AS'], lat: (a) => a > 20,
    suits: (h) => flat(h) * (0.4 + 0.6 * h.trees) * band(h.t, 0.3, 0.38, 0.66, 0.76) * band(h.m, 0.36, 0.46, 2, 3) * (0.3 + 0.4 * h.night),
    look: quad({ paw: true, h: 0.3, len: 0.6, deep: 0.14, wide: 0.14, neck: 0.1, up: 0, neckR: 0.09, head: 0.2, headR: 0.075, snout: 0.35, leg: 0.036, tail: 0.15, tailR: 0.035, ear: 0.04, mask: 0x161414, back: 0x86827c, belly: 0x26221f, headC: 0xf0ede6, face: 0xf0ede6, legs: 0x1c1918 }) },
  { name: 'Black bear', gait: 'walk', voice: 'Bear', group: [1, 2], walk: 1.1, run: 11, shy: 8, eats: 'graze', wades: 0.7, climbs: 0.8, regions: ['NA', 'AS'],
    suits: (h) => land(h) * h.trees * band(h.t, 0.26, 0.36, 0.72, 0.82) * band(h.m, 0.44, 0.54, 2, 3) * 0.5,
    look: quad({ paw: true, h: 0.9, len: 1.3, deep: 0.33, wide: 0.27, hip: 1.05, neck: 0.3, up: 0.3, neckR: 0.19, head: 0.38, headR: 0.15, snout: 0.45, leg: 0.105, tail: 0.07, ear: 0.1, back: 0x1c1a1a, belly: 0x181616, headC: 0x201d1c, face: 0x8a6a4a, legs: 0x171515 }) },
  { name: 'Puma', gait: 'walk', voice: 'Jaguar', group: [1, 1], walk: 1.3, run: 15, shy: 10, eats: 'meat', climbs: 1.2, regions: ['NA', 'SA'],
    suits: (h) => land(h) * band(h.t, 0.16, 0.26, 0.86, 0.96) * (0.25 + 0.4 * h.mountain),
    look: quad({ paw: true, h: 0.7, len: 1.2, deep: 0.2, wide: 0.15, hip: 1.05, neck: 0.24, up: 0.45, neckR: 0.12, head: 0.24, headR: 0.11, leg: 0.056, tail: 0.75, tailR: 0.032, ear: 0.075, back: 0xb08458, belly: 0xe8d8c0, headC: 0xb48a5e, face: 0xf0e8dc, legs: 0xb48e64 }) },
  { name: 'Coyote', gait: 'walk', voice: 'Coyote', group: [1, 4], walk: 1.5, run: 15, zoom: 1.25, shy: 22, eats: 'meat', regions: ['NA'],
    suits: (h) => flat(h) * (0.4 + 0.6 * open(h)) * band(h.t, 0.24, 0.34, 0.9, 1) * 0.5,
    look: quad({ paw: true, h: 0.58, len: 0.75, deep: 0.14, wide: 0.1, neck: 0.24, up: 0.55, neckR: 0.09, head: 0.26, headR: 0.075, snout: 0.35, leg: 0.032, tail: 0.38, tailR: 0.05, ear: 0.11, back: 0x8c7a62, belly: 0xd8ccb8, headC: 0xa08466, face: 0xd8ccb8, legs: 0xa8845c }) },
  { name: 'Giant panda', gait: 'walk', group: [1, 3], walk: 0.8, run: 6, shy: 0, eats: 'graze', climbs: 0.9, regions: ['AS'], lat: (a) => a > 24 && a < 38,
    suits: (h) => land(h) * h.trees * band(h.t, 0.36, 0.46, 0.68, 0.78) * smoothstep(0.62, 0.74, h.m) * (0.5 + h.mountain),
    look: quad({ paw: true, h: 0.85, len: 1.25, deep: 0.38, wide: 0.32, hip: 0.98, neck: 0.26, up: 0.35, neckR: 0.22, head: 0.38, headR: 0.19, snout: 0.5, leg: 0.125, tail: 0.1, ear: 0.12, earC: 0x141312, mask: 0x141312, back: 0xf0ece2, belly: 0xf0ece2, headC: 0xf4f0e8, face: 0xf0ece4, legs: 0x171514 }) },
  { name: 'Beaver', gait: 'walk', group: [1, 4], walk: 0.6, run: 3, zoom: 1.6, shy: 12, eats: 'graze', wades: 0.35, regions: ['NA', 'EU'],
    suits: (h) => flat(h) * h.lake * h.trees * band(h.t, 0.16, 0.26, 0.6, 0.7) * 1.8,
    look: quad({ paw: true, h: 0.32, len: 0.62, deep: 0.17, wide: 0.15, hip: 1.05, neck: 0.08, up: 0.2, neckR: 0.12, head: 0.19, headR: 0.09, snout: 0.75, leg: 0.034, tail: 0.34, tailR: 0.075, tuft: 0x2c2624, ear: 0.03, back: 0x5e3c24, belly: 0x7a5638, headC: 0x64422a, legs: 0x3a2a20 }) },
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
  { name: 'Bactrian camel', gait: 'walk', voice: 'Camel', group: [2, 7], walk: 1.2, run: 10, shy: 0, eats: 'browse', regions: ['AS'], lat: (a) => a > 34,
    suits: (h) => flat(h) * open(h) * band(h.t, 0.16, 0.24, 0.6, 0.72) * (1 - smoothstep(0.16, 0.26, h.m)) * 1.4,
    look: quad({ h: 1.75, len: 1.7, deep: 0.4, wide: 0.29, hump: 0.42, humps: 2, neck: 1, up: 0.5, neckR: 0.16, head: 0.46, headR: 0.13, snout: 0.75, leg: 0.085, tail: 0.45, tailR: 0.025, ear: 0.08, shaggy: 0.12, back: 0x7e5434, belly: 0x5e3e28, headC: 0x86603e, legs: 0x7a5438 }) },
  { name: 'Onager', gait: 'walk', voice: 'Donkey', group: [4, 10], walk: 1.3, run: 17, shy: 28, eats: 'graze', regions: ['AS'],
    suits: (h) => flat(h) * open(h) * band(h.t, 0.28, 0.38, 0.86, 0.94) * band(h.m, 0.05, 0.1, 0.26, 0.36),
    look: quad({ h: 1.2, len: 1.3, deep: 0.28, wide: 0.2, neck: 0.58, up: 0.75, neckR: 0.14, head: 0.5, headR: 0.12, leg: 0.048, tail: 0.45, tailR: 0.025, tuft: 0x2a201a, ear: 0.24, mane: 0x33261e, back: 0xc09460, belly: 0xf0e6d4, headC: 0xb88c5c, face: 0xf0e6d4, legs: 0xe4d4ba }) },
  { name: 'Jackal', gait: 'walk', voice: 'Coyote', group: [1, 3], walk: 1.4, run: 14, zoom: 1.4, shy: 18, eats: 'meat', regions: ['AF', 'AS', 'EU'],
    suits: (h) => flat(h) * (0.4 + 0.6 * open(h)) * band(h.t, 0.62, 0.72, 2, 3) * band(h.m, 0.08, 0.16, 0.6, 0.7) * 0.35,
    look: quad({ paw: true, h: 0.42, len: 0.6, deep: 0.11, wide: 0.08, neck: 0.18, up: 0.6, neckR: 0.065, head: 0.2, headR: 0.06, snout: 0.35, leg: 0.024, tail: 0.3, tailR: 0.045, tuft: 0x1e1a18, ear: 0.1, back: 0x5a5048, belly: 0xe0c8a0, headC: 0xb8824c, legs: 0xc08a52 }) },
  { name: 'Spotted hyena', gait: 'walk', voice: 'Hyena', group: [2, 6], walk: 1.4, run: 14, shy: 0, eats: 'meat', regions: ['AF'],
    suits: (h) => savanna(h) * (0.3 + 0.4 * h.night),
    look: quad({ paw: true, h: 0.85, len: 1.1, deep: 0.23, wide: 0.17, hip: 0.82, neck: 0.36, up: 0.35, neckR: 0.15, head: 0.29, headR: 0.12, snout: 0.6, leg: 0.052, tail: 0.28, tailR: 0.03, tuft: 0x221c18, ear: 0.1, mane: 0x6a5842, pattern: 'spots', mark: 0x33271e, back: 0xa88e68, belly: 0xc4ae8a, headC: 0x98805e, face: 0x322a24, legs: 0x9a8260 }) },
  { name: 'Cheetah', gait: 'walk', voice: 'Cheetah', group: [1, 3], walk: 1.4, run: 26, shy: 14, eats: 'meat', regions: ['AF', 'AS'],
    suits: (h) => flat(h) * open(h) * smoothstep(0.76, 0.84, h.t) * band(h.m, 0.14, 0.22, 0.44, 0.52) * 0.4,
    look: quad({ paw: true, h: 0.82, len: 1.2, deep: 0.18, wide: 0.12, neck: 0.28, up: 0.55, neckR: 0.1, head: 0.21, headR: 0.095, snout: 0.55, leg: 0.045, tail: 0.72, tailR: 0.028, tuft: 0x1c1613, ear: 0.05, pattern: 'spots', mark: 0x1a1512, back: 0xd4a458, belly: 0xf6eedd, headC: 0xd4a65e, face: 0xf4ead6, legs: 0xdab272 }) },
  { name: 'Leopard', gait: 'walk', voice: 'Jaguar', group: [1, 1], walk: 1.2, run: 14, shy: 0, eats: 'meat', climbs: 0.9, regions: ['AF', 'AS'],
    suits: (h) => land(h) * (0.3 + 0.7 * h.trees) * smoothstep(0.66, 0.78, h.t) * smoothstep(0.24, 0.34, h.m) * 0.4,
    look: quad({ paw: true, h: 0.68, len: 1.15, deep: 0.19, wide: 0.145, neck: 0.22, up: 0.4, neckR: 0.12, head: 0.26, headR: 0.115, leg: 0.055, tail: 0.85, tailR: 0.03, ear: 0.06, pattern: 'rosettes', mark: 0x1a1512, back: 0xd0a050, belly: 0xf4ecda, headC: 0xd0a45a, face: 0xf2e8d4, legs: 0xd6ae68 }) },
  { name: 'Wildebeest', gait: 'walk', voice: 'Gnu', group: [9, 22], walk: 1.2, run: 16, shy: 24, eats: 'graze', regions: ['AF'],
    suits: (h) => savanna(h) * open(h) * 1.3,
    look: quad({ h: 1.35, len: 1.45, deep: 0.33, wide: 0.22, hip: 0.86, neck: 0.5, up: 0.25, neckR: 0.17, head: 0.56, headR: 0.13, snout: 0.8, leg: 0.05, tail: 0.65, tailR: 0.05, tuft: 0x181412, ear: 0.14, horns: 'bovine', horn: 0.6, mane: 0x1c1714, back: 0x5a5450, belly: 0x4a4440, headC: 0x2a2422, legs: 0x5e4c3e }) },
  { name: 'African buffalo', gait: 'walk', voice: 'Bison', group: [5, 14], walk: 1, run: 14, shy: 0, eats: 'graze', wades: 0.8, regions: ['AF'],
    suits: (h) => flat(h) * smoothstep(0.78, 0.84, h.t) * band(h.m, 0.28, 0.36, 0.7, 0.8) * 0.8,
    look: quad({ h: 1.55, len: 2, deep: 0.48, wide: 0.38, neck: 0.42, up: 0.1, neckR: 0.29, head: 0.58, headR: 0.2, snout: 0.8, leg: 0.095, tail: 0.7, tailR: 0.025, tuft: 0x14110f, ear: 0.2, horns: 'bovine', horn: 0.85, back: 0x2e2825, belly: 0x26211e, headC: 0x2a2522, legs: 0x221d1a }) },
  { name: 'Impala', gait: 'walk', voice: 'Deer', group: [7, 18], walk: 1.1, run: 17, shy: 30, eats: 'graze', regions: ['AF'],
    suits: (h) => savanna(h) * 0.9,
    look: quad({ h: 0.9, len: 1, deep: 0.2, wide: 0.145, neck: 0.46, up: 0.95, neckR: 0.075, head: 0.28, headR: 0.072, leg: 0.03, horns: 'spear', horn: 0.6, tail: 0.25, tailR: 0.02, tuft: 0x1c1613, ear: 0.15, back: 0xa85a28, belly: 0xf2e8da, headC: 0xb0683a, legs: 0xc08656 }) },
  { name: 'Warthog', gait: 'walk', voice: 'Boar', group: [2, 6], walk: 1, run: 13, shy: 20, eats: 'graze', regions: ['AF'], zoom: 1.1,
    suits: (h) => savanna(h) * 0.6,
    look: quad({ h: 0.7, len: 1, deep: 0.22, wide: 0.17, neck: 0.18, up: 0, neckR: 0.16, head: 0.46, headR: 0.13, snout: 0.7, leg: 0.04, tail: 0.32, tailR: 0.012, tuft: 0x2a2420, ear: 0.1, horns: 'tusks', horn: 0.26, back: 0x5a463a, belly: 0x7a6656, headC: 0x5e4c42, legs: 0x4c3e36 }) },
  { name: 'Fennec fox', gait: 'walk', voice: 'Fox', group: [1, 3], walk: 1.1, run: 9, zoom: 2.1, shy: 20, eats: 'meat', regions: ['AF'], lat: (a) => a > 14,
    suits: (h) => flat(h) * smoothstep(0.7, 0.8, h.t) * (1 - smoothstep(0.1, 0.18, h.m)) * 0.5,
    look: quad({ paw: true, h: 0.21, len: 0.3, deep: 0.065, wide: 0.05, neck: 0.09, up: 0.7, neckR: 0.042, head: 0.12, headR: 0.045, snout: 0.3, leg: 0.014, tail: 0.23, tailR: 0.046, tuft: 0x3a2c22, ear: 0.14, back: 0xe0c494, belly: 0xf8f0e0, headC: 0xe6cca0, face: 0xf8f0e2, legs: 0xeedcb8 }) },
  { name: 'Ostrich', gait: 'walk', voice: 'Ostrich', group: [2, 7], walk: 1.4, run: 19, shy: 22, eats: 'graze', regions: ['AF'],
    suits: (h) => flat(h) * open(h) * smoothstep(0.76, 0.83, h.t) * band(h.m, 0.06, 0.13, 0.42, 0.52) * 0.8,
    look: strider({ h: 1.45, len: 1.1, deep: 0.33, wide: 0.3, neck: 1.1, up: 1.35, neckR: 0.05, head: 0.24, headR: 0.06, leg: 0.05, tail: 0.32, back: 0x1c1a1a, belly: 0x242020, headC: 0xd0a890, legs: 0xd0a48c, tuft: 0xf0ece4, face: 0xb08a6a }) },
  { name: 'Emu', gait: 'walk', voice: 'Emu', group: [2, 7], walk: 1.3, run: 13, shy: 18, eats: 'graze', regions: ['AU'],
    suits: (h) => flat(h) * (0.3 + 0.7 * open(h)) * band(h.t, 0.46, 0.58, 2, 3) * band(h.m, 0.05, 0.1, 0.6, 0.7),
    look: strider({ h: 1.15, len: 0.95, deep: 0.3, wide: 0.25, neck: 0.7, up: 1.25, neckR: 0.055, head: 0.2, headR: 0.055, leg: 0.036, tail: 0.2, back: 0x5c4a3a, belly: 0x6e5a46, headC: 0x3e4a5a, legs: 0x4a4038, tuft: 0x4a3a2e, face: 0x2c2826 }) },
  { name: 'Rhea', gait: 'walk', voice: 'Ostrich', group: [3, 9], walk: 1.3, run: 15, shy: 24, eats: 'graze', regions: ['SA'],
    suits: (h) => flat(h) * open(h) * band(h.t, 0.4, 0.5, 2, 3) * band(h.m, 0.12, 0.2, 0.72, 0.82) * 1.1,
    look: strider({ h: 1, len: 0.85, deep: 0.26, wide: 0.23, neck: 0.65, up: 1.25, neckR: 0.045, head: 0.19, headR: 0.05, leg: 0.034, tail: 0.14, back: 0x8a8076, belly: 0xd0c8bc, headC: 0xa89c8e, legs: 0x9a8e7a, tuft: 0x9a9086, face: 0x6a6052 }) },
  { name: 'Dingo', gait: 'walk', voice: 'Wolf', group: [1, 4], walk: 1.4, run: 14, zoom: 1.2, shy: 14, eats: 'meat', regions: ['AU'],
    suits: (h) => flat(h) * smoothstep(0.52, 0.64, h.t) * 0.4,
    look: quad({ paw: true, h: 0.58, len: 0.75, deep: 0.15, wide: 0.11, neck: 0.25, up: 0.6, neckR: 0.09, head: 0.25, headR: 0.08, snout: 0.42, leg: 0.034, tail: 0.33, tailR: 0.046, tuft: 0xf0e2ca, ear: 0.095, back: 0xc4803e, belly: 0xf0e2ca, headC: 0xc88a4a, face: 0xeedcc0, legs: 0xe0c090 }) },
  { name: 'Wombat', gait: 'walk', group: [1, 3], walk: 0.6, run: 8, zoom: 1.6, shy: 9, eats: 'graze', regions: ['AU'], lat: (a) => a < -26,
    suits: (h) => flat(h) * band(h.t, 0.36, 0.46, 0.74, 0.82) * band(h.m, 0.34, 0.42, 2, 3) * 0.7,
    look: quad({ paw: true, h: 0.36, len: 0.7, deep: 0.19, wide: 0.17, neck: 0.08, up: 0.1, neckR: 0.14, head: 0.24, headR: 0.115, snout: 0.75, leg: 0.05, tail: 0.02, ear: 0.055, back: 0x6e5a48, belly: 0x7a6654, headC: 0x725e4c, legs: 0x5a4a3c }) },
  { name: 'Armadillo', gait: 'walk', group: [1, 2], walk: 0.6, run: 5, zoom: 2, shy: 10, eats: 'graze', regions: ['NA', 'SA'], lat: (a) => Math.abs(a) < 38,
    suits: (h) => flat(h) * smoothstep(0.62, 0.74, h.t) * smoothstep(0.14, 0.24, h.m) * 0.3,
    look: quad({ paw: true, h: 0.2, len: 0.36, deep: 0.075, wide: 0.075, neck: 0.06, up: -0.1, neckR: 0.045, head: 0.13, headR: 0.04, snout: 0.35, leg: 0.02, tail: 0.28, tailR: 0.02, ear: 0.055, shell: 0x8c8070, back: 0xa08e7a, belly: 0xc0ac94, headC: 0x94846e, legs: 0x8a7a68 }) },
  { name: 'Giant anteater', gait: 'walk', group: [1, 2], walk: 0.9, run: 7, shy: 10, eats: 'graze', regions: ['SA'],
    suits: (h) => flat(h) * smoothstep(0.7, 0.8, h.t) * smoothstep(0.26, 0.4, h.m) * 0.45,
    look: quad({ paw: true, h: 0.65, len: 1.1, deep: 0.21, wide: 0.15, hip: 0.95, neck: 0.22, up: 0, neckR: 0.12, head: 0.5, headR: 0.085, snout: 0.35, leg: 0.056, tail: 0.95, tailR: 0.14, tuft: 0x2c2622, ear: 0.04, mane: 0x2a2420, back: 0x4a423a, belly: 0x2c2622, headC: 0x7a6e62, legs: 0xb8aa96 }) },
  { name: 'Giant tortoise', gait: 'walk', group: [2, 6], walk: 0.12, run: 0.2, shy: 0, eats: 'graze', regions: ['AF', 'SA', 'AS'], lat: (a) => Math.abs(a) < 26,
    suits: (h) => flat(h) * smoothstep(0.78, 0.86, h.t) * band(h.m, 0.12, 0.2, 0.6, 0.72) * 0.3,
    look: quad({ paw: true, h: 0.5, len: 0.95, deep: 0.17, wide: 0.27, neck: 0.32, up: 0.65, neckR: 0.065, head: 0.18, headR: 0.065, snout: 0.75, leg: 0.085, tail: 0.1, ear: 0, shell: 0x4a4236, back: 0x5c564a, belly: 0x6a6456, headC: 0x625c4e, legs: 0x565044 }) },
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
  { name: 'Gorilla', gait: 'walk', voice: 'Gorilla', group: [3, 7], walk: 0.8, run: 8, shy: 0, eats: 'graze', climbs: 0.9, regions: ['AF'], lat: (a) => Math.abs(a) < 8,
    suits: (h) => land(h) * h.trees * smoothstep(0.62, 0.74, h.t) * smoothstep(0.58, 0.7, h.m) * 0.8,
    look: quad({ paw: true, h: 1.2, len: 0.95, deep: 0.34, wide: 0.34, hip: 0.74, neck: 0.22, up: 0.6, neckR: 0.2, head: 0.3, headR: 0.17, snout: 0.65, leg: 0.1, tail: 0, ear: 0.04, back: 0x2a2828, belly: 0x1c1b1b, headC: 0x1c1b1b, face: 0x141313, legs: 0x1a1919 }) },
  { name: 'Orangutan', gait: 'walk', group: [1, 2], walk: 0.6, run: 4, shy: 0, eats: 'graze', climbs: 0.9, regions: ['AS'], lat: (a) => Math.abs(a) < 8,
    suits: (h) => land(h) * h.trees * smoothstep(0.68, 0.76, h.t) * smoothstep(0.62, 0.74, h.m) * 0.6,
    look: quad({ paw: true, h: 0.95, len: 0.72, deep: 0.26, wide: 0.25, hip: 0.7, neck: 0.16, up: 0.7, neckR: 0.15, head: 0.26, headR: 0.14, snout: 0.75, leg: 0.065, tail: 0, ear: 0.03, shaggy: 0.16, back: 0x9a4a1c, belly: 0x82401c, headC: 0x964a20, face: 0x4e3a30, legs: 0x924618 }) },
  { name: 'Water buffalo', gait: 'walk', voice: 'Bison', group: [3, 9], walk: 0.9, run: 11, shy: 0, eats: 'graze', wades: 1, regions: ['AS'], lat: (a) => a < 30,
    suits: (h) => flat(h) * (0.35 + h.lake) * smoothstep(0.7, 0.8, h.t) * smoothstep(0.4, 0.5, h.m),
    look: quad({ h: 1.6, len: 2.1, deep: 0.48, wide: 0.38, neck: 0.5, up: 0.15, neckR: 0.25, head: 0.62, headR: 0.18, snout: 0.8, leg: 0.09, tail: 0.75, tailR: 0.025, tuft: 0x1a1816, ear: 0.2, horns: 'bovine', horn: 1.15, back: 0x4a4644, belly: 0x54504c, headC: 0x464240, legs: 0x6a645e }) },
  { name: 'Peccary', gait: 'walk', voice: 'Boar', group: [4, 12], walk: 1, run: 9, zoom: 1.3, shy: 18, eats: 'graze', regions: ['SA', 'NA'], lat: (a) => a < 34,
    suits: (h) => flat(h) * (0.3 + 0.7 * h.trees) * smoothstep(0.7, 0.8, h.t) * smoothstep(0.2, 0.32, h.m) * 0.7,
    look: quad({ h: 0.5, len: 0.75, deep: 0.18, wide: 0.13, neck: 0.12, up: 0, neckR: 0.14, head: 0.3, headR: 0.1, snout: 0.4, leg: 0.028, tail: 0.02, ear: 0.06, back: 0x4a423c, belly: 0x5a524a, headC: 0x504840, face: 0x6e5e54, legs: 0x342e2a }) },
  { name: 'Cassowary', gait: 'walk', voice: 'Emu', group: [1, 2], walk: 1.1, run: 12, shy: 0, eats: 'graze', regions: ['AU'], lat: (a) => a > -20,
    suits: (h) => flat(h) * h.trees * smoothstep(0.72, 0.82, h.t) * smoothstep(0.5, 0.62, h.m) * 1.2,
    look: strider({ h: 1.1, len: 0.95, deep: 0.33, wide: 0.29, neck: 0.55, up: 1.1, neckR: 0.055, head: 0.22, headR: 0.06, leg: 0.05, tail: 0.18, back: 0x161416, belly: 0x1a1718, headC: 0x2464b0, legs: 0x9a9078, tuft: 0x141214, horn: 0.16, face: 0x4a4238 }) },
  { name: 'Kiwi', gait: 'walk', voice: 'Kiwi', group: [1, 2], walk: 0.6, run: 4, zoom: 1.9, shy: 9, eats: 'graze', regions: ['NZ'],
    suits: (h) => flat(h) * h.trees * band(h.t, 0.28, 0.38, 0.72, 0.8) * smoothstep(0.5, 0.6, h.m) * (0.15 + 0.6 * h.night),
    look: strider({ h: 0.32, len: 0.36, deep: 0.115, wide: 0.105, neck: 0.1, up: 0.7, neckR: 0.045, head: 0.21, headR: 0.036, leg: 0.016, tail: 0, back: 0x6a4e36, belly: 0x846a50, headC: 0x74583e, legs: 0x9a8670, tuft: 0x6a4e36, face: 0xd8c8b0 }) },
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
  { name: 'Beluga', gait: 'leap', voice: 'Dolphin', group: [4, 10], walk: 2.5, run: 5, shy: 0, eats: 'meat', calm: true, lat: (a) => a > 48,
    suits: (h) => h.sea * (1 - smoothstep(0.14, 0.26, h.t)) * 1.2,
    look: quad({ plan: 'fish', h: 0.7, len: 4.2, deep: 0.5, wide: 0.46, back: 0xe8eaea, belly: 0xf6f6f4, headC: 0xe8eaea, legs: 0xdcdede, horn: 0, snout: 0.8 }) },
  { name: 'Narwhal', gait: 'leap', voice: 'Clicks', group: [3, 9], walk: 2.2, run: 5, shy: 0, eats: 'meat', calm: true, lat: (a) => a > 62,
    suits: (h) => h.sea * (1 - smoothstep(0.08, 0.16, h.t)) * 1.2,
    look: quad({ plan: 'fish', h: 0.7, len: 4.4, deep: 0.52, wide: 0.48, back: 0x6a7076, belly: 0xe2e2dc, headC: 0x5a6066, legs: 0x4a5056, horn: 0, snout: 0.8, horns: 'spear', pattern: 'spots', mark: 0x30363c }) },
  { name: 'Blue whale', gait: 'breach', voice: 'Deep whale', group: [1, 2], walk: 3, run: 6, shy: 0, eats: 'meat',
    suits: (h) => h.sea * (1 - h.coast) * 0.35,
    look: quad({ plan: 'fish', h: 2.4, len: 25, deep: 2, wide: 2, back: 0x5a7688, belly: 0x8aa0ac, headC: 0x5a7688, legs: 0x50697a, horn: 0.45, snout: 0.7, tail: 0.95, fins: 0.13 }) },
  { name: 'Sperm whale', gait: 'breach', voice: 'Clicks', group: [2, 6], walk: 2, run: 5, shy: 0, eats: 'meat',
    suits: (h) => h.sea * (1 - h.coast) * smoothstep(0.1, 0.24, h.t) * 0.5,
    look: quad({ plan: 'fish', h: 2, len: 14.5, deep: 1.55, wide: 1.35, back: 0x3e3c3e, belly: 0x565256, headC: 0x3e3c3e, legs: 0x343234, horn: 0.35, snout: 1, tail: 0.95, fins: 0.09 }) },
  { name: 'White shark', gait: 'cruise', group: [1, 2], walk: 2, run: 8, shy: 0, eats: 'meat',
    suits: (h) => h.sea * band(h.t, 0.28, 0.42, 0.9, 1) * 0.4,
    look: quad({ plan: 'fish', h: 0.8, len: 4.6, deep: 0.52, wide: 0.45, back: 0x5a6468, belly: 0xf0f0ec, headC: 0x5a6468, legs: 0x4e585c, horn: 0.55, snout: 0.6, upTail: true }) },
  { name: 'Sea turtle', gait: 'cruise', group: [1, 4], walk: 0.8, run: 2, zoom: 1.4, shy: 0, eats: 'graze',
    suits: (h) => h.sea * smoothstep(0.55, 0.7, h.t) * (0.3 + h.coast) * 0.8,
    look: quad({ plan: 'turtle', h: 0.3, len: 1.1, deep: 0.19, wide: 0.44, head: 0.2, headR: 0.09, back: 0x5a5a34, belly: 0xe0d4a0, headC: 0x6e6c48, legs: 0x5e6242, pattern: 'patches', mark: 0x6a4a24 }) },
];

/** What else the choice depends on: the place on the real Earth, if any. */
export interface Where { lat: number; region: Region }

/** Pick a species for a place, like chooseBird. -1 = none. */
export const SWIMS: ReadonlySet<Gait> = new Set<Gait>(['leap', 'breach', 'cruise']);

export function chooseAnimal(h: Habitat, where: Where | null, present: ArrayLike<number>, r: number): number {
  // High ground in the tropics is as mild as a European summer, but has no winter: still savanna or jungle.
  if (where && Math.abs(where.lat) < (where.region === 'AF' ? 28 : 12)) h = { ...h, t: h.t + 0.12 * band(h.t, 0.55, 0.66, 0.8, 0.9) };
  // The warm grasslands of South America are home to animals that elsewhere keep to jungles and rivers.
  if (where?.region === 'SA' && h.t > 0.6) h = { ...h, m: Math.max(h.m, lerp(h.m, 0.66, smoothstep(0.26, 0.4, h.m))), lake: Math.max(h.lake, 0.25) };
  const w = ANIMALS.map((a, i) => {
    if (where && ((a.regions && !a.regions.includes(where.region)) || (a.lat && !a.lat(where.lat)))) return 0;
    const s = a.suits(h) * (SWIMS.has(a.gait) || a.gait === 'haul' ? 1 : h.life ?? 1);
    return s < 0.03 ? 0 : s / (1 + 2.5 * present[i]);
  });
  const total = w.reduce((a, b) => a + b, 0), some = clamp(total * 1.6, 0, 1);
  if (total === 0 || r >= some) return -1;
  let pick = (r / some) * total;
  for (let i = 0; i < w.length; i++) { pick -= w[i]; if (pick < 0) return i; }
  return -1;
}
