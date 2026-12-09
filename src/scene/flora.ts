import * as THREE from 'three';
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
import type { RockCollider } from './terrain';
import { SKY_HORIZON_GLSL } from './sky';

export interface FloraSystem {
  group: THREE.Group;
  update: (time: number, camera: THREE.Camera) => void;
  dispose: () => void;
}

const MAX_CORALS = 8;
const MAX_AMETHYST = 8;

const GRASS_VERTEX_SHADER = /* glsl */ `
attribute float aTip;
attribute float aSeed;
attribute float aContactAO;

uniform float uTime;
uniform vec3 uCameraPos;

varying float vTip;
varying float vSeed;
varying float vContactAO;
varying vec3 vWorldPos;

void main() {
  vTip = aTip;
  vSeed = aSeed;
  vContactAO = aContactAO;

  vec4 instWorld = instanceMatrix * vec4(position, 1.0);

  // Silky rolling coastal breeze across the velvety meadow
  float phase = instWorld.x * 0.38 + instWorld.z * 0.34 + aSeed * 3.1;
  float gust = sin(uTime * 1.40 + phase) * 0.085 + sin(uTime * 2.6 + phase * 1.9) * 0.025;
  float crossGust = cos(uTime * 1.10 + instWorld.z * 0.45 - instWorld.x * 0.32) * 0.040;
  float bend = pow(max(aTip, 1e-4), 1.55);

  instWorld.x += gust * bend;
  instWorld.z += crossGust * bend;
  instWorld.y -= (abs(gust) * 0.25) * bend;

  // Interactive soft grass parting when camera glides low across the meadow
  if (uCameraPos.y < 2.6) {
    vec2 away = instWorld.xz - uCameraPos.xz;
    float dCam = length(away);
    if (dCam < 2.35 && dCam > 0.001) {
      float hGate = 1.0 - smoothstep(1.15, 2.6, uCameraPos.y);
      float prox = (1.0 - smoothstep(0.35, 2.35, dCam)) * hGate;
      vec2 pushDir = away / dCam;
      instWorld.xz += pushDir * (0.34 * prox * bend);
      instWorld.y -= 0.13 * prox * bend;
    }
  }

  vWorldPos = instWorld.xyz;
  gl_Position = projectionMatrix * viewMatrix * instWorld;
}
`;

const GRASS_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform float uTime;
uniform vec3 uCoralPos[${MAX_CORALS}];
uniform float uCoralCount;
uniform vec3 uAmethystPos[${MAX_AMETHYST}];
uniform float uAmethystCount;
uniform vec3 uBiolumPos[${MAX_CORALS}];

varying float vTip;
varying float vSeed;
varying float vContactAO;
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
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  // Macro FBM wind-wave & clump tonal modulation (step_67_shot_1 shaded indigo hollows vs lit ivory crests)
  float macroPatch = noise2(vWorldPos.xz * 0.22 + vec2(uTime * 0.08, -uTime * 0.06)) * 0.65 +
                     noise2(vWorldPos.xz * 0.52 - vec2(1.7, 3.1)) * 0.35;
  float clumpMask = smoothstep(0.24, 0.78, macroPatch);

  vec3 hollowRoot = vec3(0.045, 0.065, 0.18);
  vec3 hollowTip = vec3(0.11, 0.13, 0.24);
  vec3 crestMid = vec3(0.32, 0.36, 0.52);
  vec3 crestTip = vec3(0.56, 0.59, 0.72);

  vec3 rootCol = mix(hollowRoot, vec3(0.08, 0.11, 0.26), clumpMask);
  vec3 midCol = mix(hollowTip * 0.85, crestMid, clumpMask);
  vec3 tipCol = mix(hollowTip, crestTip, clumpMask);

  vec3 col = mix(rootCol, midCol, smoothstep(0.0, 0.54, vTip));
  col = mix(col, tipCol, smoothstep(0.48, 1.0, vTip));
  col *= (0.86 + 0.18 * vSeed) * vContactAO;

  // Delicate peach-gold rim translucency + pearlescent wind-wave sheen & dew-crest frost twinkle
  float backlit = pow(max(dot(-V, L), 1e-4), 3.4);
  float sunFace = max(dot(normalize(vWorldPos + vec3(0.0, 1.0, 0.0)), L), 0.0);
  vec3 warmGlow = vec3(0.82, 0.48, 0.36) * (backlit * 0.22 + sunFace * 0.07) * smoothstep(0.30, 1.0, vTip) * (0.4 + 0.6 * clumpMask);
  float sheen = smoothstep(0.55, 1.0, vTip) * (0.35 + 0.65 * clumpMask);
  float dewSpark = pow(max(noise2(vWorldPos.xz * 7.5 + vec2(uTime * 0.35, vSeed * 9.0)), 1e-4), 8.0) * smoothstep(0.72, 1.0, vTip);
  col += warmGlow + vec3(0.24, 0.28, 0.48) * sheen * 0.14 + vec3(0.62, 0.80, 1.18) * dewSpark * 0.45;

  // Concentrated ice-blue / cobalt bioluminescent root-glow pools & crystal bounce (step_67_shot_1)
  float rootFocus = pow(max(1.0 - clamp(vTip, 0.0, 1.0), 1e-4), 1.6);
  for (int i = 0; i < ${MAX_CORALS}; i++) {
    if (float(i) < uCoralCount) {
      float dc = length(uCoralPos[i] - vWorldPos);
      col += vec3(0.05, 0.26, 1.02) * exp(-dc * 0.48) * (0.55 + 0.45 * rootFocus);
    }
    float db = length(uBiolumPos[i].xz - vWorldPos.xz);
    float rootGlow = exp(-db * 0.42) * (0.78 + 0.22 * sin(uTime * 1.2 + float(i) * 1.7));
    col += vec3(0.06, 0.36, 1.24) * rootGlow * (0.32 + 0.95 * rootFocus);
  }

  for (int i = 0; i < ${MAX_AMETHYST}; i++) {
    if (float(i) >= uAmethystCount) break;
    float da = length(uAmethystPos[i] - vWorldPos);
    col += vec3(0.26, 0.12, 0.78) * exp(-da * 1.15) * (0.28 + 0.45 * rootFocus);
  }

  float dist = length(uCameraPos - vWorldPos);
  float fog = smoothstep(55.0, 260.0, dist);
  vec3 fogCol = computeHorizonColor(vWorldPos - uCameraPos, L);
  col = mix(col, fogCol, fog * 0.56);

  gl_FragColor = vec4(col, 1.0);
}
`;

const LAVENDER_VERTEX_SHADER = /* glsl */ `
attribute float aTip;
attribute float aPetalMask;

