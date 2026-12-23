import './style.css';
import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { World, makeSample } from './world/generator.ts';
import { EarthWorld, MAX_LAT, MIN_LAT, parsePlace, type EarthConfig, type TerrainSource } from './world/earth.ts';
import { PLACES, type Place } from './world/places.ts';
import { BIOMES, biomeWeights } from './world/biomes.ts';
import { Ecology, MAX_YEAR, START_YEAR, climateM, climateT, makeSite, makeState, stageName } from './world/ecology.ts';
import { hashSeed, smoothstep } from './world/noise.ts';
import type { Habitat } from './world/birdSpecies.ts';
import { Birds, FLOCKS } from './render/birds.ts';
import { Animals, HERDS, type AnimalWorld } from './render/animals.ts';
import { regionOf } from './world/animalSpecies.ts';
import { Soundscape } from './audio/soundscape.ts';
import { atmo } from './render/atmosphere.ts';
import { createTerrainMaterial } from './render/terrainMaterial.ts';
import { Terrain } from './render/terrain.ts';
import { Vegetation, FAR_SKIP } from './render/vegetation.ts';
import { Water } from './render/water.ts';
import { Grass } from './render/grass.ts';
import { Impostors } from './render/impostors.ts';
import { zones, type Zones } from './world/tileBuilder.ts';
import { Precipitation, DROPS } from './render/precipitation.ts';
import { WEATHERS, Weather, celsius, type Look } from './world/weather.ts';
import { SkySystem } from './render/sky.ts';
import { AutoResolution } from './render/autoResolution.ts';
import { WorldMap } from './ui/worldMap.ts';
import { FlyControls } from './controls/flyControls.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------------------------------------------------------------- renderer
const canvas = $<HTMLCanvasElement>('view');
/**
 * The view spans 0.5 m to 400 km. A reversed 32-bit float depth buffer covers that and lets the
 * GPU skip hidden pixels before shading them; a logarithmic one (for browsers without
 * EXT_clip_control) has to run the shader first.
 */
const context = canvas.getContext('webgl2', { alpha: true, depth: true, stencil: false, antialias: false, premultipliedAlpha: true, powerPreference: 'high-performance' });
const reversed = !!context?.getExtension('EXT_clip_control');
const renderer = new THREE.WebGLRenderer({ canvas, context: context ?? undefined, antialias: false, reversedDepthBuffer: reversed, logarithmicDepthBuffer: !reversed, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.environmentIntensity = 0.5;
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.5, 400000);

const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, resolveDepthBuffer: false });
if (reversed) target.depthTexture = new THREE.DepthTexture(1, 1, THREE.FloatType);
const composer = new EffectComposer(renderer, target);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.15, 0.5, 8.0);
// The glow is blurred anyway: half the resolution, a quarter of the pixels.
const sizeBloom = bloom.setSize.bind(bloom);
bloom.setSize = (w, h) => sizeBloom(w / 2, h / 2);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// ---------------------------------------------------------------- shadows
let csm: CSM | null = null;
/** CSM reads the view frustum from a standard projection, so it gets its own camera (the main one may use reversed depth). */
const shadowEye = new THREE.PerspectiveCamera();
shadowEye.matrixWorld = camera.matrixWorld;
function aimShadowEye(): void {
  shadowEye.fov = camera.fov; shadowEye.aspect = camera.aspect; shadowEye.near = camera.near; shadowEye.far = camera.far;
  shadowEye.updateProjectionMatrix();
}
const csmMaterials: THREE.Material[] = [];
const shadowViews: { dir: THREE.Vector3; pos: THREE.Vector3; age: number }[] = [];
const SHADOW_EVERY = [2, 4, 8, 12];
let shadowFrame = 0;
function makeCSM(quality: string): void {
  csm?.remove();
  csm?.dispose();
  const size = quality === 'high' ? 4096 : quality === 'low' ? 1024 : 2048;
  aimShadowEye();
  csm = new CSM({
    camera: shadowEye, parent: scene, cascades: quality === 'low' ? 2 : 4, maxFar: quality === 'low' ? 900 : 2200,
    mode: 'practical', shadowMapSize: size, lightDirection: new THREE.Vector3(-1, -1, -1).normalize(),
    lightNear: 1, lightFar: 9000, lightMargin: 2500, shadowBias: -0.0002,
  });
  csm.fade = true;
  csm.lights.forEach((l, i) => {
    l.shadow.normalBias = 0.6;
    l.shadow.autoUpdate = false;
    // Where this cascade starts (m, with room for the fade between two): plants whose shadow can't reach it are skipped.
    l.shadow.camera.userData.from = i ? csm!.maxFar * csm!.breaks[i - 1] * 0.8 : 0;
  });
  shadowViews.length = 0;
  for (const m of csmMaterials) { setupCSM(m); m.needsUpdate = true; }
}
/**
 * At most one shadow map is redrawn per frame, so the work is spread evenly: the nearest cascade
 * every other frame, and in between the one of the others that has waited longest compared with
 * how often it is due (sooner when the camera has turned or moved). A map stays correct while it
 * waits, only the swaying of the trees lags. A jump of the camera redraws all of them at once.
 */
