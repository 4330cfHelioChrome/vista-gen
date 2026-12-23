import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ANIMALS, SWIMS, chooseAnimal, regionOf } from '../src/world/animalSpecies.ts';
import { BIRDS, type Habitat } from '../src/world/birdSpecies.ts';
import { VOICES, renderCall } from '../src/audio/calls.ts';
import { animalGeometry } from '../src/render/animalModel.ts';
import { Animals, type AnimalWorld } from '../src/render/animals.ts';

const base: Habitat = { t: 0.5, m: 0.6, alt: 100, sea: 0, coast: 0, lake: 0, mountain: 0, trees: 0.8, night: 0, life: 1 };
const rng = (s: number) => () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
function census(h: Partial<Habitat>, at?: [number, number]): Set<string> {
  const out = new Set<string>(), none = ANIMALS.map(() => 0);
  for (let i = 0; i < 1000; i++) { const k = chooseAnimal({ ...base, ...h }, at ? { lat: at[0], region: regionOf(...at) } : null, none, (i + 0.5) / 1000); if (k >= 0) out.add(ANIMALS[k].name); }
  return out;
}

test('continents', () => {
  for (const [lat, lon, r] of [[37.5, 127, 'AS'], [46, 7.6, 'EU'], [36.1, -112, 'NA'], [-51, -73, 'SA'], [-3, 37.3, 'AF'], [-34, 18.4, 'AF'], [-25.3, 131, 'AU'], [-44.6, 168, 'NZ'], [28, 87, 'AS'], [53, 107, 'AS'], [62, 7, 'EU'], [30, 31, 'AF'], [24, 45, 'AS'], [31.5, 35.5, 'AS'], [36.4, 25.4, 'EU'], [63, -151, 'NA'], [9, 40, 'AF'], [39, 35, 'AS'], [-13, -72.5, 'SA'], [-5, 140, 'AU'], [40.4, -3.7, 'EU']] as [number, number, string][]) assert.equal(regionOf(lat, lon), r, `${lat}, ${lon}`);
});

test('animals live where they belong', () => {
  const savanna = { t: 0.86, m: 0.37, trees: 0.1 };
  for (const n of ['Elephant', 'Giraffe', 'Zebra', 'Lion']) assert.ok(census(savanna).has(n), n);
  assert.ok(!census(savanna).has('Reindeer'));
  assert.ok(!census(savanna, [-25, 131]).has('Giraffe') && census(savanna, [-25, 131]).has('Kangaroo'));
  const highPlains = census({ t: 0.72, m: 0.37, trees: 0.1 }, [-2.4, 34.85]);
  assert.ok(highPlains.has('Lion') && highPlains.has('Zebra') && !highPlains.has('Wild boar'));
  assert.ok(census({ t: 0.12, m: 0.45, trees: 0.2 }).has('Reindeer'));
  assert.ok(census({ mountain: 1, t: 0.4 }).has('Ibex'));
  assert.ok(census({ sea: 1, trees: 0 }).has('Dolphin') && census({ sea: 1, trees: 0 }).has('Humpback whale'));
  assert.deepEqual([...census({ sea: 1, trees: 0 })].filter((n) => !SWIMS.has(ANIMALS.find((a) => a.name === n)!.gait)), []);
  assert.ok(census({ t: 0.95, m: 0.05, trees: 0 }).has('Camel'));
  assert.equal(census({ life: 0 }).size, 0);
  // Every biome of the climate table feeds someone.
  for (const [t, m] of [[0.05, 0.1], [0.15, 0.72], [0.28, 0.48], [0.4, 0.15], [0.53, 0.68], [0.56, 0.3], [0.72, 0.9], [0.92, 0.85], [0.74, 0.3]]) assert.ok(census({ t, m, trees: m > 0.5 ? 0.9 : 0.1 }).size > 0, `${t} ${m}`);
});

test('new animals keep to their homes', () => {
  assert.equal(new Set(ANIMALS.map((a) => a.name)).size, ANIMALS.length);
  const homes: [string, Partial<Habitat>, [number, number]][] = [
    ['Giant panda', { t: 0.55, m: 0.8, trees: 0.9, mountain: 0.5 }, [31, 103]], ['Emu', { t: 0.8, m: 0.15, trees: 0.1 }, [-25, 131]], ['Ostrich', { t: 0.86, m: 0.3, trees: 0.1 }, [-2.4, 34.8]],
    ['Kiwi', { t: 0.5, m: 0.7, trees: 0.9, night: 1 }, [-44, 169]], ['Gorilla', { t: 0.8, m: 0.8, trees: 0.9 }, [-1.5, 29.5]], ['Yak', { t: 0.15, m: 0.3, trees: 0, mountain: 1 }, [32, 88]],
    ['Water deer', { t: 0.55, m: 0.6, trees: 0.5 }, [37.5, 127]], ['Rhea', { t: 0.6, m: 0.35, trees: 0.1 }, [-36, -65]], ['Walrus', { t: 0.08, m: 0.4, trees: 0, coast: 1 }, [78, 16]], ['Narwhal', { t: 0.04, sea: 1, trees: 0 }, [75, -60]]];
  for (const [name, h, at] of homes) {
    assert.ok(census(h, at).has(name), name);
    const far: [number, number] = at[0] > 0 ? [-25, 131] : [47, 9];
    assert.ok(!census(h, far).has(name), `${name} away from home`);
  }
  const borneo = census({ t: 0.64, m: 0.74 }, [1, 114]);
  assert.ok(borneo.has('Orangutan') && !borneo.has('Red fox') && !borneo.has('Roe deer'));
  assert.ok(!census({ t: 0.17, m: 0.74, mountain: 1 }, [-1.5, 29.5]).has('Ibex'));
  // Nobody is left without a home in generated worlds.
  const seen = new Set<string>();
  for (let t = 0.03; t < 1; t += 0.06) for (let m = 0.03; m < 1; m += 0.08) for (const trees of [0.05, 0.9]) for (const h of [{}, { mountain: 1 }, { lake: 1 }, { coast: 1 }, { sea: 1 }, { night: 1 }]) for (const n of census({ t, m, trees, ...h })) seen.add(n);
  assert.deepEqual(ANIMALS.map((a) => a.name).filter((n) => !seen.has(n)), []);
});

