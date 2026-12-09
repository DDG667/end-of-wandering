import * as THREE from 'three';
import { SUN_DIR, WATER_Y } from './config';
import { SKY_HORIZON_GLSL } from './sky';

export interface MirrorWaterSystem {
  mesh: THREE.Mesh;
  updateReflection: (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera
  ) => void;
  update: (time: number, camera: THREE.Camera) => void;
  addRipple: (x: number, z: number, intensity?: number) => void;
  setHeightMap: (texture: THREE.DataTexture, halfExtent: number) => void;
  setSize: (width: number, height: number) => void;
  dispose: () => void;
}

const MAX_RIPPLES = 12;

const WATER_VERTEX_SHADER = /* glsl */ `
uniform mat4 uTextureMatrix;

varying vec4 vReflUv;
varying vec3 vWorldPos;

void main() {
  vec4 localPos = vec4(position, 1.0);
  vReflUv = uTextureMatrix * localPos;
  vec4 worldPos = modelMatrix * localPos;
  vWorldPos = worldPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D tReflection;
uniform sampler2D tHeightMap;
uniform float uHeightMapHalfExtent;
uniform float uHasHeightMap;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform vec4 uRipples[${MAX_RIPPLES}];
uniform int uRippleCount;

varying vec4 vReflUv;
varying vec3 vWorldPos;

${SKY_HORIZON_GLSL}

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec3 viewVec = uCameraPos - vWorldPos;
  float dist = length(viewVec);
  vec3 viewDir = viewVec / max(dist, 0.0001);

  vec2 p = vWorldPos.xz;
  float t = uTime;

  vec2 sunFwd = normalize(uSunDir.xz + vec2(1e-5));
  vec2 sunRight = vec2(-sunFwd.y, sunFwd.x);
  // Sun-aligned anisotropic coordinates so wavelets stretch horizontally across sunset path (step_69_shot_1)
  vec2 wp = vec2(dot(p, sunRight), dot(p, sunFwd));

  float microFade = 1.0 - smoothstep(25.0, 195.0, dist);
  float w2 = 0.5;
  float w3 = 0.5;
  vec2 microGrad = vec2(0.0);
  if (microFade > 0.001) {
    // 4-octave anisotropic brushed-glass micro-ripples
    float w1 = noise2(vec2(wp.x * 0.42 + t * 0.08, wp.y * 1.55 - t * 0.10));
    w2 = noise2(vec2(wp.x * 0.95 - t * 0.07, wp.y * 3.40 + t * 0.14));
    w3 = noise2(vec2(wp.x * 2.15 + t * 0.05, wp.y * 6.80 - t * 0.11));
    float w4 = noise2(vec2(wp.x * 4.20 - t * 0.04, wp.y * 11.50 + t * 0.08));

    vec2 slopeAligned = vec2(
      (w1 - 0.5) * 0.006 + (w2 - 0.5) * 0.004 + (w3 - 0.5) * 0.003 + (w4 - 0.5) * 0.002,
      (w1 - 0.5) * 0.015 + (w2 - 0.5) * 0.013 + (w3 - 0.5) * 0.009 + (w4 - 0.5) * 0.005
    );
    microGrad = sunRight * slopeAligned.x + sunFwd * slopeAligned.y;
  }

  float terrainH = -0.60;
  float glowProx = 0.0;
  float contactAO = 1.0;
  if (uHasHeightMap > 0.5) {
    vec2 mapUv = p / (uHeightMapHalfExtent * 2.0) + 0.5;
    if (mapUv.x > 0.01 && mapUv.x < 0.99 && mapUv.y > 0.01 && mapUv.y < 0.99) {
      vec4 hm = texture2D(tHeightMap, mapUv);
      terrainH = hm.r * 4.0 - 1.5;
      glowProx = hm.g;
      contactAO = hm.b;
    }
  }

  float waterDepth = max(-terrainH, 0.0);

  // Expanding thin crisp cobalt ripple rings
  vec2 rippleDistort = vec2(0.0);
  float rippleGlow = 0.0;
  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    if (i >= uRippleCount) break;
    vec4 rp = uRipples[i];
    if (rp.w <= 0.001) continue;
    float age = uTime - rp.z;
    if (age < 0.0 || age > 6.5) continue;

    vec2 delta = p - rp.xy;
    float radius = age * 2.15;
    float maxR = radius + 1.5;
    float rDistSq = dot(delta, delta);
    if (rDistSq > maxR * maxR) continue;
    float rDist = sqrt(rDistSq);
    float lifeFade = (1.0 - smoothstep(0.0, 6.5, age)) * rp.w;

    float d1 = (rDist - radius) * 7.8;
    float d2 = (rDist - (radius - 0.52)) * 9.5;
    float d3 = (rDist - (radius - 1.02)) * 11.0;
    float ring1 = exp(-(d1 * d1));
    float ring2 = exp(-(d2 * d2)) * smoothstep(0.3, 0.9, age) * 0.62;
    float ring3 = exp(-(d3 * d3)) * smoothstep(0.7, 1.5, age) * 0.30;
    float waveSum = ring1 + ring2 + ring3;

    vec2 dir2 = rDist > 0.001 ? delta / rDist : vec2(0.0);
    rippleDistort += dir2 * waveSum * 0.036 * lifeFade;

    float centerAura = exp(-rDist * 0.95) * exp(-age * 0.8) * 0.32 * rp.w;
    rippleGlow += (waveSum * 1.15 + centerAura) * lifeFade;
  }

  float totalDistortFade = microFade;
  vec2 totalDistort = microGrad * totalDistortFade + rippleDistort;
  vec3 normal = normalize(vec3(-totalDistort.x * 2.8, 1.0, -totalDistort.y * 3.0));

  // 5-tap vertically brushed reflection filter to shimmer & elongate sun pillar column on water
  vec4 projUv = vReflUv;
  projUv.xy += totalDistort * projUv.w * (0.72 + 0.38 * microFade);
  vec2 blurStep = vec2(totalDistort.x * 0.08 * projUv.w, 0.0020 * projUv.w * (0.45 + 0.55 * microFade));
  vec3 r0 = texture2DProj(tReflection, projUv).rgb;
  vec3 r1 = texture2DProj(tReflection, vec4(projUv.xy + blurStep, projUv.zw)).rgb;
  vec3 r2 = texture2DProj(tReflection, vec4(projUv.xy - blurStep, projUv.zw)).rgb;
  vec3 r3 = texture2DProj(tReflection, vec4(projUv.xy + blurStep * 2.0, projUv.zw)).rgb;
  vec3 r4 = texture2DProj(tReflection, vec4(projUv.xy - blurStep * 2.0, projUv.zw)).rgb;
  vec3 reflCol = r0 * 0.38 + (r1 + r2) * 0.21 + (r3 + r4) * 0.10;

  float ndotv = clamp(dot(normal, viewDir), 0.0, 1.0);
  float fresnel = 0.26 + 0.74 * pow(max(1.0 - ndotv, 1e-4), 3.2);

  vec2 dXZ = normalize((vWorldPos.xz - uCameraPos.xz) + vec2(1e-5));
  float sunAlign = clamp(dot(dXZ, sunFwd) * 0.5 + 0.5, 0.0, 1.0);

  vec3 deepTint = mix(vec3(0.005, 0.009, 0.032), vec3(0.036, 0.024, 0.056), sunAlign * 0.42);
  vec3 shallowTint = vec3(0.014, 0.032, 0.105);
  vec3 waterBody = mix(shallowTint, deepTint, smoothstep(0.02, 0.52, waterDepth));

  vec3 col = mix(waterBody, reflCol, fresnel);

  // Subtle organic liquid meniscus wave seams modulated by shoreline breakup & grazing Fresnel (never neon blue outline)
  if (terrainH > -0.45) {
    float shoreBreak = 0.35 + 0.65 * noise2(p * 1.15 + vec2(3.1, -2.4));
    float tideWave = sin(p.x * 0.65 + p.y * 0.48 + t * 0.55) * 0.026;
    float grazingMask = 0.30 + 0.70 * (1.0 - ndotv);
    float waveCrest = smoothstep(0.32, 0.85, w2 * 0.55 + w3 * 0.45);
    float dm0 = (terrainH + 0.015) * 58.0;
    float dm1 = (terrainH + 0.14 + tideWave) * 60.0;
    float dm2 = (terrainH + 0.30 - tideWave * 0.8) * 56.0;
    float shoreMeniscus = exp(-(dm0 * dm0)) * shoreBreak;
    float outerMeniscus1 = exp(-(dm1 * dm1)) * waveCrest;
    float outerMeniscus2 = exp(-(dm2 * dm2)) * waveCrest * 0.72;
    vec3 meniscusCol = mix(vec3(0.24, 0.48, 0.96), vec3(0.64, 0.52, 0.88), sunAlign * 0.48);
    col += meniscusCol * (shoreMeniscus * 0.05 + outerMeniscus1 * 0.07 + outerMeniscus2 * 0.05) * grazingMask;
  }

  // Apply baked rock contact-AO shadow deepening tucked under basalt overhangs
  col *= mix(1.0, contactAO, 1.0 - smoothstep(0.0, 0.42, waterDepth));

  // Translucent royal-cobalt tidal underglow pooling in open shallow channels (zero hard rim on outer night shores)
  float shallowBand = smoothstep(0.0, 0.08, waterDepth) * (1.0 - smoothstep(0.14, 0.68, waterDepth));
  float sanctuaryMask = 1.0 - smoothstep(18.0, 32.0, length(p));
  float puddleNoise = 0.0;
  if (shallowBand * sanctuaryMask > 0.001) {
    puddleNoise = noise2(p * 0.34 + vec2(2.3, -1.7));
  }
  float tidalGlow = shallowBand * (0.22 + 0.35 * puddleNoise) * sanctuaryMask + glowProx * (1.0 - smoothstep(0.04, 0.64, waterDepth)) * 0.92;
  float pulse = 0.88 + 0.12 * sin(t * 1.25 + p.x * 0.22);
  col += vec3(0.035, 0.17, 0.92) * tidalGlow * 0.72 * pulse;

  // Subtle shallow bioluminescent interference caustics keeping water reflections crisp & glassy
  float causticNear = 1.0 - smoothstep(14.0, 48.0, dist);
  if (causticNear > 0.01) {
    float c1 = noise2(p * 1.45 + vec2(t * 0.18, -t * 0.14));
    float c2 = noise2(p * 1.95 - vec2(t * 0.15, t * 0.19) + vec2(4.7, -2.3));
    float ridge = max(0.0, 1.0 - abs(c1 - c2) * 2.8);
    float caustic = ridge * ridge;
    float shallowPool = smoothstep(0.0, 0.06, waterDepth) * (1.0 - smoothstep(0.10, 0.40, waterDepth));
    float causticPool = clamp(shallowPool * sanctuaryMask + glowProx * 0.40, 0.0, 1.0);
    col += vec3(0.09, 0.36, 1.12) * caustic * causticPool * causticNear * 0.14;
  }

  // Crisp circular sub-cell star sparkles glinting softly in shallow glowing tidal sand (zero square pixel grid)
  if (dist < 38.0 && (shallowBand * sanctuaryMask + glowProx * 0.65) > 0.001) {
    vec2 cellId = floor(p * 9.5);
    vec2 cellUv = fract(p * 9.5) - 0.5;
    float cellRand = hash21(cellId);
    vec2 sparkOff = (vec2(hash21(cellId + 7.1), hash21(cellId + 13.7)) - 0.5) * 0.55;
    float sparkDist = length(cellUv - sparkOff);
    float sparkSpot = smoothstep(0.18, 0.02, sparkDist) * step(0.88, cellRand);
    float fleckMask = sparkSpot * (shallowBand * sanctuaryMask + glowProx * 0.65) * (1.0 - smoothstep(10.0, 38.0, dist));
    float fleckTwinkle = 0.45 + 0.55 * sin(t * 3.8 + cellRand * 45.0);
    col += vec3(0.40, 0.78, 1.42) * fleckMask * fleckTwinkle * 0.88;
  }

  // Interactive & ambient glowing cobalt ripple rings
  col += vec3(0.14, 0.44, 1.38) * rippleGlow * 0.95;

  // Shimmering broken golden-peach sun specular column & iridescent violet grazing sheen
  vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
  float ndoth = max(dot(normal, halfVec), 1e-4);
  float spec = pow(ndoth, 420.0);
  float midSpec = pow(ndoth, 95.0);
  float irisEdge = pow(ndoth, 36.0) * (1.0 - ndotv);
  col += vec3(1.52, 0.98, 0.60) * spec * 1.25;
  col += vec3(0.86, 0.48, 0.34) * midSpec * 0.24;
  col += vec3(0.58, 0.30, 0.72) * irisEdge * 0.18;

  // Seamless camera-relative directional horizon mist blend
  vec3 horizonCol = computeHorizonColor(vWorldPos - uCameraPos, uSunDir);
  float fogFactor = smoothstep(340.0, 1280.0, dist);
  col = mix(col, horizonCol, fogFactor);

  gl_FragColor = vec4(col, 1.0);
}
`;

