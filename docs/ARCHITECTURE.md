# Architecture Overview

## 1. Rendering & Post-Processing Pipeline

Initialized in [src/main.ts](../src/main.ts):

- **Renderer:** `THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true })`
  - Pixel ratio clamped to `Math.min(window.devicePixelRatio, 2)`
  - `THREE.ACESFilmicToneMapping` (`toneMappingExposure = 0.96`), `THREE.SRGBColorSpace`
- **Planar Mirror Reflection Pre-Pass:** `water.updateReflection(renderer, scene, camera)` renders a mirrored virtual camera into a `HalfFloatType` `WebGLRenderTarget` (`src/scene/water.ts`) before each main frame.
- **HDR Composer Chain:**
  1. `composerTarget`: `THREE.WebGLRenderTarget` with `THREE.HalfFloatType` and `samples: 4` MSAA
  2. `RenderPass(scene, camera)`
  3. `UnrealBloomPass` (`strength = 0.30`, `radius = 0.68`, `threshold = 1.04`)
  4. `ShaderPass(CINEMATIC_GRADE_SHADER)`: sprint-modulated peripheral chromatic micro-dispersion (`uSprintAmount`), anti-solar prism flare & bokeh ghosts (`uSunVis`), gentle S-curve filmic contrast, cool navy shadow tint, vignette, and fine frame grain
  (No separate `OutputPass`: exact Three.js 0.187 ACES filmic tone mapping + linear→sRGB is folded into `CINEMATIC_GRADE_SHADER` with `gradePass.material.toneMapped = false`, saving one full-res pass. Renderer uses `antialias: false`; MSAA comes from `composerTarget.samples = 4`.)

---

## 2. Scene Subsystems (`src/scene/`)

| Module | Responsibility | Key Details & Constants |
| :--- | :--- | :--- |
| `config.ts` | Global constants, islet layout & terrain math | `WATER_Y = 0.0`, `SUN_DIR`, `PALETTE`, `CAMERA_PRESETS`, `SATELLITE_ISLETS` (`14` islets across `6` `IsletTheme` values), `BIOLUM_GLOW_SPOTS`, `getMainIsletHeight`, `getSatelliteIsletHeight`, `getTerrainHeight` |
| `textures.ts` | Procedural basalt PBR maps | Generates seamless `1024×1024` `normalMap` and RGBA `detailMap` (`R`: grain, `G`: roughness, `B`: crevice AO, `A`: edge wear) via `createBasaltPBRTextures` |
| `sky.ts` | Sky dome, aurora & meteors | Exports `SKY_HORIZON_GLSL` (`computeHorizonColor`). Uses geodesic `IcosahedronGeometry(1450, 5)` anchored horizontally on the camera, pole-free 3D FBM Milky Way & dark rift, aurora curtains, stars & shooting stars |
| `terrain.ts` | Terrain patches, basalt plates & cleaved crags | Main island mesh (`200` segments), `48`-segment satellite meshes, tabular basalt plates (`plateSpecs`), chiseled crags (`cragSpecs`), `THREE.Raycaster` surface snapping for corals/amethyst, and `bakeHeightMap` (`1024×1024` RGBA `DataTexture`, `halfExtent = 140`) |
| `water.ts` | Reflective ocean & interactive ripples | Samples baked `tHeightMap` (`R`: packed height, `G`: coral/biolum glow, `B`: rock contact AO), planar `tReflection`, shallow caustics, and `uRipples[12]` ring wave uniforms |
| `crystals.ts` | Glowing corals & amethyst clusters | Procedural smooth staghorn coral branches, hexagonal amethyst crystal spires, dynamic `PointLight` fills, and solid `RockCollider` volumes for large clusters |
| `landmarks.ts` | Monoliths, column fortresses, shards & lilies | Rune-inlaid basalt monoliths + plinths, hexagonal basalt column causeways on `(42, -52)` and `(-46, -72)`, levitating double-terminated crystal shards with astrolabe rings, floating water star-lilies (`115`), shoreline cobbles (`720`), returning `colliders: RockCollider[]` |
| `flora.ts` | Multi-layer procedural vegetation | Instanced silky meadow grass (buffer capacity `138,000`, camera-proximity parting), curved lavender lupine spires (`SphereGeometry` florets), 2-tier ground star blossoms (`maxStars = 880`), and coastal star-reeds (`maxReeds = 860`) |
| `ruins.ts` | Distant twilight megastructures | `22` map-edge mega-pillars (`325m–645m`) with chamfered basalt cores, corner buttresses, recessed obsidian glazing bays, cyan conduits, diagonal truss bracing, 3-tier chamfered seawall bases, distance-gated triplanar weathering, and exact per-component 2D OBB colliders (`RockCollider` with `halfW/halfD/axX/axZ/azX/azZ`, `kind: 'ruin'`) so players can't clip through shafts/podiums/skybridges |
| *(world edge)* | Endless ocean | No air wall (`maxRadius = Infinity`). The `1420m` water disc recenters on the camera each frame while world-space coordinates stay locked (no texture sliding) |
| `vfx.ts` | Dynamic aerial particles & streams | Exports `LIGHT_STREAM_GLSL`. `320` star lilies (`260` endless horizon stream + `60` foreground drifts), `328` swallowtail butterflies (`124` ascending sunset stream + `44` sanctuary/meadow flyers + `160` perimeter orbital rings across `5` halos), 1 larger hero companion swallowtail butterfly that leisurely, randomly wanders yet continuously orbits the player (radius `2.25–3.95m`) with a stardust wake, `1,400` motes, `40` lagoon/islet mist veils, `168` rising light-filaments |