uniform float uTime;

varying float vTip;
varying float vPetalMask;
varying vec3 vWorldPos;
varying vec3 vNormal;

void main() {
  vTip = aTip;
  vPetalMask = aPetalMask;

  vec4 instWorld = instanceMatrix * vec4(position, 1.0);
  float phase = instWorld.x * 0.45 + instWorld.z * 0.4;
  float tipPow = pow(max(aTip, 1e-4), 1.5);
  float sway = sin(uTime * 1.35 + phase) * 0.055 * tipPow;
  instWorld.x += sway;
  instWorld.z += cos(uTime * 1.1 + phase) * 0.032 * tipPow;

  vWorldPos = instWorld.xyz;
  vNormal = normalize(mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * instWorld;
}
`;

const LAVENDER_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform float uTime;
uniform vec3 uCoralPos[${MAX_CORALS}];
uniform float uCoralCount;
uniform vec3 uBiolumPos[${MAX_CORALS}];

varying float vTip;
varying float vPetalMask;
varying vec3 vWorldPos;
varying vec3 vNormal;

${SKY_HORIZON_GLSL}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  vec3 stemCol = vec3(0.028, 0.038, 0.095);
  vec3 floretBase = vec3(0.06, 0.035, 0.34);
  vec3 floretMid = vec3(0.24, 0.16, 0.78);
  vec3 floretTip = vec3(0.54, 0.44, 1.08);

  vec3 flowerCol = mix(floretBase, floretMid, smoothstep(0.28, 0.68, vTip));
  flowerCol = mix(flowerCol, floretTip, smoothstep(0.68, 1.0, vTip));

  vec3 albedo = mix(stemCol, flowerCol, vPetalMask);

  float ndotl = max(dot(N, L), 0.0);
  float backlit = pow(max(dot(-V, L), 1e-4), 2.5);
  float rim = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-4), 2.5);

  vec3 col = albedo * (0.64 + 0.36 * ndotl) + vec3(0.54, 0.40, 0.92) * (backlit * 0.32 + rim * 0.24) * vPetalMask;

  // Soft bioluminescent cobalt-violet bounce from nearby coral & glow spots
  for (int i = 0; i < ${MAX_CORALS}; i++) {
    if (float(i) < uCoralCount) {
      float dc = length(uCoralPos[i] - vWorldPos);
      col += vec3(0.14, 0.28, 0.98) * exp(-dc * 0.55) * 0.42;
    }
    float db = length(uBiolumPos[i].xz - vWorldPos.xz);
    float pulse = 0.8 + 0.2 * sin(uTime * 1.2 + float(i));
    col += vec3(0.18, 0.26, 0.96) * exp(-db * 0.48) * (1.0 - vTip * 0.4) * 0.35 * pulse;
  }

  float dist = length(uCameraPos - vWorldPos);
  float fog = smoothstep(55.0, 240.0, dist);
  col = mix(col, computeHorizonColor(vWorldPos - uCameraPos, L), fog * 0.52);

  gl_FragColor = vec4(col, 1.0);
}
`;

const STAR_FLOWER_VERTEX_SHADER = /* glsl */ `
attribute float aPart; // 0 = stem, 1 = dark cupped petal, 2 = glowing pale stamen core

uniform float uTime;

varying float vPart;
varying vec3 vWorldPos;
varying vec3 vNormal;

void main() {
  vPart = aPart;
  vec4 instWorld = instanceMatrix * vec4(position, 1.0);
  float phase = instWorld.x * 0.52 + instWorld.z * 0.48;
  float h = clamp(position.y * 5.0, 0.0, 1.0);
  instWorld.x += sin(uTime * 1.45 + phase) * 0.025 * h * h;
  instWorld.z += cos(uTime * 1.2 + phase) * 0.018 * h * h;

  vWorldPos = instWorld.xyz;
  vNormal = normalize(mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * instWorld;
}
`;

const STAR_FLOWER_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform vec3 uCameraPos;

varying float vPart;
varying vec3 vWorldPos;
varying vec3 vNormal;

${SKY_HORIZON_GLSL}

void main() {
  if (vPart > 1.5) {
    gl_FragColor = vec4(vec3(0.76, 0.80, 1.22), 1.0);
    return;
  }

  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  float rim = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-4), 2.4);
  float spec = pow(max(dot(N, normalize(L + V)), 1e-4), 28.0);

  vec3 baseCol = mix(vec3(0.008, 0.010, 0.022), vec3(0.014, 0.009, 0.028), vPart);
  vec3 col = baseCol + vec3(0.18, 0.16, 0.48) * rim * 0.34 + vec3(0.55, 0.42, 0.48) * spec * 0.14;

  float dist = length(uCameraPos - vWorldPos);
  float fog = smoothstep(55.0, 240.0, dist);
  col = mix(col, computeHorizonColor(vWorldPos - uCameraPos, L), fog * 0.50);

  gl_FragColor = vec4(col, 1.0);
}
`;

/**
 * Builds 4 gracefully arched feathery silk blades per tuft with softer drooping tips.
 */
function buildSilkyGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const tips: number[] = [];
  const seeds: number[] = [];
  const indices: number[] = [];

  const bladeConfigs = [
    { angle: 0.0, offset: 0.0, tilt: 0.18, height: 0.34, width: 0.024, droop: 0.045 },
    { angle: Math.PI * 0.52, offset: 0.022, tilt: 0.25, height: 0.30, width: 0.022, droop: 0.055 },
    { angle: Math.PI * 1.04, offset: 0.025, tilt: 0.29, height: 0.27, width: 0.021, droop: 0.062 },
    { angle: Math.PI * 1.56, offset: 0.020, tilt: 0.22, height: 0.31, width: 0.022, droop: 0.050 },
  ];

  const segs = 4;

  for (let b = 0; b < bladeConfigs.length; b++) {
    const cfg = bladeConfigs[b];
    const cosA = Math.cos(cfg.angle);
    const sinA = Math.sin(cfg.angle);
    const baseIdx = positions.length / 3;
    const sideX = -sinA;
    const sideZ = cosA;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const w = cfg.width * (1.0 - t * 0.88);
      const lean = Math.pow(t, 1.7) * cfg.tilt;
      const cx = cosA * (cfg.offset + lean);
      const cz = sinA * (cfg.offset + lean);
      const cy = t * cfg.height - Math.pow(t, 2.4) * cfg.droop;

      const nx = cosA * 0.32;
      const ny = 0.94;
      const nz = sinA * 0.32;

      if (s < segs) {
        positions.push(cx - sideX * w, cy, cz - sideZ * w);
        positions.push(cx + sideX * w, cy, cz + sideZ * w);
        normals.push(nx, ny, nz, nx, ny, nz);
        tips.push(t, t);
        seeds.push(b * 0.25, b * 0.25);
      } else {
        positions.push(cx, cy, cz);
        normals.push(nx, ny, nz);
        tips.push(1.0);
        seeds.push(b * 0.25);
      }
    }

    for (let s = 0; s < segs - 1; s++) {
      const r0 = baseIdx + s * 2;
      const r1 = r0 + 2;
      indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
    }
    const lastRow = baseIdx + (segs - 1) * 2;
    const apex = lastRow + 2;
    indices.push(lastRow, lastRow + 1, apex);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aTip', new THREE.Float32BufferAttribute(tips, 1));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds lush, gently arching 28-floret lavender lupine spires with gradient floret scales.
 */
function buildLavenderSpireGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const tips: number[] = [];
  const petalMask: number[] = [];
  const indices: number[] = [];

  const appendPart = (g: THREE.BufferGeometry, tipVal: number, pMask: number) => {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const base = positions.length / 3;
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      normals.push(n.getX(i), n.getY(i), n.getZ(i));
      tips.push(tipVal);
      petalMask.push(pMask);
    }
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) indices.push(base + g.index.getX(i));
    } else {
      for (let i = 0; i < p.count; i++) indices.push(base + i);
    }
    g.dispose();
  };

  // Gently arched lower stem & upper floral rachis
  const stemGeo = new THREE.CylinderGeometry(0.006, 0.013, 0.50, 5, 4);
  stemGeo.translate(0, 0.25, 0);
  const sPos = stemGeo.attributes.position;
  for (let i = 0; i < sPos.count; i++) {
    const y = sPos.getY(i);
    const arch = Math.pow(y / 0.50, 2.0) * 0.045;
    sPos.setX(i, sPos.getX(i) + arch);
  }
  stemGeo.computeVertexNormals();
  appendPart(stemGeo, 0.25, 0.0);

  for (let l = 0; l < 3; l++) {
    const leaf = new THREE.SphereGeometry(1.0, 6, 4);
    leaf.scale(0.014, 0.095, 0.004);
    leaf.translate(0, 0.085, 0);
    leaf.rotateX(0.66);
    leaf.rotateY((l / 3) * Math.PI * 2);
    appendPart(leaf, 0.12, 0.0);
  }

  // 34 overlapping smooth rounded florets tucked snugly into the arched stem
  const floretCount = 34;
  for (let f = 0; f < floretCount; f++) {
    const t = f / (floretCount - 1);
    const y = 0.19 + t * 0.36;
    const archX = Math.pow(y / 0.50, 2.0) * 0.045;
    const ang = f * 2.39996;
    const spread = (1.0 - t * 0.68) * 0.020;
    const size = (1.0 - t * 0.56) * 0.032;

    const fl = new THREE.SphereGeometry(1.0, 6, 5);
    fl.scale(size * 0.85, size * 1.15, size * 0.85);
    fl.rotateX(0.42 + t * 0.12);
    fl.rotateY(ang);
    fl.translate(archX + Math.cos(ang) * spread, y, Math.sin(ang) * spread);
    appendPart(fl, 0.28 + t * 0.72, 1.0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aTip', new THREE.Float32BufferAttribute(tips, 1));
  geo.setAttribute('aPetalMask', new THREE.Float32BufferAttribute(petalMask, 1));
  geo.setIndex(indices);
  return geo;
}

/**
 * Sculpted two-tier cupped ground star blossoms (0.16m stems nestled in the meadow
 * with layered 5-petal obsidian cups and raised glowing stamen filaments).
 */
function buildStarBlossomGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const parts: number[] = [];
  const indices: number[] = [];

  const stemH = 0.16;
  const stemGeo = new THREE.CylinderGeometry(0.005, 0.009, stemH, 4, 1);
  stemGeo.translate(0, stemH * 0.5, 0);
  const sp = stemGeo.attributes.position;
  const sn = stemGeo.attributes.normal;
  for (let i = 0; i < sp.count; i++) {
    positions.push(sp.getX(i), sp.getY(i), sp.getZ(i));
    normals.push(sn.getX(i), sn.getY(i), sn.getZ(i));
    parts.push(0.0);
  }
  if (stemGeo.index) {
    for (let i = 0; i < stemGeo.index.count; i++) indices.push(stemGeo.index.getX(i));
  }
  stemGeo.dispose();

  const headY = stemH;
  const centerIdx = positions.length / 3;
  positions.push(0, headY - 0.010, 0);
  normals.push(0, 1, 0);
  parts.push(1.0);

  // Outer cupped 5-petal tier
  for (let p = 0; p < 5; p++) {
    const ang = (p / 5) * Math.PI * 2;
    const leftAng = ang - 0.42;
    const rightAng = ang + 0.42;
    const midR = 0.048;
    const tipR = 0.088;

    const iL = positions.length / 3;
    positions.push(Math.cos(leftAng) * midR, headY + 0.012, Math.sin(leftAng) * midR);
    normals.push(Math.cos(leftAng) * 0.25, 0.95, Math.sin(leftAng) * 0.25);
    parts.push(1.0);

    const iR = positions.length / 3;
    positions.push(Math.cos(rightAng) * midR, headY + 0.012, Math.sin(rightAng) * midR);
    normals.push(Math.cos(rightAng) * 0.25, 0.95, Math.sin(rightAng) * 0.25);
    parts.push(1.0);

    const iTip = positions.length / 3;
    positions.push(Math.cos(ang) * tipR, headY + 0.020, Math.sin(ang) * tipR);
    normals.push(Math.cos(ang) * 0.38, 0.92, Math.sin(ang) * 0.38);
    parts.push(1.0);

    indices.push(centerIdx, iL, iTip, centerIdx, iTip, iR);
  }

  // Inner rotated upturned 5-petal calyx tier
  const innerCenterIdx = positions.length / 3;
  positions.push(0, headY - 0.004, 0);
  normals.push(0, 1, 0);
  parts.push(1.0);
  for (let p = 0; p < 5; p++) {
    const ang = ((p + 0.5) / 5) * Math.PI * 2;
    const leftAng = ang - 0.34;
    const rightAng = ang + 0.34;
    const iL = positions.length / 3;
    positions.push(Math.cos(leftAng) * 0.026, headY + 0.018, Math.sin(leftAng) * 0.026);
    normals.push(Math.cos(leftAng) * 0.2, 0.98, Math.sin(leftAng) * 0.2);
    parts.push(1.0);

    const iR = positions.length / 3;
    positions.push(Math.cos(rightAng) * 0.026, headY + 0.018, Math.sin(rightAng) * 0.026);
    normals.push(Math.cos(rightAng) * 0.2, 0.98, Math.sin(rightAng) * 0.2);
    parts.push(1.0);

    const iTip = positions.length / 3;
    positions.push(Math.cos(ang) * 0.048, headY + 0.032, Math.sin(ang) * 0.048);
    normals.push(Math.cos(ang) * 0.42, 0.90, Math.sin(ang) * 0.42);
    parts.push(1.0);

    indices.push(innerCenterIdx, iL, iTip, innerCenterIdx, iTip, iR);
  }

  // Glowing stamen core + 5 subtle raised filaments
  const coreGeo = new THREE.OctahedronGeometry(0.013, 0);
  coreGeo.translate(0, headY + 0.010, 0);
  const cp = coreGeo.attributes.position;
  const cn = coreGeo.attributes.normal;
  const cBase = positions.length / 3;
  for (let i = 0; i < cp.count; i++) {
    positions.push(cp.getX(i), cp.getY(i), cp.getZ(i));
    normals.push(cn.getX(i), cn.getY(i), cn.getZ(i));
    parts.push(2.0);
  }
  if (coreGeo.index) {
    for (let i = 0; i < coreGeo.index.count; i++) indices.push(cBase + coreGeo.index.getX(i));
  } else {
    for (let i = 0; i < cp.count; i++) indices.push(cBase + i);
  }
  coreGeo.dispose();

  for (let f = 0; f < 5; f++) {
    const ang = (f / 5) * Math.PI * 2;
    const fBase = positions.length / 3;
    const fx = Math.cos(ang) * 0.018;
    const fz = Math.sin(ang) * 0.018;
    positions.push(-0.002, headY + 0.008, -0.002);
    positions.push(0.002, headY + 0.008, 0.002);
    positions.push(fx, headY + 0.028, fz);
    normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    parts.push(2.0, 2.0, 2.0);
    indices.push(fBase, fBase + 1, fBase + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aPart', new THREE.Float32BufferAttribute(parts, 1));
  geo.setIndex(indices);
  return geo;
}

const REED_VERTEX_SHADER = /* glsl */ `
attribute float aTip;
attribute float aPlume;
attribute float aSeed;

