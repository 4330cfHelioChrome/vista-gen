import * as THREE from 'three';
import { atmo, patchMaterial } from './atmosphere.ts';
import { SPECIES, MODELS, VARIANTS, YOUNG_VARIANTS, stageOf } from '../world/species.ts';
import { RUN, type Flora } from '../world/tileBuilder.ts';
import { crownTops } from './perches.ts';

/** Procedural models, grown in a worker on first use and shared by every Vegetation set. */
const models = new Map<number, THREE.BufferGeometry | null>();
let grower: Worker | null = null;
/** Counts finished models, so rings know when plants they had to leave out can be drawn. */
let modelsReady = 0;
/** The model, or null while it is still being grown. */
function model(species: number, variant: number, lod: number): THREE.BufferGeometry | null {
  const key = (species * MODELS + variant) * 3 + lod;
  const g = models.get(key);
  if (g !== undefined) return g;
  models.set(key, null);
  if (!grower) {
    grower = new Worker(new URL('./model.worker.ts', import.meta.url), { type: 'module' });
    grower.onmessage = (e: MessageEvent<{ key: number; attributes: { name: string; array: Float32Array; size: number }[] }>) => {
      const geo = new THREE.BufferGeometry();
      for (const a of e.data.attributes) geo.setAttribute(a.name, new THREE.BufferAttribute(a.array, a.size));
      models.set(e.data.key, geo);
      modelsReady++;
    };
  }
  grower.postMessage({ key, species, model: variant, lod });
  return null;
}

