import * as THREE from 'three';
import { patchMaterial } from './atmosphere.ts';
import { IMPOSTOR_STRIDE } from '../world/tileBuilder.ts';

/** Neutral shading (darker at the bottom); the crown color comes per instance. */
function shaded(g: THREE.BufferGeometry, y0: number, y1: number): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  const pos = geo.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const k = 0.55 + 0.45 * THREE.MathUtils.clamp((pos.getY(i) - y0) / (y1 - y0), 0, 1);
    col.set([k, k, k], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/**
 * A dozen triangles each: enough for a silhouette at 1.5-7 km. Shapes, for a ~16 m tree:
 * 0 narrow conifer, 1 open conifer, 2 round broadleaf, 3 flat-topped, 4 palm, 5 column, 6 giant conifer.
 */
function shapes(): THREE.BufferGeometry[] {
  const narrow = new THREE.ConeGeometry(2.6, 15, 6, 1, false);
  narrow.translate(0, 9.5, 0);
  const open = new THREE.ConeGeometry(3.6, 12, 6, 1, false);
  open.translate(0, 10, 0);
  const round = new THREE.IcosahedronGeometry(4.6, 0);
  round.scale(1, 0.8, 1);
  round.translate(0, 9, 0);
  const flat = new THREE.IcosahedronGeometry(5.2, 0);
  flat.scale(1, 0.38, 1);
  flat.translate(0, 10, 0);
  const palm = new THREE.IcosahedronGeometry(3.6, 0);
  palm.scale(1, 0.4, 1);
  palm.translate(0, 13, 0);
  const column = new THREE.IcosahedronGeometry(2.4, 0);
  column.scale(1, 2.6, 1);
  column.translate(0, 8.5, 0);
  const giant = new THREE.ConeGeometry(3.2, 26, 6, 1, false);
  giant.translate(0, 20, 0);
  return [shaded(narrow, 2, 17), shaded(open, 4, 16), shaded(round, 5, 13), shaded(flat, 8, 12),
    shaded(palm, 12, 14), shaded(column, 2, 15), shaded(giant, 7, 33)];
}

/**
 * Distant forests: trees are faked with cheap low-poly impostors computed directly
 * from the seed for mid-distance tiles, so forests keep a 3D silhouette far beyond
 * the range where real trees are drawn. Each takes the crown color its species has
 * in that biome (golden aspens, red bog shrubs, dark spruce...).
 */
export class Impostors {
  readonly group = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
  private meshes: THREE.InstancedMesh[] = [];
  private geos = shapes();

  constructor() {
    this.material = patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }), {
      cacheKey: 'vg-impostor',
      weathered: 0.8,
    });
    for (let t = 0; t < this.geos.length; t++) this.meshes.push(this.make(t, 1024));
  }

  private make(t: number, cap: number): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(this.geos[t], this.material, cap);
    m.count = 0;
    m.frustumCulled = false;
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.group.add(m);
    return m;
  }

  rebuild(lists: Float32Array[]): void {
    const S = IMPOSTOR_STRIDE;
    const n = this.geos.length;
    const counts = new Array(n).fill(0);
    for (const l of lists) for (let i = 0; i < l.length; i += S) counts[l[i]]++;
    for (let t = 0; t < n; t++) {
      if (counts[t] > this.meshes[t].instanceMatrix.count) {
        this.group.remove(this.meshes[t]);
        this.meshes[t].dispose();
        this.meshes[t] = this.make(t, THREE.MathUtils.ceilPowerOfTwo(counts[t]));
      }
    }
    const fill = new Array(n).fill(0);
    const mats = this.meshes.map((m) => m.instanceMatrix.array as Float32Array);
    const cols = this.meshes.map((m) => m.instanceColor!.array as Float32Array);
    for (const l of lists) {
      for (let i = 0; i < l.length; i += S) {
        // Uniform scale + translation, written straight into the instance buffers.
        const t = l[i], s = l[i + 4], k = fill[t]++;
        const M = mats[t], o = k * 16;
        M.fill(0, o, o + 16);
        M[o] = s; M[o + 5] = s; M[o + 10] = s;
        M[o + 12] = l[i + 1]; M[o + 13] = l[i + 2] - 1; M[o + 14] = l[i + 3]; M[o + 15] = 1;
        // Crowns seen from afar are darker than their leaves (self-shadowing).
        const C = cols[t], c = k * 3;
        C[c] = l[i + 5] * 0.7; C[c + 1] = l[i + 6] * 0.7; C[c + 2] = l[i + 7] * 0.7;
      }
    }
    for (let t = 0; t < n; t++) {
      const m = this.meshes[t];
      m.count = fill[t];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  get total(): number { return this.meshes.reduce((a, m) => a + m.count, 0); }
}
