import * as THREE from 'three';
import { atmo, patchMaterial } from './atmosphere.ts';
import { buildPlant } from './treeGen.ts';
import { SPECIES, MODELS, VARIANTS, YOUNG_VARIANTS } from '../world/species.ts';
import { FLORA_STRIDE } from '../world/tileBuilder.ts';

/** Procedural models, built on first use and shared by every Vegetation set. */
const models = new Map<number, THREE.BufferGeometry>();
function model(species: number, variant: number, lod: number): THREE.BufferGeometry {
  const key = (species * MODELS + variant) * 3 + lod;
  let g = models.get(key);
  if (!g) { g = buildPlant(species, variant, lod); models.set(key, g); }
  return g;
}

/**
 * Growth, run per vertex: aLife = (year of birth, year of death, growth rate, height share of
 * the model). Height follows the same curve as heightShare() in ecology.ts; a dead plant
 * topples within a few years and then rots away.
 */
const GROW = /* glsl */ `
  transformed *= pow(1.0 - exp(-max(uYear - aLife.x, 0.0) * aLife.z), 1.3) / aLife.w;
  float vgGone = uYear - aLife.y;
  if (vgGone > 0.0) {
    float vgA = smoothstep(0.0, 5.0, vgGone) * 1.5;
    transformed.xy = mat2(cos(vgA), sin(vgA), -sin(vgA), cos(vgA)) * transformed.xy;
    transformed *= 1.0 - smoothstep(6.0, 14.0, vgGone);
  }
`;

/** Shadow pass version, so shadows grow with the plants. */
let depth: THREE.MeshDepthMaterial | null = null;
function depthMaterial(): THREE.MeshDepthMaterial {
  if (depth) return depth;
  depth = new THREE.MeshDepthMaterial();
  depth.onBeforeCompile = (s) => {
    s.uniforms.uYear = atmo.uYear;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aLife; uniform float uYear;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n#ifdef USE_INSTANCING\n${GROW}\n#endif`);
  };
  depth.customProgramCacheKey = () => 'vg-flora-depth';
  return depth;
}

const lifeOf = (m: THREE.InstancedMesh) => m.geometry.getAttribute('aLife') as THREE.InstancedBufferAttribute;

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
      vertexHeader: /* glsl */ `attribute float aLeaf; attribute vec4 aLife;`,
      vertexBegin: /* glsl */ `
        #ifdef USE_INSTANCING
          ${GROW}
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
            // Leaves turn brown in a plant's last years.
            vColor.xyz = mix(vColor.xyz, vec3(0.13, 0.085, 0.045), aLeaf * smoothstep(-6.0, 0.0, uYear - aLife.y));
          #endif`],
      ],
    });
  }

  private mesh(key: number, need: number): THREE.InstancedMesh {
    let m = this.meshes.get(key);
    if (m && m.instanceMatrix.count >= need) return m;
    if (m) { this.group.remove(m); m.dispose(); m.geometry.dispose(); }
    const cap = THREE.MathUtils.ceilPowerOfTwo(Math.max(need, 16));
    const sp = Math.floor(key / MODELS), v = key % MODELS;
    // The model's buffers are shared; only the per-plant life data belongs to this mesh.
    const src = model(sp, v, this.lod), geo = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(src.attributes)) geo.setAttribute(name, a);
    if (src.index) geo.setIndex(src.index);
    geo.setAttribute('aLife', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
    m = new THREE.InstancedMesh(geo, this.material, cap);
    m.castShadow = this.castShadow;
    if (this.castShadow) m.customDepthMaterial = depthMaterial();
    m.receiveShadow = true;
    m.frustumCulled = false; // instances span many tiles
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.meshes.set(key, m);
    this.group.add(m);
    return m;
  }

  /** Fill the instances from the tiles' packed plant lists (matrices come ready from the worker). */
  rebuild(lists: Float32Array[]): void {
    const S = FLORA_STRIDE, V = this.variants;
    const counts = new Map<number, number>();
    const Y = VARIANTS + YOUNG_VARIANTS;
    // Fold variants onto fewer meshes, but never a sapling onto a mature tree.
    const fold = (key: number) => {
      const sp = Math.floor(key / MODELS), v = key - sp * MODELS;
      return sp * MODELS + (v < VARIANTS ? v % V : V === VARIANTS ? v : v < Y ? VARIANTS : Y);
    };
    for (const l of lists) {
      for (let i = 0; i < l.length; i += S) {
        if (!this.accept(Math.floor(l[i] / MODELS))) continue;
        const k = fold(l[i]);
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
    for (const [k, n] of counts) this.mesh(k, n);
    const fill = new Map<number, number>();
    for (const l of lists) {
      // Lists are sorted by key: resolve the target mesh once per run of equal keys.
      let last = -1, ok = false, k = 0, mesh: THREE.InstancedMesh | undefined, n = 0;
      for (let i = 0; i < l.length; i += S) {
        if (l[i] !== last) {
          if (mesh) fill.set(k, n);
          last = l[i];
          ok = this.accept(Math.floor(last / MODELS));
          k = fold(last);
          mesh = ok ? this.meshes.get(k) : undefined;
          n = fill.get(k) ?? 0;
        }
        if (!mesh) continue;
        mesh.instanceMatrix.array.set(l.subarray(i + 1, i + 17), n * 16);
        mesh.instanceColor!.array.set(l.subarray(i + 17, i + 20), n * 3);
        lifeOf(mesh).array.set(l.subarray(i + 20, i + 24), n * 4);
        n++;
      }
      if (mesh) fill.set(k, n);
    }
    for (const [k, m] of this.meshes) {
      m.count = fill.get(k) ?? 0;
      m.visible = m.count > 0;
      if (m.count) {
        m.instanceMatrix.clearUpdateRanges(); m.instanceMatrix.addUpdateRange(0, m.count * 16); m.instanceMatrix.needsUpdate = true;
        const c = m.instanceColor!; c.clearUpdateRanges(); c.addUpdateRange(0, m.count * 3); c.needsUpdate = true;
        const a = lifeOf(m); a.clearUpdateRanges(); a.addUpdateRange(0, m.count * 4); a.needsUpdate = true;
      }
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