const viewDir = new THREE.Vector3();
function scheduleShadows(): void {
  if (!csm) return;
  camera.getWorldDirection(viewDir);
  const redraw = (i: number) => {
    csm!.lights[i].shadow.needsUpdate = true;
    const last = shadowViews[i];
    last.dir.copy(viewDir); last.pos.copy(camera.position); last.age = 0;
  };
  let due = -1, most = 1;
  const nearest = shadowFrame++ % 2 === 0;
  csm.lights.forEach((_, i) => {
    const last = (shadowViews[i] ??= { dir: new THREE.Vector3(), pos: new THREE.Vector3(Infinity, 0, 0), age: 0 });
    last.age++;
    const turn = Math.acos(Math.min(1, last.dir.dot(viewDir))), way = last.pos.distanceTo(camera.position) / (csm!.maxFar * csm!.breaks[i]);
    if ((i === 0 && nearest) || turn > 0.25 || way > 0.2) { redraw(i); return; }
    if (nearest || i === 0) return;
    const need = last.age / SHADOW_EVERY[i] + turn / 0.03 + way / 0.02;
    if (need >= most) { most = need; due = i; }
  });
  if (due > 0) redraw(due);
}
/** Registers a material with CSM. Our own shader patch chains onto CSM's onBeforeCompile. */
function setupCSM(m: THREE.Material): void {
  if (!csmMaterials.includes(m)) csmMaterials.push(m);
  if (!csm) return;
  const ours = (m as THREE.Material & { _vgPatch?: typeof m.onBeforeCompile })._vgPatch;
  csm.setupMaterial(m);
  if (ours) {
    const csmHook = m.onBeforeCompile;
    m.onBeforeCompile = (s, r) => { csmHook.call(m, s, r); ours(s, r); };
  }
}
/** Remember a material's own patch so CSM can be rebuilt later without losing it. */
function remember(m: THREE.Material): void {
  (m as THREE.Material & { _vgPatch?: typeof m.onBeforeCompile })._vgPatch = m.onBeforeCompile;
}

// ---------------------------------------------------------------- world
const terrainMat = createTerrainMaterial();
remember(terrainMat);
const vegetation = new Vegetation(true, 0);
// Only the near ring casts shadows: drawing every tree into each shadow cascade costs more than the view itself.
const midVegetation = new Vegetation(false, 1, vegetation.material, undefined, 3);
const farVegetation = new Vegetation(false, 2, vegetation.material, (s) => !FAR_SKIP.has(s), 2);
remember(vegetation.material);
const water = new Water();
remember(water.material);
remember(water.inlandMaterial);
const grass = new Grass('grass');
const flowers = new Grass('flowers', grass.material);
remember(grass.material);
const impostors = new Impostors();
const birds = new Birds();
remember(birds.material);
remember(birds.nests.material);
const animals = new Animals();
animals.materials.forEach(remember);
const sound = new Soundscape();
birds.onCall = animals.onCall = (name, at) => sound.play(name, at);
makeCSM('medium');
setupCSM(terrainMat);
setupCSM(vegetation.material);
setupCSM(water.material);
setupCSM(water.inlandMaterial);
setupCSM(grass.material);
setupCSM(birds.material);
setupCSM(birds.nests.material);
animals.materials.forEach(setupCSM);

const terrain = new Terrain(terrainMat, water.inlandMaterial, { vegetation, midVegetation, farVegetation, grass, flowers, impostors });
scene.add(terrain.group, vegetation.group, midVegetation.group, farVegetation.group, grass.mesh, flowers.mesh, impostors.group, water.mesh, birds.group, animals.group);
// Near plants first: they hide a good part of the costly ground behind them.
vegetation.group.renderOrder = -2;
grass.mesh.renderOrder = flowers.mesh.renderOrder = -1;
const sky = new SkySystem(renderer, scene);
const controls = new FlyControls(camera, canvas);
const weather = new Weather();
const precipitation = new Precipitation();
scene.add(precipitation.group);
precipitation.onThunder = (d) => sound.thunder(d);

