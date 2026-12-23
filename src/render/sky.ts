import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import type { CSM } from 'three/addons/csm/CSM.js';
import { atmo } from './atmosphere.ts';
import { WEATHERS, type Look } from '../world/weather.ts';

const CLOUD_LIGHT = new THREE.Color(0xb4bccb);

/**
 * Sky dome (physical Preetham sky with clouds), sun/moon light, stars and the
 * image-based lighting environment captured from the sky.
 */
export class SkySystem {
  readonly sky = new Sky();
  readonly stars: THREE.Points;
  /** Hours, 0..24. */
  time = 9.5;
  /** Game hours per real second when auto cycling. */
  cycleSpeed = 0.05;
  auto = false;
  readonly sunDir = new THREE.Vector3();
  readonly lightColor = new THREE.Color();
  lightIntensity = 3;
  /** Weather to show. Overcast sky, weaker sun and moon, rainbow. */
  look: Look = WEATHERS[1].look;
  /** Color of the light from the sky, for rain and snow. */
  readonly skyLight = new THREE.Color();
  /** Lightning, 0..1. */
  flashLight = 0;
  private envLook = -1;
  private azimuth = THREE.MathUtils.degToRad(155);
  private pmrem: THREE.PMREMGenerator;
  private envScene = new THREE.Scene();
  private envRT: THREE.WebGLRenderTarget | null = null;
  private lastEnvSun = new THREE.Vector3(0, -2, 0);
  private envTimer = 0;
  private ambient = new THREE.AmbientLight(0x8fa8ff, 0);

  constructor(private renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.sky.scale.setScalar(60000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = 10; // after everything solid, so hidden sky (with its clouds) is never shaded
    const mat = this.sky.material as THREE.ShaderMaterial;
    mat.vertexShader = mat.vertexShader.replace('gl_Position.z = gl_Position.w;', `
      #ifdef USE_REVERSED_DEPTH_BUFFER
        gl_Position.z = 0.0;
      #else
        gl_Position.z = gl_Position.w;
      #endif`);
    // Night sky glow: Preetham alone goes pitch black after sunset.
    mat.uniforms.uNightSky = { value: 0 };
    mat.uniforms.uGray = { value: new THREE.Vector2() };
    mat.uniforms.uBow = { value: 0 };
    mat.uniforms.uBowSun = { value: new THREE.Vector3(0, 1, 0) };
    mat.uniforms.uFlash = atmo.uFlash;
    mat.uniforms.uFlashDir = atmo.uFlashDir;
    mat.fragmentShader = mat.fragmentShader
      .replace('uniform float time;', `uniform float time;
        uniform float uNightSky;
        uniform vec2 uGray; uniform float uBow; uniform vec3 uBowSun; uniform float uFlash; uniform vec3 uFlashDir;
        vec3 vgBow(float x) { // red outside, violet inside
          return clamp(vec3(1.0 - abs(x - 0.95) * 2.4, 1.0 - abs(x - 0.55) * 2.6, 1.0 - abs(x - 0.18) * 2.8), 0.0, 1.0);
        }`)
      // The stock sun disc reaches ~60000, which floods the bloom at sunset: keep it bright
      // enough to glow, not to wash out half the screen.
      .replace('vec3 sundiscColor = ( 760.0 * sundisc )', 'vec3 sundiscColor = ( 30.0 * sundisc )')
      .replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        `
        if (uGray.x > 0.0) {
          // Closed cloud layer: brighter towards the horizon and around the hidden sun, with slow billows.
          float dayG = smoothstep(-0.12, 0.3, vSunDirection.y);
          vec2 cp = direction.xz / (max(direction.y, 0.0) + 0.18);
          float billow = fbm(cp * 1.3 + time * 0.012, time * 0.01) * 0.5 + 0.5;
          float low = 1.0 - clamp(direction.y, 0.0, 1.0);
          vec3 veil = mix(vec3(0.86, 0.93, 1.04), vec3(1.0, 1.0, 1.0), low) * uGray.y * mix(0.62 + 0.5 * billow, 1.0, low * low * low) * (0.8 + 0.3 * low);
          veil *= 1.0 + 0.5 * pow(max(cosTheta, 0.0), 6.0);
          veil *= mix(vec3(1.0, 0.78, 0.66), vec3(1.0), smoothstep(0.0, 0.3, vSunDirection.y)) * dayG;
          texColor = mix(texColor, veil + vec3(0.03, 0.035, 0.05) * (0.6 + 0.8 * billow) * uNightSky, uGray.x);
        }
        if (uBow > 0.0 && direction.y > 0.0) {
          float ang = degrees(acos(clamp(-dot(direction, uBowSun), -1.0, 1.0)));
          vec3 bow = vgBow((ang - 39.6) / 2.6) * step(39.0, ang) * step(ang, 43.0) + vgBow((53.6 - ang) / 3.4) * 0.25 * step(49.8, ang) * step(ang, 54.4);
          bow += 0.12 * smoothstep(41.0, 20.0, ang); // brighter sky inside the bow
          texColor += bow * uBow * 0.6 * smoothstep(0.0, 0.06, direction.y);
        }
        texColor += vec3(0.5, 0.56, 0.7) * uFlash * (0.3 + 2.2 * pow(max(dot(direction, uFlashDir), 0.0), 14.0)) * (0.5 + uGray.x * 0.5);
        vec3 nightCol = mix(vec3(0.005, 0.007, 0.013), vec3(0.0015, 0.0025, 0.006), clamp(direction.y * 1.5, 0.0, 1.0));
        gl_FragColor = vec4( texColor + nightCol * uNightSky * (1.0 - uGray.x), 1.0 );`,
      );
    const u = mat.uniforms;
    u.turbidity.value = 2.6;
    u.rayleigh.value = 1.4;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.82;
    u.cloudCoverage.value = 0.38;
    u.cloudScale.value = 0.0006;
    u.cloudDensity.value = 0.55;
    u.cloudElevation.value = 0.55;
    scene.add(this.sky);
    scene.add(this.ambient);

    // The environment scene reuses the same sky material on a smaller box.
    const envSky = new THREE.Mesh(this.sky.geometry, mat);
    envSky.scale.setScalar(900);
    this.envScene.add(envSky);
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.stars = this.makeStars();
    scene.add(this.stars);
  }

