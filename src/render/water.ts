import * as THREE from 'three';
import { GLSL_DROP_RINGS, GLSL_NOISE, atmo, patchMaterial } from './atmosphere.ts';
import { SEA_LEVEL } from '../world/generator.ts';

/**
 * Water rendering: the open sea (a camera-following grid with real geometric
 * waves) and inland water (lakes and flowing rivers, meshes per terrain tile).
 *
 * Based on Photon Shaders by SixthSurge (see licenses/PHOTON_LICENSE.txt):
 * - the small-scale ripple height field is a port of Photon's
 *   `gerstner_wave` / `get_water_height` (include/surface/water_normal.glsl), with its
 *   constants (frequency 0.7, persistence 0.5, lacunarity 1.7, wavelength x1.5 per
 *   iteration, golden-angle rotation, noise-distorted phase), and its normal from
 *   finite differences with Photon's normal influence (0.1 flowing, ~0.04 still);
 * - the water body color follows Photon's `water_fog_simple` (include/fog/simple_fog.glsl):
 *   per-channel absorption, transmittance exp(-extinction * distance), a
 *   Henyey-Greenstein (g = 0.4) phase for sunlight plus isotropic ambient light,
 *   the single-scattering integral and the multiple-scattering energy term.
 *
 * Added on top: a sum of true Gerstner waves (vertex displacement + analytic
 * normals) for ocean swell, shoaling surf rolling onto beaches, crest / shore foam
 * (sea depth comes from a height field sampled around the camera), and a two-phase
 * flow map that advects ripples and foam streaks along river currents.
 */

/** Photon's ripple height field (water_normal.glsl), ported to WebGL with value noise instead of noisetex. */
const GLSL_PHOTON_WAVES = /* glsl */ `
float vgGerstnerRipple(vec2 coord, vec2 waveDir, float t, float noise, float wavelength) {
  const float g = 9.8;
  float k = 6.2831853 / wavelength;
  float w = sqrt(g * k);
  float x = w * t - k * (dot(waveDir, coord) + noise);
  float s = sin(x) * 0.5 + 0.5;
  return s * s;
}
float vgRippleHeight(vec2 coord, vec2 waveDir, float t, bool rotate) {
  const int ITER = 3;
  const float frequency0 = 0.7, persistence = 0.5, lacunarity = 1.7;
  const float noiseFrequency = 0.007, noiseStrength = 2.0;
  const float goldenAngle = 2.39996323;
  mat2 rot = rotate ? mat2(cos(goldenAngle), sin(goldenAngle), -sin(goldenAngle), cos(goldenAngle)) : mat2(1.0);
  vec2 nc = (coord + vec2(0.0, 0.25 * t)) * noiseFrequency;
  float height = 0.0, wavelength = 1.0, amplitude = 1.0, frequency = frequency0;
  for (int i = 0; i < ITER; i++) {
    float n = vgNoise(nc * 64.0);
    height += vgGerstnerRipple(coord * frequency, waveDir, t, n * noiseStrength, wavelength) * amplitude;
    nc *= 2.5;
    amplitude *= persistence;
    frequency *= lacunarity;
    wavelength *= 1.5;
    waveDir = rot * waveDir;
  }
  // Height variation (Photon: WATER_WAVES_HEIGHT_VARIATION).
  height *= max(0.4, vgNoise((coord + vec2(0.0, 0.1 * t)) * 0.001 * 64.0) * 2.0 - 0.5);
  return height * (1.0 - persistence) / (1.0 - pow(persistence, float(ITER)));
}
/** Photon's get_water_normal: returns the slope (dH/dx, dH/dz) scaled by the normal influence. */
vec2 vgRippleSlope(vec2 coord, vec2 flowDir, bool flowing, float influence) {
  float t = (flowing ? 0.7 : 0.5) * uTime;
  vec2 dir = flowing ? flowDir : vec2(cos(0.5236), sin(0.5236));
  const float h = 0.1;
  float w0 = vgRippleHeight(coord, dir, t, !flowing);
  float w1 = vgRippleHeight(coord + vec2(h, 0.0), dir, t, !flowing);
  float w2 = vgRippleHeight(coord + vec2(0.0, h), dir, t, !flowing);
  return vec2(w1 - w0, w2 - w0) / h * influence;
}
`;

