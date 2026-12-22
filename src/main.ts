import './style.css';
import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { World, makeSample } from './world/generator.ts';
import { BIOMES, biomeWeights } from './world/biomes.ts';
import { Ecology, MAX_YEAR, START_YEAR, climateM, climateT, makeSite, makeState, stageName } from './world/ecology.ts';
import { hashSeed } from './world/noise.ts';
import { atmo } from './render/atmosphere.ts';
import { createTerrainMaterial } from './render/terrainMaterial.ts';
import { Terrain } from './render/terrain.ts';
import { Vegetation, FAR_SKIP } from './render/vegetation.ts';
import { Water } from './render/water.ts';
import { Grass } from './render/grass.ts';
import { Impostors } from './render/impostors.ts';
import { zones, type Zones } from './world/tileBuilder.ts';
import { SkySystem } from './render/sky.ts';
import { FlyControls } from './controls/flyControls.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------------------------------------------------------------- renderer
const canvas = $<HTMLCanvasElement>('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.environmentIntensity = 0.5;
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.5, 400000);

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.15, 0.5, 8.0);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// ---------------------------------------------------------------- shadows
let csm: CSM | null = null;
const csmMaterials: THREE.Material[] = [];
function makeCSM(quality: string): void {
  csm?.remove();
  csm?.dispose();
  const size = quality === 'high' ? 4096 : quality === 'low' ? 1024 : 2048;
  csm = new CSM({
    camera, parent: scene, cascades: quality === 'low' ? 2 : 4, maxFar: quality === 'low' ? 900 : 2200,
    mode: 'practical', shadowMapSize: size, lightDirection: new THREE.Vector3(-1, -1, -1).normalize(),
    lightNear: 1, lightFar: 9000, lightMargin: 2500, shadowBias: -0.0002,
  });
  csm.fade = true;
  for (const l of csm.lights) l.shadow.normalBias = 0.6;
  for (const m of csmMaterials) { setupCSM(m); m.needsUpdate = true; }
}
/**
 * Shadow maps are redrawn only when needed: the nearest cascade every frame, farther ones
 * in turn every 2nd / 4th frame, or at once when the camera has turned or moved noticeably.
 */
const shadowViews: { dir: THREE.Vector3; pos: THREE.Vector3 }[] = [];
let shadowFrame = 0;
const viewDir = new THREE.Vector3();
function scheduleShadows(): void {
  if (!csm) return;
  shadowFrame++;
  camera.getWorldDirection(viewDir);
  csm.lights.forEach((l, i) => {
    const last = (shadowViews[i] ??= { dir: new THREE.Vector3(), pos: new THREE.Vector3(Infinity, 0, 0) });
    const every = i === 0 ? 1 : i === 1 ? 2 : 4;
    const reach = csm!.maxFar * csm!.breaks[i];
    l.shadow.autoUpdate = false;
    if (shadowFrame % every === (i === 3 ? 2 : 0) % every || last.dir.dot(viewDir) < 0.9995 || last.pos.distanceTo(camera.position) > reach * 0.02) {
      l.shadow.needsUpdate = true;
      last.dir.copy(viewDir); last.pos.copy(camera.position);
    }
  });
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
makeCSM('medium');
setupCSM(terrainMat);
setupCSM(vegetation.material);
setupCSM(water.material);
setupCSM(water.inlandMaterial);
setupCSM(grass.material);

const terrain = new Terrain(terrainMat, water.inlandMaterial, { vegetation, midVegetation, farVegetation, grass, flowers, impostors });
scene.add(terrain.group, vegetation.group, midVegetation.group, farVegetation.group, grass.mesh, flowers.mesh, impostors.group, water.mesh);
const sky = new SkySystem(renderer, scene);
const controls = new FlyControls(camera, canvas);

let world = new World(0);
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
    seed: seedText, x: p.x.toFixed(0), y: p.y.toFixed(0), z: p.z.toFixed(0),
    yaw: controls.yaw.toFixed(3), pitch: controls.pitch.toFixed(3), t: sky.time.toFixed(2), yr: year.toFixed(0),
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
  let best = -Infinity, yaw = 0;
  for (let i = 0; i < 24; i++) {
    const ang = (i / 24) * Math.PI * 2;
    let score = 0;
    for (const d of [1500, 3000, 6000, 9000]) score += world.height(bx - Math.sin(ang) * d, bz - Math.cos(ang) * d) / Math.sqrt(d);
    if (score > best) { best = score; yaw = ang; }
  }
  camera.position.set(bx, world.height(bx, bz) + 90, bz);
  controls.yaw = yaw;
  controls.pitch = -0.08;
}

function setSeed(text: string, keepPosition = false): void {
  seedText = text.trim() || 'vista';
  $<HTMLInputElement>('seed').value = seedText;
  const s = hashSeed(seedText);
  world = new World(s);
  ecology = new Ecology(s);
  worldVersion++;
  terrain.setSeed(s);
  if (!keepPosition) findSpawn();
}

