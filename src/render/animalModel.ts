import * as THREE from 'three';
import type { AnimalLook } from '../world/animalSpecies.ts';
import { lerp, smoothstep } from '../world/noise.ts';

/**
 * Animal bodies, built from the measures in animalSpecies.ts: smooth tubes along the spine, legs,
 * tail, horns... facing +z, feet at y = 0, in meters.
 *
 * Attributes for the vertex shader (animals.ts):
 * aRig  = (part, value, pivot y, pivot z); part 1 leg: value = step phase; 2 neck and head:
 *         value = share of the neck's bend; 3 tail: share of the swing; 5 swimmer: share of the beat;
 *         6 the same, but sideways
 * aKnee = (knee height, step phase when galloping)
 */
export const PART = { body: 0, leg: 1, neck: 2, tail: 3, swim: 5, side: 6 };
const PATTERN = { stripes: 1, patches: 2, rosettes: 3, tiger: 4, spots: 5 };

type V3 = [number, number, number];
type Rig = [number, number, number, number, number, number];
const BODY: Rig = [0, 0, 0, 0, 0, 0];
interface Ring { p: V3; rx: number; ry: number; top: number; bot?: number; rig?: Rig }

class Builder {
  pos: number[] = []; col: number[] = []; rig: number[] = []; knee: number[] = []; pat: number[] = []; index: number[] = [];
  private a = new THREE.Color(); private b = new THREE.Color();
  vertex(p: V3, hex: number, rig: Rig, pattern = 0): number {
    this.a.setHex(hex);
    this.pos.push(...p); this.col.push(this.a.r, this.a.g, this.a.b); this.rig.push(rig[0], rig[1], rig[2], rig[3]); this.knee.push(rig[4], rig[5]); this.pat.push(pattern);
    return this.pos.length / 3 - 1;
  }
  /** A tube through rings; each ring is an ellipse across the path. Closed at both ends. */
  tube(rings: Ring[], sides = 10, pattern = 0, rig: Rig = BODY): void {
    const n = rings.length, start = this.pos.length / 3, d = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), last = new THREE.Vector3(), c = new THREE.Color();
    rings.forEach((r, i) => {
      const a = rings[Math.max(0, i - 1)].p, b = rings[Math.min(n - 1, i + 1)].p;
      d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      side.set(1, 0, 0).addScaledVector(d, -d.x);
      if (side.lengthSq() < 0.05) side.set(0, 0, 1).addScaledVector(d, -d.z);
      side.normalize(); up.crossVectors(d, side); // The first ring decides where "up" is; the others follow without a twist.
      if (i ? up.dot(last) < 0 : Math.abs(d.y) > 0.8 ? up.z > 0 : up.y < 0) { up.negate(); side.negate(); }
      last.copy(up);
      for (let s = 0; s < sides; s++) {
        const t = (s / sides) * Math.PI * 2, x = Math.sin(t) * r.rx, y = Math.cos(t) * r.ry;
        this.vertex([r.p[0] + side.x * x + up.x * y, r.p[1] + side.y * x + up.y * y, r.p[2] + side.z * x + up.z * y], r.top, r.rig ?? rig, pattern);
        if (r.bot !== undefined) { // belly color fades in on the lower side
          this.a.setHex(r.top); this.b.setHex(r.bot); c.lerpColors(this.a, this.b, smoothstep(0.15, 0.75, -Math.cos(t)));
          this.col.splice(-3, 3, c.r, c.g, c.b);
        }
      }
    });
    for (let i = 0; i + 1 < n; i++) for (let s = 0; s < sides; s++) {
      const a = start + i * sides + s, b = start + i * sides + (s + 1) % sides;
      this.index.push(a, a + sides, b, b, a + sides, b + sides);
    }
    for (const [i, flip] of [[0, false], [n - 1, true]] as const) {
      const r = rings[i], m = this.vertex(r.p, r.top, r.rig ?? rig, pattern);
      for (let s = 0; s < sides; s++) { const a = start + i * sides + s, b = start + i * sides + (s + 1) % sides; this.index.push(m, flip ? b : a, flip ? a : b); }
    }
  }
  /** A tapering tube without belly color (legs, horns, tails). */
  limb(points: V3[], radii: number[], hex: number | number[], rig: Rig | ((i: number) => Rig), sides = 6, pattern = 0): void {
    this.tube(points.map((p, i) => ({ p, rx: radii[i], ry: radii[i], top: Array.isArray(hex) ? hex[i] : hex, rig: typeof rig === 'function' ? rig(i) : rig })), sides, pattern);
  }
  /** Thin flat piece (ears, fins, manes): a fan around its first point. */
  sheet(points: V3[], hex: number, rig: Rig, pattern = 0): void {
    const v = points.map((p) => this.vertex(p, hex, rig, pattern));
    for (let i = 1; i + 1 < v.length; i++) this.index.push(v[0], v[i], v[i + 1]);
  }
  done(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const set = (name: string, a: number[], n: number) => g.setAttribute(name, new THREE.Float32BufferAttribute(a, n));
    set('position', this.pos, 3); set('color', this.col, 3); set('aRig', this.rig, 4); set('aKnee', this.knee, 2); set('aPat', this.pat, 1);
    g.setIndex(this.index);
    g.computeVertexNormals();
    return g;
  }
}

