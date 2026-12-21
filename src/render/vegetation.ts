import * as THREE from 'three';
import { patchMaterial } from './atmosphere.ts';
import { buildPlant } from './treeGen.ts';
import { SPECIES, VARIANTS } from '../world/species.ts';
import { FLORA_STRIDE } from '../world/tileBuilder.ts';

/** Procedural models, built on first use and shared by every Vegetation set. */
const models = new Map<number, THREE.BufferGeometry>();
function model(species: number, variant: number, lod: number): THREE.BufferGeometry {
  const key = (species * VARIANTS + variant) * 3 + lod;
  let g = models.get(key);
  if (!g) { g = buildPlant(species, variant, lod); models.set(key, g); }
  return g;
}

/**
 * One set of plants (near, mid or far ring). Every (species, variant) pair is one
 * InstancedMesh, so a ring costs at most a few hundred draw calls, most of them
 * empty and skipped. Each instance has its own height, width, rotation, lean and
 * leaf tint (instanceColor, applied to foliage vertices only), so no two trees match.
 */
export class Vegetation {
  readonly group = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
  private meshes = new Map<number, THREE.InstancedMesh>();
  private castShadow: boolean;
  private lod: number;
  /** Species this set draws (e.g. the far ring skips small low plants). */
  private accept: (species: number) => boolean;
  /** Variants drawn (the far ring folds them onto fewer meshes: fewer draw calls). */
  private variants: number;

  /**
   * @param castShadow Only plants near the camera cast shadows; drawing every tree
   * into every shadow cascade would cost more than the main view itself.
   * @param lod 0 = full model, 1 = lighter model (mid ring), 2 = trunk + crown solid (far ring).
   * @param material Share one compiled material between the sets.
   */
  constructor(castShadow: boolean, lod: number, material?: THREE.MeshStandardMaterial, accept?: (species: number) => boolean, variants = VARIANTS) {
    this.castShadow = castShadow;
    this.lod = lod;
    this.variants = variants;
    this.accept = accept ?? (() => true);
    this.material = material ?? Vegetation.createMaterial();
  }

  static createMaterial(): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    return patchMaterial(material, {
      cacheKey: 'vg-flora',
      vertexHeader: /* glsl */ `attribute float aLeaf;`,
      vertexBegin: /* glsl */ `
        #ifdef USE_INSTANCING
          // Wind: the whole plant sways from its base; leaves also flutter.
          float vgPh = instanceMatrix[3].x * 0.05 + instanceMatrix[3].z * 0.07;
          float vgSway = max(transformed.y - 1.0, 0.0) * 0.008;
          transformed.x += sin(uTime * 1.3 + vgPh) * vgSway;
          transformed.z += cos(uTime * 1.07 + vgPh * 1.3) * vgSway * 0.7;
          transformed += normal * aLeaf * sin(uTime * 3.1 + dot(transformed, vec3(1.7, 0.9, 1.3)) + vgPh) * 0.03;
        #endif`,
      fragmentReplace: [
        // Leaves and bark are matte: weaken the sky reflection that turns crowns pale at grazing angles.
        ['#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n material.specularF90 = 0.25; material.specularColor *= 0.5;'],
      ],
      vertexReplace: [
        // Instance color tints only the foliage, never bark or rock.
        ['#include <color_vertex>', /* glsl */ `
          #include <color_vertex>
          #ifdef USE_INSTANCING_COLOR
            vColor.xyz /= max(instanceColor.xyz, vec3(1e-3));
            vColor.xyz *= mix(vec3(1.0), instanceColor.xyz, aLeaf);
          #endif`],
      ],
    });
  }

  private mesh(key: number, need: number): THREE.InstancedMesh {
    let m = this.meshes.get(key);
    if (m && m.instanceMatrix.count >= need) return m;
    if (m) { this.group.remove(m); m.dispose(); }
    const cap = THREE.MathUtils.ceilPowerOfTwo(Math.max(need, 16));
    const sp = Math.floor(key / VARIANTS), v = key % VARIANTS;
    m = new THREE.InstancedMesh(model(sp, v, this.lod), this.material, cap);
    m.castShadow = this.castShadow;
    m.receiveShadow = true;
    m.frustumCulled = false; // instances span many tiles
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.meshes.set(key, m);
    this.group.add(m);
    return m;
  }

  rebuild(lists: Float32Array[]): void {
    const S = FLORA_STRIDE;
    const counts = new Map<number, number>();
    for (const l of lists) {
      for (let i = 0; i < l.length; i += S) {
        if (!this.accept(l[i])) continue;
        const k = l[i] * VARIANTS + (l[i + 1] % this.variants);
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
    for (const [k, n] of counts) this.mesh(k, n);
    const fill = new Map<number, number>();
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), tilt = new THREE.Quaternion();
    const p = new THREE.Vector3(), s = new THREE.Vector3(), axis = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    for (const l of lists) {
      for (let i = 0; i < l.length; i += S) {
        const sp = l[i];
        if (!this.accept(sp)) continue;
        const k = sp * VARIANTS + (l[i + 1] % this.variants);
        const mesh = this.meshes.get(k)!;
        const hs = l[i + 5], ws = l[i + 6], lx = l[i + 8], lz = l[i + 9];
        p.set(l[i + 2], l[i + 3] - 0.15, l[i + 4]);
        q.setFromAxisAngle(up, l[i + 7]);
        // Lean toward (lx, lz): rotate about the horizontal axis perpendicular to it.
        const ang = Math.min(Math.hypot(lx, lz), 0.9);
        if (ang > 1e-4) { axis.set(lz, 0, -lx).normalize(); tilt.setFromAxisAngle(axis, ang); q.premultiply(tilt); }
        s.set(ws, hs, ws);
        m4.compose(p, q, s);
        const n = fill.get(k) ?? 0;
        fill.set(k, n + 1);
        mesh.setMatrixAt(n, m4);
        mesh.setColorAt(n, c.setRGB(l[i + 10], l[i + 11], l[i + 12]));
      }
    }
    for (const [k, m] of this.meshes) {
      m.count = fill.get(k) ?? 0;
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  get total(): number {
    let n = 0;
    for (const m of this.meshes.values()) n += m.count;
    return n;
  }
}

/** Small plants that are not worth drawing in the far ring. */
export const FAR_SKIP = new Set(SPECIES.map((s, i) => (s.kind !== 'tree' && s.height < 2.5 ? i : -1)).filter((i) => i >= 0));
