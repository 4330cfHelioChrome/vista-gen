import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BIRDS, chooseBird, type Habitat } from '../src/world/birdSpecies.ts';
import { Birds, birdGeometry } from '../src/render/birds.ts';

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
    const world = { surface, habitat: () => ({ ...base, ...h }) };
    let low = 0, steps = 0;
    for (let i = 0; i < 60 * 90; i++) {
      birds.update(1 / 60, cam, still, world, 0);
      for (const f of birds.flocks) for (const b of f.birds) {
        const v = b.v.length();
        assert.ok(v > f.s.speed * 0.55 && v < f.s.speed * 1.6, `${f.s.name} speed ${v}`);
        steps++; if (b.p.y < surface(b.p.x, b.p.z) + 0.3) low++;
      }
    }
    assert.ok(birds.flocks.length >= 5 && birds.total > 5);
    assert.ok(low / steps < 0.001, `in the ground: ${low} of ${steps}`);
    // At night they leave.
    for (let i = 0; i < 60 * 6; i++) birds.update(1 / 60, cam, still, { surface, habitat: () => ({ ...base, ...h, night: 1 }) }, 1);
    assert.ok(birds.flocks.every((f) => f.s.name === 'Owl'));
    birds.enabled = false; birds.update(0.1, cam, still, world, 0);
    assert.equal(birds.total, 0);
  });
}
