import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FLORA_COUNT } from '../world/biomes.ts';
import { patchMaterial } from './atmosphere.ts';
import { mulberry32 } from '../world/noise.ts';

const STRIDE = 7; // type, x, y, z, scale, rot, tint

function srgb(hex: number): THREE.Color {
  return new THREE.Color().setHex(hex, THREE.SRGBColorSpace);
}

/** Paint a geometry with a flat vertex color and make it non-indexed so parts can be merged. */
function part(g: THREE.BufferGeometry, color: number | ((y: number) => THREE.Color)): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.deleteAttribute('uv');
  const pos = geo.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const c = typeof color === 'number' ? srgb(color) : color(pos.getY(i));
    col.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** Push vertices outward randomly to make blobs organic. */
function lumpy(g: THREE.BufferGeometry, amount: number, seed: number): THREE.BufferGeometry {
  const rnd = mulberry32(seed);
  const pos = g.getAttribute('position');
  const cache = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const k = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    let f = cache.get(k);
    if (f === undefined) { f = 1 + (rnd() - 0.5) * amount; cache.set(k, f); }
    pos.setXYZ(i, pos.getX(i) * f, pos.getY(i) * f, pos.getZ(i) * f);
  }
  g.computeVertexNormals();
  return g;
}

function blob(r: number, x: number, y: number, z: number, sy: number, color: number, seed: number, detail = 1) {
  const g = lumpy(new THREE.IcosahedronGeometry(r, detail), 0.35, seed);
  g.scale(1, sy, 1);
  g.translate(x, y, z);
  return part(g, color);
}

function trunk(r0: number, r1: number, h: number, color: number, segs = 6) {
  const g = new THREE.CylinderGeometry(r1, r0, h, segs, 1, true);
  g.translate(0, h / 2, 0);
  return part(g, color);
}

function buildFlora(type: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  switch (type) {
    case 0: // Pine
    case 5: { // Snowy pine
      parts.push(trunk(0.3, 0.15, 4, 0x4a3426));
      const green = 0x23402a, snow = 0xdfe7ee;
      for (let i = 0; i < 5; i++) {
        const r = 3.2 - i * 0.55, y = 3 + i * 2.3;
        const g = new THREE.ConeGeometry(r, 4.2, 9, 1, true);
        g.translate(0, y + 2.1, 0);
        lumpy(g, 0.15, 10 + i);
        parts.push(part(g, type === 5 ? (yy) => srgb(green).lerp(srgb(snow), THREE.MathUtils.smoothstep(yy - y, 0.8, 3.2) * 0.9) : green));
      }
      break;
    }
    case 1: // Oak / broadleaf
      parts.push(trunk(0.45, 0.25, 5, 0x4d3a2a));
      parts.push(blob(3.4, 0, 7.2, 0, 0.85, 0x3a6326, 1));
      parts.push(blob(2.6, 2.0, 6.0, 0.8, 0.8, 0x406b2a, 2));
      parts.push(blob(2.5, -1.7, 6.3, -1.0, 0.8, 0x365d23, 3));
      parts.push(blob(2.2, 0.3, 9.0, -0.6, 0.8, 0x47722e, 4));
      break;
    case 2: { // Palm
      const segs = 6;
      for (let i = 0; i < segs; i++) {
        const g = new THREE.CylinderGeometry(0.22, 0.28, 1.6, 6, 1, true);
        g.translate(0, 0.8, 0);
        g.rotateZ(-0.06 * i);
        g.translate(i * i * 0.05, i * 1.55, 0);
        parts.push(part(g, 0x7a6248));
      }
      const top = new THREE.Vector3(1.25, 9.4, 0);
      for (let i = 0; i < 7; i++) {
        const leaf = new THREE.ConeGeometry(0.7, 5, 4, 1);
        leaf.scale(1, 1, 0.15);
        leaf.translate(0, 2.5, 0);
        leaf.rotateZ(-1.25 - (i % 2) * 0.25);
        leaf.rotateY((i / 7) * Math.PI * 2);
        leaf.translate(top.x, top.y, top.z);
        parts.push(part(leaf, 0x3f6e22));
      }
      break;
    }
    case 3: // Acacia
      parts.push(trunk(0.35, 0.2, 4.5, 0x5a4532));
      {
        const b = new THREE.CylinderGeometry(0.12, 0.2, 3, 5, 1, true);
        b.translate(0, 1.5, 0); b.rotateZ(0.6); b.translate(0, 3.6, 0);
        parts.push(part(b, 0x5a4532));
      }
      {
        const c = lumpy(new THREE.SphereGeometry(4.6, 12, 6), 0.2, 7);
        c.scale(1, 0.22, 1);
        c.translate(-0.6, 5.6, 0);
        parts.push(part(c, 0x5b6b2a));
      }
      break;
    case 4: { // Cactus
      const col = 0x4c7438;
      const body = new THREE.CapsuleGeometry(0.42, 3.8, 3, 8);
      body.translate(0, 2.3, 0);
      parts.push(part(body, col));
      for (const s of [-1, 1]) {
        const arm = new THREE.CapsuleGeometry(0.28, 1.4, 3, 8);
        arm.translate(s * 0.95, 2.2 + (s > 0 ? 0.5 : 0), 0);
        parts.push(part(arm, col));
        const join = new THREE.CapsuleGeometry(0.25, 0.6, 3, 8);
        join.rotateZ(Math.PI / 2);
        join.translate(s * 0.6, 1.5 + (s > 0 ? 0.5 : 0), 0);
        parts.push(part(join, col));
      }
      break;
    }
    case 6: { // Boulder
      const g = lumpy(new THREE.IcosahedronGeometry(1.4, 1), 0.55, 21);
      g.scale(1.2, 0.75, 1);
      g.translate(0, 0.4, 0);
      parts.push(part(g, 0x7d7a74));
      break;
    }
    case 7: // Bush
      parts.push(blob(0.9, 0, 0.6, 0, 0.75, 0x3b5a26, 30, 1));
      parts.push(blob(0.7, 0.7, 0.45, 0.3, 0.75, 0x44652b, 31, 1));
      break;
    case 8: // Birch
      parts.push(trunk(0.22, 0.12, 9, 0xd8d4c8, 7));
      parts.push(blob(2.0, 0, 8.5, 0, 1.5, 0x6a9a3a, 40));
      parts.push(blob(1.5, 0.8, 6.8, 0.4, 1.3, 0x5f8f34, 41));
      parts.push(blob(1.3, -0.6, 10.5, -0.3, 1.4, 0x74a440, 42));
      break;
  }
  const merged = mergeGeometries(parts)!;
  merged.computeBoundingSphere();
  return merged;
}

