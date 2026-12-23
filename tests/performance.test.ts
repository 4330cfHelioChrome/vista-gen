import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AutoResolution, SCALES } from '../src/render/autoResolution.ts';
import { buildTile, packTile, tileIndex, TILE_RES } from '../src/world/tileBuilder.ts';

/** Run a pretend machine for some seconds: `cost` gives the frame time at a render scale. */
function run(a: AutoResolution, seconds: number, cost: (scale: number) => number): number {
  let changes = 0;
  for (let t = 0; t < seconds * 1000;) { const ms = Math.max(16.7, cost(a.scale)); t += ms; if (a.frame(ms)) changes++; }
  return changes;
}

test('resolution drops until the frame rate is fine, and stays there', () => {
  const a = new AutoResolution();
  run(a, 20, (s) => 5 + 28 * s * s);
  assert.ok(a.scale < 1 && 5 + 28 * a.scale ** 2 <= 21, `scale ${a.scale}`);
  run(a, 200, (s) => 5 + 28 * s * s);
  const late = run(a, 120, (s) => 5 + 28 * s * s);
  assert.ok(late <= 6, `${late} changes in two minutes`);
});

test('resolution returns to full once the scene is light again', () => {
  const a = new AutoResolution();
  run(a, 20, (s) => 60 * s * s);
  assert.ok(a.scale < 0.7);
  run(a, 90, () => 8);
  assert.equal(a.scale, 1);
});

test('a machine limited by something else keeps its sharp picture', () => {
  const a = new AutoResolution();
  let sharp = 0;
  for (let i = 0; i < 60; i++) { run(a, 1, () => 40); if (a.scale === 1) sharp++; }
  assert.ok(sharp > 48, `${sharp} of 60 s at full resolution`);
  assert.ok(a.scale >= SCALES[1]);
});

test('single hitches and hidden tabs change nothing', () => {
  const a = new AutoResolution();
  for (let i = 0; i < 2000; i++) assert.equal(a.frame(i % 10 === 0 ? 90 : i % 501 === 0 ? 5000 : 16.7), false);
});

test('packed tiles keep their data', () => {
  const d = buildTile({ seed: 7, x: 0, z: 0, size: 512, year: 600, ahead: 0 }), p = packTile(d);
  const n = d.positions.length / 3;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      assert.ok(Math.abs(p.normals[i * 4 + c] / 32767 - d.normals[i * 3 + c]) < 1e-4);
      for (const [a, b] of [[p.ground, d.ground], [p.rock, d.rock], [p.foliage, d.foliage]]) assert.ok(Math.abs((a[i * 4 + c] / 255) ** 2 - Math.min(1, b[i * 3 + c])) < 0.0041);
      assert.equal(p.morph[i * 4 + c], d.morph[i * 3 + c]);
    }
    assert.ok(Math.abs((p.rock[i * 4 + 3] / 255) ** 2 - d.params[i * 4]) < 0.0041 && Math.abs((p.foliage[i * 4 + 3] / 255) ** 2 - d.params[i * 4 + 1]) < 0.0041);
    assert.ok(p.morph[i * 4 + 3] === d.params[i * 4 + 2] && Math.abs((p.ground[i * 4 + 3] / 255) ** 2 - d.params[i * 4 + 3]) < 0.0041);
  }
  const idx = tileIndex();
  assert.equal(idx.length, TILE_RES * TILE_RES * 6 + 4 * TILE_RES * 12);
  assert.equal(Math.max(...idx), n - 1);
});