/** `userData`: `bow` = angle (rad) that brings the muzzle to the ground, `leg` = leg length. */
export function animalGeometry(k: AnimalLook): THREE.BufferGeometry {
  const b = new Builder();
  if (k.plan === 'fish') fish(b, k);
  else if (k.plan === 'penguin') penguin(b, k);
  else if (k.plan === 'seal') seal(b, k);
  else if (k.plan === 'turtle') turtle(b, k);
  else if (k.plan === 'strider') return strider(b, k);
  else return quad(b, k);
  const g = b.done();
  g.userData = { bow: 0, leg: k.h };
  return g;
}

function quad(b: Builder, k: AnimalLook): THREE.BufferGeometry {
  const { h, len: L, deep: D, wide: W } = k, hip = k.hip ?? 1, hump = k.hump ?? 0, pat = k.pattern ? PATTERN[k.pattern] : 0;
  const zc = L / 2, zr = -L / 2, yBack = h * 1.04, top = (u: number) => lerp(yBack * hip, yBack, u); // back line, 0 rump .. 1 shoulder
  const trunk = (u: number, deep: number, wide: number, extra = 0): Ring => ({ p: [0, top(u) - deep + extra / 2, lerp(zr, zc, u)], rx: wide, ry: deep + extra / 2, top: k.back, bot: k.belly });
  const nz = zc - D * 0.35, ny = yBack - Math.max(D * 0.75, k.neckR), cu = Math.cos(k.up), su = Math.sin(k.up);
  const neckAt = (u: number): V3 => [0, ny + su * k.neck * u + Math.sin(u * Math.PI) * k.neck * 0.05, nz + cu * k.neck * u + D * 0.25 * (1 - u)];
  const N = (u: number): Rig => [PART.neck, u, ny, nz, 0, 0];
  const poll = neckAt(1), R = k.headR, H = k.head, dip = k.upright ? 0.15 : k.h < 0.4 && k.head > 0.5 ? 0.06 : 0.42; // the head points a little down
  const along = (d: number, up = 0): V3 => [0, poll[1] - Math.sin(dip) * d + Math.cos(dip) * up, poll[2] + Math.cos(dip) * d + Math.sin(dip) * up];
  const face = k.face ?? k.headC, HEAD = N(1);

  const back: Ring[] = k.humps === 2
    ? [trunk(0.18, D * 0.92, W * 0.95), trunk(0.3, D, W, hump), trunk(0.4, D, W, hump * 0.35), trunk(0.52, D, W), trunk(0.62, D, W, hump * 0.4), trunk(0.72, D * 1.02, W, hump), trunk(0.86, D, W * 0.95, hump * 0.1)]
    : [trunk(0.22, D * 0.92, W * 0.98), trunk(0.45, D, W), trunk(0.68, D * 1.04, W * 1.02, hump * (L > 1.5 && hump > 0.4 ? 1 : 0.6)), trunk(0.85, D, W * 0.95, hump * (hump > 0.4 ? 0.1 : 1))];
  // Trunk, neck and head in one smooth tube.
  b.tube([
    { ...trunk(0, D * 0.35, W * 0.4), p: [0, top(0) - D * 0.6, zr - D * 0.12] },
    trunk(0.06, D * 0.72, W * 0.82), ...back,
    { p: [0, ny, nz + D * 0.1], rx: Math.max(k.neckR * 1.15, W * 0.72), ry: Math.max(k.neckR * 1.3, D * 0.75), top: k.back, bot: k.belly, rig: N(0.05) },
    { p: neckAt(0.35), rx: k.neckR, ry: k.neckR * 1.18, top: k.back, bot: k.belly, rig: N(0.4) },
    { p: neckAt(0.75), rx: k.neckR * 0.82, ry: k.neckR * 0.95, top: k.back, bot: k.belly, rig: N(0.8) },
  ], 12, pat);
  b.tube([
    { p: neckAt(0.7), rx: k.neckR * 0.78, ry: k.neckR * 0.85, top: k.back, rig: N(0.76) },
    { p: along(-R * 0.35), rx: R * 0.86, ry: R * 0.95, top: k.headC, rig: HEAD },
    { p: along(H * 0.22), rx: R, ry: R * 1.08, top: k.headC, rig: HEAD },
    { p: along(H * 0.5), rx: lerp(R, R * k.snout, 0.6), ry: lerp(R, R * k.snout, 0.5), top: k.headC, rig: HEAD },
    { p: along(H * 0.62), rx: lerp(R, R * k.snout, 0.85), ry: lerp(R, R * k.snout, 0.8), top: face, rig: HEAD },
    { p: along(H * 0.95), rx: R * k.snout * 0.82, ry: R * k.snout * 0.85, top: face, rig: HEAD },
    { p: along(H * 1.02), rx: R * k.snout * 0.45, ry: R * k.snout * 0.45, top: 0x1c1816, rig: HEAD },
  ], 10, pat === 2 ? 0 : pat);
  // Eyes, ears.
  for (const s of [-1, 1]) {
    const e = along(H * 0.3, R * 0.42), er = Math.max(0.011, R * 0.13);
    b.limb([[s * R * 0.78, e[1], e[2]], [s * (R * 0.95 + er * 0.4), e[1], e[2]]], [er, er * 0.7], 0x0c0a08, HEAD, 5);
    if (k.mask !== undefined) b.limb([[s * R * 0.62, e[1] - R * 0.06, e[2]], [s * R * 0.92, e[1] - R * 0.08, e[2]], [s * R * 0.98, e[1] - R * 0.08, e[2]]], [R * 0.3, R * 0.3, R * 0.16], k.mask, HEAD, 7);
    if (k.ear > 0) {
      const q = along(-R * 0.1, R * 0.7), w = k.ear * (k.trunk ? 0.55 : 0.27);
      if (k.trunk) b.sheet([[s * R * 0.8, q[1], q[2]], [s * (R + w * 0.5), q[1] + 0.1, q[2] - w * 0.8], [s * (R + w), q[1] - k.ear * 0.35, q[2] - w * 1.5], [s * (R + w * 0.5), q[1] - k.ear, q[2] - w * 0.9], [s * R * 0.9, q[1] - k.ear * 0.7, q[2] - 0.05]], k.back, HEAD);
      else {
        const long = k.ear > R * 2 ? 0.25 : 0.7;
        b.sheet([[s * R * 0.45, q[1], q[2] - w], [s * (R * 0.6 + k.ear * long * 0.6), q[1] + k.ear * 0.5, q[2] - w * 0.8], [s * (R * 0.55 + k.ear * long), q[1] + k.ear * (1.15 - long * 0.5), q[2]], [s * (R * 0.75 + k.ear * long * 0.5), q[1] + k.ear * 0.35, q[2] + w * 0.6], [s * R * 0.7, q[1] - 0.01, q[2] + w * 0.3]], k.earC ?? k.headC, HEAD);
      }
    }
  }
  if (k.trunk) {
    const t = along(H * 0.85), pts: V3[] = [], n = 7, reach = t[1] - 0.12;
    for (let i = 0; i <= n; i++) { const u = i / n; pts.push([0, t[1] - reach * u ** 1.15 * (1 - 0.05 * Math.max(0, u - 0.8) * 5), t[2] + Math.sin(u * 2.4) * 0.16 + (u > 0.85 ? (u - 0.85) * 0.8 : 0)]); }
    b.limb(pts, pts.map((_, i) => lerp(0.21, 0.07, i / n)), k.headC, HEAD, 8);
  }
  horns(b, k, along, HEAD);

  // Mane and long hair.
  if (k.mane !== undefined && !k.shaggy && k.neck > 0.45) {
    for (let i = 0; i < 7; i++) {
      const u = i / 7, a = neckAt(u), c = neckAt(u + 1 / 7), t = k.neckR * (1.1 - 0.2 * u), n: V3 = [0, Math.cos(k.up), -Math.sin(k.up)];
      const e = (p: V3, d: number): V3 => [0, p[1] + n[1] * d, p[2] + n[2] * d], w = 0.05 + k.neckR * 0.35;
      b.sheet([e(a, t * 0.7), e(a, t + w), e(c, t + w), e(c, t * 0.7)], k.mane, N(u + 0.07));
    }
  }
  if (k.shaggy) {
    const S = k.shaggy, hair = k.mane ?? k.belly;
    if (k.mane !== undefined) { // a lion's mane: a thick collar around the neck
      b.tube([{ p: neckAt(0.05), rx: k.neckR * 0.9, ry: k.neckR, top: hair, rig: N(0.1) }, { p: neckAt(0.3), rx: k.neckR + S * 0.6, ry: k.neckR + S, top: hair, rig: N(0.35) }, { p: neckAt(0.75), rx: k.neckR + S * 0.55, ry: k.neckR + S * 0.75, top: 0x8a5a2c, rig: N(0.8) }, { p: along(R * 0.3), rx: R * 1.15, ry: R * 1.25, top: 0xa87840, rig: HEAD }], 12);
    } else {
      const back = k.h > 1.2 && k.neckR < 0.3 && S > 0.35 ? 0.05 : 0.55; // musk ox: a skirt all around; bison and deer: the front
      b.tube([{ ...trunk(back, D * 0.8, W * 0.9), bot: hair }, { p: [0, top(0.7) - D - S * 0.35, lerp(zr, zc, 0.72)], rx: W * 1.04, ry: D * 0.9 + S * 0.4, top: k.back, bot: hair }, { p: [0, ny - S * 0.5, nz + D * 0.25], rx: k.neckR, ry: k.neckR + S * 0.55, top: k.back, bot: hair, rig: N(0.1) }, { p: [0, neckAt(0.8)[1] - S * 0.4, neckAt(0.8)[2]], rx: k.neckR * 0.7, ry: k.neckR * 0.75 + S * 0.35, top: k.headC, bot: hair, rig: N(0.8) }], 12);
    }
  }

  if (k.shell !== undefined) {
    const yc = yBack - D * 1.1, up = D * 1.75, S: Ring[] = [];
    for (let i = 0; i <= 8; i++) { const u = i / 8, e = Math.sin(lerp(0.12, Math.PI - 0.12, u)) ** 0.7; S.push({ p: [0, yc + up * e * 0.42, lerp(zr - D * 0.35, zc + D * 0.35, u)], rx: W * 1.28 * e, ry: up * e * 0.62, top: i % 2 ? k.shell : new THREE.Color(k.shell).multiplyScalar(0.72).getHex(), bot: k.belly }); }
    b.tube(S, 12);
  }

  // Legs. Walk: one after the other; gallop: hind pair, then front pair.
  const r = k.leg;
  for (const front of [true, false]) for (const s of [-1, 1]) {
    const phase = front ? (s > 0 ? 0.25 : 0.75) : s > 0 ? 0 : 0.5, gallop = front ? (s > 0 ? 0.5 : 0.6) : s > 0 ? 0 : 0.1;
    const z = front ? zc - D * 0.42 : zr + D * 0.45, y = (front ? yBack : yBack * hip) - D * 1.05, x = s * Math.max(W * 0.62, r * 1.1);
    if (k.upright && front) { // small arms
      b.limb([[x, y, z], [x * 1.1, y - 0.16, z + 0.06], [x, y - 0.2, z + 0.2]], [r * 0.6, r * 0.42, r * 0.4], k.legs, BODY);
      continue;
    }
    const knee = y * (front ? 0.52 : 0.56), back = front ? 0 : -h * 0.07, rig: Rig = [PART.leg, phase, y, z, knee, gallop], thigh = front ? 1.75 : 2.3;
    const sprawl = k.h < 0.4 && k.len > 1.5 ? s * 0.14 : 0;
    const P: V3[] = [[x * 0.7, y + D * 0.35, z], [x, y - 0.02 * h, z + (front ? 0 : 0.02 * h)], [x + sprawl, lerp(y, knee, 0.6), z - back * 0.5], [x + sprawl, knee, z + back * 0.9], [x + sprawl, knee * 0.5, z + back * 0.75], [x + sprawl, r * 0.8, z + back * 0.5 + r * 0.25], [x + sprawl, 0, z + back * 0.5 + r * 0.32]];
    b.limb(P, [Math.min(r * thigh * 0.6, W * 0.4), Math.min(r * thigh * 0.92, W * 0.55), r * 1.35, r * 1.05, r * 0.82, r * 0.88, r * 1.15], [k.earC ?? k.back, k.earC ?? k.back, k.legs, k.legs, k.legs, k.legs, k.paw ? k.legs : 0x2a2420], rig, 8, pat === 2 ? 0 : pat);
  }

  // Tail.
  if (k.tail > 0.02) {
    const y0 = top(0) - D * 0.35, z0 = zr - D * 0.08, tr = k.tailR ?? 0.03, fat = tr > 0.07 || k.h < 0.4 && k.tail > 1, n = 7, pts: V3[] = [], rad: number[] = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n, drop = fat ? 0.45 : k.tailR && k.tailR > 0.045 ? 0.75 : 1.25;
      pts.push([0, Math.max(tr * (fat ? 1.2 - u : 0.6), y0 - Math.sin(Math.min(1.4, drop * (0.35 + u * 0.75))) * k.tail * u), z0 - Math.cos(Math.min(1.45, drop * (0.35 + u * 0.75))) * k.tail * u]);
      rad.push(fat ? tr * (1.15 - u) + 0.008 : tr > 0.045 ? tr * (0.45 + Math.sin(u * 2.7) * 0.75) : tr * (1 - 0.35 * u) * (k.tuft !== undefined && u > 0.8 ? 2.6 : 1));
    }
    const hair = pts.map((_, i) => (k.tuft !== undefined && (i / n > 0.75 || tr > 0.05) ? k.tuft : k.back));
    b.limb(pts, rad, hair, (i) => [PART.tail, i / n, y0, z0, 0, 0], 6, pat === 4 || pat === 3 ? pat : 0);
  }
  const g = b.done();
  // How far must the neck bend for the muzzle to touch the ground?
  const mz = along(H), dy = mz[1] - ny, dz = mz[2] - nz;
  let bow = 0;
  while (bow < 1.5 && ny + dy * Math.cos(bow) - dz * Math.sin(bow) > 0.03) bow += 0.02;
  g.userData = { bow: k.trunk ? 0.12 : bow, leg: yBack - D };
  return g;
}

