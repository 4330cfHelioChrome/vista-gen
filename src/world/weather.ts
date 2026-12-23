import { smoothstep } from './noise.ts';

/** Everything the renderer and the sound need to know about the weather of a moment. */
export interface Look {
  /** Share of the sky with clouds, and how much a closed gray cloud layer covers it. */
  clouds: number;
  gray: number;
  /** Brightness of that gray layer and share of sun or moonlight that reaches the ground. */
  lum: number;
  sun: number;
  /** Mist: density at the ground (1/m) and how fast it thins upwards (1/m). */
  mist: number;
  thin: number;
  /** Precipitation, 0..1. */
  rain: number;
  snow: number;
  hail: number;
  /** Size of drops and flakes (1 = normal). */
  size: number;
  /** 1 = breeze, 3.5 = storm. */
  wind: number;
  /** Lightning strikes per minute. */
  bolts: number;
  rainbow: number;
}

export interface WeatherKind {
  id: string;
  name: string;
  look: Look;
  /** Mean time (s) it lasts in auto mode. */
  lasts: number;
  /** How common it is, in which temperatures (deg C, with soft edges) and from dry (0) to humid (1) land. */
  common: number;
  warm: [number, number];
  humid: [number, number];
}

const FAIR: Look = { clouds: 0.38, gray: 0, lum: 0.5, sun: 1, mist: 0, thin: 1 / 800, rain: 0, snow: 0, hail: 0, size: 1, wind: 1, bolts: 0, rainbow: 0 };
const kind = (id: string, name: string, common: number, lasts: number, warm: [number, number], humid: [number, number], look: Partial<Look>): WeatherKind =>
  ({ id, name, common, lasts, warm, humid, look: { ...FAIR, ...look } });
const ANY: [number, number] = [-99, 99];

export const WEATHERS: WeatherKind[] = [
  kind('clear', 'Clear', 4, 300, ANY, [1.1, -0.2], { clouds: 0.06, wind: 0.8 }),
  kind('fair', 'Partly cloudy', 4, 260, ANY, [-9, -8], {}),
  kind('overcast', 'Overcast', 1.6, 220, ANY, [0.15, 0.6], { clouds: 0.85, gray: 1, lum: 1.05, sun: 0.16, mist: 1 / 30000 }),
  kind('fog', 'Fog', 0.7, 150, [-12, 24], [0.35, 0.8], { clouds: 0.5, gray: 0.35, lum: 1.30, sun: 0.45, mist: 1 / 130, thin: 1 / 90, wind: 0.4 }),
  kind('drizzle', 'Drizzle', 1.4, 170, [1, 30], [0.25, 0.7], { clouds: 0.85, gray: 1, lum: 0.97, sun: 0.1, mist: 1 / 5000, rain: 0.22, size: 0.55, wind: 0.7 }),
  kind('rain', 'Rain', 1.4, 190, [2, 40], [0.25, 0.7], { clouds: 0.9, gray: 1, lum: 0.76, sun: 0.05, mist: 1 / 4000, rain: 0.5, wind: 1.4 }),
  kind('shower', 'Shower', 1.2, 100, [8, 45], [0.15, 0.6], { clouds: 0.8, gray: 0.97, lum: 0.76, sun: 0.12, mist: 1 / 2600, rain: 0.85, size: 1.3, wind: 2 }),
  kind('monsoon', 'Monsoon rain', 1.1, 600, [18, 45], [0.6, 0.95], { clouds: 0.9, gray: 1, lum: 0.57, sun: 0.02, mist: 1 / 1300, rain: 1, size: 1.25, wind: 2, bolts: 0.4 }),
  kind('sunshower', 'Sun shower', 0.8, 110, [8, 45], [0.15, 0.6], { clouds: 0.45, gray: 0.12, lum: 1.26, sun: 0.85, mist: 1 / 14000, rain: 0.38, rainbow: 1 }),
  kind('thunder', 'Thunderstorm', 0.9, 170, [12, 45], [0.2, 0.7], { clouds: 0.9, gray: 1, lum: 0.36, sun: 0.02, mist: 1 / 2600, rain: 0.8, size: 1.2, wind: 3, bolts: 9 }),
  kind('hail', 'Hail', 0.35, 80, [6, 32], [0.2, 0.6], { clouds: 0.9, gray: 1, lum: 0.50, sun: 0.04, mist: 1 / 3500, rain: 0.22, hail: 1, wind: 2.2, bolts: 1.5 }),
  kind('sleet', 'Sleet', 1.2, 150, [-3, 5], [0.2, 0.6], { clouds: 0.9, gray: 1, lum: 0.84, sun: 0.06, mist: 1 / 2500, rain: 0.3, snow: 0.35, size: 0.7, wind: 1.7 }),
  kind('snow', 'Heavy snow', 2.4, 220, [-40, 2], [0.1, 0.45], { clouds: 0.9, gray: 1, lum: 1.09, sun: 0.08, mist: 1 / 1100, snow: 0.8, size: 1.6, wind: 0.5 }),
  kind('blizzard', 'Blizzard', 0.8, 150, [-60, -4], [0, 0.4], { clouds: 0.9, gray: 1, lum: 0.97, sun: 0.03, mist: 1 / 170, thin: 1 / 500, snow: 1, size: 0.8, wind: 3.5 }),
];
const byId = new Map(WEATHERS.map((w) => [w.id, w]));

