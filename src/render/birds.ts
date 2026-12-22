import * as THREE from 'three';
import { patchMaterial } from './atmosphere.ts';
import { BIRDS, chooseBird, type BirdLook, type BirdSpecies, type Habitat } from '../world/birdSpecies.ts';
import { clamp, lerp, smoothstep } from '../world/noise.ts';

/** The birds' view of the world. */
export interface BirdWorld {
  /** Height of the ground, or of the water on it. */
  surface(x: number, z: number): number;
  habitat(x: number, z: number): Habitat;
}

// ------------------------------------------------------------------ model

/** Share of the half wing where the "wrist" bends. */
const WRIST = 0.45;

/**
 * Low-poly bird, wingspan 1, flying towards +z. The `wing` attribute is the signed distance
 * from the shoulder along the wing (0 on the body): the vertex shader bends wings with it.
 */
export function birdGeometry(k: BirdLook): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], wing: number[] = [];
  const c = new THREE.Color();
  type P = [number, number, number];
  const root = k.girth * 0.5; // shoulder
  const tri = (a: P, b: P, d: P, hex: number, onWing = false) => {
    c.setHex(hex);
    for (const p of [a, b, d]) { pos.push(...p); col.push(c.r, c.g, c.b); wing.push(onWing ? Math.sign(p[0]) * Math.max(0, Math.abs(p[0]) - root) : 0); }
  };

  // Body, neck and head: six-sided rings from tail to beak.
  const L = k.body, g = k.girth, neck = k.neck ?? 0, z0 = -L * 0.5, z1 = L * 0.3;
  const hz = z1 + neck, hr = neck ? g * 0.42 : g * 0.62;
  const rings: [number, number, number, number, number][] = [ // z, y, radius, color above, below
    [z0, 0.0, g * 0.12, k.back, k.belly], [z0 + L * 0.2, 0, g * 0.6, k.back, k.belly], [z0 + L * 0.5, -g * 0.05, g, k.back, k.belly], [z1 - L * 0.08, 0, g * 0.8, k.back, k.belly],
  ];
  if (neck) rings.push([z1 + neck * 0.15, 0, g * 0.38, k.back, k.belly], [hz - hr, g * 0.1, g * 0.3, k.head, k.head]);
  rings.push([hz + hr * 0.2, g * 0.14, hr, k.head, k.head], [hz + hr * 1.3, g * 0.12, hr * 0.7, k.head, k.head], [hz + hr * 1.9, g * 0.06, hr * 0.28, k.bill, k.bill], [hz + hr * 1.9 + k.beak, 0, hr * 0.03, k.bill, k.bill]);
  const at = (r: number[], s: number): P => { const a = (s / 6) * Math.PI * 2; return [Math.sin(a) * r[2], r[1] + Math.cos(a) * r[2] * 0.9, r[0]]; };
  for (let r = 0; r + 1 < rings.length; r++) for (let s = 0; s < 6; s++) {
    const hex = s === 0 || s === 5 || s === 1 || s === 4 ? rings[r + 1][3] : rings[r + 1][4];
    tri(at(rings[r], s), at(rings[r + 1], s), at(rings[r], s + 1), hex);
    tri(at(rings[r], s + 1), at(rings[r + 1], s), at(rings[r + 1], s + 1), hex);
  }
  /** Thin surface with its own color on each side. */
  const sheet = (a: P, b: P, d: P, up: number, down: number, onWing = false) => {
    const flip = (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]) < 0;
    if (flip) [b, d] = [d, b];
    tri(a, b, d, up, onWing); tri(a, d, b, down, onWing);
  };
  // Tail fan, forked if the species has streamers; trailing legs.
  const tc = k.tailColor ?? k.back, tw = Math.min(k.tail * (k.fork ? 0.3 : 0.42), 0.075), tz = z0 + L * 0.12;
  for (const s of [-1, 1]) {
    if (k.fork) sheet([0, 0, tz], [s * tw, 0, z0 - k.tail], [0, 0, z0 - k.tail * 0.35], tc, tc);
    else { sheet([0, 0, tz], [s * tw, 0, z0 - k.tail * 0.8], [0, 0, z0 - k.tail], tc, tc); }
    if (k.legs) sheet([s * g * 0.3, -g * 0.3, z0 + L * 0.2], [s * g * 0.5, -g * 0.3, z0 + L * 0.2], [s * g * 0.35, -g * 0.2, z0 - k.legs], k.leg!, k.leg!);
  }
  // Wings: a strip of leading feathers and a strip of rear feathers.
  const half = 0.5, front = z1 - L * 0.05;
  const st = [0, 0.22, WRIST, 0.65, 0.82, k.fingers ? 0.84 : 1];
  const lead = (s: number) => front + 0.03 * Math.sin(Math.min(1, s / WRIST) * Math.PI * 0.5) - k.sweep * Math.max(0, s - WRIST) / (1 - WRIST);
  const depth = (s: number) => k.chord * (s < WRIST ? 1 : lerp(1, k.tip, ((s - WRIST) / (1 - WRIST)) ** (k.fingers ? 1 : 1.4))) * (k.fingers || s < 1 ? 1 : 0.15);
  for (const side of [-1, 1]) {
    const p = (s: number, d: number): P => [side * lerp(root * 0.6, half, s), k.girth * 0.35, lead(s) - depth(s) * d];
    for (let i = 0; i + 1 < st.length; i++) {
      const a = st[i], b = st[i + 1], outer = a >= 0.64 && k.tips !== undefined;
      const up = outer ? k.tips! : k.wing, rear = outer ? k.tips! : k.rear ?? k.wing, dn = outer ? k.tips! : k.under;
      const rearDn = outer ? k.tips! : k.rear !== undefined && k.fingers ? k.rear : k.under;
      sheet(p(a, 0), p(b, 0), p(a, 0.62), up, dn, true); sheet(p(b, 0), p(b, 0.62), p(a, 0.62), up, dn, true);
      sheet(p(a, 0.62), p(b, 0.62), p(a, 1), rear, rearDn, true); sheet(p(b, 0.62), p(b, 1), p(a, 1), rear, rearDn, true);
    }
    if (k.fingers) {
      const s0 = 0.83, n = 5, hex = k.tips ?? k.wing;
      for (let f = 0; f < n; f++) {
        const a = f / n, b = (f + 0.85) / n, m = (a + b) / 2, e = p(1 - Math.abs(m - 0.35) * 0.1, m);
        e[2] += (0.4 - m) * k.chord * 0.5;
        sheet(p(s0, a), e, p(s0, b), hex, hex, true);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('wing', new THREE.Float32BufferAttribute(wing, 1));
  geo.computeVertexNormals();
  return geo;
}

function birdMaterial(): THREE.MeshStandardMaterial {
  return patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), {
    cacheKey: 'vg-birds',
    vertexHeader: /* glsl */ `
      attribute float wing;
      attribute vec2 aFlap; // phase, strength (0 = gliding)
      // Angle of the arm and of the hand; the hand follows a little later.
      vec2 vgWing() {
        float beat = sin(aFlap.x), late = sin(aFlap.x - 0.9);
        return vec2(0.1 + aFlap.y * (0.12 + 0.62 * beat), 0.02 + aFlap.y * (0.55 * beat + 0.6 * late) * 0.75);
      }`,
    vertexReplace: [['#include <beginnormal_vertex>', /* glsl */ `#include <beginnormal_vertex>
      vec2 vgA = vgWing();
      if (wing != 0.0) {
        float a = (abs(wing) < ${(WRIST * 0.5).toFixed(3)} ? vgA.x : vgA.y) * sign(wing);
        objectNormal = vec3(objectNormal.x * cos(a) - objectNormal.y * sin(a), objectNormal.x * sin(a) + objectNormal.y * cos(a), objectNormal.z);
      }`]],
    vertexBegin: /* glsl */ `
      if (wing != 0.0) {
        float arm = min(abs(wing), ${(WRIST * 0.5).toFixed(3)}), hand = abs(wing) - arm;
        transformed.x += sign(wing) * (arm * (cos(vgA.x) - 1.0) + hand * (cos(vgA.y) - 1.0));
        transformed.y += arm * sin(vgA.x) + hand * sin(vgA.y);
      }
      transformed.y -= 0.035 * aFlap.y * sin(aFlap.x); // the body rises on the down stroke`,
  });
}

