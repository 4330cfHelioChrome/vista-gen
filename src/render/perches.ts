import { atmo } from './atmosphere.ts';
import * as THREE from 'three';

/** A place where a bird can sit down. */
export interface Seat {
  /** Names the place, so that no two birds take the same one. */
  key: string;
  /** Write the current position; false when the place is gone (the tree has died). */
  at(out: THREE.Vector3): boolean;
  /** The bird floats / sits in a nest instead of standing. */
  float?: boolean;
  nest?: boolean;
}

/** One tree as it stands in the plant lists of a tile. */
export interface Tree {
  /** Instance matrix, life (birth, death, growth rate, height share) and spots on the crown (model coordinates). */
  m: Float32Array;
  life: Float32Array;
  tops: THREE.Vector3[];
}

/**
 * Where a model's crown can carry a bird: its highest vertex, and the highest one in each of six
 * directions farther out.
 */
export function crownTops(position: { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number }): THREE.Vector3[] {
  const best = new Array<number>(7).fill(-1);
  let R = 0;
  for (let i = 0; i < position.count; i++) R = Math.max(R, Math.hypot(position.getX(i), position.getZ(i)));
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const sector = Math.hypot(x, z) > R * 0.35 ? 1 + Math.floor(((Math.atan2(z, x) / (Math.PI * 2) + 1) % 1) * 6) : 0;
    for (const s of sector ? [0, sector] : [0]) if (best[s] < 0 || y > position.getY(best[s])) best[s] = i;
  }
  const top = position.getY(best[0]);
  return best.filter((i, k) => i >= 0 && position.getY(i) > top * 0.45 && best.indexOf(i) === k).map((i) => new THREE.Vector3(position.getX(i), position.getY(i), position.getZ(i)));
}

/** A spot on a tree. Follows the tree's growth and its sway in the wind, like the vertex shader in vegetation.ts. */
export function treeSeat(t: Tree, top: number, year: () => number, time: () => number): Seat {
  const { m, life } = t, p = t.tops[top];
  return {
    key: `${m[12].toFixed(1)},${m[14].toFixed(1)}/${top}`,
    at(out) {
      const y = year();
      if (y > life[1] || y <= life[0]) return false;
      const g = (1 - Math.exp(-(y - life[0]) * life[2])) ** 1.3 / life[3], ph = m[12] * 0.05 + m[14] * 0.07, s = Math.max(p.y * g - 1, 0) * 0.008 * atmo.uWind.value;
      const a = p.x * g + Math.sin(time() * 1.3 + ph) * s, b = p.y * g, c = p.z * g + Math.cos(time() * 1.07 + ph * 1.3) * s * 0.7;
      out.set(m[0] * a + m[4] * b + m[8] * c + m[12], m[1] * a + m[5] * b + m[9] * c + m[13], m[2] * a + m[6] * b + m[10] * c + m[14]);
      return true;
    },
  };
}