/**
 * All trees/rocks of one type are drawn by a single InstancedMesh (one draw call
 * per type). Buffers are rebuilt when the set of visible near tiles changes.
 */
export class Vegetation {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[] = [];
  private geos: THREE.BufferGeometry[] = [];
  readonly material: THREE.MeshStandardMaterial;

  constructor(setupMaterial: (m: THREE.Material) => void) {
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
    setupMaterial(this.material);
    patchMaterial(this.material, {
      cacheKey: 'vg-flora',
      vertexBegin: /* glsl */ `
        #ifdef USE_INSTANCING
          float vgPh = instanceMatrix[3].x * 0.05 + instanceMatrix[3].z * 0.07;
          float vgSway = max(transformed.y - 1.5, 0.0) * 0.010;
          transformed.x += sin(uTime * 1.3 + vgPh) * vgSway;
          transformed.z += cos(uTime * 1.07 + vgPh * 1.3) * vgSway * 0.7;
        #endif`,
    });
    for (let t = 0; t < FLORA_COUNT; t++) {
      this.geos.push(buildFlora(t));
      this.meshes.push(this.makeMesh(t, 256));
    }
  }

  private makeMesh(type: number, capacity: number): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(this.geos[type], this.material, capacity);
    m.count = 0;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false; // instances span a large area; bounding sphere is recomputed loosely below
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.group.add(m);
    return m;
  }

  rebuild(lists: Float32Array[]): void {
    const counts = new Array(FLORA_COUNT).fill(0);
    for (const l of lists) for (let i = 0; i < l.length; i += STRIDE) counts[l[i]]++;
    for (let t = 0; t < FLORA_COUNT; t++) {
      if (counts[t] > this.meshes[t].instanceMatrix.count) {
        this.group.remove(this.meshes[t]);
        this.meshes[t].dispose();
        this.meshes[t] = this.makeMesh(t, THREE.MathUtils.ceilPowerOfTwo(counts[t]));
      }
    }
    const fill = new Array(FLORA_COUNT).fill(0);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    for (const l of lists) {
      for (let i = 0; i < l.length; i += STRIDE) {
        const t = l[i], mesh = this.meshes[t];
        const sc = l[i + 4], tint = l[i + 6];
        p.set(l[i + 1], l[i + 2] - 0.3, l[i + 3]);
        q.setFromAxisAngle(up, l[i + 5]);
        s.setScalar(sc);
        if (t === 6) s.set(sc * 1.6, sc * (0.8 + tint * 0.8), sc * 1.3);
        m4.compose(p, q, s);
        const k = fill[t]++;
        mesh.setMatrixAt(k, m4);
        // Per-instance color variation (autumn-ish warm or cool greens).
        c.setRGB(0.82 + tint * 0.32, 0.88 + (1 - Math.abs(tint - 0.5) * 2) * 0.18, 0.8 + (1 - tint) * 0.25);
        mesh.setColorAt(k, c);
      }
    }
    for (let t = 0; t < FLORA_COUNT; t++) {
      const m = this.meshes[t];
      m.count = fill[t];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  get total(): number {
    return this.meshes.reduce((a, m) => a + m.count, 0);
  }
}
