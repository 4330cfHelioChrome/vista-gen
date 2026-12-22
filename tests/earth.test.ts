import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { decodePng } from '../src/world/png.ts';
import { EarthWorld, cleanTile, climateAxes, liftAt, mercX, mercY, parsePlace } from '../src/world/earth.ts';
import { BIOMES, biomeWeights } from '../src/world/biomes.ts';
import { makeSample } from '../src/world/generator.ts';

const N = 256, at = (x: number, y: number) => y * N + x;
const field = (f: (x: number, y: number) => number) => Float32Array.from({ length: N * N }, (_, k) => f(k % N, Math.floor(k / N)));
const all = (v: number) => field(() => v);

/** RGB PNG, every row stored with the "up" filter. */
function png(rgb: (x: number, y: number) => number[]): Uint8Array {
  const rows = Buffer.alloc((N * 3 + 1) * N);
  const v = (x: number, y: number, c: number) => (y < 0 ? 0 : rgb(x, y)[c]);
  for (let y = 0; y < N; y++) { rows[y * (N * 3 + 1)] = 2; for (let x = 0; x < N; x++) for (let c = 0; c < 3; c++) rows[y * (N * 3 + 1) + 1 + x * 3 + c] = v(x, y, c) - v(x, y - 1, c); }
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); return Buffer.concat([l, Buffer.from(t), d, Buffer.alloc(4)]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(N, 0); head.writeUInt32BE(N, 4); head[8] = 8; head[9] = 2;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}
const terrarium = (h: number) => { const v = h + 32768; return [Math.floor(v / 256), Math.floor(v) % 256, Math.floor((v % 1) * 256)]; };

/** Serve files from public/ and elevation tiles from `tile`. */
function serve(tile: (url: string) => Uint8Array | null): string[] {
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    if (url.startsWith('file/')) return new Response(readFileSync(new URL('../public/earth/' + url.slice(5), import.meta.url)));
    asked.push(url.split('terrarium/')[1]);
    const d = tile(url);
    return d ? new Response(d as BodyInit) : new Response('', { status: 503 });
  }) as typeof fetch;
  return asked;
}
const world = (lat: number, lon: number, exag = 1) => new EarthWorld(1, { lat, lon, exag, base: 'file/' });

test('PNG values are exact', async () => {
  const p = await decodePng(png((x, y) => [x, y, (x * y) & 255]));
  assert.deepEqual([p.width, p.height, p.channels], [N, N, 3]);
  const o = at(200, 77) * 3;
  assert.deepEqual([...p.data.subarray(o, o + 3)], [200, 77, (200 * 77) & 255]);
  await assert.rejects(decodePng(new Uint8Array(50)));
});

test('projection and coordinates', () => {
  assert.equal(mercX(0), 0.5);
  assert.ok(Math.abs(mercY(0) - 0.5) < 1e-12);
  const w = world(60, 10), g = w.geo(1000, -1000);
  assert.ok(Math.abs((g.lat - 60) * 111320 - 1000) < 10);
  assert.ok(Math.abs((g.lon - 10) * 111320 * Math.cos(Math.PI / 3) - 1000) < 10);
  assert.ok(Math.abs(world(-17, 179.99).geo(5000, 0).lon + 179.963) < 0.001, 'wraps at the antimeridian');
});

test('place input', () => {
  assert.deepEqual(parsePlace('37.57, 126.98'), { lat: 37.57, lon: 126.98 });
  assert.deepEqual(parsePlace(' -33.9 18.4 '), { lat: -33.9, lon: 18.4 });
  assert.deepEqual(parsePlace('https://www.google.com/maps/@46.5,7.9,12z'), { lat: 46.5, lon: 7.9 });
  for (const bad of ['', 'Seoul', '91, 0', '88, 0', '-75, 0', '10, 181', '1,2,3']) assert.equal(parsePlace(bad), null, bad);
});

