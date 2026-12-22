import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SPECIES, STAGE_HEIGHT, Sp, VARIANTS, YOUNG_VARIANTS, stageOf } from '../world/species.ts';
import { mulberry32 } from '../world/noise.ts';

/**
 * Procedural plant models. Each species is "grown" from a seed:
 *
 * 1. A skeleton: the trunk wanders slightly as it rises; primary branches leave it
 *    in phyllotaxis order (golden-angle azimuths) with species-specific angles and a
 *    length envelope that gives the crown its shape (cone, dome, umbrella, column);
 *    branches bend under gravity (droop) or turn up (phototropism) and fork again.
 * 2. Foliage: leaf clumps at the branch tips (lumpy, flattened blobs whose normals
 *    are bent outward from the crown center so the crown shades as one soft volume),
 *    needle pads along conifer branches, fronds for palms and ferns.
 * 3. Color: per-clump shade variation plus ambient occlusion (darker inside and at
 *    the bottom of the crown).
 *
 * Every geometry carries an `aLeaf` attribute (1 on foliage) so each instance can
 * tint its leaves with the biome's foliage color without tinting the bark.
 * `lod` 1 builds a lighter model (no twigs, fewer clumps) for distant trees.
 */

type Rnd = () => number;
const UP = new THREE.Vector3(0, 1, 0);
const tmpQ = new THREE.Quaternion();

function srgb(hex: number): THREE.Color {
  return new THREE.Color().setHex(hex, THREE.SRGBColorSpace);
}

/** Smooth "lumpy" displacement so blobs and rocks look organic (consistent across shared vertices). */
function lumpy(g: THREE.BufferGeometry, amount: number, rnd: Rnd): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const cache = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const k = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    let f = cache.get(k);
    if (f === undefined) { f = 1 + (rnd() - 0.5) * amount; cache.set(k, f); }
    pos.setXYZ(i, pos.getX(i) * f, pos.getY(i) * f, pos.getZ(i) * f);
  }
  return g;
}

/** Random unit vector perpendicular to `d`. */
function perp(d: THREE.Vector3, a: number): THREE.Vector3 {
  const t = Math.abs(d.y) < 0.95 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(d, t).normalize();
  const v = new THREE.Vector3().crossVectors(d, u).normalize();
  return u.multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
}

/** Direction at `angle` from `axis`, around it at azimuth `az`. */
function spread(axis: THREE.Vector3, angle: number, az: number): THREE.Vector3 {
  return axis.clone().multiplyScalar(Math.cos(angle)).addScaledVector(perp(axis, az), Math.sin(angle)).normalize();
}

class Plant {
  private parts: THREE.BufferGeometry[] = [];
  /** Crown volume for AO and normal bending. */
  crown = { c: new THREE.Vector3(0, 8, 0), r: 4, y0: 4, y1: 12 };

  readonly rnd: Rnd;
  readonly lod: number;
  /** Share of the full height at this growth stage (1 = mature). */
  age = 1;
  /** Set by the tree builders that model young forms themselves. */
  aged = false;
  constructor(rnd: Rnd, lod: number) { this.rnd = rnd; this.lod = lod; }

  r(a: number, b: number): number { return a + (b - a) * this.rnd(); }

  add(g: THREE.BufferGeometry, color: (p: THREE.Vector3, n: THREE.Vector3) => THREE.Color, leaf: number, bend = 0): void {
    const geo = g.index ? g.toNonIndexed() : g;
    geo.deleteAttribute('uv');
    geo.computeVertexNormals();
    const pos = geo.getAttribute('position'), nrm = geo.getAttribute('normal');
    const n = pos.count;
    const col = new Float32Array(n * 3), lf = new Float32Array(n);
    const p = new THREE.Vector3(), nn = new THREE.Vector3(), out = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      p.fromBufferAttribute(pos, i); nn.fromBufferAttribute(nrm, i);
      if (bend > 0) {
        out.subVectors(p, this.crown.c).normalize();
        nn.multiplyScalar(1 - bend).addScaledVector(out, bend).normalize();
        nrm.setXYZ(i, nn.x, nn.y, nn.z);
      }
      const c = color(p, nn);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      lf[i] = leaf;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aLeaf', new THREE.BufferAttribute(lf, 1));
    this.parts.push(geo);
  }

  /** Wood: a tapered cylinder from a to b. */
  limb(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, bark: number | ((p: THREE.Vector3) => THREE.Color), sides = 5): void {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    if (len < 1e-3 || r0 < 0.005) return;
    const g = new THREE.CylinderGeometry(Math.max(r1, 0.004), r0, len, sides, 1, true);
    g.translate(0, len / 2, 0);
    g.applyQuaternion(tmpQ.setFromUnitVectors(UP, d.normalize()));
    g.translate(a.x, a.y, a.z);
    const base = typeof bark === 'number' ? srgb(bark) : null;
    this.add(g, (p) => (base ? base.clone().multiplyScalar(0.85 + 0.15 * Math.min(1, p.y / 3)) : (bark as (p: THREE.Vector3) => THREE.Color)(p)), 0);
  }

  /** Foliage clump. */
  blob(c: THREE.Vector3, r: number, color: number, sy = 0.75, detail = 0, bend = 0.65): void {
    const g = lumpy(new THREE.IcosahedronGeometry(r, detail), 0.4, this.rnd);
    g.scale(1, sy, 1);
    g.rotateY(this.rnd() * 6.28);
    g.translate(c.x, c.y, c.z);
    const base = srgb(color).multiplyScalar(0.82 + this.rnd() * 0.3);
    const cr = this.crown;
    this.add(g, (p, n) => {
      const h = THREE.MathUtils.smoothstep(p.y, cr.y0, cr.y1);
      const rad = Math.min(1, Math.hypot(p.x - cr.c.x, p.z - cr.c.z) / Math.max(cr.r, 0.5));
      const ao = 0.6 + 0.26 * h + 0.14 * rad + 0.08 * n.y;
      return base.clone().multiplyScalar(ao);
    }, 1, bend);
  }

