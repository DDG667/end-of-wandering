import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  BIOLUM_GLOW_SPOTS,
  SATELLITE_ISLETS,
  SUN_DIR,
  fbm2D,
  getMainIsletHeight,
  getSatelliteIsletHeight,
  getTerrainHeight,
  seededRandom,
} from './config';
import type { BasaltPBRTextures } from './textures';
import { SKY_HORIZON_GLSL } from './sky';

export interface RockCollider {
  x: number;
  z: number;
  radius: number;
  topY: number;
  baseY?: number;
  kind?: 'plate' | 'crag' | 'monolith' | 'column' | 'crystal' | 'ruin';
  halfW?: number;
  halfD?: number;
  axX?: number;
  axZ?: number;
  azX?: number;
  azZ?: number;
}

export interface CoralAnchor {
  position: THREE.Vector3;
  normal: THREE.Vector3;
  scale: number;
  seed: number;
  isHero: boolean;
}

export interface AmethystAnchor {
  position: THREE.Vector3;
  normal: THREE.Vector3;
  scale: number;
  seed: number;
}

export interface TerrainSystem {
  group: THREE.Group;
  rockColliders: RockCollider[];
  coralAnchors: CoralAnchor[];
  amethystAnchors: AmethystAnchor[];
  bakeHeightMap: (coralPositions: THREE.Vector3[]) => {
    texture: THREE.DataTexture;
    halfExtent: number;
  };
  setCrystalPositions: (
    coralPositions: THREE.Vector3[],
    amethystPositions?: THREE.Vector3[]
  ) => void;
  update: (time: number, camera: THREE.Camera) => void;
  dispose: () => void;
}

const MAX_CORALS = 8;
const MAX_AMETHYST = 8;

const TERRAIN_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vNormal;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const TERRAIN_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform float uTime;
uniform sampler2D tRockNormal;
uniform sampler2D tRockDetail;
uniform vec3 uCoralPos[${MAX_CORALS}];
uniform float uCoralCount;
uniform vec3 uBiolumPos[${MAX_CORALS}];

varying vec3 vWorldPos;
varying vec3 vNormal;

${SKY_HORIZON_GLSL}

void main() {
  vec3 N0 = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  vec2 uvMacro = vWorldPos.xz * 0.24;
  vec2 uvMicro = vWorldPos.xz * 1.15;
  vec4 detMacro = texture2D(tRockDetail, uvMacro);
  vec4 detMicro = texture2D(tRockDetail, uvMicro);
  vec3 nMicro = texture2D(tRockNormal, uvMicro).xyz * 2.0 - 1.0;

  vec3 N = normalize(N0 + vec3(nMicro.x, 0.0, nMicro.y) * 0.22);
  float elev = vWorldPos.y;

  // Dark wet volcanic basalt silt underwater & shore -> dark indigo-slate meadow soil
  vec3 wetBasaltSand = vec3(0.005, 0.008, 0.018);
  vec3 dampShore = vec3(0.012, 0.017, 0.034);
  vec3 meadowSoil = vec3(0.052, 0.064, 0.120);

  vec3 albedo = mix(wetBasaltSand, dampShore, smoothstep(-0.08, 0.10, elev));
  albedo = mix(albedo, meadowSoil, smoothstep(0.10, 0.34, elev));
  albedo *= (0.72 + detMacro.r * 0.35) * (0.75 + detMicro.b * 0.35);

  float ndotl = max(dot(N, L), 0.0);
  float hemi = N.y * 0.5 + 0.5;
  vec3 skyAmb = mix(vec3(0.06, 0.08, 0.18), vec3(0.20, 0.23, 0.40), hemi);
  vec3 sunLight = vec3(0.92, 0.54, 0.36) * ndotl * 0.18;

  float wetness = 1.0 - smoothstep(0.0, 0.20, elev);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 1e-4), mix(24.0, 72.0, wetness)) * wetness * 0.12 * (0.35 + 0.65 * detMicro.g);

  // Bioluminescent cobalt patches radiating softly into damp shoreline soil
  vec3 biolum = vec3(0.0);
  for (int i = 0; i < ${MAX_CORALS}; i++) {
    if (float(i) < uCoralCount) {
      vec3 dVec = uCoralPos[i] - vWorldPos;
      float dc2 = dot(dVec, dVec);
      if (dc2 < 324.0) {
        biolum += vec3(0.06, 0.24, 0.96) * exp(-sqrt(dc2) * 0.42) * 0.72;
      }
    }
    vec2 dsVec = uBiolumPos[i].xz - vWorldPos.xz;
    float ds2 = dot(dsVec, dsVec);
    if (ds2 < 324.0) {
      biolum += vec3(0.05, 0.22, 0.90) * exp(-sqrt(ds2) * 0.45) * 0.46;
    }
  }

  vec3 col = albedo * (skyAmb + sunLight) + vec3(0.92, 0.62, 0.42) * spec + biolum;

  float dist = length(uCameraPos - vWorldPos);
  float fog = smoothstep(70.0, 360.0, dist);
  vec3 fogCol = computeHorizonColor(vWorldPos - uCameraPos, L);
  col = mix(col, fogCol, fog * 0.62);

  gl_FragColor = vec4(col, 1.0);
}
`;

const ROCK_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vNormal;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const ROCK_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform float uTime;
uniform sampler2D tRockNormal;
uniform sampler2D tRockDetail;
uniform vec3 uCoralPos[${MAX_CORALS}];
uniform float uCoralCount;
uniform vec3 uAmethystPos[${MAX_AMETHYST}];
uniform float uAmethystCount;

varying vec3 vWorldPos;
varying vec3 vNormal;

${SKY_HORIZON_GLSL}

void main() {
  vec3 N0 = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  // World-space triplanar blend weights
  vec3 n2 = abs(N0);
  n2 *= n2;
  vec3 blendW = n2 * n2;
  blendW /= max(blendW.x + blendW.y + blendW.z, 1e-4);

  // Two-scale triplanar sampling (macro strata fractures + fine volcanic basalt grain)
  float s1 = 0.42;
  float s2 = 1.35;

  vec4 det1 = vec4(0.0);
  vec4 det2 = vec4(0.0);
  vec3 nPerturb1 = vec3(0.0);
  vec3 nPerturb2 = vec3(0.0);

  if (blendW.x > 0.005) {
    vec2 uvYZ1 = vWorldPos.zy * s1;
    vec2 uvYZ2 = vWorldPos.zy * s2;
    det1 += texture2D(tRockDetail, uvYZ1) * blendW.x;
    det2 += texture2D(tRockDetail, uvYZ2) * blendW.x;
    vec3 tYZ1 = texture2D(tRockNormal, uvYZ1).xyz * 2.0 - 1.0;
    vec3 tYZ2 = texture2D(tRockNormal, uvYZ2).xyz * 2.0 - 1.0;
    nPerturb1 += vec3(0.0, tYZ1.y, tYZ1.x) * blendW.x;
    nPerturb2 += vec3(0.0, tYZ2.y, tYZ2.x) * blendW.x;
  }
  if (blendW.y > 0.005) {
    vec2 uvXZ1 = vWorldPos.xz * s1;
    vec2 uvXZ2 = vWorldPos.xz * s2;
    det1 += texture2D(tRockDetail, uvXZ1) * blendW.y;
    det2 += texture2D(tRockDetail, uvXZ2) * blendW.y;
    vec3 tXZ1 = texture2D(tRockNormal, uvXZ1).xyz * 2.0 - 1.0;
    vec3 tXZ2 = texture2D(tRockNormal, uvXZ2).xyz * 2.0 - 1.0;
    nPerturb1 += vec3(tXZ1.x, 0.0, tXZ1.y) * blendW.y;
    nPerturb2 += vec3(tXZ2.x, 0.0, tXZ2.y) * blendW.y;
  }
  if (blendW.z > 0.005) {
    vec2 uvXY1 = vWorldPos.xy * s1;
    vec2 uvXY2 = vWorldPos.xy * s2;
    det1 += texture2D(tRockDetail, uvXY1) * blendW.z;
    det2 += texture2D(tRockDetail, uvXY2) * blendW.z;
    vec3 tXY1 = texture2D(tRockNormal, uvXY1).xyz * 2.0 - 1.0;
    vec3 tXY2 = texture2D(tRockNormal, uvXY2).xyz * 2.0 - 1.0;
    nPerturb1 += vec3(tXY1.x, tXY1.y, 0.0) * blendW.z;
    nPerturb2 += vec3(tXY2.x, tXY2.y, 0.0) * blendW.z;
  }

  vec3 N = normalize(N0 + nPerturb1 * 0.42 + nPerturb2 * 0.26);

  // Combined PBR channels
  float tonal = det1.r * 0.58 + det2.r * 0.42;
  float roughness = clamp(det1.g * 0.55 + det2.g * 0.45, 0.24, 0.92);
  float creviceAO = clamp(det1.b * 0.65 + det2.b * 0.35, 0.16, 1.0);
  float edgeWear = clamp(det1.a * 0.65 + det2.a * 0.35, 0.0, 1.0);

  // Dark weathered volcanic basalt charcoal with pale worn lip highlights
  vec3 rockDark = vec3(0.007, 0.009, 0.018);
  vec3 rockSlate = vec3(0.022, 0.026, 0.044);
  vec3 rockBase = mix(rockDark, rockSlate, tonal) * creviceAO;
  rockBase += vec3(0.015, 0.017, 0.026) * edgeWear * smoothstep(0.15, 0.85, N.y + 0.25);

  // Contact ground-AO darkening near waterline / base undersides so boulders anchor solidly
  float undersideAO = smoothstep(-0.18, 0.22, N0.y);
  float shoreGroundAO = mix(0.68, 1.0, smoothstep(-0.08, 0.32, vWorldPos.y));
  rockBase *= mix(0.45, 1.0, undersideAO) * shoreGroundAO;

  float ndotl = max(dot(N, L), 0.0);
  float hemi = N.y * 0.5 + 0.5;
  vec3 skyAmb = mix(vec3(0.065, 0.085, 0.19), vec3(0.20, 0.24, 0.42), hemi);

  // Warm sunset grazing rim & crisp cliff-edge catchlight
  float fresnel = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-4), 3.6);
  float sunRim = pow(max(dot(reflect(-V, N), L), 1e-4), 10.0) * fresnel;
  vec3 sunCol = vec3(0.84, 0.45, 0.29) * (ndotl * 0.32 + sunRim * 0.55) * creviceAO;

  // Wet shoreline roughness tightening below 0.26m
  float wetBand = 1.0 - smoothstep(0.02, 0.26, vWorldPos.y);
  float effRoughness = mix(roughness, 0.18, wetBand * 0.82);
  float shininess = mix(95.0, 12.0, effRoughness);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 1e-4), shininess) * mix(0.48, 0.08, effRoughness) * creviceAO;
  float skyWetRefl = fresnel * (0.08 + wetBand * 0.46) * (1.0 - effRoughness * 0.5);

  // Soft cobalt tidal under-glow reflecting gently off wet shoreline rocks
  float waterRim = exp(-abs(vWorldPos.y - 0.03) * 12.5) * max(0.0, 0.65 - N.y * 0.45);
  vec3 cobaltBounce = vec3(0.04, 0.20, 0.92) * waterRim * 0.22 * creviceAO;

  // Localized coral blue bounce light
  vec3 crystalBounce = vec3(0.0);
  for (int i = 0; i < ${MAX_CORALS}; i++) {
    if (float(i) >= uCoralCount) break;
    vec3 delta = uCoralPos[i] - vWorldPos;
    float d2 = dot(delta, delta);
    if (d2 > 324.0) continue;
    float d = sqrt(d2);
    float atten = exp(-d * 0.45);
    float facing = max(dot(N, normalize(delta + vec3(0.0, 0.25, 0.0))), 0.10);
    crystalBounce += vec3(0.06, 0.26, 1.08) * atten * facing * 0.82 * creviceAO;
  }

  // Subtle royal violet bounce right beside foreground amethyst crystal clusters
  for (int i = 0; i < ${MAX_AMETHYST}; i++) {
    if (float(i) >= uAmethystCount) break;
    vec3 delta = uAmethystPos[i] - vWorldPos;
    float d2 = dot(delta, delta);
    if (d2 > 49.0) continue;
    float d = sqrt(d2);
    float atten = exp(-d * 1.25);
    float facing = max(dot(N, normalize(delta + vec3(0.0, 0.12, 0.0))), 0.12);
    crystalBounce += vec3(0.28, 0.14, 0.85) * atten * facing * 0.42;
  }

  vec3 col = rockBase * skyAmb + sunCol;
  col += vec3(0.92, 0.60, 0.42) * spec;
  col += vec3(0.16, 0.26, 0.58) * skyWetRefl;
  col += cobaltBounce + crystalBounce;

  // Atmospheric horizon mist matching sky dome
  float dist = length(uCameraPos - vWorldPos);
  float fog = smoothstep(80.0, 400.0, dist);
  vec3 fogCol = computeHorizonColor(vWorldPos - uCameraPos, L);
  col = mix(col, fogCol, fog * 0.58);

  gl_FragColor = vec4(col, 1.0);
}
`;

