# vista-gen

Fly through endless, procedurally generated landscapes in the browser — the feeling of
Minecraft with shaders + terrain-overhaul mods + a far-distance LOD renderer, but with smooth,
realistic terrain. It can also load **real places on Earth**.

**Live:** https://4330cfheliochrome.github.io/vista-gen/

## Features

### Real Earth (inspired by Tellus)
- **World: Real Earth** loads real terrain at 1:1 scale, for any place between 60 S and 84 N: pick one
  of 26 landmarks, or enter `latitude, longitude` or a map link containing `@lat,lon`. Teleport picks
  a random landmark. Height scale: 1x (true) to 3x.
- **World map**: choosing Real Earth opens a map of the world. Click or tap any place (or a yellow landmark
  dot), check its height and climate, then **Go here**. Drag, scroll or pinch to move and zoom; arrow keys,
  `+` / `-`, Space (choose the middle) and Enter work too. A blue arrow shows where you are. **Choose on
  the world map** in the panel opens it again. It is painted in the browser from the same elevation and
  climate data as the terrain, so it needs no map service or key.
- **Untouched nature**: no cities, roads or farmland. Real temperature and rain choose the biomes, so a
  place shows the vegetation that would grow there without people; the vegetation year, seed spread,
  fires and so on work as in generated worlds. The tree line follows the warmest month (10 C).
- **Water**: sea, lakes and wide rivers. The elevation data levels lakes to one exact height, so level
  areas become water, with a bed that deepens away from the shore. Narrow rivers and small ponds are
  missing. Land far below sea level (Dead Sea, Death Valley, Caspian...) is supported.
- **Data is streamed** straight from public storage: no server, no API key. The source is mostly 30 m
  data; finer relief is added as noise. If a download fails, coarser data stands in and the app tries again.
- Known limits: heights are only as good as the source (steep needles are smoothed; some flat valley
  floors may show up as a lake); climate cells are about 50 km wide; flying far north or south of the
  chosen place slowly distorts the scale (map projection) - pick a new place instead.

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
- **Cliffs** (karst, mesas, gorges) have a scree foot, a steep wall with ledges and a rounded top. Their
  rock is textured from three sides, with bedding layers and joints, so nothing is stretched, and the
  triangles follow the cliff edge instead of cutting it into saw teeth.
- **Bedrock bands** (taiga shield, highlands): long, broken ribs of bare rock with low steps; soil, trees
  and pools lie between them. **Playas**: dead level pans of clay and salt in dry basins. **Painted
  hills**: rounded, banded clay mounds. **River bluffs**: in dry country rivers run in stepped valleys
  with terracotta cliffs. **Flooded land**: sheets of shallow water full of islets.
- **Regional bedrock**: whole ranges are gray, red granite, pale limestone or dark schist. Pale sand
  lies at the foot of desert mountains; seagrass and coral patches cover warm shallows.
- **Large climate regions** (~50 km), so biomes are big and coherent.

### Biomes (inspired by Still Life)
- **85 biomes**, picked by temperature, moisture and a slow *variant* noise, so one climate
  region can hold different sub-biomes (Still Life-style regional variants):
  - *Polar*: ice sheet, polar desert, frozen tundra, lush tundra (red shrubs), wooded tundra,
    snowy taiga, frozen taiga, snowy birch grove, arctic wetlands.
  - *Boreal*: evergreen taiga, larch taiga (golden larches), pine taiga, muskeg, bog (red-brown
    peat and heather), cold steppe, aspen parkland, highland moor, cold desert, shrub steppe,
    taiga shield, alpine heath, scorched taiga (snags and fireweed), old-growth taiga, mire.
  - *Temperate*: spruce-fir forest, coniferous woodlands, birch forest, mixed wood forest,
    temperate forest, old-growth forest, autumn maple forest, temperate rainforest, redwood
    grove, montane meadow, flower fields, prairie (yellow grass), wooded prairie, lush plains,
    fen, temperate marsh, cherry grove, pine woods, warm temperate woodlands, humid subtropical
    woods, bayou (bald cypresses), swamp, pale hollow, floodplain, azalea woods, black pine
    highlands, sagebrush basin, pinelands.
  - *Mediterranean*: forest, shrubland, steppe, highlands.
  - *Tropical*: savanna, wooded savanna, baobab savanna, tropical dry forest, thorn forest,
    humid savanna, monsoon forest, bamboo forest, tropical rainforest, old-growth rainforest,
    jungle hills, mangrove swamp, mopane woodland, flooded savanna, tropical deciduous
    forest, flooded rainforest.
  - *Arid*: desert, dune sea, Joshua tree desert, yucca scrubland, salt flats, badlands, wooded
    badlands, red rock canyons, playa desert, painted desert, blooming desert, oasis, cactus
    savanna.