export function createMirrorWater(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene
): MirrorWaterSystem {
  const geo = new THREE.CircleGeometry(1420, 128);

  const dpr = renderer.getPixelRatio();
  const initialWidth = Math.min(2560, Math.max(512, Math.floor(window.innerWidth * dpr)));
  const initialHeight = Math.min(1440, Math.max(288, Math.floor(window.innerHeight * dpr)));

  const renderTarget = new THREE.WebGLRenderTarget(initialWidth, initialHeight, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });

  const textureMatrix = new THREE.Matrix4();
  const reflectorPlane = new THREE.Plane();
  const normal = new THREE.Vector3();
  const reflectorWorldPosition = new THREE.Vector3();
  const cameraWorldPosition = new THREE.Vector3();
  const rotationMatrix = new THREE.Matrix4();
  const lookAtPosition = new THREE.Vector3(0, 0, -1);
  const clipPlane = new THREE.Vector4();
  const view = new THREE.Vector3();
  const target = new THREE.Vector3();
  const q = new THREE.Vector4();
  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const camFwd = new THREE.Vector3();
  const reflectionCamera = new THREE.PerspectiveCamera();

  const ripples: THREE.Vector4[] = Array.from(
    { length: MAX_RIPPLES },
    () => new THREE.Vector4(0, 0, -100, 0)
  );
  let activeRippleCount = 0;

  const fallbackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  fallbackTex.needsUpdate = true;

  const mat = new THREE.ShaderMaterial({
    vertexShader: WATER_VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT_SHADER,
    uniforms: {
      tReflection: { value: renderTarget.texture },
      tHeightMap: { value: fallbackTex },
      uHeightMapHalfExtent: { value: 140.0 },
      uHasHeightMap: { value: 0.0 },
      uTextureMatrix: { value: textureMatrix },
      uTime: { value: 0.0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uRipples: { value: ripples },
      uRippleCount: { value: 0 },
    },
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'MirrorWater';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = WATER_Y;
  mesh.updateMatrixWorld();
  scene.add(mesh);

  let nextAmbientRippleTime = 0.6;
  const ambientSpots: Array<[number, number]> = [
    [12.2, 5.2],   // Preset 1 right-foreground glowing cobalt lagoon
    [-12.8, -9.8], // Preset 2 northwest mirror lagoon
    [9.2, -13.5],  // Preset 4 sweeping mirror tide channel
    [14.0, -4.5],  // Preset 4 open eastern lagoon
    [-11.5, 5.6],  // Left coral cove
    [-16.2, -3.5],
  ];
  let ambientSpotIdx = 0;

  function addRipple(x: number, z: number, intensity = 1.0) {
    const nowTime = mat.uniforms.uTime.value;
    if (activeRippleCount < MAX_RIPPLES) {
      ripples[activeRippleCount].set(x, z, nowTime, intensity);
      activeRippleCount++;
    } else {
      let oldestIdx = 0;
      let oldestTime = ripples[0].z;
      for (let i = 1; i < MAX_RIPPLES; i++) {
        if (ripples[i].z < oldestTime) {
          oldestTime = ripples[i].z;
          oldestIdx = i;
        }
      }
      ripples[oldestIdx].set(x, z, nowTime, intensity);
    }
    mat.uniforms.uRippleCount.value = activeRippleCount;
  }

  return {
    mesh,
    addRipple,
    setHeightMap(texture: THREE.DataTexture, halfExtent: number) {
      mat.uniforms.tHeightMap.value = texture;
      mat.uniforms.uHeightMapHalfExtent.value = halfExtent;
      mat.uniforms.uHasHeightMap.value = 1.0;
    },
    setSize(width: number, height: number) {
      const pr = renderer.getPixelRatio();
      const rw = Math.min(2560, Math.max(512, Math.floor(width * pr)));
      const rh = Math.min(1440, Math.max(288, Math.floor(height * pr)));
      renderTarget.setSize(rw, rh);
    },
    update(time: number, camera: THREE.Camera) {
      mesh.position.set(camera.position.x, WATER_Y, camera.position.z);
      mesh.updateMatrixWorld();

      mat.uniforms.uTime.value = time;
      mat.uniforms.uCameraPos.value.copy(camera.position);

      let write = 0;
      for (let i = 0; i < activeRippleCount; i++) {
        const rp = ripples[i];
        const age = time - rp.z;
        if (rp.w > 0.001 && age >= 0 && age <= 6.5) {
          if (write !== i) {
            ripples[write].copy(rp);
          }
          write++;
        }
      }
      for (let i = write; i < activeRippleCount; i++) {
        ripples[i].set(0, 0, -100, 0);
      }
      activeRippleCount = write;
      mat.uniforms.uRippleCount.value = activeRippleCount;

      if (time >= nextAmbientRippleTime) {
        if (Math.hypot(camera.position.x, camera.position.z) > 45) {
          const ang = (ambientSpotIdx * 2.39996 + time * 0.17) % (Math.PI * 2);
          const dist = 6.0 + (ambientSpotIdx % 4) * 3.5;
          addRipple(
            camera.position.x + Math.cos(ang) * dist,
            camera.position.z + Math.sin(ang) * dist,
            0.72
          );
        } else {
          const spot = ambientSpots[ambientSpotIdx % ambientSpots.length];
          const jitterX = Math.sin(time * 3.1) * 0.9;
          const jitterZ = Math.cos(time * 2.7) * 0.9;
          addRipple(spot[0] + jitterX, spot[1] + jitterZ, 0.72);
        }
        ambientSpotIdx++;
        nextAmbientRippleTime = time + 1.85 + (ambientSpotIdx % 3) * 0.75;
      }
    },
    updateReflection(
      r: THREE.WebGLRenderer,
      s: THREE.Scene,
      camera: THREE.PerspectiveCamera
    ) {
      mesh.position.set(camera.position.x, WATER_Y, camera.position.z);
      mesh.updateMatrixWorld();
      camera.updateMatrixWorld();

      reflectorWorldPosition.setFromMatrixPosition(mesh.matrixWorld);
      cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);

      if (cameraWorldPosition.y > reflectorWorldPosition.y + 0.02) {
        camera.matrixWorld.extractBasis(camRight, camUp, camFwd);
        camFwd.negate();
        const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
        const tanH = tanV * camera.aspect;
        const minRayY = camFwd.y - Math.abs(camUp.y) * tanV - Math.abs(camRight.y) * tanH;
        if (minRayY > 0.015) return;
      }

      rotationMatrix.extractRotation(mesh.matrixWorld);

      normal.set(0, 0, 1).applyMatrix4(rotationMatrix);
      view.subVectors(reflectorWorldPosition, cameraWorldPosition);
      if (view.dot(normal) > 0) return;

      view.reflect(normal).negate().add(reflectorWorldPosition);

      rotationMatrix.extractRotation(camera.matrixWorld);
      lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPosition);

      target.subVectors(reflectorWorldPosition, lookAtPosition);
      target.reflect(normal).negate().add(reflectorWorldPosition);

      reflectionCamera.position.copy(view);
      reflectionCamera.up.set(0, 1, 0).applyMatrix4(rotationMatrix).reflect(normal);
      reflectionCamera.lookAt(target);
      reflectionCamera.far = camera.far;
      reflectionCamera.near = camera.near;
      reflectionCamera.fov = camera.fov;
      reflectionCamera.aspect = camera.aspect;
      reflectionCamera.updateMatrixWorld();
      reflectionCamera.projectionMatrix.copy(camera.projectionMatrix);

      textureMatrix.set(
        0.5, 0.0, 0.0, 0.5,
        0.0, 0.5, 0.0, 0.5,
        0.0, 0.0, 0.5, 0.5,
        0.0, 0.0, 0.0, 1.0
      );
      textureMatrix.multiply(reflectionCamera.projectionMatrix);
      textureMatrix.multiply(reflectionCamera.matrixWorldInverse);
      textureMatrix.multiply(mesh.matrixWorld);

      reflectorPlane.setFromNormalAndCoplanarPoint(normal, reflectorWorldPosition);
      reflectorPlane.applyMatrix4(reflectionCamera.matrixWorldInverse);
      clipPlane.set(
        reflectorPlane.normal.x,
        reflectorPlane.normal.y,
        reflectorPlane.normal.z,
        reflectorPlane.constant
      );

      const proj = reflectionCamera.projectionMatrix;
      q.x = (Math.sign(clipPlane.x) + proj.elements[8]) / proj.elements[0];
      q.y = (Math.sign(clipPlane.y) + proj.elements[9]) / proj.elements[5];
      q.z = -1.0;
      q.w = (1.0 + proj.elements[10]) / proj.elements[14];

      clipPlane.multiplyScalar(2.0 / clipPlane.dot(q));
      proj.elements[2] = clipPlane.x;
      proj.elements[6] = clipPlane.y;
      proj.elements[10] = clipPlane.z + 1.0 - 0.002;
      proj.elements[14] = clipPlane.w;

      mesh.visible = false;
      const currentTarget = r.getRenderTarget();
      const prevXr = r.xr.enabled;
      const prevAutoClear = r.autoClear;
      r.xr.enabled = false;
      r.autoClear = true;

      r.setRenderTarget(renderTarget);
      r.state.buffers.depth.setMask(true);
      r.render(s, reflectionCamera);

      r.xr.enabled = prevXr;
      r.autoClear = prevAutoClear;
      r.setRenderTarget(currentTarget);
      mesh.visible = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      fallbackTex.dispose();
      renderTarget.dispose();
      void renderer;
    },
  };
}
