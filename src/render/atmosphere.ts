import * as THREE from 'three';

/**
 * Random lattice values for the shader noise, baked once: each texel holds the values of a
 * cell's four corners, so one fetch replaces four hash computations. Interpolation stays in
 * the shader (texture filtering is too coarse for smooth bump normals). Repeats every 256 cells.
 */
function noiseLattice(): THREE.DataTexture {
  const N = 256, f = (v: number) => v - Math.floor(v);
  const hash = (x: number, y: number) => {
    let a = f(x * 0.1031), b = f(y * 0.1031), c = f(x * 0.1057);
    const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
    a += d; b += d; c += d;
    return Math.floor(f((a + b) * c) * 255.999);
  };
  const v = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) v[y * N + x] = hash(x, y);
  const px = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const x1 = (x + 1) % N, y1 = (y + 1) % N;
    px.set([v[y * N + x], v[y * N + x1], v[y1 * N + x], v[y1 * N + x1]], (y * N + x) * 4);
  }
  const t = new THREE.DataTexture(px, N, N, THREE.RGBAFormat); // no filtering: read with texelFetch
  t.needsUpdate = true;
  return t;
}

/**
 * Uniforms shared by every patched material. Updating `.value` here updates all of them.
 */
export const atmo = {
  uTime: { value: 0 },
  /** Vegetation year (see world/ecology.ts): plants are scaled by their age in the vertex shader. */
  uYear: { value: 600 },
  /** Normalized direction *towards* the sun. */
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  /** Fog density at sea level (1/m) and how fast it thins with altitude (1/m). */
  uFogDensity: { value: 1 / 60000 },
  uFogFalloff: { value: 1 / 1400 },
  /** Distance beyond which far forests are drawn as a canopy tint instead of trees. */
  uFloraDist: { value: 1200 },
  /** Earth curvature: drop = distance^2 * uCurvature (1 / (2 * 6371 km)). */
  uCurvature: { value: 1 / (2 * 6371000) },
  /** LOD split factor, needed by the terrain geomorph. */
  uSplitK: { value: 1.6 },
  /** Grass fades out (shrinks) towards this distance. */
  uGrassDist: { value: 170 },
  /** 0 = day, 1 = night. */
  uNight: { value: 0 },
  /** Weather: wet ground, fresh snow cover, falling rain (all 0..1) and wind (1 = breeze). */
  uWet: { value: 0 },
  uSnowCover: { value: 0 },
  uRain: { value: 0 },
  uWind: { value: 1 },
  /** Weather mist: density at the ground (1/m), how fast it thins upwards (1/m), height of the ground. */
  uMist: { value: new THREE.Vector3(0, 1 / 800, 0) },
  /** Lightning: brightness 0..1 and direction. */
  uFlash: { value: 0 },
  uFlashDir: { value: new THREE.Vector3(0, 1, 0) },
  uNoise: { value: noiseLattice() },
};

/** GLSL helpers available in all patched fragment shaders. */
export const GLSL_NOISE = /* glsl */ `
uniform highp sampler2D uNoise;
// The lattice wraps every 1024 cells: far from the origin 32-bit floats have no digits left
// after the point, and an unwrapped hash degenerates into streaks and blocks.
float vgHash(vec2 p) {
  vec3 q = fract(mod(p, 1024.0).xyx * vec3(0.1031, 0.1031, 0.1057));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float vgNoise(vec2 p) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec4 c = texelFetch(uNoise, ivec2(i) & 255, 0);
  vec2 m = mix(c.xz, c.yw, u.x);
  return mix(m.x, m.y, u.y);
}
/** Noise with its analytic gradient: (value, d/dx, d/dy) from the same single fetch. */
vec3 vgNoiseD(vec2 p) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f), d = 6.0 * f * (1.0 - f);
  vec4 c = texelFetch(uNoise, ivec2(i) & 255, 0);
  float a = c.y - c.x, b = c.z - c.x, k = c.x - c.y - c.z + c.w;
  return vec3(c.x + a * u.x + b * u.y + k * u.x * u.y, d * (vec2(a, b) + k * u.yx));
}
float vgFbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vgNoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
/**
 * vgFbm with its gradient, for bump normals: 4 fetches instead of the 12 of finite differences.
 * "soft" (0..1) weakens the slopes of each finer octave, like the step of a finite difference does.
 */
vec3 vgFbmD(vec2 p, float soft) {
  vec3 s = vec3(0.0);
  float a = 0.5, g = 0.5;
  for (int i = 0; i < 4; i++) { s += vgNoiseD(p) * vec3(a, g, g); p = p * 2.03 + 17.1; a *= 0.5; g *= 1.015 * soft; }
  return s;
}
`;

