# Maintenance & Handoff Guide

## 1. Artistic Guardrails

- **No Characters / Piano / Bench:** Do **not** add pianos, benches, or playable/NPC character meshes anywhere in the 3D scene or UI overlays.
- **Unified Twilight Horizon:** Any new exterior mesh or particle system that fades over distance must reuse `SKY_HORIZON_GLSL` (`computeHorizonColor`) from `src/scene/sky.ts` so distant fog blends seamlessly into the sky dome and mirror ocean without horizon bands.
- **HUD Restraint:** Keep the HUD minimal, translucent, and fully collapsible via `H` / `F1` (`#hud-layer.is-hidden` + `#touch-controls.is-hidden`).

---

## 2. Known Engineering & GLSL ES Pitfalls

Always verify these constraints when modifying shaders or procedural geometry:

1. **GLSL ES Reserved Keywords:**
   - Never name shader variables `active`, `sample`, `input`, `output`, `filter`, etc. WebGL2 GLSL ES fails shader compilation (e.g., `active` in vertex/fragment shaders throws `Illegal use of reserved word`).
2. **Domain Errors in `pow(x, y)`:**
   - Never pass `<= 0.0` or NaN-prone dot products into `pow(x, y)`. A single NaN pixel propagates across `UnrealBloomPass` and blacks out the entire screen on stricter GPUs.
   - Always guard bases with `pow(max(x, 1e-4), y)` or multiply explicitly (`x * x`, `x * x * x`).
3. **Zenith Polar Singularities in Sky Shaders:**
   - Avoid `atan(dir.z, dir.x)`, `normalize(dir.xz)`, or `step(0.0, dot(dir, sunDirN))` near the zenith `(0, 1, 0)`. Always smoothly collapse azimuthal terms near `length(dir.xz) -> 0` and sample noise in 3D (`fbm3(dir)`) or perspective sky-plane UVs (`dir.xz / (elev + 0.32)`).
4. **Crag Surface Snapping for Attached Props:**
   - `createChiseledCragGeometry` applies planar bevel cuts and crag meshes use per-instance `tiltX`/`tiltZ`/`rotY`. Never hardcode world-space `topY` for corals or amethyst on tilted crags — keep using the `THREE.Raycaster` surface projection against `mesh` in `src/scene/terrain.ts`.
5. **Mobile Browser Audio Unlock Timing:**
   - In `AmbientSoundscape.setActive`, invoke `this.bgm.play()` **synchronously before awaiting `ctx.resume()`**; awaiting a promise before `.play()` invalidates the user-activation token on mobile browsers.
6. **Pointer Lock vs. Touch Input Isolation:**
   - Ignore `e.pointerType === 'touch'` in desktop `freeCamera.ts` drag/pointer-lock listeners so touch gestures go exclusively through `src/controls/touchControls.ts`.

---

## 3. Build & Static Deployment

### Production Build
```bash
pnpm install
pnpm run build
```
Outputs go to `dist/`:
- `dist/index.html`
- `dist/assets/*.js`, `dist/assets/*.css`
- `dist/audio/astrum-unicum.ogg` (~3.8 MB) and `dist/audio/astrum-unicum.m4a` (~4.7 MB)

> Note: `vite.config.ts` sets `base: './'`, making static assets relative to the HTML document. Note also that `/audio/astrum-unicum.*` in `src/audio/ambient.ts` assumes the app is served at domain root `/` (e.g. `https://end-of-wandering.namddg667.top/`). If deploying under a subpath, switch `el.src` in `ambient.ts` to `./audio/...`.

### Generic Static Server Upload
Replace placeholders with your target host credentials before running:

```bash
tar -czf - -C dist . | ssh -i "<SSH_KEY>" "<USER>@<HOST>" -p "<PORT>" \
  'rm -rf /var/www/end-of-wandering.namddg667.top/* && tar -xzf - -C /var/www/end-of-wandering.namddg667.top && chmod -R u=rwX,go=rX /var/www/end-of-wandering.namddg667.top'
```

### Static Hosting / Nginx Requirements
- Enable byte-range serving (`Accept-Ranges: bytes`, returning `HTTP 206 Partial Content`) for `.ogg` and `.m4a` audio scrubbing and streaming.
- Ensure MIME types include `audio/ogg` for `.ogg` and `audio/x-m4a` or `audio/mp4` for `.m4a`.
- Do **not** overwrite existing TLS / Nginx site configurations when updating static files; only replace contents inside the static webroot.

### Post-Deploy Verification
```bash
curl -sI https://end-of-wandering.namddg667.top/ | head -n 5
curl -sI https://end-of-wandering.namddg667.top/audio/astrum-unicum.ogg | head -n 5
curl -sI https://end-of-wandering.namddg667.top/audio/astrum-unicum.m4a | head -n 5
```

---

## 4. Verification Checklist

Before shipping changes, verify in a real headless or desktop/mobile browser:

1. **Zero Runtime Errors:** `0` console errors, `0` uncaught exceptions (including zero `NotAllowedError`), `0` WebGL shader compile/program errors.
2. **Desktop (`1280×720`):**
   - Grounded walking (`W`/`Shift+W`), basalt plate step-up, horizontal slide around crags/monoliths/fortress columns (no pass-through), `Space` flight takeoff, `Ctrl`/`C` landing, and `H` HUD hide/restore.
   - BGM `#btn-audio` active on initial load, HTTP `200`/`206` audio stream, manual mute persistence across subsequent canvas clicks, and `M` shortcut.
3. **Mobile Touch (`390×844` with `?touch=1`):**
   - `document.documentElement.scrollWidth <= window.innerWidth` (no horizontal overflow).
   - Non-overlapping `.brand-badge`, `.hud-actions`, `#hint-pill`, left virtual joystick (`#joy-base`/`#joy-knob`), and right buttons (`#touch-sprint`, `#touch-ascend`, `#touch-descend`).
   - Simultaneous left-joystick movement + right-side canvas look rotation.
4. **Visual Inspection:** Check zenith sky smoothness, ascending flower/butterfly stream curve, outer orbital butterfly halos, and grounded corals/amethyst/monoliths across satellite islets.

---

## 4b. Performance Notes (zero quality loss)

- Tone map/sRGB folded into the grade shader; reflection pass skipped when looking steeply up; reflection RT matched 1:1 to drawing buffer.
- Static basalt/coral/amethyst/grass merged into frustum-culled spatial chunks; aurora merged into one mesh; landmark rings/shards instanced.
- `three` split into its own vendor chunk via `manualChunks` in `vite.config.ts`.
- Island monoliths/columns (`landmarks.ts`) intentionally keep their original look; only the map-edge pillars (`ruins.ts`) were redesigned.

---

## 5. Potential Future Improvements

- **Higher-Detail Butterfly Wings:** Increase wing geometry subdivision (`buildSculptedButterflyGeometry` in `src/scene/vfx.ts`) for smoother silhouettes at close aerial inspection.
- **Graphics Quality Tier Selector:** Add optional High / Balanced presets (e.g., scaling grass count, planar reflection target resolution, MSAA samples, and DPR cap) for lower-end mobile GPUs.
- **Optional Time-of-Day / Shooting Star Controls:** Expose subtle interactive sky presets without cluttering the default HUD.
