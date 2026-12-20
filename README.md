# vista-gen

Fly through endless, procedurally generated landscapes in the browser — the feeling of
Minecraft with shaders + terrain-overhaul mods + a far-distance LOD renderer, but with smooth,
realistic terrain.

**Live:** https://4330cfheliochrome.github.io/vista-gen/

## Features

- **Infinite deterministic world** from a seed (same seed = same world on every machine).
- **11 biomes** blended smoothly by temperature and moisture: tundra, taiga, cold steppe,
  plains, forest, birch forest, swamp, savanna, jungle, desert (dunes), badlands (mesas with
  red rock strata). Plus oceans, beaches, rivers, mountain ranges and altitude snow.
- **Huge view distance** (12–64 km) via quadtree level-of-detail terrain: fine tiles near the
  camera, coarse tiles far away. Tiles are generated in Web Workers.
- **Shader look**: physical sky with clouds, day/night cycle, sunsets, stars, moonlight,
  cascaded sun shadows, image-based lighting captured from the sky, aerial-perspective fog
  that takes the sky's color, reflective animated water, ACES tone mapping, subtle bloom.
- **Vegetation**: instanced pines, snowy pines, oaks, birches, palms, acacias, cacti, bushes and
  boulders that sway in the wind; distant forests are drawn as a canopy tint.
- **Grass**: wind-blown grass tufts near the camera, colored by biome, fading out with distance.
- **Ground detail**: procedural bump relief on soil and rock, wet sand at the waterline and
  animated foam where waves meet the shore.
- **Free camera**, seed input, random seed, teleport, shareable links, screenshots.

## Controls

| Input | Action |
| --- | --- |
| Click view | Capture mouse (Esc releases). Dragging also looks around. |
| W A S D / arrows | Move |
| Space / E | Up |
| Q / Ctrl | Down |
| Shift | 6× speed |
| Mouse wheel | Change base speed |
| H | Hide / show UI |
| P | Screenshot |

URL hash stores the view: `#seed=vista&x=…&y=…&z=…&yaw=…&pitch=…&t=…` (use **Copy link**).

## Run locally

Requires Node.js 20+.

```bash
npm install
```

```bash
npm run dev
```

Open the printed `http://localhost:5173` URL. Other scripts:

- `npm run build` — type-check and build the static site into `dist/`.
- `npm run preview` — serve `dist/` locally.
- `npm run preview-map -- <seed> <sizeKm> <out.png>` — render a top-down biome map of a seed
  (for tuning the generator without a browser).

## Project layout

```
index.html                 UI markup (panel, info box)
src/main.ts                Renderer, post-processing, shadows, UI wiring, main loop
src/style.css              UI styles
src/world/noise.ts         Seeded PRNG, simplex fBm / ridged noise helpers
src/world/biomes.ts        Biome table (climate center, colors, vegetation, terrain shaping)
src/world/generator.ts     Height + climate function: continents, mountains, rivers, dunes, mesas
src/world/tileBuilder.ts   Builds one terrain tile mesh + vegetation instances
src/world/tile.worker.ts   Web Worker entry that runs tileBuilder off the main thread
src/world/workerPool.ts    Priority queue of tile jobs over several workers
src/render/terrain.ts      Quadtree LOD manager (which tiles exist, seamless swaps)
src/render/terrainMaterial.ts  Terrain shader: detail noise, rock, snow, strata, canopy tint
src/render/atmosphere.ts   Shared uniforms + shader patch that adds aerial-perspective fog
src/render/sky.ts          Sky, sun/moon light, stars, environment (IBL) capture
src/render/water.ts        Animated water surface
src/render/vegetation.ts   Procedural tree/rock models drawn with GPU instancing
src/render/grass.ts        Instanced grass tufts near the camera
src/controls/flyControls.ts  Free-flight camera
scripts/preview-map.ts     Top-down map renderer (Node)
public/favicon.svg         Site icon (copied as-is into the build by Vite)
.github/workflows/deploy.yml  Builds and deploys to GitHub Pages
```

### Notes on the tools used

- **Three.js** — WebGL 3D library. Built-in physically based materials are extended with
  `onBeforeCompile` shader patches instead of writing every shader from scratch.
- **Vite** — dev server and bundler. It also bundles the Web Worker
  (`new Worker(new URL('./tile.worker.ts', import.meta.url))`).
- **TypeScript** — `.ts` imports use explicit extensions so the same files run in Node
  (`scripts/preview-map.ts`) without a build step.
- **simplex-noise** — the only runtime dependency besides Three.js.
- **Web Workers** — background threads; terrain generation runs there so the frame rate stays
  smooth while new land streams in.

## Deployment (GitHub Pages)

`.github/workflows/deploy.yml` builds and publishes on every push to `main`.
One-time setup in the repository: **Settings → Pages → Build and deployment → Source:
GitHub Actions**.

## Changelog

- **v0.2** — Grass near the camera; procedural bump detail on ground and rock; wet sand and
  shoreline foam; softer mountain peaks; SVG favicon. Fixed: grass tufts were not drawn after
  their buffer grew (three.js caches the instance limit per geometry).
- **v0.1** — Initial version: seeded world generator with 11 biomes, rivers and mountains;
  quadtree LOD terrain streamed from Web Workers; sky with clouds, day/night cycle, stars;
  cascaded shadows; aerial-perspective fog; water; instanced vegetation; free camera; seed,
  share link, screenshot, teleport; GitHub Pages deployment.