const tops = new Map<number, THREE.Vector3[]>();
/** Spots for birds on a full model (`key` as in Flora.runs), or null while the model is still being grown. */
export function modelTops(key: number): THREE.Vector3[] | null {
  let t = tops.get(key);
  if (!t) {
    const g = model(Math.floor(key / MODELS), key % MODELS, 0);
    if (!g) return null;
    tops.set(key, (t = crownTops(g.getAttribute('position'))));
  }
  return t;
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

/** Give up a mesh without deleting the buffers of its model, which other meshes still use. */
function release(m: THREE.InstancedMesh): void {
  for (const name of Object.keys(m.geometry.attributes)) if (name !== 'aLife') m.geometry.deleteAttribute(name);
  m.geometry.setIndex(null);
  m.geometry.dispose();
  m.dispose();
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
  private ring: number;
  /** Species this set draws (e.g. the far ring skips small low plants). */
  private accept: (species: number) => boolean;
  /** Variants drawn (the far ring folds them onto fewer meshes: fewer draw calls). */
  private variants: number;

  /**
   * @param castShadow Only plants near the camera cast shadows; drawing every tree
   * into every shadow cascade would cost more than the main view itself.
   * @param ring 0 = near (full models), 1 = mid (lighter models), 2 = far (trunk + crown solids). Young
   * trees are small, so they use the next simpler model. Farther rings leave out small plants.
   * @param material Share one compiled material between the sets.
   */
  constructor(castShadow: boolean, ring: number, material?: THREE.MeshStandardMaterial, accept?: (species: number) => boolean, variants = VARIANTS) {
    this.castShadow = castShadow;
    this.ring = ring;
    this.variants = variants;
    this.accept = accept ?? (() => true);
    this.material = material ?? Vegetation.createMaterial();
  }

  static createMaterial(): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    return patchMaterial(material, {
      cacheKey: 'vg-flora',
      weathered: 0.85,
      vertexHeader: /* glsl */ `attribute float aLeaf; attribute vec4 aLife;`,
      vertexBegin: /* glsl */ `
        #ifdef USE_INSTANCING
          ${GROW}
          // Wind: the whole plant sways from its base; leaves also flutter.
          float vgPh = instanceMatrix[3].x * 0.05 + instanceMatrix[3].z * 0.07;
          float vgSway = max(transformed.y - 1.0, 0.0) * 0.008 * uWind;
          transformed.x += sin(uTime * 1.3 + vgPh) * vgSway;
          transformed.z += cos(uTime * 1.07 + vgPh * 1.3) * vgSway * 0.7;
          transformed += normal * aLeaf * sin(uTime * 3.1 + dot(transformed, vec3(1.7, 0.9, 1.3)) + vgPh) * 0.03 * min(uWind, 2.5);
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

  /** Models finished when this ring was last filled; -1 if it was complete. */
  private waiting = -1;
  /** True when models that were missing in the last rebuild have arrived. */
  get outdated(): boolean { return this.waiting >= 0 && modelsReady > this.waiting; }

  private mesh(key: number, need: number): THREE.InstancedMesh | null {
    let m = this.meshes.get(key);
    if (m && m.instanceMatrix.count >= need) return m;
    const sp = Math.floor(key / MODELS), v = key % MODELS, young = stageOf(v) > 0;
    const src = model(sp, v, Math.min(2, this.ring + (young ? 1 : 0)));
    if (!src) return null;
    if (m) { this.group.remove(m); release(m); }
    const cap = THREE.MathUtils.ceilPowerOfTwo(Math.max(need, 16));
    // The model's buffers are shared; only the per-plant life data belongs to this mesh.
    const geo = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(src.attributes)) geo.setAttribute(name, a);
    if (src.index) geo.setIndex(src.index);
    geo.setAttribute('aLife', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
    m = new THREE.InstancedMesh(geo, this.material, cap);
    // Saplings and low plants barely shade the ground, but would be drawn into every cascade.
    m.castShadow = this.castShadow && stageOf(v) < 2 && SPECIES[sp].height >= 2;
    if (m.castShadow) {
      m.customDepthMaterial = depthMaterial();
      // Outer cascades start beyond most near trees: draw only the instances that can reach them.
      const mesh = m;
      let all = 0;
      mesh.onBeforeShadow = (_r, _o, _c, shadowCamera) => {
        all = mesh.count;
        const from = (shadowCamera.userData.from as number | undefined) ?? 0;
        if (!from) return;
        let n = 0;
        for (const [tile, end] of this.ends.get(key) ?? []) if (this.reach[tile] >= from) n = end;
        mesh.count = Math.min(all, n);
      };
      mesh.onAfterShadow = () => { mesh.count = all; };
    }
    m.receiveShadow = true;
    m.frustumCulled = false; // instances span many tiles
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.meshes.set(key, m);
    this.group.add(m);
    return m;
  }

  /** Per mesh: [index of a tile in the list last drawn, instances up to and including that tile]. */
  private ends = new Map<number, [number, number][]>();
  /** How far from the camera the shadows of each tile in that list can fall. Farthest first saves the most. */
  reach: number[] = [];

  /** Fill the instances from the tiles' plant lists: one block copy per run of equal models. */
  rebuild(tiles: Flora[]): void {
    const V = this.variants, Y = VARIANTS + YOUNG_VARIANTS, C = 2 + this.ring;
    const counts = new Map<number, number>();
    // Fold variants onto fewer meshes, but never a sapling onto a mature tree.
    const fold = (key: number) => {
      const sp = Math.floor(key / MODELS), v = key - sp * MODELS;
      return sp * MODELS + (v < VARIANTS ? v % V : V === VARIANTS ? v : v < Y ? VARIANTS : Y);
    };
    for (const { runs } of tiles) {
      for (let i = 0; i < runs.length; i += RUN) {
        if (!runs[i + C] || !this.accept(Math.floor(runs[i] / MODELS))) continue;
        const k = fold(runs[i]);
        counts.set(k, (counts.get(k) ?? 0) + runs[i + C]);
      }
    }
    const ready = modelsReady;
    this.waiting = -1;
    for (const [k, n] of counts) if (!this.mesh(k, n)) this.waiting = ready;
    const fill = new Map<number, number>();
    this.ends.clear();
    tiles.forEach(({ runs, matrix, tint, life }, ti) => {
      for (let i = 0; i < runs.length; i += RUN) {
        const a = runs[i + 1], n = runs[i + C];
        if (!n || !this.accept(Math.floor(runs[i] / MODELS))) continue;
        const k = fold(runs[i]), mesh = this.meshes.get(k), at = fill.get(k) ?? 0;
        if (!mesh) continue; // model still growing in the worker
        mesh.instanceMatrix.array.set(matrix.subarray(a * 16, (a + n) * 16), at * 16);
        mesh.instanceColor!.array.set(tint.subarray(a * 3, (a + n) * 3), at * 3);
        lifeOf(mesh).array.set(life.subarray(a * 4, (a + n) * 4), at * 4);
        fill.set(k, at + n);
        if (this.castShadow) {
          const e = this.ends.get(k);
          if (e) e.push([ti, at + n]); else this.ends.set(k, [[ti, at + n]]);
        }
      }
    });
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
