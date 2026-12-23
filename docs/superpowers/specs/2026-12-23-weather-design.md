# Weather

**Why:** the same place should look different every time you visit it.

## Goals
- 14 kinds: clear, partly cloudy, overcast, fog; drizzle, rain, shower, monsoon, sun shower (with a
  rainbow); thunderstorm, hail; sleet, heavy snow, blizzard.
- "Auto" (default) changes every few minutes to something that fits the local climate. A weather
  picked by hand stays, anywhere. The pick is part of the shared link.
- Changes fade over about 20 seconds. Clouds, sunlight, shadows and fog change together.
- Lightning lights up the land; thunder follows with the speed of sound.
- Wet ground gets darker and shinier; snow settles and melts; drops ring on water; wind raises waves.
- Rain, wind and thunder are synthesized. Fewer birds fly in heavy weather.

## Non-goals
Real-time weather of the real Earth, seasons, volumetric clouds, floods.

## Approaches
1. **Particles around the camera, moved on the GPU (chosen):** real depth, almost no CPU work.
2. Screen overlay: cheapest, but flat.
3. Volumetric clouds and rain: best look, too slow on phones.

## Left to the builder
Numbers per weather, look of the drops, wording in the panel.
