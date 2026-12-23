import * as THREE from 'three';
import { GLSL_DROP_RINGS, patchMaterial } from './atmosphere.ts';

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
      attribute vec4 ground; attribute vec4 rock; attribute vec4 morph; attribute vec4 groundPatch; attribute vec4 foliage;
      varying vec3 vGround; varying vec3 vRock; varying vec4 vParams; varying vec3 vNormalW; varying float vInlandLevel;
      varying vec4 vPatch; varying vec3 vFoliage;`,
    // CDLOD geomorphing: as a tile nears the distance where it merges into its parent,
    // its in-between vertices slide onto the parent's surface, so LOD swaps don't pop.
    vertexBegin: /* glsl */ `
      // Colors are stored as square roots in 8 bits (see packTile): square them back.
      vGround = ground.rgb * ground.rgb; vRock = rock.rgb * rock.rgb; vPatch = groundPatch * groundPatch; vFoliage = foliage.rgb * foliage.rgb;
      vParams = vec4(rock.a * rock.a, foliage.a * foliage.a, morph.w, ground.a * ground.a);
      vNormalW = normal; vInlandLevel = morph.z;
      {
        vec3 vgWp = (modelMatrix * vec4(transformed, 1.0)).xyz;
        float vgS2 = morph.y * 2.0 * uSplitK;
        float vgMk = smoothstep(vgS2 * 0.7, vgS2 * 0.95, distance(vgWp, cameraPosition));
        transformed.y += morph.x * vgMk;
      }`,
    fragmentHeader: /* glsl */ `varying vec3 vGround; varying vec3 vRock; varying vec4 vParams; varying vec3 vNormalW; varying float vInlandLevel;
      varying vec4 vPatch; varying vec3 vFoliage;
      ${GLSL_DROP_RINGS}
      // Rock is textured from three sides (triplanar): a pattern laid on from above would be
      // stretched into long streaks on cliffs.
      vec3 vgSides(vec3 n) { vec3 w = n * n; w *= w; return w / (w.x + w.y + w.z); }
      float vgTri(vec3 p, vec3 w) {
        float s = 0.0;
        if (w.x > 0.02) s += w.x * vgFbm(p.zy);
        if (w.y > 0.02) s += w.y * vgFbm(p.xz);
        if (w.z > 0.02) s += w.z * vgFbm(p.xy);
        return s;
      }
      vec3 vgTriSlope(vec3 p, vec3 w) {
        vec3 g = vec3(0.0), d;
        if (w.x > 0.02) { d = vgFbmD(p.zy, 0.76); g.zy += w.x * d.yz; }
        if (w.y > 0.02) { d = vgFbmD(p.xz, 0.76); g.xz += w.y * d.yz; }
        if (w.z > 0.02) { d = vgFbmD(p.xy, 0.76); g.xy += w.z * d.yz; }
        return g;
      }`,
    colorFragment: /* glsl */ `
      vec3 vgN = normalize(vNormalW);
      float vgD = length(vWorldPos - cameraPosition);
      vec2 vgP = vWorldPos.xz;
      float vgN1 = vgFbm(vgP * 0.07);
      float vgN3 = vgFbm(vgP * 0.004);
      float vgNear = 1.0 - smoothstep(150.0, 1200.0, vgD);
      // Noise is computed only where it shows: fine detail near the camera, rock on slopes...
      float vgN2 = vgNear > 0.0 ? mix(0.47, vgFbm(vgP * 0.55), vgNear) : 0.47;
      float vgVar = vgN2 * 0.3 + vgN1 * 0.3 + vgN3 * 0.4;
      vec3 vgG = vGround * (0.72 + 0.56 * vgVar);
      // Dry / lush patches.
      vgG = mix(vgG, vgG * vec3(1.2, 1.05, 0.65), smoothstep(0.55, 0.8, vgN3) * 0.6 * (1.0 - vParams.w));
      // Ground patches (podzol, coarse dirt, peat, leaf litter): mottled blotches whose
      // share of the ground follows the biome's patch coverage.
      if (vPatch.a > 0.01) {
        float vgPn = vgFbm(vgP * 0.09 + 7.3) * 0.7 + (vgNear > 0.0 ? mix(0.47, vgFbm(vgP * 0.6 - 3.1), vgNear) : 0.47) * 0.3;
        float vgPt = 0.62 - vPatch.a * 0.3;
        float vgPm = smoothstep(vgPt - 0.025, vgPt + 0.025, vgPn);
        // Two materials with a clear edge inside each patch: bare soil and paler, stony ground.
        vec3 vgPc = vPatch.rgb * mix(1.0, 1.55, smoothstep(0.5, 0.54, vgN1)) + vec3(0.012) * step(0.52, vgN1);
        vgG = mix(vgG, vgPc * (0.75 + 0.5 * vgN2), vgPm);
      }
      float vgSlope = 1.0 - vgN.y;
      float vgRockMix = smoothstep(0.2, 0.34, vgSlope + (vgN1 - 0.5) * 0.18);
      vec3 vgR = vRock;
      float vgRn = 0.47, vgRf = 0.47;
      if (vgRockMix > 0.0) {
        vec3 vgW = vgSides(vgN);
        vgRn = vgTri(vWorldPos * 0.045, vgW);
        if (vgNear > 0.0) vgRf = mix(0.47, vgTri(vWorldPos * vec3(0.3, 0.42, 0.3), vgW), vgNear);
        // Bedding: layers of slightly different tone, gently tilted and wavy, with dark joints between them.
        float vgBed = vWorldPos.y * 0.15 + dot(vgP, vec2(0.011, -0.007)) + vgRn * 1.7;
        float vgWall = smoothstep(0.25, 0.55, vgSlope);
        float vgTone = vgNoise(vec2(vgBed, dot(vgP, vec2(0.004, 0.006))));
        float vgJoint = (1.0 - smoothstep(0.03, 0.14, abs(fract(vgBed) - 0.5) + (vgRf - 0.4) * 0.35)) * vgNear * smoothstep(0.4, 0.58, vgNoise(vgP * 0.021 + vgBed * 0.37));
        vgR *= (0.5 + 0.55 * vgRn + 0.5 * vgRf) * mix(1.0, (0.78 + 0.44 * vgTone) * (1.0 - 0.3 * vgJoint), vgWall);
      }
      float vgStrata = vParams.z * (1.0 - smoothstep(350.0, 700.0, vWorldPos.y));
      if (vgStrata > 0.01) {
        float vgBand = vWorldPos.y * 0.09 + vgNoise(vgP * 0.003) * 2.5 + vgRn * 0.4;
        vec3 vgS = mix(vec3(0.42, 0.12, 0.04), vec3(0.62, 0.30, 0.13), fract(vgBand * 0.37));
        vgS = mix(vgS, vec3(0.72, 0.55, 0.38), step(0.82, fract(vgBand * 0.23)));
        vgR = mix(vgR, vgS * (0.6 + 0.4 * vgRn + 0.4 * vgRf), vgStrata);
        vgG = mix(vgG, mix(vgG, vgS, 0.45 + 0.9 * clamp(vgStrata - 1.0, 0.0, 0.4)), min(vgStrata, 1.0) * smoothstep(15.0, 60.0, vWorldPos.y));
      }
      vec3 vgCol = mix(vgG, vgR, vgRockMix);
      float vgSnow = smoothstep(0.3, 0.6, vParams.y + (vgN1 - 0.5) * 0.6) * (1.0 - smoothstep(0.4, 0.62, vgSlope));
      // Snow that fell just now: first in patches, not on steep rock and not under water.
      float vgFresh = 0.0;
      if (uSnowCover > 0.0) vgFresh = smoothstep(0.25, 0.65, uSnowCover * 1.15 + (vgN2 - 0.5) * 0.5 + (vgN1 - 0.5) * 0.4)
        * (1.0 - smoothstep(0.3, 0.55, vgSlope + (vgN1 - 0.5) * 0.15)) * smoothstep(0.0, 0.3, vWorldPos.y - max(0.0, vInlandLevel));
      // Rain: dark, shiny ground, and puddles where it is level.
      float vgWetness = uWet * (1.0 - max(vgSnow, vgFresh));
      float vgPuddle = 0.0;
      if (vgWetness > 0.0) {
        vgCol *= 1.0 - 0.42 * vgWetness;
        if (vgD < 400.0) vgPuddle = smoothstep(0.985, 0.998, vgN.y) * smoothstep(0.56, 0.6, vgN1 * 0.7 + vgN2 * 0.3 + (vgWetness - 1.0) * 0.2) * (1.0 - smoothstep(150.0, 400.0, vgD));
        vgCol *= 1.0 - 0.45 * vgPuddle;
      }
      vgCol = mix(vgCol, vec3(0.86, 0.89, 0.94) * (0.92 + 0.08 * vgN2), vgFresh);
      vgCol = mix(vgCol, vec3(0.86, 0.89, 0.94) * (0.92 + 0.08 * vgN2), vgSnow);
      float vgCanopy = vParams.x * smoothstep(uFloraDist * 0.55, uFloraDist, vgD) * (1.0 - vgSnow) * (1.0 - vgRockMix);
      if (vgCanopy > 0.0) vgCol = mix(vgCol, mix(vFoliage, vec3(0.8, 0.84, 0.9), uSnowCover * 0.45) * 0.55 * (0.55 + 0.9 * vgFbm(vgP * 0.025)), vgCanopy * 0.92);
      // Wet sand just above the waterline, and animated foam where waves meet the shore.
      float vgY = vWorldPos.y;
      vgCol *= mix(1.0, 0.62, (1.0 - smoothstep(0.0, 2.2, vgY)) * step(-0.2, vgY) * (1.0 - vgSnow));
      if (abs(vgY + 0.15) < 0.9) {
        float vgWave = sin(uTime * 0.9 + vgN3 * 25.0 + vgP.x * 0.05) * 0.35;
        float vgFoam = (1.0 - smoothstep(0.0, 0.55, abs(vgY + 0.15 - vgWave))) * smoothstep(0.35, 0.6, vgNoise(vgP * 0.45 + uTime * 0.25));
        vgCol = mix(vgCol, vec3(0.85, 0.9, 0.92), vgFoam * 0.85);
      }
      // Under water: caustics, then light absorbed on its way down to the bed and back
      // up to the surface (two-way path through the water column).
      float vgSeaD = max(-vWorldPos.y, 0.0);
      float vgInD = max(vInlandLevel - vWorldPos.y, 0.0);
      float vgWd = max(vgSeaD, vgInD);
      if (vgWd > 0.02) {
        vec2 vgC = vgP * 0.32 + vec2(uTime * 0.07, uTime * 0.05);
        if (vgD < 400.0) {
          float vgCa = abs(vgNoise(vgC) - vgNoise(vgC * 1.7 + 3.1 - uTime * 0.04));
          float vgCaustic = pow(1.0 - clamp(vgCa * 3.0, 0.0, 1.0), 5.0) * smoothstep(0.0, 0.6, vgWd) * exp(-vgWd * 0.08) * (1.0 - smoothstep(60.0, 400.0, vgD));
          vgCol *= 1.0 + vgCaustic * 1.6 * max(uSunDir.y, 0.0);
        }
        vec3 vgAbs = vgSeaD >= vgInD ? VG_SEA_ABSORPTION : VG_LAKE_ABSORPTION;
        vec3 vgV = normalize(cameraPosition - vWorldPos);
        float vgPath = vgWd * (1.0 / max(uSunDir.y, 0.25) + 1.0 / max(vgV.y, 0.25));
        vgCol *= exp(-vgWaterExtinction(vgAbs) * vgPath);
      }
      diffuseColor.rgb = vgCol;
    `,
    normalFragment: /* glsl */ `
      #include <normal_fragment_maps>
      {
        // Procedural bump: small ground relief near the camera, rock relief farther out.
        float vgBd = length(vWorldPos - cameraPosition);
        float vgK1 = 1.0 - smoothstep(40.0, 350.0, vgBd);
        float vgK2 = 1.0 - smoothstep(800.0, 4000.0, vgBd);
        vec3 vgNw = normalize(vNormalW);
        vec2 vgG = vec2(0.0);
        float rocky = smoothstep(0.12, 0.3, 1.0 - vgNw.y);
        if (vgK1 > 0.0 && rocky < 1.0) vgG += vgFbmD(vWorldPos.xz * 0.5, 0.72).yz * 0.55 * vgK1 * (1.0 - rocky);
        if (vgK2 > 0.0 && rocky < 1.0) vgG += vgFbmD(vWorldPos.xz * 0.04 + vWorldPos.y * 0.01, 0.76).yz * 0.25 * vgK2 * (1.0 - rocky);
        vec3 vgGr = vec3(vgG.x, 0.0, vgG.y);
        if (rocky > 0.0 && vgK2 > 0.0) {
          vec3 vgW = vgSides(vgNw);
          vec3 r = vgTriSlope(vWorldPos * vec3(0.05, 0.08, 0.05), vgW) * 1.15 * vgK2;
          if (vgK1 > 0.0) r += vgTriSlope(vWorldPos * vec3(0.4, 0.6, 0.4), vgW) * 0.6 * vgK1;
          vgGr += (r - vgNw * dot(r, vgNw)) * rocky;
        }
        vec3 vgB = normalize(vgNw - vgGr);
        vgB = normalize(mix(vgB, vec3(0.0, 1.0, 0.0), vgPuddle));
        if (vgPuddle > 0.0 && uRain > 0.0 && vgBd < 60.0) vgB.xz += vgDropRings(vWorldPos.xz) * vgPuddle * (1.0 - smoothstep(20.0, 60.0, vgBd));
        vgB = normalize(vgB);
        normal = normalize((viewMatrix * vec4(vgB, 0.0)).xyz);
      }
    `,
    roughnessFragment: /* glsl */ `roughnessFactor = mix(roughnessFactor, 0.55, vgSnow); roughnessFactor = mix(mix(roughnessFactor, 0.72, vgWetness), 0.06, vgPuddle);`,
  });
}
