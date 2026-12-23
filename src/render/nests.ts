import * as THREE from 'three';
import { BIRDS, type BirdSpecies } from '../world/birdSpecies.ts';
import { hash2, mulberry32, smoothstep } from '../world/noise.ts';
import { patchMaterial } from './atmosphere.ts';
import { treeSeat, type Seat } from './perches.ts';
import type { BirdWorld } from './birds.ts';

export interface Nest { seat: Seat; r: number; eggs: number; chicks: number; turn: number; tree: boolean }
/** Nests of one species in one place, and the parents' seats in them. */
export interface NestSite { key: string; id: number; x: number; y: number; z: number; nests: Nest[] }

const CELL = 110, REACH = 300;

/** Nest radius: made to fit the (enlarged) bird. */
const radius = (s: BirdSpecies) => s.span * s.zoom * s.look.body * 0.45;

/** A ragged bowl of twigs, radius 1. */
function bowl(): THREE.BufferGeometry {
  const r = mulberry32(5), pos: number[] = [], col: number[] = [];
  const twig = (a: THREE.Vector3, b: THREE.Vector3, w: number, k: number) => {
    const d = b.clone().sub(a), side = new THREE.Vector3(-d.z, 0, d.x).setLength(w), up = new THREE.Vector3(0, w, 0);
    const P = [a.clone().add(side), a.clone().sub(side), a.clone().add(up), b];
    for (const [i, j, l] of [[0, 3, 1], [1, 3, 2], [2, 3, 0]]) for (const q of [P[i], P[j], P[l]]) { pos.push(q.x, q.y, q.z); col.push(k, k, k); }
  };
  for (let i = 0; i < 150; i++) {
    const layer = r(), a = r() * Math.PI * 2, b = a + 0.5 + r() * 0.8, R = 0.62 + layer * 0.36, y = -0.42 + layer * 0.5;
    twig(new THREE.Vector3(Math.cos(a) * R, y + r() * 0.08, Math.sin(a) * R), new THREE.Vector3(Math.cos(b) * (R + r() * 0.2 - 0.05), y + r() * 0.12, Math.sin(b) * (R + r() * 0.2 - 0.05)), 0.035 + r() * 0.03, 0.55 + r() * 0.6);
  }
  // Lining, so nothing shines through.
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2, b = ((i + 1) / 12) * Math.PI * 2, c = (t: number, R: number, y: number) => [Math.cos(t) * R, y, Math.sin(t) * R];
    for (const q of [[0, -0.22, 0], c(b, 0.8, 0.02), c(a, 0.8, 0.02), [0, -0.5, 0], c(a, 0.85, 0), c(b, 0.85, 0)]) { pos.push(...q); col.push(0.5, 0.5, 0.5); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** A downy chick with its beak open, about 1 tall. */
function chick(): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [];
  const add = (g: THREE.BufferGeometry, hex: number, x: number, y: number, z: number) => {
    const q = g.index ? g.toNonIndexed() : g, p = q.getAttribute('position'), c = new THREE.Color(hex);
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i) + x, p.getY(i) + y, p.getZ(i) + z); col.push(c.r, c.g, c.b); }
  };
  add(new THREE.IcosahedronGeometry(0.32, 1), 0xffffff, 0, 0.25, 0);
  add(new THREE.IcosahedronGeometry(0.21, 1), 0xffffff, 0, 0.68, 0.05);
  for (const s of [-1, 1]) { const b = new THREE.ConeGeometry(0.1, 0.3, 4); b.rotateX(0.75 + s * 0.42); add(b, s > 0 ? 0xf0a030 : 0xe05038, 0, 0.84 + s * -0.05, 0.2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Nests have fixed places: the world is divided into cells, and a cell's number decides if and
 * which birds nest there, on a tall tree, a crag or the open shore. A nest goes when its tree falls.
 */
export class Nests {
  readonly group = new THREE.Group();
  readonly material = patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }), { cacheKey: 'vg-nest' });
  readonly sites = new Map<string, NestSite | null>();
  onCall: (name: string, at: THREE.Vector3) => void = () => {};
  private bowls: THREE.InstancedMesh;
  private eggs: THREE.InstancedMesh;
  private chicks: THREE.InstancedMesh;
  private look = 0;
  private beg = 3;
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private c = new THREE.Color();

  constructor() {
    const egg = new THREE.IcosahedronGeometry(0.17, 1);
    egg.scale(1, 0.8, 1.3); egg.translate(0, -0.08, 0);
    egg.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(egg.getAttribute('position').count * 3).fill(1), 3));
    const make = (g: THREE.BufferGeometry, n: number) => {
      const m = new THREE.InstancedMesh(g, this.material, n);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      m.count = 0; m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true;
      this.group.add(m);
      return m;
    };
    this.bowls = make(bowl(), 160); this.eggs = make(egg, 480); this.chicks = make(chick(), 480);
  }

  get total(): number { return this.bowls.count; }

  clear(): void { this.sites.clear(); this.look = 0; for (const m of [this.bowls, this.eggs, this.chicks]) { m.count = 0; m.visible = false; } }

  update(dt: number, cam: THREE.Vector3, w: BirdWorld, night: number): void {
    this.look -= dt;
    if (this.look <= 0) {
      this.look = 0.25;
      for (const [k, s] of this.sites) {
        const [cx, cz] = k.split(',').map(Number);
        if (Math.hypot((cx + 0.5) * CELL - cam.x, (cz + 0.5) * CELL - cam.z) > REACH + CELL * 1.5) this.sites.delete(k);
        else if (s && s.nests.some((n) => !n.seat.at(this.v))) this.sites.delete(k); // the tree is gone: look again
      }
      // One new cell at a time, nearest first.
      const c0 = Math.floor(cam.x / CELL), c1 = Math.floor(cam.z / CELL), n = Math.ceil(REACH / CELL);
      let best = '', d0 = REACH;
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
        const d = Math.hypot((c0 + i + 0.5) * CELL - cam.x, (c1 + j + 0.5) * CELL - cam.z), k = `${c0 + i},${c1 + j}`;
        if (d < d0 && !this.sites.has(k) && !this.later.has(k)) { d0 = d; best = k; }
      }
      if (best) { const s = this.find(best, w); if (s === undefined) this.later.add(best); else this.sites.set(best, s); } else this.later.clear();
    }
    this.draw(cam, w, dt, night);
  }

  /** Cells whose trees were not loaded yet. */
  private later = new Set<string>();

  /** The site in a cell; null = none, undefined = cannot tell yet. */
  private find(key: string, w: BirdWorld): NestSite | null | undefined {
    const [cx, cz] = key.split(',').map(Number), r = mulberry32(Math.floor(hash2(cx, cz, 9173) * 2 ** 31));
    if (r() > 0.6) return null;
    const x = (cx + 0.2 + 0.6 * r()) * CELL, z = (cz + 0.2 + 0.6 * r()) * CELL;
    const h = { ...w.habitat(x, z), night: 0 };
    const fit = BIRDS.map((b) => (b.nest ? b.suits(h) * (b.nest.on === 'ground' ? 1 : 0.8) : 0)), total = fit.reduce((a, b) => a + b, 0);
    let pick = r() * Math.max(total, 0.6);
    const id = fit.findIndex((f) => (pick -= f) < 0);
    if (id < 0) return null;
    const s = BIRDS[id], R = radius(s), nests: Nest[] = [], young = r() < 0.55;
    const add = (seat: Seat, tree: boolean) => { const n = 2 + Math.floor(r() * 3); nests.push({ seat: { ...seat, nest: true }, r: R, eggs: young ? 0 : n, chicks: young ? n : 0, turn: r() * 6.28, tree }); };
    const ground = (gx: number, gz: number) => { const y = w.surface(gx, gz); add({ key: `n${gx.toFixed(1)},${gz.toFixed(1)}`, at: (o) => { o.set(gx, y + R * 0.16, gz); return true; } }, false); };
    if (s.nest!.on === 'tree') {
      const trees = w.trees(x, z, 45);
      if (!trees) return undefined;
      // The tallest tree around carries the nest.
      let best = -Infinity, seat: Seat | null = null;
      for (const t of trees) {
        const c = treeSeat(t, 0, w.year, w.time);
        if (c.at(this.v) && this.v.y - t.m[13] > 5 && this.v.y - t.m[13] > best) { best = this.v.y - t.m[13]; seat = c; }
      }
      if (seat) add(seat, true);
      else if (s.flight === 'soar' && h.mountain > 0.4) { // birds of prey: a crag instead
        let gx = x, gz = z, top = -Infinity;
        for (let i = 0; i < 16; i++) { const a = r() * 6.28, d = 45 * Math.sqrt(r()), px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d, y = w.surface(px, pz); if (y > top) { top = y; gx = px; gz = pz; } }
        ground(gx, gz);
      } else return null;
    } else {
      const n = s.nest!.together ?? 1;
      for (let tries = 0; tries < 30 && nests.length < n; tries++) {
        const a = r() * 6.28, d = (nests.length ? 3 + R * 5 * Math.sqrt(n) : 50) * Math.sqrt(r());
        const near = nests[0]?.seat.at(this.v) ? this.v : null, gx = (near ? near.x : x) + Math.cos(a) * d, gz = (near ? near.z : z) + Math.sin(a) * d;
        const e = 1.5;
        if (w.depth(gx, gz) > 0 || w.surface(gx, gz) < 0.8 || Math.hypot(w.surface(gx + e, gz) - w.surface(gx - e, gz), w.surface(gx, gz + e) - w.surface(gx, gz - e)) > e * 0.8) continue;
        if (nests.some((o) => o.seat.at(this.v) && Math.hypot(this.v.x - gx, this.v.z - gz) < R * 2.6)) continue;
        ground(gx, gz);
      }
      if (!nests.length) return null;
    }
    nests[0].seat.at(this.v);
    return { key, id, x: this.v.x, y: this.v.y, z: this.v.z, nests };
  }

  private draw(cam: THREE.Vector3, w: BirdWorld, dt: number, night: number): void {
    let b = 0, e = 0, c = 0;
    const T = w.time(), { v, s, q, m } = this, up = new THREE.Vector3(0, 1, 0);
    this.beg -= dt;
    const calls: [THREE.Vector3, number][] = [];
    for (const site of this.sites.values()) for (const n of site?.nests ?? []) {
      if (b >= 160 || !n.seat.at(v)) continue;
      const d = v.distanceTo(cam), R = n.r;
      if (!n.tree) v.y -= R * 0.12;
      this.bowls.setMatrixAt(b, m.compose(v, q.setFromAxisAngle(up, n.turn), s.set(R, R * (n.tree ? 1 : 0.6), R)));
      this.bowls.setColorAt(b++, n.tree ? this.c.setRGB(0.2, 0.135, 0.08) : this.c.setRGB(0.34, 0.27, 0.14));
      if (d > 140) continue;
      for (let i = 0; i < n.eggs + n.chicks; i++) {
        const a = n.turn + (i / (n.eggs + n.chicks)) * 6.28, k = R * 0.34;
        const x = v.x + Math.cos(a) * k, z = v.z + Math.sin(a) * k;
        if (n.eggs) {
          this.eggs.setMatrixAt(e, m.compose(this.p.set(x, v.y, z), q.setFromAxisAngle(up, a * 3), s.setScalar(R)));
          this.eggs.setColorAt(e++, this.c.setHex(site!.id % 2 ? 0xe4e0cc : 0x9cc0b8));
        } else {
          const hop = night > 0.6 ? 0.7 : 1 + 0.14 * Math.max(0, Math.sin(T * 9 + i * 2.1)) * smoothstep(0.2, 0.6, Math.sin(T * 0.5 + n.turn));
          this.chicks.setMatrixAt(c, m.compose(this.p.set(x, v.y - R * 0.16, z), q.setFromAxisAngle(up, a + Math.sin(T * 0.8 + i) * 0.7), s.set(R * 0.62, R * 0.62 * hop, R * 0.62)));
          this.chicks.setColorAt(c++, this.c.setHex(site!.id % 2 ? 0xb0a48e : 0xd8ceb8));
        }
      }
      if (n.chicks && d < 60) calls.push([v.clone(), d]);
    }
    if (this.beg <= 0) { this.beg = 2 + Math.random() * 4; if (calls.length && night < 0.5) this.onCall('Chicks', calls[Math.floor(Math.random() * calls.length)][0]); }
    for (const [mesh, n] of [[this.bowls, b], [this.eggs, e], [this.chicks, c]] as [THREE.InstancedMesh, number][]) {
      mesh.count = n; mesh.visible = n > 0;
      if (n) { mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor!.needsUpdate = true; }
    }
  }
  private p = new THREE.Vector3();
}
