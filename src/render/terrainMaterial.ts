import * as THREE from 'three';
import { patchMaterial } from './atmosphere.ts';

/**
 * Terrain shading. Per-vertex biome colors come from the worker; the fragment
 * shader adds what a texture pack + shader would: multi-scale detail noise,
 * slope-based rock, altitude snow, badlands strata and a canopy tint that
 * stands in for forests beyond the instanced-tree range.
 */
export function createTerrainMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  return patchMaterial(mat, {
    cacheKey: 'vg-terrain',
    vertexHeader: /* glsl */ `
      attribute vec3 ground; attribute vec3 rock; attribute vec4 params;
      varying vec3 vGround; varying vec3 vRock; varying vec4 vParams; varying vec3 vNormalW;`,
    vertexBegin: /* glsl */ `vGround = ground; vRock = rock; vParams = params; vNormalW = normal;`,
    fragmentHeader: /* glsl */ `varying vec3 vGround; varying vec3 vRock; varying vec4 vParams; varying vec3 vNormalW;`,
    colorFragment: /* glsl */ `
      vec3 vgN = normalize(vNormalW);
      float vgD = length(vWorldPos - cameraPosition);
      vec2 vgP = vWorldPos.xz;
      float vgN1 = vgFbm(vgP * 0.07);
      float vgN2 = vgFbm(vgP * 0.55);
      float vgN3 = vgFbm(vgP * 0.004);
      float vgNear = 1.0 - smoothstep(150.0, 1200.0, vgD);
      float vgVar = mix(0.5, vgN2, vgNear) * 0.3 + vgN1 * 0.3 + vgN3 * 0.4;
      vec3 vgG = vGround * (0.72 + 0.56 * vgVar);
      // Dry / lush patches.
      vgG = mix(vgG, vgG * vec3(1.2, 1.05, 0.65), smoothstep(0.55, 0.8, vgN3) * 0.6 * (1.0 - vParams.w));
      vec3 vgR = vRock * (0.65 + 0.7 * vgFbm(vgP * 0.045 + vWorldPos.y * 0.03));
      float vgStrata = vParams.z * (1.0 - smoothstep(350.0, 700.0, vWorldPos.y));
      if (vgStrata > 0.01) {
        float vgBand = vWorldPos.y * 0.09 + vgNoise(vgP * 0.003) * 2.5;
        vec3 vgS = mix(vec3(0.42, 0.12, 0.04), vec3(0.62, 0.30, 0.13), fract(vgBand * 0.37));
        vgS = mix(vgS, vec3(0.72, 0.55, 0.38), step(0.82, fract(vgBand * 0.23)));
        vgR = mix(vgR, vgS * (0.8 + 0.4 * vgN1), vgStrata);
        vgG = mix(vgG, mix(vgG, vgS, 0.45), vgStrata * smoothstep(15.0, 60.0, vWorldPos.y));
      }
      float vgSlope = 1.0 - vgN.y;
      float vgRockMix = smoothstep(0.2, 0.34, vgSlope + (vgN1 - 0.5) * 0.18);
      vec3 vgCol = mix(vgG, vgR, vgRockMix);
      float vgSnow = smoothstep(0.3, 0.6, vParams.y + (vgN1 - 0.5) * 0.6) * (1.0 - smoothstep(0.4, 0.62, vgSlope));
      vgCol = mix(vgCol, vec3(0.86, 0.89, 0.94) * (0.92 + 0.08 * vgN2), vgSnow);
      float vgCanopy = vParams.x * smoothstep(uFloraDist * 0.55, uFloraDist, vgD) * (1.0 - vgSnow) * (1.0 - vgRockMix);
      vec3 vgCan = vGround * vec3(0.42, 0.55, 0.36) * (0.55 + 0.9 * vgFbm(vgP * 0.025));
      vgCol = mix(vgCol, vgCan, vgCanopy * 0.92);
      diffuseColor.rgb = vgCol;
    `,
    roughnessFragment: /* glsl */ `roughnessFactor = mix(roughnessFactor, 0.55, vgSnow);`,
  });
}
