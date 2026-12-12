# 漂泊的终点 · End of Wandering

[![CI](https://github.com/DDG667/end-of-wandering/actions/workflows/ci.yml/badge.svg)](https://github.com/DDG667/end-of-wandering/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-e6b52e.svg)](LICENSE)
[![Live Preview](https://img.shields.io/badge/Live%20Preview-end--of--wandering.namddg667.top-7aa2f7.svg)](https://end-of-wandering.namddg667.top/)

Real-time WebGL2 / Three.js (`0.187.0`) 3D scene recreation inspired by *Wuthering Waves* (鸣潮) — **Black Shores: "End of Wandering" (黑海岸 · 漂泊的终点)**. Built purely from procedural Three.js geometry, custom GLSL shaders, HDR post-processing, and interactive Web Audio — with zero external 3D models or texture images.

- **Live Preview:** https://end-of-wandering.namddg667.top/

> **Disclaimer:** Non-commercial fan recreation for technical & artistic study. Visual inspiration and the bundled soundtrack (*繁星、新生，与你 Astrum Unicum*) belong to Kuro Games and the respective rights holders.
>
> **Intentional Artistic Boundary:** By design, this scene focuses exclusively on pure landscape, sky, mirror water, flora, and Black Shores crystalline/monolith atmosphere — **no piano, no bench, and no character models** are included.

<p align="center">
  <img src="docs/preview-sunset.jpg" width="32%" alt="Sunset Sanctuary & Mirror Lagoon" />
  <img src="docs/preview-aurora.jpg" width="32%" alt="Aurora Curtains & Crystalline Islets" />
  <img src="docs/preview-aerial.jpg" width="32%" alt="Aerial View of Black Shores Archipelago" />
</p>

---

## Key Features

- **Mirror Lagoon & Seamless Sky Horizon**
  - Geodesic sky dome (`IcosahedronGeometry`) free of zenith pole pinching, with linear `SKY_HORIZON_GLSL` color blending into the planar mirror ocean (`HalfFloatType` reflection target), cosmic Milky Way & dust rift (3D FBM), twilight cirrus, silk-drapery aurora curtains, anti-aliased multi-magnitude starfield, and shooting stars.
  - Planar mirror water (`src/scene/water.ts`) with shallow bioluminescent caustics, sunset grazing sheen, and interactive click/tap/footstep ripples (`MAX_RIPPLES = 12`).
- **De-Homogenized Black Shores Archipelago**
  - Procedural 1024×1024 seamless basalt normal & detail textures (`src/scene/textures.ts`).
  - Central terraced tidal sanctuary plus `14` curated satellite islets across `6` themes (`volcanic-cliff`, `amethyst-geode`, `coral-atoll`, `ruin-sanctuary`, `lupine-meadow`, `basalt-columns`) — including crescent coral-atoll pools, hexagonal basalt column fortresses, levitating astrolabe crystal shards, glowing staghorn corals, and raycast-snapped amethyst clusters.
  - Multi-layer swaying meadow (138k capacity instanced grass with camera parting, lupine spires, star blossoms, coastal star-reeds, and floating water star-lilies).
- **Endless Light-Stream & Grand Perimeter Swarms**
  - Meandering 3D ascending stream of glowing star petals and swallowtail butterflies soaring toward the sunset light pillar, complemented by `5` grand perimeter orbital butterfly rings swirling around the outer archipelago.
- **Grounded Walking, Solid Collisions & Free Flight**
  - Starts in grounded walking mode (`eyeHeight = 1.62m`) with step-up handling on flat basalt plates, 3D radial push-out collision volumes against crags/monoliths/columns/crystals, natural stride head-bob, and seamless takeoff/landing (`Space` / `Ctrl` / `C`).
- **Mobile Touch Joystick & Audio**
  - Auto-enables a frosted-glass left analog joystick (push to edge for auto-sprint) and right circular Ascend / Descend / Sprint buttons on coarse-pointer touch screens (`?touch=1` to force-preview on desktop).
  - Default-on BGM playback (**《繁星、新生，与你 Astrum Unicum》** in dual Opus `.ogg` + AAC `.m4a` formats) layered with subtle spatialized coastal breeze and surface-aware synthesized footsteps (`water`, `stone`, `grass`).

---

## Controls

### Desktop
| Input | Action |
| :--- | :--- |
| Left Click Canvas | Enter Pointer Lock free-look (when unlocked) / Spawn water ripple at crosshair (when locked) |
| Drag Left/Right Mouse (Unlocked) | Orbit/look camera without Pointer Lock |
| `W A S D` / Arrow Keys | Walk / fly horizontally |
| `Shift` + Move | Sprint (`1.65×` grounded walk, `2.8×` flight + subtle FOV kick) |
| `Space` | Take off / ascend |
| `Ctrl` or `C` | Descend / land onto ground |
| Mouse Wheel | Adjust base speed (`2.0 – 36.0 m/s`) |
| `M` or **音乐** Button | Toggle BGM & ambient soundscape |
| `H` or `F1` | Toggle pure HUD-free view |
| `P` or **截图** Button | Export PNG screenshot |
| `R` | Reset camera position & orientation |

### Mobile / Touch & URL Flags
| Control / Parameter | Behavior |
| :--- | :--- |
| Left Virtual Joystick | Analog walk movement; push outer ring (`> 84%`) for sprint |
| Right Screen Drag | Smooth camera look; quick tap spawns water ripples |
| Right Action Buttons | **上升** (Ascend), **下降** (Descend), **冲刺** (Sprint toggle) |
| `?touch=1` / `?touch=0` | Force-enable or disable the mobile touch overlay on any browser |

---

## Quick Start

Requires Node.js, `pnpm`, and a WebGL2-capable browser.

```bash
pnpm install
pnpm run dev        # Local Vite dev server
pnpm run build      # TypeScript check + production build to dist/
pnpm run preview    # Preview built dist/ locally
```

### BGM Transcoding Reference
The repository includes `public/audio/astrum-unicum.ogg` (192 kbps Opus) and `public/audio/astrum-unicum.m4a` (256 kbps AAC, `+faststart`). To regenerate them from a lossless FLAC source:

```bash
ffmpeg -y -i "<SOURCE_FLAC>" -vn -c:a libopus -b:a 192k -ar 48000 public/audio/astrum-unicum.ogg
ffmpeg -y -i "<SOURCE_FLAC>" -vn -c:a aac -b:a 256k -ar 48000 -movflags +faststart public/audio/astrum-unicum.m4a
```

---

## Project Structure

```text
├── public/audio/             # Encoded BGM tracks (.ogg Opus + .m4a AAC)
├── docs/
│   ├── ARCHITECTURE.md       # Rendering pipeline, shaders, collisions, audio & touch design
│   └── HANDOFF.md            # Engineering pitfalls, deployment guide, QA checklist
├── src/
│   ├── audio/ambient.ts      # Dual-layer BGM player, gesture unlock & procedural footsteps
│   ├── controls/
│   │   ├── freeCamera.ts     # Grounded locomotion, collision solver, flight & virtual input API
│   │   └── touchControls.ts  # Virtual analog joystick, action buttons & touch camera look
│   ├── scene/
│   │   ├── config.ts         # Palette, camera presets, islet themes & heightfield functions
│   │   ├── crystals.ts       # Staghorn corals, iridescent amethyst clusters & PointLights
│   │   ├── flora.ts          # Instanced grass, lupines, star blossoms & coastal reeds
│   │   ├── landmarks.ts      # Rune monoliths, basalt fortresses, floating shards & water lilies
│   │   ├── ruins.ts          # Distant twilight skyscraper silhouettes & shoal bases
│   │   ├── sky.ts            # Geodesic sky dome, aurora curtains, stars & shooting stars
│   │   ├── terrain.ts        # Main/satellite terrain, tabular plates, crags & heightMap bake
│   │   ├── textures.ts       # Procedural 1024x1024 seamless basalt normal & detail DataTextures
│   │   ├── vfx.ts            # Ascending flower/butterfly stream, perimeter butterfly rings, mist
│   │   └── water.ts          # Planar mirror ocean reflection & interactive ripple simulation
│   ├── ui/hud.ts             # Translucent HUD, speed/sprint pills & key shortcuts
│   ├── main.ts               # WebGL2 setup, HDR composer pipeline & frame loop
│   └── style.css             # Responsive desktop & mobile glassmorphic HUD styles
├── index.html
├── package.json
└── vite.config.ts
```

## Tech Stack
- **TypeScript** (`^5.8.2`) + **Vite** (`^6.2.0`)
- **Three.js** (`0.187.0`) — `EffectComposer`, `RenderPass`, `UnrealBloomPass`, `ShaderPass`, `BufferGeometryUtils`
- **Custom GLSL ES** shaders + **Web Audio API**

## License

Code and shaders are licensed under the [MIT License](LICENSE). See [NOTICE](NOTICE) for third-party game IP and soundtrack rights.
