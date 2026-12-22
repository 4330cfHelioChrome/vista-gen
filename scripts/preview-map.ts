/**
 * Dev tool: renders a top-down shaded biome map of a seed to a PNG so terrain
 * parameters can be tuned without a browser.
 *   node scripts/preview-map.ts [seed] [sizeKm] [out.png] [year] [centerX] [centerZ]
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { World, makeSample } from '../src/world/generator.ts';
import { BIOMES, BIOME_FOLIAGE, BIOME_GROUND, biomeWeights } from '../src/world/biomes.ts';
import { Ecology, START_YEAR, makeSite, makeState } from '../src/world/ecology.ts';
import { hashSeed } from '../src/world/noise.ts';

const seed = process.argv[2] ?? 'vista';
const km = Number(process.argv[3] ?? 80);
const outFile = process.argv[4] ?? 'map.png';
const year = Number(process.argv[5] ?? START_YEAR);
const [ox, oz] = [Number(process.argv[6] ?? 0), Number(process.argv[7] ?? 0)];
const eco = new Ecology(hashSeed(seed)), site = makeSite(), st = makeState();
const N = 640;
const world = new World(hashSeed(seed));
const s = makeSample();
const px = new Uint8Array(N * N * 3);
const H = new Float32Array(N * N);
const step = (km * 1000) / N;
const counts = new Array(BIOMES.length).fill(0);
let minH = 1e9, maxH = -1e9, water = 0;
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = ox + (i - N / 2) * step, z = oz + (j - N / 2) * step;
  world.sample(x, z, s);
  // Vegetation of the requested year decides the biome.
  eco.state(eco.site(x, z, s.t, s.m, s.v, s.valley, year, site), year, st);
  s.biome = biomeWeights(st.t, st.m, site.v, s.w, true);
  let canopy = 0;
  for (let k = 0; k < BIOMES.length; k++) canopy += BIOMES[k].canopy * s.w[k];
  canopy *= st.cover;
  H[j * N + i] = s.h;
  minH = Math.min(minH, s.h); maxH = Math.max(maxH, s.h);
  let r = 0, g = 0, b = 0;
  for (let k = 0; k < BIOMES.length; k++) {
    const c = BIOME_GROUND[k], f = BIOME_FOLIAGE[k];
    r += (c[0] + (f[0] * 0.55 - c[0]) * canopy) * s.w[k]; g += (c[1] + (f[1] * 0.55 - c[1]) * canopy) * s.w[k]; b += (c[2] + (f[2] * 0.55 - c[2]) * canopy) * s.w[k];
  }
  if (s.water > s.h) { r = 0.05; g = 0.25; b = 0.45; } else if (s.volcano > 0.3) { r = g = b = 0.12; }
  if (s.h < 0) { water++; const d = Math.min(1, -s.h / 200); r = 0.02; g = 0.12 - d * 0.08; b = 0.35 - d * 0.2; }
  else { counts[s.biome]++; if (s.h > 1600) { r = g = b = 0.9; } }
  const o = (j * N + i) * 3;
  px[o] = r * 255; px[o + 1] = g * 255; px[o + 2] = b * 255;
}
// Hillshade.
for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
  const dx = H[j * N + i + 1] - H[j * N + i - 1], dz = H[(j + 1) * N + i] - H[(j - 1) * N + i];
  const shade = Math.max(0.35, Math.min(1.4, 1 + (-dx - dz) / (step * 3)));
  const o = (j * N + i) * 3;
  for (let c = 0; c < 3; c++) px[o + c] = Math.min(255, Math.pow(px[o + c] / 255, 1 / 2.2) * 255 * shade);
}
// PNG encode.
const raw = Buffer.alloc((N * 3 + 1) * N);
for (let j = 0; j < N; j++) { raw[j * (N * 3 + 1)] = 0; Buffer.from(px.buffer, j * N * 3, N * 3).copy(raw, j * (N * 3 + 1) + 1); }
const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (b: Buffer) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 2;
writeFileSync(outFile, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
const land = N * N - water;
console.log(`seed=${seed} h=[${minH.toFixed(0)}, ${maxH.toFixed(0)}] water=${((water / (N * N)) * 100).toFixed(1)}%`);
console.log(BIOMES.map((b, k) => `${b.name}:${((counts[k] / land) * 100).toFixed(1)}%`).join('  '));
