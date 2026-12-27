# City Explorer

Walk a neon city built entirely in code and discover all **12 landmarks** — fountain park, obelisk plaza, night market, three spires, the elevated Neon Line, a mural wall, a clock tower and more. Golden hour drifts over the district; toggle day / sunset / night any time.

No police. No chase. Just you and the city.

## Play

- **Walk** WASD / arrows · **Look** mouse (click to capture) · **Sprint** Shift · **Jump** Space · **Attack** F · **Camera** V toggles third-person (see your character) / first-person
- **Time of day** 1 / 2 / 3 · **Landmark list** Tab · **Mute** M · **Pause** Esc / P
- **Touch:** left-thumb joystick, drag to look, on-screen sprint/jump/attack buttons
- Follow the gold beacons, the objective pill and the minimap. Step into a gold ring to photograph the landmark.
- Finish the tour for your time; best tour is saved locally. Then keep exploring in free roam.

## Tech

- Three.js, everything procedural: canvas-generated facades (10 styles), asphalt, storefronts, neon signs, alpha-cut trees, extruded car bodies, PMREM environment reflections, soft shadows, fog, ACES tone mapping.
- "14 Words 3D" pass: instancing, procedural noise, Sobel normal maps (facades/ground/slabs), roughness maps (wet asphalt, glass vs wall), instanced contact AO + building-base AO skirts, leaf subsurface scattering, fountain flow mapping + caustics, Fresnel sky sheen on glass/puddles/water, volumetric sun shafts + mist at sunset, gentle bloom, ACES grade. True planar reflection is skipped (would re-render the whole city); water/puddles use Fresnel sky reflection instead. Heavy effects are quality-gated off on weak/software GPUs.
- Sculpted ninja player character: Numaan's sculpted/painted GLB (`ninja-rigged.glb`, 1.8 m, 17-bone rig) loaded by a small purpose-built GLB reader for the bundled non-module Three.js build; Idle/Walk/Run/Attack clips with crossfades and stride-matched playback (Walk at slow pace, Run at full city pace/sprint, jump = slowed cycle + lean, no Jump clip yet). If the GLB fails to load, the code-built moonlit ninja (lathe limbs, red scarf, katanas) remains as fallback. Third-person orbit camera pulls in around buildings; V or the 🥷 HUD button switches to first person (ninja hidden).
- Living city: civilian traffic that brakes for you, pedestrians, cycling traffic lights, an elevated train loop, fountain spray, blinking spire beacons.
- Synthesized WebAudio: city hum, footsteps, birdsong, camera shutter, discovery chimes, horns. No audio files.
- Quality scaling for weak/software GPUs; bloom is desktop-only with a black-frame auto-fallback. Overrides: `?quality=low`, `?quality=high`, `?bloom=1`, `?bloom=0`.

## Structure

```
index.html
css/styles.css
js/app.js        (city + game)
js/three.min.js
ninja-rigged.glb  (sculpted player)
```

Serve the folder with any static host.