uniform float uTime;
uniform vec3 uCameraPos;

varying float vTip;
varying float vPlume;
varying float vSeed;
varying vec3 vWorldPos;

void main() {
  vTip = aTip;
  vPlume = aPlume;
  vSeed = aSeed;

  vec4 instWorld = instanceMatrix * vec4(position, 1.0);
  float phase = instWorld.x * 0.34 + instWorld.z * 0.30 + aSeed * 4.2;
  float bend = pow(max(aTip, 1e-4), 1.65);
  float swayX = sin(uTime * 1.18 + phase) * 0.14 + sin(uTime * 2.2 + phase * 1.6) * 0.04;
  float swayZ = cos(uTime * 0.95 + phase * 1.2) * 0.09;

  instWorld.x += swayX * bend;
  instWorld.z += swayZ * bend;
  instWorld.y -= abs(swayX) * 0.22 * bend;

  if (uCameraPos.y < 2.8) {
    vec2 away = instWorld.xz - uCameraPos.xz;
    float dCam = length(away);
    if (dCam < 2.4 && dCam > 0.001) {
      float hGate = 1.0 - smoothstep(1.25, 2.8, uCameraPos.y);
      float prox = (1.0 - smoothstep(0.35, 2.4, dCam)) * hGate;
      vec2 pushDir = away / dCam;
      instWorld.xz += pushDir * (0.42 * prox * bend);
      instWorld.y -= 0.16 * prox * bend;
    }
  }

  vWorldPos = instWorld.xyz;
  gl_Position = projectionMatrix * viewMatrix * instWorld;
}
`;

const REED_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform vec3 uCameraPos;

varying float vTip;
varying float vPlume;
varying float vSeed;
varying vec3 vWorldPos;

${SKY_HORIZON_GLSL}

void main() {
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  vec3 stalkCol = mix(vec3(0.032, 0.052, 0.16), vec3(0.24, 0.32, 0.56), smoothstep(0.0, 0.72, vTip));
  vec3 plumeCol = mix(vec3(0.46, 0.66, 1.08), vec3(0.84, 0.92, 1.48), smoothstep(0.55, 1.0, vTip));

  vec3 col = mix(stalkCol, plumeCol, vPlume) * (0.86 + 0.22 * vSeed);
  float backlit = pow(max(dot(-V, L), 1e-4), 3.0);
  col += vec3(0.95, 0.62, 0.44) * backlit * 0.34 * smoothstep(0.42, 1.0, vTip);
  col += vec3(0.10, 0.42, 1.24) * vPlume * 0.26;

  float dist = length(uCameraPos - vWorldPos);
  float fog = smoothstep(55.0, 260.0, dist);
  col = mix(col, computeHorizonColor(vWorldPos - uCameraPos, L), fog * 0.56);

  gl_FragColor = vec4(col, 1.0);
}
`;

function buildCoastalStarReedGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const tips: number[] = [];
  const plumes: number[] = [];
  const indices: number[] = [];

  const stalkSpecs = [
    { rotY: 0.0, tilt: 0.13, h: 0.88 },
    { rotY: 2.15, tilt: 0.16, h: 0.74 },
    { rotY: 4.30, tilt: 0.15, h: 0.81 },
  ];

  for (const ss of stalkSpecs) {
    const segs = 8;
    const base = positions.length / 3;
    const c = Math.cos(ss.rotY);
    const s = Math.sin(ss.rotY);

    for (let k = 0; k <= segs; k++) {
      const t = k / segs;
      const arch = t * t * ss.tilt;
      const w = (1.0 - t * 0.85) * 0.009;
      const isPlume = t >= 0.64 ? (t - 0.64) / 0.36 : 0.0;
      const plumeFlare = isPlume > 0 ? Math.sin(isPlume * Math.PI) * 0.015 : 0.0;
      const halfW = w + plumeFlare;

      const lx = arch * c;
      const lz = arch * s;
      const sx = -s * halfW;
      const sz = c * halfW;

      positions.push(lx - sx, t * ss.h, lz - sz);
      positions.push(lx + sx, t * ss.h, lz + sz);
      tips.push(t, t);
      plumes.push(isPlume, isPlume);
    }

    for (let k = 0; k < segs; k++) {
      const i0 = base + k * 2;
      indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aTip', new THREE.Float32BufferAttribute(tips, 1));
  geo.setAttribute('aPlume', new THREE.Float32BufferAttribute(plumes, 1));
  geo.setIndex(indices);
  return geo;
}

function isInsideRock(x: number, z: number, colliders: RockCollider[], padScale = 0.86): boolean {
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const dx = x - c.x;
    const dz = z - c.z;
    const r = c.radius * padScale;
    if (dx * dx + dz * dz < r * r) return true;
  }
  return false;
}

