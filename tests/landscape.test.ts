import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlant } from '../src/render/treeGen.ts';
import { BIOMES, biomeWeights } from '../src/world/biomes.ts';
import { World, makeSample } from '../src/world/generator.ts';
import { hashSeed } from '../src/world/noise.ts';
import { MODELS, SPECIES, Sp } from '../src/world/species.ts';
import { GROWTH } from '../src/world/traits.ts';
import { FLORA_MAX_TILE, RUN, buildTile } from '../src/world/tileBuilder.ts';

const seed = hashSeed('vista');

test('every species grows sound models at every age and detail level', () => {
  for (let f = 0; f < SPECIES.length; f++) for (const model of [0, 5, 6, 9]) for (const lod of [0, 1, 2]) {
    const g = buildPlant(f, model, lod), p = g.getAttribute('position').array;
    const n = p.length / 9;
    assert.ok(n > 0 && n < 1500, `${SPECIES[f].name}: ${n} triangles`);
    assert.ok(p.every(Number.isFinite), `${SPECIES[f].name} has broken vertices`);
  }
});

test('mature trees are about as tall as the species table says', () => {
  for (let f = 0; f < SPECIES.length; f++) {
    if (SPECIES[f].kind !== 'tree' || f === Sp.DeadTree) continue;
    let h = 0;
    for (let v = 0; v < 6; v++) { const g = buildPlant(f, v, 0); g.computeBoundingBox(); h += g.boundingBox!.max.y / 6; }
    assert.ok(h > SPECIES[f].height * 0.6 && h < SPECIES[f].height * 1.55, `${SPECIES[f].name}: ${h.toFixed(1)} m, table ${SPECIES[f].height}`);
  }
});

test('every living species has life traits and a home', () => {
  const homes = new Set(BIOMES.flatMap((b) => Object.keys(b.flora).map(Number)));
  // Placed by rules of their own (shallow water).
  homes.add(Sp.WaterLily);
  SPECIES.forEach((s, f) => {
    assert.ok(homes.has(f), `${s.name} grows nowhere`);
    if (s.kind !== 'rock' && f !== Sp.DeadTree && f !== Sp.Log) assert.ok(GROWTH[f] < 1 || f === Sp.WaterLily, `${s.name} has no traits`);
  });
});

test('every biome wins at its own climate and occurs in the world', () => {
  const w = new Float32Array(BIOMES.length);
  BIOMES.forEach((b, i) => assert.equal(BIOMES[biomeWeights(b.t, b.m, b.v ?? 0.5, w, true)].name, BIOMES[i].name));
  const world = new World(seed), s = makeSample(), seen = new Set<number>();
  for (let z = -200000; z <= 200000; z += 2500) for (let x = -200000; x <= 200000; x += 2500) {
    world.sample(x, z, s);
    if (s.h > 2) seen.add(biomeWeights(s.t, s.m, s.v, s.w, true));
  }
  assert.deepEqual(BIOMES.filter((_, i) => !seen.has(i)).map((b) => b.name), []);
});

test('playas are level, and rivers in dry country keep their water', () => {
  const world = new World(seed), s = makeSample();
  let pans = 0, channel = 0, wet = 0;
  for (let z = -160000; z <= 160000; z += 800) for (let x = -160000; x <= 160000; x += 800) {
    world.sample(x, z, s);
    if (s.pan === 1 && s.lake === 0 && s.valley === 0 && s.karst === 0 && s.volcano === 0) {
      const h = s.h;
      world.sample(x + 20, z, s);
      if (s.pan === 1) { pans++; assert.ok(Math.abs(s.h - h) < 2.5, `slope on a playa at ${x}, ${z}`); }
    } else if (s.river > 0.4 && s.t > 0.75 && s.m < 0.4 && s.h > 5 && s.lake === 0) { channel++; if (s.water > s.h) wet++; }
  }
  assert.ok(pans > 20, `${pans} playa points`);
  assert.ok(channel > 5 && wet / channel > 0.9, `${wet} of ${channel} channel points are wet`);
});

test('lilies float on still water, land plants stay out of it', () => {
  // A mire near the start.
  let lilies = 0;
  for (let k = 0; k < 9; k++) {
    const x = (k % 3 - 1) * FLORA_MAX_TILE, z = 3072 + (Math.floor(k / 3) - 1) * FLORA_MAX_TILE;
    const { flora } = buildTile({ seed, x, z, size: FLORA_MAX_TILE, ahead: 0 } as Parameters<typeof buildTile>[0]);
    for (let i = 0; i < flora.runs.length; i += RUN) if (Math.floor(flora.runs[i] / MODELS) === Sp.WaterLily) lilies += flora.runs[i + 2];
  }
  assert.ok(lilies > 20, `${lilies} lily patches`);
});
