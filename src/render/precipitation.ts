import * as THREE from 'three';
import { atmo } from './atmosphere.ts';
import type { Look } from '../world/weather.ts';

/**
 * Rain, snow and hail. Particles fill boxes around the camera that repeat like tiles: what
 * leaves on one side comes back on the other, so a few thousand are enough. All motion happens in
 * the vertex shader. Splashes and bouncing hailstones sit on the real ground, bolts strike far away.
 */

/** Most particles per kind and quality. */
export const DROPS: Record<string, number> = { low: 9000, medium: 20000, high: 32000 };
/** Edge lengths (m) of the near and the far box. */
const BOX = [16, 46];
const SPOTS = 900;

const DEPTH_V = '#include <logdepthbuf_pars_vertex>', DEPTH_F = '#include <logdepthbuf_pars_fragment>';

function particles(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry(), n = DROPS.high;
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const r = new Float32Array(n * 4);
  let s = 4321;
  for (let i = 0; i < r.length; i++) r[i] = (s = (s * 16807) % 2147483647) / 2147483647;
  g.setAttribute('aRand', new THREE.InstancedBufferAttribute(r, 4));
  return g;
}

function dropMaterial(uniforms: Record<string, THREE.IUniform>, snow: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: snow ? 'snow' : 'rain', uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, defines: snow ? { SNOW: '' } : {},
    vertexShader: /* glsl */ `
      #include <common>
      ${DEPTH_V}
      attribute vec4 aRand;
      uniform vec3 uCam[2]; uniform vec3 uFall; uniform vec3 uStreak; uniform float uSize; uniform float uTime; uniform float uPixel;
      varying vec2 vQ; varying float vA;
      void main() {
        int far = aRand.w < 0.45 ? 0 : 1;
        float box = far == 0 ? ${BOX[0].toFixed(1)} : ${BOX[1].toFixed(1)};
        float own = fract(aRand.w * 37.0);
        vec3 p = aRand.xyz * box + uFall * (0.8 + 0.4 * own) - uCam[far];
        #ifdef SNOW
          p.xz += vec2(sin(uTime * (0.7 + own) + aRand.x * 40.0), cos(uTime * (0.6 + own) + aRand.z * 40.0)) * 0.35;
        #endif
        p = mod(p, box) - box * 0.5;
        vec3 c = (viewMatrix * vec4(p, 0.0)).xyz;
        float d = max(length(c), 0.01);
        #ifdef SNOW
          float real = uSize * (0.5 + own) * 0.02;
        #else
          float real = uSize * (0.6 + 0.8 * own) * 0.0045;
        #endif
        // Never thinner than a pixel: fade instead, so nothing flickers.
        float least = d * uPixel, w = max(real, least);
        vA = pow(min(1.0, real / least), 0.7) * smoothstep(box * 0.5, box * 0.38, d) * smoothstep(0.4, 1.2, d);
        if (far == 1) vA = max(vA, 0.0) * smoothstep(5.0, 9.0, d);
        vQ = position.xy;
        #ifdef SNOW
          c.xy += position.xy * w;
          // Blown flakes smear a little along their way.
          c += (viewMatrix * vec4(uStreak, 0.0)).xyz * position.y * 0.5;
        #else
          vec3 along = (viewMatrix * vec4(uStreak * (0.7 + 0.6 * own), 0.0)).xyz;
          vec3 side = cross(along, c);
          c += along * position.y * 0.5 + side / max(length(side), 1e-4) * position.x * w;
        #endif
        gl_Position = projectionMatrix * vec4(c, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      ${DEPTH_F}
      uniform vec3 uLight; uniform float uAlpha;
      varying vec2 vQ; varying float vA;
      void main() {
        #include <logdepthbuf_fragment>
        #ifdef SNOW
          float a = smoothstep(1.0, 0.35, length(vQ)) * 0.9;
        #else
          float a = (1.0 - vQ.x * vQ.x) * (1.0 - vQ.y * vQ.y);
        #endif
        a *= vA * uAlpha;
        if (a < 0.004) discard;
        gl_FragColor = vec4(uLight, a);
      }`,
  });
}