/** Slope (d/dx, d/dz) of the rings that raindrops draw on water. */
export const GLSL_DROP_RINGS = /* glsl */ `
vec2 vgDropRings(vec2 p) {
  vec2 s = vec2(0.0);
  for (int i = 0; i < 3; i++) {
    float k = float(i);
    vec2 q = p * (1.7 + 0.8 * k) + k * 7.3, c = floor(q);
    float t = uTime * 1.5 + vgHash(c + k * 31.0) * 17.0, turn = floor(t), f = t - turn;
    vec2 seed = c + mod(turn, 64.0) * 3.0 + k * 11.0;
    if (vgHash(seed) > uRain * 1.3 + 0.1) continue;
    vec2 d = q - c - 0.35 - 0.3 * vec2(vgHash(seed + 5.0), vgHash(seed + 9.0));
    float r = length(d), w = r - f * 0.34;
    s += d / max(r, 0.01) * sin(w * 55.0) * exp(-w * w * 420.0) * (1.0 - f);
  }
  return s * 0.3;
}
`;

/**
 * Water optics, adapted from Photon Shaders by SixthSurge (include/fog/simple_fog.glsl,
 * settings.glsl; see licenses/PHOTON_LICENSE.txt): per-channel absorption
 * coefficients (1/m), a small scattering coefficient, and the multiple-scattering
 * energy approximation 0.84a / (1 - 0.84a) for scattering albedo a.
 */
export const GLSL_WATER = /* glsl */ `
const vec3 VG_SEA_ABSORPTION = vec3(0.39, 0.14, 0.07);
// Inland water: Photon's biome water tint pushed towards a greener, darker forest lake.
const vec3 VG_LAKE_ABSORPTION = vec3(0.36, 0.17, 0.12);
const float VG_WATER_SCATTERING = 0.01;
vec3 vgWaterExtinction(vec3 absorption) { return absorption + VG_WATER_SCATTERING; }
vec3 vgMultipleScattering(vec3 absorption) {
  vec3 a = VG_WATER_SCATTERING / vgWaterExtinction(absorption);
  vec3 f = 0.84 * a;
  return 1.0 + f / (1.0 - f);
}
float vgHG(float nu, float g) {
  float gg = g * g;
  return (0.25 / PI) * (1.0 - gg) / pow(1.0 + gg - 2.0 * g * nu, 1.5);
}
`;

/**
 * Aerial perspective: exponential height fog whose color is the sky radiance
 * (from the PMREM environment map) in the same view direction, so distant
 * mountains melt into the actual sky color at any time of day.
 */
const FOG_FRAGMENT = /* glsl */ `
{
  vec3 vgRay = vWorldPos - cameraPosition;
  float vgDist = length(vgRay);
  vec3 vgDir = vgRay / max(vgDist, 1e-3);
  float vgCamH = max(cameraPosition.y, 0.0);
  float vgDy = vgRay.y * uFogFalloff;
  // Analytic integral of density * exp(-falloff * height) along the view ray.
  float vgLine = abs(vgDy) > 1e-4 ? (1.0 - exp(-vgDy)) / vgDy : 1.0;
  float vgOptical = uFogDensity * exp(-vgCamH * uFogFalloff) * vgDist * vgLine;
  if (uMist.x > 0.0) {
    // The same integral for the mist of the weather, which lies on the ground around the camera.
    float vgMy = vgRay.y * uMist.y;
    float vgMl = abs(vgMy) > 1e-4 ? (1.0 - exp(-clamp(vgMy, -30.0, 30.0))) / vgMy : 1.0;
    vgOptical += uMist.x * exp(min(-(cameraPosition.y - uMist.z) * uMist.y, 1.0)) * vgDist * min(vgMl, 50.0);
  }
  float vgFog = 1.0 - exp(-vgOptical);
  vec3 vgSky = vec3(0.5, 0.6, 0.7);
  #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_PMREM)
    vec3 vgFd = normalize(vec3(vgDir.x, max(vgDir.y, 0.06), vgDir.z));
    vgSky = textureLod(envMap, envMapRotation * vgFd, roughnessToMip(0.35)).rgb;
  #endif
  vgSky += vec3(0.5, 0.56, 0.7) * uFlash * (0.35 + 0.9 * pow(max(dot(vgDir, uFlashDir), 0.0), 6.0));
  vgFogAmount = clamp(vgFog, 0.0, 1.0);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vgSky, vgFogAmount);
}
`;

