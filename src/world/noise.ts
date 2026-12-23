import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';

/** Deterministic 32-bit PRNG (mulberry32). Same seed -> same sequence on every machine. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hash any seed string to a 32-bit integer (FNV-1a). Numeric strings map to themselves. */
export function hashSeed(seed: string): number {
  const trimmed = seed.trim();
  if (/^-?\d+$/.test(trimmed)) return Number(BigInt.asUintN(32, BigInt(trimmed)));
  let h = 0x811c9dc5;
  for (let i = 0; i < trimmed.length; i++) {
    h ^= trimmed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Cheap integer hash -> [0,1). Used for per-cell decisions such as tree placement. */
export function hash2(x: number, z: number, seed: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export class Noise {
  private readonly n: NoiseFunction2D;
  constructor(seed: number) {
    this.n = createNoise2D(mulberry32(seed));
  }

  /** Raw simplex noise, range [-1, 1]. */
  at(x: number, z: number): number {
    return this.n(x, z);
  }

  /** Fractal Brownian motion, normalized to roughly [-1, 1]. */
  fbm(x: number, z: number, octaves: number, lacunarity = 2, gain = 0.5): number {
    let sum = 0, amp = 1, freq = 1, norm = 0;
    for (let i = 0; i < octaves; i++) {
      // Rotate each octave a little to hide grid-aligned artifacts.
      const rx = x * freq + i * 17.13, rz = z * freq - i * 31.7;
      sum += this.n(rx, rz) * amp;
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  }

  /** Ridged multifractal, range [0, 1]. Sharp crests -> mountain ridges. */
  ridged(x: number, z: number, octaves: number, lacunarity = 2.05, gain = 0.5): number {
    let sum = 0, amp = 0.5, freq = 1, prev = 1, norm = 0;
    for (let i = 0; i < octaves; i++) {
      let v = 1 - Math.abs(this.n(x * freq + i * 7.7, z * freq - i * 13.1));
      v *= v;
      sum += v * amp * prev;
      norm += amp;
      prev = Math.min(1, v * 2);
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  }
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Cellular (Worley) noise: distance to the nearest jittered feature point.
 * Coordinates are in cell units. Returns the distance (cell units), the owning cell
 * and the feature point position, so callers can give each cell its own properties.
 */
export interface Cell { d: number; cx: number; cz: number; px: number; pz: number }
export function worley(x: number, z: number, seed: number, out: Cell): Cell {
  const ix = Math.floor(x), iz = Math.floor(z);
  out.d = Infinity;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = ix + i, cz = iz + j;
      const px = cx + 0.15 + 0.7 * hash2(cx, cz, seed), pz = cz + 0.15 + 0.7 * hash2(cx, cz, seed + 1);
      const d = (px - x) * (px - x) + (pz - z) * (pz - z); // squared; Math.hypot is many times slower
      if (d < out.d) { out.d = d; out.cx = cx; out.cz = cz; out.px = px; out.pz = pz; }
    }
  }
  out.d = Math.sqrt(out.d);
  return out;
}

/** Smooth piecewise curve through (x, y) control points (Catmull-Rom), clamped at the ends. */
export function spline(points: readonly (readonly [number, number])[]): (x: number) => number {
  const n = points.length;
  return (x: number) => {
    if (x <= points[0][0]) return points[0][1];
    if (x >= points[n - 1][0]) return points[n - 1][1];
    let i = 0;
    while (x > points[i + 1][0]) i++;
    const [x1, y1] = points[i], [x2, y2] = points[i + 1];
    const y0 = i > 0 ? points[i - 1][1] : y1, y3 = i + 2 < n ? points[i + 2][1] : y2;
    const t = (x - x1) / (x2 - x1);
    // Catmull-Rom with tangents scaled to segment width keeps it monotone enough for terrain.
    const m1 = (y2 - y0) * 0.5, m2 = (y3 - y1) * 0.5;
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y1 + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * y2 + (t3 - t2) * m2;
  };
}