function horns(b: Builder, k: AnimalLook, along: (d: number, up?: number) => V3, rig: Rig): void {
  if (!k.horns) return;
  const S = k.horn ?? 0.5, R = k.headR, BONE = 0xb8a584, DARK = 0x3a3028;
  for (const s of [-1, 1]) {
    const o = along(R * 0.15, R * 0.8), x0 = s * R * 0.4;
    const at = (x: number, y: number, z: number): V3 => [x0 + s * x * S, o[1] + y * S, o[2] + z * S];
    if (k.horns === 'antlers') {
      const beam = [at(0, 0, 0), at(0.2, 0.22, -0.2), at(0.42, 0.5, -0.28), at(0.45, 0.8, -0.12), at(0.36, 1, 0.06)];
      b.limb(beam, [0.026, 0.022, 0.02, 0.016, 0.006], BONE, rig, 5);
      for (const [p, q] of [[at(0.03, 0.04, 0), at(0.08, 0.2, 0.3)], [at(0.2, 0.22, -0.2), at(0.3, 0.42, 0.06)], [at(0.42, 0.5, -0.28), at(0.62, 0.68, -0.1)], [at(0.45, 0.78, -0.14), at(0.6, 0.98, -0.24)]] as [V3, V3][]) b.limb([p, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2 - 0.02, (p[2] + q[2]) / 2], q], [0.016, 0.013, 0.004], BONE, rig, 4);
    } else if (k.horns === 'palm') {
      b.limb([at(0, 0, 0), at(0.3, 0.1, -0.05)], [0.035, 0.03], BONE, rig, 5);
      b.sheet([at(0.28, 0.08, -0.05), at(0.4, 0.3, 0.24), at(0.52, 0.26, 0.12), at(0.68, 0.46, 0.14), at(0.72, 0.36, 0.02), at(0.95, 0.6, -0.06), at(0.88, 0.42, -0.14), at(1, 0.56, -0.32), at(0.82, 0.32, -0.32), at(0.55, 0.14, -0.26)], BONE, rig);
    } else if (k.horns === 'ibex' || k.horns === 'ram') {
      const ram = k.horns === 'ram', pts: V3[] = [], rad: number[] = [];
      for (let i = 0; i <= 8; i++) { const u = i / 8, a = u * (ram ? 5 : 2.3), q = ram ? 0.32 : 0.62; pts.push(at((ram ? 0.1 + 0.42 * u : 0.06 + 0.2 * u), Math.sin(a) * q, -(1 - Math.cos(a)) * q + (ram ? 0 : 0.05))); rad.push((ram ? 0.055 : 0.034) * (1 - u * 0.82)); }
      b.limb(pts, rad, ram ? 0x8a7454 : 0x5a4a3a, rig, 6);
    } else if (k.horns === 'spear') b.limb([at(0, 0, 0), at(0.04, 0.5, -0.16), at(0.12, 1, -0.42)], [0.024 + S * 0.004, 0.017, 0.004], DARK, rig, 5);
    else if (k.horns === 'bovine') { const w = R * 0.55, rise = S > 1 ? 0.45 : 1; b.limb([[x0 + s * w * 0.5, o[1] - 0.02, o[2]], [x0 + s * (w + S * 0.35), o[1] - 0.02, o[2]], [x0 + s * (w + S * 0.55), o[1] + S * 0.25 * rise, o[2] + 0.03 - (1 - rise) * 0.3], [x0 + s * (w + S * 0.42), o[1] + S * 0.55 * rise, o[2] + 0.05 - (1 - rise) * 0.7]], [0.055, 0.048, 0.03, 0.006], DARK, rig, 6); }
    else if (k.horns === 'knobs') b.limb([at(0, 0, 0), at(0.1, 1, -0.2)], [0.03, 0.035], 0x4a3020, rig, 5);
    else if (k.horns === 'tusks') { const t = along(k.head * 0.75, -R * 0.35); b.limb([[s * R * 0.42, t[1], t[2] - 0.1], [s * R * 0.6, t[1] - S * 0.45, t[2] + S * 0.25], [s * R * 0.55, t[1] - S * 0.55, t[2] + S * 0.75]], [S * 0.068, S * 0.053, S * 0.013], 0xe8dfc8, rig, 6); }
  }
  if (k.horns === 'rhino') for (const [d, q] of [[0.88, 1], [0.6, 0.45]]) { const a = along(k.head * d, R * k.snout * 0.6), e = along(k.head * (d + 0.02), R * k.snout * 0.6 + S * q); b.limb([a, [0, (a[1] + e[1]) / 2, (a[2] + e[2]) / 2 - 0.02], [0, e[1], e[2] - 0.08 * q]], [0.1 * (0.5 + q / 2), 0.06, 0.008], 0x5a524a, rig, 7); }
}