- **Every biome has its own look**: its own grass color, its own **foliage color** (the same
  oak is deep green in a rainforest, olive in dry woods, orange in an autumn forest), **ground
  patches** (podzol, coarse dirt, peat, moss, needle and leaf litter, red earth) and its own
  **mix of tree species**. All are blended smoothly; each biome also shapes the terrain (dunes,
  mesas, flat bogs, hills).
- **Altitude zones** on top: subalpine forest (stunted spruce and fir) -> alpine meadow (flowers,
  no trees) -> stony peaks (scree) -> snow / glacier. Plus volcanic basalt and ash, limestone
  karst, beaches, stony shores, river and lake banks.

- **Biomes interlock**: plants and colors use wider transition zones than the terrain shape, and
  two scales of local climate noise break borders into tongues and outlying groves. Valley
  floors are damper. Every plant draws its species at its own spot, so species mix across borders.

### Living vegetation (time)
- **Vegetation year** slider (0-3000) and a **Grow** button (key **G**) with 2 / 8 / 25 years per
  second. Year 0 is bare ground; the app starts in year 600 (mature vegetation).
- **Succession model** (`src/world/ecology.ts`), run in 20-year steps for every place: herbs build
  soil, light-loving pioneers (birch, aspen, pine, acacia) take the open land, shade-tolerant
  trees (beech, spruce, fir...) replace them.
- **Plants change the biome**: closing tree cover recycles rain and raises the local moisture,
  which selects the biome, e.g. a steppe grows into woodland. The climate also drifts slowly
  (about +-3 degrees C) and biomes, tree line and snow line follow with a lag.
- **Fires** (common in dry land, rare in wet land) burn patches; dead snags stand for some
  decades while the succession starts over there. Plants slowly colonize volcano flanks.
- **Every species lives differently** (`src/world/traits.ts`): shade tolerance, growth time, life
  span, seed dispersal radius, age at first seed, vigor (surviving the crowding of a young
  stand) and fire resistance. Examples:

  | Species | Seed radius | First seed | 2/3 height | Life span | Vigor | Survives fire |
  | --- | --- | --- | --- | --- | --- | --- |
  | Aspen | 650 m | 9 y | 14 y | 90 y | 0.40 | rarely |
  | Birch | 420 m | 10 y | 17 y | 110 y | 0.45 | rarely |
  | Scots pine | 160 m | 12 y | 30 y | 300 y | 0.65 | often |
  | Oak | 70 m | 30 y | 50 y | 500 y | 0.70 | often |
  | Beech | 35 m | 40 y | 60 y | 350 y | 0.70 | almost never |
  | Redwood | 60 m | 20 y | 70 y | 1500 y | 0.85 | mostly |

- **Seed travels**: each species starts from its own scattered mother trees and advances one
  dispersal radius per generation, so birch covers open land within decades while beech needs
  centuries. Burnt patches are reseeded from their unburnt edge.
- **Each plant has a life**: it sprouts, follows a Chapman-Richards height curve (fast pioneers,
  slow climax trees), dies of age or fire, topples and rots; its gap is seeded again. Trees have
  separate sapling, young and mature models (young trees keep a single leader and low branches).
- Growth runs in the vertex shader (shadows too); workers regrow tiles in the background, nearest
  first, reusing the stored terrain samples. All of it is a pure function of seed, position and
  year, so the same link always shows the same forest.

