import * as THREE from 'three';
import { VOICES } from '../audio/calls.ts';
import { patchMaterial } from './atmosphere.ts';
import { Nests, type NestSite } from './nests.ts';
import { treeSeat, type Seat, type Tree } from './perches.ts';
import { BIRDS, chooseBird, type BirdLook, type BirdSpecies, type Habitat } from '../world/birdSpecies.ts';
import { clamp, lerp, smoothstep } from '../world/noise.ts';

/** The birds' view of the world. */
export interface BirdWorld {
  /** Height of the ground, or of the water on it. */
  surface(x: number, z: number): number;
  habitat(x: number, z: number): Habitat;
  /** Water depth (m), 0 on land. */
  depth(x: number, z: number): number;
  /** Grown trees around a point; null = not known (yet). */
  trees(x: number, z: number, r: number): Tree[] | null;
  /** Vegetation year, and the clock of the wind shader. */
  year(): number;
  time(): number;
}

// ------------------------------------------------------------------ model

/** Share of the half wing where the "wrist" bends. */
const WRIST = 0.45;

/**
 * Low-poly bird, wingspan 1, flying towards +z. The `wing` attribute is the signed distance
 * from the shoulder along the wing (0 on the body): the vertex shader bends wings with it.
 * `rest` / `restN` hold the same bird sitting: wings folded, neck and legs upright, body raised
 * by `tilt` (rad). `userData.stand` is the height of the body over the feet.
 */
export function birdGeometry(k: BirdLook, tilt = 0.1): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], wing: number[] = [], rest: number[] = [], legs: number[] = [];
  const c = new THREE.Color();
  type P = [number, number, number];
  const root = k.girth * 0.5; // shoulder
  const front = k.body * 0.25;
  const lead = (s: number) => front + 0.03 * Math.sin(Math.min(1, s / WRIST) * Math.PI * 0.5) - k.sweep * Math.max(0, s - WRIST) / (1 - WRIST);
  // The sitting bird.
  const ct = Math.cos(tilt), sn = Math.sin(tilt);
  const raise = ([x, y, z]: P): P => [x, y * ct + z * sn, z * ct - y * sn];
  const sitBody = (p: P): P => {
    const [x, y, z] = p, front = k.body * 0.3, n = k.neck ?? 0;
    if (z <= front - k.body * 0.07) return raise(p);
    const b = raise([0, 0, front]), end = front + n - (n ? k.girth * 0.42 : 0) + 1e-6;
    if (n && z <= end) { const u = (z - front) / n; return [x, b[1] + u * n, b[2] - y + Math.sin(u * 3) * k.girth * 0.25]; }
    return [x, b[1] + n * 0.98 + y + (n ? 0 : k.girth * 0.2), b[2] + z - front - n];
  };
  const sitWing = ([x, , z]: P): P => {
    const s = Math.max(0, (Math.abs(x) - k.girth * 0.3) / (0.5 - k.girth * 0.3)), down = Math.max(0, lead(s) - z);
    // The front edge lies along the flank, the rear feathers meet over the back.
    const rise = Math.min(down * 0.65, k.girth * 1.15);
    return raise([Math.sign(x) * (k.girth * (1.04 - 0.55 * s) - rise * 0.5), k.girth * (0.25 * s - 0.35) + rise, lead(0) - s * 0.42 - down * 0.12]);
  };
  const tri = (a: P, b: P, d: P, hex: number, onWing = false, sit: (p: P) => P = onWing ? sitWing : sitBody) => {
    c.setHex(hex);
    for (const p of [a, b, d]) { rest.push(...sit(p)); legs.push(sit === sitWing || sit === sitBody ? 0 : 1); }
    for (const p of [a, b, d]) { pos.push(...p); col.push(c.r, c.g, c.b); wing.push(onWing ? Math.sign(p[0]) * Math.max(0, Math.abs(p[0]) - root) : 0); }
  };

  // Body, neck and head: six-sided rings from tail to beak.
  const L = k.body, g = k.girth, neck = k.neck ?? 0, z0 = -L * 0.5, z1 = L * 0.3;
  const stand = g * 0.75 + (k.legs ?? g * 0.9);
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
    // Legs trail behind long-legged birds in flight; others tuck them in.
    const w = k.legs ? 0.008 : 0.012, x = s * g * 0.4, hip: P = [x, -g * 0.4, z0 + L * 0.35], end: P = k.legs ? [x, -g * 0.2, z0 - k.legs] : hip;
    const leg = (a: P, b: P, d: P, A: P, B: P, D: P) => { for (const flip of [0, 1]) { const m = new Map<P, P>([[a, A], [b, B], [d, D]]); tri(a, flip ? d : b, flip ? b : d, k.leg ?? k.bill, false, (p) => m.get(p)!); } };
    const a1: P = [x - w, hip[1], hip[2]], a2: P = [x + w, hip[1], hip[2]], e1: P = [...end], e2: P = [...end];
    leg(a1, a2, e1, [x - w, -g * 0.3, 0], [x + w, -g * 0.3, 0], [x, -stand, 0]);
    leg(a1, a2, e2, [x - w * 3, -stand, 0.02], [x + w * 3, -stand, 0.02], [x, -stand + 0.004, -0.015]);
  }
  // Wings: a strip of leading feathers and a strip of rear feathers.
  const half = 0.5;
  const st = [0, 0.22, WRIST, 0.65, 0.82, k.fingers ? 0.84 : 1];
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
  const sitting = new THREE.BufferGeometry();
  sitting.setAttribute('position', new THREE.Float32BufferAttribute(rest, 3));
  sitting.computeVertexNormals();
  geo.setAttribute('rest', sitting.getAttribute('position'));
  geo.setAttribute('restN', sitting.getAttribute('normal'));
  geo.computeVertexNormals();
  geo.setAttribute('aLeg', new THREE.Float32BufferAttribute(legs, 1));
  geo.userData = { stand };
  return geo;
}