/** Dolphins and whales. The origin is the middle of the body. */
function fish(b: Builder, k: AnimalLook): void {
  const { len: L, deep: D, wide: W } = k, n = 14, rings: Ring[] = [];
  const beat = k.upTail ? PART.side : PART.swim, pat = k.pattern ? PATTERN[k.pattern] : 0, blunt = k.snout > 0.95 ? 7 : 2.6;
  const swim = (z: number): Rig => [beat, Math.max(0, (L * 0.22 - z) / (L * 0.72)) ** 1.6, 0, 0, 0, 0];
  const beak = k.snout < 0.5;
  for (let i = 0; i <= n; i++) {
    const u = i / n, z = lerp(-L * 0.46, L * 0.46, u);
    const body = Math.sin(Math.min(1, u * 1.02) ** 0.78 * Math.PI) ** 0.75, nose = u > 0.86 ? lerp(1, beak ? 0.45 : k.snout, (u - 0.86) / 0.14) : 1;
    const e = beak ? Math.max(u > 0.97 ? 0.1 : 0.12, body * nose) : Math.max(0.12, u < 0.41 ? body : Math.sqrt(Math.max(0.02, 1 - ((u - 0.41) / 0.595) ** (blunt * 1.3))));
    rings.push({ p: [0, -D * 0.12 * u, z], rx: W * Math.max(0.05, e * (u < 0.25 ? 0.55 + u * 1.8 : 1)), ry: D * e, top: k.back, bot: k.belly, rig: swim(z) });
  }
  if (beak) rings.push({ p: [0, -D * 0.25, L * 0.5], rx: W * 0.2, ry: D * 0.13, top: k.back, bot: k.belly, rig: swim(1) }, { p: [0, -D * 0.27, L * 0.545], rx: W * 0.12, ry: D * 0.07, top: k.back, bot: k.belly, rig: swim(1) });
  b.tube(rings, 14, pat);
  if (k.horns === 'spear') b.limb([[0, -D * 0.12, L * 0.44], [0, -D * 0.05, L * 0.6], [0, D * 0.05, L * 0.95]], [0.045, 0.036, 0.006], 0xe6dcc0, swim(1), 6);
  const zd = -L * 0.02, H = k.horn ?? 0.3, zf = zd - (k.tail > 0.9 ? L * 0.16 : 0);
  if (H > 0) b.sheet([[0, D * 0.75, zf + H * 0.7], [0, D * 0.9 + H * 0.65, zf + H * 0.05], [0, D * 0.9 + H, zf - H * 0.4], [0, D * 0.85 + H * 0.4, zf - H * 0.25], [0, D * 0.75, zf - H * 0.3]], k.back, swim(zf));
  const zt = -L * 0.46, f = L * 0.125;
  if (k.upTail) for (const [s, q] of [[1, 1.25], [-1, 0.85]]) b.sheet([[0, 0, zt + f * 0.7], [0, s * f * 0.75 * q, zt - f * 0.35], [0, s * f * 1.15 * q, zt - f * 0.85], [0, s * f * 0.5 * q, zt - f * 0.4], [0, 0, zt - f * 0.2]], k.back, swim(zt));
  for (const s of [-1, 1]) {
    if (!k.upTail) b.sheet([[0, 0, zt + f * 0.5], [s * f * 0.7, 0, zt - f * 0.1], [s * f * 1.15, 0, zt - f * 0.65], [s * f * 0.5, 0, zt - f * 0.45], [0, 0, zt - f * 0.25]], k.back, swim(zt));
    const whale = k.tail > 0.9, F = L * (k.fins ?? (whale ? 0.27 : 0.12)), zp = L * 0.2;
    b.sheet([[s * W * 0.75, -D * 0.4, zp + F * 0.22], [s * (W * 0.8 + F * 0.6), -D * 0.4 - F * 0.35, zp + F * 0.02], [s * (W * 0.8 + F * 0.85), -D * 0.4 - F * 0.5, zp - F * 0.35], [s * (W * 0.8 + F * 0.4), -D * 0.4 - F * 0.3, zp - F * 0.28], [s * W * 0.75, -D * 0.45, zp - F * 0.18]], k.legs, swim(zp));
    if (k.face !== undefined) b.limb([[s * W * 0.68, D * 0.28, L * 0.3], [s * W * 0.86, D * 0.26, L * 0.345], [s * W * 0.62, D * 0.22, L * 0.395]], [0.05, 0.2, 0.05], k.face, swim(1), 6); // the orca's eye patch
  }
}