/** Ocean swell: a sum of Gerstner waves around the wind direction, plus surf near the shore. */
const GLSL_SEA = /* glsl */ `
uniform sampler2D uSeabed; uniform vec4 uSeabedRect; uniform float uSeaState;
const int VG_WAVES = 8;
/** Per wave: direction, length (m), phase (see swell()). */
uniform vec4 uWaves[VG_WAVES];
const float VG_STEEP = 1.5;
float vgSeaDepth(vec2 p) {
  if (uSeabedRect.w < 0.5) return 60.0;
  vec2 uv = (p - uSeabedRect.xy) * uSeabedRect.z;
  float e = min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y));
  float d = -textureLod(uSeabed, clamp(uv, 0.0, 1.0), 0.0).r;
  return mix(60.0, d, smoothstep(0.0, 0.06, e));
}
vec2 vgSeabedGrad(vec2 p) {
  float e = 10.0;
  return vec2(vgSeaDepth(p + vec2(e, 0.0)) - vgSeaDepth(p - vec2(e, 0.0)), vgSeaDepth(p + vec2(0.0, e)) - vgSeaDepth(p - vec2(0.0, e))) / (2.0 * e);
}
/** Local sea state: wave groups and calmer / rougher regions. */
float vgSwell(vec2 p) {
  float region = 0.55 + 0.9 * vgNoise(p / 9000.0);
  float group = max(0.35, vgNoise(p * 0.004 + uTime * vec2(0.012, 0.008)) * 2.0 - 0.3);
  return uSeaState * region * group;
}
float vgWaveAmp(float L, float depth, float swell) {
  return L * 0.0088 * swell * smoothstep(0.0, L * 0.16, depth);
}
/** Surf: crests that follow the depth contours and roll towards the beach. Returns crest shape 0..1. */
float vgSurf(vec2 p, float depth, out float amp, out float dCrest) {
  float ph = depth * 1.05 + uTime * 1.25 + vgNoise(p * 0.012) * 6.0;
  float s = 0.5 + 0.5 * sin(ph);
  amp = 0.5 * uSeaState * smoothstep(0.15, 1.5, depth) * (1.0 - smoothstep(4.0, 14.0, depth));
  dCrest = 4.0 * s * s * s * 0.5 * cos(ph) * 1.05; // d(crest)/d(depth)
  return s * s * s * s;
}
`;

const SEA_VERTEX = /* glsl */ `
{
  vec2 p = (modelMatrix * vec4(transformed, 1.0)).xz;
  vBaseXZ = p;
  float dist = length(p - cameraPosition.xz);
  float fade = 1.0 - smoothstep(700.0, 2600.0, dist);
  if (fade > 0.0) {
    float depth = vgSeaDepth(p);
    float swell = vgSwell(p);
    vec3 disp = vec3(0.0);
    for (int i = 0; i < VG_WAVES; i++) {
      vec2 D = uWaves[i].xy; float L = uWaves[i].z, ph = uWaves[i].w;
      float k = 6.2831853 / L, w = sqrt(9.81 * k);
      float A = vgWaveAmp(L, depth, swell);
      float th = k * dot(D, p) - w * uTime + ph;
      disp.xz += D * (VG_STEEP * A * cos(th));
      disp.y += A * sin(th);
    }
    float sa, dc;
    float crest = vgSurf(p, depth, sa, dc);
    disp.y += crest * sa;
    transformed += disp * fade;
  }
}
`;