let world: TerrainSource = new World(0);
/** Set while a real place is shown. */
let earth: EarthWorld | null = null;
let ecology = new Ecology(0);
let worldVersion = 0;
const sample = makeSample();
let seedText = '';

// ---------------------------------------------------------------- URL state
function readHash(): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
}
function shareUrl(): string {
  const p = camera.position;
  const q = new URLSearchParams({
    ...(earth ? { earth: `${earth.cfg.lat},${earth.cfg.lon}`, hs: String(earth.cfg.exag) } : { seed: seedText }), x: p.x.toFixed(0), y: p.y.toFixed(0), z: p.z.toFixed(0),
    yaw: controls.yaw.toFixed(3), pitch: controls.pitch.toFixed(3), t: sky.time.toFixed(2), yr: year.toFixed(0),
    ...(weather.mode === 'auto' ? {} : { w: weather.mode }),
  });
  return `${location.origin}${location.pathname}#${q}`;
}

/** Find a scenic start: land a bit above sea level, looking toward the tallest terrain nearby. */
function findSpawn(startX = 0, startZ = 0): void {
  let bx = startX, bz = startZ;
  for (let r = 0, a = 0; r < 60000; r += 250, a += 2.399) {
    const x = startX + Math.cos(a) * r, z = startZ + Math.sin(a) * r;
    const h = world.height(x, z);
    if (h > 25 && h < 500) { bx = x; bz = z; break; }
  }
  camera.position.set(bx, world.height(bx, bz) + 90, bz);
  controls.yaw = highestAround(bx, bz);
  controls.pitch = -0.08;
}
/** Direction of the tallest terrain nearby. */
function highestAround(bx: number, bz: number): number {
  let best = -Infinity, yaw = 0;
  for (let i = 0; i < 24; i++) {
    const ang = (i / 24) * Math.PI * 2;
    let score = 0;
    for (const d of [1500, 3000, 6000, 9000]) score += world.height(bx - Math.sin(ang) * d, bz - Math.cos(ang) * d) / Math.sqrt(d);
    if (score > best) { best = score; yaw = ang; }
  }
  return yaw;
}

function setSeed(text: string, keepPosition = false): void {
  seedText = text.trim() || 'vista';
  $<HTMLInputElement>('seed').value = seedText;
  const s = hashSeed(seedText);
  world = new World(s);
  ecology = new Ecology(s);
  worldVersion++;
  earth = null; visit++; arriving = false;
  terrain.setWorld(s, null);
  birds.clear(); animals.clear();
  showWorldRows();
  if (!keepPosition) findSpawn();
  arrived = true;
}

