import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FLORA_COUNT } from '../world/biomes.ts';
import { patchMaterial } from './atmosphere.ts';
import { mulberry32 } from '../world/noise.ts';

const STRIDE = 7; // type, x, y, z, scale, rot, tint
const sharedGeos: THREE.BufferGeometry[] = [];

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
    case 9: { // Spruce (old-growth): tall, narrow, many tiers
      parts.push(trunk(0.45, 0.2, 6, 0x3f2d22));
      for (let i = 0; i < 8; i++) {
        const r = 2.9 - i * 0.32, y = 3 + i * 2.6;
        const g = new THREE.ConeGeometry(r, 4.4, 8, 1, true);
        g.translate(0, y + 2.2, 0);
        lumpy(g, 0.12, 50 + i);
        parts.push(part(g, i % 2 ? 0x1d3526 : 0x213b2a));
      }
      break;
    }
    case 10: { // Cypress: slim dark column
      parts.push(trunk(0.25, 0.15, 2, 0x4a3828));
      const g = lumpy(new THREE.SphereGeometry(1.4, 10, 10), 0.18, 60);
      g.scale(1, 5.2, 1);
      g.translate(0, 8.2, 0);
      parts.push(part(g, 0x26402a));
      break;
    }
    case 11: { // Dead tree: bare trunk and branches
      const col = 0x6b625a;
      parts.push(trunk(0.3, 0.12, 6.5, col));
      for (let i = 0; i < 4; i++) {
        const b = new THREE.CylinderGeometry(0.05, 0.12, 2.6, 4, 1, true);
        b.translate(0, 1.3, 0);
        b.rotateZ(0.7 + (i % 2) * 0.3);
        b.rotateY(i * 1.7);
        b.translate(0, 3 + i * 0.9, 0);
        parts.push(part(b, col));
      }
      break;
    }
    case 12: { // Willow: wide crown with hanging curtains
      parts.push(trunk(0.5, 0.3, 4.5, 0x4a3e2c));
      parts.push(blob(3.6, 0, 7, 0, 0.65, 0x56732e, 70));
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const c = new THREE.ConeGeometry(0.9, 4.5, 5, 1, true);
        c.rotateX(Math.PI);
        c.translate(Math.cos(a) * 3, 5.2, Math.sin(a) * 3);
        parts.push(part(c, 0x5f7d33));
      }
      break;
    }
    case 13: // Jungle giant: tall trunk, layered wide crown
      parts.push(trunk(0.8, 0.45, 16, 0x5c4a36, 8));
      parts.push(blob(5.2, 0, 17, 0, 0.45, 0x2f5a1e, 80));
      parts.push(blob(4.0, 3.2, 15.5, 1.5, 0.5, 0x386a24, 81));
      parts.push(blob(3.8, -3.0, 15.8, -1.2, 0.5, 0x2c5520, 82));
      parts.push(blob(3.0, 0.5, 19, -1.0, 0.5, 0x3d7027, 83));
      break;
    case 14: { // Olive: short gnarled trunk, silvery crown
      const t = trunk(0.4, 0.25, 2.8, 0x5d5347);
      t.rotateZ(0.12);
      parts.push(t);
      parts.push(blob(2.4, 0.3, 4.2, 0, 0.7, 0x6f7f52, 90));
      parts.push(blob(1.8, -1.4, 3.8, 0.6, 0.7, 0x67784c, 91));
      break;
    }
    case 15: { // Baobab: huge bottle trunk, flat sparse crown
      const t = new THREE.CylinderGeometry(0.9, 1.6, 9, 10, 4, true);
      const pos = t.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i) / 9 + 0.5, f = 1 + Math.sin(y * Math.PI) * 0.35;
        pos.setXYZ(i, pos.getX(i) * f, pos.getY(i), pos.getZ(i) * f);
      }
      t.computeVertexNormals();
      t.translate(0, 4.5, 0);
      parts.push(part(t, 0x8a7a68));
      for (let i = 0; i < 6; i++) {
        const b = new THREE.CylinderGeometry(0.12, 0.3, 3.2, 5, 1, true);
        b.translate(0, 1.6, 0); b.rotateZ(0.9); b.rotateY(i * 1.05); b.translate(0, 8.6, 0);
        parts.push(part(b, 0x7d6e5e));
        const a = i * 1.05;
        parts.push(blob(1.4, Math.cos(a) * 2.6, 10.3, -Math.sin(a) * 2.6, 0.5, 0x5f7a32, 100 + i, 0));
      }
      break;
    }
    case 16: { // Bamboo: clump of tall thin culms with leafy tufts
      const rnd = mulberry32(160);
      for (let i = 0; i < 9; i++) {
        const a = rnd() * 6.28, r = rnd() * 1.1, h = 9 + rnd() * 6;
        const c = new THREE.CylinderGeometry(0.07, 0.1, h, 5, 1, true);
        c.translate(0, h / 2, 0); c.rotateZ((rnd() - 0.5) * 0.12);
        c.translate(Math.cos(a) * r, 0, Math.sin(a) * r);
        parts.push(part(c, i % 2 ? 0x7f9a3c : 0x6f8c34));
        parts.push(blob(0.9, Math.cos(a) * r, h - 0.6, Math.sin(a) * r, 1.6, 0x5c8a2e, 161 + i, 0));
        parts.push(blob(0.7, Math.cos(a) * r, h - 3.2, Math.sin(a) * r, 1.4, 0x66932f, 171 + i, 0));
      }
      break;
    }
    case 17: { // Cherry: dark trunk, wide pink blossom crown
      const t = trunk(0.35, 0.18, 4, 0x4a3030); t.rotateZ(0.1); parts.push(t);
      parts.push(blob(2.8, 0.4, 5.6, 0, 0.62, 0xf2a6c4, 180));
      parts.push(blob(2.1, 2.0, 5.0, 0.8, 0.6, 0xf6b9d2, 181));
      parts.push(blob(2.0, -1.6, 5.1, -0.9, 0.6, 0xe896b8, 182));
      parts.push(blob(1.6, 0.2, 6.6, -1.2, 0.6, 0xf8c8dc, 183));
      break;
    }
    case 18: { // Redwood: giant straight trunk, narrow high crown
      parts.push(trunk(1.3, 0.5, 26, 0x6e3a26, 10));
      for (let i = 0; i < 7; i++) {
        const r = 4.2 - i * 0.45, y = 18 + i * 3.4;
        const g = new THREE.ConeGeometry(r, 5.5, 9, 1, true);
        g.translate(0, y + 2.7, 0);
        lumpy(g, 0.15, 190 + i);
        parts.push(part(g, i % 2 ? 0x22402a : 0x2a4a2e));
      }
      break;
    }
    case 19: { // Mangrove: arching stilt roots, low dense crown
      for (let i = 0; i < 7; i++) {
        const r = new THREE.TorusGeometry(1.4, 0.09, 4, 8, Math.PI);
        r.rotateY(i * 0.9); r.translate(0, 0.2, 0);
        parts.push(part(r, 0x5a4a3a));
      }
      parts.push(trunk(0.3, 0.2, 4, 0x5a4a3a));
      parts.push(blob(3.0, 0, 5.2, 0, 0.55, 0x2f5a26, 195));
      parts.push(blob(2.2, 1.8, 4.6, 0.6, 0.55, 0x386428, 196));
      parts.push(blob(2.2, -1.6, 4.7, -0.9, 0.55, 0x2c5522, 197));
      break;
    }
    case 20: // Maple: autumn red / orange crown
      parts.push(trunk(0.4, 0.22, 5, 0x4a3628));
      parts.push(blob(3.2, 0, 7.4, 0, 0.9, 0xc8401e, 200));
      parts.push(blob(2.4, 1.9, 6.2, 0.8, 0.85, 0xe0702a, 201));
      parts.push(blob(2.3, -1.6, 6.5, -1.0, 0.85, 0xb83020, 202));
      parts.push(blob(2.0, 0.3, 9.2, -0.6, 0.85, 0xe89a30, 203));
      break;
    case 21: // Aspen: white trunk, golden crown
      parts.push(trunk(0.2, 0.1, 10, 0xe2ded2, 7));
      parts.push(blob(1.8, 0, 9.5, 0, 1.6, 0xe0b830, 210));
      parts.push(blob(1.4, 0.7, 7.6, 0.4, 1.4, 0xd4a828, 211));
      parts.push(blob(1.2, -0.5, 11.6, -0.3, 1.4, 0xecc848, 212));
      break;
    case 22: { // Juniper: small twisted evergreen
      const t = trunk(0.22, 0.1, 1.6, 0x6a5444); t.rotateZ(0.25); parts.push(t);
      parts.push(blob(1.3, 0.4, 2.0, 0, 0.8, 0x3c5236, 220));
      parts.push(blob(1.0, -0.6, 1.5, 0.5, 0.8, 0x435a3a, 221));
      parts.push(blob(0.8, 0.5, 2.9, -0.3, 0.9, 0x384d33, 222));
      break;
    }
    case 23: { // Fern: ring of arching fronds
      for (let i = 0; i < 7; i++) {
        const f = new THREE.ConeGeometry(0.28, 1.6, 3, 1);
        f.scale(1, 1, 0.2); f.translate(0, 0.8, 0); f.rotateZ(-1.0 - (i % 2) * 0.2); f.rotateY((i / 7) * Math.PI * 2);
        f.translate(0, 0.15, 0);
        parts.push(part(f, i % 2 ? 0x3f7a2a : 0x4a8630));
      }
      break;
    }
    case 24: { // Reeds / cattails
      const rnd = mulberry32(240);
      for (let i = 0; i < 12; i++) {
        const a = rnd() * 6.28, r = rnd() * 0.6, h = 1.4 + rnd() * 1.1;
        const c = new THREE.ConeGeometry(0.05, h, 3, 1, true);
        c.translate(0, h / 2, 0); c.rotateZ((rnd() - 0.5) * 0.3);
        c.translate(Math.cos(a) * r, 0, Math.sin(a) * r);
        parts.push(part(c, 0x6f8a3a));
        if (i % 3 === 0) {
          const head = new THREE.CylinderGeometry(0.06, 0.06, 0.3, 5);
          head.translate(Math.cos(a) * r, h * 0.8, Math.sin(a) * r);
          parts.push(part(head, 0x5a3a24));
        }
      }
      break;
    }
    case 25: // Heather: low purple-flowered cushions
      parts.push(blob(0.55, 0, 0.25, 0, 0.55, 0x8a5a8a, 250, 1));
      parts.push(blob(0.45, 0.5, 0.2, 0.2, 0.55, 0x9a68a0, 251, 1));
      parts.push(blob(0.4, -0.4, 0.2, -0.3, 0.55, 0x6d5a52, 252, 1));
      break;
    case 26: { // Joshua tree: shaggy forked arms with spiky tufts
      const col = 0x6a5c48;
      parts.push(trunk(0.3, 0.2, 2.6, col));
      for (let i = 0; i < 4; i++) {
        const b = new THREE.CylinderGeometry(0.12, 0.18, 2.0, 5, 1, true);
        b.translate(0, 1.0, 0); b.rotateZ(0.6 + (i % 2) * 0.2); b.rotateY(i * 1.6 + 0.3); b.translate(0, 2.4, 0);
        parts.push(part(b, col));
        const a = i * 1.6 + 0.3, ex = Math.sin(0.6 + (i % 2) * 0.2) * 2.0;
        const tuft = new THREE.IcosahedronGeometry(0.5, 0);
        tuft.scale(1, 1.3, 1);
        tuft.translate(-Math.cos(a) * ex, 2.4 + 1.6, Math.sin(a) * ex);
        parts.push(part(tuft, 0x5f7040));
      }
      break;
    }
    case 27: { // Fallen mossy log
      const g = new THREE.CylinderGeometry(0.4, 0.45, 7, 8, 1);
      g.rotateZ(Math.PI / 2); g.translate(0, 0.3, 0);
      parts.push(part(g, (y) => srgb(0x5a4632).lerp(srgb(0x4a6a2a), THREE.MathUtils.smoothstep(y, 0.3, 0.7))));
      break;
    }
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

  /**
   * @param castShadow Only trees close to the camera cast shadows; drawing every tree
   * into every shadow cascade would cost more than the main view itself.
   * @param material Share one compiled material between near and far sets.
   */
  constructor(private castShadow = true, material?: THREE.MeshStandardMaterial) {
    this.material = material ?? Vegetation.createMaterial();
    for (let t = 0; t < FLORA_COUNT; t++) {
      this.geos.push(sharedGeos[t] ??= buildFlora(t));
      this.meshes.push(this.makeMesh(t, 256));
    }
  }

  static createMaterial(): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
    return patchMaterial(material, {
      cacheKey: 'vg-flora',
      vertexBegin: /* glsl */ `
        #ifdef USE_INSTANCING
          float vgPh = instanceMatrix[3].x * 0.05 + instanceMatrix[3].z * 0.07;
          float vgSway = max(transformed.y - 1.5, 0.0) * 0.010;
          transformed.x += sin(uTime * 1.3 + vgPh) * vgSway;
          transformed.z += cos(uTime * 1.07 + vgPh * 1.3) * vgSway * 0.7;
        #endif`,
    });
  }

  private makeMesh(type: number, capacity: number): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(this.geos[type], this.material, capacity);
    m.count = 0;
    m.castShadow = this.castShadow;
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