  private makeStars(): THREE.Points {
    const n = 4000, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    let s = 12345;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u);
      pos.set([r * Math.cos(th) * 50000, Math.abs(u) * 50000, r * Math.sin(th) * 50000], i * 3);
      const b = 0.4 + rnd() * rnd() * 2.5, warm = rnd();
      col.set([b * (0.85 + warm * 0.15), b * 0.9, b * (1.05 - warm * 0.2)], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false, opacity: 0 });
    const p = new THREE.Points(g, m);
    p.frustumCulled = false;
    p.renderOrder = -1;
    return p;
  }

  /** Sun direction for a time of day. Max elevation ~62 degrees. */
  private computeSun(t: number, out: THREE.Vector3): THREE.Vector3 {
    const ang = ((t - 6) / 24) * Math.PI * 2; // 6h sunrise, 18h sunset
    const el = Math.asin(Math.sin(ang) * Math.sin(THREE.MathUtils.degToRad(62)));
    const az = this.azimuth + (ang - Math.PI / 2) * 0.9;
    return out.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
  }

  update(dt: number, camera: THREE.Camera, scene: THREE.Scene, csm: CSM | null): void {
    if (this.auto) this.time = (this.time + dt * this.cycleSpeed * 24 / 24) % 24;
    this.computeSun(this.time, this.sunDir);
    const u = (this.sky.material as THREE.ShaderMaterial).uniforms;
    u.sunPosition.value.copy(this.sunDir);
    u.time.value += dt;
    this.sky.position.copy(camera.position);
    this.stars.position.copy(camera.position);

    const el = this.sunDir.y;
    const day = THREE.MathUtils.smoothstep(el, -0.08, 0.06);
    const night = 1 - THREE.MathUtils.smoothstep(el, -0.2, -0.02);
    atmo.uNight.value = night;
    u.uNightSky.value = night;
    atmo.uSunDir.value.copy(this.sunDir);
    (this.stars.material as THREE.PointsMaterial).opacity = night * (1 - this.look.gray);

    // Weather.
    const w = this.look, dayG = THREE.MathUtils.smoothstep(el, -0.12, 0.3);
    u.cloudCoverage.value = w.clouds;
    u.cloudDensity.value = w.clouds < 0.02 ? 0 : 0.55;
    u.uGray.value.set(w.gray, w.lum);
    u.uBow.value = w.rainbow * THREE.MathUtils.smoothstep(el, 0.02, 0.15);
    // A real rainbow hides below the horizon while the sun is higher than 42 degrees: show it as if the sun were lower.
    const flat = Math.hypot(this.sunDir.x, this.sunDir.z) || 1, bowEl = Math.min(Math.asin(Math.max(el, 0)), 0.36);
    u.uBowSun.value.set((this.sunDir.x / flat) * Math.cos(bowEl), Math.sin(bowEl), (this.sunDir.z / flat) * Math.cos(bowEl));
    const glow = (0.14 + dayG) * (w.gray * w.lum + (1 - w.gray) * 0.6) + this.flashLight * 1.2;
    this.skyLight.setRGB(glow * 0.95, glow, glow * 1.06);

    // Sun (day) or moon (night) light.
    const lightDir = new THREE.Vector3();
    if (el > -0.05) {
      lightDir.copy(this.sunDir);
      const warm = THREE.MathUtils.smoothstep(el, 0.0, 0.35);
      this.lightColor.setRGB(1.0, 0.55 + 0.4 * warm, 0.3 + 0.6 * warm);
      this.lightIntensity = 3.2 * day * w.sun;
    } else {
      lightDir.copy(this.sunDir).negate();
      lightDir.y = Math.max(lightDir.y, 0.25);
      lightDir.normalize();
      this.lightColor.setRGB(0.55, 0.65, 1.0);
      this.lightIntensity = 0.7 * night * w.sun;
    }
    this.ambient.color.setHex(0x8fa8ff).lerp(CLOUD_LIGHT, w.gray * 0.8);
    this.ambient.intensity = 0.02 + 0.35 * night * (1 + w.gray * (1.3 - 1.1 * atmo.uSnowCover.value)) + this.flashLight * 5;
    if (csm) {
      csm.lightDirection.copy(lightDir).negate();
      for (const l of csm.lights) { l.color.copy(this.lightColor); l.intensity = this.lightIntensity; }
    }

    // Recapture the environment when the sun moved or clouds drifted enough.
    this.envTimer += dt;
    const mood = w.gray * (1 + w.lum) + w.clouds * 0.7;
    const changed = Math.abs(mood - this.envLook) > (this.envTimer > 0.4 ? 0.025 : 0.5);
    if (this.envRT === null || this.lastEnvSun.distanceTo(this.sunDir) > 0.006 || this.envTimer > 12 || changed) {
      this.envLook = mood;
      this.captureEnv(scene);
    }
  }

  private captureEnv(scene: THREE.Scene): void {
    const u = (this.sky.material as THREE.ShaderMaterial).uniforms;
    const disc = u.showSunDisc.value, flash = atmo.uFlash.value;
    atmo.uFlash.value = 0; // a flash is over long before the next capture
    u.showSunDisc.value = 0; // a sun disc in the IBL map would cause speckled highlights
    const rt = this.pmrem.fromScene(this.envScene, 0, 1, 5000);
    u.showSunDisc.value = disc;
    atmo.uFlash.value = flash;
    const old = this.envRT;
    this.envRT = rt;
    scene.environment = rt.texture;
    old?.dispose();
    this.lastEnvSun.copy(this.sunDir);
    this.envTimer = 0;
  }
}
