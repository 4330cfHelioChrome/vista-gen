# vista-gen

Fly through endless, procedurally generated landscapes in the browser — the feeling of
Minecraft with shaders + terrain-overhaul mods + a far-distance LOD renderer, but with smooth,
realistic terrain.

**Live:** https://4330cfheliochrome.github.io/vista-gen/

## Features

### Terrain (inspired by JJThunder To The Max and Lithosphere)
- **Spline-shaped terrain** driven by three large noise fields, as in modern Minecraft world
  generation: *continentalness* (giant and smaller continents, archipelagos, deep oceans),
  *erosion* (picks the landform: extreme mountains, mountains, extreme hills, hills, flat
  plains) and *peaks & valleys*.
- **Long mountain ranges up to ~2000 m** that follow winding ridge "spines", shaped from ridged
  noise blended with smooth noise so peaks are cinematic rather than needle-like.
- **Gradual beaches**, and **steep sea cliffs** where ranges meet the coast.
- **Karst towers** (Ha Long Bay-style on coasts, buttes inland), **volcanoes** with craters (some
  form volcanic islands), **lakes with islands**, **rivers** that are rarer but carve valleys
  even through high ground (water above sea level), **dunes**, **mesas**, **swamp ponds**.
- **Large climate regions** (~50 km), so biomes are big and coherent.

### Biomes (inspired by Still Life)
- **20 climate biomes**, including transitional ones: ice plains, tundra, snowy taiga, taiga,
  old-growth taiga, cold steppe, mixed forest, meadow, plains, woodland, deciduous forest, birch
  forest, swamp, Mediterranean, shrubland, savanna, seasonal tropical forest, rainforest, desert,
  badlands. All are blended smoothly by temperature and moisture.
- **Altitude zones** on top: subalpine forest (stunted conifers) -> alpine meadow (flowers, no
  trees) -> stony peaks (scree) -> snow / glacier. Plus volcanic basalt and ash, limestone karst,
  beaches, stony shores, river and lake banks.
- **Dense, simple vegetation**: 15 tree/rock types (pine, spruce, snowy pine, oak, birch, willow,
  cypress, olive, acacia, palm, jungle giant, dead tree, cactus, bush, boulder), grass and
  flowers colored per biome.

### Level of detail (inspired by Voxy, Distant Horizons, DH SeedGen and Voxygen)
- **Quadtree LOD from 128 m to 32 km tiles**, view distance up to **128 km**.
- **Geomorphing (CDLOD)**: vertices slide onto the coarser level's surface before a swap, so
  LOD changes do not pop; old tiles stay until replacements are ready, so there are no holes.
- **Everything from the seed** (like SeedGen): distant tiles are computed directly, and far
  forests are **faked with low-poly tree impostors** beyond the range of real trees.
- **Background pre-generation** (like Voxygen): when workers are idle, tiles along the flight
  path are generated a few seconds ahead. **Recently seen tiles are cached** in memory.
- **Earth curvature**: distant terrain and the sea drop below the horizon like on a real globe.

### Shader look
- Physical sky with clouds, day/night cycle, sunsets, stars, moonlight, cascaded sun shadows,
  image-based lighting captured from the sky, aerial-perspective fog that takes the sky's
  color, reflective animated water (sea, lakes, rivers), shoreline foam, wet sand, procedural
  bump detail, ACES tone mapping, subtle bloom.

### App
- Free camera, seed input, random seed, teleport, shareable links, screenshots.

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
src/render/terrain.ts      Quadtree LOD manager: tile selection, swaps, cache, prefetch
src/render/terrainMaterial.ts  Terrain shader: detail noise, rock, snow, strata, canopy tint
src/render/atmosphere.ts   Shared uniforms + shader patch: fog, earth curvature
src/render/sky.ts          Sky, sun/moon light, stars, environment (IBL) capture
src/render/water.ts        Animated water surface
src/render/vegetation.ts   Procedural tree/rock models drawn with GPU instancing
src/render/impostors.ts    Low-poly distant tree impostors
src/render/grass.ts        Instanced grass tufts and flowers near the camera
src/controls/flyControls.ts  Free-flight camera
scripts/preview-map.ts     Top-down map renderer (Node)
public/favicon.svg         Site icon: a 'V' drawn as contour lines with a sun (copied as-is by Vite)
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

### Credits and references

The terrain, biome and LOD design takes inspiration from the public descriptions of these
Minecraft projects. No code or assets from them are used; everything here is written
independently for smooth (non-voxel) terrain:
[JJThunder To The Max](https://modrinth.com/project/jjthunder-to-the-max),
[Lithosphere](https://modrinth.com/project/lithosphere),
[Still Life](https://modrinth.com/project/still-life),
[Voxy](https://modrinth.com/project/voxy),
[Voxygen](https://modrinth.com/project/voxy-worldgen),
[Distant Horizons](https://modrinth.com/project/distanthorizons),
[Distant Horizons SeedGen](https://modrinth.com/project/distant-horizons-seedgen).

## Deployment (GitHub Pages)

`.github/workflows/deploy.yml` builds and publishes on every push to `main`.
One-time setup in the repository: **Settings → Pages → Build and deployment → Source:
GitHub Actions**.

## Changelog

- **v0.3** - New terrain generator (continentalness / erosion / peaks splines, mountain ranges
  up to ~2000 m, karst, volcanoes, lakes, rivers at altitude); 20 climate biomes with
  transitional ones and altitude zones; flowers; 6 new tree types; CDLOD geomorphing; 32 km
  root tiles and up to 128 km view distance; tile cache and predictive pre-generation; distant
  tree impostors; earth curvature; only nearby trees cast shadows; new favicon symbol.
- **v0.2** — Grass near the camera; procedural bump detail on ground and rock; wet sand and
  shoreline foam; softer mountain peaks; SVG favicon. Fixed: grass tufts were not drawn after
  their buffer grew (three.js caches the instance limit per geometry).
- **v0.1** — Initial version: seeded world generator with 11 biomes, rivers and mountains;
  quadtree LOD terrain streamed from Web Workers; sky with clouds, day/night cycle, stars;
  cascaded shadows; aerial-perspective fog; water; instanced vegetation; free camera; seed,
  share link, screenshot, teleport; GitHub Pages deployment.