function birdMaterial(): THREE.MeshStandardMaterial {
  return patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), {
    cacheKey: 'vg-birds',
    vertexHeader: /* glsl */ `
      attribute float wing;
      attribute vec3 rest;
      attribute vec3 restN;
      attribute float aLeg;
      attribute vec3 aFlap; // phase, strength (0 = gliding), 1 = standing, 2 = sitting on its legs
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
      }
      objectNormal = normalize(mix(objectNormal, restN, min(aFlap.z, 1.0)) + vec3(0.0, 1e-4, 0.0));`]],
    vertexBegin: /* glsl */ `
      if (wing != 0.0) {
        float arm = min(abs(wing), ${(WRIST * 0.5).toFixed(3)}), hand = abs(wing) - arm;
        transformed.x += sign(wing) * (arm * (cos(vgA.x) - 1.0) + hand * (cos(vgA.y) - 1.0));
        transformed.y += arm * sin(vgA.x) + hand * sin(vgA.y);
      }
      transformed.y -= 0.035 * aFlap.y * sin(aFlap.x); // the body rises on the down stroke
      transformed = mix(transformed, rest, min(aFlap.z, 1.0));
      if (aFlap.z > 1.0) transformed *= 1.0 - aLeg;`,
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
  /** Where it wants to sit, whether it does, how far the wings are folded, and time to the next look around / shift. */
  seat: Seat | null; landed: boolean; fold: number; turn: number; shift: number;
}
interface Flock {
  id: number; s: BirdSpecies;
  /** Moving center, its direction, and height above the surface. */
  c: THREE.Vector3; dir: number; turn: number; height: number;
  ground: number; look: number; age: number; leaving: number;
  birds: Bird[];
  /** Seconds until the group settles down or leaves again. */
  rest: number; resting: boolean;
  /** Seconds until the next call. */
  call: number;
  /** Parents at a nest stay there. */
  site?: NestSite;
}

/** Groups on screen for a quality setting. */
export const FLOCKS: Record<string, number> = { low: 5, medium: 9, high: 14 };
const REACH = 1000, NESTING = 4;

export class Birds {
  readonly group = new THREE.Group();
  readonly material = birdMaterial();
  readonly nests = new Nests();
  /** Someone calls. */
  onCall: (name: string, at: THREE.Vector3) => void = () => {};
  /** Seats taken. */
  private taken = new Map<string, Bird>();
  enabled = true;
  maxFlocks = FLOCKS.medium;
  /** Share of the flocks that fly in this weather. */
  activity = 1;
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

  constructor(random: () => number = Math.random) {
    this.random = random;
    this.group.add(this.nests.group);
    this.nests.onCall = (n, p) => this.onCall(n, p);
  }

  get total(): number { return this.flocks.reduce((n, f) => n + f.birds.length, 0); }
  /** Kinds around the camera, for the info panel. */
  get names(): string { return [...new Set(this.flocks.map((f) => f.s.name))].join(', '); }

  /** Forget all birds (another world). The sky fills again at once. */
  clear(): void { this.flocks.length = 0; this.taken.clear(); this.tries = 0; this.wait = 0; this.nests.clear(); this.draw(); }

