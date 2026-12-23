import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BIRDS, chooseBird, type Habitat } from '../src/world/birdSpecies.ts';
import { crownTops, type Tree } from '../src/render/perches.ts';
import { Birds, birdGeometry, type BirdWorld } from '../src/render/birds.ts';

/** A world without trees, with open water where the ground is below 0. */
const flatWorld = (surface: (x: number, z: number) => number, h: Partial<Habitat>, trees: BirdWorld['trees'] = () => []): BirdWorld => { let t = 0; return { surface, habitat: () => ({ ...base, ...h }), depth: () => (h.sea ? 5 : 0), trees, year: () => 600, time: () => (t += 1e-4) }; };
const base: Habitat = { t: 0.5, m: 0.6, alt: 100, sea: 0, coast: 0, lake: 0, mountain: 0, trees: 0.8, night: 0 };
const rng = (s: number) => () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
/** Share of picks per species in a habitat. */
function census(h: Partial<Habitat>): Record<string, number> {
  const out: Record<string, number> = {}, none = BIRDS.map(() => 0);
  for (let i = 0; i < 1000; i++) { const k = chooseBird({ ...base, ...h }, none, (i + 0.5) / 1000), n = k < 0 ? 'none' : BIRDS[k].name; out[n] = (out[n] ?? 0) + 0.001; }
  return out;
}
const top = (c: Record<string, number>) => Object.entries(c).sort((a, b) => b[1] - a[1])[0][0];

test('each habitat has its birds', () => {
  assert.equal(top(census({ mountain: 1, alt: 2000, t: 0.25, trees: 0.2 })), 'Golden eagle');
  assert.equal(top(census({ sea: 1, coast: 1, trees: 0 })), 'Gull');
  const open = census({ sea: 1, trees: 0 });
  assert.ok(open.Gull > 0.3 && open.Albatross > 0.2 && !open['Golden eagle'] && !open.Finch);
  assert.equal(top(census({ t: 0.92, m: 0.85, trees: 1 })), 'Macaw');
  assert.equal(top(census({ t: 0.9, m: 0.15, trees: 0 })), 'Vulture');
  assert.deepEqual(Object.keys(census({ night: 1 })).filter((k) => k !== 'none'), ['Owl']);
  assert.ok(!census({ mountain: 1 }).Gull);
});

test('models are sane', () => {
  for (const s of BIRDS) {
    const g = birdGeometry(s.look); g.computeBoundingBox();
    const b = g.boundingBox!;
    assert.ok(Math.abs(b.max.x - b.min.x - 1) < 0.12, s.name + ' wingspan');
    assert.ok(![...g.getAttribute('position').array, ...g.getAttribute('normal').array].some(Number.isNaN), s.name);
    assert.ok(g.getAttribute('position').count / 3 < 260);
  }
});

for (const [name, h, surface] of [
  ['mountains', { mountain: 1, t: 0.3 }, (x: number, z: number) => 1500 + 400 * Math.sin(x / 300) * Math.cos(z / 260)],
  ['coast', { sea: 1, coast: 1 }, () => 0],
  ['plains', { m: 0.5, trees: 0.2 }, (x: number) => 50 + 10 * Math.sin(x / 90)],
] as [string, Partial<Habitat>, (x: number, z: number) => number][]) {
  test(`flight over ${name}`, () => {
    const birds = new Birds(rng(7)), cam = new THREE.Vector3(0, surface(0, 0) + 60, 0), still = new THREE.Vector3();
    const world = flatWorld(surface, h);
    let low = 0, steps = 0, sat = 0;
    for (let i = 0; i < 60 * 90; i++) {
      birds.update(1 / 60, cam, still, world, 0);
      for (const f of birds.flocks) for (const b of f.birds) {
        if (b.landed || b.seat) { if (b.landed) sat++; continue; }
        const v = b.v.length();
        assert.ok(v > f.s.speed * 0.4 - 1 && v < f.s.speed * 1.6, `${f.s.name} speed ${v}`);
        steps++; if (b.p.y < surface(b.p.x, b.p.z) + 0.3) low++;
      }
    }
    assert.ok(birds.flocks.length >= 5 && birds.total > 5);
    assert.ok(low / steps < 0.001, `in the ground: ${low} of ${steps}`);
    assert.ok(sat > 100, 'some birds rest');
    // At night they leave, or sleep where they sit.
    for (let i = 0; i < 60 * 6; i++) birds.update(1 / 60, cam, still, flatWorld(surface, { ...h, night: 1 }), 1);
    assert.ok(birds.flocks.every((f) => f.s.name === 'Owl' || f.resting || f.site));
    birds.enabled = false; birds.update(0.1, cam, still, world, 0);
    assert.equal(birds.total, 0);
  });
}

test('birds sit exactly on tree tops, nest there, and leave when the tree dies', () => {
  const tops = [new THREE.Vector3(0, 20, 0), new THREE.Vector3(3, 15, 0), new THREE.Vector3(-3, 15, 1)], life = new Float32Array([0, 1e6, 0.05, 1]);
  const forest: Tree[] = [];
  for (let x = -300; x <= 300; x += 15) for (let z = -300; z <= 300; z += 15) forest.push({ m: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 100, z, 1]), life, tops });
  let year = 600;
  const world: BirdWorld = { ...flatWorld(() => 100, {}, (x, z, r) => forest.filter((t) => Math.hypot(t.m[12] - x, t.m[14] - z) < r)), year: () => year };
  const birds = new Birds(rng(3)), cam = new THREE.Vector3(5, 140, 5), still = new THREE.Vector3(), at = new THREE.Vector3();
  let sat = 0;
  for (let i = 0; i < 60 * 80; i++) {
    birds.update(1 / 60, cam, still, world, 0);
    if (i % 60 === 0) for (const f of birds.flocks) for (const b of f.birds) if (b.landed) {
      sat++; assert.ok(b.seat!.at(at)); assert.ok(b.p.distanceTo(at) < 6 && b.p.y >= at.y - 0.1, f.s.name);
    }
  }
  assert.ok(sat > 50);
  assert.ok(birds.nests.total > 0);
  const seats = birds.flocks.flatMap((f) => f.birds.map((b) => b.seat?.key)).filter(Boolean);
  assert.equal(new Set(seats).size, seats.length, 'one bird per seat');
  life[1] = 601; year = 610;
  for (let i = 0; i < 120; i++) birds.update(1 / 60, cam, still, world, 0);
  assert.ok(!birds.flocks.some((f) => f.birds.some((b) => b.landed && b.p.y > 108)));
});

test('crown spots are the highest points', () => {
  const g = new THREE.ConeGeometry(3, 10, 12, 4); g.translate(0, 5, 0);
  const t = crownTops(g.getAttribute('position'));
  assert.equal(t[0].y, 10);
  assert.ok(t.length > 1 && t.length <= 7);
});
