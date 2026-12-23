import test from 'node:test';
import assert from 'node:assert/strict';
import { FADE, WEATHERS, Weather, celsius, chance, type Look } from '../src/world/weather.ts';
import { renderHail, renderThunder } from '../src/audio/weatherSounds.ts';

const rng = (s = 7) => () => ((s = (s * 16807) % 2147483647) / 2147483647);
const of = (id: string) => WEATHERS.find((w) => w.id === id)!;
/** Share of time (picks) each weather gets in a climate. */
function climate(temp: number, m: number): Record<string, number> {
  const all = WEATHERS.reduce((n, w) => n + chance(w, temp, m), 0);
  return Object.fromEntries(WEATHERS.map((w) => [w.id, chance(w, temp, m) / all]));
}

test('weather fits the climate, and every kind exists somewhere', () => {
  const desert = climate(32, 0.05), jungle = climate(27, 0.95), taiga = climate(-15, 0.6), mild = climate(12, 0.6);
  assert.ok(desert.clear + desert.fair > 0.9);
  for (const k of ['snow', 'blizzard', 'sleet', 'fog', 'monsoon']) assert.equal(desert[k], 0, k);
  assert.ok(jungle.monsoon > 0.05 && jungle.rain > 0.05 && jungle.snow === 0);
  assert.ok(taiga.snow > 0.15 && taiga.blizzard > 0 && taiga.rain === 0 && taiga.thunder === 0);
  assert.ok(mild.rain > 0.05 && mild.drizzle > 0.05 && mild.snow === 0);
  for (const w of WEATHERS) {
    let best = 0;
    for (let t = -30; t < 40; t++) for (let m = 0; m <= 1; m += 0.1) best = Math.max(best, climate(t, m)[w.id]);
    assert.ok(best > 0.02, `${w.id} never happens`);
  }
  assert.ok(celsius(0.5, 3000) < 0 && celsius(0.9, 0) > 25);
});

test('weather fades in without jumps, also when changed halfway', () => {
  const w = new Weather(rng());
  let last: Look = { ...w.now };
  const range = (k: keyof Look) => Math.max(...WEATHERS.map((x) => x.look[k])) - Math.min(...WEATHERS.map((x) => x.look[k]));
  const run = (s: number) => { for (let i = 0; i < s * 20; i++) { w.update(0.05, 10, 0.5); for (const k of Object.keys(last) as (keyof Look)[]) assert.ok(Math.abs(w.now[k] - last[k]) <= range(k) * 0.01, k); last = { ...w.now }; } };
  w.set('thunder', 10, 0.5); run(9);
  assert.ok(w.now.rain > 0.1 && w.now.rain < 0.75);
  w.set('blizzard', 10, 0.5); run(FADE + 0.1);
  for (const k of Object.keys(last) as (keyof Look)[]) assert.ok(Math.abs(w.now[k] - of('blizzard').look[k]) < 1e-9, k);
  run(300);
  assert.equal(w.kind.id, 'blizzard', 'a picked weather stays');
});

test('the ground gets wet and snowy, and recovers', () => {
  const w = new Weather(rng());
  const run = (s: number, t: number) => { for (let i = 0; i < s * 10; i++) w.update(0.1, t, 0.5); };
  w.set('rain', 10, 0.5); run(60, 10); assert.ok(w.wet > 0.9);
  w.set('snow', 10, 0.5); run(120, -5); assert.ok(w.snow > 0.9 && w.snow <= 1);
  w.set('clear', 10, 0.5); run(20, 20); assert.ok(w.snow > 0.5, 'does not vanish at once');
  run(200, 20); assert.equal(w.snow, 0); assert.equal(w.wet, 0);
});

test('auto mode: unknown names, travel, arrival', () => {
  const w = new Weather(rng());
  assert.equal(w.set('nonsense', 10, 0.5), 'auto');
  w.set('snow', -10, 0.5); w.settle(-10, 0.5);
  assert.equal(w.now.snow, of('snow').look.snow); assert.equal(w.snow, 1);
  w.set('auto', -10, 0.5);
  for (let i = 0; i < 400; i++) w.update(0.1, 32, 0.05);
  assert.equal(w.now.snow, 0, 'snow ends in the desert');
  const seen = new Set<string>();
  for (let i = 0; i < 40000; i++) { w.update(0.5, 15, 0.7); seen.add(w.kind.id); assert.ok(chance(w.kind, 15, 0.7) > 0); }
  assert.ok(seen.size >= 7, `only ${[...seen]}`);
});

test('lightning strikes at its rate, and a long pause does not pile it up', () => {
  const w = new Weather(rng());
  let n = 0; w.onBolt = () => { n++; };
  w.set('thunder', 20, 0.6); w.settle(20, 0.6);
  for (let i = 0; i < 60 * 60 * 20; i++) w.update(1 / 60, 20, 0.6); // 20 minutes
  assert.ok(n > 120 && n < 240, `${n} strikes`);
  n = 0; w.update(3600, 20, 0.6); assert.ok(n <= 1);
});

test('thunder and hail are sound waves without clipping', () => {
  for (const d of [200, 1500, 6000]) {
    const s = renderThunder(16000, d, rng());
    let peak = 0, tail = 0;
    for (let i = 0; i < s.length; i++) { assert.ok(Number.isFinite(s[i])); peak = Math.max(peak, Math.abs(s[i])); if (i > s.length - 200) tail = Math.max(tail, Math.abs(s[i])); }
    assert.ok(peak > 0.3 && peak <= 1 && tail < 0.05, `${d}: ${peak} ${tail}`);
  }
  const h = renderHail(16000, 2, rng());
  assert.ok(h.every((v) => Math.abs(v) <= 1) && h.some((v) => Math.abs(v) > 0.2));
});