  /** `yaw`: where the camera looks (0 = -z, counterclockwise). */
  update(dt: number, cam: THREE.Vector3, velocity: THREE.Vector3, world: BirdWorld, night: number, yaw = 0): void {
    if (!this.enabled) { if (this.flocks.length || this.nests.sites.size) this.clear(); return; }
    if (dt <= 0) return;
    this.cam.copy(cam);
    this.time += dt;
    this.wait -= dt;
    this.nests.update(dt, cam, world, night);
    this.house(cam);
    const flying = this.flocks.filter((f) => !f.site), allowed = Math.ceil(this.maxFlocks * this.activity);
    for (const f of flying.slice(allowed)) if (!f.resting) f.leaving += dt; // off to shelter
    if (this.wait <= 0 && flying.length < allowed) {
      // Quickly at first, then now and then.
      this.wait = this.tries++ < 25 ? 0.03 : 0.5;
      this.spawn(cam, velocity, world, yaw);
    }
    for (let i = this.flocks.length - 1; i >= 0; i--) {
      const f = this.flocks[i], owl = f.s.name === 'Owl';
      const asleep = !owl && night > 0.8;
      if (owl ? night < 0.2 : asleep && !f.resting && !f.site) f.leaving += dt; // off to roost
      const far = Math.hypot(f.c.x - cam.x, f.c.z - cam.z) > REACH || Math.abs(f.c.y - cam.y) > REACH;
      if (far || f.leaving > 4 || (f.site && !this.nests.sites.get(f.site.key))) { for (const b of f.birds) this.leave(b, false); this.flocks.splice(i, 1); continue; }
      this.settle(f, dt, cam, world, asleep);
      this.move(f, dt, cam, world);
      f.call -= dt;
      if (f.call <= 0) {
        const voice = VOICES[f.s.name];
        f.call = voice.pause * (0.4 + 1.2 * this.random());
        if (!asleep) this.onCall(f.s.name, f.birds[Math.floor(this.random() * f.birds.length)].p);
      }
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
      ground, look: r() * 0.4, age: 0, leaving: 0, birds: [], rest: 12 + 40 * r(), resting: false, call: VOICES[s.name].pause * r(),
    };
    const n = Math.round(lerp(s.group[0], s.group[1], r()));
    for (let k = 0; k < n; k++) {
      f.birds.push(this.hatch(f, k));
    }
    this.flocks.push(f);
    // Some are met sitting.
    if (above < 160 && r() < 0.45 && this.findSeats(f, world)) this.sitDown(f);
  }

  private hatch(f: Flock, slot: number): Bird {
    const r = this.random;
    const b: Bird = { p: new THREE.Vector3(), v: new THREE.Vector3(), a: r(), b: r(), slot, bank: 0, pitch: 0, phase: r() * 6.28, flap: 0.5, ground: f.ground, look: r() * 0.5, seat: null, landed: false, fold: 0, turn: r() * 5, shift: 10 + 40 * r() };
    this.goal(f, b, b.p);
    b.v.set(Math.sin(f.dir), 0, Math.cos(f.dir)).multiplyScalar(f.s.speed);
    return b;
  }

  /** Put birds straight onto their seats (they were there before the camera came). */
  private sitDown(f: Flock): void {
    for (const b of f.birds) {
      if (!b.seat || !b.seat.at(b.p)) continue;
      const a = this.random() * 6.28;
      b.landed = true; b.fold = 1;
      b.v.set(Math.sin(a), 0, Math.cos(a)).multiplyScalar(0.01);
    }
  }

  // ---------------------------------------------------------------- sitting

  /** How high the body is above its seat. */
  private lift(f: Flock, b: Bird): number {
    const size = this.size(f, b), g = f.s.look.girth;
    return size * (b.seat?.nest ? g * 0.6 : b.seat?.float ? -g * 0.1 : this.stand(f.id));
  }
  private stand(id: number): number { return this.mesh(id, 1).geometry.userData.stand; }
  /** Drawn wingspan. Farther birds are drawn larger, or they would vanish. */
  private size(f: Flock, b: Bird): number { return f.s.span * f.s.zoom * (0.92 + 0.16 * b.b) * clamp(b.p.distanceTo(this.cam) / 110, 1, 2.2); }

  private take(b: Bird, seat: Seat): void { this.leave(b, false); b.seat = seat; this.taken.set(seat.key, b); }
  private leave(b: Bird, jump: boolean): void {
    if (b.seat && this.taken.get(b.seat.key) === b) this.taken.delete(b.seat.key);
    b.seat = null;
    if (b.landed && jump) { const a = Math.atan2(b.v.x, b.v.z); b.v.set(Math.sin(a) * 5, 3.5, Math.cos(a) * 5); b.flap = 1; }
    b.landed = false;
  }