// ---------------------------------------------------------------- real places
/** Set after a jump to another place: its weather is already there, without a fade. */
let arrived = true;
/** Counts world changes: a place that finishes loading after the user left it is ignored. */
let visit = 0;
let lastPlace: { lat: number; lon: number } = PLACES[0];
const EARTH_SEED = hashSeed('earth');
function showWorldRows(): void {
  $<HTMLSelectElement>('world').value = earth ? 'earth' : 'gen';
  $('earth-rows').hidden = !earth;
  $('credits').hidden = !earth;
  $('seed-row').hidden = !!earth;
}
/** The main thread needs heights too (camera collision, sea depth): fine near the camera, coarse farther out. */
async function loadAround(w: EarthWorld, x: number, z: number): Promise<boolean> {
  const ok = await Promise.all([w.prepare(x - 800, z - 800, 1600, 8), w.prepare(x - 7000, z - 7000, 14000, 60), w.prepare(x - 25000, z - 25000, 50000, 400)]);
  return ok.every(Boolean);
}
/** Show a real place. `keep` leaves the camera alone; a Place brings its own viewpoint. */
async function setEarth(at: { lat: number; lon: number } | Place, exag: number, keep = false): Promise<void> {
  const cfg: EarthConfig = { lat: at.lat, lon: at.lon, exag, base: new URL('earth/', document.baseURI).href };
  const w = new EarthWorld(EARTH_SEED, cfg, 96), mine = ++visit;
  world = earth = w;
  lastPlace = at;
  ecology = new Ecology(EARTH_SEED);
  worldVersion++;
  controls.velocity.set(0, 0, 0);
  if (!keep) camera.position.set(0, 1e4, 0);
  terrain.setWorld(EARTH_SEED, cfg);
  birds.clear(); animals.clear();
  showWorldRows();
  $<HTMLSelectElement>('place').value = String(PLACES.findIndex((p) => p.lat === at.lat && p.lon === at.lon));
  $<HTMLInputElement>('coords').value = `${at.lat}, ${at.lon}`;
  $<HTMLSelectElement>('exag').value = String(exag);
  let x = keep ? camera.position.x : 0, z = keep ? camera.position.z : 0;
  if (!keep && 'dist' in at) {
    const a = (at.from * Math.PI) / 180;
    x = Math.sin(a) * at.dist; z = -Math.cos(a) * at.dist;
  }
  if (!keep) { camera.position.set(x, 1e4, z); terrain.invalidate(); }
  loading = true; arriving = !keep;
  veil(true);
  const [complete] = await Promise.all([loadAround(w, x, z), loadAround(w, 0, 0)]);
  if (mine !== visit) return;
  loading = arriving = false;
  arrived = true;
  loadedAt.set(x, 0, z);
  retryAt = complete ? Infinity : performance.now() + 5000;
  worldVersion++;
  if (keep) return;
  if ('dist' in at) {
    camera.position.set(x, Math.max(w.height(x, z), w.lift * exag) + at.up, z);
    controls.yaw = Math.atan2(x, z);
    controls.pitch = Math.atan2(w.height(0, 0) - camera.position.y, at.dist) * 0.6 - 0.04;
  } else {
    camera.position.set(x, Math.max(w.height(x, z), w.lift * exag) + 250, z);
    controls.yaw = highestAround(x, z);
    controls.pitch = -0.12;
  }
  terrain.invalidate();
}
/** Keep the main thread's heights loaded while flying. */
let loading = false, arriving = false, warned = false;
const loadedAt = new THREE.Vector3();
/** When to ask again for heights that failed to load. */
let retryAt = Infinity;
/** Cover the view while a new place has gaps in its ground (at most 30 s). */
let veilUntil = 0;
function veil(on: boolean): void {
  veilUntil = on ? performance.now() + 30000 : 0;
  $('veil').classList.toggle('show', on);
}
function followEarth(): void {
  if (veilUntil && !arriving && (!earth || terrain.covered(12000) || performance.now() > veilUntil)) veil(false);
  if (!earth) return;
  const p = camera.position, w = earth, mine = visit;
  const again = performance.now() > retryAt;
  if (!loading && (again || Math.hypot(p.x - loadedAt.x, p.z - loadedAt.z) > 400)) {
    loading = true;
    const x = p.x, z = p.z, before = w.height(x, z);
    loadAround(w, x, z).then((ok) => {
      if (mine !== visit) return;
      loading = false;
      // The sea depth field is rebuilt only after a longer way (it is reset for a moment).
      loadedAt.set(x, 0, z);
      retryAt = ok ? Infinity : performance.now() + 5000;
      if (again && ok) { p.y += Math.max(0, w.height(x, z) - before); worldVersion++; } // the stand-in ground was too low
    });
  }
  const missing = terrain.missing > 0;
  if (missing && !warned) toast('Some elevation data could not be loaded. Trying again…', 5000);
  warned = missing;
}

// ---------------------------------------------------------------- UI
const timeInput = $<HTMLInputElement>('time');
const timeLabel = $('time-label');
const fmtTime = (t: number) => `${String(Math.floor(t)).padStart(2, '0')}:${String(Math.floor((t % 1) * 60)).padStart(2, '0')}`;

function toast(msg: string, ms = 1800): void {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout((toast as unknown as { t?: number }).t);
  (toast as unknown as { t?: number }).t = window.setTimeout(() => el.classList.remove('show'), ms);
}