// ------------------------------------------------------------------ behavior

interface Bird {
  p: THREE.Vector3; v: THREE.Vector3;
  /** Two random numbers that make it an individual, and its slot in the group. */
  a: number; b: number; slot: number;
  bank: number; pitch: number;
  phase: number; flap: number;
  ground: number; look: number;
}
interface Flock {
  id: number; s: BirdSpecies;
  /** Moving center, its direction, and height above the surface. */
  c: THREE.Vector3; dir: number; turn: number; height: number;
  ground: number; look: number; age: number; leaving: number;
  birds: Bird[];
}

/** Groups on screen for a quality setting. */
export const FLOCKS: Record<string, number> = { low: 5, medium: 9, high: 14 };
const REACH = 1000;

export class Birds {
  readonly group = new THREE.Group();
  readonly material = birdMaterial();
  enabled = true;
  maxFlocks = FLOCKS.medium;
  readonly flocks: Flock[] = [];
  private meshes: (THREE.InstancedMesh | null)[] = BIRDS.map(() => null);
  private time = 0;
  private wait = 0;
  private tries = 0;
  private random: () => number;
  private cam = new THREE.Vector3();
  private target = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private sc = new THREE.Vector3();
  private m4 = new THREE.Matrix4();

  constructor(random: () => number = Math.random) { this.random = random; }