  /** Look for seats around the group's center: tree tops, or open ground and water. False if there are none. */
  private findSeats(f: Flock, w: BirdWorld): boolean {
    const { s, c, birds } = f, r = this.random;
    if (c.y - f.ground > 260) return false;
    const seats: Seat[] = [];
    if (s.rests === 'tree') {
      const trees = w.trees(c.x, c.z, 70);
      if (trees?.length) {
        // One tree and its neighbors; large birds sit alone on a top.
        const t0 = trees[Math.floor(r() * trees.length)];
        const by = (t: Tree) => Math.hypot(t.m[12] - t0.m[12], t.m[14] - t0.m[14]);
        trees.sort((a, b) => by(a) - by(b));
        for (const t of trees) {
          for (let i = 0; i < (s.span > 1.5 ? 1 : t.tops.length) && seats.length < birds.length; i++) {
            const seat = treeSeat(t, i, w.year, w.time);
            if (!this.taken.has(seat.key) && seat.at(this.target) && this.target.y - t.m[13] > 3) seats.push(seat);
          }
          if (seats.length >= birds.length) break;
        }
      } else if (s.flight !== 'soar' && s.name !== 'Raven') return false;
    }
    if (!seats.length) {
      const legs = (s.look.legs ?? 0) * s.span * s.zoom * 0.8, gap = s.span * s.zoom * 0.75;
      for (let tries = 0; tries < 8 && !seats.length; tries++) {
        const a = r() * 6.28, d = 90 * Math.sqrt(r()), x = c.x + Math.sin(a) * d, z = c.z + Math.cos(a) * d;
        if (this.landSeat(x, z, s, legs, w)) for (let i = 0; i < birds.length * 2 && seats.length < birds.length; i++) {
          const q = i * 2.4 + a, e = gap * Math.sqrt(i) * (0.85 + 0.3 * r()), seat = this.landSeat(x + Math.cos(q) * e, z + Math.sin(q) * e, s, legs, w);
          if (seat) seats.push(seat);
        }
      }
    }
    if (!seats.length) return false;
    birds.forEach((b, i) => { if (seats[i]) this.take(b, seats[i]); });
    f.resting = true;
    f.rest = 18 + 45 * r();
    return true;
  }
  private landSeat(x: number, z: number, s: BirdSpecies, legs: number, w: BirdWorld): Seat | null {
    const depth = w.depth(x, z), y = w.surface(x, z), key = `${x.toFixed(1)},${z.toFixed(1)}`;
    if (depth > legs) return s.swims ? { key, float: true, at: (o) => { o.set(x, y + Math.sin(w.time() * 1.4 + x) * 0.04, z); return true; } } : null;
    if (y - depth < 0.3 && depth === 0) return null; // washed by waves
    if (Math.abs(w.surface(x + 1.5, z) - y) + Math.abs(w.surface(x, z + 1.5) - y) > 1.6) return null;
    return { key, at: (o) => { o.set(x, y - depth, z); return true; } };
  }

  private settle(f: Flock, dt: number, cam: THREE.Vector3, w: BirdWorld, asleep: boolean): void {
    const r = this.random;
    // Whoever is disturbed flies up, and takes the group along (parents only leave their own nest).
    let alarm = false;
    for (const b of f.birds) if (b.landed && b.p.distanceTo(cam) < (f.site ? 5 : 8 + f.s.span * 2)) { alarm = true; if (f.site) { this.leave(b, true); b.shift = 15; } }
    if (f.site) {
      const { nests } = f.site;
      for (const b of f.birds) {
        b.shift -= dt;
        if (b.shift > 0 || (asleep && b.landed)) continue;
        b.shift = 20 + 35 * r();
        if (b.seat) this.leave(b, true);
        else { const n = nests[b.slot % nests.length]; if (!this.taken.has(n.seat.key)) this.take(b, n.seat); else b.shift = 4; }
      }
      return;
    }
    f.rest -= dt;
    if (alarm) { f.rest = 0; asleep = false; }
    if (f.rest > 0 || asleep) return;
    if (f.resting) {
      f.resting = false;
      f.rest = 25 + 50 * r();
      for (const b of f.birds) this.leave(b, true);
    } else if (!this.findSeats(f, w)) f.rest = 6 + 6 * r();
  }

