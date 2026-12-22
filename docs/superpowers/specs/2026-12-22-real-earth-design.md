# Real Earth mode - design

**Intent.** Fly over real places (like the Minecraft mod Tellus) with vista-gen's plants, water and
shaders, to enjoy the scenery. Approved choice: *untouched nature*, i.e. the vegetation that the
climate would grow without people.

**Goals.** Real elevation worldwide at 1:1 scale, streamed in the browser without a server or API
key; biomes from the real climate; sea and lakes in place; landmark list, coordinates, shareable
links; height scale 1-3x; the generated world stays as it is.

**Non-goals.** Buildings, roads, farmland, live weather, place-name search. No invented rivers or volcanoes.

**Approaches considered.**
1. *Stream elevation tiles directly in the tile workers* (chosen): worldwide, no server.
2. Pre-baked places shipped with the site: robust, but only a few places.
3. Real land cover (ESA WorldCover): closer to today's Earth, but its server blocks browsers (no
   CORS) and cities would be bare ground. Declined by the user.

**Data.**
- Elevation: AWS Open Data terrain tiles (Terrarium PNG, zoom 5-14; mostly 30 m sources).
- Climate: NASA POWER / MERRA-2 climatology, reduced to sea level, baked to `climate.png`.
- Land mask: Natural Earth 10 m, baked to `land.png` (0 sea, 1 within ~5 km of the coast, 2 inland).

**Rules.**
- A place is the origin of a local map in meters: x = east, z = south.
- Lakes and wide rivers are areas where the source is exactly flat; beds are carved by shore distance.
- The sea is everything at or below 0 m outside the inland mask. Inland ground is kept above 5 m,
  except in known depressions (Dead Sea, Death Valley...), where the whole map is raised by 500 m.
- Broken pixels in the source (down to -12000 m) are filtered out.
- Latitudes 60 S to 84 N: coarse Antarctic tiles hold the rock under the ice, not the surface.
- A failed tile falls back to a coarser one, a notice is shown, and it is fetched again later.