/** Shared water shading: sets globals vgWN (world normal), vgFoam, vgDepth, vgAbs. */
const NORMAL_SEA = /* glsl */ `
{
  vec2 p = vBaseXZ;
  float dist = length(vWorldPos - cameraPosition);
  vgDepth = max(vgSeaDepth(p), 0.0);
  float swell = dist < uWaves[0].z * 140.0 ? vgSwell(p) : 0.0;
  vec3 n = vec3(0.0, 1.0, 0.0);
  float jac = 1.0;
  for (int i = 0; i < VG_WAVES; i++) {
    vec2 D = uWaves[i].xy; float L = uWaves[i].z, ph = uWaves[i].w;
    if (dist > L * 140.0) break; // this wave and all shorter ones are too far away to see
    float k = 6.2831853 / L, w = sqrt(9.81 * k);
    float A = vgWaveAmp(L, vgDepth, swell) * (1.0 - smoothstep(L * 30.0, L * 140.0, dist));
    float th = k * dot(D, p) - w * uTime + ph;
    n.xz -= D * (k * A * cos(th));
    n.y -= VG_STEEP * k * A * sin(th);
    jac -= VG_STEEP * k * A * sin(th);
  }
  // The surf exists only in shallow water.
  float sa = 0.0, dc = 0.0, crest = 0.0;
  if (dist < 4000.0 && vgDepth < 14.0) {
    crest = vgSurf(p, vgDepth, sa, dc);
    if (dist < 1500.0) n.xz -= dc * sa * vgSeabedGrad(p) * (1.0 - smoothstep(300.0, 1500.0, dist));
  }
  // Photon ripples (still water, influence ~0.04 scaled with the sea state).
  float rk = 1.0 - smoothstep(25.0, 300.0, dist);
  if (rk > 0.0) n.xz -= vgRippleSlope(p, vec2(0.0), false, 0.06 * uSeaState) * rk;
  vgWN = normalize(n);

  // Foam: breaking crests (where the Gerstner surface pinches), surf and the swash line.
  if (dist < 4000.0 && (jac < 0.62 || vgDepth < 7.0)) {
  float bubbles = vgFbm(p * 0.6 + vec2(uTime * 0.15, -uTime * 0.1));
  float streaks = vgFbm(p * vec2(0.08, 0.25) + uTime * 0.03);
  float crestFoam = smoothstep(0.62, 0.3, jac) * smoothstep(0.35, 0.7, bubbles + streaks * 0.3);
  float surfFoam = smoothstep(0.45, 0.9, crest) * (1.0 - smoothstep(1.5, 7.0, vgDepth)) * smoothstep(0.1, 0.6, vgDepth) * smoothstep(0.3, 0.6, bubbles);
  float swash = (1.0 - smoothstep(0.0, 0.7 + 0.4 * sin(uTime * 0.8 + p.x * 0.03), vgDepth)) * smoothstep(0.3, 0.55, bubbles);
  vgFoam = clamp(crestFoam * 0.8 + surfFoam + swash * 0.9, 0.0, 1.0) * (1.0 - smoothstep(1500.0, 4000.0, dist));
  }
  vgAbs = VG_SEA_ABSORPTION;
}
`;

