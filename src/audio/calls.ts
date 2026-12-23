/**
 * Animal calls, synthesized from descriptions instead of recordings: a call is a list of
 * syllables, each a gliding tone with overtones, shaped by resonances (formants), roughness and
 * breath noise. Pure functions without Web Audio, so they also run in tests.
 */

type Rng = () => number;

export interface Syllable {
  /** Start and length (s). */
  at: number;
  dur: number;
  /** Pitch (Hz) at evenly spaced points of the syllable. */
  f: number[];
  amp?: number;
  /** Overtones and how fast they get weaker (1 = 1/n). */
  harm?: number;
  roll?: number;
  /** Resonances of throat and beak: [Hz, width in Hz]. */
  formants?: [number, number][];
  /** Share of breath noise around the (first) formant or the pitch. */
  noise?: number;
  /** Roughness: beats per second and depth 0..1. */
  buzz?: [number, number];
  /** Trill: swings per second and depth as a share of the pitch. */
  trill?: [number, number];
  attack?: number;
}

export interface Voice {
  /** Distance (m) at which it is about as loud as a bird next to you: loud callers carry far. */
  reach: number;
  /** Mean pause between calls of one group (s). */
  pause: number;
  /** Only heard at night / by day. */
  when?: 'night' | 'day';
  make: (r: Rng) => Syllable[];
}

/** Repeat a syllable: `gap` seconds between starts; the callback changes each repetition. */
function series(n: number, gap: number, one: (i: number) => Omit<Syllable, 'at'>, at = 0): Syllable[] {
  return Array.from({ length: Math.round(n) }, (_, i) => ({ at: at + i * gap, ...one(i) }));
}
const between = (r: Rng, a: number, b: number) => a + (b - a) * r();