function penguin(b: Builder, k: AnimalLook): void {
  const h = k.h, ring = (y: number, z: number, r: number, top = k.back, bot = k.belly): Ring => ({ p: [0, y * h, z * h], rx: r * h, ry: r * h, top, bot });
  // Standing tube: "up" of a ring is its back side, so the belly color falls on the front.
  b.tube([ring(0.06, -0.02, 0.08), ring(0.14, 0, 0.17), ring(0.32, 0.03, 0.2), ring(0.52, 0.025, 0.185), ring(0.68, 0, 0.13), ring(0.78, 0, 0.09, k.headC, k.face)], 12);
  b.tube([ring(0.76, 0, 0.09, k.headC, k.face), ring(0.86, 0.01, 0.1, k.headC, k.headC), ring(0.94, 0.01, 0.075, k.headC, k.headC), ring(0.98, 0, 0.02, k.headC, k.headC)], 10);
  b.limb([[0, 0.87 * h, 0.08 * h], [0, 0.86 * h, 0.17 * h], [0, 0.835 * h, 0.23 * h]], [0.03 * h, 0.02 * h, 0.004 * h], [0x222222, k.face!, 0x222222], BODY, 5);
  for (const s of [-1, 1]) {
    b.sheet([[s * 0.14 * h, 0.64 * h, 0.03 * h], [s * 0.2 * h, 0.55 * h, 0.06 * h], [s * 0.27 * h, 0.3 * h, 0.01 * h], [s * 0.21 * h, 0.35 * h, -0.05 * h], [s * 0.13 * h, 0.58 * h, -0.05 * h]], k.back, BODY);
    b.sheet([[s * 0.04 * h, 0.012, -0.03 * h], [s * 0.13 * h, 0.012, 0.02 * h], [s * 0.12 * h, 0.006, 0.15 * h], [s * 0.05 * h, 0.006, 0.15 * h]], k.legs, BODY);
  }
  b.sheet([[0, 0.16 * h, -0.14 * h], [0.05 * h, 0.01, -0.22 * h], [-0.05 * h, 0.01, -0.22 * h]], k.back, BODY);
}

