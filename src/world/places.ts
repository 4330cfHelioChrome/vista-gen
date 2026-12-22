/** A landmark and where to look at it from. */
export interface Place {
  name: string;
  /** The landmark: origin of the local map. */
  lat: number;
  lon: number;
  /** The camera stands this far (m) from it, in this compass direction (degrees, 0 = north). */
  dist: number;
  from: number;
  /** Camera height above the ground there (m). */
  up: number;
}

const p = (name: string, lat: number, lon: number, dist: number, from: number, up: number): Place => ({ name, lat, lon, dist, from, up });
export const PLACES: Place[] = [
  p('Mount Everest, Nepal / China', 27.988, 86.925, 11000, 225, 900),
  p('Matterhorn, Switzerland', 45.9764, 7.6586, 6500, 45, 500),
  p('Mont Blanc, France / Italy', 45.8326, 6.8652, 12000, 340, 700),
  p('Mount Fuji, Japan', 35.3606, 138.7274, 16000, 20, 500),
  p('Hallasan, Jeju, Korea', 33.3617, 126.5292, 15000, 180, 700),
  p('Seoraksan, Korea', 38.1191, 128.4656, 7000, 60, 500),
  p('Baekdusan / Cheonji Lake', 42.0063, 128.0556, 5500, 0, 900),
  p('Grand Canyon, USA', 36.0980, -112.0960, 4400, 190, 200),
  p('Yosemite Valley, USA', 37.7390, -119.5730, 7500, 262, 500),
  p('Death Valley, USA', 36.2300, -116.8500, 9000, 100, 500),
  p('Crater Lake, USA', 42.9410, -122.1090, 7000, 150, 700),
  p('Mount Rainier, USA', 46.8523, -121.7603, 14000, 200, 600),
  p('Denali, Alaska', 63.0692, -151.0070, 20000, 10, 1200),
  p('Torres del Paine, Chile', -50.9423, -73.0, 14000, 130, 400),
  p('Aconcagua, Argentina', -32.6532, -70.0109, 12000, 190, 900),
  p('Machu Picchu, Peru', -13.1631, -72.5450, 3500, 160, 500),
  p('Rio de Janeiro, Brazil', -22.9519, -43.2105, 7000, 110, 350),
  p('Kilimanjaro, Tanzania', -3.0674, 37.3556, 24000, 190, 900),
  p('Table Mountain, South Africa', -33.9628, 18.4098, 7500, 340, 350),
  p('Geirangerfjord, Norway', 62.1010, 7.0940, 6500, 100, 900),
  p('Santorini, Greece', 36.4040, 25.3960, 9000, 200, 500),
  p('Dead Sea', 31.5000, 35.4800, 14000, 270, 700),
  p('Guilin karst, China', 24.7780, 110.4970, 5000, 180, 350),
  p('Lake Baikal, Russia', 53.1500, 107.3500, 16000, 230, 800),
  p('Milford Sound, New Zealand', -44.6300, 167.9000, 6000, 320, 450),
  p('Uluru, Australia', -25.3444, 131.0369, 4000, 240, 150),
];