---

## 3. Shared Data Contracts

### Light & Glow Uniform Budgets
- Terrain, flora, and crystal shaders share fixed GLSL uniform array sizes:
  - `MAX_CORALS = 8`
  - `MAX_AMETHYST = 8`
- All coral/amethyst meshes render visually regardless of count; the first `8` entries populate `CORAL_LIGHT_POSITIONS` / `AMETHYST_LIGHT_POSITIONS` for ground-bounce illumination and `PointLight` emitters.

### Baked Shoreline `heightMap` (`terrain.ts -> water.ts`)
- Size: `1024×1024` `THREE.DataTexture` covering `[-140, +140]` in world XZ (`halfExtent = 140`):
  - **R channel:** `(h + 1.5) / 4.0` normalized surface height (`terrain + rockColliders`)
  - **G channel:** radial bioluminescent proximity (`CORAL_LIGHT_POSITIONS` + `BIOLUM_GLOW_SPOTS`)
  - **B channel:** rock overhang contact AO (`0.58 .. 1.0`)

### Satellite Islet Theme System (`IsletTheme`)
- `'volcanic-cliff'`: jagged multi-tiered crags, sea-stacks, lava/basalt spires (`(-54, -18)`, `(26, -36)`, `(-64, -92)`)
- `'ruin-sanctuary'`: flattened upper plateau with plaza slabs, rune obelisk ensembles & edge grass (`(-30, -48)`, `(8, -64)`)
- `'lupine-meadow'`: soft silver-grass slopes (`1,850` tufts), dense lavender lupine bouquets & local butterfly flyers (`(-56, -42)`, `(38, 22)`)
- `'coral-atoll'`: crescent rocky rim enclosing a carved inner shallow lagoon (`h <= -0.04`), rim staghorn corals & inner water lilies (`(-10, -58)`, `(-34, 28)`, `(-24, -108)`)
- `'basalt-columns'`: Giant's Causeway stepped hexagonal basalt column fortress (`(42, -52)`, `(-46, -72)`)
- `'amethyst-geode'`: obsidian caldera crags bristling with oversized violet amethyst clusters (`(-72, -52)`, `(14, 48)`)

---

## 4. Collision, Walking & Touch Controls (`src/controls/`)

### 3D Collision & Locomotion (`freeCamera.ts`)
- Merges `terrain.rockColliders`, `landmarks.colliders`, and `crystals.colliders` (`RockCollider { x, z, radius, topY, baseY?, kind? }`).
- **Constants:** `PLAYER_RADIUS = 0.55`, `STEP_UP_MAX = 0.72`, `MIN_AIR_CLEARANCE = 0.48`, `eyeHeight = 1.62`.
- **Two-Stage Solver:**
  1. `evaluateSupport(x, z, feetY)`: computes `supportY = Math.max(waterY, terrainY)` and active surface (`'water' | 'grass' | 'stone'`), stepping smoothly onto walkables where `c.topY <= feetY + STEP_UP_MAX`.
  2. `resolveSolidCollisions(feetY, eyeY)`: 2-iteration horizontal cylindrical push-out and inward normal velocity cancellation whenever `c.topY > feetY + STEP_UP_MAX` and `baseWallY <= eyeY + 0.35`.
- **State Separation:** Tracks logical `basePos` separately from visual head-bob (`bobY`, `bobSide`, `landingDip`, and roll) so camera oscillation never disturbs terrain clamping or collision boundaries.
- **Virtual Input API:** Exposes `setVirtualMove(forward, right, sprint)`, `setVirtualVertical(upDown)`, and `applyLookDelta(dx, dy)` consumed seamlessly alongside desktop keyboard/mouse inputs.

### Mobile Touch Adaptation (`touchControls.ts` & `hud.ts`)
- Enabled via `detectTouchEnvironment()` (`pointer: coarse`, `maxTouchPoints > 0`, or `?touch=1`).
- Left joystick (`#joy-base` / `#joy-knob`) tracks an isolated `pointerId` via Pointer Capture (`0.08` radial deadzone, edge auto-sprint at `ratio > 0.84`), while right-half touch drags track a separate `lookPointerId` on `#scene-canvas` (`pointerType === 'touch'`).
- Right-bottom circular buttons provide Sprint toggle plus hold-to-ascend / hold-to-descend.

---

## 5. Audio Engine (`src/audio/ambient.ts`)

`AmbientSoundscape` orchestrates two synchronized audio layers:
1. **BGM (`HTMLAudioElement`):** Selects `/audio/astrum-unicum.ogg` when `canPlayType('audio/ogg; codecs=opus') !== ''`, otherwise `/audio/astrum-unicum.m4a`. Uses `preload = 'auto'`, looping playback, and `requestAnimationFrame` volume cross-fades (`0 <-> 0.72`).
2. **Web Audio Graph:** Low-volume pink noise breeze filtered through a slow LFO + stereo panner, subtle harmonic pads (zero piano notes), altitude shimmer modulated by `setMotion(speedNorm, altitudeNorm)`, and surface-specific procedural footstep synthesis (`water`, `stone`, `grass`).

- **Default Autoplay & Gesture Unlock State:** `startDefault()` attempts playback immediately on load. If the browser's autoplay policy blocks unmuted playback before user activation, `pendingAutoplay` is set cleanly (with zero unhandled console errors), and capture listeners (`pointerdown`, `touchstart`, `keydown` excluding `#btn-audio` / `KeyM`) unlock playback synchronously inside the first user gesture while respecting manual `userMuted`.
