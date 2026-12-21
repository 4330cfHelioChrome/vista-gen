import * as THREE from 'three';
import { patchMaterial } from './atmosphere.ts';

const STRIDE = 6; // type, x, y, z, scale, tint

function colored(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color().setHex(hex, THREE.SRGBColorSpace);
  const n = geo.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  return geo;
}

/** A dozen triangles each: enough for a silhouette at 1.5-7 km. */
function shapes(): THREE.BufferGeometry[] {
  const conifer = new THREE.ConeGeometry(3.6, 17, 6, 1, false);
  conifer.translate(0, 10.5, 0);
  const broad = new THREE.IcosahedronGeometry(5.2, 0);
  broad.scale(1, 0.8, 1);
  broad.translate(0, 8, 0);
  const palm = new THREE.IcosahedronGeometry(3.8, 0);
  palm.scale(1, 0.45, 1);
  palm.translate(0, 10, 0);
  const giant = new THREE.ConeGeometry(5.5, 30, 6, 1, false);
  giant.translate(0, 30, 0);
  return [
    colored(conifer, 0x18291d), colored(broad, 0x243f1a), colored(palm, 0x2c4a1b),
    colored(broad.clone(), 0x7a2a12), colored(broad.clone(), 0xb07a90), colored(broad.clone(), 0x8a6a18),
    colored(giant, 0x1a2e1e),
  ];
}

/**
 * Distant forests: trees are faked with cheap low-poly impostors computed directly
 * from the seed for mid-distance tiles, so forests keep a 3D silhouette far beyond
 * the range where real trees are drawn.
 */
export class Impostors {
  readonly group = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
  private meshes: THREE.InstancedMesh[] = [];
  private geos = shapes();

  constructor() {
    this.material = patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }), {
      cacheKey: 'vg-impostor',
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
    const n = this.geos.length;
    const counts = new Array(n).fill(0);
    for (const l of lists) for (let i = 0; i < l.length; i += STRIDE) counts[l[i]]++;
    for (let t = 0; t < n; t++) {
      if (counts[t] > this.meshes[t].instanceMatrix.count) {
        this.group.remove(this.meshes[t]);
        this.meshes[t].dispose();
        this.meshes[t] = this.make(t, THREE.MathUtils.ceilPowerOfTwo(counts[t]));
      }
    }
    const fill = new Array(n).fill(0);
    const m4 = new THREE.Matrix4(), c = new THREE.Color();
    for (const l of lists) {
      for (let i = 0; i < l.length; i += STRIDE) {
        const t = l[i], s = l[i + 4], tint = l[i + 5];
        m4.makeScale(s, s * (0.85 + tint * 0.3), s).setPosition(l[i + 1], l[i + 2] - 1, l[i + 3]);
        const k = fill[t]++;
        this.meshes[t].setMatrixAt(k, m4);
        c.setRGB(0.7 + tint * 0.3, 0.75 + tint * 0.25, 0.7 + (1 - tint) * 0.2);
        this.meshes[t].setColorAt(k, c);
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
