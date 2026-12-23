import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import type { CSM } from 'three/addons/csm/CSM.js';
import { atmo } from './atmosphere.ts';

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
    mat.fragmentShader = mat.fragmentShader
      .replace('uniform float time;', 'uniform float time;\nuniform float uNightSky;')
      // The stock sun disc reaches ~60000, which floods the bloom at sunset: keep it bright
      // enough to glow, not to wash out half the screen.
      .replace('vec3 sundiscColor = ( 760.0 * sundisc )', 'vec3 sundiscColor = ( 30.0 * sundisc )')
      .replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        `vec3 nightCol = mix(vec3(0.005, 0.007, 0.013), vec3(0.0015, 0.0025, 0.006), clamp(direction.y * 1.5, 0.0, 1.0));
        gl_FragColor = vec4( texColor + nightCol * uNightSky, 1.0 );`,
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
    (this.stars.material as THREE.PointsMaterial).opacity = night;

    // Sun (day) or moon (night) light.
    const lightDir = new THREE.Vector3();
    if (el > -0.05) {
      lightDir.copy(this.sunDir);
      const warm = THREE.MathUtils.smoothstep(el, 0.0, 0.35);
      this.lightColor.setRGB(1.0, 0.55 + 0.4 * warm, 0.3 + 0.6 * warm);
      this.lightIntensity = 3.2 * day;
    } else {
      lightDir.copy(this.sunDir).negate();
      lightDir.y = Math.max(lightDir.y, 0.25);
      lightDir.normalize();
      this.lightColor.setRGB(0.55, 0.65, 1.0);
      this.lightIntensity = 0.7 * night;
    }
    this.ambient.intensity = 0.02 + 0.35 * night;
    if (csm) {
      csm.lightDirection.copy(lightDir).negate();
      for (const l of csm.lights) { l.color.copy(this.lightColor); l.intensity = this.lightIntensity; }
    }

    // Recapture the environment when the sun moved or clouds drifted enough.
    this.envTimer += dt;
    if (this.envRT === null || this.lastEnvSun.distanceTo(this.sunDir) > 0.006 || this.envTimer > 12) {
      this.captureEnv(scene);
    }
  }

  private captureEnv(scene: THREE.Scene): void {
    const u = (this.sky.material as THREE.ShaderMaterial).uniforms;
    const disc = u.showSunDisc.value;
    u.showSunDisc.value = 0; // a sun disc in the IBL map would cause speckled highlights
    const rt = this.pmrem.fromScene(this.envScene, 0, 1, 5000);
    u.showSunDisc.value = disc;
    const old = this.envRT;
    this.envRT = rt;
    scene.environment = rt.texture;
    old?.dispose();
    this.lastEnvSun.copy(this.sunDir);
    this.envTimer = 0;
  }
}