const NORMAL_INLAND = /* glsl */ `
{
  vec2 p = vWorldPos.xz;
  float dist = length(vWorldPos - cameraPosition);
  vgDepth = max(vWaterData.z, 0.0);
  float speed = length(vWaterData.xy);
  bool flowing = speed > 0.05;
  vec2 fdir = flowing ? vWaterData.xy / speed : vec2(1.0, 0.0);
  vec3 n = vec3(0.0, 1.0, 0.0);
  float rk = 1.0 - smoothstep(30.0, 500.0, dist);
  float foam = 0.0;
  if (rk > 0.0) {
    n.xz -= vgRippleSlope(p, fdir, flowing, flowing ? 0.1 : 0.04) * rk;
    if (flowing) {
      // Two-phase flow map: ripples and streaks are advected along the current, and
      // two copies half a cycle apart cross-fade so the texture never stretches.
      mat2 toFlow = mat2(fdir.x, -fdir.y, fdir.y, fdir.x);
      float cycle = 2.0;
      float ph0 = fract(uTime / cycle), ph1 = fract(uTime / cycle + 0.5);
      float w0 = 1.0 - abs(1.0 - 2.0 * ph0);
      vec2 q0 = toFlow * (p - vWaterData.xy * ph0 * cycle) * vec2(0.35, 1.4);
      vec2 q1 = toFlow * (p - vWaterData.xy * ph1 * cycle) * vec2(0.35, 1.4) + 13.7;
      vec3 hd = mix(vgFbmD(q1, 0.9), vgFbmD(q0, 0.9), w0);
      float h0 = hd.x;
      float turb = clamp(speed / 3.0, 0.15, 1.0);
      n.xz -= (hd.yz * vec2(0.35, 1.4)) * toFlow * 0.35 * turb * rk; // gradient turned back from flow to world space
      // Foam streaks in fast water, and along the banks.
      foam = smoothstep(0.66 - 0.12 * turb, 0.85, h0) * smoothstep(1.2, 3.5, speed);
      foam += (1.0 - smoothstep(0.1, 0.6, vgDepth)) * smoothstep(0.5, 0.75, h0) * 0.45;
    } else {
      foam = (1.0 - smoothstep(0.0, 0.25, vgDepth)) * smoothstep(0.5, 0.75, vgFbm(p * 0.5 + uTime * 0.05)) * 0.5;
    }
  }
  vgWN = normalize(n);
  vgFoam = clamp(foam, 0.0, 1.0) * rk;
  vgAbs = VG_LAKE_ABSORPTION + (flowing ? vec3(0.02, 0.03, 0.06) : vec3(0.0));
}
`;

/**
 * Final composition (premultiplied alpha): reflection (three.js specular, with the
 * environment and sun) + light scattered by the water body (Photon's model),
 * foam on top. The terrain below already darkens itself with the same absorption,
 * so alpha only covers reflected light and foam.
 */
const OUTPUT = /* glsl */ `
{
  vec3 V = normalize(cameraPosition - vWorldPos);
  float NoV = clamp(dot(vgWN, V), 0.0, 1.0);
  float F = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
  float cosT = sqrt(max(1.0 - (1.0 - NoV * NoV) / (1.333 * 1.333), 0.0));
  float path = min(vgDepth / max(cosT, 0.05), 400.0);
  vec3 ext = vgWaterExtinction(vgAbs);
  vec3 T = exp(-ext * path);
  vec3 lightCol = vec3(0.0);
  float nu = 0.0;
  #if NUM_DIR_LIGHTS > 0
    lightCol = directionalLights[0].color;
    vec3 L = normalize((vec4(directionalLights[0].direction, 0.0) * viewMatrix).xyz);
    nu = dot(L, -V);
  #endif
  vec3 amb = vec3(0.3, 0.4, 0.5);
  #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_PMREM)
    amb = textureLod(envMap, envMapRotation * vec3(0.0, 1.0, 0.0), roughnessToMip(1.0)).rgb;
  #endif
  vec3 scat = lightCol * exp(-ext * 2.5) * (0.7 * vgHG(nu, 0.4) + 0.3 * 0.25 / PI);
  scat += amb * 0.5;
  scat *= (1.0 - T) * VG_WATER_SCATTERING / ext * vgMultipleScattering(vgAbs);
  // Cap the sun glint like Photon does (specular_max_value) so it doesn't overload the bloom.
  vec3 spec = min(reflectedLight.directSpecular, vec3(6.0)) + reflectedLight.indirectSpecular;
  vec3 water = scat * (1.0 - F) + spec + amb * 0.08 * uRain; // drops roughen the surface, which scatters skylight
  float a = F;
  vec3 col = mix(water, totalDiffuse + spec * 0.3, vgFoam);
  gl_FragColor = vec4(col, mix(a, 1.0, vgFoam));
  #ifndef VG_SEA
    gl_FragColor *= smoothstep(0.0, 0.15, vgDepth); // fade out where the bank rises to the surface
  #endif
}
`;

