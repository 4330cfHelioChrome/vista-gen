import * as THREE from 'three';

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
};

/** GLSL helpers available in all patched fragment shaders. */
export const GLSL_NOISE = /* glsl */ `
// The lattice wraps every 1024 cells: far from the origin 32-bit floats have no digits left
// after the point, and an unwrapped hash degenerates into streaks and blocks.
float vgHash(vec2 p) {
  vec3 q = fract(mod(p, 1024.0).xyx * vec3(0.1031, 0.1031, 0.1057));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float vgNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(vgHash(i), vgHash(i + vec2(1, 0)), u.x), mix(vgHash(i + vec2(0, 1)), vgHash(i + vec2(1, 1)), u.x), u.y);
}
float vgFbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vgNoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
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
  float vgFog = 1.0 - exp(-vgOptical);
  vec3 vgSky = vec3(0.5, 0.6, 0.7);
  #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_PMREM)
    vec3 vgFd = normalize(vec3(vgDir.x, max(vgDir.y, 0.06), vgDir.z));
    vgSky = textureLod(envMap, envMapRotation * vgFd, roughnessToMip(0.35)).rgb;
  #endif
  vgFogAmount = clamp(vgFog, 0.0, 1.0);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, vgSky, vgFogAmount);
}
`;

export interface PatchOptions {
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
        `#include <common>\nvarying vec3 vWorldPos;\nuniform float uTime; uniform float uYear; uniform float uCurvature; uniform float uSplitK; uniform float uGrassDist;\n${o.vertexHeader ?? ''}`,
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
        float vgFogAmount = 0.0;
        ${GLSL_NOISE}
        ${GLSL_WATER}
        ${o.fragmentHeader ?? ''}`,
      )
      .replace('#include <fog_fragment>', FOG_FRAGMENT);
    if (o.colorFragment) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', o.colorFragment);
    if (o.roughnessFragment)
      shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${o.roughnessFragment}`);
    if (o.normalFragment) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', o.normalFragment);
    for (const [a, b] of o.vertexReplace ?? []) shader.vertexShader = shader.vertexShader.replace(a, b);
    for (const [a, b] of o.fragmentReplace ?? []) shader.fragmentShader = shader.fragmentShader.replace(a, b);
  };
  mat.customProgramCacheKey = () => o.cacheKey;
  return mat;
}