  /** Parents for the nearest nests. */
  private house(cam: THREE.Vector3): void {
    if (this.flocks.filter((f) => f.site).length >= NESTING) return;
    let best: NestSite | null = null, d0 = 280;
    for (const s of this.nests.sites.values()) {
      if (!s) continue;
      const d = Math.hypot(s.x - cam.x, s.z - cam.z);
      if (d < d0 && !this.flocks.some((f) => f.site === s)) { d0 = d; best = s; }
    }
    if (!best) return;
    const s = BIRDS[best.id], r = this.random, f: Flock = {
      id: best.id, s, c: new THREE.Vector3(best.x, best.y + 14, best.z), dir: r() * 6.28, turn: 0, height: 14, ground: best.y, look: 0, age: 0, leaving: 0,
      birds: [], rest: 0, resting: false, call: VOICES[s.name].pause * r(), site: best,
    };
    const n = best.nests.length;
    for (let k = 0; k < (n === 1 ? 2 : Math.ceil(n * 1.4)); k++) {
      const b = this.hatch(f, k);
      if (k < n && !this.taken.has(best.nests[k].seat.key)) this.take(b, best.nests[k].seat);
      f.birds.push(b);
    }
    this.sitDown(f);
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
    f.age += dt;
    if (!f.resting && !f.site) this.wander(f, dt, cam, world);
    this.steer(f, dt, cam, world);
  }

  /** Move the group's center. */
  private wander(f: Flock, dt: number, cam: THREE.Vector3, world: BirdWorld): void {
    const { s } = f, r = this.random, water = s.flight === 'gull' || s.flight === 'skim' || s.name === 'Tern';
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
  }

  /** Move the birds. */
  private steer(f: Flock, dt: number, cam: THREE.Vector3, world: BirdWorld): void {
    const { s } = f, r = this.random;
    const g = this.target, least = Math.min(s.height[0] * 0.6, 10) * (s.flight === 'skim' ? 0.6 : 1);
    for (const b of f.birds) {
      if (b.seat && !b.seat.at(g)) this.leave(b, true); // the tree fell
      b.fold += ((b.landed ? 1 : 0) - b.fold) * Math.min(1, dt * (b.landed ? 5 : 9));
      if (b.seat) {
        g.y += this.lift(f, b);
        const d = g.distanceTo(b.p);
        if (b.landed || d < 0.4 + b.v.length() * dt) {
          b.p.copy(g);
          let a = Math.atan2(b.v.x, b.v.z);
          b.turn -= dt;
          if (!b.landed) { b.landed = true; b.turn = 2 + 4 * r(); }
          else if (b.turn <= 0) { a += (r() - 0.5) * 2.4; b.turn = 1.5 + 7 * r() * Math.max(0.4, s.span); }
          b.v.set(Math.sin(a), 0, Math.cos(a)).multiplyScalar(0.01);
          b.bank *= 1 - Math.min(1, dt * 6); b.pitch = 0; b.flap *= 1 - Math.min(1, dt * 6);
          continue;
        }
        // Come in from slightly above, slowing down with beating wings.
        const speed = clamp(d * 0.9, 2.2, s.speed);
        g.y += Math.min(d * 0.12, 5);
        g.sub(b.p).setLength(speed);
        const h = Math.atan2(b.v.x, b.v.z);
        b.v.lerp(g, 1 - Math.exp(-dt * 3.2));
        b.p.addScaledVector(b.v, dt);
        const dh = Math.atan2(b.v.x, b.v.z) - h;
        b.bank += (clamp((Math.atan2(Math.sin(dh), Math.cos(dh)) / Math.max(dt, 1e-3)) * 0.5, -0.7, 0.7) - b.bank) * Math.min(1, dt * 4);
        b.pitch = d < 12 ? 0.35 * (1 - d / 12) : Math.asin(clamp(b.v.y / Math.max(b.v.length(), 1e-3), -0.6, 0.6));
        b.flap += ((d < 16 ? 1 : 0.3) - b.flap) * Math.min(1, dt * 4);
        b.phase = (b.phase + dt * s.beat * Math.PI * 2) % (Math.PI * 200);
        continue;
      }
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
    const geo = birdGeometry(BIRDS[id].look, BIRDS[id].name === 'Owl' ? 1.1 : BIRDS[id].rests === 'tree' ? 0.7 : 0.08);
    geo.setAttribute('aFlap', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage));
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
      const shown = smoothstep(0, 1.5, f.age) * (1 - smoothstep(1, 4, f.leaving));
      for (const b of f.birds) {
        const i = fill[f.id]++;
        this.q.setFromEuler(this.e.set(-b.pitch * 0.8, Math.atan2(b.v.x, b.v.z), -b.bank));
        m.setMatrixAt(i, this.m4.compose(b.p, this.q, this.sc.setScalar(this.size(f, b) * shown)));
        flap.setXYZ(i, b.phase, b.flap, b.fold * (b.seat?.float || b.seat?.nest ? 2 : 1));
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