function createWaterMaterial(kind: 'sea' | 'inland', uniforms: Record<string, THREE.IUniform>): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.03,
    metalness: 0,
    ior: 1.333,
    transparent: true,
    premultipliedAlpha: true,
    specularIntensity: 1,
  });
  const sea = kind === 'sea';
  patchMaterial(mat, {
    cacheKey: `vg-water-${kind}`,
    uniforms,
    vertexHeader: sea
      ? `${GLSL_NOISE}\n${GLSL_SEA}\nvarying vec2 vBaseXZ;`
      : `attribute vec3 wdata; varying vec3 vWaterData;`,
    vertexBegin: sea ? SEA_VERTEX : `vWaterData = wdata;`,
    fragmentHeader: `${sea ? '#define VG_SEA\n' : ''}${sea ? `${GLSL_SEA}\nvarying vec2 vBaseXZ;` : 'varying vec3 vWaterData;'}
      ${GLSL_PHOTON_WAVES}
      ${GLSL_DROP_RINGS}
      vec3 vgWN = vec3(0.0, 1.0, 0.0); float vgFoam = 0.0; float vgDepth = 0.0; vec3 vgAbs = vec3(0.0);`,
    normalFragment: `${sea ? NORMAL_SEA : NORMAL_INLAND}
      float vgWd = length(vWorldPos - cameraPosition);
      if (uRain > 0.0 && vgWd < 70.0) vgWN = normalize(vgWN + vec3(1.0, 0.0, 1.0) * vgDropRings(vWorldPos.xz).xxy * (1.0 - smoothstep(20.0, 70.0, vgWd)));
      normal = normalize((viewMatrix * vec4(vgWN, 0.0)).xyz);`,
    fragmentReplace: [
      // Foam albedo and roughness depend on the normal block (which runs after
      // color_fragment / roughnessmap_fragment), so set them just before lighting.
      ['#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        diffuseColor.rgb = vec3(0.82, 0.86, 0.88) * vgFoam;
        roughnessFactor = mix(0.03 + 0.1 * smoothstep(300.0, 8000.0, length(vWorldPos - cameraPosition)) + 0.12 * uRain, 0.75, vgFoam);`],
      ['#include <opaque_fragment>', OUTPUT],
      // Wave normals can reflect rays below the horizon, where the captured sky is dark:
      // mirror them back up (the sea would reflect sky or more sea there anyway).
      ['#include <envmap_physical_pars_fragment>', THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
        'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );',
        'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );\n\t\t\treflectVec.y = max(abs(reflectVec.y), 0.02);',
      )],
      ['#include <premultiplied_alpha_fragment>', 'gl_FragColor.a = mix(gl_FragColor.a, 1.0, vgFogAmount);'],
    ],
  });
  return mat;
}

/**
 * Terrain heights around the camera for the sea shader (water depth -> wave
 * attenuation, surf, foam, color). Recomputed in small time slices when the camera
 * moves far enough; the previous field stays in use until the new one is complete.
 */
class SeabedField {
  static readonly RES = 160;
  static readonly SIZE = 12000;
  readonly texture: THREE.DataTexture;
  readonly rect = new THREE.Vector4(0, 0, 1 / SeabedField.SIZE, 0);
  private work = new Float32Array(SeabedField.RES * SeabedField.RES);
  private row = -1;
  private cx = 0;
  private cz = 0;
  private version = -1;

  constructor() {
    const R = SeabedField.RES;
    this.texture = new THREE.DataTexture(new Uint16Array(R * R), R, R, THREE.RedFormat, THREE.HalfFloatType);
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.wrapS = this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.needsUpdate = true;
  }

  /** Call every frame. `version` changes when the world (seed) changes. */
  update(x: number, z: number, height: (x: number, z: number) => number, version: number): void {
    const R = SeabedField.RES, S = SeabedField.SIZE;
    if (version !== this.version) { this.version = version; this.rect.w = 0; this.row = -1; }
    const curX = this.rect.x + S / 2, curZ = this.rect.y + S / 2;
    if (this.row < 0 && (this.rect.w === 0 || Math.hypot(x - curX, z - curZ) > S * 0.18)) {
      const q = S / R;
      this.cx = Math.round(x / q) * q; this.cz = Math.round(z / q) * q;
      this.row = 0;
    }
    if (this.row < 0) return;
    const t0 = performance.now();
    const step = S / (R - 1), x0 = this.cx - S / 2, z0 = this.cz - S / 2;
    while (this.row < R && performance.now() - t0 < (this.rect.w === 0 ? 40 : 3)) {
      const j = this.row++;
      for (let i = 0; i < R; i++) this.work[j * R + i] = height(x0 + i * step, z0 + j * step);
    }
    if (this.row >= R) {
      const data = this.texture.image.data as Uint16Array;
      for (let k = 0; k < data.length; k++) data[k] = THREE.DataUtils.toHalfFloat(Math.max(-500, Math.min(500, this.work[k] - SEA_LEVEL)));
      this.texture.needsUpdate = true;
      // Texel centers span the field: map world -> uv so texel 0 / R-1 land on the edges.
      const span = step * R;
      this.rect.set(x0 - step / 2, z0 - step / 2, 1 / span, 1);
      this.row = -1;
    }
  }
}

/** The ocean swell: eight wave trains fanned around the wind, long to short. */
function swell(windX: number, windZ: number): THREE.Vector4[] {
  return Array.from({ length: 8 }, (_, i) => {
    const a = Math.atan2(windZ, windX) + (((i * 0.618034 + 0.31) % 1) - 0.5) * 2.4;
    return new THREE.Vector4(Math.cos(a), Math.sin(a), 58 * 0.73 ** i, i * 2.39996);
  });
}

export class Water {
  readonly mesh: THREE.Mesh;
  /** Open sea. */
  readonly material: THREE.MeshPhysicalMaterial;
  /** Lakes and rivers (per-tile meshes with `wdata` = current x, current z, depth). */
  readonly inlandMaterial: THREE.MeshPhysicalMaterial;
  readonly seabed = new SeabedField();
  readonly uniforms = {
    uSeabed: { value: null as THREE.Texture | null },
    uSeabedRect: { value: new THREE.Vector4() },
    uWaves: { value: swell(0.8, 0.6) },
    uSeaState: { value: 1.0 },
  };

  constructor() {
    this.uniforms.uSeabed.value = this.seabed.texture;
    this.uniforms.uSeabedRect.value = this.seabed.rect;
    // Polar grid around the camera: ~1.5 m detail next to the camera for the waves,
    // growing sparse outwards so the surface can follow the planet's curvature.
    const segs = 256, rings: number[] = [0];
    for (let r = 1.5; r < 300000; r *= r < 2500 ? 1.035 : 1.2) rings.push(r);
    const pos = new Float32Array(rings.length * segs * 3);
    const idx: number[] = [];
    for (let k = 0; k < rings.length; k++) {
      for (let s = 0; s < segs; s++) {
        const a = ((s + (k & 1) * 0.5) / segs) * Math.PI * 2;
        const o = (k * segs + s) * 3;
        pos[o] = Math.cos(a) * rings[k]; pos[o + 2] = Math.sin(a) * rings[k];
      }
    }
    for (let k = 0; k < rings.length - 1; k++) {
      for (let s = 0; s < segs; s++) {
        const a = k * segs + s, b = k * segs + ((s + 1) % segs), c = a + segs, d = b + segs;
        idx.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const nrm = new Float32Array(pos.length);
    for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setIndex(idx);
    this.material = createWaterMaterial('sea', this.uniforms);
    this.inlandMaterial = createWaterMaterial('inland', {});
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.position.y = SEA_LEVEL;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 1;
  }

  update(camera: THREE.Camera, height: (x: number, z: number) => number, worldVersion: number): void {
    // Storms raise the sea, calm air smooths it.
    this.uniforms.uSeaState.value = Math.min(2.1, 0.55 + 0.45 * atmo.uWind.value);
    this.mesh.position.x = camera.position.x;
    this.mesh.position.z = camera.position.z;
    this.seabed.update(camera.position.x, camera.position.z, height, worldVersion);
  }
}