// ---------------------------------------------------------------- UI
const timeInput = $<HTMLInputElement>('time');
const timeLabel = $('time-label');
const fmtTime = (t: number) => `${String(Math.floor(t)).padStart(2, '0')}:${String(Math.floor((t % 1) * 60)).padStart(2, '0')}`;

function toast(msg: string): void {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout((toast as unknown as { t?: number }).t);
  (toast as unknown as { t?: number }).t = window.setTimeout(() => el.classList.remove('show'), 1800);
}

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
function applyQuality(q: string): void {
  terrain.splitK = q === 'high' ? 2.2 : q === 'low' ? 1.2 : 1.6;
  terrain.shadowMaxSize = q === 'high' ? 1024 : q === 'low' ? 256 : 512;
  terrain.detailRange = q === 'high' ? 260 : q === 'low' ? 100 : 140;
  terrain.midRange = q === 'high' ? 600 : q === 'low' ? 260 : 360;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, q === 'high' ? 2 : q === 'low' ? 1 : 1.5));
  resize();
  makeCSM(q);
  terrain.invalidate();
}
$<HTMLSelectElement>('quality').onchange = (e) => applyQuality((e.target as HTMLSelectElement).value);
const clouds = $<HTMLInputElement>('clouds');
const skyU = (sky.sky.material as THREE.ShaderMaterial).uniforms;
clouds.value = String(skyU.cloudCoverage.value);
clouds.oninput = () => {
  const c = Number(clouds.value);
  skyU.cloudCoverage.value = c;
  skyU.cloudDensity.value = c < 0.02 ? 0 : 0.55;
};
$('share').onclick = async () => {
  const url = shareUrl();
  history.replaceState(null, '', url);
  try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { toast('Link is in the address bar'); }
};
$('teleport').onclick = () => {
  const a = Math.random() * Math.PI * 2, d = 15000 + Math.random() * 40000;
  findSpawn(camera.position.x + Math.cos(a) * d, camera.position.z + Math.sin(a) * d);
  controls.velocity.set(0, 0, 0);
};
function screenshot(): void {
  composer.render();
  canvas.toBlob((b) => {
    if (!b) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = `vista-${seedText}-${Date.now()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  toast('Screenshot saved');
}
$('shot').onclick = screenshot;
$('toggle-panel').onclick = () => $('panel').classList.toggle('collapsed');
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  if (e.code === 'KeyH') $('ui').classList.toggle('hidden');
  if (e.code === 'KeyP') screenshot();
  if (e.code === 'KeyG') setGrowing(!growing);
});

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  csm?.updateFrustums();
}
window.addEventListener('resize', resize);

// ---------------------------------------------------------------- start
{
  const h = readHash();
  setYear(Number(h.yr ?? START_YEAR));
  setSeed(h.seed ?? 'vista', 'x' in h);
  if ('x' in h) {
    camera.position.set(Number(h.x), Number(h.y), Number(h.z));
    controls.yaw = Number(h.yaw ?? 0);
    controls.pitch = Number(h.pitch ?? 0);
  }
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
  zones(st.t, s.h, zone);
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
const groundAt = (x: number, z: number) => world.height(x, z);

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
  const above = p.y - Math.max(sample.h, 0);
  terrain.update(camera, above, controls.velocity, dt);
  atmo.uSplitK.value = terrain.splitK;
  atmo.uFloraDist.value = terrain.floraDistance;
  water.update(camera, groundAt, worldVersion);
  sky.update(dt, camera, scene, csm);
  csm?.update();
  scheduleShadows();

  composer.render();

  fps = fps * 0.95 + (1 / Math.max(dt, 1e-3)) * 0.05;
  statTimer += dt;
  if (statTimer > 0.25) {
    statTimer = 0;
    if (sky.auto) timeInput.value = String(sky.time);
    timeLabel.textContent = fmtTime(sky.time);
    if (document.activeElement !== yearInput || growing) yearInput.value = String(year);
    $('year-label').textContent = `${year.toFixed(0)} · ${climateLabel()}`;
    ecology.site(p.x, p.z, sample.t, sample.m, sample.v, sample.valley, year, site);
    ecology.state(site, year, localState);
    $('biome').textContent = describe();
    $('succession').textContent = succession();
    $('stats').textContent =
      `alt ${p.y.toFixed(0)} m · ground ${sample.h.toFixed(0)} m\n` +
      `x ${p.x.toFixed(0)}  z ${p.z.toFixed(0)} · speed ${controls.speed.toFixed(0)} m/s\n` +
      `${fps.toFixed(0)} fps · tiles ${terrain.tileCount}` + (terrain.loading ? ` (+${terrain.loading})` : '') +
      ` · cache ${terrain.cached}\n` +
      `trees ${vegetation.total + midVegetation.total + farVegetation.total} · far trees ${impostors.total} · grass ${grass.count} · flowers ${flowers.count}`;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Debug hook for automated screenshots.
Object.assign(window, { __vista: { camera, controls, sky, terrain, world: () => world, setSeed, setYear, setGrowing, atmo, renderer, scene, bloom, grass, impostors } });