function seal(b: Builder, k: AnimalLook): void {
  const { len: L, deep: D, wide: W } = k, pat = k.pattern ? PATTERN[k.pattern] : 0, q = D / 0.27;
  const ring = (u: number, y: number, r: number): Ring => ({ p: [0, y * q, lerp(-L / 2, L / 2, u)], rx: W * r, ry: D * r, top: k.back, bot: k.belly, rig: u > 0.6 ? [PART.neck, (u - 0.6) * 2.5, D, L * 0.1, 0, 0] : u < 0.3 ? [PART.tail, (0.3 - u) * 3, D * 0.4, -L * 0.2, 0, 0] : BODY });
  b.tube([ring(0, 0.07, 0.18), ring(0.1, 0.11, 0.4), ring(0.3, 0.2, 0.78), ring(0.5, 0.27, 1), ring(0.68, 0.33, 0.88), ring(0.8, 0.44, 0.6), ring(0.88, 0.53, 0.5), ring(0.95, 0.54, 0.45), ring(1.01, 0.51, 0.28), ring(1.03, 0.5, 0.12)], 12, pat);
  for (const s of [-1, 1]) {
    b.sheet([[s * W * 0.75, D * 0.6, L * 0.2], [s * W * 1.35, 0.02, L * 0.17], [s * W * 1.5, 0.01, L * 0.06], [s * W * 0.8, D * 0.4, L * 0.08]], k.legs, BODY);
    b.sheet([[0, 0.08, -L * 0.48], [s * W * 0.55, 0.06, -L * 0.6], [s * W * 0.15, 0.06, -L * 0.6]], k.legs, [PART.tail, 1, D * 0.4, -L * 0.2, 0, 0]);
    if (k.horns === 'tusks') b.limb([[s * W * 0.2, 0.46 * q, L * 0.5], [s * W * 0.24, 0.46 * q - k.horn! * 0.5, L * 0.52], [s * W * 0.2, 0.46 * q - k.horn!, L * 0.49]], [0.04, 0.033, 0.01], 0xeee6d0, [PART.neck, 0.9, D, L * 0.1, 0, 0], 6);
    b.limb([[s * W * 0.36, 0.6 * q, L * 0.425], [s * W * 0.46, 0.6 * q, L * 0.435]], [0.028 * q, 0.018 * q], 0x0a0a0a, [PART.neck, 0.85, D, L * 0.1, 0, 0], 5);
  }
}