/**
 * Splits normals across sharp creases > creaseAngleDeg while keeping shallow-angle surfaces smooth,
 * giving sculpted crags razor-sharp chiseled rock ridges with zero clay-blob smoothing.
 */
function buildCreaseSplitGeometry(indexedGeo: THREE.BufferGeometry, creaseAngleDeg = 32): THREE.BufferGeometry {
  const cosThreshold = Math.cos((creaseAngleDeg * Math.PI) / 180);
  const posAttr = indexedGeo.attributes.position;
  const idx = indexedGeo.index;
  if (!idx) return indexedGeo;

  const triCount = idx.count / 3;
  const faceNormals: THREE.Vector3[] = [];
  const vertTris = new Map<number, number[]>();

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();

  for (let t = 0; t < triCount; t++) {
    const i0 = idx.getX(t * 3);
    const i1 = idx.getX(t * 3 + 1);
    const i2 = idx.getX(t * 3 + 2);

    a.fromBufferAttribute(posAttr, i0);
    b.fromBufferAttribute(posAttr, i1);
    c.fromBufferAttribute(posAttr, i2);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    const fn = new THREE.Vector3().crossVectors(ab, ac).normalize();
    faceNormals.push(fn);

    for (const vi of [i0, i1, i2]) {
      let arr = vertTris.get(vi);
      if (!arr) {
        arr = [];
        vertTris.set(vi, arr);
      }
      arr.push(t);
    }
  }

  const outPositions = new Float32Array(triCount * 9);
  const outNormals = new Float32Array(triCount * 9);
  const accum = new THREE.Vector3();

  for (let t = 0; t < triCount; t++) {
    const fn = faceNormals[t];
    for (let k = 0; k < 3; k++) {
      const vi = idx.getX(t * 3 + k);
      const outIdx = (t * 3 + k) * 3;
      outPositions[outIdx] = posAttr.getX(vi);
      outPositions[outIdx + 1] = posAttr.getY(vi);
      outPositions[outIdx + 2] = posAttr.getZ(vi);

      accum.copy(fn);
      const neighbors = vertTris.get(vi)!;
      for (let n = 0; n < neighbors.length; n++) {
        const nt = neighbors[n];
        if (nt === t) continue;
        const nfn = faceNormals[nt];
        if (fn.dot(nfn) >= cosThreshold) {
          accum.add(nfn);
        }
      }
      accum.normalize();
      outNormals[outIdx] = accum.x;
      outNormals[outIdx + 1] = accum.y;
      outNormals[outIdx + 2] = accum.z;
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(outPositions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(outNormals, 3));
  return out;
}

/**
 * Builds a 32-sided angular, fractured tabular basalt slab with stepped cliff strata
 * and a crisp split-normal bevel lip so top plates and side cleavage planes read sharply.
 */
function createTabularBasaltPlateGeometry(
  seed: number,
  radiusX: number,
  thickness: number,
  radiusZ: number
): THREE.BufferGeometry {
  const rand = seededRandom(seed);
  const sides = 28 + Math.floor(rand() * 9);
  const outlineX: number[] = [];
  const outlineZ: number[] = [];

  for (let i = 0; i < sides; i++) {
    const baseAngle = (i / sides) * Math.PI * 2;
    const jitterAngle = baseAngle + (rand() - 0.5) * (Math.PI / sides) * 0.55;
    const ux = Math.cos(jitterAngle);
    const uz = -Math.sin(jitterAngle);
    const polyStep = fbm2D(ux * 2.1 + seed * 0.13, uz * 2.1 - seed * 0.17, 3);
    const cleavageNotch = Math.abs(fbm2D(ux * 4.2 + seed * 0.31, uz * 4.2, 2)) > 0.34 ? -0.14 : 0.04;
    const rFactor = 0.78 + polyStep * 0.34 + cleavageNotch + (rand() - 0.5) * 0.08;
    outlineX.push(ux * radiusX * rFactor);
    outlineZ.push(uz * radiusZ * rFactor);
  }

  const positions: number[] = [];
  const indices: number[] = [];

  const topRelief = (x: number, z: number) =>
    fbm2D(x * 0.9 + seed, z * 0.9 - seed, 2) * Math.min(0.045, thickness * 0.16);

  // 1) Separate Top Cap + crisp chamfer lip (uses smooth upward/beveled normals)
  const capCenterIdx = positions.length / 3;
  positions.push(0, thickness + topRelief(0, 0), 0);

  const capRingScales = [0.58, 0.93, 1.0];
  const capRingYs = [thickness, thickness * 0.985, thickness * 0.925];

  for (let r = 0; r < capRingScales.length; r++) {
    const sc = capRingScales[r];
    const baseY = capRingYs[r];
    for (let i = 0; i < sides; i++) {
      const x = outlineX[i] * sc;
      const z = outlineZ[i] * sc;
      const y = baseY + topRelief(x, z) * (r === 2 ? 0.45 : 1.0);
      positions.push(x, y, z);
    }
  }

  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    indices.push(capCenterIdx, capCenterIdx + 1 + i, capCenterIdx + 1 + next);
  }
  for (let r = 0; r < capRingScales.length - 1; r++) {
    const aStart = capCenterIdx + 1 + r * sides;
    const bStart = capCenterIdx + 1 + (r + 1) * sides;
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      indices.push(aStart + i, bStart + i, bStart + next, aStart + i, bStart + next, aStart + next);
    }
  }

  // 2) Duplicate rim ring to split normals cleanly for steep stepped vertical cliff walls
  const wallStartIdx = positions.length / 3;
  const wallRings = [
    { scale: 1.0, y: thickness * 0.925, hasRelief: true },
    { scale: 1.02, y: thickness * 0.54, hasRelief: false },
    { scale: 1.07, y: thickness * 0.44, hasRelief: false },
    { scale: 1.12, y: -0.28, hasRelief: false },
  ];

  for (let r = 0; r < wallRings.length; r++) {
    const wr = wallRings[r];
    for (let i = 0; i < sides; i++) {
      const x = outlineX[i] * wr.scale;
      const z = outlineZ[i] * wr.scale;
      const y = wr.y + (wr.hasRelief ? topRelief(x, z) * 0.45 : 0);
      positions.push(x, y, z);
    }
  }

  for (let r = 0; r < wallRings.length - 1; r++) {
    const aStart = wallStartIdx + r * sides;
    const bStart = wallStartIdx + (r + 1) * sides;
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      indices.push(aStart + i, bStart + i, bStart + next, aStart + i, bStart + next, aStart + next);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates an angular cleaved volcanic crag with 8 asymmetric planar cuts,
 * ridged fractures, stepped basalt strata, and crease-split normals for sharp cliffs.
 */
function createChiseledCragGeometry(
  seed: number,
  sx: number,
  sy: number,
  sz: number
): THREE.BufferGeometry {
  const raw = new THREE.IcosahedronGeometry(1.0, 4);
  const indexed = mergeVertices(raw, 1e-4);
  raw.dispose();

  const rand = seededRandom(seed);
  const pos = indexed.attributes.position;

  const planes: Array<{ n: THREE.Vector3; d: number }> = [];
  for (let p = 0; p < 8; p++) {
    const n = new THREE.Vector3(
      (rand() - 0.5) * 1.65,
      0.22 + rand() * 0.95,
      (rand() - 0.5) * 1.65
    ).normalize();
    planes.push({ n, d: 0.34 + rand() * 0.30 });
  }

  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i));

    // Asymmetric cliff vs sloping talus base
    v.y = v.y * 0.86 + 0.16;
    if (v.y < -0.25) v.y = -0.25 + (v.y + 0.25) * 0.28;
    if (v.x > 0) v.x *= 1.12;

    for (const pl of planes) {
      const dist = v.dot(pl.n) - pl.d;
      if (dist > 0) {
        v.addScaledVector(pl.n, -dist * 0.92);
      }
    }

    // Ridged Voronoi-like basalt vertical fracture + stepped horizontal cliff shelves
    const ridge1 = 1.0 - Math.abs(fbm2D(v.x * 2.4 + seed * 0.17, v.z * 2.4 - seed * 0.23, 3));
    const ridgeDisplacement = (ridge1 - 0.55) * 0.18;
    const stepY = Math.round(v.y * 5.5) / 5.5;
    v.y = v.y * 0.78 + stepY * 0.22;

    pos.setXYZ(
      i,
      (v.x + ridgeDisplacement * (v.x >= 0 ? 1 : -1)) * sx,
      v.y * sy,
      (v.z - ridgeDisplacement * 0.65) * sz
    );
  }

  const splitGeo = buildCreaseSplitGeometry(indexed, 32);
  indexed.dispose();
  return splitGeo;
}

