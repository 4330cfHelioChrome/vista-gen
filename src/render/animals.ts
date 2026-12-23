import * as THREE from 'three';
import { VOICES } from '../audio/calls.ts';
import { ANIMALS, SWIMS, chooseAnimal, type AnimalSpecies, type Where } from '../world/animalSpecies.ts';
import { clamp, lerp, smoothstep } from '../world/noise.ts';
import { animalGeometry } from './animalModel.ts';
import { atmo, patchMaterial } from './atmosphere.ts';
import type { BirdWorld } from './birds.ts';

export interface AnimalWorld extends BirdWorld { where(x: number, z: number): Where | null }

/**
 * Movement, run per vertex. aMove = (step phase, stride: leg swing in rad, neck bend in rad,
 * gallop 0..1); see animalModel.ts for aRig and aKnee.
 */
const POSE = /* glsl */ `
  attribute vec4 aRig; attribute vec2 aKnee; attribute vec4 aMove;
  void vgTurn(inout vec3 p, inout vec3 n, float a, vec2 o) { // around the x axis through (y, z) = o
    float c = cos(a), s = sin(a);
    vec2 q = p.yz - o;
    p.yz = o + vec2(q.x * c + q.y * s, q.y * c - q.x * s);
    n.yz = vec2(n.y * c + n.z * s, n.z * c - n.y * s);
  }
  void vgPose(inout vec3 p, inout vec3 n) {
    float part = aRig.x, w = aRig.y;
    if (part == 1.0) {
      float ph = aMove.x + 6.28318 * mix(w, aKnee.y, step(0.5, aMove.w));
      float lift = max(0.0, cos(ph)) * aMove.y;
      if (p.y < aKnee.x) vgTurn(p, n, -lift * 1.7, vec2(aKnee.x, aRig.w)); // knee
      vgTurn(p, n, sin(ph) * aMove.y + lift * 0.35, aRig.zw);
    } else if (part == 2.0) {
      vgTurn(p, n, -(aMove.z + 0.12 * aMove.y * sin(aMove.x * 2.0)) * w, aRig.zw);
    } else if (part == 3.0) {
      p.x += sin(uTime * 1.7 + aMove.x + w * 1.5) * w * w * 0.16 * (p.y + 0.2);
      p.y += aMove.w * w * 0.15;
    } else if (part == 5.0) {
      p.y += sin(aMove.x - w * 1.4) * w * aMove.y;
    } else if (part == 6.0) {
      p.x += sin(aMove.x - w * 1.4) * w * aMove.y;
    }
    p.y += aMove.w * 0.05 * sin(aMove.x) * (part == 1.0 ? 0.0 : 1.0);
  }
`;

const PATTERN = /* glsl */ `
  #include <color_fragment>
  if (vPat > 0.5) {
    vec3 q = vLocal; float m = 0.0;
    if (vPat < 1.5) { // zebra
      float w = q.z * 9.0 + sin(q.y * 5.0) * 1.1 + q.y * 3.0 * smoothstep(0.1, -0.5, q.z);
      m = smoothstep(-0.05, 0.25, sin(mix(w * 3.6, q.y * 46.0, smoothstep(0.78, 0.6, q.y))));
    } else if (vPat < 2.5) { // giraffe: cells with light seams
      vec2 g = vec2(atan(q.x, 0.6) * 5.0 + q.z * 3.4, q.y * 3.6), c = floor(g); float a = 9.0, b = 9.0;
      for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
        vec2 o = c + vec2(i, j); o += vec2(vgHash(o), vgHash(o + 7.7)) * 0.8;
        float d = length(g - o); if (d < a) { b = a; a = d; } else b = min(b, d);
      }
      m = smoothstep(0.06, 0.13, b - a);
    } else if (vPat < 3.5) { // rosettes
      vec2 g = vec2(q.z, q.y + q.x * 0.8) * 11.0, c = floor(g), f = fract(g) - 0.5 - (vec2(vgHash(c), vgHash(c + 3.1)) - 0.5) * 0.5;
      float r = length(f); m = smoothstep(0.42, 0.34, r) * smoothstep(0.12, 0.2, r + 0.09 * vgHash(c + 9.0));
    } else if (vPat > 4.5) { // spots
      vec2 g = vec2(q.z, q.y + q.x * 0.8) * 13.0, c = floor(g), f = fract(g) - 0.5 - (vec2(vgHash(c), vgHash(c + 3.1)) - 0.5) * 0.45;
      m = smoothstep(0.3, 0.2, length(f)) * step(0.15, vgHash(c + 5.0));
    } else { // tiger
      float w = sin(q.z * 26.0 + vgNoise(vec2(q.z * 5.0, q.y * 7.0)) * 5.0);
      m = smoothstep(0.55, 0.8, w) * smoothstep(0.1, 0.45, vgNoise(vec2(q.z * 9.0, q.y * 3.0 + q.x * 5.0)));
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, uMark, m * smoothstep(14.0, 2.0, length(fwidth(q)) * 30.0));
  }
`;