/** Sea turtles: the origin is the middle of the body, like fish. */
function turtle(b: Builder, k: AnimalLook): void {
  const { len: L, deep: D, wide: W } = k, rings: Ring[] = [];
  for (let i = 0; i <= 8; i++) { const u = i / 8, e = Math.sin(lerp(0.1, Math.PI - 0.16, u ** 0.85)) ** 0.7; rings.push({ p: [0, 0, lerp(-L * 0.42, L * 0.36, u)], rx: W * e, ry: D * e, top: k.back, bot: k.belly }); }
  b.tube(rings, 14, k.pattern ? PATTERN[k.pattern] : 0);
  const R = k.headR, z = L * 0.34;
  b.tube([{ p: [0, 0, z - R], rx: R * 0.7, ry: R * 0.7, top: k.headC, bot: k.belly }, { p: [0, D * 0.12, z + R], rx: R, ry: R * 0.9, top: k.headC, bot: k.belly }, { p: [0, D * 0.12, z + k.head * 0.85], rx: R * 0.75, ry: R * 0.7, top: k.headC, bot: k.belly }, { p: [0, 0, z + k.head * 1.1], rx: R * 0.25, ry: R * 0.3, top: k.headC }], 8);
  for (const s of [-1, 1]) {
    b.limb([[s * R * 0.75, D * 0.25, z + k.head * 0.55], [s * R * 0.98, D * 0.25, z + k.head * 0.55]], [0.018, 0.012], 0x0c0a08, BODY, 5);
    const flip = (w: number): Rig => [PART.swim, w, 0, 0, 0, 0], F = L * 0.55;
    // Two sheets per flipper, so that it bends.
    b.sheet([[s * W * 0.6, -D * 0.1, L * 0.27], [s * (W * 0.7 + F * 0.4), -D * 0.1, L * 0.3], [s * (W * 0.7 + F * 0.42), -D * 0.1, L * 0.12], [s * W * 0.75, -D * 0.1, L * 0.1]], k.legs, flip(0.6));
    b.sheet([[s * (W * 0.7 + F * 0.4), -D * 0.1, L * 0.3], [s * (W * 0.7 + F * 0.8), -D * 0.1, L * 0.12], [s * (W * 0.7 + F), -D * 0.1, -L * 0.1], [s * (W * 0.7 + F * 0.42), -D * 0.1, L * 0.12]], k.legs, flip(0.6));
    b.sheet([[s * W * 0.35, -D * 0.1, -L * 0.3], [s * W * 0.8, -D * 0.1, -L * 0.42], [s * W * 0.75, -D * 0.1, -L * 0.58], [s * W * 0.3, -D * 0.1, -L * 0.42]], k.legs, flip(0.3));
  }
}