### Birds
- **17 kinds of birds** live where they fit, in generated worlds and on Real Earth. Temperature,
  moisture, altitude, relief, trees and nearby water decide who comes: golden eagles in the mountains;
  gulls and terns on coasts, albatrosses out at sea, pelicans on warm shores; geese, ducks, cranes and
  flamingos on wet land; vultures in dry heat; hawks, starlings, swallows, ravens and finches inland;
  macaws in jungles; owls at night, when the others roost.
- **Seven ways to fly**: circling in rising air with still wings, looping over the shore, skimming the
  waves, V formations, folding starling clouds, quick zigzags, and flapping from place to place. Birds
  lean into turns, beat their wings to climb, keep above ground and water, and avoid the camera.
- Each kind has its own low-poly model (wing shape, "finger" feathers, forked tail, long neck or legs,
  colors); wings bend at shoulder and wrist in the vertex shader. Birds are drawn larger than life,
  more so far away, to stay visible. The info box lists the kinds nearby; the **Birds** box turns them off.
- **Resting**: birds sit on the real crown of a tree and sway with it in the wind, stand on the ground, or
  float on water, then fly on. If the tree dies, they leave.
- **Nests**: twig nests with eggs or chicks stand in trees and on the ground, always in the same places
  for a seed. Parents sit on them and fly out and back; a nest vanishes when its tree dies.

### Wildlife
- **87 kinds of land and sea animals**, by climate, moisture, relief, trees and water:
  - ice and tundra: polar bears, reindeer, musk oxen, arctic foxes and hares, walruses, seals, penguins
  - mountains: ibex, chamois, mountain goats, bighorn sheep, yaks, snow leopards
  - forests: deer (four kinds), moose, boars, bears, wolves, lynxes, giant pandas, raccoons, badgers, beavers
  - grassland and steppe: bison, wild horses, saigas, pronghorns, coyotes, rheas, guanacos, giant anteaters
  - savanna: elephants, giraffes, zebras, wildebeest, buffalo, impalas, ostriches, lions, cheetahs, leopards, hyenas, warthogs
  - deserts: camels with one or two humps, oryx, onagers, fennec foxes, jackals
  - jungles and warm water: gorillas, orangutans, tigers, jaguars, tapirs, water buffalo, hippos, crocodiles, capybaras
  - Australia and New Zealand: kangaroos, emus, dingoes, wombats, cassowaries, kiwis (mostly at night)
  - sea: dolphins, orcas, belugas, narwhals, humpback, blue and sperm whales, white sharks, sea turtles
- **Real Earth** also checks the continent: kangaroos only in Australia, penguins only in the south, and so on.
- Herds graze, browse, wander between tree trunks and stay off cliffs and out of deep water. Shy ones run when
  you come close. Steps match the speed; kangaroos and hares hop, dolphins leap, whales breathe and dive.
- Bodies are built in code from real measures and moved in the vertex shader (legs, knees, neck, tail).
  Animals need plants: at vegetation year 0 there are none. The **Wildlife** box turns them off.

### Sound
- Every bird has its call, and wolves, elk, lions, elephants, whales and others have a voice. All calls are
  **synthesized in code** (`src/audio/calls.ts`, Web Audio); there are no recordings.
- Calls come from the direction of the animal, get quieter and duller with distance, arrive late (speed of
  sound), and echo a little. Browsers allow sound only after the first click or key press.

### Trees (procedural)
- **57 plant species grown by an algorithm** (`src/render/treeGen.ts`), not hand-made meshes:
  spruce, fir, Douglas fir, Scots pine, ponderosa pine, larch, redwood, cedar, cypress, bald
  cypress, snowy spruce, oak, old oak, beech, birch, aspen, maple, linden, willow, live oak,
  olive, cherry, acacia, baobab, palm, kapok, mahogany, mangrove, bamboo, Joshua tree, dead
  tree, bush, juniper, fern, reeds, heather, fallen log, cactus, boulder, yucca, dry bush,
  old spruce, slash pine, black pine, pale oak, banyan, Brazil nut, teak, pink trumpet tree, balsa,
  gumbo limbo, marula, mopane, thicket, sagebrush, azalea, water lilies.
  - Conifers: a wandering stem with whorls of drooping, jagged needle tiers.
  - Broadleaf trees: a trunk that forks or keeps a leader, branches in golden-angle order that
    bend under gravity and fork again, leaf clumps at the tips with crown-shaped shading.
  - Umbrella trees (acacia, kapok, Brazil nut, balsa, black pine...): a bare, often bent stem whose
    limbs run outward, turn up and each carry a separate flat crown.
  - Old trees have buttresses or root flares, dead branch stubs on bare stems and hanging lianas;
    banyans drop air roots; palms may have two or three stems; dead trees are forked snags, conifer
    poles, broken stumps or white birches.
  - Palms, bamboo, ferns, reeds, cacti and rocks have their own growth rules.