function buildTerrainPatchGeometry(
  halfSize: number,
  segments: number,
  heightFn: (x: number, z: number) => number,
  offsetX = 0,
  offsetZ = 0
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(halfSize * 2, halfSize * 2, segments, segments);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const wx = pos.getX(i) + offsetX;
    const wz = pos.getZ(i) + offsetZ;
    pos.setXYZ(i, wx, heightFn(wx, wz), wz);
  }
  geo.computeVertexNormals();
  return geo;
}

export function createTerrainAndRocks(
  scene: THREE.Scene,
  textures: BasaltPBRTextures
): TerrainSystem {
  const group = new THREE.Group();
  group.name = 'TerrainAndRocks';

  const coralUniformArray = Array.from({ length: MAX_CORALS }, () => new THREE.Vector3());
  const amethystUniformArray = Array.from({ length: MAX_AMETHYST }, () => new THREE.Vector3());
  const biolumUniformArray = Array.from({ length: MAX_CORALS }, (_, i) =>
    i < BIOLUM_GLOW_SPOTS.length ? BIOLUM_GLOW_SPOTS[i].clone() : new THREE.Vector3()
  );

  const terrainMat = new THREE.ShaderMaterial({
    vertexShader: TERRAIN_VERTEX_SHADER,
    fragmentShader: TERRAIN_FRAGMENT_SHADER,
    uniforms: {
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      tRockNormal: { value: textures.normalMap },
      tRockDetail: { value: textures.detailMap },
      uCoralPos: { value: coralUniformArray },
      uCoralCount: { value: 0 },
      uBiolumPos: { value: biolumUniformArray },
    },
  });

  const rockMat = new THREE.ShaderMaterial({
    vertexShader: ROCK_VERTEX_SHADER,
    fragmentShader: ROCK_FRAGMENT_SHADER,
    uniforms: {
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      tRockNormal: { value: textures.normalMap },
      tRockDetail: { value: textures.detailMap },
      uCoralPos: { value: coralUniformArray },
      uCoralCount: { value: 0 },
      uAmethystPos: { value: amethystUniformArray },
      uAmethystCount: { value: 0 },
    },
  });

  const mainGeo = buildTerrainPatchGeometry(36, 200, getMainIsletHeight);
  const mainMesh = new THREE.Mesh(mainGeo, terrainMat);
  mainMesh.name = 'MainIsletTerrain';
  group.add(mainMesh);

  const satelliteMeshes: THREE.Mesh[] = [];
  for (const islet of SATELLITE_ISLETS) {
    const sGeo = buildTerrainPatchGeometry(
      islet.radius * 1.45,
      48,
      (wx, wz) => getSatelliteIsletHeight(wx, wz, islet),
      islet.x,
      islet.z
    );
    const sMesh = new THREE.Mesh(sGeo, terrainMat);
    group.add(sMesh);
    satelliteMeshes.push(sMesh);
  }

  const rockColliders: RockCollider[] = [];
  const coralAnchors: CoralAnchor[] = [];
  const amethystAnchors: AmethystAnchor[] = [];
  const rockGeometries: THREE.BufferGeometry[] = [];
  const rand = seededRandom(5509);

  interface PlateSpec {
    x: number;
    z: number;
    rx: number;
    th: number;
    rz: number;
    rotY: number;
    yOff?: number;
    hasCoral?: boolean;
    coralScale?: number;
    isHeroCoral?: boolean;
  }

  const plateSpecs: PlateSpec[] = [
    // Interlocking weathered flat basalt walkway slabs leading from bottom-center into meadow (step_67_shot_1)
    { x: 9.2, z: 10.6, rx: 3.1, th: 0.24, rz: 2.3, rotY: 0.35, yOff: 0.04 },
    { x: 6.4, z: 8.8, rx: 2.8, th: 0.25, rz: 2.2, rotY: -0.25, yOff: 0.04 },
    { x: 3.8, z: 7.2, rx: 2.6, th: 0.22, rz: 2.0, rotY: 0.62, yOff: 0.04 },
    { x: 1.0, z: 5.8, rx: 2.5, th: 0.20, rz: 1.9, rotY: -0.45, yOff: 0.03 },
    { x: -2.0, z: 5.4, rx: 2.7, th: 0.20, rz: 2.0, rotY: 0.18, yOff: 0.02 },
    { x: -5.2, z: 6.2, rx: 2.4, th: 0.22, rz: 1.8, rotY: 0.90, yOff: 0.02 },

    // Low jagged basalt shoreline rim bordering the open right-hand glowing cobalt lagoon (step_67_shot_1 bottom-right)
    { x: 8.6, z: 7.4, rx: 1.8, th: 0.14, rz: 1.4, rotY: -0.35, yOff: 0.01 },
    { x: 8.4, z: 12.6, rx: 2.1, th: 0.16, rz: 1.7, rotY: 0.85, yOff: 0.01 },
    { x: 5.2, z: 12.8, rx: 2.0, th: 0.15, rz: 1.6, rotY: -0.40, yOff: 0.01 },
    // Far-right framing ledge with hero coral (step_67_shot_1 far-right border)
    { x: 15.2, z: 8.6, rx: 2.4, th: 0.26, rz: 1.9, rotY: -0.52, yOff: 0.05, hasCoral: true, coralScale: 1.15, isHeroCoral: true },

    // Left-sunset cove & coral sanctuary ledges (step_67_shot_1 far-left & mid-left)
    { x: -8.6, z: 2.2, rx: 2.8, th: 0.28, rz: 2.1, rotY: 0.45, yOff: 0.08, hasCoral: true, coralScale: 1.32, isHeroCoral: true },
    { x: -11.4, z: 0.2, rx: 2.6, th: 0.24, rz: 1.9, rotY: -0.35, yOff: 0.05, hasCoral: true, coralScale: 1.08, isHeroCoral: true },
    { x: -7.2, z: 4.8, rx: 2.4, th: 0.20, rz: 1.8, rotY: 1.05, yOff: 0.03 },
    { x: -10.8, z: 4.2, rx: 2.2, th: 0.18, rz: 1.7, rotY: 0.15, yOff: 0.02 },
    { x: -14.8, z: -2.2, rx: 2.8, th: 0.26, rz: 2.1, rotY: 0.72, yOff: 0.06, hasCoral: true, coralScale: 1.15, isHeroCoral: true },
    { x: -16.8, z: 3.4, rx: 2.5, th: 0.22, rz: 1.9, rotY: -0.60, yOff: 0.04, hasCoral: true, coralScale: 0.95, isHeroCoral: true },

    // Northwest mirror lagoon rim & northern shore plates
    { x: -6.8, z: -6.8, rx: 2.7, th: 0.24, rz: 2.0, rotY: -0.40, yOff: 0.05, hasCoral: true, coralScale: 1.12, isHeroCoral: true },
    { x: -2.6, z: -9.4, rx: 2.5, th: 0.22, rz: 1.9, rotY: 0.35, yOff: 0.04 },
    { x: 2.4, z: -10.6, rx: 2.8, th: 0.24, rz: 2.1, rotY: -0.20, yOff: 0.04, hasCoral: true, coralScale: 1.0, isHeroCoral: true },
    { x: 7.4, z: -9.8, rx: 2.6, th: 0.26, rz: 2.0, rotY: 0.55, yOff: 0.05 },
    { x: 12.6, z: -7.4, rx: 2.9, th: 0.24, rz: 2.1, rotY: -0.65, yOff: 0.05, hasCoral: true, coralScale: 1.05, isHeroCoral: true },
    { x: 16.4, z: -3.2, rx: 2.7, th: 0.22, rz: 2.0, rotY: 0.15, yOff: 0.04 },

    // Interior stepping plates partially nestled in the white meadow
    { x: 3.6, z: 2.2, rx: 1.9, th: 0.16, rz: 1.5, rotY: 0.40, yOff: -0.02 },
    { x: -1.8, z: -1.6, rx: 2.0, th: 0.16, rz: 1.6, rotY: -0.70, yOff: -0.02 },
    { x: 6.2, z: -2.4, rx: 1.9, th: 0.16, rz: 1.5, rotY: 1.10, yOff: -0.02 },
    { x: -4.2, z: 2.0, rx: 1.8, th: 0.15, rz: 1.4, rotY: 0.25, yOff: -0.02 },
  ];

  // Outer perimeter flat shelves (avoid opening NW lagoon & right-hand Preset 1 tidal basin)
  for (let i = 0; i < 20; i++) {
    const ang = (i / 20) * Math.PI * 2 + (rand() - 0.5) * 0.15;
    const rx = Math.cos(ang) * (18.2 + rand() * 4.8);
    const rz = Math.sin(ang) * (14.4 + rand() * 4.2);
    if (rx < -8 && rz < -6) continue;
    if (rx > 8 && rz > 0 && rz < 11) continue;
    plateSpecs.push({
      x: rx,
      z: rz,
      rx: 1.5 + rand() * 1.3,
      th: 0.15 + rand() * 0.12,
      rz: 1.2 + rand() * 1.0,
      rotY: rand() * Math.PI * 2,
      yOff: -0.02,
    });
  }

  // Stepped coastal basalt ledges on right-midground rocky headland (26, -36)
  plateSpecs.push(
    { x: 23.5, z: -34.2, rx: 2.3, th: 0.24, rz: 1.8, rotY: 0.45, yOff: 0.02 },
    { x: 28.2, z: -37.8, rx: 2.5, th: 0.26, rz: 1.9, rotY: -0.52, yOff: 0.04 },
    { x: 25.0, z: -32.4, rx: 1.9, th: 0.20, rz: 1.5, rotY: 1.15, yOff: 0.01 }
  );

  // Themed coastal basalt shelves tailored to each satellite islet archetype
  for (const islet of SATELLITE_ISLETS) {
    if (islet.isCrag) continue;
    const distFromOrigin = Math.hypot(islet.x, islet.z);

    if (islet.theme === 'ruin-sanctuary') {
      // Interlocking temple terrace plaza slabs across the flattened plateau
      for (let s = 0; s < 4; s++) {
        const ang = (s / 4) * Math.PI * 2 + islet.seed * 0.33;
        const dist = s === 0 ? islet.radius * 0.06 : islet.radius * (0.24 + (s % 2) * 0.22);
        plateSpecs.push({
          x: islet.x + Math.cos(ang) * dist,
          z: islet.z + Math.sin(ang) * dist,
          rx: 2.0 + rand() * 0.9,
          th: 0.20 + rand() * 0.10,
          rz: 1.65 + rand() * 0.75,
          rotY: rand() * Math.PI * 2,
          yOff: 0.03,
          hasCoral: islet.hasCoral && s === 1 && distFromOrigin < 85,
          coralScale: 1.08 + rand() * 0.22,
        });
      }
    } else if (islet.theme === 'lupine-meadow') {
      // Just 2 low weathered shoreline ledges leaving the sweeping flower hill open
      for (let s = 0; s < 2; s++) {
        const ang = s * Math.PI + islet.seed * 0.52;
        const dist = islet.radius * 0.68;
        plateSpecs.push({
          x: islet.x + Math.cos(ang) * dist,
          z: islet.z + Math.sin(ang) * dist,
          rx: 1.45 + rand() * 0.6,
          th: 0.14 + rand() * 0.08,
          rz: 1.15 + rand() * 0.5,
          rotY: rand() * Math.PI * 2,
          yOff: 0.0,
        });
      }
    } else if (islet.theme === 'coral-atoll') {
      // Curved rim shelves cradling the carved inner tide-pool
      const rot = islet.seed * 0.73;
      for (let s = 0; s < 3; s++) {
        const ang = rot + Math.PI + (s - 1) * 1.18;
        const dist = islet.radius * (0.58 + rand() * 0.14);
        plateSpecs.push({
          x: islet.x + Math.cos(ang) * dist,
          z: islet.z + Math.sin(ang) * dist,
          rx: 1.85 + rand() * 0.85,
          th: 0.18 + rand() * 0.10,
          rz: 1.45 + rand() * 0.65,
          rotY: ang + Math.PI * 0.5,
          yOff: 0.02,
          hasCoral: s < 2,
          coralScale: 1.2 + rand() * 0.35,
        });
      }
    } else if (islet.theme === 'basalt-columns') {
      // 2 low basal apron shelves at perimeter; center reserved for hexagonal column fortress
      for (let s = 0; s < 2; s++) {
        const ang = s * Math.PI + islet.seed * 0.39;
        const dist = islet.radius * 0.62;
        plateSpecs.push({
          x: islet.x + Math.cos(ang) * dist,
          z: islet.z + Math.sin(ang) * dist,
          rx: 1.7 + rand() * 0.8,
          th: 0.18 + rand() * 0.10,
          rz: 1.35 + rand() * 0.6,
          rotY: rand() * Math.PI * 2,
          yOff: 0.02,
          hasCoral: s === 0,
          coralScale: 1.12,
        });
      }
    } else {
      // amethyst-geode / volcanic-cliff perimeter basalt shelves
      for (let s = 0; s < 2; s++) {
        const ang = (s / 2) * Math.PI * 2 + islet.seed * 0.41;
        const dist = islet.radius * (0.50 + rand() * 0.22);
        plateSpecs.push({
          x: islet.x + Math.cos(ang) * dist,
          z: islet.z + Math.sin(ang) * dist,
          rx: 1.55 + rand() * 0.95,
          th: 0.18 + rand() * 0.12,
          rz: 1.25 + rand() * 0.8,
          rotY: rand() * Math.PI * 2,
          yOff: 0.02,
          hasCoral: islet.hasCoral && s === 0 && distFromOrigin < 85,
          coralScale: 1.05 + rand() * 0.25,
        });
      }
    }
  }

  const rockBuckets = new Map<string, THREE.BufferGeometry[]>();
  const addRockChunk = (x: number, z: number, bakedGeo: THREE.BufferGeometry) => {
    const key =
      Math.abs(x) < 30 && Math.abs(z) < 26
        ? `main_${x >= 0 ? 'p' : 'n'}${z >= 0 ? 'p' : 'n'}`
        : `cell_${Math.floor(x / 36)}_${Math.floor(z / 36)}`;
    let bucket = rockBuckets.get(key);
    if (!bucket) {
      bucket = [];
      rockBuckets.set(key, bucket);
    }
    bucket.push(bakedGeo);
  };

  for (let i = 0; i < plateSpecs.length; i++) {
    const spec = plateSpecs[i];
    const groundY = getTerrainHeight(spec.x, spec.z);
    const pGeo = createTabularBasaltPlateGeometry(900 + i * 19, spec.rx, spec.th, spec.rz);

    const mesh = new THREE.Mesh(pGeo, rockMat);
    const baseY = Math.max(groundY, -0.08) + (spec.yOff ?? 0);
    mesh.position.set(spec.x, baseY, spec.z);
    mesh.rotation.y = spec.rotY;
    mesh.updateMatrixWorld(true);

    const baked = pGeo.index ? pGeo.toNonIndexed() : pGeo.clone();
    pGeo.dispose();
    baked.applyMatrix4(mesh.matrixWorld);
    addRockChunk(spec.x, spec.z, baked);

    const topY = baseY + spec.th;
    rockColliders.push({
      x: spec.x,
      z: spec.z,
      radius: Math.max(spec.rx, spec.rz) * 0.92,
      topY,
      baseY,
      kind: 'plate',
    });

    if (spec.hasCoral) {
      coralAnchors.push({
        position: new THREE.Vector3(spec.x, topY - 0.04, spec.z),
        normal: new THREE.Vector3(0, 1, 0),
        scale: spec.coralScale ?? 1.0,
        seed: 3100 + i * 31,
        isHero: Boolean(spec.isHeroCoral),
      });
    }
  }

  interface CragSpec {
    x: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    rotY: number;
    tiltX?: number;
    tiltZ?: number;
    yOff?: number;
    amethystOffsets?: Array<{ dx: number; dy: number; dz: number; nx: number; ny: number; nz: number; scale: number }>;
    hasCoral?: boolean;
    coralScale?: number;
  }

  const cragSpecs: CragSpec[] = [
    // Far-left sweeping multi-tiered jagged coastal cliff headland framing Sunset left edge (step_67_shot_1 far-left)
    { x: -64.0, z: -6.0, sx: 14.5, sy: 12.8, sz: 11.5, rotY: 0.55, tiltZ: -0.15, yOff: -1.8 },
    { x: -53.0, z: -18.0, sx: 11.2, sy: 10.6, sz: 8.2, rotY: 0.42, tiltZ: -0.14, yOff: -1.6 },
    {
      x: -45.5,
      z: -15.5,
      sx: 6.8,
      sy: 5.4,
      sz: 5.4,
      rotY: -0.32,
      tiltZ: -0.22,
      yOff: -1.0,
      hasCoral: true,
      coralScale: 1.55,
      amethystOffsets: [{ dx: 2.2, dy: 2.1, dz: 1.5, nx: 0.55, ny: 0.68, nz: 0.48, scale: 1.45 }],
    },
    { x: -59.5, z: -22.0, sx: 8.2, sy: 6.8, sz: 6.5, rotY: 1.05, tiltX: 0.12, yOff: -1.2 },
    {
      x: -41.0,
      z: -14.0,
      sx: 5.2,
      sy: 2.2,
      sz: 4.2,
      rotY: 0.65,
      yOff: -0.5,
      hasCoral: true,
      coralScale: 1.15,
      amethystOffsets: [{ dx: 1.6, dy: 0.95, dz: 1.1, nx: 0.52, ny: 0.72, nz: 0.46, scale: 1.18 }],
    },

    // Right-midground multi-tiered angular rocky headland (primary spire + companion sea-stack + buttress)
    {
      x: 26.0,
      z: -36.0,
      sx: 5.8,
      sy: 4.8,
      sz: 4.2,
      rotY: -0.45,
      tiltZ: 0.22,
      yOff: -0.45,
      amethystOffsets: [
        { dx: -1.8, dy: 2.0, dz: 1.3, nx: -0.52, ny: 0.70, nz: 0.48, scale: 1.35 },
        { dx: 1.5, dy: 1.4, dz: 1.4, nx: 0.45, ny: 0.72, nz: 0.52, scale: 1.12 },
      ],
    },
    {
      x: 29.8,
      z: -33.2,
      sx: 3.4,
      sy: 3.5,
      sz: 2.8,
      rotY: 0.62,
      tiltZ: -0.24,
      yOff: -0.3,
      hasCoral: true,
      coralScale: 1.35,
      amethystOffsets: [{ dx: -1.1, dy: 1.5, dz: 0.9, nx: -0.48, ny: 0.72, nz: 0.50, scale: 1.08 }],
    },
    {
      x: 22.2,
      z: -38.6,
      sx: 3.2,
      sy: 2.1,
      sz: 2.5,
      rotY: -0.95,
      tiltX: 0.14,
      yOff: -0.2,
      hasCoral: true,
      coralScale: 1.05,
    },

    // Preset 2 (pillar) right-foreground chiseled basalt boulder holding amethyst clusters (step_69_shot_1 bottom-right!)
    {
      x: -0.74,
      z: -4.32,
      sx: 2.05,
      sy: 1.15,
      sz: 1.60,
      rotY: 0.68,
      tiltX: -0.16,
      tiltZ: 0.14,
      yOff: -0.05,
      amethystOffsets: [
        { dx: -0.25, dy: 0.56, dz: 0.68, nx: -0.22, ny: 0.58, nz: 0.78, scale: 1.38 },
        { dx: 0.58, dy: 0.70, dz: 0.22, nx: 0.48, ny: 0.78, nz: 0.40, scale: 1.12 },
      ],
    },
    // Preset 2 (pillar) left-foreground low shore boulder with small glowing coral sprig (step_69_shot_1 mid-left shore)
    {
      x: -4.95,
      z: -2.10,
      sx: 1.80,
      sy: 0.85,
      sz: 1.40,
      rotY: -0.42,
      tiltZ: -0.18,
      yOff: 0.0,
      hasCoral: true,
      coralScale: 0.92,
    },
    // Secondary foreground/cove angular basalt wedges with amethyst crystals
    {
      x: -5.4,
      z: -3.4,
      sx: 1.9,
      sy: 1.12,
      sz: 1.45,
      rotY: 0.52,
      tiltX: -0.24,
      tiltZ: 0.18,
      yOff: 0.04,
      amethystOffsets: [{ dx: 0.52, dy: 0.58, dz: 0.42, nx: 0.45, ny: 0.75, nz: 0.45, scale: 1.05 }],
    },
    {
      x: -12.6,
      z: -4.2,
      sx: 2.4,
      sy: 1.32,
      sz: 1.85,
      rotY: -0.40,
      tiltZ: -0.22,
      yOff: 0.04,
      amethystOffsets: [
        { dx: 0.62, dy: 0.64, dz: 0.50, nx: 0.45, ny: 0.75, nz: 0.45, scale: 1.0 },
        { dx: -0.55, dy: 0.48, dz: 0.42, nx: -0.38, ny: 0.78, nz: 0.50, scale: 0.88 },
      ],
    },
    {
      x: -15.4,
      z: 6.8,
      sx: 2.3,
      sy: 1.08,
      sz: 1.75,
      rotY: -0.70,
      tiltZ: 0.20,
      yOff: 0.04,
      amethystOffsets: [
        { dx: 0.45, dy: 0.50, dz: -0.35, nx: 0.35, ny: 0.85, nz: -0.38, scale: 0.96 },
      ],
    },
    // Eastern sanctuary walkway flank geode boulder & coral outcrop
    {
      x: 11.4,
      z: 9.2,
      sx: 1.85,
      sy: 0.95,
      sz: 1.48,
      rotY: 0.82,
      tiltX: 0.14,
      tiltZ: -0.16,
      yOff: -0.02,
      amethystOffsets: [
        { dx: -0.42, dy: 0.48, dz: 0.36, nx: -0.42, ny: 0.78, nz: 0.46, scale: 1.12 },
        { dx: 0.38, dy: 0.42, dz: -0.22, nx: 0.38, ny: 0.84, nz: -0.38, scale: 0.86 },
      ],
    },
    // Northern lagoon basalt outcrop with both azure coral & amethyst pocket
    {
      x: 10.2,
      z: -8.6,
      sx: 2.15,
      sy: 1.05,
      sz: 1.62,
      rotY: -0.58,
      tiltZ: 0.18,
      yOff: 0.0,
      hasCoral: true,
      coralScale: 1.08,
      amethystOffsets: [
        { dx: -0.48, dy: 0.52, dz: 0.46, nx: -0.44, ny: 0.76, nz: 0.48, scale: 1.04 },
        { dx: 0.52, dy: 0.46, dz: 0.32, nx: 0.52, ny: 0.78, nz: 0.34, scale: 0.92 },
      ],
    },
  ];

  for (const islet of SATELLITE_ISLETS) {
    if (islet.isCrag) continue;

    if (islet.theme === 'ruin-sanctuary') {
      // Modest perimeter rock outcrops leaving central temple plaza clear
      for (let j = 0; j < 2; j++) {
        const ang = j * Math.PI + islet.seed * 0.6 + 0.5;
        const dist = islet.radius * (0.50 + rand() * 0.18);
        cragSpecs.push({
          x: islet.x + Math.cos(ang) * dist,
          z: islet.z + Math.sin(ang) * dist,
          sx: islet.radius * (0.14 + rand() * 0.05),
          sy: islet.height * (1.05 + rand() * 0.55),
          sz: islet.radius * (0.12 + rand() * 0.05),
          rotY: rand() * Math.PI * 2,
          tiltZ: (rand() - 0.5) * 0.22,
          yOff: -0.05,
          hasCoral: islet.hasCoral && j === 0,
          coralScale: 1.25,
        });
      }
    } else if (islet.theme === 'lupine-meadow') {
      // Just 2 low rounded shore boulders; let silver grass & lavender lupine dominate
      for (let j = 0; j < 2; j++) {
        const ang = j * Math.PI + islet.seed * 0.9 + 1.1;
        const dist = islet.radius * (0.58 + rand() * 0.16);
        cragSpecs.push({
          x: islet.x + Math.cos(ang) * dist,
          z: islet.z + Math.sin(ang) * dist,
          sx: islet.radius * (0.12 + rand() * 0.05),
          sy: islet.height * (0.55 + rand() * 0.30),
          sz: islet.radius * (0.10 + rand() * 0.05),
          rotY: rand() * Math.PI * 2,
          tiltZ: (rand() - 0.5) * 0.14,
          yOff: -0.04,
        });
      }
    } else if (islet.theme === 'coral-atoll') {
      // Crescent rocky reef shoulders along outer rim (never blocking inner pool)
      const rot = islet.seed * 0.73;
      for (let j = 0; j < 3; j++) {
        const ang = rot + Math.PI + (j - 1) * 0.95;
        const dist = islet.radius * (0.52 + rand() * 0.18);
        cragSpecs.push({
          x: islet.x + Math.cos(ang) * dist,
          z: islet.z + Math.sin(ang) * dist,
          sx: islet.radius * (0.13 + rand() * 0.06),
          sy: islet.height * (0.95 + rand() * 0.55),
          sz: islet.radius * (0.11 + rand() * 0.05),
          rotY: rand() * Math.PI * 2,
          tiltZ: (rand() - 0.5) * 0.24,
          yOff: -0.05,
          hasCoral: j !== 1,
          coralScale: j === 0 ? 1.48 : 1.16,
        });
      }
    } else if (islet.theme === 'amethyst-geode') {
      // Dark obsidian caldera bristling with oversized violet amethyst cathedral clusters
      for (let j = 0; j < 5; j++) {
        const isMain = j === 0;
        const ang = (j / 4) * Math.PI * 2 + islet.seed;
        const dist = isMain ? islet.radius * 0.06 : islet.radius * (0.30 + rand() * 0.26);
        const sx = isMain ? islet.radius * 0.22 : islet.radius * (0.13 + rand() * 0.06);
        const sy = isMain ? islet.height * 2.75 : islet.height * (1.38 + rand() * 0.78);
        const sz = isMain ? islet.radius * 0.18 : islet.radius * (0.11 + rand() * 0.06);
        const a1 = islet.seed * 0.37 + j * 1.4;
        const a2 = a1 + 2.3;
        const offsets: CragSpec['amethystOffsets'] = [
          {
            dx: Math.cos(a1) * sx * 0.40,
            dy: sy * 0.45,
            dz: Math.sin(a1) * sz * 0.40,
            nx: Math.cos(a1) * 0.52,
            ny: 0.75,
            nz: Math.sin(a1) * 0.52,
            scale: isMain ? 2.15 : 1.55,
          },
          {
            dx: Math.cos(a2) * sx * 0.40,
            dy: sy * 0.38,
            dz: Math.sin(a2) * sz * 0.40,
            nx: Math.cos(a2) * 0.55,
            ny: 0.72,
            nz: Math.sin(a2) * 0.55,
            scale: isMain ? 1.75 : 1.25,
          },
        ];
        if (isMain) {
          offsets.push({
            dx: Math.cos(a1 + 1.1) * sx * 0.35,
            dy: sy * 0.54,
            dz: Math.sin(a1 + 1.1) * sz * 0.35,
            nx: Math.cos(a1 + 1.1) * 0.45,
            ny: 0.80,
            nz: Math.sin(a1 + 1.1) * 0.45,
            scale: 1.85,
          });
        }
        cragSpecs.push({
          x: islet.x + Math.cos(ang) * dist,
          z: islet.z + Math.sin(ang) * dist,
          sx,
          sy,
          sz,
          rotY: rand() * Math.PI * 2,
          tiltZ: (rand() - 0.5) * (isMain ? 0.36 : 0.28),
          yOff: isMain ? -0.14 : -0.06,
          amethystOffsets: offsets,
        });
      }
    } else if (islet.theme === 'basalt-columns') {
      // Flanking rocky boulders with a crevice amethyst pocket; center clear for column fortress
      for (let j = 0; j < 2; j++) {
        const ang = j * Math.PI + islet.seed * 0.48 + 0.8;
        const dist = islet.radius * (0.56 + rand() * 0.16);
        const sx = islet.radius * 0.15;
        const sy = islet.height * (1.0 + rand() * 0.45);
        const sz = islet.radius * 0.13;
        cragSpecs.push({
          x: islet.x + Math.cos(ang) * dist,
          z: islet.z + Math.sin(ang) * dist,
          sx,
          sy,
          sz,
          rotY: rand() * Math.PI * 2,
          tiltZ: (rand() - 0.5) * 0.24,
          yOff: -0.06,
          hasCoral: islet.hasCoral && j === 1,
          coralScale: 1.22,
          amethystOffsets:
            j === 0
              ? [{ dx: Math.cos(ang) * sx * 0.38, dy: sy * 0.40, dz: Math.sin(ang) * sz * 0.38, nx: Math.cos(ang) * 0.5, ny: 0.75, nz: Math.sin(ang) * 0.5, scale: 1.18 }]
              : undefined,
        });
      }
    } else {
      // Dramatic volcanic-cliff twin asymmetric razor needles + low shore boulders
      for (let j = 0; j < 5; j++) {
        const isNeedle = j < 2;
        const ang = (j / 4) * Math.PI * 2 + islet.seed;
        const dist = j === 0 ? islet.radius * 0.10 : islet.radius * (0.30 + rand() * 0.30);
        const tiltDir = j === 0 ? 0.26 : j === 1 ? -0.28 : (rand() - 0.5) * 0.22;
        cragSpecs.push({
          x: islet.x + Math.cos(ang) * dist,
          z: islet.z + Math.sin(ang) * dist,
          sx: isNeedle ? islet.radius * (0.17 + rand() * 0.05) : islet.radius * 0.12,
          sy: isNeedle ? islet.height * (3.2 + rand() * 1.2) : islet.height * (0.85 + rand() * 0.6),
          sz: isNeedle ? islet.radius * (0.14 + rand() * 0.05) : islet.radius * 0.11,
          rotY: rand() * Math.PI * 2,
          tiltZ: tiltDir,
          yOff: isNeedle ? -0.22 : -0.06,
          hasCoral: islet.hasCoral && j === 1,
          coralScale: 1.52,
        });
      }
    }
  }

  const cragRaycaster = new THREE.Raycaster();
  const vTmp = new THREE.Vector3();
  const bestPeak = new THREE.Vector3();
  const rayOrigin = new THREE.Vector3();
  const rayDir = new THREE.Vector3();
  const rayCenter = new THREE.Vector3();
  const rayOutDir = new THREE.Vector3();

  for (let i = 0; i < cragSpecs.length; i++) {
    const spec = cragSpecs[i];
    let groundY = getMainIsletHeight(spec.x, spec.z);
    for (const isl of SATELLITE_ISLETS) {
      const sh = getSatelliteIsletHeight(spec.x, spec.z, isl);
      if (sh > groundY) groundY = sh;
    }

    const cGeo = createChiseledCragGeometry(2400 + i * 23, spec.sx, spec.sy, spec.sz);

    const mesh = new THREE.Mesh(cGeo, rockMat);
    const posY = Math.max(groundY, -0.15) + (spec.yOff ?? 0);
    mesh.position.set(spec.x, posY, spec.z);
    mesh.rotation.set(spec.tiltX ?? 0, spec.rotY, spec.tiltZ ?? 0);
    mesh.updateMatrixWorld(true);

    const cPosAttr = cGeo.attributes.position;
    bestPeak.set(spec.x, posY, spec.z);
    let maxPeakY = -Infinity;
    for (let vi = 0; vi < cPosAttr.count; vi++) {
      vTmp.fromBufferAttribute(cPosAttr, vi).applyMatrix4(mesh.matrixWorld);
      if (vTmp.y > maxPeakY) {
        maxPeakY = vTmp.y;
        bestPeak.copy(vTmp);
      }
    }
    const actualTopY = Number.isFinite(maxPeakY) ? maxPeakY : posY + spec.sy * 0.72;

    rockColliders.push({
      x: spec.x,
      z: spec.z,
      radius: Math.max(spec.sx, spec.sz) * 0.85,
      topY: actualTopY,
      baseY: posY - 0.5,
      kind: 'crag',
    });

    if (spec.hasCoral) {
      const targetX = bestPeak.x * 0.8 + spec.x * 0.2;
      const targetZ = bestPeak.z * 0.8 + spec.z * 0.2;
      rayOrigin.set(targetX, actualTopY + 4.0, targetZ);
      rayDir.set(0, -1, 0);
      cragRaycaster.set(rayOrigin, rayDir);
      const hits = cragRaycaster.intersectObject(mesh, false);
      const coralPos =
        hits.length > 0
          ? hits[0].point.clone().add(new THREE.Vector3(0, -0.15, 0))
          : new THREE.Vector3(targetX, actualTopY - 0.22, targetZ);
      coralAnchors.push({
        position: coralPos,
        normal: new THREE.Vector3(0, 1, 0),
        scale: spec.coralScale ?? 1.2,
        seed: 4400 + i * 29,
        isHero: false,
      });
    }

    if (spec.amethystOffsets) {
      const maxExtent = Math.max(spec.sx, spec.sy, spec.sz) * 2.5 + 1.0;
      for (let aIdx = 0; aIdx < spec.amethystOffsets.length; aIdx++) {
        const ao = spec.amethystOffsets[aIdx];
        rayCenter.set(spec.x, posY + spec.sy * 0.26, spec.z);
        rayOutDir.set(ao.dx, ao.dy - spec.sy * 0.26, ao.dz);
        if (rayOutDir.lengthSq() < 1e-6) {
          rayOutDir.set(ao.nx, ao.ny, ao.nz);
        }
        rayOutDir.normalize();

        rayOrigin.copy(rayCenter).addScaledVector(rayOutDir, maxExtent);
        rayDir.copy(rayOutDir).negate();
        cragRaycaster.set(rayOrigin, rayDir);
        const hits = cragRaycaster.intersectObject(mesh, false);
        const amePos =
          hits.length > 0
            ? hits[0].point.clone().addScaledVector(rayOutDir, -0.10 * ao.scale)
            : new THREE.Vector3(
                spec.x + ao.dx * 0.65,
                posY + ao.dy * 0.65,
                spec.z + ao.dz * 0.65
              );

        amethystAnchors.push({
          position: amePos,
          normal: new THREE.Vector3(ao.nx, ao.ny, ao.nz).normalize(),
          scale: ao.scale,
          seed: 6100 + i * 19 + aIdx * 7,
        });
      }
    }

    const baked = cGeo.index ? cGeo.toNonIndexed() : cGeo.clone();
    cGeo.dispose();
    baked.applyMatrix4(mesh.matrixWorld);
    addRockChunk(spec.x, spec.z, baked);
  }

  for (const [key, list] of rockBuckets) {
    const merged = mergeGeometries(list, false);
    for (const b of list) b.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    rockGeometries.push(merged);
    const chunkMesh = new THREE.Mesh(merged, rockMat);
    chunkMesh.name = `BasaltRockChunk_${key}`;
    chunkMesh.frustumCulled = true;
    group.add(chunkMesh);
  }

  scene.add(group);

  function bakeHeightMap(coralPositions: THREE.Vector3[]) {
    const size = 1024;
    const halfExtent = 140;
    const totalPixels = size * size;
    const hBuf = new Float32Array(totalPixels).fill(-0.58);
    const gBuf = new Float32Array(totalPixels);
    const aoBuf = new Float32Array(totalPixels);

    const worldToGrid = (minW: number, maxW: number): [number, number] => {
      const iMin = Math.max(0, Math.floor((minW / (halfExtent * 2) + 0.5) * (size - 1)));
      const iMax = Math.min(size - 1, Math.ceil((maxW / (halfExtent * 2) + 0.5) * (size - 1)));
      return [iMin, iMax];
    };

    const [mxMin, mxMax] = worldToGrid(-42, 42);
    const [mzMin, mzMax] = worldToGrid(-36, 36);
    for (let iy = mzMin; iy <= mzMax; iy++) {
      const wz = (iy / (size - 1) - 0.5) * halfExtent * 2;
      const row = iy * size;
      for (let ix = mxMin; ix <= mxMax; ix++) {
        const wx = (ix / (size - 1) - 0.5) * halfExtent * 2;
        hBuf[row + ix] = getMainIsletHeight(wx, wz);
      }
    }

    for (let k = 0; k < SATELLITE_ISLETS.length; k++) {
      const islet = SATELLITE_ISLETS[k];
      const ext = islet.radius * 1.48;
      const [xMin, xMax] = worldToGrid(islet.x - ext, islet.x + ext);
      const [zMin, zMax] = worldToGrid(islet.z - ext, islet.z + ext);
      for (let iy = zMin; iy <= zMax; iy++) {
        const wz = (iy / (size - 1) - 0.5) * halfExtent * 2;
        const row = iy * size;
        for (let ix = xMin; ix <= xMax; ix++) {
          const wx = (ix / (size - 1) - 0.5) * halfExtent * 2;
          const sh = getSatelliteIsletHeight(wx, wz, islet);
          if (sh > hBuf[row + ix]) hBuf[row + ix] = sh;
        }
      }
    }

    for (let r = 0; r < rockColliders.length; r++) {
      const rc = rockColliders[r];
      const rad = rc.radius;
      const aoRad = rad * 1.35;
      const aoRadSq = aoRad * aoRad;
      const [xMin, xMax] = worldToGrid(rc.x - aoRad, rc.x + aoRad);
      const [zMin, zMax] = worldToGrid(rc.z - aoRad, rc.z + aoRad);
      for (let iy = zMin; iy <= zMax; iy++) {
        const wz = (iy / (size - 1) - 0.5) * halfExtent * 2;
        const dz = wz - rc.z;
        const dz2 = dz * dz;
        const row = iy * size;
        for (let ix = xMin; ix <= xMax; ix++) {
          const wx = (ix / (size - 1) - 0.5) * halfExtent * 2;
          const dx = wx - rc.x;
          const d2 = dx * dx + dz2;
          if (d2 >= aoRadSq) continue;
          const d = Math.sqrt(d2);
          const idx = row + ix;
          if (d < rad) {
            const f = 1.0 - d / rad;
            const rockH = rc.topY * Math.min(1.0, 0.25 + f * 1.15);
            if (rockH > hBuf[idx]) hBuf[idx] = rockH;
            aoBuf[idx] = 1.0;
          } else {
            const edgeFade = 1.0 - (d - rad) / (aoRad - rad);
            if (edgeFade > aoBuf[idx]) aoBuf[idx] = edgeFade;
          }
        }
      }
    }

    for (let c = 0; c < coralPositions.length; c++) {
      const cp = coralPositions[c];
      const [xMin, xMax] = worldToGrid(cp.x - 18.5, cp.x + 18.5);
      const [zMin, zMax] = worldToGrid(cp.z - 18.5, cp.z + 18.5);
      for (let iy = zMin; iy <= zMax; iy++) {
        const wz = (iy / (size - 1) - 0.5) * halfExtent * 2;
        const dz = wz - cp.z;
        const dz2 = dz * dz;
        const row = iy * size;
        for (let ix = xMin; ix <= xMax; ix++) {
          const wx = (ix / (size - 1) - 0.5) * halfExtent * 2;
          const dx = wx - cp.x;
          const d2 = dx * dx + dz2;
          if (d2 > 342.25) continue;
          const g = Math.exp(-Math.sqrt(d2) * 0.34);
          const idx = row + ix;
          if (g > gBuf[idx]) gBuf[idx] = g;
        }
      }
    }

    for (let b = 0; b < BIOLUM_GLOW_SPOTS.length; b++) {
      const bp = BIOLUM_GLOW_SPOTS[b];
      const [xMin, xMax] = worldToGrid(bp.x - 24.0, bp.x + 24.0);
      const [zMin, zMax] = worldToGrid(bp.z - 24.0, bp.z + 24.0);
      for (let iy = zMin; iy <= zMax; iy++) {
        const wz = (iy / (size - 1) - 0.5) * halfExtent * 2;
        const dz = wz - bp.z;
        const dz2 = dz * dz;
        const row = iy * size;
        for (let ix = xMin; ix <= xMax; ix++) {
          const wx = (ix / (size - 1) - 0.5) * halfExtent * 2;
          const dx = wx - bp.x;
          const d2 = dx * dx + dz2;
          if (d2 > 576.0) continue;
          const g = Math.exp(-Math.sqrt(d2) * 0.26) * 0.90;
          const idx = row + ix;
          if (g > gBuf[idx]) gBuf[idx] = g;
        }
      }
    }

    const data = new Uint8Array(totalPixels * 4);
    for (let i = 0; i < totalPixels; i++) {
      const idx = i * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(((hBuf[i] + 1.5) / 4.0) * 255)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(gBuf[i] * 255)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round((1.0 - aoBuf[i] * 0.42) * 255)));
      data[idx + 3] = 255;
    }

    const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;

    return { texture, halfExtent };
  }

  return {
    group,
    rockColliders,
    coralAnchors,
    amethystAnchors,
    bakeHeightMap,
    setCrystalPositions(
      coralPositions: THREE.Vector3[],
      amethystPositions: THREE.Vector3[] = []
    ) {
      const cCount = Math.min(coralPositions.length, MAX_CORALS);
      terrainMat.uniforms.uCoralCount.value = cCount;
      rockMat.uniforms.uCoralCount.value = cCount;
      for (let i = 0; i < cCount; i++) {
        coralUniformArray[i].copy(coralPositions[i]);
      }

      const aCount = Math.min(amethystPositions.length, MAX_AMETHYST);
      rockMat.uniforms.uAmethystCount.value = aCount;
      for (let i = 0; i < aCount; i++) {
        amethystUniformArray[i].copy(amethystPositions[i]);
      }
    },
    update(time: number, camera: THREE.Camera) {
      terrainMat.uniforms.uTime.value = time;
      terrainMat.uniforms.uCameraPos.value.copy(camera.position);
      rockMat.uniforms.uTime.value = time;
      rockMat.uniforms.uCameraPos.value.copy(camera.position);
    },
    dispose() {
      mainGeo.dispose();
      for (const sm of satelliteMeshes) sm.geometry.dispose();
      for (const rg of rockGeometries) rg.dispose();
      terrainMat.dispose();
      rockMat.dispose();
    },
  };
}
