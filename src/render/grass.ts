import * as THREE from 'three';
import { patchMaterial } from './atmosphere.ts';

const STRIDE = 8; // x, y, z, rot, r, g, b, scale

/** One tuft: several bent, tapered blades fanned around the center. */
function tuftGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const blades = 6;
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * Math.PI * 2 + b * 0.7;
    const r = 0.12 + (b % 3) * 0.08;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
    const h = 0.45 + ((b * 37) % 5) * 0.09;
    const w = 0.045;
    // Blade faces sideways, leans outward.
    const tx = -Math.sin(a) * w, tz = Math.cos(a) * w;
    const lean = 0.18 + (b % 2) * 0.1;
    const mx = cx + Math.cos(a) * lean * 0.4, mz = cz + Math.sin(a) * lean * 0.4;
    const ex = cx + Math.cos(a) * lean, ez = cz + Math.sin(a) * lean;
    const v = [
      [cx - tx, 0, cz - tz], [cx + tx, 0, cz + tz],
      [mx - tx * 0.7, h * 0.55, mz - tz * 0.7], [mx + tx * 0.7, h * 0.55, mz + tz * 0.7],
      [ex, h, ez],
    ];
    const tri = (i: number, j: number, k: number) => pos.push(...v[i], ...v[j], ...v[k]);
    tri(0, 1, 3); tri(0, 3, 2); tri(2, 3, 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // Up-facing normals light the grass like the ground it grows on.
  const n = new Float32Array(pos.length);
  for (let i = 1; i < n.length; i += 3) n[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  g.setAttribute('kind', new THREE.BufferAttribute(new Float32Array(pos.length / 3), 1));
  return g;
}

/** A small clump of flowers: thin stems with a colored head each. */
function flowerGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], kind: number[] = [];
  const stems = 5;
  for (let s = 0; s < stems; s++) {
    const a = s * 2.4, r = 0.05 + (s % 3) * 0.09;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, h = 0.32 + (s % 4) * 0.07;
    const w = 0.012;
    const q = [[x - w, 0, z], [x + w, 0, z], [x + w, h, z], [x - w, h, z]];
    pos.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
    kind.push(1, 1, 1, 1, 1, 1);
    // Head: a tiny octahedron.
    const head = new THREE.OctahedronGeometry(0.05 + (s % 2) * 0.02, 0).toNonIndexed();
    head.scale(1, 0.6, 1);
    head.translate(x, h + 0.02, z);
    const p = head.getAttribute('position');
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); kind.push(2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const n = new Float32Array(pos.length);
  for (let i = 1; i < n.length; i += 3) n[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  g.setAttribute('kind', new THREE.Float32BufferAttribute(kind, 1));
  return g;
}

/**
 * Grass near the camera: one instanced draw of tufts. Instance data (position,
 * rotation, color, scale) comes from the finest terrain tiles; tufts shrink to
 * nothing towards uGrassDist so there is no visible edge.
 */
export class Grass {
  readonly mesh!: THREE.Mesh;
  private base: THREE.BufferGeometry;
  private geo!: THREE.InstancedBufferGeometry;
  private capacity = 0;
  private off!: THREE.InstancedBufferAttribute;
  private col!: THREE.InstancedBufferAttribute;
  readonly material: THREE.MeshStandardMaterial;

  constructor(kind: 'grass' | 'flowers' = 'grass', material?: THREE.MeshStandardMaterial) {
    this.base = kind === 'grass' ? tuftGeometry() : flowerGeometry();
    this.alloc(1024);
    this.material = material ?? Grass.createMaterial();
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
  }

  /** Shared by grass and flowers. */
  static createMaterial(): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide });
    return patchMaterial(material, {
      cacheKey: 'vg-grass',
      weathered: 0.6,
      vertexHeader: /* glsl */ `attribute vec4 gOff; attribute vec4 gCol; attribute float kind; varying vec3 vGrassCol;`,
      vertexBegin: /* glsl */ `
        {
          float vgDist = distance(gOff.xyz, cameraPosition);
          float vgFade = 1.0 - smoothstep(uGrassDist * 0.55, uGrassDist, vgDist);
          vec3 p = transformed * gCol.w;
          p.y *= vgFade;
          p.xz *= mix(0.3, 1.0, vgFade);
          float hh = p.y * p.y;
          float gust = sin(uTime * 0.6 + gOff.x * 0.02) * 0.5 + 0.5;
          p.x += (sin(uTime * 2.1 + gOff.x * 0.35 + gOff.z * 0.21) * 0.25 + gust * 0.35 * uWind) * hh * (0.6 + 0.4 * uWind);
          p.z += sin(uTime * 1.7 + gOff.z * 0.31) * 0.18 * hh;
          float c = cos(gOff.w), s = sin(gOff.w);
          transformed = vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z) + gOff.xyz;
          // kind 0: grass blade (darker at the root), 1: flower stem, 2: flower head.
          vGrassCol = kind < 0.5 ? gCol.rgb * mix(0.5, 1.12, clamp(position.y / 0.8, 0.0, 1.0))
                    : kind < 1.5 ? vec3(0.05, 0.13, 0.03) : gCol.rgb * 1.2;
        }`,
      fragmentHeader: /* glsl */ `varying vec3 vGrassCol;`,
      colorFragment: /* glsl */ `diffuseColor.rgb = vGrassCol;`,
    });
  }

  /**
   * (Re)create the instanced geometry. three.js caches the max instance count of a
   * geometry on first use, so growing the buffers requires a new geometry object.
   */
  private alloc(n: number): void {
    const old = this.geo;
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute('position', this.base.getAttribute('position'));
    this.geo.setAttribute('normal', this.base.getAttribute('normal'));
    this.geo.setAttribute('kind', this.base.getAttribute('kind'));
    this.geo.instanceCount = 0;
    if (this.mesh) this.mesh.geometry = this.geo;
    if (old) {
      for (const name of ['position', 'normal', 'kind']) old.deleteAttribute(name); // still in use
      old.dispose();
    }
    this.capacity = n;
    this.off = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.col = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.geo.setAttribute('gOff', this.off);
    this.geo.setAttribute('gCol', this.col);
  }

  rebuild(lists: Float32Array[]): void {
    let total = 0;
    for (const l of lists) total += l.length / STRIDE;
    if (total > this.capacity) this.alloc(THREE.MathUtils.ceilPowerOfTwo(total));
    const o = this.off.array as Float32Array, c = this.col.array as Float32Array;
    let k = 0;
    for (const l of lists) {
      for (let i = 0; i < l.length; i += STRIDE, k++) {
        o[k * 4] = l[i]; o[k * 4 + 1] = l[i + 1] - 0.05; o[k * 4 + 2] = l[i + 2]; o[k * 4 + 3] = l[i + 3];
        c[k * 4] = l[i + 4]; c[k * 4 + 1] = l[i + 5]; c[k * 4 + 2] = l[i + 6]; c[k * 4 + 3] = l[i + 7];
      }
    }
    this.off.needsUpdate = true;
    this.col.needsUpdate = true;
    this.geo.instanceCount = total;
  }

  get count(): number { return this.geo.instanceCount; }
}