function depthMaterial(): THREE.MeshDepthMaterial {
  const d = new THREE.MeshDepthMaterial();
  d.onBeforeCompile = (s) => {
    s.uniforms.uTime = atmo.uTime;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nuniform float uTime;\n${POSE}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvec3 vgN = vec3(0.0, 1.0, 0.0); vgPose(transformed, vgN);');
  };
  d.customProgramCacheKey = () => 'vg-animal-depth';
  return d;
}

interface Animal {
  x: number; y: number; z: number;
  /** Heading (0 = +z), current speed, and the spot it is heading for. */
  dir: number; v: number; gx: number; gz: number;
  /** Two personal random numbers. */
  a: number; b: number;
  phase: number; bow: number; pitch: number; roll: number;
  ground: number; ahead: number; look: number; stay: number;
  gallop: number; stride: number;
  /** Height of the current jump. */
  hop: number;
}
interface Herd {
  id: number; s: AnimalSpecies;
  x: number; z: number; dir: number;
  /** Seconds until it moves on; seconds of flight left. */
  stay: number; fear: number;
  call: number; age: number; members: Animal[];
  trunks: { x: number; z: number }[]; blocked: number;
}

export const HERDS: Record<string, number> = { low: 4, medium: 7, high: 11 };
const REACH = 460, PUFFS = 48;

/** Herds, packs and pods around the camera. */
export class Animals {
  readonly group = new THREE.Group();
  /** One material per coat pattern color; all share one shader. */
  readonly materials: THREE.MeshStandardMaterial[];
  enabled = true;
  maxHerds = HERDS.medium;
  readonly herds: Herd[] = [];
  onCall: (name: string, at: { x: number; y: number; z: number }) => void = () => {};
  private meshes: (THREE.InstancedMesh | null)[] = ANIMALS.map(() => null);
  private depth = depthMaterial();
  private puffs: THREE.InstancedMesh;
  private spray: { p: THREE.Vector3; v: THREE.Vector3; age: number; life: number; size: number }[] = [];
  private random: () => number;
  private wait = 0;
  private tries = 0;
  private time = 0;
  private cam = new THREE.Vector3();
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private p = new THREE.Vector3();
  private sc = new THREE.Vector3();