  /** Needle pad / frond / blade: a flattened cone lying along `dir`. */
  pad(a: THREE.Vector3, dir: THREE.Vector3, len: number, w: number, color: number, flat = 0.3, sides = 4, leaf = 1, snow = 0): void {
    const g = new THREE.ConeGeometry(w, len, sides, 1, true);
    g.translate(0, len / 2, 0);
    g.scale(1, 1, flat);
    // Lay the flat side horizontal: rotate the cone so its flat axis (z) is "up" after aligning with dir.
    const d = dir.clone().normalize();
    const side = new THREE.Vector3().crossVectors(d, UP);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const nrm = new THREE.Vector3().crossVectors(side, d).normalize();
    const m = new THREE.Matrix4().makeBasis(side, d, nrm);
    g.applyMatrix4(m);
    g.translate(a.x, a.y, a.z);
    const base = srgb(color).multiplyScalar(0.8 + this.rnd() * 0.3);
    const white = srgb(0xe4ebf0);
    const cr = this.crown;
    this.add(g, (p, n) => {
      const h = THREE.MathUtils.smoothstep(p.y, cr.y0, cr.y1);
      const c = base.clone().multiplyScalar(0.6 + 0.35 * h + 0.1 * Math.max(n.y, 0));
      if (snow > 0 && n.y > 0.35) c.lerp(white, snow * 0.6 * THREE.MathUtils.smoothstep(n.y, 0.35, 0.9));
      return c;
    }, leaf, leaf ? 0.3 : 0);
  }

  /** Conifer tier: a jagged, drooping open cone whose rim varies in reach and height. */
  skirt(y: number, R: number, h: number, color: number, droop: number, snow: number, segs: number): void {
    const g = new THREE.ConeGeometry(R, h, segs, 2, true);
    const pos = g.getAttribute('position');
    const cache = new Map<string, [number, number]>();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), yy = pos.getY(i), z = pos.getZ(i);
      const t = (h / 2 - yy) / h; // 0 tip .. 1 rim
      const k = `${x.toFixed(3)},${yy.toFixed(3)},${z.toFixed(3)}`;
      let f = cache.get(k);
      if (!f) { f = [1 + (this.rnd() - 0.5) * 0.7 * t, this.rnd()]; cache.set(k, f); }
      pos.setXYZ(i, x * f[0], yy - droop * h * t * t * (0.6 + 0.8 * f[1]), z * f[0]);
    }
    g.rotateY(this.rnd() * 6.28);
    g.translate(0, y + h * 0.1, 0);
    const base = srgb(color).multiplyScalar(0.85 + this.rnd() * 0.25);
    const white = srgb(0xe4ebf0);
    const cr = this.crown;
    this.add(g, (p, n) => {
      const hh = THREE.MathUtils.smoothstep(p.y, cr.y0, cr.y1);
      const c = base.clone().multiplyScalar(0.62 + 0.3 * hh + 0.12 * Math.max(n.y, 0));
      if (snow > 0 && n.y > 0.25) c.lerp(white, snow * THREE.MathUtils.smoothstep(n.y, 0.25, 0.8));
      return c;
    }, 1, 0.35);
  }

  /**
   * Grow a branch: `segs` segments bending under gravity (droop > 0) or upward
   * (droop < 0), with random wobble; returns the points along it.
   */
  grow(a: THREE.Vector3, dir: THREE.Vector3, len: number, r0: number, r1: number, segs: number, droop: number, wobble: number, bark: number, sides: number): THREE.Vector3[] {
    const pts = [a.clone()];
    const d = dir.clone().normalize();
    let p = a.clone();
    for (let s = 0; s < segs; s++) {
      d.y -= droop / segs;
      d.x += (this.rnd() - 0.5) * wobble; d.z += (this.rnd() - 0.5) * wobble; d.y += (this.rnd() - 0.5) * wobble * 0.5;
      d.normalize();
      const q = p.clone().addScaledVector(d, len / segs);
      this.limb(p, q, THREE.MathUtils.lerp(r0, r1, s / segs), THREE.MathUtils.lerp(r0, r1, (s + 1) / segs), bark, sides);
      pts.push(q);
      p = q;
    }
    return pts;
  }

  build(): THREE.BufferGeometry {
    const g = mergeGeometries(this.parts)!;
    g.computeBoundingSphere();
    return g;
  }
}

// ------------------------------------------------------------------ archetypes

interface ConiferOpts {
  H: number; trunkR: number; bark: number; leaf: number;
  crownBase: number; crownR: number; whorlGap: number; perWhorl: number;
  droop: number; padW: number; envelope: (t: number) => number; snow?: number; irregular?: number; core?: boolean;
}

/** Spruce / fir / redwood / larch / bald cypress: whorls of needle pads around a straight stem. */
function conifer(P: Plant, o: ConiferOpts): void {
  if (P.age < 1) {
    // Young form: one whorl per year of growth so far, branches still alive down to the
    // ground (self-pruning comes with age), slim stem.
    const a = P.age;
    P.aged = true;
    o = { ...o, H: o.H * a, trunkR: o.trunkR * Math.pow(a, 1.2), crownBase: o.crownBase * a * a + 0.03, crownR: o.crownR * Math.pow(a, 0.75),
      whorlGap: o.whorlGap * Math.pow(a, 0.6), irregular: 0 };
  }
  const { rnd } = P;
  const H = o.H;
  P.crown = { c: new THREE.Vector3(0, H * (o.crownBase + 1) / 2, 0), r: o.crownR, y0: H * o.crownBase, y1: H };
  // Stem with a slight wander.
  let p = new THREE.Vector3();
  const tilt = new THREE.Vector3((rnd() - 0.5) * 0.04, 1, (rnd() - 0.5) * 0.04).normalize();
  const segs = P.lod ? 2 : 4;
  for (let s = 0; s < segs; s++) {
    const q = p.clone().addScaledVector(tilt, H / segs);
    q.x += (rnd() - 0.5) * 0.15; q.z += (rnd() - 0.5) * 0.15;
    P.limb(p, q, o.trunkR * (1 - s / segs * 0.85), o.trunkR * (1 - (s + 1) / segs * 0.85), o.bark, P.lod ? 5 : 7);
    p = q;
  }
  const top = p.clone();
  if (o.core !== false) {
    // Dense inner foliage so the crown never looks see-through.
    const cg = new THREE.ConeGeometry(o.crownR * 0.42, H * (1 - o.crownBase) * 0.95, 6, 1, true);
    cg.translate(0, H * o.crownBase + H * (1 - o.crownBase) * 0.95 / 2, 0);
    const dark = srgb(o.leaf).multiplyScalar(0.55);
    P.add(cg, () => dark, 1, 0.5);
  }
  // Whorls: a jagged tier per whorl, plus a few branch pads poking out of it.
  let az = rnd() * 6.28;
  const gap = o.whorlGap * (P.lod ? 1.6 : 1);
  for (let y = H * o.crownBase; y < H * 0.95; y += gap * (0.8 + rnd() * 0.4)) {
    const t = (y - H * o.crownBase) / (H * (1 - o.crownBase));
    const L = o.crownR * o.envelope(t) * (0.8 + rnd() * 0.4);
    const a = new THREE.Vector3(tilt.x * y, y, tilt.z * y);
    if (!o.irregular || rnd() > o.irregular) {
      P.skirt(y, Math.max(0.5 * P.age, L), gap * 2.1, o.leaf, o.droop, o.snow ?? 0, P.lod ? 6 : 9);
    }
    const n = P.lod ? 1 : o.perWhorl;
    for (let k = 0; k < n; k++) {
      az += 2.39996 + (rnd() - 0.5) * 0.5;
      const d = new THREE.Vector3(Math.cos(az), -o.droop * (0.5 + t * 0.2) + (rnd() - 0.5) * 0.2, Math.sin(az)).normalize();
      const len = L * (0.9 + rnd() * 0.45);
      if (!P.lod && len > 1.2) P.limb(a, a.clone().addScaledVector(d, len * 0.7), 0.05 + 0.04 * (1 - t), 0.02, o.bark, 3);
      P.pad(a.clone().addScaledVector(d, len * 0.15), d, len * 0.9, Math.max(0.35, len * o.padW), o.leaf, 0.35, 5, 1, o.snow ?? 0);
    }
  }
  P.pad(top.clone().addScaledVector(UP, -0.6 * P.age), UP, 1.8 * P.age, (o.crownR * 0.18 + 0.15) * (P.age < 1 ? 0.7 : 1), o.leaf, 1, 5, 1, o.snow ?? 0);
}

