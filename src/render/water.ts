import * as THREE from 'three';
import { patchMaterial } from './atmosphere.ts';
import { SEA_LEVEL } from '../world/generator.ts';

/**
 * Sea / river surface: one huge plane that follows the camera. Physically based
 * material reflects the sky environment; the fragment shader adds animated wave
 * normals and Fresnel-based transparency (see-through when looking down).
 */
export class Water {
  readonly mesh: THREE.Mesh;

  constructor(setupMaterial: (m: THREE.Material) => void) {
    const geo = new THREE.PlaneGeometry(240000, 240000, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color().setHex(0x0f3b47, THREE.SRGBColorSpace),
      roughness: 0.06,
      metalness: 0,
      ior: 1.333,
      transparent: true,
      specularIntensity: 1,
    });
    setupMaterial(mat);
    patchMaterial(mat, {
      cacheKey: 'vg-water',
      fragmentHeader: /* glsl */ `
        float vgWave(vec2 p) {
          float t = uTime;
          return vgNoise(p * 0.11 + vec2(t * 0.05, t * 0.03)) * 1.0
               + vgNoise(p * 0.29 - vec2(t * 0.07, -t * 0.04)) * 0.45
               + vgNoise(p * 0.93 + vec2(-t * 0.13, t * 0.11)) * 0.18
               + vgNoise(p * 2.7 + vec2(t * 0.2, t * 0.17)) * 0.06;
        }`,
      colorFragment: /* glsl */ `
        #include <color_fragment>
        {
          vec3 vgV = normalize(cameraPosition - vWorldPos);
          float vgF = pow(1.0 - clamp(vgV.y, 0.0, 1.0), 4.0);
          diffuseColor.a = mix(0.62, 0.98, vgF);
        }`,
      normalFragment: /* glsl */ `
        {
          float vgDist = length(vWorldPos - cameraPosition);
          float vgFade = 1.0 - smoothstep(200.0, 5000.0, vgDist);
          vec2 p = vWorldPos.xz;
          float e = 0.35 + vgDist * 0.002;
          float h0 = vgWave(p);
          vec2 g = vec2(vgWave(p + vec2(e, 0.0)) - h0, vgWave(p + vec2(0.0, e)) - h0) / e;
          vec3 wn = normalize(vec3(-g.x * 0.9 * vgFade, 1.0, -g.y * 0.9 * vgFade));
          normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.y = SEA_LEVEL;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 1;
  }

  update(camera: THREE.Camera): void {
    this.mesh.position.x = Math.round(camera.position.x / 1000) * 1000;
    this.mesh.position.z = Math.round(camera.position.z / 1000) * 1000;
  }
}