test('climates give fitting biomes', () => {
  const name = (ann: number, warm: number, rain: number) => { const { t, m } = climateAxes(ann, warm, rain); return BIOMES[biomeWeights(t, m, 0.5, new Float32Array(BIOMES.length), true)].name; };
  assert.match(name(27.5, 29, 2300), /rainforest|Monsoon|Jungle/);
  assert.match(name(27, 36, 30), /[Dd]esert|Dune/);
  assert.match(name(23, 25, 800), /avanna|dry forest|Thorn/);
  assert.match(name(11, 25, 1250), /forest|woods|woodlands/i);
  assert.match(name(-2, 16, 550), /taiga|Muskeg|Bog/i);
  assert.match(name(-10, 5, 250), /tundra|Ice|Polar/i);
  assert.ok(climateAxes(-15, -2, 300).t < 0.02, 'permanent snow');
  assert.ok(Math.abs(climateAxes(-1, 10, 700).t - 0.17) < 0.01, 'tree line');
});

test('flat areas become lakes with a bed; slopes stay dry', () => {
  const r = cleanTile(field((x, y) => (Math.hypot(x - 128, y - 128) < 40 ? 371 : 380 + x * 0.3 + y * 0.1)), all(1), 30, 0);
  assert.equal(r.water[at(128, 128)], 371);
  assert.ok(r.h[at(128, 128)] < 340 && r.h[at(128, 90)] < 371);
  assert.ok(r.water[at(20, 20)] < -1e8);
});

test('a flat hilltop is no lake', () => {
  const r = cleanTile(field((x, y) => { const d = Math.hypot(x - 128, y - 128); return d < 40 ? 371 : 371 - (d - 40) * 0.5 - (x % 3) * 0.1; }), all(1), 30, 0);
  assert.ok(r.water[at(128, 128)] < -1e8 && r.h[at(128, 128)] === 371);
});

test('sea only outside the inland mask', () => {
  const inland = field((x) => (x < 100 ? 0 : 1));
  const r = cleanTile(field((x, y) => (x < 100 ? 0 : -4 + ((x * 7 + y * 3) % 5) * 0.2)), inland, 10, 0);
  assert.ok(r.h[at(50, 50)] < -1);
  assert.ok(r.h[at(200, 50)] > 0.4, 'polder stays dry');
});

test('broken pixels are repaired', () => {
  const raw = field((x, y) => 1900 + x + y * 0.5);
  raw[at(50, 50)] = -5602; raw[at(51, 50)] = -4000; raw[at(120, 90)] = 8000;
  const r = cleanTile(raw, all(1), 9, 0);
  for (const [x, y] of [[50, 50], [51, 50], [120, 90]]) assert.ok(Math.abs(r.h[at(x, y)] - (1900 + x + y * 0.5)) < 5);
});

test('depressions are lifted above the sea plane', () => {
  assert.equal(liftAt(31.5, 35.5), 500);
  assert.equal(liftAt(48, 2), 0);
  const r = cleanTile(all(-430), all(1), 30, 500);
  assert.equal(r.water[at(9, 9)], 70);
});

test('tiles are joined without a seam, across the antimeridian too', async () => {
  const asked = serve((url) => { const x = Number(url.split('/').at(-2)); return png((i) => terrarium(500 + (x === 0 ? i : i - 256) * 0.5)); });
  const w = world(-17, 180);
  assert.equal(await w.prepare(-1000, -1000, 2000, 500), true);
  assert.ok(new Set(asked.map((a) => a.split('/')[1])).size === 2);
  assert.ok(Math.abs(w.height(-1, 0) - w.height(1, 0)) < 0.5);
});

test('height scale multiplies heights but not the climate', async () => {
  serve(() => png((x, y) => terrarium(1000 + x + y)));
  const a = world(46, 8), b = world(46, 8, 2);
  await a.prepare(0, 0, 500, 100); await b.prepare(0, 0, 500, 100);
  const p = a.sample(250, 250, makeSample()), q = b.sample(250, 250, makeSample());
  assert.ok(Math.abs(q.h - 2 * p.h) < 1e-6 && q.t === p.t);
});

test('a failed tile falls back to the coarser one', async () => {
  const w = world(46, 8), zoom = w.zoomFor(100);
  serve((url) => (url.includes(`/terrarium/${zoom}/`) ? null : png((x) => terrarium(700 + x * 0.1))));
  assert.equal(await w.prepare(0, 0, 500, 100), false);
  assert.ok(w.height(250, 250) > 690 && w.height(250, 250) < 730);
});