interface BroadOpts {
  H: number; trunkR: number; leaf: number;
  crownBase: number; crownR: number;
  /** Trunk keeps going up to the top (beech, linden) or forks into leaders (oak). */
  excurrent: boolean; leaders?: number;
  primaries: number; angle: number; droop: number; twigs: number; clump: number; clumpFlat?: number;
  wobble?: number; leafless?: boolean; hanging?: number; flatTop?: number;
}

/** Deciduous / tropical broadleaf trees: recursive branching with leaf clumps at the tips. */
function broadleaf(P: Plant, o: BroadOpts): void {
  if (P.age < 1) {
    // Young form: a single leader with few, steep side branches; it forks, spreads and
    // loses its lower branches only later.
    const a = P.age;
    P.aged = true;
    o = { ...o, H: o.H * a, trunkR: o.trunkR * Math.pow(a, 1.2), crownBase: THREE.MathUtils.lerp(0.12, o.crownBase, a), crownR: o.crownR * Math.pow(a, 0.9),
      excurrent: true, primaries: Math.max(4, Math.round(o.primaries * (0.4 + 0.6 * a))), angle: o.angle * (0.6 + 0.4 * a), twigs: a < 0.3 ? 0 : 1,
      clump: Math.max(o.clump, 0.55), flatTop: 0, hanging: o.hanging ? o.hanging * a : undefined };
  }
  const { rnd } = P;
  const H = o.H, cb = H * o.crownBase;
  P.crown = { c: new THREE.Vector3(0, (cb + H) / 2, 0), r: o.crownR, y0: cb, y1: H };
  const wob = o.wobble ?? 0.25;
  const lean = new THREE.Vector3((rnd() - 0.5) * 0.12, 1, (rnd() - 0.5) * 0.12).normalize();
  // Wood is drawn with color 0 and painted with the species bark at the end (repaintWood).
  P.grow(new THREE.Vector3(), lean, cb, o.trunkR, o.trunkR * 0.72, P.lod ? 1 : 2, 0, wob * 0.3, 0, P.lod ? 5 : 6);
  const fork = new THREE.Vector3(lean.x * cb, cb, lean.z * cb);
  const tips: { p: THREE.Vector3; d: THREE.Vector3; len: number }[] = [];
  const branchOut = (a: THREE.Vector3, d: THREE.Vector3, len: number, r: number, level: number) => {
    const segs = level === 0 ? 2 : 1;
    const pts = P.grow(a, d, len, r, r * 0.45, segs, o.droop * (level + 1) * 0.5, wob, 0, level === 0 ? 5 : 3);
    const end = pts[pts.length - 1];
    const dir = new THREE.Vector3().subVectors(end, pts[pts.length - 2]).normalize();
    if (level < (P.lod ? 0 : 1) && o.twigs > 0) {
      const n = Math.min(o.twigs, 2);
      for (let k = 0; k < n; k++) {
        const t = 0.4 + 0.6 * (k + rnd()) / n;
        const idx = Math.min(pts.length - 2, Math.floor(t * (pts.length - 1)));
        const base = pts[idx].clone().lerp(pts[idx + 1], t * (pts.length - 1) - idx);
        const cd = spread(dir, o.angle * (0.6 + rnd() * 0.5), k * 2.39996 + rnd());
        cd.y += 0.25; cd.normalize();
        branchOut(base, cd, len * (0.45 + rnd() * 0.2), r * 0.45, level + 1);
      }
    }
    tips.push({ p: end, d: dir, len });
    if (level === 0 && (o.twigs === 0 || P.lod)) tips.push({ p: pts[1], d: dir, len: len * 0.7 });
  };

  if (o.excurrent) {
    // Leader continues to the top; primaries leave it along the crown.
    const lead = P.grow(fork, lean, H - cb, o.trunkR * 0.72, o.trunkR * 0.15, P.lod ? 2 : 3, 0, wob * 0.3, 0, 5);
    const n = Math.max(3, Math.round(o.primaries * (P.lod ? 0.6 : 1)));
    for (let k = 0; k < n; k++) {
      const t = (k + rnd() * 0.8) / n;
      const y = cb + (H - cb) * t * 0.92;
      const a = new THREE.Vector3(lean.x * y, y, lean.z * y);
      const env = Math.sin(Math.PI * Math.min(1, 0.15 + t * 0.95)) ** 0.7;
      const d = spread(UP, o.angle + (rnd() - 0.5) * 0.3, k * 2.39996 + rnd() * 0.4);
      branchOut(a, d, o.crownR * env * (0.85 + rnd() * 0.35) + 0.3 * P.age, o.trunkR * 0.35 * (1 - t * 0.6), 0);
    }
    tips.push({ p: lead[lead.length - 1], d: UP.clone(), len: o.crownR * 0.6 });
  } else {
    // Fork into leaders that spread up and out.
    const L = o.leaders ?? 3;
    for (let k = 0; k < L; k++) {
      const d = spread(UP, o.angle * (0.55 + rnd() * 0.4), k * (6.283 / L) + rnd() * 0.8);
      const len = (H - cb) * (0.55 + rnd() * 0.25);
      branchOut(fork, d, len, o.trunkR * 0.6, 0);
    }
    const extra = Math.round(o.primaries * (P.lod ? 0.4 : 0.7));
    for (let k = 0; k < extra; k++) {
      const y = cb * (0.75 + rnd() * 0.25);
      const d = spread(UP, o.angle * (0.9 + rnd() * 0.5), k * 2.39996 + rnd());
      branchOut(new THREE.Vector3(lean.x * y, y, lean.z * y), d, o.crownR * (0.5 + rnd() * 0.4), o.trunkR * 0.3, 0);
    }
  }
  if (o.leafless) return;
  // Foliage clumps at the tips; inner clumps fill the crown.
  const fl = o.clumpFlat ?? 0.7;
  const step = P.lod ? 2 : 1;
  for (let i = 0; i < tips.length; i += step) {
    const t = tips[i];
    let c = t.p.clone();
    if (o.flatTop) c.y = THREE.MathUtils.lerp(c.y, H * 0.95, o.flatTop);
    // Few, large clumps read as a full crown; many small ones look like lollipops.
    const rr = Math.max(0.7 * P.age, t.len * o.clump) * (P.lod ? 1.9 : 1.45) * (0.8 + rnd() * 0.4);
    P.blob(c, rr, o.leaf, fl);
    if (o.hanging && !P.lod) {
      // Weeping curtains.
      for (let k = 0; k < 3; k++) {
        const a = c.clone().add(new THREE.Vector3((rnd() - 0.5) * rr, -rr * 0.3, (rnd() - 0.5) * rr));
        const len = o.hanging * (0.6 + rnd() * 0.5);
        P.pad(a, new THREE.Vector3((rnd() - 0.5) * 0.1, -1, (rnd() - 0.5) * 0.1), len, rr * 0.35, o.leaf, 0.5, 4);
      }
    }
  }
  const inner = P.lod ? 2 : 3;
  for (let k = 0; k < inner; k++) {
    const a = k * 2.39996 + rnd();
    const c = P.crown.c.clone().add(new THREE.Vector3(Math.cos(a) * o.crownR * 0.35, (rnd() - 0.4) * (H - cb) * 0.35, Math.sin(a) * o.crownR * 0.35));
    if (o.flatTop) c.y = THREE.MathUtils.lerp(c.y, H * 0.9, o.flatTop);
    P.blob(c, o.crownR * 0.62, o.leaf, fl * 0.9);
  }
}