  get total(): number { return this.flocks.reduce((n, f) => n + f.birds.length, 0); }
  /** Kinds around the camera, for the info panel. */
  get names(): string { return [...new Set(this.flocks.map((f) => f.s.name))].join(', '); }

  /** Forget all birds (another world). The sky fills again at once. */
  clear(): void { this.flocks.length = 0; this.tries = 0; this.wait = 0; this.draw(); }

  /** `yaw`: where the camera looks (0 = -z, counterclockwise). */
  update(dt: number, cam: THREE.Vector3, velocity: THREE.Vector3, world: BirdWorld, night: number, yaw = 0): void {
    if (!this.enabled) { if (this.flocks.length) this.clear(); return; }
    if (dt <= 0) return;
    this.cam.copy(cam);
    this.time += dt;
    this.wait -= dt;
    if (this.wait <= 0 && this.flocks.length < this.maxFlocks) {
      // Quickly at first, then now and then.
      this.wait = this.tries++ < 25 ? 0.03 : 0.5;
      this.spawn(cam, velocity, world, yaw);
    }
    for (let i = this.flocks.length - 1; i >= 0; i--) {
      const f = this.flocks[i], owl = f.s.name === 'Owl';
      if (owl ? night < 0.2 : night > 0.8) f.leaving += dt; // off to roost
      const far = Math.hypot(f.c.x - cam.x, f.c.z - cam.z) > REACH || Math.abs(f.c.y - cam.y) > REACH;
      if (far || f.leaving > 4) { this.flocks.splice(i, 1); continue; }
      this.move(f, dt, cam, world);
    }
    this.draw();
  }