  constructor(random: () => number = Math.random) {
    this.random = random;
    this.materials = ANIMALS.map((s) => patchMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: SWIMS.has(s.gait) ? 0.35 : 0.92, side: THREE.DoubleSide }), {
      cacheKey: 'vg-animal',
      uniforms: { uMark: { value: new THREE.Color(s.look.mark ?? 0) } },
      vertexHeader: `${POSE}\nattribute float aPat; varying float vPat; varying vec3 vLocal;`,
      vertexReplace: [['#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec3 vgP = position; vgPose(vgP, objectNormal);']],
      vertexBegin: 'transformed = vgP; vPat = aPat; vLocal = position;',
      fragmentHeader: 'varying float vPat; varying vec3 vLocal; uniform vec3 uMark;',
      colorFragment: PATTERN,
    }));
    this.puffs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false }), PUFFS);
    this.puffs.frustumCulled = false; this.puffs.count = 0; this.puffs.visible = false;
    this.group.add(this.puffs);
  }

  get total(): number { return this.herds.reduce((n, h) => n + h.members.length, 0); }
  get names(): string { return [...new Set(this.herds.map((h) => h.s.name))].join(', '); }

  clear(): void { this.herds.length = 0; this.spray.length = 0; this.tries = 0; this.wait = 0; this.draw(); }

  update(dt: number, cam: THREE.Vector3, velocity: THREE.Vector3, w: AnimalWorld, yaw = 0): void {
    if (!this.enabled) { if (this.herds.length) this.clear(); return; }
    if (dt <= 0) return;
    this.cam.copy(cam); this.time += dt; this.wait -= dt;
    if (this.wait <= 0 && this.herds.length < this.maxHerds) {
      this.wait = this.tries++ < 25 ? 0.05 : 0.6;
      this.spawn(cam, velocity, w, yaw);
    }
    for (let i = this.herds.length - 1; i >= 0; i--) {
      const h = this.herds[i];
      if (Math.hypot(h.x - cam.x, h.z - cam.z) > REACH || cam.y - h.members[0].y > REACH) { this.herds.splice(i, 1); continue; }
      h.age += dt;
      if (SWIMS.has(h.s.gait)) this.swim(h, dt, w); else this.roam(h, dt, cam, velocity, w);
      h.call -= dt;
      const voice = h.s.voice ? VOICES[h.s.voice] : null;
      if (voice && h.call <= 0) {
        h.call = voice.pause * (0.5 + 1.2 * this.random());
        const night = atmo.uNight.value > 0.5;
        if (!voice.when || (voice.when === 'night') === night) this.onCall(h.s.voice!, h.members[Math.floor(this.random() * h.members.length)]);
      }
    }
    this.draw();
    this.blow(dt);
  }

  // ---------------------------------------------------------------- places

  /** Can this animal stand (or swim) here? */
  private fits(s: AnimalSpecies, x: number, z: number, w: AnimalWorld): boolean {
    const d = w.depth(x, z);
    if (s.gait === 'leap' || s.gait === 'cruise') return d > s.look.deep * 5;
    if (s.gait === 'breach') return d > 25;
    if (d > (s.wades ?? 0.15) * 2.5) return false;
    const y = w.surface(x, z), e = 3;
    return Math.max(Math.abs(w.surface(x + e, z) - y), Math.abs(w.surface(x, z + e) - y), Math.abs(w.surface(x - e, z) - y), Math.abs(w.surface(x, z - e) - y)) / e < (s.climbs ?? 0.45);
  }

  private spawn(cam: THREE.Vector3, velocity: THREE.Vector3, w: AnimalWorld, yaw: number): void {
    const r = this.random, a = yaw + (r() < 0.65 ? (r() - 0.5) * 1.2 : r() * Math.PI * 2), d = 35 + 230 * r();
    const x = cam.x + velocity.x * 2 - Math.sin(a) * d, z = cam.z + velocity.z * 2 - Math.cos(a) * d;
    if (cam.y - w.surface(x, z) > 380) return;
    const present = ANIMALS.map((s) => this.herds.filter((h) => h.s === s).length);
    const id = chooseAnimal(w.habitat(x, z), w.where(x, z), present, r());
    if (id < 0) return;
    const s = ANIMALS[id];
    if (!this.fits(s, x, z, w)) return;
    const h: Herd = { id, s, x, z, dir: r() * 6.28, stay: 5 + 25 * r(), fear: 0, call: s.voice ? VOICES[s.voice].pause * r() : 0, age: 0, members: [], trunks: [], blocked: 0 };
    const n = Math.round(lerp(s.group[0], s.group[1], r()));
    for (let i = 0; i < n; i++) {
      const m: Animal = { x, y: 0, z, dir: h.dir + (r() - 0.5) * 2, v: 0, gx: x, gz: z, a: r(), b: r(), phase: r() * 6.28, bow: 0, pitch: 0, roll: 0, ground: 0, ahead: 0, look: 0, stay: 2 + r() * 6, gallop: 0, stride: 0, hop: 0 };
      this.slot(h, m, i);
      m.x = m.gx; m.z = m.gz;
      if (i && !this.fits(s, m.x, m.z, w)) continue;
      m.y = m.ground = m.ahead = this.floor(s, m.x, m.z, w);
      h.members.push(m);
    }
    this.scout(h, w);
    this.herds.push(h);
  }

  /** Height it stands or floats at. */
  private floor(s: AnimalSpecies, x: number, z: number, w: AnimalWorld): number {
    return w.surface(x, z) - Math.min(w.depth(x, z), (s.wades ?? 0.15) * (s.zoom ?? 1));
  }

  /** A place in the loose crowd around the herd's center. */
  private slot(h: Herd, m: Animal, i = Math.floor(this.random() * 1.3 * h.members.length)): void {
    const l = h.s.look, gap = Math.max(l.len, l.plan === 'penguin' ? 0.5 : 0) * (h.s.zoom ?? 1) * (h.s.gait === 'haul' ? 1.3 : 2.1), a = i * 2.4 + m.a * 1.5, d = gap * Math.sqrt(i + m.b * 0.8);
    m.gx = h.x + Math.cos(a) * d; m.gz = h.z + Math.sin(a) * d;
  }

  /** Remember the tree trunks around, to walk between them. */
  private scout(h: Herd, w: AnimalWorld): void {
    h.trunks = (w.trees(h.x, h.z, 45) ?? []).slice(0, 220).map((t) => ({ x: t.m[12], z: t.m[14] }));
  }

  // ---------------------------------------------------------------- on land

  private roam(h: Herd, dt: number, cam: THREE.Vector3, velocity: THREE.Vector3, w: AnimalWorld): void {
    const { s } = h, r = this.random, zoom = s.zoom ?? 1, size = s.look.h * zoom;
    // Flight: something large comes close, sooner when it is fast.
    if (s.shy && h.fear <= 0) {
      const reach = s.shy * (1 + Math.min(1, velocity.length() / 60));
      for (const m of h.members) if (Math.hypot(m.x - cam.x, m.y - cam.y, m.z - cam.z) < reach) { h.fear = 7 + 5 * r(); h.stay = 0; h.dir = Math.atan2(m.x - cam.x, m.z - cam.z); break; }
    }
    h.fear -= dt; h.stay -= dt;
    const flee = h.fear > 0;
    if (h.stay <= 0) {
      // Move on: try a few directions for good ground.
      const far = flee ? 90 : s.gait === 'haul' ? 6 + 10 * r() : 20 + 45 * r();
      let ok = false;
      for (let i = 0; i < 7 && !ok; i++) {
        const a = h.dir + (r() - 0.5) * (flee ? 0.4 + i * 0.5 : 2.2 + i * 0.6), x = h.x + Math.sin(a) * far, z = h.z + Math.cos(a) * far;
        ok = this.fits(s, x, z, w) && this.fits(s, (x + h.x) / 2, (z + h.z) / 2, w) && (s.gait !== 'haul' || w.surface(x, z) < 12);
        if (ok) { h.dir = a; h.x = x; h.z = z; }
      }
      h.members.forEach((m, i) => { this.slot(h, m, i); m.stay = flee ? 0 : r() * 3; });
      if (ok) this.scout(h, w);
      h.stay = flee ? 4 : (far / s.walk) + 14 + 30 * r();
    }
    for (const m of h.members) {
      const dx = m.gx - m.x, dz = m.gz - m.z, d = Math.hypot(dx, dz);
      m.stay -= dt;
      const going = d > size * 0.8 + 0.3 && m.stay <= 0;
      let want = 0;
      if (going) want = flee || d > 45 ? s.run * (0.8 + 0.25 * m.a) : s.walk * (0.85 + 0.35 * m.a);
      else if (m.stay < -4 - 14 * m.b && !flee) { this.slot(h, m); m.stay = 1 + 9 * r(); } // a few steps to fresh grass
      // Turn towards the goal, around trunks.
      let ax = dx / Math.max(d, 0.01), az = dz / Math.max(d, 0.01);
      const wide = 0.7 + s.look.wide * 1.5 * zoom;
      if (going) for (const t of h.trunks) {
        const tx = m.x - t.x, tz = m.z - t.z, q = tx * tx + tz * tz, reach = wide + 1.4 + m.v * 0.35;
        if (q < reach * reach && tx * ax + tz * az < 0) {
          const e = Math.sqrt(q) || 0.1, side = ax * tz - az * tx > 0 ? 1 : -1, k = (1 - e / reach) * 2.2;
          ax += -az * side * k; az += ax * side * k;
          if (e < wide) { m.x += (tx / e) * (wide - e) * Math.min(1, dt * 5); m.z += (tz / e) * (wide - e) * Math.min(1, dt * 5); }
        }
      }
      let turn = Math.atan2(ax, az) - m.dir;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      if (going) { const rate = m.v > s.walk * 1.8 ? 2.4 : 1.5; m.dir += clamp(turn, -rate * dt, rate * dt); want *= clamp(1.25 - Math.abs(turn) * 0.7, 0.15, 1); }
      m.v += (want - m.v) * Math.min(1, dt * (want > m.v ? 1.6 : 2.6));
      if (m.v < 0.03) m.v = 0;
      // Ground under the feet and one step ahead, which also gives the slope.
      m.look -= dt * (0.4 + m.v);
      const step = Math.max(s.look.len * zoom * 0.5, 0.3);
      if (m.look <= 0) {
        m.look = 0.22;
        const fx = m.x + Math.sin(m.dir) * step, fz = m.z + Math.cos(m.dir) * step;
        m.ground = this.floor(s, m.x, m.z, w); m.ahead = this.floor(s, fx, fz, w);
        if (going && w.depth(fx + Math.sin(m.dir) * 2, fz + Math.cos(m.dir) * 2) > (s.wades ?? 0.15) * 2.5) { m.gx = m.x; m.gz = m.z; m.v = 0; m.stay = 3; if (!flee) h.stay = Math.min(h.stay, 6); }
      }
      m.x += Math.sin(m.dir) * m.v * dt; m.z += Math.cos(m.dir) * m.v * dt;
      const slope = clamp(Math.atan2(m.ahead - m.ground, step), -0.8, 0.8);
      m.y += (m.ground - m.y) * Math.min(1, dt * (3 + m.v * 1.5));
      // Steps match the speed, so feet do not slide.
      const run = m.v > lerp(s.walk, s.run, 0.35), leg = (MODEL.leg(this.mesh(h.id, 1))) * zoom;
      m.gallop += ((run ? 1 : 0) - m.gallop) * Math.min(1, dt * 5);
      const amp = m.v === 0 ? 0 : clamp(0.16 + 0.2 * (m.v / s.walk) * (run ? 0 : 1) + (run ? 0.5 : 0), 0, run ? 0.62 : 0.4);
      m.stride += (amp - m.stride) * Math.min(1, dt * 6);
      const hop = s.gait === 'hop';
      if (m.v) m.phase += dt * m.v * Math.PI / Math.max(2 * leg * Math.sin(Math.max(m.stride, 0.12)) * (run ? 1.9 : 1) * (hop ? 1.6 : 1), 0.05);
      else m.phase += (0 - Math.sin(m.phase * 2)) * dt; // settle into a standing pose
      m.phase %= Math.PI * 200;
      const bounce = hop && m.v ? Math.max(0, Math.sin(m.phase)) * leg * (run ? 0.9 : 0.35) : 0;
      m.pitch += ((s.look.upright ? 0.55 - (run ? 0.35 : 0) : 0) + slope + (hop && m.v ? Math.cos(m.phase) * 0.12 : m.gallop * 0.06 * Math.cos(m.phase)) - m.pitch) * Math.min(1, dt * 7);
      m.roll = s.gait === 'haul' && s.look.plan === 'penguin' && m.v ? Math.sin(m.phase * 0.7) * 0.13 : 0;
      if (s.gait === 'haul' && s.look.plan === 'seal' && m.v) m.pitch += Math.sin(m.phase) * 0.03;
      // Heads: grazing, looking up now and then, all up when alarmed.
      const T = this.time * (0.12 + 0.08 * m.a) + m.b * 40, calm = m.v < 0.05 && !flee;
      const eat = s.eats === 'graze' ? smoothstep(-0.35, 0, Math.sin(T * 2.2) + 0.45) : s.eats === 'browse' ? smoothstep(0.75, 0.95, Math.sin(T)) : 0;
      const bow = MODEL.bow(this.mesh(h.id, 1)) + (s.look.upright ? 0.5 : 0);
      m.bow += ((calm ? eat * bow : 0) + (calm ? 0.08 * Math.sin(T * 7) : -0.05) - m.bow) * Math.min(1, dt * 1.8);
      m.hop = bounce;
    }
  }

  // ---------------------------------------------------------------- in the sea

  private swim(h: Herd, dt: number, w: AnimalWorld): void {
    const { s } = h, r = this.random, L = s.look.len, whale = s.gait === 'breach';
    h.stay -= dt;
    if (h.stay <= 0) {
      h.stay = 0.6;
      h.dir += (r() - 0.5) * 0.12;
      const d = 60 + L * 5;
      // Pass by the camera; turn back before the shallows.
      const cx = this.cam.x - h.x, cz = this.cam.z - h.z;
      if (Math.hypot(cx, cz) > 260) { const a = Math.atan2(cx, cz) - h.dir; h.dir += Math.atan2(Math.sin(a), Math.cos(a)) * 0.15; }
      if (!this.fits(s, h.x + Math.sin(h.dir) * d, h.z + Math.cos(h.dir) * d, w)) h.dir += 0.35 * (h.members[0].a < 0.5 ? 1 : -1);
    }
    h.x += Math.sin(h.dir) * s.walk * dt; h.z += Math.cos(h.dir) * s.walk * dt;
    h.members.forEach((m, i) => {
      const row = Math.ceil(i / 2), side = (i % 2 ? 1 : -1) * row * L * 0.85, back = row * L * (0.6 + m.a);
      const gx = h.x - Math.sin(h.dir) * back + Math.cos(h.dir) * side, gz = h.z - Math.cos(h.dir) * back - Math.sin(h.dir) * side;
      const want = Math.atan2(gx + Math.sin(h.dir) * L * 4 - m.x, gz + Math.cos(h.dir) * L * 4 - m.z) - m.dir;
      m.dir += clamp(Math.atan2(Math.sin(want), Math.cos(want)), -0.7 * dt, 0.7 * dt);
      const gap = (gx - m.x) * Math.sin(h.dir) + (gz - m.z) * Math.cos(h.dir);
      m.v = s.walk * clamp(1 + gap / (L * 6), 0.6, 1.6);
      m.x += Math.sin(m.dir) * m.v * dt; m.z += Math.cos(m.dir) * m.v * dt;
      const y0 = m.y, T = this.time + m.b * 60;
      if (whale) {
        // Three breaths at the surface, then a dive.
        const cycle = 52, t = T % cycle, up = t < 27 ? 1 : 0, breath = Math.sin(((t % 9) / 9) * Math.PI * 2 - Math.PI / 2);
        const goal = up ? lerp(-s.look.deep * 1.9, -s.look.deep * 0.35, smoothstep(-0.2, 0.9, breath)) : -s.look.deep * 5.5;
        m.y += (goal - m.y) * Math.min(1, dt * 0.55);
        if (up && breath > 0.93 && m.stay <= 0) {
          m.stay = 6;
          const at = { x: m.x + Math.sin(m.dir) * L * 0.33, y: 0.4, z: m.z + Math.cos(m.dir) * L * 0.33 };
          for (let k = 0; k < 9; k++) this.puff(at, 0.35 + 0.3 * r(), 4 + 4 * r(), 0.7);
          this.onCall('Blow', at);
        }
      } else if (s.gait === 'cruise') {
        m.y = s.look.deep * (-0.85 + 0.25 * Math.sin(T * 0.5));
      } else {
        // Arcs through the surface; now and then a real leap.
        const period = 1.5 + L * 0.35, u = (T % period) / period, n = Math.floor(T / period), high = !s.calm && Math.abs(Math.sin(n * 12.9898 + m.a * 78.2)) > 0.72;
        const arc = Math.sin(u * Math.PI * 2);
        m.y = arc > 0 ? arc * (high ? L * 0.62 : L * 0.1) - s.look.deep * 0.4 : arc * L * 0.35 - s.look.deep * 0.4;
        if (y0 > -0.05 && m.y <= -0.05 && high && Math.hypot(m.x - this.cam.x, m.z - this.cam.z) < 220) for (let k = 0; k < 5; k++) this.puff({ x: m.x, y: 0.1, z: m.z }, L * 0.07, 2.4, 1.2);
      }
      m.stay -= dt;
      const pitch = clamp(Math.atan2((m.y - y0) / Math.max(dt, 1e-3), m.v), -0.9, 0.9);
      m.pitch += (pitch - m.pitch) * Math.min(1, dt * (whale ? 1.5 : 7));
      m.phase = (m.phase + dt * (whale ? 1.6 : 7 - L * 0.4)) % (Math.PI * 200);
      m.stride = L * (whale ? 0.07 : 0.09); m.hop = 0;
    });
  }

  private puff(at: { x: number; y: number; z: number }, size: number, up: number, spread: number): void {
    const r = this.random;
    if (this.spray.length >= PUFFS) this.spray.shift();
    this.spray.push({ p: new THREE.Vector3(at.x, at.y, at.z), v: new THREE.Vector3((r() - 0.5) * spread * 2, up * (0.6 + 0.6 * r()), (r() - 0.5) * spread * 2), age: 0, life: 1 + r() * 1.3, size });
  }
  private blow(dt: number): void {
    this.spray = this.spray.filter((s) => (s.age += dt) < s.life);
    this.spray.forEach((s, i) => {
      s.v.y -= 5 * dt; s.v.multiplyScalar(1 - Math.min(1, dt * 0.9)); s.p.addScaledVector(s.v, dt);
      const u = s.age / s.life;
      this.puffs.setMatrixAt(i, this.m4.compose(s.p, this.q.identity(), this.sc.setScalar(s.size * (0.5 + 2.2 * u) * (1 - smoothstep(0.6, 1, u)) + 1e-3)));
    });
    (this.puffs.material as THREE.MeshBasicMaterial).color.setScalar(2.6 - 2.45 * atmo.uNight.value);
    this.puffs.count = this.spray.length; this.puffs.visible = this.puffs.count > 0;
    this.puffs.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------- drawing

  private mesh(id: number, need: number): THREE.InstancedMesh {
    let m = this.meshes[id];
    if (m && m.instanceMatrix.count >= need) return m;
    const cap = Math.max(16, THREE.MathUtils.ceilPowerOfTwo(need));
    if (m) { this.group.remove(m); m.geometry.dispose(); m.dispose(); }
    const geo = animalGeometry(ANIMALS[id].look);
    geo.setAttribute('aMove', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
    m = new THREE.InstancedMesh(geo, this.materials[id], cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
    m.frustumCulled = false; m.count = 0;
    m.castShadow = m.receiveShadow = true;
    m.customDepthMaterial = this.depth;
    this.meshes[id] = m;
    this.group.add(m);
    return m;
  }

  private draw(): void {
    const counts = ANIMALS.map(() => 0), fill = ANIMALS.map(() => 0);
    for (const h of this.herds) counts[h.id] += h.members.length;
    for (const h of this.herds) {
      const m = this.mesh(h.id, counts[h.id]), move = m.geometry.getAttribute('aMove') as THREE.InstancedBufferAttribute, zoom = h.s.zoom ?? 1;
      for (const a of h.members) {
        const i = fill[h.id]++;
        this.p.set(a.x, a.y + a.hop, a.z);
        // Farther animals are drawn a little larger, to stay visible.
        const k = zoom * (0.88 + 0.2 * a.b) * clamp(this.p.distanceTo(this.cam) / 120, 1, 1.5) * smoothstep(0, 1.2, h.age);
        this.q.setFromEuler(this.e.set(-a.pitch, a.dir, a.roll));
        m.setMatrixAt(i, this.m4.compose(this.p, this.q, this.sc.setScalar(k)));
        move.setXYZW(i, a.phase, a.stride, a.bow, a.gallop);
        const c = 0.84 + 0.26 * a.a;
        m.instanceColor!.setXYZ(i, c, c * (0.98 + 0.03 * a.b), c * (0.95 + 0.07 * a.b));
      }
    }
    this.meshes.forEach((m, id) => {
      if (!m) return;
      m.count = fill[id]; m.visible = m.count > 0;
      if (!m.count) return;
      m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true;
      (m.geometry.getAttribute('aMove') as THREE.InstancedBufferAttribute).needsUpdate = true;
    });
  }
}
const MODEL = {
  leg: (m: THREE.InstancedMesh): number => m.geometry.userData.leg,
  bow: (m: THREE.InstancedMesh): number => m.geometry.userData.bow,
};