/** Paint the stem (grow() paints wood with color 0 = black) with the species bark. */
function repaintWood(g: THREE.BufferGeometry, bark: number | ((p: THREE.Vector3) => THREE.Color)): void {
  const col = g.getAttribute('color') as THREE.BufferAttribute, lf = g.getAttribute('aLeaf'), pos = g.getAttribute('position');
  const p = new THREE.Vector3();
  const base = typeof bark === 'number' ? srgb(bark) : null;
  for (let i = 0; i < col.count; i++) {
    if (lf.getX(i) > 0.5) continue;
    if (col.getX(i) + col.getY(i) + col.getZ(i) > 0) continue;
    p.fromBufferAttribute(pos, i);
    const c = base ? base.clone().multiplyScalar(0.8 + 0.2 * Math.min(1, p.y / 4)) : (bark as (p: THREE.Vector3) => THREE.Color)(p);
    col.setXYZ(i, c.r, c.g, c.b);
  }
}

/** Birch / aspen bark: white with dark horizontal marks. */
const whiteBark = (seed: number) => (p: THREE.Vector3) => {
  const n = Math.sin(p.y * 7.3 + seed) * Math.sin(p.y * 3.1 + seed * 2.1 + Math.atan2(p.z, p.x) * 2);
  const base = p.y < 0.8 ? srgb(0x5a554c) : srgb(0xdedad0);
  return n > 0.55 ? srgb(0x2f2c28) : base;
};

// ------------------------------------------------------------------ species

/**
 * LOD 2, for trees far away (hundreds of meters): a trunk and a crown solid shaped like
 * the species (cone, dome, umbrella, column), sized from the lighter model. ~30 triangles.
 */
function farPlant(species: number, model: number): THREE.BufferGeometry {
  const src = buildPlant(species, model, 1);
  const pos = src.getAttribute('position'), lf = src.getAttribute('aLeaf'), col = src.getAttribute('color');
  const box = new THREE.Box3(), p = new THREE.Vector3(), leaf = new THREE.Color(0, 0, 0), bark = new THREE.Color(0, 0, 0);
  let nl = 0, nb = 0;
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    if (lf.getX(i) > 0.5) { box.expandByPoint(p); leaf.r += col.getX(i); leaf.g += col.getY(i); leaf.b += col.getZ(i); nl++; }
    else { bark.r += col.getX(i); bark.g += col.getY(i); bark.b += col.getZ(i); nb++; }
  }
  src.dispose();
  leaf.multiplyScalar(1 / Math.max(nl, 1)); bark.multiplyScalar(1 / Math.max(nb, 1));
  const P = new Plant(mulberry32(species * 31 + model), 2);
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const R = Math.max(size.x, size.z) * 0.5, y0 = box.min.y, y1 = box.max.y;
  P.crown = { c, r: R, y0, y1 };
  const w = STAGE_HEIGHT[stageOf(model)];
  if (y0 > 0.3) P.add(new THREE.CylinderGeometry(R * 0.05 + 0.08 * w, R * 0.07 + 0.12 * w, y0 + 0.5, 4, 1, true).translate(0, (y0 + 0.5) / 2, 0), () => bark, 0);
  const shape = SPECIES[species].impostor;
  let g: THREE.BufferGeometry;
  if (shape === 0 || shape === 1 || shape === 6) g = new THREE.ConeGeometry(R, y1 - y0, 7, 1, false).translate(c.x, c.y, c.z);
  else {
    g = new THREE.IcosahedronGeometry(1, 0);
    g.scale(R, (y1 - y0) / 2, R);
    g.translate(c.x, c.y, c.z);
  }
  P.add(g, (q, n) => leaf.clone().multiplyScalar(0.75 + 0.3 * THREE.MathUtils.smoothstep(q.y, y0, y1) + 0.1 * n.y), 1, 0.5);
  return P.build();
}