/** Ostrich and relatives: h is the height of the back. */
function strider(b: Builder, k: AnimalLook): THREE.BufferGeometry {
  const { h, len: L, deep: D, wide: W } = k, plume = k.tuft ?? k.back, yc = h - D, small = h < 0.5;
  b.tube([
    { p: [0, yc + D * 0.25, -L * 0.5], rx: W * 0.25, ry: D * 0.25, top: plume },
    { p: [0, yc + D * 0.12, -L * 0.36], rx: W * 0.72, ry: D * 0.72, top: k.back, bot: k.belly },
    { p: [0, yc, -L * 0.1], rx: W, ry: D, top: k.back, bot: k.belly },
    { p: [0, yc, L * 0.18], rx: W * 0.93, ry: D * 0.92, top: k.back, bot: k.belly },
    { p: [0, yc + D * 0.15, L * 0.38], rx: W * 0.6, ry: D * 0.62, top: k.back, bot: k.belly },
    { p: [0, yc + D * 0.3, L * 0.5], rx: k.neckR * 1.2, ry: k.neckR * 1.3, top: k.back, bot: k.belly },
  ], 12);
  const ny = yc + D * 0.25, nz = L * 0.42, cu = Math.cos(k.up), su = Math.sin(k.up), N = (u: number): Rig => [PART.neck, u, ny, nz, 0, 0];
  // A slightly S-shaped neck.
  const at = (u: number): V3 => [0, ny + su * k.neck * u, nz + cu * k.neck * u + Math.sin(u * Math.PI * 1.5) * k.neck * 0.07];
  const R = k.headR, t = at(1), feathered = k.headC === k.back || small;
  b.tube([0, 0.2, 0.45, 0.75, 1].map((u) => ({ p: at(u), rx: k.neckR * lerp(1.5, 0.85, Math.min(1, u * 2)), ry: k.neckR * lerp(1.6, 0.85, Math.min(1, u * 2)), top: u < 0.15 || feathered ? k.back : k.headC, rig: N(u) })), 8);
  const beak = Math.max(0.02, k.head - R * 2), HEAD = N(1), droop = small ? 0.45 : 0.12;
  b.tube([{ p: [0, t[1], t[2] - R], rx: R * 0.4, ry: R * 0.4, top: k.headC, rig: HEAD }, { p: [0, t[1] + R * 0.25, t[2]], rx: R * 0.95, ry: R, top: k.headC, rig: HEAD }, { p: [0, t[1] + R * 0.15, t[2] + R], rx: R * 0.7, ry: R * 0.65, top: k.headC, rig: HEAD }], 8);
  b.limb([[0, t[1] + R * 0.12, t[2] + R * 0.8], [0, t[1] - beak * droop * 0.5, t[2] + R + beak * 0.5], [0, t[1] - beak * droop, t[2] + R + beak]], [R * (small ? 0.35 : 0.55), R * (small ? 0.2 : 0.42), R * 0.12], k.face ?? k.legs, HEAD, 6);
  for (const s of [-1, 1]) b.limb([[s * R * 0.75, t[1] + R * 0.45, t[2] + R * 0.35], [s * R * 1.02, t[1] + R * 0.45, t[2] + R * 0.35]], [R * 0.24, R * 0.15], 0x0c0a08, HEAD, 6);
  if (k.horn) { // the cassowary's casque and red wattles
    b.sheet([[0, t[1] + R * 0.6, t[2] + R], [0, t[1] + R + k.horn * 0.8, t[2] + R * 0.5], [0, t[1] + R + k.horn, t[2] - R * 0.4], [0, t[1] + R * 0.6, t[2] - R]], 0x8a7a5a, HEAD);
    const w = at(0.45);
    b.limb([[0, w[1], w[2] + k.neckR], [0, w[1] - 0.1, w[2] + k.neckR * 1.4], [0, w[1] - 0.17, w[2] + k.neckR * 1.3]], [0.022, 0.03, 0.01], 0xc83020, N(0.45), 5);
  }
  // Drooping wings and tail plumes.
  if (!small) for (const s of [-1, 1]) {
    b.sheet([[s * W * 0.9, yc + D * 0.55, L * 0.2], [s * W * 1.12, yc + D * 0.1, L * 0.12], [s * W * 1.12, yc - D * 0.3, -L * 0.25], [s * W * 0.95, yc + D * 0.1, -L * 0.42], [s * W * 0.7, yc + D * 0.6, -L * 0.25]], k.back, BODY);
    b.sheet([[s * W * 1.12, yc - D * 0.3, -L * 0.25], [s * W * 1.05, yc - D * 0.5, -L * 0.42], [s * W * 0.95, yc + D * 0.1, -L * 0.42]], plume, BODY);
  }
  for (let i = -2; k.tail > 0 && i <= 2; i++) b.sheet([[i * W * 0.12, yc + D * 0.55, -L * 0.38], [i * W * 0.2 - W * 0.12, yc + D * 0.3, -L * 0.5 - k.tail * 0.6], [i * W * 0.24, yc - D * 0.15, -L * 0.5 - k.tail], [i * W * 0.2 + W * 0.12, yc + D * 0.3, -L * 0.5 - k.tail * 0.6]], plume, [PART.tail, 0.3, yc, -L * 0.4, 0, 0]);
  // Two legs: the visible joint is the ankle and bends backward.
  const y = yc - D * 0.45, r = k.leg, knee = y * 0.52;
  for (const s of [-1, 1]) {
    const x = s * W * 0.5, ph = s > 0 ? 0 : 0.5, rig: Rig = [PART.leg, ph, y, 0, knee, ph];
    b.limb([[x, y + D * 0.35, 0], [x, y, 0.02 * h], [x, lerp(y, knee, 0.55), 0], [x, knee, -h * 0.05], [x, knee * 0.5, -h * 0.03], [x, r * 0.6, 0]], [r * 1.6, r * 2.3, r * 1.4, r * 0.95, r * 0.7, r * 0.7], [k.back, k.back, k.legs, k.legs, k.legs, k.legs], rig, 7);
    for (const a of [-0.45, 0, 0.45]) b.limb([[x, r * 0.5, -r * 0.4], [x + Math.sin(a) * r * 2, r * 0.4, Math.cos(a) * r * 2], [x + Math.sin(a) * r * 3.4, r * 0.15, Math.cos(a) * r * 3.4]], [r * 0.5, r * 0.4, r * 0.15], k.legs, rig, 5);
  }
  const g = b.done(), dy = t[1] - beak * droop - ny, dz = t[2] + R + beak - nz;
  let bow = 0;
  while (bow < 2.4 && ny + dy * Math.cos(bow) - dz * Math.sin(bow) > 0.03) bow += 0.02;
  g.userData = { bow, leg: y };
  return g;
}
