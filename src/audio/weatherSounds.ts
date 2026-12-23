/** Weather sounds, synthesized. Pure functions without Web Audio, so they also run in tests. */

type Rng = () => number;

function normalize(out: Float32Array, peak: number): Float32Array {
  let max = 1e-6;
  for (const v of out) max = Math.max(max, Math.abs(v));
  for (let i = 0; i < out.length; i++) out[i] *= peak / max;
  return out;
}

/** White noise whose end runs into its start, for loops. */
export function renderNoise(rate: number, seconds: number, r: Rng): Float32Array {
  const n = Math.floor(rate * seconds), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = r() * 2 - 1;
  return out;
}

/** Hailstones on the ground: many short knocks of different pitch. */
export function renderHail(rate: number, seconds: number, r: Rng): Float32Array {
  const n = Math.floor(rate * seconds), out = new Float32Array(n);
  for (let k = 0; k < seconds * 90; k++) {
    const at = Math.floor(r() * n), f = 900 + 3200 * r() * r(), amp = 0.15 + r() ** 3, len = rate * 0.02;
    for (let i = 0; i < len; i++) out[(at + i) % n] += amp * Math.exp((-i / len) * 6) * (Math.sin((i / rate) * f * 6.283) * 0.6 + (r() * 2 - 1) * 0.5);
  }
  return normalize(out, 0.9);
}

/**
 * Thunder: a bolt is kilometers long, so the sound of its parts arrives one after another. Close
 * by it starts with a crack; far away only the low rolling is left.
 */
export function renderThunder(rate: number, distance: number, r: Rng): Float32Array {
  const near = Math.exp(-distance / 900), seconds = 5 + 4 * r(), n = Math.floor(rate * seconds), out = new Float32Array(n);
  const claps = Array.from({ length: 9 }, (_, i) => ({ at: i === 0 ? 0.02 : r() * r() * seconds * 0.65, amp: i === 0 ? 1 : 0.25 + 0.6 * r(), len: 0.35 + 0.9 * r() }));
  // Two low-pass filters in a row; the cutoff sinks while it rolls away.
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    let env = 0;
    for (const c of claps) if (t > c.at) env += c.amp * Math.min(1, (t - c.at) * 30) * Math.exp(-(t - c.at) / c.len);
    const cut = (70 + 1500 * near * Math.exp(-t * 2.2) + 130 * Math.exp(-t)) * 6.283 / rate, k = cut / (1 + cut);
    const w = r() * 2 - 1;
    a += (w - a) * k; b += (a - b) * k;
    const crack = near * w * (t < 0.25 ? Math.exp(-t * 16) * (r() < 0.5 ? 1 : 0.2) : 0) * 0.25;
    out[i] = (b * env * (3 + 0.05 / k) + crack) * Math.min(1, (seconds - t) * 1.5);
  }
  return normalize(out, 0.95);
}