export const VOICES: Record<string, Voice> = {
  // ------------------------------------------------------------ birds
  'Golden eagle': { reach: 26, pause: 16, make: (r) => series(between(r, 3, 6), 0.34, (i) => ({ dur: 0.2, f: [2100, 2900 - i * 60, 1900], harm: 3, roll: 1.6, noise: 0.08, amp: 0.8 })) },
  Hawk: { reach: 30, pause: 20, make: (r) => { const k = between(r, 0.92, 1.08); return [{ at: 0, dur: between(r, 1.1, 1.6), f: [2500 * k, 3300 * k, 3000 * k, 2600 * k, 2100 * k], harm: 4, roll: 1.2, noise: 0.3, buzz: [110, 0.45], attack: 0.03 }]; } },
  Vulture: { reach: 7, pause: 28, make: (r) => [{ at: 0, dur: between(r, 0.5, 1), f: [160, 130], harm: 10, roll: 0.8, noise: 0.85, formants: [[1500, 900]], amp: 0.6 }] },
  Gull: { reach: 24, pause: 5, make: (r) => {
    const k = between(r, 0.9, 1.1), n = r() < 0.4 ? 1 : between(r, 3, 8);
    return series(n, n > 1.5 ? 0.3 : 1, (i) => ({ dur: n < 1.5 ? 0.6 : 0.24, f: [760 * k, 1250 * k, 1150 * k, 820 * k], harm: 9, roll: 0.7, formants: [[1700, 900], [3200, 900]], noise: 0.12, buzz: [70, 0.2], amp: 1 - i * 0.06 }));
  } },
  Tern: { reach: 18, pause: 7, make: (r) => series(between(r, 1, 3), 0.42, () => ({ dur: 0.3, f: [2900, 3700, 2500], harm: 4, roll: 1, noise: 0.35, buzz: [130, 0.6], amp: 0.6 })) },
  Albatross: { reach: 16, pause: 18, make: (r) => series(between(r, 3, 7), 0.22, () => ({ dur: 0.16, f: [480, 620, 430], harm: 10, roll: 0.6, formants: [[1300, 500]], noise: 0.2, amp: 0.7 })) },
  Pelican: { reach: 9, pause: 22, make: (r) => series(between(r, 1, 3), 0.5, () => ({ dur: 0.3, f: [150, 120], harm: 14, roll: 0.7, formants: [[500, 250]], noise: 0.3, amp: 0.6 })) },
  Goose: { reach: 32, pause: 3, make: (r) => {
    const k = between(r, 0.88, 1.12);
    return series(between(r, 1, 3), 0.62, () => ({ dur: 0.34, f: [330 * k, 420 * k, 560 * k, 540 * k, 420 * k], harm: 14, roll: 0.45, formants: [[1150, 450], [2300, 600]], noise: 0.1, buzz: [60, 0.2] }));
  } },
  Duck: { reach: 18, pause: 8, make: (r) => { const n = between(r, 2, 7); return series(n, 0.24, (i) => ({ dur: 0.17, f: [270, 250, 215], harm: 18, roll: 0.35, formants: [[1250, 400], [2500, 600]], noise: 0.15, amp: 1 - (i / n) * 0.6 })); } },
  Crane: { reach: 45, pause: 13, make: (r) => series(between(r, 1, 3), 0.95, () => ({ dur: 0.75, f: [650, 860, 820, 700], harm: 9, roll: 0.7, formants: [[1500, 700]], buzz: [24, 0.75], amp: 0.9 })) },
  Flamingo: { reach: 14, pause: 4, make: (r) => series(between(r, 2, 5), 0.26, () => ({ dur: 0.18, f: [300 * between(r, 0.85, 1.2), 380, 290], harm: 12, roll: 0.5, formants: [[900, 350], [1900, 500]], noise: 0.2, amp: 0.6 })) },
  Starling: { reach: 10, pause: 4, make: (r) => {
    const out: Syllable[] = []; let t = 0;
    for (let i = 0; i < 8; i++) {
      const w = r();
      out.push(w < 0.3 ? { at: t, dur: 0.35, f: [3800, 2100, 1700], harm: 1, amp: 0.7 }
        : w < 0.6 ? { at: t, dur: 0.2, f: [between(r, 2500, 4500), between(r, 2500, 4500)], harm: 2, trill: [38, 0.12], amp: 0.5 }
          : { at: t, dur: 0.05, f: [between(r, 3000, 5500), 2500], harm: 3, noise: 0.5, amp: 0.4 });
      t += out[i].dur + between(r, 0.02, 0.09);
    }
    return out;
  } },
  Swallow: { reach: 9, pause: 5, make: (r) => { let t = 0; return Array.from({ length: 12 }, () => { const s = { at: t, dur: between(r, 0.04, 0.09), f: [between(r, 3000, 5200), between(r, 3500, 6500), between(r, 2800, 4500)], harm: 2, amp: 0.55 }; t += s.dur + between(r, 0.02, 0.06); return s; }); } },
  Raven: { reach: 30, pause: 10, make: (r) => { const k = between(r, 0.85, 1.1); return series(between(r, 2, 4), 0.55, () => ({ dur: 0.34, f: [230 * k, 260 * k, 215 * k], harm: 22, roll: 0.3, formants: [[1150, 450], [1900, 500]], noise: 0.35, buzz: [75, 0.6] })); } },
  Finch: { reach: 13, pause: 4.5, make: (r) => { // speeding, falling trill with a flourish
    const k = between(r, 0.9, 1.15), n = Math.round(between(r, 9, 14)), out: Syllable[] = []; let t = 0;
    for (let i = 0; i < n; i++) { const p = (5200 - (i / n) * 2300) * k; out.push({ at: t, dur: 0.07, f: [p * 1.15, p * 0.85], harm: 1, amp: 0.5 + 0.4 * (i / n) }); t += 0.15 - 0.075 * (i / n); }
    out.push({ at: t + 0.02, dur: 0.22, f: [2600 * k, 4300 * k, 3100 * k, 3900 * k], harm: 2, amp: 0.9 });
    return out;
  } },
  Macaw: { reach: 32, pause: 9, make: (r) => series(between(r, 1, 4), 0.62, () => ({ dur: 0.45, f: [520 * between(r, 0.9, 1.15), 760, 700, 480], harm: 16, roll: 0.25, formants: [[1700, 900], [3000, 900]], noise: 0.4, buzz: [95, 0.7] })) },
  Owl: { reach: 34, pause: 14, when: 'night', make: (r) => {
    const f = between(r, 340, 420), o = (at: number, dur: number, amp = 1): Syllable => ({ at, dur, f: [f * 0.94, f, f * 0.93], harm: 2, roll: 2.2, amp, attack: 0.05 });
    return [o(0, 0.55), o(1.7, 0.12, 0.6), o(1.95, 0.12, 0.7), { ...o(2.2, 1), trill: [7, 0.012] }];
  } },
  Chicks: { reach: 6, pause: 6, make: (r) => series(between(r, 8, 14), 0.13, () => ({ dur: 0.07, f: [between(r, 4200, 5600), between(r, 3800, 5000)], harm: 2, amp: 0.5 })) },

  // ------------------------------------------------------------ mammals and others
  Wolf: { reach: 90, pause: 22, make: (r) => { const f = between(r, 330, 430), d = between(r, 2.8, 4.6); return [{ at: 0, dur: d, f: [f * 0.6, f * 1.05, f * 1.12, f * 1.08, f * 1.1, f, f * 0.7], harm: 5, roll: 1.5, trill: [4.5, 0.008], attack: 0.35, noise: 0.03 }]; } },
  Elk: { reach: 60, pause: 32, make: (r) => [{ at: 0, dur: 2.2, f: [420, 900, 1500, 1750, 1700, 1500, 700], harm: 4, roll: 1.2, attack: 0.2, noise: 0.1 }, ...series(between(r, 2, 4), 0.35, () => ({ dur: 0.2, f: [190, 150], harm: 14, roll: 0.5, formants: [[600, 300]] as [number, number][], noise: 0.4, amp: 0.7 }), 2.5)] },
  Lion: { reach: 80, pause: 30, make: (r) => series(between(r, 2, 5), 1.25, (i) => ({ dur: i ? 0.8 : 1.4, f: [95, 150, 135, 80], harm: 24, roll: 0.4, formants: [[380, 200], [900, 400]], noise: 0.35, buzz: [28, 0.5], attack: 0.12, amp: 1 - i * 0.12 })) },
  Elephant: { reach: 80, pause: 34, make: (r) => [{ at: 0, dur: between(r, 0.9, 1.5), f: [380, 620, 700, 660, 480], harm: 16, roll: 0.25, formants: [[1100, 700], [2400, 900]], noise: 0.25, buzz: [55, 0.4], attack: 0.05 }] },
  Bison: { reach: 26, pause: 14, make: (r) => [{ at: 0, dur: between(r, 0.7, 1.3), f: [75, 95, 70], harm: 24, roll: 0.5, formants: [[300, 160]], noise: 0.4, buzz: [22, 0.5], attack: 0.1 }] },
  Horse: { reach: 45, pause: 26, make: () => [{ at: 0, dur: 1.5, f: [900, 1300, 1150, 850, 600, 420], harm: 9, roll: 0.7, trill: [11, 0.09], noise: 0.12, attack: 0.05 }] },
  Zebra: { reach: 32, pause: 18, make: (r) => series(between(r, 4, 7), 0.22, (i) => ({ dur: 0.13, f: i % 2 ? [900, 1250] : [620, 480], harm: 7, roll: 0.7, noise: 0.25, amp: 0.7 })) },
  Bear: { reach: 24, pause: 26, make: (r) => [{ at: 0, dur: between(r, 0.8, 1.4), f: [105, 130, 90], harm: 22, roll: 0.45, formants: [[450, 250], [1000, 400]], noise: 0.5, buzz: [33, 0.6], attack: 0.1 }] },
  Boar: { reach: 10, pause: 7, make: (r) => series(between(r, 2, 5), 0.24, () => ({ dur: 0.13, f: [110, 85], harm: 20, roll: 0.4, formants: [[600, 300]], noise: 0.55, amp: 0.6 })) },
  Fox: { reach: 26, pause: 24, make: () => series(3, 0.42, () => ({ dur: 0.16, f: [750, 1050, 650], harm: 8, roll: 0.6, noise: 0.35, amp: 0.7 })) },
  Moose: { reach: 34, pause: 30, make: (r) => [{ at: 0, dur: between(r, 1.2, 2), f: [190, 230, 215, 150], harm: 14, roll: 0.7, formants: [[600, 250]], attack: 0.2, noise: 0.08 }] },
  Goat: { reach: 16, pause: 16, make: () => [{ at: 0, dur: 0.7, f: [420, 470, 400], harm: 12, roll: 0.5, formants: [[1300, 500]], trill: [13, 0.05], buzz: [13, 0.5], amp: 0.7 }] },
  Camel: { reach: 24, pause: 24, make: () => [{ at: 0, dur: 1.5, f: [130, 170, 150, 110], harm: 18, roll: 0.5, formants: [[650, 300]], buzz: [17, 0.5], noise: 0.25, attack: 0.15 }] },
  Tiger: { reach: 70, pause: 34, make: () => [{ at: 0, dur: 1.3, f: [130, 210, 180, 90], harm: 22, roll: 0.4, formants: [[500, 250], [1100, 450]], noise: 0.35, buzz: [30, 0.45], attack: 0.12 }] },
  Jaguar: { reach: 40, pause: 30, when: 'night', make: () => series(7, 0.33, (i) => ({ dur: 0.2, f: [120, 95], harm: 20, roll: 0.45, formants: [[500, 260]], noise: 0.5, buzz: [40, 0.5], amp: 0.6 + 0.4 * Math.sin((i / 6) * Math.PI) })) },
  Capybara: { reach: 8, pause: 12, make: () => series(4, 0.12, () => ({ dur: 0.07, f: [1400, 1900], harm: 2, amp: 0.5 })) },
  Hippo: { reach: 60, pause: 18, make: () => [{ at: 0, dur: 0.9, f: [110, 130, 85], harm: 22, roll: 0.4, formants: [[330, 180]], noise: 0.25, attack: 0.08 }, ...series(4, 0.36, (i) => ({ dur: 0.2, f: [90, 70], harm: 20, roll: 0.45, formants: [[330, 180]] as [number, number][], noise: 0.3, amp: 0.9 - i * 0.15 }), 1.05)] },
  Crocodile: { reach: 22, pause: 32, make: () => [{ at: 0, dur: 1.6, f: [48, 55, 45], harm: 26, roll: 0.35, formants: [[220, 140]], buzz: [16, 0.7], noise: 0.3, attack: 0.2 }] },
  Seal: { reach: 32, pause: 8, make: (r) => series(between(r, 2, 6), 0.36, () => ({ dur: 0.23, f: [330, 420, 300], harm: 16, roll: 0.35, formants: [[800, 350], [1700, 500]], noise: 0.3, buzz: [50, 0.4] })) },
  Penguin: { reach: 24, pause: 6, make: (r) => series(between(r, 4, 8), 0.27, (i) => ({ dur: 0.19, f: i % 2 ? [430, 600, 520] : [330, 300], harm: 14, roll: 0.4, formants: [[1100, 500], [2300, 700]], buzz: [45, 0.5], noise: 0.15, amp: 0.7 })) },
  Dolphin: { reach: 22, pause: 7, make: (r) => [{ at: 0, dur: 0.6, f: [6500, 9500, 7000, 10500], harm: 1, amp: 0.4 }, ...series(between(r, 10, 22), 0.03, () => ({ dur: 0.012, f: [5000, 3500], harm: 2, noise: 0.5, amp: 0.4 }), 0.7)] },
  Whale: { reach: 90, pause: 26, make: (r) => { const k = between(r, 0.8, 1.25); return [{ at: 0, dur: 2.2, f: [180 * k, 240 * k, 420 * k, 380 * k], harm: 6, roll: 1.2, attack: 0.3 }, { at: 2.6, dur: 1.8, f: [620 * k, 480 * k, 260 * k, 130 * k], harm: 6, roll: 1.1, attack: 0.25, amp: 0.8 }]; } },
  'Deep whale': { reach: 90, pause: 40, make: (r) => { const k = between(r, 0.9, 1.1); return [{ at: 0, dur: 3, f: [62 * k, 60 * k, 52 * k], harm: 5, roll: 0.5, attack: 0.5, buzz: [9, 0.3] }, { at: 3.6, dur: 2.2, f: [70 * k, 44 * k], harm: 5, roll: 0.5, attack: 0.4 }]; } },
  Clicks: { reach: 30, pause: 12, make: (r) => series(between(r, 8, 18), between(r, 0.12, 0.3), () => ({ dur: 0.03, f: [1900, 1200], harm: 5, roll: 0.5, noise: 0.4, attack: 0.002 })) },
  Deer: { reach: 34, pause: 30, make: (r) => series(between(r, 1, 4), 0.8, () => ({ dur: 0.28, f: [420, 520, 340], harm: 14, roll: 0.45, formants: [[950, 450]], noise: 0.45, buzz: [55, 0.4], attack: 0.015 })) },
  Coyote: { reach: 70, pause: 26, make: (r) => [...series(between(r, 3, 6), 0.24, () => ({ dur: 0.14, f: [700, 1150, 800], harm: 6, roll: 0.8, noise: 0.15, amp: 0.7 })), { at: 1.6, dur: between(r, 1.2, 2), f: [600, 1150, 1250, 1180, 800], harm: 5, roll: 1, trill: [7, 0.05], attack: 0.08 }] },
  Hyena: { reach: 75, pause: 22, make: (r) => series(between(r, 2, 5), 1.3, () => ({ dur: 0.95, f: [260, 280, 330, 720, 640], harm: 9, roll: 0.7, formants: [[750, 350]], noise: 0.08, attack: 0.1 })) },
  Cheetah: { reach: 18, pause: 20, make: (r) => series(between(r, 2, 5), 0.5, () => ({ dur: 0.16, f: [1300, 1900, 1200], harm: 3, roll: 1.3, amp: 0.7 })) },
  Gnu: { reach: 26, pause: 6, make: (r) => series(between(r, 1, 4), 0.45, () => ({ dur: 0.28, f: [150, 175, 130], harm: 18, roll: 0.4, formants: [[420, 200], [1000, 400]], noise: 0.12, buzz: [28, 0.35] })) },
  Donkey: { reach: 60, pause: 34, make: (r) => series(between(r, 6, 10), 0.42, (i) => ({ dur: 0.36, f: i % 2 ? [330, 300] : [620, 760, 700], harm: 14, roll: 0.45, formants: [[1000, 500]], noise: 0.35, buzz: [45, 0.4] })) },
  Ostrich: { reach: 45, pause: 26, make: () => [...series(2, 0.55, () => ({ dur: 0.4, f: [95, 120, 100], harm: 5, roll: 1, attack: 0.08 })), { at: 1.2, dur: 1.4, f: [100, 135, 120, 80], harm: 5, roll: 1, attack: 0.15 }] },
  Emu: { reach: 30, pause: 18, make: (r) => series(between(r, 5, 10), 0.3, () => ({ dur: 0.18, f: [78, 62], harm: 6, roll: 0.8, attack: 0.012 })) },
  Kiwi: { reach: 40, pause: 16, when: 'night', make: (r) => series(between(r, 8, 14), 0.42, (i) => ({ dur: 0.32, f: [1500, 2500 + i * 25, 2300], harm: 3, roll: 1.2, noise: 0.1, amp: 0.8 })) },
  Gorilla: { reach: 30, pause: 32, make: (r) => [...series(between(r, 3, 6), 0.32, () => ({ dur: 0.2, f: [190, 260], harm: 10, roll: 0.7, noise: 0.3, amp: 0.5 })), ...series(12, 0.09, (i) => ({ dur: 0.07, f: [210, 170], harm: 3, roll: 1, noise: 0.35, attack: 0.004, amp: 1 - i * 0.04 }), 2.1)] },
  Walrus: { reach: 40, pause: 9, make: (r) => series(between(r, 1, 4), 0.75, () => ({ dur: 0.55, f: [90, 120, 80], harm: 26, roll: 0.35, formants: [[320, 170], [850, 350]], noise: 0.3, buzz: [26, 0.55], attack: 0.05 })) },
  Blow: { reach: 40, pause: 1e9, make: () => [{ at: 0, dur: 1.3, f: [90, 60], harm: 1, noise: 1, formants: [[700, 900]], attack: 0.03 }] },
};