/** The climate axes of the world in rough real units; it gets 6.5 degrees colder per 1000 m. */
export const celsius = (t: number, height: number) => t * 45 - 12 - Math.max(0, height) * 0.0065;

/** Relative chance of a weather in a climate (m = moisture 0..1). */
export function chance(w: WeatherKind, temp: number, m: number): number {
  const [a, b] = w.warm, [dry, wet] = w.humid;
  const humid = dry < wet ? smoothstep(dry, wet, m) : 1 - smoothstep(wet, dry, m);
  return w.common * smoothstep(a - 1.5, a + 1.5, temp) * (1 - smoothstep(b - 1.5, b + 1.5, temp)) * humid;
}

/** Seconds a change of weather takes. */
export const FADE = 20;

export class Weather {
  /** 'auto', or the id of a weather that stays. */
  mode = 'auto';
  kind: WeatherKind = byId.get('fair')!;
  /** The weather of this moment, blended. */
  readonly now: Look = { ...FAIR };
  /** What is left on the ground: water and snow, 0..1. */
  wet = 0;
  snow = 0;
  /** Called for each lightning strike. */
  onBolt: () => void = () => {};
  private from: Look = { ...FAIR };
  private faded = FADE;
  private left = 0;
  private random: () => number;

  constructor(random: () => number = Math.random) { this.random = random; }

  /** Choose a weather, or 'auto'. Unknown names mean auto. Returns what was understood. */
  set(mode: string, temp: number, m: number): string {
    const w = byId.get(mode);
    this.mode = w ? mode : 'auto';
    if (w) this.change(w); else this.left = Math.min(this.left, 60);
    if (!w && chance(this.kind, temp, m) <= 0) this.left = 0;
    return this.mode;
  }

  /** Arrive somewhere: no fade, the ground already shows what has been falling. */
  settle(temp: number, m: number): void {
    if (this.mode === 'auto') this.change(this.pick(temp, m, false));
    this.faded = FADE;
    Object.assign(this.now, this.kind.look);
    this.wet = this.wetGoal(); this.snow = this.snowGoal();
  }

  update(dt: number, temp: number, m: number): void {
    if (this.mode === 'auto') {
      // Weather that cannot exist here (flown from the pole to the desert) ends soon.
      this.left -= chance(this.kind, temp, m) > 0 ? dt : dt * 20;
      if (this.left <= 0) this.change(this.pick(temp, m, true));
    }
    this.faded = Math.min(FADE, this.faded + dt);
    const k = smoothstep(0, FADE, this.faded), a = this.from, b = this.kind.look, now = this.now;
    for (const key of Object.keys(now) as (keyof Look)[]) now[key] = a[key] + (b[key] - a[key]) * k;
    const wet = this.wetGoal(), snow = this.snowGoal();
    this.wet = wet > this.wet ? Math.min(wet, this.wet + (dt / 20) * (0.3 + now.rain)) : Math.max(wet, this.wet - dt / 100);
    // Rain washes the snow away, frost keeps it.
    this.snow = snow > this.snow ? Math.min(snow, this.snow + (dt / 60) * now.snow) : Math.max(snow, this.snow - (dt / 90) * (temp < 0 ? 0.3 : 1 + 2 * now.rain));
    // At most one strike per frame, however long the frame was.
    if (now.bolts > 0 && this.random() < 1 - Math.exp((-now.bolts * Math.min(dt, 0.25)) / 60)) this.onBolt();
  }

  private wetGoal(): number { return Math.min(1, this.now.rain * 2.2 + this.now.hail * 0.3); }
  private snowGoal(): number { return Math.min(1, this.now.snow > this.now.rain * 2 ? this.now.snow * 1.6 : this.now.snow * 0.8); }

  private change(w: WeatherKind): void {
    this.left = w.lasts * (0.6 + 0.8 * this.random());
    if (w === this.kind) return;
    Object.assign(this.from, this.now);
    this.kind = w;
    this.faded = 0;
  }

  private pick(temp: number, m: number, other: boolean): WeatherKind {
    const odds = WEATHERS.map((w) => (other && w === this.kind ? 0 : chance(w, temp, m)));
    let r = this.random() * odds.reduce((a, b) => a + b, 0);
    for (let i = 0; i < odds.length; i++) if (odds[i] > 0 && (r -= odds[i]) <= 0) return WEATHERS[i];
    return byId.get('fair')!;
  }
}