  private spawn(cam: THREE.Vector3, velocity: THREE.Vector3, world: BirdWorld, yaw: number): void {
    const r = this.random;
    // Around the point the camera will reach soon, more often in view than behind.
    const a = yaw + (r() < 0.6 ? (r() - 0.5) * 1.3 : r() * Math.PI * 2), d = 50 + 300 * r();
    const x = cam.x + velocity.x * 2 - Math.sin(a) * d, z = cam.z + velocity.z * 2 - Math.cos(a) * d;
    const present = BIRDS.map((s) => this.flocks.filter((f) => f.s === s).length);
    const id = chooseBird(world.habitat(x, z), present, r());
    if (id < 0) return;
    const s = BIRDS[id], ground = world.surface(x, z), above = cam.y - ground;
    let height = lerp(s.height[0], s.height[1], r());
    // High up, only birds that climb that far are met, near the camera's own height.
    if (above > s.height[1]) {
      if (above > s.ceiling * 1.3) return;
      height = Math.min(s.ceiling, above * (0.55 + 0.6 * r()));
    }
    const f: Flock = {
      id, s, c: new THREE.Vector3(x, ground + height, z), dir: r() * Math.PI * 2, turn: 0, height,
      ground, look: r() * 0.4, age: 0, leaving: 0, birds: [],
    };
    const n = Math.round(lerp(s.group[0], s.group[1], r()));
    for (let k = 0; k < n; k++) {
      const b: Bird = { p: new THREE.Vector3(), v: new THREE.Vector3(), a: r(), b: r(), slot: k, bank: 0, pitch: 0, phase: r() * 6.28, flap: 0.5, ground, look: r() * 0.5 };
      this.goal(f, b, b.p);
      b.v.set(Math.sin(f.dir), 0, Math.cos(f.dir)).multiplyScalar(s.speed);
      f.birds.push(b);
    }
    this.flocks.push(f);
  }

  /** Where a bird wants to be right now. */
  private goal(f: Flock, b: Bird, out: THREE.Vector3): void {
    const T = this.time, { s, c } = f, w = s.span * s.zoom;
    const spin = b.a < 0.5 ? 1 : -1;
    switch (s.flight) {
      case 'soar': { // a circle of its own around the thermal
        const R = 22 + 38 * b.b + w * 3, a = (s.speed / R) * T * (f.id % 2 ? 1 : -1) + b.slot * 2.4;
        out.set(c.x + Math.cos(a) * R, c.y + Math.sin(T * 0.11 + b.a * 6) * 12 + b.slot * 5, c.z + Math.sin(a) * R);
        break;
      }
      case 'gull': {
        const R = 18 + 45 * b.b, a = (s.speed / (R * 1.35)) * T * spin + b.a * 20;
        out.set(c.x + Math.cos(a) * R * 1.4, c.y + Math.sin(a * 0.7 + b.b * 9) * f.height * 0.45, c.z + Math.sin(a * 2) * R * 0.5 + Math.sin(a) * R * 0.6);
        break;
      }
      case 'skim': {
        const a = T * 0.42 + b.a * 6;
        const side = Math.sin(a) * 26 + (b.slot - 1) * 18;
        out.set(c.x + Math.cos(f.dir) * side, c.y + (0.5 + 0.5 * Math.sin(a * 2 + 1)) * 11, c.z - Math.sin(f.dir) * side);
        break;
      }
      case 'vee': {
        const row = Math.ceil(b.slot / 2), side = b.slot % 2 ? 1 : -1;
        const back = row * w * 1.15, off = side * row * w * 0.95;
        out.set(c.x - Math.sin(f.dir) * back + Math.cos(f.dir) * off, c.y + Math.sin(T * 0.5 + b.a * 6) * 0.4 * w, c.z - Math.cos(f.dir) * back - Math.sin(f.dir) * off);
        break;
      }
      case 'swarm': { // a shell that stretches, folds and turns inside out
        const u = b.a * Math.PI * 2 + T * 0.35 + Math.sin(T * 0.23) * 1.5, h = b.b * 2 - 1;
        const R = 12 * (0.75 + 0.45 * Math.sin(T * 0.47 + h * 2.2)) * (0.5 + 0.5 * ((b.slot * 0.618) % 1)) * 1.6;
        out.set(c.x + Math.cos(u) * R * (1.5 + 0.7 * Math.sin(T * 0.31)), c.y + h * 9 * (0.7 + 0.5 * Math.sin(T * 0.4 + u)) + Math.sin(u * 2 + T * 0.6) * 3, c.z + Math.sin(u) * R);
        break;
      }
      case 'dart': {
        const k = 0.55 + 0.5 * b.b;
        out.set(c.x + Math.sin(T * k + b.a * 30) * 22 + Math.sin(T * k * 2.3 + b.b * 40) * 7, c.y + Math.sin(T * k * 1.7 + b.a * 11) * f.height * 0.35, c.z + Math.cos(T * k * 1.13 + b.b * 30) * 22);
        break;
      }
      case 'roam':
        out.set(c.x + Math.sin(T * 0.21 + b.a * 40) * (6 + 5 * b.slot), c.y + Math.sin(T * 0.4 + b.b * 9) * 4, c.z + Math.cos(T * 0.17 + b.b * 40) * (6 + 5 * b.slot));
    }
  }