- **No two trees look the same**: 6 grown variants per species, and every placed tree has its
  own height, width, rotation, lean (downhill on slopes) and leaf tint.
- **Natural placement**: a stand-density noise forms groves and clearings; each species grows
  in clumps; trees are smaller at forest edges and near the tree line; undergrowth thickens at
  stand edges; reeds grow along wet banks, water lilies float on still water.
- **Three detail rings**: full models with shadows within ~140 m, lighter models without
  shadows up to ~360 m, then a trunk + crown solid shaped like the species (~20 triangles);
  beyond, distant forests are low-poly impostors that keep each species' crown color. The
  Quality setting scales these ranges (Low: 100 / 260 m, High: 260 / 600 m). Young
  trees use simpler models, plants too small to see are left out of the farther rings, and only
  tiles in view are uploaded.
- **Cheap streaming**: plant matrices are composed and plant models are grown in Web Workers;
  the main thread only copies blocks of memory (no stutter while flying or growing).

### Level of detail (inspired by Voxy, Distant Horizons, DH SeedGen and Voxygen)
- **Quadtree LOD from 128 m to 32 km tiles**, view distance up to **128 km**.
- **Geomorphing (CDLOD)**: vertices slide onto the coarser level's surface before a swap, so
  LOD changes do not pop; old tiles stay until replacements are ready, so there are no holes.
- **Everything from the seed** (like SeedGen): distant tiles are computed directly, and far
  forests are **faked with low-poly tree impostors** beyond the range of real trees.
- **Background pre-generation** (like Voxygen): when workers are idle, tiles along the flight
  path are generated a few seconds ahead. **Recently seen tiles are cached** in memory.
- **Earth curvature**: distant terrain and the sea drop below the horizon like on a real globe.

### Performance
- **Adaptive resolution** (on by default, in the panel): below about 48 fps the picture is drawn
  with fewer pixels (down to half) and gets sharp again when there is room. It notices when
  pixels are not the bottleneck and then keeps full resolution. Screenshots are always sharp.
- **Reversed float depth buffer**: hidden ground, trees and sky are skipped before they are shaded.
  Near plants are drawn first and the sky last. Browsers without `EXT_clip_control` (the WebGL
  extension this needs) use a logarithmic depth buffer as before.
- **Cheaper shaders**: noise values come from a small baked texture (one read instead of four
  hashes), bump normals from the exact slope of the noise (4 reads instead of 12), and each
  detail is computed only where it can be seen.
- **Shadows**: at most one shadow map is redrawn per frame. Outer cascades skip near trees whose
  shadows can't reach them, and trees outside the view are kept only if they shade something in it.
- **Memory**: ground vertices take half the space (8-bit colors, 16-bit normals), and all tiles
  without cliffs share one index buffer.

### Water (based on Photon Shaders)
- **Ocean waves**: a sum of Gerstner waves around a wind direction moves the sea surface
  (real geometry near the camera, analytic normals farther out), with wave groups and calmer /
  rougher regions. Waves shrink in shallow water, **surf** rolls onto beaches along the depth
  contours, and **foam** forms on breaking crests, in the surf and along the swash line.
- **Flowing rivers**: every river point has a current (direction from the river's course,
  downhill along the water level; faster on steep slopes). A two-phase **flow map** advects
  ripples and foam streaks downstream; rapids get white water.