function computeRockContactAO(x: number, z: number, colliders: RockCollider[]): number {
  let minFactor = 1.0;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const d = Math.hypot(x - c.x, z - c.z);
    const rim = c.radius * 0.86;
    const outer = c.radius * 1.45;
    if (d < outer) {
      const t = Math.max(0, Math.min(1, (d - rim) / (outer - rim)));
      const ao = 0.44 + 0.56 * t;
      if (ao < minFactor) minFactor = ao;
    }
  }
  return minFactor;
}

export function createFlora(
  scene: THREE.Scene,
  coralPositions: THREE.Vector3[],
  rockColliders: RockCollider[],
  amethystPositions: THREE.Vector3[] = []
): FloraSystem {
  const group = new THREE.Group();
  group.name = 'Flora';

  const coralUniformArray = Array.from({ length: MAX_CORALS }, (_, i) =>
    i < coralPositions.length ? coralPositions[i].clone() : new THREE.Vector3()
  );
  const amethystUniformArray = Array.from({ length: MAX_AMETHYST }, (_, i) =>
    i < amethystPositions.length ? amethystPositions[i].clone() : new THREE.Vector3()
  );
  const biolumUniformArray = Array.from({ length: MAX_CORALS }, (_, i) =>
    i < BIOLUM_GLOW_SPOTS.length ? BIOLUM_GLOW_SPOTS[i].clone() : new THREE.Vector3()
  );

  const grassGeo = buildSilkyGrassTuftGeometry();
  const grassMat = new THREE.ShaderMaterial({
    vertexShader: GRASS_VERTEX_SHADER,
    fragmentShader: GRASS_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uCoralPos: { value: coralUniformArray },
      uCoralCount: { value: Math.min(coralPositions.length, MAX_CORALS) },
      uAmethystPos: { value: amethystUniformArray },
      uAmethystCount: { value: Math.min(amethystPositions.length, MAX_AMETHYST) },
      uBiolumPos: { value: biolumUniformArray },
    },
    side: THREE.DoubleSide,
  });

  const maxGrassCount = 138000;
  const grassContactAO = new Float32Array(maxGrassCount);
  const grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, maxGrassCount);
  grassMesh.frustumCulled = false;

  const rand = seededRandom(7711);
  const dummy = new THREE.Object3D();
  let grassIdx = 0;

  let attempts = 0;
  while (grassIdx < 105000 && attempts < 450000) {
    attempts++;
    const x = (rand() - 0.5) * 48;
    const z = (rand() - 0.5) * 38;
    const h = getMainIsletHeight(x, z);
    if (h < 0.08) continue;
    if (isInsideRock(x, z, rockColliders)) continue;

    const driftMask = fbm2D(x * 0.24 + 4.1, z * 0.24 - 2.3, 3) * 0.5 + 0.5;
    const shoreMask = Math.min(1.0, (h - 0.08) / 0.22);
    if (rand() > (0.35 + driftMask * 0.65) * (0.3 + shoreMask * 0.7)) continue;

    dummy.position.set(x, h - 0.015, z);
    dummy.rotation.set((rand() - 0.5) * 0.16, rand() * Math.PI * 2, (rand() - 0.5) * 0.16);
    const scaleXZ = 0.78 + rand() * 0.78;
    const scaleY = (0.72 + rand() * 0.85) * (0.65 + 0.35 * shoreMask);
    dummy.scale.set(scaleXZ, scaleY, scaleXZ);
    dummy.updateMatrix();
    grassContactAO[grassIdx] = computeRockContactAO(x, z, rockColliders);
    grassMesh.setMatrixAt(grassIdx++, dummy.matrix);
  }

  for (const islet of SATELLITE_ISLETS) {
    if (!islet.hasGrass || islet.isCrag) continue;
    const targetTufts = islet.theme === 'lupine-meadow' ? 1850 : 950;
    const maxTries = islet.theme === 'lupine-meadow' ? 9200 : 5400;
    let placed = 0;
    let satTry = 0;
    while (placed < targetTufts && satTry < maxTries && grassIdx < maxGrassCount) {
      satTry++;
      const ang = rand() * Math.PI * 2;
      const rad = Math.sqrt(rand()) * islet.radius * 0.98;
      const x = islet.x + Math.cos(ang) * rad;
      const z = islet.z + Math.sin(ang) * rad;
      const h = getSatelliteIsletHeight(x, z, islet);
      if (h < 0.04 || isInsideRock(x, z, rockColliders, 0.58)) continue;
      dummy.position.set(x, h - 0.015, z);
      dummy.rotation.set((rand() - 0.5) * 0.15, rand() * Math.PI * 2, (rand() - 0.5) * 0.15);
      const s = 0.8 + rand() * 0.75;
      dummy.scale.set(s, s * 0.95, s);
      dummy.updateMatrix();
      grassContactAO[grassIdx] = computeRockContactAO(x, z, rockColliders);
      grassMesh.setMatrixAt(grassIdx++, dummy.matrix);
      placed++;
    }
  }

  grassGeo.setAttribute('aContactAO', new THREE.InstancedBufferAttribute(grassContactAO, 1));
  grassMesh.count = grassIdx;
  grassMesh.instanceMatrix.needsUpdate = true;
  group.add(grassMesh);

  const lavenderGeo = buildLavenderSpireGeometry();
  const lavenderMat = new THREE.ShaderMaterial({
    vertexShader: LAVENDER_VERTEX_SHADER,
    fragmentShader: LAVENDER_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uCoralPos: { value: coralUniformArray },
      uCoralCount: { value: Math.min(coralPositions.length, MAX_CORALS) },
      uBiolumPos: { value: biolumUniformArray },
    },
  });

  const bouquetCenters: Array<[number, number, number]> = [
    [5.8, 6.2, 68],
    [2.6, 4.2, 64],
    [7.8, 3.8, 52],
    [-0.8, 4.2, 56],
    [7.2, 0.8, 48],
    [-6.2, 1.4, 52],
    [-9.2, -1.2, 48],
    [-3.4, -5.2, 54],
    [3.8, -6.2, 54],
    [8.6, -5.4, 52],
    [12.4, -2.4, 48],
    [-11.8, 2.2, 44],
    // 6 extra NW lagoon, right tidal rim & meadow flank bouquets
    [-9.8, -5.2, 46],
    [-4.6, 6.4, 48],
    [1.4, -1.8, 44],
    [11.2, 1.6, 46],
    [6.4, 8.8, 42],
    [-14.2, 0.4, 44],
    // Lush lupine-meadow satellite islet bouquets & a ruin-sanctuary edge accent
    [36.2, 20.4, 52],
    [39.8, 22.8, 48],
    [37.2, 24.4, 44],
    [40.6, 19.6, 42],
    [-54.2, -39.8, 46],
    [-57.6, -42.4, 44],
    [-55.8, -44.6, 40],
    [-31.8, -46.2, 26],
  ];

  const totalLavender = bouquetCenters.reduce((acc, c) => acc + c[2], 0);
  const lavenderMesh = new THREE.InstancedMesh(lavenderGeo, lavenderMat, totalLavender);
  lavenderMesh.frustumCulled = false;

  const upVec = new THREE.Vector3(0, 1, 0);
  const splayAxis = new THREE.Vector3();
  const splayQuat = new THREE.Quaternion();
  const yawQuat = new THREE.Quaternion();

  let lavIdx = 0;
  for (const [cx, cz, count] of bouquetCenters) {
    for (let k = 0; k < count; k++) {
      const ang = rand() * Math.PI * 2;
      const radialFrac = Math.pow(rand(), 0.85);
      const dist = radialFrac * 1.45;
      const x = cx + Math.cos(ang) * dist;
      const z = cz + Math.sin(ang) * dist;
      const h = getTerrainHeight(x, z);
      if (h < 0.08 || isInsideRock(x, z, rockColliders, 0.75)) continue;

      // Outward radial splay (0.15-0.32 rad near bouquet perimeter) for full natural lupine clusters
      const splayAngle = radialFrac * (0.16 + rand() * 0.16) + (rand() - 0.5) * 0.06;
      splayAxis.set(-Math.sin(ang), 0, Math.cos(ang)).normalize();
      splayQuat.setFromAxisAngle(splayAxis, splayAngle);
      yawQuat.setFromAxisAngle(upVec, rand() * Math.PI * 2);

      dummy.position.set(x, h - 0.015, z);
      dummy.quaternion.multiplyQuaternions(splayQuat, yawQuat);
      const s = 1.05 + rand() * 0.62;
      dummy.scale.set(s, s * (0.90 + rand() * 0.34), s);
      dummy.updateMatrix();
      lavenderMesh.setMatrixAt(lavIdx++, dummy.matrix);
    }
  }
  lavenderMesh.count = lavIdx;
  lavenderMesh.instanceMatrix.needsUpdate = true;
  group.add(lavenderMesh);

  const starGeo = buildStarBlossomGeometry();
  const starMat = new THREE.ShaderMaterial({
    vertexShader: STAR_FLOWER_VERTEX_SHADER,
    fragmentShader: STAR_FLOWER_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
    },
    side: THREE.DoubleSide,
  });

  const maxStars = 880;
  const starMesh = new THREE.InstancedMesh(starGeo, starMat, maxStars);
  starMesh.frustumCulled = false;

  let starIdx = 0;
  let starTry = 0;
  while (starIdx < 650 && starTry < 12000) {
    starTry++;
    const x = (rand() - 0.5) * 34;
    const z = (rand() - 0.5) * 26;
    const h = getMainIsletHeight(x, z);
    if (h < 0.14 || isInsideRock(x, z, rockColliders)) continue;

    const patchCount = 1 + Math.floor(rand() * 3);
    for (let p = 0; p < patchCount && starIdx < 650; p++) {
      const px = x + (rand() - 0.5) * 0.85;
      const pz = z + (rand() - 0.5) * 0.85;
      const ph = getMainIsletHeight(px, pz);
      if (ph < 0.12 || isInsideRock(px, pz, rockColliders)) continue;

      dummy.position.set(px, ph - 0.008, pz);
      dummy.rotation.set((rand() - 0.5) * 0.34, rand() * Math.PI * 2, (rand() - 0.5) * 0.34);
      const s = 0.88 + rand() * 0.52;
      dummy.scale.set(s, s * (0.85 + rand() * 0.32), s);
      dummy.updateMatrix();
      starMesh.setMatrixAt(starIdx++, dummy.matrix);
    }
  }

  // Ground star blossoms carpeting grassy satellite islets
  const grassyIslets = SATELLITE_ISLETS.filter((isl) => isl.hasGrass && !isl.isCrag);
  let satStarTry = 0;
  while (starIdx < maxStars && satStarTry < 5000 && grassyIslets.length > 0) {
    satStarTry++;
    const islet = grassyIslets[satStarTry % grassyIslets.length];
    const ang = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * islet.radius * 0.84;
    const px = islet.x + Math.cos(ang) * rad;
    const pz = islet.z + Math.sin(ang) * rad;
    const ph = getSatelliteIsletHeight(px, pz, islet);
    if (ph < 0.08 || isInsideRock(px, pz, rockColliders, 0.68)) continue;

    dummy.position.set(px, ph - 0.008, pz);
    dummy.rotation.set((rand() - 0.5) * 0.34, rand() * Math.PI * 2, (rand() - 0.5) * 0.34);
    const s = 0.90 + rand() * 0.54;
    dummy.scale.set(s, s * (0.85 + rand() * 0.32), s);
    dummy.updateMatrix();
    starMesh.setMatrixAt(starIdx++, dummy.matrix);
  }
  starMesh.count = starIdx;
  starMesh.instanceMatrix.needsUpdate = true;
  group.add(starMesh);

  // 4th Botanical Layer: Glowing Coastal Star-Reeds along damp shorelines
  const reedGeo = buildCoastalStarReedGeometry();
  const reedMat = new THREE.ShaderMaterial({
    vertexShader: REED_VERTEX_SHADER,
    fragmentShader: REED_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
    },
    side: THREE.DoubleSide,
  });

  const maxReeds = 860;
  const reedSeeds = new Float32Array(maxReeds);
  const reedMesh = new THREE.InstancedMesh(reedGeo, reedMat, maxReeds);
  reedMesh.frustumCulled = false;

  let reedIdx = 0;
  let reedTry = 0;
  while (reedIdx < 520 && reedTry < 26000) {
    reedTry++;
    const x = (rand() - 0.5) * 48;
    const z = (rand() - 0.5) * 40;
    const h = getTerrainHeight(x, z);
    if (h < 0.035 || h > 0.18) continue;
    if (isInsideRock(x, z, rockColliders, 1.08)) continue;

    const clusterN = 2 + Math.floor(rand() * 4);
    for (let k = 0; k < clusterN && reedIdx < 520; k++) {
      const rx = x + (rand() - 0.5) * 0.72;
      const rz = z + (rand() - 0.5) * 0.72;
      const rh = getTerrainHeight(rx, rz);
      if (rh < 0.035 || rh > 0.18 || isInsideRock(rx, rz, rockColliders, 1.08)) continue;

      dummy.position.set(rx, rh - 0.02, rz);
      dummy.rotation.set((rand() - 0.5) * 0.18, rand() * Math.PI * 2, (rand() - 0.5) * 0.18);
      const s = 0.78 + rand() * 0.58;
      dummy.scale.set(s, s * (0.85 + rand() * 0.35), s);
      dummy.updateMatrix();
      reedSeeds[reedIdx] = rand();
      reedMesh.setMatrixAt(reedIdx++, dummy.matrix);
    }
  }

  // Luminous coastal star-reeds along coral-atoll rims, volcanic cliffs & lupine meadows
  const shoreIslets = SATELLITE_ISLETS.filter(
    (isl) =>
      Math.hypot(isl.x, isl.z) < 115 &&
      (isl.theme === 'coral-atoll' || isl.theme === 'lupine-meadow' || isl.theme === 'volcanic-cliff' || isl.theme === 'ruin-sanctuary')
  );
  let satReedTry = 0;
  while (reedIdx < maxReeds && satReedTry < 12000 && shoreIslets.length > 0) {
    satReedTry++;
    const islet = shoreIslets[satReedTry % shoreIslets.length];
    const ang = rand() * Math.PI * 2;
    const rad = islet.radius * (0.58 + rand() * 0.56);
    const rx = islet.x + Math.cos(ang) * rad;
    const rz = islet.z + Math.sin(ang) * rad;
    const rh = getSatelliteIsletHeight(rx, rz, islet);
    if (rh < 0.03 || rh > 0.22 || isInsideRock(rx, rz, rockColliders, 0.92)) continue;

    dummy.position.set(rx, rh - 0.02, rz);
    dummy.rotation.set((rand() - 0.5) * 0.18, rand() * Math.PI * 2, (rand() - 0.5) * 0.18);
    const s = 0.82 + rand() * 0.62;
    dummy.scale.set(s, s * (0.85 + rand() * 0.35), s);
    dummy.updateMatrix();
    reedSeeds[reedIdx] = rand();
    reedMesh.setMatrixAt(reedIdx++, dummy.matrix);
  }
  reedGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(reedSeeds, 1));
  reedMesh.count = reedIdx;
  reedMesh.instanceMatrix.needsUpdate = true;
  group.add(reedMesh);

  scene.add(group);

  return {
    group,
    update(time: number, camera: THREE.Camera) {
      grassMat.uniforms.uTime.value = time;
      grassMat.uniforms.uCameraPos.value.copy(camera.position);
      lavenderMat.uniforms.uTime.value = time;
      lavenderMat.uniforms.uCameraPos.value.copy(camera.position);
      starMat.uniforms.uTime.value = time;
      starMat.uniforms.uCameraPos.value.copy(camera.position);
      reedMat.uniforms.uTime.value = time;
      reedMat.uniforms.uCameraPos.value.copy(camera.position);
    },
    dispose() {
      grassGeo.dispose();
      grassMat.dispose();
      lavenderGeo.dispose();
      lavenderMat.dispose();
      starGeo.dispose();
      starMat.dispose();
      reedGeo.dispose();
      reedMat.dispose();
    },
  };
}