  private move(f: Flock, dt: number, cam: THREE.Vector3, world: BirdWorld): void {
    const { s } = f, r = this.random, water = s.flight === 'gull' || s.flight === 'skim' || s.name === 'Tern';
    f.age += dt;
    // The group's center wanders; coastal birds turn back when the shore is behind them.
    const pace = s.speed * ({ soar: 0.12, gull: 0.15, skim: 0.85, vee: 0.95, swarm: 0.45, dart: 0.2, roam: 0.75 })[s.flight];
    f.turn += ((r() - 0.5) * (s.flight === 'vee' ? 0.05 : 0.5) - f.turn * 0.4) * dt;
    f.look -= dt;
    if (f.look <= 0) {
      f.look = 0.5 + 0.2 * r();
      f.ground = world.surface(f.c.x, f.c.z);
      // Rising ground ahead: climb in time.
      const ahead = 3.5 * s.speed;
      f.ground = Math.max(f.ground, world.surface(f.c.x + Math.sin(f.dir) * ahead, f.c.z + Math.cos(f.dir) * ahead));
      if (water && s.suits({ ...world.habitat(f.c.x + Math.sin(f.dir) * 60, f.c.z + Math.cos(f.dir) * 60), night: 0 }) < 0.1) f.dir += 0.6 + 0.6 * r();
      // Resident birds stay around the camera; travelers pass by.
      const dx = cam.x - f.c.x, dz = cam.z - f.c.z;
      if (s.flight !== 'vee' && Math.hypot(dx, dz) > 280) {
        const want = Math.atan2(dx, dz) - f.dir;
        f.dir += Math.atan2(Math.sin(want), Math.cos(want)) * 0.35;
      }
    }
    f.dir += f.turn * dt;
    f.c.x += Math.sin(f.dir) * pace * dt; f.c.z += Math.cos(f.dir) * pace * dt;
    f.c.y += (f.ground + f.height - f.c.y) * Math.min(1, dt * 0.6);

    const g = this.target, least = Math.min(s.height[0] * 0.6, 10) * (s.flight === 'skim' ? 0.6 : 1);
    for (const b of f.birds) {
      this.goal(f, b, g);
      b.look -= dt;
      if (b.look <= 0) { b.look = 0.35 + 0.2 * b.a; b.ground = world.surface(b.p.x + b.v.x * 0.8, b.p.z + b.v.z * 0.8); }
      g.y = Math.max(g.y, b.ground + least);
      g.sub(b.p);
      // Make way for the camera.
      const cx = b.p.x - cam.x, cy = b.p.y - cam.y, cz = b.p.z - cam.z, near = Math.hypot(cx, cy, cz);
      if (near < 14) { const k = (14 - near) * 3 / Math.max(near, 0.5); g.x += cx * k; g.y += cy * k; g.z += cz * k; }
      // Birds cannot stop: they fly at about their own speed and turn towards the goal.
      const dist = g.length(), speed = s.speed * clamp(0.75 + dist / (s.speed * 5), 0.8, 1.45);
      if (dist > 1e-3) g.multiplyScalar(speed / dist); else g.copy(b.v);
      g.y = clamp(g.y, -speed * 0.45, speed * 0.4);
      const agile = 1 - Math.exp(-dt * (s.flight === 'dart' || s.flight === 'swarm' ? 3 : s.flight === 'vee' ? 1.6 : 1.3));
      const h0 = Math.atan2(b.v.x, b.v.z);
      b.v.lerp(g, agile);
      const v = b.v.length(), low = s.speed * 0.6;
      if (v < low) { if (v > 1e-3) b.v.multiplyScalar(low / v); else b.v.set(Math.sin(h0) * low, 0, Math.cos(h0) * low); }
      b.p.addScaledVector(b.v, dt);
      if (b.p.y < b.ground + least * 0.5) b.p.y += (b.ground + least * 0.5 - b.p.y) * Math.min(1, dt * 4);
      // Lean into turns like an aircraft.
      let dh = Math.atan2(b.v.x, b.v.z) - h0;
      dh = Math.atan2(Math.sin(dh), Math.cos(dh)) / dt;
      b.bank += (clamp(Math.atan((dh * s.speed) / 9.8), -1.1, 1.1) - b.bank) * Math.min(1, dt * 4);
      b.pitch = Math.asin(clamp(b.v.y / Math.max(b.v.length(), 1e-3), -1, 1));
      // Beat the wings to climb; else each kind has its own rhythm of beating and gliding.
      const n = Math.sin(this.time * (0.5 + b.a * 0.4) + b.b * 20);
      const duty = { soar: smoothstep(0.93, 1, n), gull: smoothstep(-0.1, 0.4, n), skim: smoothstep(0.85, 1, n), vee: 1, swarm: 1, dart: smoothstep(-0.7, -0.3, Math.sin(this.time * 3 + b.a * 30)), roam: smoothstep(-0.8, -0.4, n) }[s.flight];
      const work = Math.max(duty, smoothstep(0.15, 0.35, b.pitch));
      b.flap += (work - b.flap) * Math.min(1, dt * 4);
      b.phase = (b.phase + dt * s.beat * Math.PI * 2 * (0.9 + 0.2 * b.b)) % (Math.PI * 200);
    }
  }