- **Photon-based optics**: small ripples use Photon's `gerstner_wave` / `get_water_height`
  height field and normal influence; the water color uses Photon's absorption / scattering
  model (per-channel absorption, Henyey-Greenstein sun phase, multiple-scattering term).
  Underwater ground is darkened by the same absorption along the light path and gets animated
  caustics, so shallows turn turquoise and deep water dark blue. Lakes use a greener tint.

### Shader look
- Physical sky with clouds, day/night cycle, sunsets, stars, moonlight, cascaded sun shadows,
  image-based lighting captured from the sky, aerial-perspective fog that takes the sky's
  color, wet sand, procedural bump detail, ACES tone mapping, subtle bloom.

### Weather
- **14 kinds**: clear, partly cloudy, overcast, fog, drizzle, rain, shower, monsoon rain, sun shower
  (with a double rainbow opposite the sun), thunderstorm, hail, sleet, heavy snow, blizzard.
- **Auto** (default) picks what fits the temperature and moisture of the land below and changes every few
  minutes: deserts stay clear, jungles get monsoon rain, cold land gets snow. A weather picked in the
  panel stays, and is part of the shared link. There are no seasons and no live weather data.
- **Changes fade over 20 s**: clouds, light, shadows, mist and wind together. The cloud slider overrides
  the clouds until the weather changes.
- **Ground and water**: rain darkens the ground and fills puddles, snow settles on ground and plants and melts
  later, drops splash and draw rings on water, hailstones bounce and lie there for a while. Wind
  bends plants and raises the sea.
- **Lightning** lights up clouds and land; thunder follows at the speed of sound (3 s per km). Flashes are
  weak if the system asks for reduced motion.
- **Sound** of rain, wind, hail and thunder is synthesized. In heavy weather fewer birds fly.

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
| G | Start / pause vegetation growth |
| M | Sound on / off |
| H | Hide / show UI |
| P | Screenshot |