test('models stand on the ground with their real size', () => {
  for (const s of ANIMALS) {
    const g = animalGeometry(s.look); g.computeBoundingBox();
    const b = g.boundingBox!, a = g.getAttribute('position');
    assert.ok(![...a.array, ...g.getAttribute('normal').array].some(Number.isNaN), s.name);
    if (!SWIMS.has(s.gait)) assert.ok(b.min.y > -0.08 && b.min.y < 0.06, `${s.name} ${b.min.y}`);
    if (s.look.plan === 'quad') assert.ok(b.max.y > s.look.h * 0.95, s.name);
    assert.ok(Math.abs(b.max.x + b.min.x) < 0.02, `${s.name} symmetric`);
    assert.ok(g.index!.count / 3 < 3000, `${s.name} ${g.index!.count / 3}`);
    if (s.eats === 'graze' && s.look.plan === 'quad' && !s.look.trunk) assert.ok(g.userData.bow > 0.1 && g.userData.bow < 1.9, `${s.name} bow ${g.userData.bow}`);
    if (s.voice) assert.ok(VOICES[s.voice], s.voice);
  }
});

test('calls are clean sound', () => {
  for (const b of BIRDS) assert.ok(VOICES[b.name], b.name);
  for (const [name, v] of Object.entries(VOICES)) {
    const s = renderCall(v.make(rng(5)), 16000, rng(6));
    let sum = 0, peak = 0; for (const x of s) { sum += x * x; peak = Math.max(peak, Math.abs(x)); }
    assert.ok(s.length / 16000 < 7, name);
    assert.ok(Math.abs(peak - 0.9) < 1e-3 && Math.sqrt(sum / s.length) > 0.02, `${name} ${Math.sqrt(sum / s.length)}`);
    assert.ok(Math.abs(s[0]) < 0.05 && Math.abs(s[s.length - 1]) < 0.05, `${name} clicks`);
  }
});

const world = (h: Partial<Habitat>, surface: (x: number, z: number) => number, depth: (x: number, z: number) => number): AnimalWorld =>
  ({ surface, depth, habitat: () => ({ ...base, ...h }), trees: () => [], year: () => 600, time: () => 0, where: () => null });

test('land animals stay on land, walk, and run from the camera', () => {
  const lake = (x: number, z: number) => Math.max(0, 6 - Math.hypot(x - 60, z + 60) / 8);
  const w = world({ t: 0.5, m: 0.6 }, (x) => 50 + 6 * Math.sin(x / 60), lake), a = new Animals(rng(11)), cam = new THREE.Vector3(0, 90, 0), v = new THREE.Vector3();
  let walked = 0, stood = 0;
  for (let i = 0; i < 60 * 120; i++) {
    a.update(1 / 60, cam, v, w);
    if (i % 20 === 0) for (const h of a.herds) for (const m of h.members) {
      if (m.v > 0.3) walked++; else stood++;
      assert.ok(lake(m.x, m.z) < 5, `${h.s.name} in deep water`);
      assert.ok(Math.abs(m.y - (50 + 6 * Math.sin(m.x / 60))) < 3, h.s.name);
      assert.ok(m.v <= h.s.run * 1.1);
    }
  }
  assert.ok(a.herds.length >= 3 && walked > 100 && stood > 100, `${walked} ${stood}`);
  const h = a.herds.find((q) => q.s.shy > 15)!, m = h.members[0];
  let fast = 0;
  for (let i = 0; i < 240; i++) { a.update(1 / 60, new THREE.Vector3(m.x + 3, m.y + 2, m.z), v, w); fast = Math.max(fast, m.v); }
  assert.ok(fast > h.s.run * 0.4, `${h.s.name} ${fast}`);
});

test('dolphins and whales keep to deep water', () => {
  const sea = (x: number) => Math.max(0, 60 + x * 0.3), w = world({ sea: 1, trees: 0 }, () => 0, sea), a = new Animals(rng(4)), cam = new THREE.Vector3(0, 20, 0), v = new THREE.Vector3();
  let above = 0, blows = 0;
  a.onCall = (n) => { if (n === 'Blow') blows++; };
  for (let i = 0; i < 60 * 100; i++) {
    a.update(1 / 60, cam, v, w);
    if (i % 10 === 0) for (const h of a.herds) for (const m of h.members) { assert.ok(sea(m.x) > 0, h.s.name); if (m.y > 0) above++; }
  }
  assert.ok(above > 20 && blows > 0, `${above} ${blows}`);
});