/** Plants: wet leaves are darker and shinier, snow settles on what faces up. */
const WEATHERED = /* glsl */ `
#include <normal_fragment_maps>
diffuseColor.rgb *= 1.0 - 0.28 * uWet;
roughnessFactor = mix(roughnessFactor, 0.55, uWet * 0.7);
if (uSnowCover > 0.0) {
  float vgUp = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.84, 0.9), smoothstep(0.05, 0.55, vgUp) * uSnowCover * VG_SNOW_HOLD);
}
`;

export interface PatchOptions {
  /** Rain and snow show on this material; 0..1 = how much snow it holds. */
  weathered?: number;
  /** Extra uniforms for this material. */
  uniforms?: Record<string, THREE.IUniform>;
  vertexHeader?: string;
  /** Inserted after `#include <begin_vertex>` (can modify `transformed`). */
  vertexBegin?: string;
  fragmentHeader?: string;
  /** Replaces `#include <color_fragment>` (set `diffuseColor`). */
  colorFragment?: string;
  /** Inserted after `#include <roughnessmap_fragment>`. */
  roughnessFragment?: string;
  /** Replaces `#include <normal_fragment_maps>`. */
  normalFragment?: string;
  /** Arbitrary [search, replace] pairs applied to the vertex / fragment shader. */
  vertexReplace?: [string, string][];
  fragmentReplace?: [string, string][];
  cacheKey: string;
}

/**
 * Adds world-position varying + aerial-perspective fog to a built-in material and
 * lets callers inject custom snippets. Chains any existing onBeforeCompile (CSM uses one).
 */
export function patchMaterial<T extends THREE.Material>(mat: T, o: PatchOptions): T {
  const prev = mat.onBeforeCompile.bind(mat);
  mat.onBeforeCompile = (shader, renderer) => {
    prev(shader, renderer);
    Object.assign(shader.uniforms, atmo, o.uniforms ?? {});
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vWorldPos;\nuniform float uTime; uniform float uYear; uniform float uCurvature; uniform float uSplitK; uniform float uGrassDist; uniform float uWind;\n${o.vertexHeader ?? ''}`,
      )
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vertexBegin ?? ''}`)
      // Own projection: world position, then the planet's curvature drops distant
      // geometry below the horizon, like on a real globe.
      .replace(
        '#include <project_vertex>',
        `vec4 vgW = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          vgW = instanceMatrix * vgW;
        #endif
        vgW = modelMatrix * vgW;
        vWorldPos = vgW.xyz;
        vec2 vgDxz = vgW.xz - cameraPosition.xz;
        vgW.y -= dot(vgDxz, vgDxz) * uCurvature;
        vec4 mvPosition = viewMatrix * vgW;
        gl_Position = projectionMatrix * mvPosition;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;
        uniform float uTime; uniform vec3 uSunDir; uniform float uFogDensity; uniform float uFogFalloff;
        uniform float uFloraDist; uniform float uNight;
        uniform float uWet; uniform float uSnowCover; uniform float uRain; uniform vec3 uMist; uniform float uFlash; uniform vec3 uFlashDir;
        float vgFogAmount = 0.0;
        ${GLSL_NOISE}
        ${GLSL_WATER}
        ${o.fragmentHeader ?? ''}`,
      )
      .replace('#include <fog_fragment>', FOG_FRAGMENT);
    if (o.colorFragment) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', o.colorFragment);
    if (o.roughnessFragment)
      shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${o.roughnessFragment}`);
    if (o.weathered) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', WEATHERED.replace('VG_SNOW_HOLD', o.weathered.toFixed(2)));
    if (o.normalFragment) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', o.normalFragment);
    for (const [a, b] of o.vertexReplace ?? []) shader.vertexShader = shader.vertexShader.replace(a, b);
    for (const [a, b] of o.fragmentReplace ?? []) shader.fragmentShader = shader.fragmentShader.replace(a, b);
  };
  mat.customProgramCacheKey = () => o.cacheKey;
  return mat;
}
