import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

import './style.css';
import {
  AMETHYST_LIGHT_POSITIONS,
  CAMERA_PRESETS,
  CORAL_LIGHT_POSITIONS,
  SUN_DIR,
  WATER_Y,
  getTerrainHeight,
} from './scene/config';
import { createFreeCameraController } from './controls/freeCamera';
import { createTouchControls, detectTouchEnvironment } from './controls/touchControls';
import { createBasaltPBRTextures } from './scene/textures';
import { createSkySystem } from './scene/sky';
import { createMirrorWater } from './scene/water';
import { createTerrainAndRocks } from './scene/terrain';
import { createCoralCrystals } from './scene/crystals';
import { createFlora } from './scene/flora';
import { createRuinedTowers } from './scene/ruins';
import { createLandmarks } from './scene/landmarks';
import { createVFX } from './scene/vfx';
import { AmbientSoundscape } from './audio/ambient';
import { createHud } from './ui/hud';

const CINEMATIC_GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uSunScreenPos: { value: new THREE.Vector2(0.5, 0.5) },
    uSunVis: { value: 0.0 },
    uAspect: { value: 16 / 9 },
    uSprintAmount: { value: 0.0 },
    uExposure: { value: 0.96 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uSunScreenPos;
    uniform float uSunVis;
    uniform float uAspect;
    uniform float uSprintAmount;
    uniform float uExposure;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    vec3 rrtAndODTFit(vec3 v) {
      vec3 a = v * (v + 0.0245786) - 0.000090537;
      vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
      return a / b;
    }

    vec3 acesFilmicToneMap(vec3 color, float exposure) {
      const mat3 ACESInputMat = mat3(
        vec3(0.59719, 0.07600, 0.02840),
        vec3(0.35458, 0.90834, 0.13383),
        vec3(0.04823, 0.01566, 0.83777)
      );
      const mat3 ACESOutputMat = mat3(
        vec3( 1.60475, -0.10208, -0.00327),
        vec3(-0.53108,  1.10813, -0.07276),
        vec3(-0.07367, -0.00605,  1.07602)
      );
      color *= exposure / 0.6;
      color = ACESInputMat * color;
      color = rrtAndODTFit(color);
      color = ACESOutputMat * color;
      return clamp(color, 0.0, 1.0);
    }

    vec3 linearToSRGB(vec3 lin) {
      return mix(
        pow(max(lin, vec3(0.0)), vec3(0.41666)) * 1.055 - vec3(0.055),
        lin * 12.92,
        vec3(lessThanEqual(lin, vec3(0.0031308)))
      );
    }

    void main() {
      vec2 centered = vUv - 0.5;
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = texel.rgb;

      // Subtle peripheral radial chromatic micro-dispersion during Shift sprint
      if (uSprintAmount > 0.002) {
        vec2 chromaShift = centered * length(centered) * 0.0036 * uSprintAmount;
        col.r = texture2D(tDiffuse, vUv + chromaShift).r;
        col.b = texture2D(tDiffuse, vUv - chromaShift).b;
      }

      // Whisper-subtle chromatic lens coating prism flare & soft bokeh ghosts opposite the sun
      if (uSunVis > 0.05) {
        vec2 delta = (vUv - uSunScreenPos) * vec2(uAspect, 1.0);
        float d = length(delta);
        float dRing = (d - 0.68) * 9.5;
        float ring = exp(-(dRing * dRing));
        float arcMask = smoothstep(0.05, 0.55, -delta.y) * smoothstep(0.0, 0.50, -delta.x + 0.30);
        float dR = (d - 0.65) * 14.0;
        float dG = (d - 0.68) * 14.0;
        float dB = (d - 0.71) * 14.0;
        vec3 rainbow = vec3(
          exp(-(dR * dR)),
          exp(-(dG * dG)),
          exp(-(dB * dB))
        );
        col += rainbow * arcMask * uSunVis * 0.022 + vec3(0.16, 0.14, 0.28) * ring * arcMask * uSunVis * 0.012;

        // Soft hexagonal-like circular bokeh ghosts along anti-solar axis
        vec2 sunDirUV = (vec2(0.5) - uSunScreenPos) * vec2(uAspect, 1.0);
        vec2 aspectUV = centered * vec2(uAspect, 1.0);
        float g1 = smoothstep(0.085, 0.02, length(aspectUV - sunDirUV * 0.55));
        float g2 = smoothstep(0.055, 0.01, length(aspectUV - sunDirUV * 1.15));
        col += vec3(0.32, 0.22, 0.52) * g1 * uSunVis * 0.018;
        col += vec3(0.18, 0.34, 0.62) * g2 * uSunVis * 0.014;
      }

      // Gentle UE5 filmic S-curve contrast & cool cosmic navy shadow depth
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float contrastWeight = smoothstep(0.02, 0.45, luma) * (1.0 - smoothstep(0.45, 1.25, luma));
      col *= 1.0 + (luma - 0.18) * 0.16 * contrastWeight;
      col += vec3(0.0015, 0.0035, 0.011) * (1.0 - smoothstep(0.0, 0.22, luma));

      float vig = 1.0 - dot(centered, centered) * (0.34 + 0.08 * uSprintAmount);
      col *= clamp(vig, 0.66, 1.0);

      float grain = (hash12(vUv * vec2(1920.0, 1080.0) + fract(uTime * 17.3)) - 0.5) * 0.008;
      col += grain;

      col = max(col, 0.0);
      col = acesFilmicToneMap(col, uExposure);
      col = linearToSRGB(col);

      gl_FragColor = vec4(col, texel.a);
    }
  `,
};

function main() {
  const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement;
  const hudRoot = document.getElementById('hud-root') as HTMLElement;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.96;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();

  const initialPreset = CAMERA_PRESETS[0];
  const camera = new THREE.PerspectiveCamera(
    initialPreset.fov,
    window.innerWidth / window.innerHeight,
    0.2,
    2400
  );

  // Build procedural PBR textures & scene layers
  const basaltTextures = createBasaltPBRTextures(renderer.capabilities.getMaxAnisotropy());
  const sky = createSkySystem(scene);
  const water = createMirrorWater(renderer, scene);
  const terrain = createTerrainAndRocks(scene, basaltTextures);
  const crystals = createCoralCrystals(scene, terrain.coralAnchors, terrain.amethystAnchors);
  terrain.setCrystalPositions(crystals.coralPositions, crystals.amethystPositions);
  const landmarks = createLandmarks(scene, basaltTextures, terrain.rockColliders, crystals.coralPositions);
  const flora = createFlora(scene, CORAL_LIGHT_POSITIONS, terrain.rockColliders, AMETHYST_LIGHT_POSITIONS);
  const ruins = createRuinedTowers(scene, basaltTextures);
  const vfx = createVFX(scene, CORAL_LIGHT_POSITIONS);

  const allColliders = [
    ...terrain.rockColliders,
    ...landmarks.colliders,
    ...crystals.colliders,
    ...ruins.colliders,
  ];

  // Bake terrain + basalt rock + coral glow map into water shader for pixel-exact shoreline seams
  const heightMap = terrain.bakeHeightMap(crystals.coralPositions);
  water.setHeightMap(heightMap.texture, heightMap.halfExtent);

  // HDR Post-processing pipeline
  const dpr = renderer.getPixelRatio();
  const rtWidth = Math.max(1, Math.floor(window.innerWidth * dpr));
  const rtHeight = Math.max(1, Math.floor(window.innerHeight * dpr));

  const composerTarget = new THREE.WebGLRenderTarget(rtWidth, rtHeight, {
    type: THREE.HalfFloatType,
    samples: 4,
  });

  const composer = new EffectComposer(renderer, composerTarget);
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.30,
    0.68,
    1.04
  );
  const gradePass = new ShaderPass(CINEMATIC_GRADE_SHADER);
  gradePass.material.toneMapped = false;

  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(gradePass);

  // Water click / tap ripple interaction (ray from crosshair when pointer-locked, or short click when unlocked)
  const raycaster = new THREE.Raycaster();
  const pointerDownPos = new THREE.Vector2();
  const ndc = new THREE.Vector2();
  const waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -WATER_Y);
  const intersectPoint = new THREE.Vector3();

  const spawnWaterRipple = (ndcX: number, ndcY: number, strength = 1.15) => {
    ndc.set(ndcX, ndcY);
    raycaster.setFromCamera(ndc, camera);
    if (raycaster.ray.intersectPlane(waterPlane, intersectPoint)) {
      if (intersectPoint.distanceTo(camera.position) < 420) {
        water.addRipple(intersectPoint.x, intersectPoint.z, strength);
      }
    }
  };

  const spawnClientWaterRipple = (clientX: number, clientY: number) => {
    spawnWaterRipple(
      (clientX / window.innerWidth) * 2 - 1,
      -(clientY / window.innerHeight) * 2 + 1
    );
  };

  const audio = new AmbientSoundscape();

  const captureScreenshot = () => {
    water.updateReflection(renderer, scene, camera);
    composer.render();
    const dataUrl = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.download = `end-of-wandering-${Date.now()}.png`;
    link.href = dataUrl;
    link.click();
  };

  const isTouchMode = detectTouchEnvironment();
  let touchControlsHandle: ReturnType<typeof createTouchControls> | null = null;

  const hud = createHud(hudRoot, {
    isTouchMode,
    onToggleAudio: () => audio.toggle(),
    onCapture: captureScreenshot,
    onHiddenChange: (hidden) => touchControlsHandle?.setHidden(hidden),
  });

  // Enable BGM & ambient soundscape by default on page load
  hud.setAudioActive(true);
  void audio.startDefault().then(({ playing, pending }) => {
    hud.setAudioActive(playing || pending);
  });

  const removeUnlockListeners = () => {
    window.removeEventListener('pointerdown', onWindowPointerUnlock, true);
    window.removeEventListener('touchstart', onWindowPointerUnlock, true);
    window.removeEventListener('keydown', onWindowKeyUnlock, true);
  };

  const handleFirstGesture = () => {
    void audio.ensureStartedOnGesture().then(() => {
      hud.setAudioActive(audio.isEnabledOrPending());
      if (audio.isPlaying()) {
        removeUnlockListeners();
      }
    });
  };

  const onWindowPointerUnlock = (e: Event) => {
    const target = e.target;
    if (target instanceof Element && target.closest('#btn-audio')) return;
    handleFirstGesture();
  };

  const onWindowKeyUnlock = (e: KeyboardEvent) => {
    if (e.code === 'KeyM') return;
    handleFirstGesture();
  };

  window.addEventListener('pointerdown', onWindowPointerUnlock, true);
  window.addEventListener('touchstart', onWindowPointerUnlock, true);
  window.addEventListener('keydown', onWindowKeyUnlock, true);

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') return;
    pointerDownPos.set(e.clientX, e.clientY);
    if (freeCam.isLocked() && e.button === 0) {
      spawnWaterRipple(0, 0);
    }
  });

  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch' || freeCam.isLocked() || e.button !== 0) return;
    const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    if (moved > 6) return;
    spawnClientWaterRipple(e.clientX, e.clientY);
  });

  const freeCam = createFreeCameraController(camera, canvas, {
    initialPosition: initialPreset.position,
    initialTarget: initialPreset.target,
    minY: 0.35,
    maxY: 140,
    baseSpeed: 7.5,
    sprintMultiplier: 2.8,
    sprintFovBoost: 6.5,
    waterY: WATER_Y,
    eyeHeight: 1.62,
    colliders: allColliders,
    getTerrainY: getTerrainHeight,
    getMinY: (x, z) => Math.max(0.35, getTerrainHeight(x, z) + 0.48),
    onLockChange: (locked) => hud.setPointerLocked(locked),
    onSpeedChange: (speed) => hud.showSpeed(speed),
    onSprintChange: (sprinting, effSpeed) => hud.setSprinting(sprinting, effSpeed),
    onModeChange: (mode) => hud.setMode(mode),
    onFootstep: (surface, sprinting, x, z) => {
      if (surface === 'water') {
        water.addRipple(x, z, sprinting ? 0.85 : 0.52);
      }
      audio.playFootstep(surface, sprinting);
    },
  });

  touchControlsHandle = createTouchControls({
    hudRoot,
    canvas,
    freeCam,
    onTapRipple: spawnClientWaterRipple,
    onFirstInteraction: handleFirstGesture,
  });

  const onResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio, 2);

    camera.aspect = w / h;
    camera.updateProjectionMatrix();

    renderer.setPixelRatio(pr);
    renderer.setSize(w, h);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    if (pr !== 1) {
      bloomPass.setSize(w, h);
    }
    water.setSize(w, h);
  };
  window.addEventListener('resize', onResize);

  const clock = new THREE.Clock();
  const sunWorld = new THREE.Vector3();
  const camFwd = new THREE.Vector3();
  let lastWakeX = camera.position.x;
  let lastWakeZ = camera.position.z;
  let lastWakeTime = -10;
  let lastAudioS = -1;
  let lastAudioA = -1;
  let rafId = 0;

  const animate = () => {
    rafId = requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    const elapsed = clock.elapsedTime;

    freeCam.update(dt);

    // Emit delicate cobalt ripples when skimming low across shallow water in flight
    const curSpeed = freeCam.getCurrentSpeed();
    if (!freeCam.isGrounded() && camera.position.y < 2.4 && curSpeed > 1.8) {
      const distWake = Math.hypot(camera.position.x - lastWakeX, camera.position.z - lastWakeZ);
      const minInterval = freeCam.isSprinting() ? 0.26 : 0.42;
      if (distWake > 1.35 && elapsed - lastWakeTime > minInterval) {
        if (getTerrainHeight(camera.position.x, camera.position.z) < 0.04) {
          water.addRipple(camera.position.x, camera.position.z, freeCam.isSprinting() ? 0.88 : 0.56);
        }
        lastWakeX = camera.position.x;
        lastWakeZ = camera.position.z;
        lastWakeTime = elapsed;
      }
    }

    const motionS = Math.min(1, curSpeed / 22);
    const motionA = Math.min(1, camera.position.y / 60);
    if (Math.abs(motionS - lastAudioS) > 0.002 || Math.abs(motionA - lastAudioA) > 0.002) {
      audio.setMotion(motionS, motionA);
      lastAudioS = motionS;
      lastAudioA = motionA;
    }

    sky.update(elapsed, camera);
    terrain.update(elapsed, camera);
    crystals.update(elapsed, camera);
    landmarks.update(elapsed, camera);
    flora.update(elapsed, camera);
    ruins.update(elapsed, camera);
    vfx.update(elapsed, camera);
    water.update(elapsed, camera);
    gradePass.uniforms.uTime.value = elapsed;
    gradePass.uniforms.uAspect.value = camera.aspect;
    gradePass.uniforms.uSprintAmount.value = freeCam.getSprintBlend();

    // Project low sun world position into screen UV for delicate prism lens flare
    sunWorld.copy(SUN_DIR).multiplyScalar(900).add(camera.position);
    camera.getWorldDirection(camFwd);
    const sunVis = Math.max(0, camFwd.dot(SUN_DIR));
    const sunProj = sunWorld.project(camera);
    gradePass.uniforms.uSunScreenPos.value.set(sunProj.x * 0.5 + 0.5, sunProj.y * 0.5 + 0.5);
    gradePass.uniforms.uSunVis.value = sunVis * sunVis;

    // Render planar mirror reflection pass into HalfFloat target before composer renders main frame
    water.updateReflection(renderer, scene, camera);
    composer.render();
  };

  animate();

  window.addEventListener('beforeunload', () => {
    cancelAnimationFrame(rafId);
    window.removeEventListener('resize', onResize);
    removeUnlockListeners();
    touchControlsHandle?.dispose();
    freeCam.dispose();
    hud.dispose();
    audio.dispose();
    sky.dispose();
    water.dispose();
    terrain.dispose();
    crystals.dispose();
    landmarks.dispose();
    flora.dispose();
    ruins.dispose();
    vfx.dispose();
    basaltTextures.dispose();
    heightMap.texture.dispose();
    composerTarget.dispose();
    composer.dispose();
    renderer.dispose();
  });
}

main();