{
  const list = $<HTMLSelectElement>('place');
  list.add(new Option('Custom coordinates', '-1'));
  PLACES.forEach((p, i) => list.add(new Option(p.name, String(i))));
  list.onchange = () => { const p = PLACES[Number(list.value)]; if (p) setEarth(p, exag()); else $<HTMLInputElement>('coords').focus(); };
}
const exag = () => Number($<HTMLSelectElement>('exag').value) || 1;
$<HTMLSelectElement>('world').onchange = (e) => {
  if ((e.target as HTMLSelectElement).value === 'earth') openMap();
  else setSeed(seedText);
};
/** Choose a real place on the world map. Closing it changes nothing. */
const worldMap = new WorldMap(new URL('earth/', document.baseURI).href, (at) => { setEarth(at, exag()); }, showWorldRows);
function openMap(): void {
  const p = camera.position;
  worldMap.open(earth ? { ...earth.geo(p.x, p.z), yaw: controls.yaw } : null);
}
$('open-map').onclick = openMap;
function goToCoords(): void {
  const at = parsePlace($<HTMLInputElement>('coords').value);
  if (at) setEarth(at, exag());
  else toast(`Enter latitude (${MIN_LAT} to ${MAX_LAT}), longitude (±180)`, 3500);
}
$('coords-go').onclick = goToCoords;
$<HTMLInputElement>('coords').onkeydown = (e) => { if (e.key === 'Enter') goToCoords(); };
$<HTMLSelectElement>('exag').onchange = () => {
  if (!earth) return;
  // Same spot, same height above the ground.
  const k = exag() / earth.cfg.exag, p = camera.position, g = world.height(p.x, p.z);
  p.y = g * k + (p.y - g);
  setEarth(lastPlace, exag(), true);
};
$('seed-go').onclick = () => setSeed($<HTMLInputElement>('seed').value);
$<HTMLInputElement>('seed').onkeydown = (e) => { if (e.key === 'Enter') setSeed((e.target as HTMLInputElement).value); };
$('seed-rand').onclick = () => setSeed(String(Math.floor(Math.random() * 1e9)));
timeInput.oninput = () => { sky.time = Number(timeInput.value); };
$<HTMLInputElement>('cycle').onchange = (e) => { sky.auto = (e.target as HTMLInputElement).checked; };
// Vegetation time: the slider jumps to a year, "Grow" lets the years run.
const yearInput = $<HTMLInputElement>('year');
let year = START_YEAR, growing = false;
function setYear(y: number): void {
  year = Math.min(MAX_YEAR, Math.max(0, Number.isFinite(y) ? y : START_YEAR));
  terrain.year = year;
  atmo.uYear.value = year;
}
function setGrowing(on: boolean): void {
  if (on && year >= MAX_YEAR) setYear(0);
  growing = terrain.playing = on;
  terrain.speed = Number($<HTMLSelectElement>('grow-speed').value);
  $('grow').textContent = on ? '⏸ Pause' : '▶ Grow';
}
yearInput.oninput = () => setYear(Number(yearInput.value));
$('grow-speed').onchange = () => setGrowing(growing);
$('grow').onclick = () => setGrowing(!growing);