/** Turn syllables into samples (-1..1). */
export function renderCall(syllables: Syllable[], rate: number, r: Rng): Float32Array<ArrayBuffer> {
  const end = Math.max(...syllables.map((s) => s.at + s.dur));
  const out = new Float32Array(Math.ceil((end + 0.03) * rate));
  for (const s of syllables) {
    const n = Math.floor(s.dur * rate), from = Math.floor(s.at * rate), amp = s.amp ?? 1;
    const H = s.harm ?? 1, roll = s.roll ?? 1, noise = s.noise ?? 0, attack = Math.min(s.attack ?? 0.012, s.dur * 0.4), release = Math.min(0.35 * s.dur, 0.25);
    const gain = new Float32Array(H + 1);
    let phase = r(), y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n, t = i / rate, q = u * (s.f.length - 1), a = Math.min(s.f.length - 1, Math.floor(q)), b = Math.min(s.f.length - 1, a + 1);
      const w = q - a, e = w * w * (3 - 2 * w);
      let f = s.f[a] + (s.f[b] - s.f[a]) * e;
      if (s.trill) f *= 1 + s.trill[1] * Math.sin(6.2832 * s.trill[0] * t);
      phase = (phase + f / rate) % 1;
      if (i % 64 === 0) { // overtone strengths change slowly
        for (let h = 1; h <= H; h++) {
          const hf = f * h;
          let g = hf > rate * 0.45 ? 0 : h ** -roll;
          if (s.formants) { let k = 0.06; for (const [c, bw] of s.formants) k += Math.exp(-(((hf - c) / bw) ** 2)); g *= k; }
          gain[h] = g;
        }
      }
      let v = 0;
      for (let h = 1; h <= H; h++) if (gain[h]) v += gain[h] * Math.sin(6.283185 * h * phase);
      if (noise) { // noise through a resonator
        const c = s.formants ? s.formants[0][0] : f, bw = s.formants ? s.formants[0][1] : f * 0.25;
        const R = Math.exp((-3.1416 * bw) / rate), y = (r() * 2 - 1) * (1 - R) * 3 + 2 * R * Math.cos((6.2832 * c) / rate) * y1 - R * R * y2;
        y2 = y1; y1 = y;
        v = v * (1 - noise) + y * noise * 2;
      }
      if (s.buzz) v *= 1 - s.buzz[1] * (0.5 + 0.5 * Math.sin(6.2832 * s.buzz[0] * t));
      const env = Math.min(1, t / attack, (s.dur - t) / release);
      if (from + i < out.length) out[from + i] += v * amp * env * env * (3 - 2 * env);
    }
  }
  let peak = 1e-6;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < out.length; i++) out[i] *= 0.9 / peak;
  return out;
}