URL hash stores the view: `#seed=vista&x=…&y=…&z=…&yaw=…&pitch=…&t=…&yr=…&w=…` (`t` = hour, `yr` = vegetation year, `w` = weather, missing = auto) (use **Copy link**).
Real places use `#earth=lat,lon&hs=1&…` instead of `seed` (`hs` = height scale); `x` / `z` are meters east / south of that place.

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
- `npm test` — tests of the Real Earth data handling, the birds, the animals and their calls, the weather (Node's built-in test runner, offline).
- `npm run preview` — serve `dist/` locally.
- `npm run preview-map -- <seed> <sizeKm> <out.png> [year] [x] [z]` — render a top-down biome map of a seed
  (for tuning the generator without a browser).

## Project layout

```
index.html                 UI markup (panel, info box)
src/main.ts                Renderer, post-processing, shadows, UI wiring, main loop
src/style.css              UI styles
src/world/noise.ts         Seeded PRNG, simplex fBm / ridged noise helpers
src/world/biomes.ts        Biome table (climate center, grass / foliage / patch colors, species mix, terrain shaping)
src/world/species.ts       Plant species table (kind, leaf color, foliage tint, impostor shape)
src/world/generator.ts     Height + climate function: continents, mountains, rivers, dunes, mesas
src/world/weather.ts       Kinds of weather, their climates, fading, wet and snowy ground
src/world/birdSpecies.ts   Bird kinds: habitat, group size, flight style, shape and colors
src/world/animalSpecies.ts Animal kinds: habitat, continents, herd size, gait, body measures and colors
src/render/birds.ts        Bird models, wing animation, flight and resting
src/render/perches.ts      Places to sit: tree tops that sway with the wind
src/render/nests.ts        Nests with eggs and chicks
src/render/animalModel.ts  Builds animal bodies from their measures
src/render/animals.ts      Herd behavior, walking animation, coat patterns, whale spray
src/audio/calls.ts         Recipes for all animal calls and the synthesizer
src/audio/soundscape.ts    Plays calls in 3D: direction, distance, delay, echo; weather loops
src/audio/weatherSounds.ts Synthesizes noise, hail and thunder
src/world/earth.ts         Real terrain: elevation tiles, climate -> biome axes, sea and lakes
src/world/mapView.ts       World map math: projection, zoom, tiles, colors
src/ui/worldMap.ts         World map window: painting, names, input, choosing a place
src/world/places.ts        Landmark list with viewpoints
src/world/png.ts           Small PNG reader with exact values (heights are stored as colors)
src/world/traits.ts        Life traits per species: seed radius, growth, life span, vigor, fire resistance
src/world/ecology.ts       Succession model: soil, light, moisture feedback, climate drift, fires, plant lives
src/world/tileBuilder.ts   Builds one terrain tile mesh + vegetation instances
src/world/tile.worker.ts   Web Worker entry that runs tileBuilder off the main thread
src/world/workerPool.ts    Priority queue of tile jobs over several workers
src/render/terrain.ts      Quadtree LOD manager: tile selection, swaps, cache, prefetch
src/render/terrainMaterial.ts  Terrain shader: detail noise, rock, snow, strata, canopy tint
src/render/atmosphere.ts   Shared uniforms + shader patch: fog, earth curvature, noise texture
src/render/autoResolution.ts  Adaptive resolution: picks the render scale from frame times
src/render/sky.ts          Sky, sun/moon light, stars, environment (IBL) capture
src/render/precipitation.ts  Rain, snow, hail, splashes, lightning bolts
src/render/water.ts        Sea waves, river flow, water optics (Photon-based), seabed depth field
src/render/treeGen.ts      Procedural plant generator (skeleton growth, foliage, bark)
src/render/model.worker.ts Web Worker entry that runs treeGen off the main thread
src/render/vegetation.ts   Draws the plants with GPU instancing (per-tree size, lean, leaf tint)
src/render/impostors.ts    Low-poly distant tree impostors
src/render/grass.ts        Instanced grass tufts and flowers near the camera
src/controls/flyControls.ts  Free-flight camera
scripts/preview-map.ts     Top-down map renderer (Node)
scripts/bake-earth.py      Makes the two maps in public/earth/ (Python; only needed to update them)
scripts/bake-map.py        Makes names.json (Python; only needed to update it)
public/earth/names.json    Country and city names and borders for the world map
public/earth/climate.png   World map of temperature and rain
public/earth/land.png      World map of sea / coast / inland
tests/earth.test.ts        Tests for Real Earth
tests/map.test.ts          Tests for the world map
tests/birds.test.ts        Tests for bird habitats, models, flight, perching and nests
tests/animals.test.ts      Tests for animal habitats, models, movement and all calls
tests/landscape.test.ts    Tests for plant models, traits, biomes, playas, rivers and water plants
tests/performance.test.ts  Tests for the adaptive resolution and the compact tile format
tests/weather.test.ts      Tests for climates, fading, lightning and thunder
docs/superpowers/          Designs and plans of Real Earth and the weather
public/favicon.svg         Site icon: a 'V' drawn as contour lines with a sun (copied as-is by Vite)
.github/workflows/deploy.yml  Builds and deploys to GitHub Pages
licenses/PHOTON_LICENSE.txt  License of Photon Shaders (water code adapted from it)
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

### Data sources (Real Earth)

- **Elevation**: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen / Tilezen Joerd) on
  AWS Open Data, built from SRTM, GMTED2010, NED / 3DEP, ETOPO1, EU-DEM, ArcticDEM, LINZ and others:
  [full attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
- **Climate**: NASA POWER project (MERRA-2 climatology), NASA Langley Research Center.
- **Coastlines, names and borders**: [Natural Earth](https://www.naturalearthdata.com/) (public domain).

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
[Distant Horizons SeedGen](https://modrinth.com/project/distant-horizons-seedgen),
[Tellus](https://modrinth.com/mod/tellus) (the idea of Real Earth mode).

The water shading adapts portions of
[Photon Shaders](https://github.com/sixthsurge/photon) by SixthSurge (ripple height field and
normals from `include/surface/water_normal.glsl`, the water absorption / scattering model and
constants from `include/fog/simple_fog.glsl` and `settings.glsl`), ported from GLSL for
Minecraft to WebGL. Photon's license is included in
[`licenses/PHOTON_LICENSE.txt`](licenses/PHOTON_LICENSE.txt). Complementary and Bliss shaders
were looked at for reference only; no code from them is used. For the v0.5 biomes, the
Still Life datapack was studied for its design (which biomes exist, how they differ in grass /
foliage color, ground patches and tree mixes); none of its files or code are used, and all
values and the tree generator are our own.

## Deployment (GitHub Pages)

`.github/workflows/deploy.yml` builds and publishes on every push to `main`.
One-time setup in the repository: **Settings → Pages → Build and deployment → Source:
GitHub Actions**.

## Changelog

- **v0.16** - World map to choose any place on Earth by click or tap.
- **v0.15** - Weather: 14 kinds that follow the climate or are picked by hand, with rain, snow, hail, fog, lightning, rainbow, wet and snowy ground, wind and synthesized sounds.
- **v0.14** - Natural cliffs: neighboring karst towers no longer meet in sheer breaks, walls get scree, ledges and rounded tops, mountain gorges slope down to the river, rock is textured from the side with layers and joints, no more saw-tooth edges. The shape of karst and river valleys changes for every seed.
- **v0.13** - Optimization: adaptive resolution, reversed depth buffer, baked shader noise, one shadow map per frame, half the ground memory, about 15 % faster tile building. In a software renderer (no GPU at hand) frames took roughly 40-55 % less time in eight test scenes; the look is unchanged.
- **v0.12** - Trees and landforms studied from Still Life: 16 more plants, umbrella crowns, buttresses, lianas and snags; 22 more biomes (85); bedrock bands, playas, painted hills, river bluffs, flooded land; regional rock colors. Fixed: streaks and blocks on the ground far from the origin.
- **v0.11** - 50 more kinds of animals (87 in all), with new bodies (running birds, turtles, sharks, tortoises), coats and voices; more herds at a time.
- **v0.10** - Wildlife: 37 kinds of animals by habitat and continent; bird and animal calls (synthesized); birds perch on trees, rest and nest.
- **v0.9** - Birds: 17 kinds that live in fitting habitats and fly in their own ways.
- **v0.8** - Real Earth: real terrain, climate, sea and lakes for places worldwide, with landmarks,
  coordinates, height scale and shareable links.
- **v0.7** - Species traits: seed dispersal radius, growth, life span, vigor, fire resistance; species
  spread from mother trees and burn edges. Performance, above all in young forests: about half
  the triangles, plant models built in a worker (they froze the page for up to 0.3 s),
  view culling and size limits per detail ring, far shadow maps redrawn less often.
- **v0.6** - Time: vegetation grows, competes, burns and spreads over 3000 years, and biomes change
  with it (year slider, Grow button). Sapling / young / mature tree models. Softer, interlocking
  biome borders. Volcanoes: removed the zigzag "lightning" gullies; rivers, lakes and karst
  towers no longer cut through the cone.
- **v0.5.2** - Removed the lavender hills biome. Volcano summits no longer show a star pattern
  (the flank gullies now fade out before the top).
- **v0.5.1** - Fixed rivers floating above their channel: the water level now stays below the
  local banks (also where a river crosses a slope or reaches the coast). Performance: tree
  matrices built in the workers, only nearby trees and terrain cast shadows, fewer draw calls
  for mid / far trees, Quality scales tree detail ranges.
- **v0.5** - Biomes rebuilt after studying Still Life: 64 biomes, each with its own grass and
  foliage colors, ground patches and tree species mix. Trees are now grown procedurally (41
  species, 6 variants each) with per-tree height, width, lean and leaf tint, placed naturally
  in groves, clearings and species clumps. Near / mid / far detail rings; impostors colored per
  species and biome.
- **v0.4** - Ocean waves (Gerstner swell, surf, crest and shore foam) and flowing rivers
  (currents from the generator, flow-map ripples and foam streaks); water optics, ripples and
  underwater absorption based on Photon Shaders, with caustics; 44 biomes (24 new, with a
  variant axis for sub-biomes); 13 new plant types; colored distant impostors. Fixed: the sun
  disc flooded the bloom at sunset; snow was drawn on the sea floor.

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