  private mesh(id: number, need: number): THREE.InstancedMesh {
    let m = this.meshes[id];
    if (m && m.instanceMatrix.count >= need) return m;
    const cap = Math.max(16, THREE.MathUtils.ceilPowerOfTwo(need));
    // A fresh geometry too: three.js remembers the instance limit per geometry.
    if (m) { this.group.remove(m); m.geometry.dispose(); m.dispose(); }
    const geo = birdGeometry(BIRDS[id].look);
    geo.setAttribute('aFlap', new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2).setUsage(THREE.DynamicDrawUsage));
    m = new THREE.InstancedMesh(geo, this.material, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    this.meshes[id] = m;
    this.group.add(m);
    return m;
  }

  private draw(): void {
    const counts = BIRDS.map(() => 0), fill = BIRDS.map(() => 0);
    for (const f of this.flocks) counts[f.id] += f.birds.length;
    for (const f of this.flocks) {
      const m = this.mesh(f.id, counts[f.id]), flap = m.geometry.getAttribute('aFlap') as THREE.InstancedBufferAttribute;
      const size = f.s.span * f.s.zoom * smoothstep(0, 1.5, f.age) * (1 - smoothstep(1, 4, f.leaving));
      for (const b of f.birds) {
        const i = fill[f.id]++;
        this.q.setFromEuler(this.e.set(-b.pitch * 0.8, Math.atan2(b.v.x, b.v.z), -b.bank));
        m.setMatrixAt(i, this.m4.compose(b.p, this.q, this.sc.setScalar(size * (0.92 + 0.16 * b.b) * clamp(b.p.distanceTo(this.cam) / 110, 1, 2.2))));
        // (Farther birds are drawn larger, or they would vanish.)
        flap.setXY(i, b.phase, b.flap);
      }
    }
    this.meshes.forEach((m, id) => {
      if (!m) return;
      m.count = fill[id]; m.visible = m.count > 0;
      if (!m.count) return;
      m.instanceMatrix.needsUpdate = true;
      (m.geometry.getAttribute('aFlap') as THREE.InstancedBufferAttribute).needsUpdate = true;
    });
  }
}