/** Grow one model. `model` selects the life stage and the variant within it (see MODELS in species.ts). */
export function buildPlant(species: number, model: number, lod: number): THREE.BufferGeometry {
  const stage = stageOf(model);
  const variant = stage === 0 ? model : stage === 1 ? model - VARIANTS : model - VARIANTS - YOUNG_VARIANTS;
  if (lod >= 2) return SPECIES[species].impostor >= 0 ? farPlant(species, model) : buildPlant(species, model, 1);
  const rnd = mulberry32((species * 7919 + variant * 104729 + 17) >>> 0);
  const P = new Plant(rnd, lod);
  P.age = STAGE_HEIGHT[stage];
  const s = SPECIES[species];
  const r = (a: number, b: number) => P.r(a, b);
  let bark: number | ((p: THREE.Vector3) => THREE.Color) = 0x4a3a2c;
  switch (species) {
    case Sp.Spruce: case Sp.SnowSpruce:
      conifer(P, { H: r(14, 24) * (species === Sp.SnowSpruce ? 0.8 : 1), trunkR: 0.32, bark: 0x3e2e24, leaf: s.leaf, crownBase: r(0.04, 0.15), crownR: r(2.6, 3.6),
        whorlGap: 1.5, perWhorl: 2, droop: 0.35, padW: 0.35, envelope: (t) => Math.pow(1 - t, 0.95) + 0.08, snow: species === Sp.SnowSpruce ? 0.6 : 0 });
      bark = 0x3e2e24; break;
    case Sp.Fir:
      conifer(P, { H: r(14, 22), trunkR: 0.3, bark: 0x4f4a46, leaf: s.leaf, crownBase: r(0.05, 0.12), crownR: r(2.4, 3.2),
        whorlGap: 1.3, perWhorl: 2, droop: 0.1, padW: 0.4, envelope: (t) => Math.pow(1 - t, 1.1) + 0.06 });
      bark = 0x4f4a46; break;
    case Sp.DouglasFir:
      conifer(P, { H: r(24, 36), trunkR: 0.55, bark: 0x5a3e2c, leaf: s.leaf, crownBase: r(0.25, 0.4), crownR: r(3.4, 4.6),
        whorlGap: 1.8, perWhorl: 3, droop: 0.3, padW: 0.35, envelope: (t) => Math.pow(1 - t, 0.8) * (0.8 + 0.4 * Math.sin(t * 9)), irregular: 0.25 });
      bark = 0x5a3e2c; break;
    case Sp.Redwood:
      conifer(P, { H: r(40, 58), trunkR: 1.25, bark: 0x7a3e26, leaf: s.leaf, crownBase: r(0.38, 0.5), crownR: r(4, 5.5),
        whorlGap: 2.2, perWhorl: 3, droop: 0.35, padW: 0.35, envelope: (t) => Math.pow(1 - t, 0.7) + 0.1, irregular: 0.2 });
      bark = 0x7a3e26; break;
    case Sp.Larch:
      conifer(P, { H: r(15, 22), trunkR: 0.3, bark: 0x5a4434, leaf: s.leaf, crownBase: r(0.15, 0.3), crownR: r(2.4, 3.2),
        whorlGap: 1.6, perWhorl: 3, droop: -0.05, padW: 0.3, envelope: (t) => Math.pow(1 - t, 0.9) + 0.05, irregular: 0.3 });
      bark = 0x5a4434; break;
    case Sp.BaldCypress:
      conifer(P, { H: r(16, 24), trunkR: 0.5, bark: 0x6a5240, leaf: s.leaf, crownBase: r(0.35, 0.5), crownR: r(3.5, 5),
        whorlGap: 1.8, perWhorl: 3, droop: 0.05, padW: 0.4, envelope: (t) => 0.6 + 0.4 * Math.sin(Math.PI * Math.min(1, t * 1.1)), irregular: 0.3 });
      // Flared, buttressed base.
      for (let k = 0; k < 5; k++) P.pad(new THREE.Vector3(), new THREE.Vector3(Math.cos(k * 1.26) * 0.5, 1, Math.sin(k * 1.26) * 0.5), 2.6, 0.9, 0x6a5240, 0.5, 4, 0);
      bark = 0x6a5240; break;
    case Sp.ScotsPine: case Sp.Ponderosa: {
      // Tall bare trunk, open irregular crown of needle tufts on upturned branches.
      const pond = species === Sp.Ponderosa;
      const H = pond ? r(20, 30) : r(14, 22);
      bark = pond ? 0x9a5a34 : (p: THREE.Vector3) => (p.y > H * 0.5 ? srgb(0xb06a3a) : srgb(0x5a4034));
      broadleaf(P, { H, trunkR: pond ? 0.5 : 0.35, leaf: s.leaf, crownBase: r(0.55, 0.72), crownR: r(2.8, 4.2), excurrent: true,
        primaries: 9, angle: r(0.9, 1.25), droop: -0.15, twigs: 2, clump: 0.6, clumpFlat: 0.55, wobble: 0.35 });
      break;
    }
    case Sp.Cedar: {
      bark = 0x5a4232;
      const H = r(12, 20);
      broadleaf(P, { H, trunkR: 0.5, leaf: s.leaf, crownBase: r(0.2, 0.35), crownR: r(4, 6), excurrent: true,
        primaries: 8, angle: 1.45, droop: 0.05, twigs: 3, clump: 0.7, clumpFlat: 0.32, wobble: 0.2 });
      break;
    }
    case Sp.Cypress: {
      bark = 0x4a3828;
      const H = r(10, 18), W = r(1.1, 1.6);
      P.crown = { c: new THREE.Vector3(0, H * 0.5, 0), r: W, y0: -H * 0.6, y1: H };
      P.limb(new THREE.Vector3(), new THREE.Vector3(0, 1.5, 0), 0.25, 0.18, 0, 6);
      // A tall spindle of overlapping clumps.
      const n = lod ? 5 : 11;
      for (let k = 0; k < n; k++) {
        const t = k / (n - 1);
        const env = Math.sin(Math.PI * (0.12 + t * 0.85)) ** 0.8;
        const rr = W * (0.35 + 0.75 * env) * r(0.85, 1.1) * (lod ? 1.25 : 1);
        P.blob(new THREE.Vector3((rnd() - 0.5) * 0.35, 1.2 + t * (H - 1.8), (rnd() - 0.5) * 0.35), rr, s.leaf, 1.7, 0, 0.75);
      }
      break;
    }
    case Sp.Oak: case Sp.OldOak:
      bark = 0x4d3c2e;
      broadleaf(P, { H: species === Sp.OldOak ? r(15, 22) : r(10, 17), trunkR: species === Sp.OldOak ? 0.9 : 0.45, leaf: s.leaf,
        crownBase: r(0.2, 0.35), crownR: species === Sp.OldOak ? r(7, 10) : r(4, 6), excurrent: false, leaders: species === Sp.OldOak ? 4 : 3,
        primaries: 5, angle: r(0.8, 1.15), droop: 0.15, twigs: 3, clump: 0.42, wobble: 0.4 });
      break;
    case Sp.Beech: case Sp.Linden: case Sp.Mahogany: {
      bark = species === Sp.Beech ? 0x6e6a62 : species === Sp.Linden ? 0x5a4c40 : 0x6a5040;
      const H = species === Sp.Mahogany ? r(20, 30) : species === Sp.Beech ? r(18, 28) : r(16, 24);
      broadleaf(P, { H, trunkR: 0.45, leaf: s.leaf, crownBase: r(0.3, 0.45), crownR: r(4.5, 6.5), excurrent: true,
        primaries: 8, angle: r(0.75, 1.0), droop: 0.08, twigs: 3, clump: 0.38, wobble: 0.25 });
      break;
    }
    case Sp.Birch: case Sp.Aspen: {
      bark = whiteBark(variant);
      broadleaf(P, { H: species === Sp.Aspen ? r(11, 18) : r(12, 20), trunkR: 0.2, leaf: s.leaf, crownBase: r(0.3, 0.45),
        crownR: species === Sp.Aspen ? r(2, 2.8) : r(2.2, 3.2), excurrent: true, primaries: 8, angle: r(0.45, 0.65), droop: species === Sp.Birch ? 0.25 : 0,
        twigs: 2, clump: 0.38, clumpFlat: 1.05, wobble: 0.3 });
      break;
    }
    case Sp.Maple: case Sp.Cherry:
      bark = species === Sp.Cherry ? 0x4a3030 : 0x4a3628;
      broadleaf(P, { H: species === Sp.Cherry ? r(6, 10) : r(12, 18), trunkR: species === Sp.Cherry ? 0.3 : 0.4, leaf: s.leaf,
        crownBase: r(0.25, 0.4), crownR: species === Sp.Cherry ? r(3.2, 4.5) : r(4, 5.5), excurrent: false, leaders: 3,
        primaries: 5, angle: r(0.75, 1.0), droop: 0.05, twigs: 3, clump: 0.45, clumpFlat: species === Sp.Cherry ? 0.6 : 0.8, wobble: 0.35 });
      break;
    case Sp.Willow:
      bark = 0x4a3e2c;
      broadleaf(P, { H: r(9, 14), trunkR: 0.5, leaf: s.leaf, crownBase: r(0.25, 0.35), crownR: r(4.5, 6), excurrent: false, leaders: 4,
        primaries: 4, angle: 1.0, droop: 0.4, twigs: 2, clump: 0.35, hanging: 4.5, wobble: 0.3 });
      break;
    case Sp.LiveOak:
      bark = 0x3e342c;
      broadleaf(P, { H: r(9, 14), trunkR: 0.7, leaf: s.leaf, crownBase: r(0.15, 0.25), crownR: r(8, 11), excurrent: false, leaders: 5,
        primaries: 4, angle: 1.3, droop: 0.12, twigs: 3, clump: 0.36, clumpFlat: 0.5, wobble: 0.45, flatTop: 0.35 });
      break;
    case Sp.Olive:
      bark = 0x6a6052;
      broadleaf(P, { H: r(5, 8), trunkR: 0.4, leaf: s.leaf, crownBase: r(0.25, 0.4), crownR: r(2.8, 3.8), excurrent: false, leaders: 3,
        primaries: 3, angle: 0.9, droop: 0.05, twigs: 2, clump: 0.5, clumpFlat: 0.65, wobble: 0.6 });
      break;
    case Sp.Acacia:
      bark = 0x5a4532;
      broadleaf(P, { H: r(7, 11), trunkR: 0.3, leaf: s.leaf, crownBase: r(0.3, 0.45), crownR: r(4.5, 6.5), excurrent: false, leaders: 4,
        primaries: 2, angle: r(0.7, 0.95), droop: -0.05, twigs: 2, clump: 0.55, clumpFlat: 0.25, wobble: 0.25, flatTop: 0.85 });
      break;
    case Sp.Kapok:
      bark = 0x6e665a;
      broadleaf(P, { H: r(32, 45), trunkR: 0.9, leaf: s.leaf, crownBase: r(0.65, 0.75), crownR: r(9, 13), excurrent: false, leaders: 5,
        primaries: 3, angle: 1.15, droop: 0.02, twigs: 3, clump: 0.4, clumpFlat: 0.45, wobble: 0.25, flatTop: 0.6 });
      for (let k = 0; k < 5; k++) P.pad(new THREE.Vector3(), new THREE.Vector3(Math.cos(k * 1.26 + 0.3) * 0.6, 1, Math.sin(k * 1.26 + 0.3) * 0.6), 5, 2.2, 0x6e665a, 0.12, 3, 0);
      break;
    case Sp.Mangrove: {
      bark = 0x5a4a3a;
      const roots = lod ? 4 : 8;
      for (let k = 0; k < roots; k++) {
        const a = k / roots * 6.28 + rnd() * 0.5, R = r(1.2, 2.2);
        P.grow(new THREE.Vector3(0, r(1.2, 2.2), 0), new THREE.Vector3(Math.cos(a), 0.2, Math.sin(a)), R + 1.2, 0.1, 0.07, 3, 1.6, 0.1, 0, 3);
      }
      broadleaf(P, { H: r(6, 10), trunkR: 0.28, leaf: s.leaf, crownBase: r(0.35, 0.5), crownR: r(3, 4.5), excurrent: false, leaders: 3,
        primaries: 3, angle: 0.95, droop: 0.05, twigs: 2, clump: 0.5, clumpFlat: 0.6, wobble: 0.35 });
      break;
    }
    case Sp.Baobab: {
      bark = 0x8a7a68;
      const H = r(9, 14), R = r(1.2, 2.0);
      P.crown = { c: new THREE.Vector3(0, H, 0), r: 4, y0: H - 2, y1: H + 2 };
      const t = new THREE.CylinderGeometry(R * 0.55, R, H, lod ? 7 : 10, 4, true);
      const pos = t.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i) / H + 0.5, f = 1 + Math.sin(y * Math.PI) * 0.3;
        pos.setXYZ(i, pos.getX(i) * f, pos.getY(i), pos.getZ(i) * f);
      }
      t.translate(0, H / 2, 0);
      P.add(t, (p) => srgb(0x8a7a68).multiplyScalar(0.85 + 0.15 * Math.sin(p.y * 2 + Math.atan2(p.z, p.x) * 5)), 0, 0);
      const n = lod ? 4 : 7;
      for (let k = 0; k < n; k++) {
        const d = spread(UP, r(0.7, 1.2), k * 2.39996);
        const pts = P.grow(new THREE.Vector3(0, H - 0.3, 0), d, r(2.5, 4.5), 0.35, 0.12, 2, -0.2, 0.5, 0, 4);
        P.blob(pts[pts.length - 1], r(0.9, 1.4), s.leaf, 0.5, 0, 0.4);
      }
      break;
    }
    case Sp.Palm: {
      bark = 0x7a6248;
      const H = r(8, 14), bendDir = rnd() * 6.28, curve = r(0.15, 0.45);
      const d = new THREE.Vector3(Math.cos(bendDir) * curve, 1, Math.sin(bendDir) * curve).normalize();
      const pts = P.grow(new THREE.Vector3(), d, H, 0.3, 0.2, lod ? 3 : 6, -curve * 0.5, 0.05, 0, 6);
      const top = pts[pts.length - 1];
      P.crown = { c: top.clone(), r: 4, y0: top.y - 2, y1: top.y + 1 };
      const fronds = lod ? 6 : 10;
      for (let k = 0; k < fronds; k++) {
        const az = k * 2.39996 + rnd() * 0.3;
        const fd = new THREE.Vector3(Math.cos(az), r(-0.1, 0.45), Math.sin(az)).normalize();
        const fp = P.grow(top, fd, r(4, 5.5), 0.06, 0.02, lod ? 2 : 3, 1.0, 0.05, 0, 3);
        for (let i = 0; i < fp.length - 1; i++) {
          const dd = new THREE.Vector3().subVectors(fp[i + 1], fp[i]);
          P.pad(fp[i], dd, dd.length() * 1.15, 1.3 - i * 0.2, s.leaf, 0.15, 4);
        }
      }
      P.blob(top, 0.45, 0x6a5a30, 1, 0, 0);
      break;
    }
    case Sp.Bamboo: {
      const culms = lod ? 5 : r(8, 14);
      P.crown = { c: new THREE.Vector3(0, 8, 0), r: 2, y0: 4, y1: 14 };
      for (let i = 0; i < culms; i++) {
        const a = rnd() * 6.28, rr = rnd() * 1.0, h = r(9, 15);
        const base = new THREE.Vector3(Math.cos(a) * rr, 0, Math.sin(a) * rr);
        const d = new THREE.Vector3(Math.cos(a) * 0.08, 1, Math.sin(a) * 0.08).normalize();
        const pts = P.grow(base, d, h, 0.11, 0.07, lod ? 2 : 4, -0.05, 0.03, 0, 4);
        for (let k = 2; k < pts.length; k++) {
          const az = rnd() * 6.28;
          P.pad(pts[k], new THREE.Vector3(Math.cos(az), -0.2, Math.sin(az)), r(1.8, 2.8), 0.7, i % 2 ? s.leaf : 0x5c8a2e, 0.2, 4);
          P.pad(pts[k], new THREE.Vector3(-Math.cos(az), -0.1, -Math.sin(az)), r(1.4, 2.2), 0.6, s.leaf, 0.2, 4);
        }
      }
      bark = (p: THREE.Vector3) => srgb(Math.floor(p.y * 2) % 2 ? 0x7f9a3c : 0x6f8c34);
      break;
    }
    case Sp.DeadTree:
      bark = rnd() < 0.5 ? 0x6b625a : 0x8a8478;
      broadleaf(P, { H: r(7, 13), trunkR: 0.3, leaf: 0, crownBase: r(0.3, 0.5), crownR: r(2.5, 4), excurrent: rnd() < 0.5, leaders: 3,
        primaries: 5, angle: r(0.6, 1.0), droop: 0.1, twigs: 2, clump: 0, wobble: 0.5, leafless: true });
      break;
    case Sp.JoshuaTree: {
      bark = 0x6a5c48;
      const pts = P.grow(new THREE.Vector3(), UP, r(1.8, 3), 0.3, 0.22, 2, 0, 0.2, 0, 5);
      P.crown = { c: new THREE.Vector3(0, 4, 0), r: 2, y0: 2, y1: 6 };
      const arms = Math.round(r(2, 5));
      for (let k = 0; k < arms; k++) {
        const ap = P.grow(pts[pts.length - 1], spread(UP, r(0.4, 0.9), k * 2.39996), r(1.2, 2.4), 0.18, 0.12, 2, -0.3, 0.4, 0, 4);
        const tip = ap[ap.length - 1];
        for (let j = 0; j < (lod ? 3 : 7); j++) P.pad(tip, spread(UP, r(0, 1.4), j * 2.39996), r(0.5, 0.8), 0.08, s.leaf, 1, 3);
      }
      break;
    }
    case Sp.Bush: case Sp.DryBush: {
      const dry = species === Sp.DryBush;
      bark = dry ? 0x6a5a48 : 0x4a3a2c;
      const R = r(0.7, 1.4);
      P.crown = { c: new THREE.Vector3(0, R * 0.5, 0), r: R, y0: 0, y1: R * 1.3 };
      const stems = Math.round(r(3, 6));
      for (let k = 0; k < stems; k++) {
        const d = spread(UP, r(0.35, 1.0), k * 2.39996);
        const pts = P.grow(new THREE.Vector3(), d, R * r(0.7, 1.1), 0.05, 0.02, 2, dry ? 0 : 0.15, 0.5, 0, 3);
        const c = pts[1].clone().lerp(pts[2], 0.6);
        if (!dry) P.blob(c, R * r(0.5, 0.75), s.leaf, 0.7, 0, 0.6);
        else if (rnd() < 0.6) P.blob(pts[2], R * 0.25, s.leaf, 0.7, 0, 0.3);
      }
      if (!dry) P.blob(new THREE.Vector3(0, R * 0.35, 0), R * 0.75, s.leaf, 0.65, 0, 0.6);
      break;
    }
    case Sp.Juniper: {
      bark = 0x6a5444;
      P.crown = { c: new THREE.Vector3(0, 1.6, 0), r: 1.4, y0: 0, y1: 3.5 };
      const stems = Math.round(r(2, 4));
      for (let k = 0; k < stems; k++) {
        const pts = P.grow(new THREE.Vector3(), spread(UP, r(0.2, 0.7), k * 2.39996), r(1.5, 3), 0.15, 0.06, 3, -0.1, 0.8, 0, 4);
        for (let i = 0; i < pts.length; i++) P.blob(pts[i].clone().add(new THREE.Vector3(0, 0.3, 0)), r(0.8, 1.2) * (1 - i * 0.18), s.leaf, 0.9, 0, 0.6);
      }
      break;
    }
    case Sp.Fern: {
      const n = Math.round(r(6, 10));
      P.crown = { c: new THREE.Vector3(0, 0.2, 0), r: 1, y0: 0, y1: 0.8 };
      for (let k = 0; k < n; k++) {
        const az = k * 2.39996 + rnd() * 0.4;
        const fp = P.grow(new THREE.Vector3(), new THREE.Vector3(Math.cos(az) * 0.6, 1, Math.sin(az) * 0.6), r(0.8, 1.3), 0.015, 0.008, 2, 1.1, 0.1, 0, 3);
        for (let i = 0; i < fp.length - 1; i++) {
          const dd = new THREE.Vector3().subVectors(fp[i + 1], fp[i]);
          P.pad(fp[i], dd, dd.length() * 1.1, 0.22 - i * 0.06, s.leaf, 0.12, 3);
        }
      }
      bark = 0x3a5a24;
      break;
    }
    case Sp.Reed: {
      const n = Math.round(r(9, 16));
      P.crown = { c: new THREE.Vector3(0, 1, 0), r: 0.8, y0: 0, y1: 2.2 };
      for (let k = 0; k < n; k++) {
        const a = rnd() * 6.28, rr = rnd() * 0.7, h = r(1.3, 2.4);
        const base = new THREE.Vector3(Math.cos(a) * rr, 0, Math.sin(a) * rr);
        P.pad(base, new THREE.Vector3((rnd() - 0.5) * 0.25, 1, (rnd() - 0.5) * 0.25), h, 0.05, s.leaf, 1, 3);
        if (k % 4 === 0) P.blob(base.clone().add(new THREE.Vector3(0, h * 0.82, 0)), 0.07, 0x5a3a24, 3, 0, 0);
      }
      bark = 0x6f8a3a;
      break;
    }
    case Sp.Heather: {
      P.crown = { c: new THREE.Vector3(0, 0.1, 0), r: 0.8, y0: 0, y1: 0.6 };
      const n = Math.round(r(2, 4));
      for (let k = 0; k < n; k++) {
        const c = new THREE.Vector3((rnd() - 0.5) * 1.0, 0.18, (rnd() - 0.5) * 1.0);
        P.blob(c, r(0.35, 0.6), rnd() < 0.6 ? s.leaf : 0x6d5a52, 0.55, 1, 0.5);
      }
      break;
    }
    case Sp.Yucca: {
      P.crown = { c: new THREE.Vector3(0, 0.4, 0), r: 0.8, y0: 0, y1: 1.2 };
      const n = lod ? 8 : 16;
      for (let k = 0; k < n; k++) P.pad(new THREE.Vector3(0, 0.1, 0), spread(UP, r(0.2, 1.3), k * 2.39996), r(0.7, 1.2), 0.06, s.leaf, 1, 3);
      if (rnd() < 0.5) P.pad(new THREE.Vector3(0, 0.3, 0), UP, r(1.5, 2.2), 0.05, 0xe8e0b0, 1, 3);
      break;
    }
    case Sp.Log: {
      bark = rnd() < 0.5 ? 0x5a4632 : 0x8a8478;
      const len = r(4, 9), rr = r(0.3, 0.5);
      const a = new THREE.Vector3(-len / 2, rr * 0.8, 0), b = new THREE.Vector3(len / 2, rr * 0.7, 0);
      P.limb(a, b, rr, rr * 0.8, 0, 7);
      for (let k = 0; k < 3; k++) {
        const t = rnd();
        const p = a.clone().lerp(b, t);
        P.limb(p, p.clone().add(new THREE.Vector3(r(-0.3, 0.3), r(0.3, 0.9), r(-0.6, 0.6))), 0.1, 0.05, 0, 4);
      }
      P.crown = { c: new THREE.Vector3(0, 0, 0), r: 3, y0: 0, y1: 1 };
      for (let k = 0; k < 4; k++) P.blob(a.clone().lerp(b, rnd()).add(new THREE.Vector3(0, rr * 0.9, 0)), rr * 0.7, s.leaf, 0.35, 0, 0.3);
      break;
    }
    case Sp.Cactus: {
      const H = r(3, 6), col = 0x4c7438;
      const body = new THREE.CapsuleGeometry(0.4, H - 0.8, 3, 8);
      body.translate(0, H / 2, 0);
      P.crown = { c: new THREE.Vector3(0, H / 2, 0), r: 1, y0: 0, y1: H };
      const add = P.add.bind(P);
      add(body, (p) => srgb(col).multiplyScalar(0.8 + 0.2 * Math.sin(Math.atan2(p.z, p.x) * 8)), 0, 0);
      const arms = Math.floor(r(0, 4));
      for (let k = 0; k < arms; k++) {
        const a = rnd() * 6.28, y = r(1.4, H * 0.7), up = r(0.8, 2);
        const ax = Math.cos(a), az = Math.sin(a);
        const j = new THREE.CapsuleGeometry(0.26, 0.6, 3, 6);
        j.rotateZ(Math.PI / 2); j.rotateY(-a); j.translate(ax * 0.6, y, az * 0.6);
        add(j, () => srgb(col), 0, 0);
        const arm = new THREE.CapsuleGeometry(0.28, up, 3, 6);
        arm.translate(ax * 0.95, y + up / 2, az * 0.95);
        add(arm, () => srgb(col).multiplyScalar(0.92), 0, 0);
      }
      break;
    }
    case Sp.Boulder: {
      const g = lumpy(new THREE.IcosahedronGeometry(1.4, 1), 0.6, rnd);
      g.scale(r(0.9, 1.5), r(0.45, 0.9), r(0.8, 1.2));
      g.rotateY(rnd() * 6.28);
      g.translate(0, 0.35, 0);
      const base = srgb([0x7d7a74, 0x8a857c, 0x6e6c68][variant % 3]);
      P.add(g, (_p, n) => base.clone().multiplyScalar(0.75 + 0.25 * n.y), 0, 0);
      // Moss on top of some rocks.
      if (rnd() < 0.4) P.blob(new THREE.Vector3(0, 0.9, 0), 0.9, 0x4a6a2a, 0.25, 0, 0);
      break;
    }
  }
  const g = P.build();
  repaintWood(g, bark);
  // Plants without a young form of their own are simply smaller.
  if (P.age < 1 && !P.aged) g.scale(P.age, P.age, P.age);
  return g;
}