/** Crowns of splashing drops and hailstones that bounce and then lie there for a while. */
function spotMaterial(uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'splash', uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      #include <common>
      ${DEPTH_V}
      attribute vec4 aSpot; attribute vec2 aKind;
      uniform float uTime; uniform vec3 uEye;
      varying vec2 vQ; varying float vA; varying float vHail;
      void main() {
        float age = uTime - aSpot.w;
        vHail = aKind.x;
        vQ = position.xy;
        vec3 c = aSpot.xyz - uEye;
        float size = 0.0;
        if (vHail > 0.5) {
          // Two hops, each lower than the last.
          float hop = 0.22 + 0.2 * aKind.y, y = 0.0, x = min(age, hop * 1.6);
          if (age < hop) y = 4.9 * age * (hop - age) * 2.0;
          else if (age < hop * 1.6) y = 4.9 * (age - hop) * (hop * 1.6 - age) * 1.4;
          float turn = aKind.y * 40.0;
          c += vec3(cos(turn) * x * 0.9, y + 0.012, sin(turn) * x * 0.9);
          size = 0.013 + 0.012 * aKind.y;
          vA = smoothstep(6.0, 4.5, age) * step(0.0, age);
        } else {
          float t = age / 0.28;
          size = 0.012 + 0.045 * sqrt(clamp(t, 0.0, 1.0));
          c.y += size * 0.45;
          vA = t < 1.0 && t >= 0.0 ? (1.0 - t) * 0.55 : 0.0;
        }
        c = (viewMatrix * vec4(c, 0.0)).xyz;
        if (vA <= 0.0) size = 0.0;
        c.xy += position.xy * size;
        gl_Position = projectionMatrix * vec4(c, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      ${DEPTH_F}
      uniform vec3 uLight;
      varying vec2 vQ; varying float vA; varying float vHail;
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vQ), a;
        vec3 col = uLight;
        if (vHail > 0.5) { a = smoothstep(1.0, 0.8, r); col *= 0.75 + 0.35 * vQ.y; }
        else {
          // A crown: a ring seen from the side with a few droplets on its rim.
          float rim = abs(length(vQ * vec2(1.0, 2.6) + vec2(0.0, 1.0)) - 0.85);
          float jets = pow(abs(cos(vQ.x * 7.0)), 8.0) * step(0.0, vQ.y + 0.4) * smoothstep(0.6, -0.4, vQ.y) * step(abs(vQ.x), 0.8);
          a = max(smoothstep(0.22, 0.0, rim), jets * 0.7);
        }
        a *= vA;
        if (a < 0.01) discard;
        gl_FragColor = vec4(col, a);
      }`,
  });
}

/** Ragged path from the cloud to the ground with some branches, as triangles that face the viewer. */
function boltGeometry(height: number, face: THREE.Vector3, width: number): THREE.BufferGeometry {
  const pos: number[] = [], side = new THREE.Vector3(-face.z, 0, face.x).normalize();
  const strand = (from: THREE.Vector3, to: THREE.Vector3, w: number, forks: number): void => {
    let pts = [from, to];
    for (let k = 0, jag = from.distanceTo(to) * 0.13; k < 6; k++, jag *= 0.52) {
      const out = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const mid = pts[i - 1].clone().lerp(pts[i], 0.35 + Math.random() * 0.3).addScaledVector(side, (Math.random() - 0.5) * 2 * jag);
        mid.y += (Math.random() - 0.5) * jag * 0.5;
        out.push(mid, pts[i]);
      }
      pts = out;
    }
    const n = pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[i + 1], wa = w * (1 - (i / n) * 0.6), wb = w * (1 - ((i + 1) / n) * 0.6);
      const q = [a.clone().addScaledVector(side, -wa), a.clone().addScaledVector(side, wa), b.clone().addScaledVector(side, wb), b.clone().addScaledVector(side, -wb)];
      for (const v of [q[0], q[1], q[2], q[0], q[2], q[3]]) pos.push(v.x, v.y, v.z);
    }
    for (let f = 0; f < forks; f++) {
      const a = pts[Math.floor(n * (0.15 + 0.6 * Math.random()))], len = height * (0.12 + 0.25 * Math.random());
      strand(a, a.clone().add(new THREE.Vector3(0, -len, 0)).addScaledVector(side, (Math.random() < 0.5 ? -1 : 1) * len * (0.5 + 0.6 * Math.random())), w * 0.45, 0);
    }
  };
  strand(new THREE.Vector3().addScaledVector(side, (Math.random() - 0.5) * height * 0.5).setY(height), new THREE.Vector3(0, -20, 0), width, 5);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

export class Precipitation {
  readonly group = new THREE.Group();
  /** Particles at full strength (see DROPS). */
  count = DROPS.medium;
  /** Brightness of the current lightning flash, 0..1. */
  flash = 0;
  /** Weaker flashes for people who asked their system for less motion. */
  gentle = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  /** A strike at a place; `distance` in m. */
  onThunder: (distance: number) => void = () => {};
  private rain: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private snow: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private spots: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private bolt: THREE.Mesh;
  private boltMat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  private light = { value: new THREE.Color() };
  private cam = { value: [new THREE.Vector3(), new THREE.Vector3()] };
  private pixel = { value: 0.001 };
  private eye = { value: new THREE.Vector3() };
  private next = 0;
  private owed = [0, 0];
  private struck = 1e9;
  private flicker: number[] = [];

  constructor() {
    const make = (snow: boolean) => {
      const u = { uCam: this.cam, uFall: { value: new THREE.Vector3() }, uStreak: { value: new THREE.Vector3() }, uSize: { value: 1 }, uTime: atmo.uTime, uPixel: this.pixel, uLight: this.light, uAlpha: { value: 1 } };
      const m = new THREE.Mesh(particles(), dropMaterial(u, snow));
      m.renderOrder = 21;
      return m;
    };
    this.rain = make(false); this.snow = make(true);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', this.rain.geometry.getAttribute('position'));
    g.setIndex(this.rain.geometry.getIndex());
    g.setAttribute('aSpot', new THREE.InstancedBufferAttribute(new Float32Array(SPOTS * 4).fill(-1e6), 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aKind', new THREE.InstancedBufferAttribute(new Float32Array(SPOTS * 2), 2).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = SPOTS;
    this.spots = new THREE.Mesh(g, spotMaterial({ uTime: atmo.uTime, uEye: this.eye, uLight: this.light }));
    this.spots.renderOrder = 20;
    this.bolt = new THREE.Mesh(new THREE.BufferGeometry(), this.boltMat);
    this.bolt.renderOrder = 19;
    for (const m of [this.rain, this.snow, this.spots, this.bolt]) { m.frustumCulled = false; m.visible = false; this.group.add(m); }
  }

  /**
   * @param above Height of the camera over the ground. High above the clouds nothing falls.
   * @param light Color of the sky, which drops and flakes reflect.
   * @param surface Height of ground or water.
   */
  update(dt: number, cam: THREE.PerspectiveCamera, velocity: THREE.Vector3, look: Look, above: number, light: THREE.Color, surface: (x: number, z: number) => number): void {
    const p = cam.position, below = 1 - THREE.MathUtils.smoothstep(above, 1500, 2300);
    this.light.value.copy(light);
    this.eye.value.copy(p);
    this.pixel.value = Math.tan((cam.fov * Math.PI) / 360) / window.innerHeight * 1.1;
    BOX.forEach((b, i) => this.cam.value[i].set(p.x % b, p.y % b, p.z % b));
    const wind = look.wind * 1.7;
    const fly = (m: typeof this.rain, amount: number, fall: number, drift: number, shutter: number, longest: number, alpha: number) => {
      const n = Math.floor(Math.min(DROPS.high, this.count * amount) * below), u = m.material.uniforms;
      m.visible = n > 0;
      if (!n) return;
      m.geometry.instanceCount = n;
      const v = new THREE.Vector3(wind * drift * 0.8, -fall, wind * drift * 0.6);
      (u.uFall.value as THREE.Vector3).addScaledVector(v, dt);
      if (Math.abs(u.uFall.value.y) > 2e4) u.uFall.value.set(0, 0, 0);
      (u.uStreak.value as THREE.Vector3).copy(v).addScaledVector(velocity, -0.5).multiplyScalar(shutter).clampLength(0, longest);
      u.uSize.value = look.size;
      u.uAlpha.value = alpha;
    };
    fly(this.rain, look.rain, 7 + 2.5 * look.size, 1, 1 / 28, 1.1, 0.6);
    fly(this.snow, look.snow * 1.6, 1.1 + 0.25 * wind, 1.6, 1 / 60, 0.5, 1);
    this.splash(dt, p, look, above, surface);
    this.flare(dt);
  }

  private splash(dt: number, p: THREE.Vector3, look: Look, above: number, surface: (x: number, z: number) => number): void {
    const near = above < 30 && (look.rain > 0.02 || look.hail > 0.02);
    if (near) this.spots.visible = true;
    else if (this.spots.visible && look.hail < 0.02) this.spots.visible = false;
    if (!near) return;
    const spot = this.spots.geometry.getAttribute('aSpot') as THREE.InstancedBufferAttribute, kind = this.spots.geometry.getAttribute('aKind') as THREE.InstancedBufferAttribute;
    let changed = false;
    [look.rain * 700, look.hail * 130].forEach((rate, hail) => {
      this.owed[hail] = Math.min(this.owed[hail] + rate * dt, 25);
      for (; this.owed[hail] >= 1; this.owed[hail]--) {
        const a = Math.random() * 6.283, d = 1 + 16 * Math.random() ** 1.5 + above * 0.3;
        const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
        // Hailstones stay for seconds, so they get their own two thirds of the places.
        const i = hail ? Math.floor(SPOTS / 3) + (this.next++ % Math.floor((SPOTS * 2) / 3)) : Math.floor(Math.random() * (SPOTS / 3));
        spot.setXYZW(i, x, surface(x, z), z, atmo.uTime.value + Math.random() * dt);
        kind.setXY(i, hail, Math.random());
        changed = true;
      }
    });
    if (changed) spot.needsUpdate = kind.needsUpdate = true;
  }

  /** Lightning somewhere around, mostly in view. Half of it stays inside the clouds. */
  strike(p: THREE.Vector3, yaw: number, surface: (x: number, z: number) => number, visible = Math.random() < 0.55, distance = 500 + 5500 * Math.random() ** 1.4): void {
    if (this.struck < 0.7) return; // never more than a few flashes per second
    const a = yaw + (Math.random() < 0.65 ? (Math.random() - 0.5) * 1.1 : Math.random() * 6.283);
    const x = p.x - Math.sin(a) * distance, z = p.z - Math.cos(a) * distance, y = surface(x, z);
    this.struck = 0;
    // One to three pulses.
    this.flicker = [0, 0.09 + 0.05 * Math.random(), 0.25 + 0.2 * Math.random()].slice(0, 1 + Math.floor(Math.random() * 3));
    atmo.uFlashDir.value.set(x - p.x, y + 900 - p.y, z - p.z).normalize();
    this.power = Math.min(1, 0.45 + 700 / distance) * (this.gentle ? 0.25 : 1);
    this.bolt.visible = visible;
    if (visible) {
      this.bolt.geometry.dispose();
      const height = Math.max(1100, p.y - y + 500);
      this.bolt.geometry = boltGeometry(height, new THREE.Vector3(x - p.x, 0, z - p.z).normalize(), Math.max(0.9, distance * 0.0011));
      this.bolt.position.set(x, y - distance * distance * atmo.uCurvature.value, z);
      this.dim = Math.exp(-distance * atmo.uMist.value.x * 0.5);
    }
    this.onThunder(Math.hypot(distance, 700));
  }
  private power = 0;
  private dim = 1;

  private flare(dt: number): void {
    this.struck += dt;
    let f = 0;
    for (const at of this.flicker) if (this.struck >= at) f = Math.max(f, Math.exp(-(this.struck - at) * 11));
    if (this.struck > 1.2) f = 0;
    this.flash = f * this.power;
    atmo.uFlash.value = this.flash;
    if (!this.bolt.visible) return;
    if (this.struck > 0.6) { this.bolt.visible = false; return; }
    this.boltMat.color.setRGB(0.75, 0.82, 1).multiplyScalar((this.gentle ? 3 : 14) * (0.15 + f));
    this.boltMat.opacity = Math.min(1, f * 1.6) * this.dim;
  }
}
