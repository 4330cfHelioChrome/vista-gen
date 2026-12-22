# Real Earth Implementation Plan

**Goal:** Load real terrain anywhere on Earth into vista-gen.
**Architecture:** `EarthWorld` has the same `sample` / `height` as `World`; tile workers await its
data before building a tile, the main thread reads whatever is loaded.
**Tech Stack:** TypeScript, Three.js, Web Workers, no new dependency.
**Spec:** `docs/superpowers/specs/2026-12-22-real-earth-design.md`

**Review focus:** network loss, broken source pixels, antimeridian, land below sea level, bad coordinate input.

- [x] 1. `scripts/bake-earth.py` -> `public/earth/climate.png`, `land.png`.
- [x] 2. `src/world/png.ts`: `decodePng(bytes): Promise<Png>` (exact values in browser, worker and Node).
- [x] 3. `src/world/earth.ts`: projection, `climateAxes`, `cleanTile`, `EarthWorld` (`prepare`, `sample`, `height`); `tests/earth.test.ts`.
- [x] 4. `tileBuilder.ts`, `tile.worker.ts`, `workerPool.ts`: `TileRequest.earth`, async preparation, several downloads per worker.
- [x] 5. `terrain.ts`: `setWorld(seed, earth)`, retry of tiles with missing data.
- [x] 6. `places.ts`, `index.html`, `main.ts`, `style.css`: world selector, places, coordinates, height scale, link, credits.
- [x] 7. Screenshots of several places, generated world unchanged, README, deploy.