$<HTMLSelectElement>('view-dist').onchange = (e) => {
  terrain.viewDistance = Number((e.target as HTMLSelectElement).value);
  terrain.invalidate();
};
/** Pixel ratio of the quality preset; the adaptive resolution scales it down when needed. */
let maxRatio = 1.5;
const autoRes = new AutoResolution();
function pixelRatio(scale = autoRes.scale): void {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxRatio) * scale);
  composer.setPixelRatio(renderer.getPixelRatio());
}
$<HTMLInputElement>('auto-res').onchange = (e) => { autoRes.on = (e.target as HTMLInputElement).checked; autoRes.reset(); pixelRatio(); };
function applyQuality(q: string): void {
  terrain.splitK = q === 'high' ? 2.2 : q === 'low' ? 1.2 : 1.6;
  terrain.shadowMaxSize = q === 'high' ? 1024 : q === 'low' ? 256 : 512;
  terrain.detailRange = q === 'high' ? 260 : q === 'low' ? 100 : 140;
  terrain.midRange = q === 'high' ? 600 : q === 'low' ? 260 : 360;
  maxRatio = q === 'high' ? 2 : q === 'low' ? 1 : 1.5;
  const samples = q === 'low' ? 2 : 4;
  for (const t of [composer.renderTarget1, composer.renderTarget2]) if (t.samples !== samples) { t.samples = samples; t.dispose(); }
  autoRes.reset();
  resize();
  makeCSM(q);
  birds.maxFlocks = FLOCKS[q] ?? FLOCKS.medium;
  animals.maxHerds = HERDS[q] ?? HERDS.medium;
  precipitation.count = DROPS[q] ?? DROPS.medium;
  terrain.invalidate();
}
$<HTMLSelectElement>('quality').onchange = (e) => applyQuality((e.target as HTMLSelectElement).value);
$<HTMLInputElement>('birds').onchange = (e) => { birds.enabled = (e.target as HTMLInputElement).checked; };
$<HTMLInputElement>('animals').onchange = (e) => { animals.enabled = (e.target as HTMLInputElement).checked; };
const volume = $<HTMLInputElement>('volume');
let loudness = 0.6; // before muting
volume.oninput = () => { sound.volume = Number(volume.value); if (sound.volume) loudness = sound.volume; };
function mute(): void { sound.volume = sound.volume ? 0 : loudness; volume.value = String(sound.volume); toast(sound.volume ? 'Sound on' : 'Sound off'); }
const clouds = $<HTMLInputElement>('clouds');
/** Cloud cover chosen with the slider; the next change of weather takes over again. */
let ownClouds: { cover: number; kind: string } | null = null;
clouds.oninput = () => { ownClouds = { cover: Number(clouds.value), kind: weather.kind.id }; };
const weatherList = $<HTMLSelectElement>('weather');
for (const w of WEATHERS) weatherList.add(new Option(w.name, w.id));
weatherList.onchange = () => { ownClouds = null; weather.set(weatherList.value, ...climateHere()); };
$('share').onclick = async () => {
  const url = shareUrl();
  history.replaceState(null, '', url);
  try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { toast('Link is in the address bar'); }
};
$('teleport').onclick = () => {
  if (earth) {
    const others = PLACES.filter((p) => p !== lastPlace);
    setEarth(others[Math.floor(Math.random() * others.length)], exag());
    return;
  }
  const a = Math.random() * Math.PI * 2, d = 15000 + Math.random() * 40000;
  findSpawn(camera.position.x + Math.cos(a) * d, camera.position.z + Math.sin(a) * d);
  controls.velocity.set(0, 0, 0);
  arrived = true;
};
function screenshot(): void {
  const scaled = autoRes.scale < 1;
  if (scaled) pixelRatio(1); // always in full resolution
  composer.render();
  canvas.toBlob((b) => {
    if (!b) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = `vista-${earth ? 'earth' : seedText}-${Date.now()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  if (scaled) { pixelRatio(); composer.render(); }
  toast('Screenshot saved');
}
$('shot').onclick = screenshot;
$('toggle-panel').onclick = () => $('panel').classList.toggle('collapsed');
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  if (e.code === 'KeyH') $('ui').classList.toggle('hidden');
  if (e.code === 'KeyP') screenshot();
  if (e.code === 'KeyG') setGrowing(!growing);
  if (e.code === 'KeyM') mute();
});

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  pixelRatio();
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  aimShadowEye();
  csm?.updateFrustums();
}
window.addEventListener('resize', resize);

// ---------------------------------------------------------------- start
{
  const h = readHash();
  setYear(Number(h.yr ?? START_YEAR));
  const at = h.earth ? parsePlace(h.earth) : null;
  if (at) seedText = 'vista';
  else setSeed(h.seed ?? 'vista', 'x' in h);
  if ('x' in h) {
    camera.position.set(Number(h.x), Number(h.y), Number(h.z));
    controls.yaw = Number(h.yaw ?? 0);
    controls.pitch = Number(h.pitch ?? 0);
  }
  if (at) {
    const known = PLACES.find((p) => p.lat === at.lat && p.lon === at.lon);
    setEarth(known ?? at, Math.min(3, Math.max(1, Number(h.hs) || 1)), 'x' in h);
  }
  if (h.w) weatherList.value = weather.set(h.w, 10, 0.5);
  if (h.t) sky.time = Number(h.t);
  timeInput.value = String(sky.time);
  resize();
}

// ---------------------------------------------------------------- place names
const zone: Zones = { sub: 0, alp: 0, scree: 0, snow: 0 };
/** Name of the place under the camera: landforms and altitude zones override the climate biome. */
function describe(): string {
  const s = sample;
  if (s.water > s.h) return s.lake > 0.2 ? 'Lake' : s.river > 0.1 ? (Math.hypot(s.fx, s.fz) > 3 ? 'Rapids' : 'River') : 'Pond';
  if (s.h < 0) return s.h < -120 ? 'Deep ocean' : s.h < -25 ? 'Ocean' : s.karst > 0.2 ? 'Karst bay' : 'Shallows';
  if (s.volcano > 0.85) return 'Volcano crater';
  if (s.volcano > 0.2) return 'Volcano';
  if (s.karst > 0.5) return 'Karst towers';
  const st = localState;
  zones(st.t, s.h, zone, !!earth);
  if (zone.snow > 0.5) return s.mountain > 0.3 ? 'Snowy peaks' : 'Glacier';
  if (zone.scree > 0.5) return 'Stony peaks';
  if (zone.alp > 0.5) return 'Alpine meadow';
  if (zone.sub > 0.5) return 'Subalpine forest';
  if (s.h < 4) return s.t < 0.25 ? 'Stony shore' : 'Beach';
  if (s.river > 0.1) return 'River valley';
  return BIOMES[biomeWeights(st.t, st.m, site.v, weights, true)].name;
}
const site = makeSite(), localState = makeState(), firstState = makeState(), weights = new Float32Array(BIOMES.length);
/** Succession at the camera: what the plants have made of this place since year 0. */
function succession(): string {
  const s = sample;
  if (s.h < 1.5 || s.water > s.h) return '';
  const now = biomeWeights(localState.t, localState.m, site.v, weights, true);
  ecology.state(site, 0, firstState);
  const first = biomeWeights(firstState.t, firstState.m, site.v, weights, true);
  return stageName(localState) + (first !== now ? ` · was ${BIOMES[first].name}` : '');
}
/** Climate drift in rough real units, for the info panel. */
function climateLabel(): string {
  const dt = climateT(year) * 45, dm = climateM(year) * 100;
  const sign = (v: number, d: number) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(d);
  return `climate ${sign(dt, 1)} °C, ${sign(dm, 0)} % moisture`;
}

// ---------------------------------------------------------------- loop
const clock = new THREE.Timer();
let fps = 60, statTimer = 0;
/** Real elevation (without height scale and lift) in the info box. */
const meters = (y: number) => (earth ? y / earth.cfg.exag - earth.lift : y).toFixed(0);
function where(x: number, z: number): string {
  if (!earth) return `x ${x.toFixed(0)}  z ${z.toFixed(0)}`;
  const g = earth.geo(x, z);
  return `${Math.abs(g.lat).toFixed(4)}°${g.lat < 0 ? 'S' : 'N'} ${Math.abs(g.lon).toFixed(4)}°${g.lon < 0 ? 'W' : 'E'}`;
}
const groundAt = (x: number, z: number) => world.height(x, z);

// ---------------------------------------------------------------- birds and animals
const near = makeSample(), birdZone: Zones = { sub: 0, alp: 0, scree: 0, snow: 0 };
const wildWorld: AnimalWorld = {
  surface(x, z) { world.sample(x, z, near); return Math.max(near.h, near.water, 0); },
  depth(x, z) { world.sample(x, z, near); return Math.max(0, near.water - near.h, -near.h); },
  trees: (x, z, r) => terrain.trees(x, z, r),
  year: () => year,
  time: () => atmo.uTime.value,
  where(x, z) { if (!earth) return null; const g = earth.geo(x, z); return { lat: g.lat, region: regionOf(g.lat, g.lon) }; },
  habitat(x, z): Habitat {
    // Look around: water and relief within a few hundred meters.
    let wet = 0, fresh = 0, lo = Infinity, hi = -Infinity;
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4, d = i === 8 ? 0 : i % 2 ? 180 : 380; // the last one is the place itself
      world.sample(x + Math.cos(a) * d, z + Math.sin(a) * d, near);
      const lake = near.water > near.h;
      if (lake) fresh++; else if (near.h < 0) wet++;
      const h = Math.max(near.h, near.water, 0);
      lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    const s = near, sea = s.h < 0 && s.water <= s.h ? 1 : 0;
    zones(s.t, s.h, birdZone, !!earth);
    const high = birdZone.alp + birdZone.scree + birdZone.snow * 0.6;
    const k = earth ? earth.cfg.exag : 1;
    return {
      t: s.t, m: s.m, alt: Number(meters(s.h)), sea, coast: wet > 0 && wet < 9 ? 1 : 0, lake: Math.min(1, fresh / 3),
      mountain: Math.max(smoothstep(130, 330, (hi - lo) / k), high),
      trees: smoothstep(0.35, 0.6, s.m) * (1 - Math.min(1, high)) * (sea ? 0 : 1) * smoothstep(15, 90, year), night: atmo.uNight.value,
      life: smoothstep(3, 40, year),
    };
  },
};

// ---------------------------------------------------------------- weather
/** Temperature (deg C) and moisture at the camera's ground. Real climates already are those on site. */
function climateHere(): [number, number] { return [celsius(sample.t, earth ? 0 : sample.h), sample.m]; }
/** What the camera sees: the weather, changed by its height in the mist and the cloud slider. */
const seen: Look = { ...weather.now };
let mistBase = 0;
function updateWeather(dt: number, above: number): void {
  const p = camera.position, ground = Math.max(sample.h, sample.water, 0), w = weather.now;
  if (arrived && !arriving) { weather.settle(...climateHere()); mistBase = ground; arrived = false; }
  else weather.update(dt, ...climateHere());
  mistBase += (ground - mistBase) * Math.min(1, dt * 0.5);
  Object.assign(seen, w);
  if (ownClouds) { if (ownClouds.kind === weather.kind.id) seen.clouds = ownClouds.cover; else ownClouds = null; }
  // Inside the mist the sky is gray too; flying up out of it, it clears.
  const veiled = 1 - Math.exp((-4 * w.mist * Math.exp(-Math.max(0, p.y - mistBase) * w.thin)) / w.thin);
  seen.gray = Math.max(w.gray, veiled);
  seen.sun = w.sun * (1 - 0.7 * veiled * (1 - w.gray));
  atmo.uMist.value.set(w.mist, w.thin, mistBase);
  atmo.uWet.value = weather.wet; atmo.uSnowCover.value = weather.snow; atmo.uRain.value = w.rain; atmo.uWind.value = w.wind;
  sky.look = seen;
  // A closed cloud layer lights the land from all sides.
  scene.environmentIntensity = 0.5 + 0.35 * seen.gray;
  birds.activity = 1 - 0.85 * smoothstep(0.45, 1, w.rain + w.snow * 0.8 + w.hail + (w.wind - 1) * 0.12);
  precipitation.update(dt, camera, controls.velocity, w, above, sky.skyLight, wildWorld.surface);
  sky.flashLight = precipitation.flash;
  const near = Math.exp(-Math.max(0, above) / 350);
  sound.weather(w.rain * near, w.hail * near, Math.max(0, w.wind - 0.6) / 2.9, atmo.uTime.value);
}
weather.onBolt = () => precipitation.strike(camera.position, controls.yaw, groundAt);

function frame(): void {
  clock.update();
  const real = clock.getDelta(), dt = Math.min(real, 0.1);
  atmo.uTime.value += dt;
  controls.update(dt, groundAt);
  camera.updateMatrixWorld();

  const p = camera.position;
  world.sample(p.x, p.z, sample);
  if (growing) {
    setYear(year + Math.min(real, 0.5) * terrain.speed);
    if (year >= MAX_YEAR) setGrowing(false);
  }
  if (arriving) sample.h = p.y - 1000; // place still loading: pick tiles as if near the ground
  const above = p.y - Math.max(sample.h, 0);
  if (csm) terrain.light.copy(csm.lightDirection);
  terrain.update(camera, above, controls.velocity, dt);
  atmo.uSplitK.value = terrain.splitK;
  atmo.uFloraDist.value = terrain.floraDistance;
  followEarth();
  water.update(camera, groundAt, worldVersion);
  if (!arriving) {
    birds.update(dt, p, controls.velocity, wildWorld, atmo.uNight.value, controls.yaw);
    animals.update(dt, p, controls.velocity, wildWorld, controls.yaw);
  }
  sound.listen(p, camera.getWorldDirection(viewDir));
  updateWeather(dt, above);
  sky.update(dt, camera, scene, csm);
  csm?.update();
  scheduleShadows();

  if (!veilUntil && !worldMap.isOpen) {
    if (autoRes.frame(real * 1000)) pixelRatio();
    composer.render(); // while the view is covered, leave the machine to the tile workers
  }

  fps = fps * 0.95 + (1 / Math.max(dt, 1e-3)) * 0.05;
  statTimer += dt;
  if (statTimer > 0.25) {
    statTimer = 0;
    if (sky.auto) timeInput.value = String(sky.time);
    timeLabel.textContent = fmtTime(sky.time);
    $('weather-label').textContent = `${weather.kind.name} · ${climateHere()[0].toFixed(0)} °C`;
    if (document.activeElement !== clouds) clouds.value = String(seen.clouds);
    if (document.activeElement !== yearInput || growing) yearInput.value = String(year);
    $('year-label').textContent = `${year.toFixed(0)} · ${climateLabel()}`;
    ecology.site(p.x, p.z, sample.t, sample.m, sample.v, sample.valley, year, site);
    ecology.state(site, year, localState);
    $('biome').textContent = describe();
    $('succession').textContent = succession();
    $('stats').textContent =
      `alt ${meters(p.y)} m · ground ${meters(sample.h)} m\n` +
      `${where(p.x, p.z)} · speed ${controls.speed.toFixed(0)} m/s\n` +
      `${fps.toFixed(0)} fps · tiles ${terrain.tileCount}` + (terrain.loading ? ` (+${terrain.loading})` : '') +
      ` · cache ${terrain.cached}` + (autoRes.scale < 1 ? ` · ${Math.round(autoRes.scale * 100)} % resolution` : '') + '\n' +
      `trees ${vegetation.total + midVegetation.total + farVegetation.total} · far trees ${impostors.total} · grass ${grass.count} · flowers ${flowers.count}` +
      (birds.total ? `\n${birds.total} birds: ${birds.names}` : '') + (animals.total ? `\n${animals.total} animals: ${animals.names}` : '');
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Debug hook for automated screenshots.
Object.assign(window, { __vista: { camera, controls, sky, terrain, world: () => world, setSeed, setEarth, PLACES, setYear, setGrowing, atmo, renderer, scene, autoRes, bloom, grass, impostors, birds, animals, sound, wild: wildWorld, weather, precipitation, worldMap } });
