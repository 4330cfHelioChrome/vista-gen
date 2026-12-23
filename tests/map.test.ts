import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MapView, bearing, landColor, seaColor } from '../src/world/mapView.ts';
import { MAX_LAT, MIN_LAT } from '../src/world/earth.ts';

const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const view = (w = 1200, h = 700) => { const v = new MapView(); v.resize(w, h); return v; };

test('a clicked point is the place drawn there', () => {
  const v = view();
  for (const [lat, lon, zoom] of [[37.57, 126.98, 9], [-33.9, 18.4, 12], [64, -179.99, 6], [0, 0, 4]]) {
    v.center(lat, lon, zoom);
    for (const [x, y] of [[600, 350], [20, 30], [1190, 690]]) {
      const g = v.toGeo(x, y)!, s = v.toScreen(g.lat, g.lon);
      near(s.x, x, 1e-3); near(s.y, y, 1e-3);
      assert.ok(Math.abs(g.lon) <= 180);
    }
  }
});

test('zooming keeps the place under the pointer', () => {
  const v = view();
  v.center(46, 8, 6);
  const before = v.toGeo(900, 200)!;
  for (let i = 0; i < 10; i++) v.zoomBy(0.4, 900, 200);
  const after = v.toGeo(900, 200)!;
  near(after.lat, before.lat); near(after.lon, before.lon);
});

test('the map ends at the usable latitudes, on any screen', () => {
  for (const [w, h] of [[1200, 700], [390, 844], [2560, 700], [300, 200]]) {
    const v = view(w, h);
    v.zoomBy(-20);
    v.pan(0, 1e6);
    assert.ok(v.toGeo(1, 1)!.lat <= MAX_LAT + 1e-6);
    v.pan(0, -1e6);
    assert.ok(v.toGeo(1, h - 1)!.lat >= MIN_LAT);
    assert.ok(v.scale >= w - 1e-6, 'one world at most');
  }
});

test('tiles cover the screen, also across the date line', () => {
  const v = view();
  v.center(10, 179.5, 5.4);
  const t = v.tiles(), xs = new Set(t.map((a) => a.x));
  assert.ok(xs.has(0) && xs.has(2 ** t[0].z - 1));
  for (const [x, y] of [[0, 0], [1199, 0], [0, 699], [1199, 699], [600, 350]]) assert.equal(t.filter((a) => x >= a.sx && x < a.sx + a.size && y >= a.sy && y < a.sy + a.size).length, 1);
  assert.ok(t.every((a) => a.x >= 0 && a.x < 2 ** a.z && a.y >= 0 && a.y < 2 ** a.z));
});

test('distances, directions and colors', () => {
  const b = bearing({ lat: 37.57, lon: 127 }, { lat: 35.1, lon: 129.01 }); // Seoul -> Busan
  assert.ok(b.km > 310 && b.km < 340 && b.to === 'SE');
  assert.equal(bearing({ lat: 0, lon: 179 }, { lat: 0, lon: -179 }).to, 'E');
  const [r, g, bl] = landColor(0.7, 22, 200); assert.ok(g > r && g > bl, 'forests are green');
  assert.ok(landColor(0.02, 30, 200)[0] > 200, 'deserts are sandy');
  assert.ok(Math.min(...landColor(0.5, -5, 4000)) > 230, 'ice is white');
  assert.ok(seaColor(5000)[2] < seaColor(10)[2]);
});

test('names and borders are usable', () => {
  const n = JSON.parse(readFileSync(new URL('../public/earth/names.json', import.meta.url), 'utf8'));
  assert.ok(n.countries.length > 200 && n.cities.length > 1000 && n.borders.length > 300);
  for (const [name, lat, lon] of [...n.countries, ...n.cities]) assert.ok(name && lat > MIN_LAT && lat < MAX_LAT && Math.abs(lon) <= 180, name);
  for (let i = 1; i < n.cities.length; i++) assert.ok(n.cities[i][3] >= n.cities[i - 1][3]);
  for (const b of n.borders) {
    let x = 0, y = 0;
    for (let k = 0; k < b.length; k += 2) { x += b[k]; y += b[k + 1]; assert.ok(Math.abs(x) <= 18000 && Math.abs(y) <= 9000); }
  }
});
