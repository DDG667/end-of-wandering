import * as THREE from 'three';
import {
  BIOLUM_GLOW_SPOTS,
  SUN_DIR,
  WATER_Y,
  getTerrainHeight,
  seededRandom,
} from './config';
import { SKY_HORIZON_GLSL } from './sky';
import type { BasaltPBRTextures } from './textures';
import type { RockCollider } from './terrain';

export interface LandmarksSystem {
  group: THREE.Group;
  colliders: RockCollider[];
  update: (time: number, camera: THREE.Camera) => void;
  dispose: () => void;
}

const MAX_CORALS = 8;

const MONOLITH_VERTEX_SHADER = /* glsl */ `
attribute float aRuneMask;
attribute float aRuneHeight;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vRuneMask;
varying float vRuneHeight;

void main() {
  vRuneMask = aRuneMask;
  vRuneHeight = aRuneHeight;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const MONOLITH_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform sampler2D tRockNormal;
uniform sampler2D tRockDetail;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vRuneMask;
varying float vRuneHeight;

${SKY_HORIZON_GLSL}

void main() {
  vec3 N0 = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  vec3 n2 = abs(N0);
  n2 *= n2;
  vec3 blendW = n2 * n2;
  blendW /= max(blendW.x + blendW.y + blendW.z, 1e-4);

  float s1 = 0.45;
  float s2 = 1.45;
  vec4 det1 = vec4(0.0);
  vec4 det2 = vec4(0.0);
  vec3 nPerturb = vec3(0.0);

  if (blendW.x > 0.005) {
    vec2 uvYZ1 = vWorldPos.zy * s1;
    vec2 uvYZ2 = vWorldPos.zy * s2;
    det1 += texture2D(tRockDetail, uvYZ1) * blendW.x;
    det2 += texture2D(tRockDetail, uvYZ2) * blendW.x;
    vec3 tYZ = texture2D(tRockNormal, vWorldPos.zy * 0.95).xyz * 2.0 - 1.0;
    nPerturb += vec3(0.0, tYZ.y, tYZ.x) * blendW.x;
  }
  if (blendW.y > 0.005) {
    vec2 uvXZ1 = vWorldPos.xz * s1;
    vec2 uvXZ2 = vWorldPos.xz * s2;
    det1 += texture2D(tRockDetail, uvXZ1) * blendW.y;
    det2 += texture2D(tRockDetail, uvXZ2) * blendW.y;
    vec3 tXZ = texture2D(tRockNormal, vWorldPos.xz * 0.95).xyz * 2.0 - 1.0;
    nPerturb += vec3(tXZ.x, 0.0, tXZ.y) * blendW.y;
  }
  if (blendW.z > 0.005) {
    vec2 uvXY1 = vWorldPos.xy * s1;
    vec2 uvXY2 = vWorldPos.xy * s2;
    det1 += texture2D(tRockDetail, uvXY1) * blendW.z;
    det2 += texture2D(tRockDetail, uvXY2) * blendW.z;
    vec3 tXY = texture2D(tRockNormal, vWorldPos.xy * 0.95).xyz * 2.0 - 1.0;
    nPerturb += vec3(tXY.x, tXY.y, 0.0) * blendW.z;
  }

  vec3 N = normalize(N0 + nPerturb * 0.36);

  float tonal = det1.r * 0.58 + det2.r * 0.42;
  float creviceAO = clamp(det1.b * 0.65 + det2.b * 0.35, 0.22, 1.0);
  float edgeWear = clamp(det1.a * 0.65 + det2.a * 0.35, 0.0, 1.0);

  vec3 rockBase = mix(vec3(0.008, 0.010, 0.022), vec3(0.026, 0.032, 0.052), tonal) * creviceAO;
  rockBase += vec3(0.016, 0.018, 0.030) * edgeWear * smoothstep(0.1, 0.85, N.y + 0.2);

  float wetBand = 1.0 - smoothstep(0.02, 0.30, vWorldPos.y);
  float ndotl = max(dot(N, L), 0.0);
  float hemi = N.y * 0.5 + 0.5;
  vec3 skyAmb = mix(vec3(0.07, 0.09, 0.20), vec3(0.22, 0.26, 0.46), hemi);

  float fresnel = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-4), 3.4);
  float sunRim = pow(max(dot(reflect(-V, N), L), 1e-4), 9.0) * fresnel;
  vec3 sunCol = vec3(0.86, 0.46, 0.30) * (ndotl * 0.30 + sunRim * 0.58) * creviceAO;

  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 1e-4), mix(24.0, 84.0, wetBand)) * (0.14 + wetBand * 0.38);

  // Etched Black Shores circuit runes with slow upward traveling phase wave
  float waveUp = sin(vRuneHeight * 11.0 - uTime * 2.1) * 0.5 + 0.5;
  float runePulse = 0.55 + 0.45 * (waveUp * waveUp);
  float circuitDash = smoothstep(0.18, 0.82, sin(vRuneHeight * 26.0 + uTime * 1.4) * 0.5 + 0.5);
  vec3 runeCol = mix(vec3(0.08, 0.42, 1.38), vec3(0.45, 0.92, 1.75), runePulse);
  vec3 runeEmit = runeCol * vRuneMask * (0.65 + 0.65 * runePulse * circuitDash) * 1.35;

  float waterRim = exp(-abs(vWorldPos.y - 0.03) * 11.5) * max(0.0, 0.7 - N.y * 0.4);
  vec3 col = rockBase * skyAmb + sunCol + vec3(0.92, 0.62, 0.44) * spec + vec3(0.05, 0.24, 0.96) * waterRim * 0.42 + runeEmit;

  float dist = length(uCameraPos - vWorldPos);
  float fog = smoothstep(75.0, 380.0, dist);
  col = mix(col, computeHorizonColor(vWorldPos - uCameraPos, L), fog * 0.58);

  gl_FragColor = vec4(col, 1.0);
}
`;

const PEBBLE_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vNormal;

void main() {
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PEBBLE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform sampler2D tRockDetail;
uniform vec3 uCoralPos[${MAX_CORALS}];
uniform float uCoralCount;

varying vec3 vWorldPos;
varying vec3 vNormal;

${SKY_HORIZON_GLSL}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  vec4 det = texture2D(tRockDetail, vWorldPos.xz * 1.25);
  vec3 base = mix(vec3(0.008, 0.011, 0.024), vec3(0.032, 0.038, 0.062), det.r) * clamp(det.b, 0.30, 1.0);

  float hemi = N.y * 0.5 + 0.5;
  vec3 skyAmb = mix(vec3(0.06, 0.08, 0.18), vec3(0.22, 0.25, 0.44), hemi);
  float ndotl = max(dot(N, L), 0.0);
  float wet = 1.0 - smoothstep(0.0, 0.22, vWorldPos.y);

  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 1e-4), mix(26.0, 88.0, wet)) * (0.10 + wet * 0.42);
  float fresnel = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-4), 3.4);

  vec3 coralBounce = vec3(0.0);
  for (int i = 0; i < ${MAX_CORALS}; i++) {
    if (float(i) >= uCoralCount) break;
    vec3 dVec = uCoralPos[i] - vWorldPos;
    float d2 = dot(dVec, dVec);
    if (d2 > 324.0) continue;
    coralBounce += vec3(0.06, 0.26, 1.05) * exp(-sqrt(d2) * 0.46) * 0.72;
  }

  vec3 col = base * (skyAmb + vec3(0.84, 0.46, 0.30) * ndotl * 0.34)
           + vec3(0.92, 0.62, 0.44) * spec
           + vec3(0.18, 0.30, 0.66) * fresnel * (0.08 + wet * 0.36)
           + coralBounce;

  float dist = length(uCameraPos - vWorldPos);
  float fog = smoothstep(70.0, 360.0, dist);
  col = mix(col, computeHorizonColor(vWorldPos - uCameraPos, L), fog * 0.58);

  gl_FragColor = vec4(col, 1.0);
}
`;

const SHARD_VERTEX_SHADER = /* glsl */ `
attribute float aFacetPhase;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vHeightT;

void main() {
  vHeightT = clamp((position.y + 0.9) / 1.8, 0.0, 1.0);
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SHARD_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vHeightT;

${SKY_HORIZON_GLSL}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  float fresnel = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-4), 2.1);
  float band = 0.5 + 0.5 * sin(vHeightT * 10.0 - uTime * 2.2);

  vec3 obsidian = vec3(0.015, 0.018, 0.055);
  vec3 cobalt = vec3(0.08, 0.34, 1.25);
  vec3 iceTip = vec3(0.42, 0.88, 1.72);
  vec3 col = mix(obsidian, cobalt, smoothstep(0.18, 0.72, abs(vHeightT - 0.5) * 2.0 + fresnel * 0.45));
  col = mix(col, iceTip, fresnel * 0.58 + band * 0.16);

  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 1e-4), 96.0);
  col += vec3(0.95, 0.84, 1.18) * spec * 0.9;
  col += vec3(0.68, 0.36, 0.92) * fresnel * 0.32;

  float dist = length(uCameraPos - vWorldPos);
  float fog = smoothstep(85.0, 380.0, dist);
  col = mix(col, computeHorizonColor(vWorldPos - uCameraPos, L), fog * 0.56);

  gl_FragColor = vec4(col, 1.0);
}
`;

const ASTROLABE_VERTEX_SHADER = /* glsl */ `
attribute float aSeed;

varying vec2 vUv;
varying float vSeed;

void main() {
  vUv = uv;
  vSeed = aSeed;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const ASTROLABE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;

varying vec2 vUv;
varying float vSeed;

void main() {
  float across = abs(vUv.y - 0.5) * 2.0;
  float coreLine = exp(-(across * across) * 14.0);
  float angle = vUv.x * 6.2831853;
  float dash = smoothstep(-0.15, 0.55, sin(angle * 12.0 + uTime * 0.9 + vSeed));
  float tick = pow(max(sin(angle * 36.0) * 0.5 + 0.5, 1e-4), 8.0) * 0.65;
  float pulseOrbit = pow(max(sin(angle - uTime * 1.4 + vSeed) * 0.5 + 0.5, 1e-4), 6.0);

  float alpha = coreLine * (0.28 + 0.52 * dash + tick * 0.4 + pulseOrbit * 0.9) * 0.82;
  vec3 col = mix(vec3(0.14, 0.46, 1.32), vec3(0.65, 0.88, 1.85), pulseOrbit * 0.75 + tick * 0.35);
  col += vec3(0.32, 0.18, 0.68) * (1.0 - dash) * 0.3;

  gl_FragColor = vec4(col * alpha, alpha);
}
`;

const WATER_LILY_VERTEX_SHADER = /* glsl */ `
attribute float aCore;
attribute float aPhase;

uniform float uTime;

varying float vCore;
varying vec3 vNormal;
varying vec3 vWorldPos;

void main() {
  vCore = aCore;
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  wp.y += sin(uTime * 1.35 + aPhase) * 0.009;
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WATER_LILY_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform vec3 uCameraPos;

varying float vCore;
varying vec3 vNormal;
varying vec3 vWorldPos;

${SKY_HORIZON_GLSL}

void main() {
  if (vCore < -0.5) {
    // Deep glossy wet lily-pad leaf base
    vec3 Np = normalize(vNormal);
    vec3 Vp = normalize(uCameraPos - vWorldPos);
    float rimPad = pow(max(1.0 - clamp(dot(Np, Vp), 0.0, 1.0), 1e-4), 3.0);
    gl_FragColor = vec4(vec3(0.012, 0.024, 0.044) + vec3(0.06, 0.22, 0.55) * rimPad * 0.35, 1.0);
    return;
  }
  if (vCore > 1.5) {
    // Soft lagoon under-glow halo
    gl_FragColor = vec4(vec3(0.10, 0.42, 1.25), 1.0);
    return;
  }
  if (vCore > 0.5) {
    gl_FragColor = vec4(vec3(0.68, 0.84, 1.42), 1.0);
    return;
  }

  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  float rim = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-4), 2.2);
  float backlit = pow(max(dot(-V, L), 1e-4), 2.5);
  vec3 col = vec3(0.012, 0.009, 0.026) + vec3(0.20, 0.24, 0.64) * rim * 0.48 + vec3(0.56, 0.32, 0.44) * backlit * 0.18;

  float dist = length(uCameraPos - vWorldPos);
  float fog = smoothstep(55.0, 260.0, dist);
  col = mix(col, computeHorizonColor(vWorldPos - uCameraPos, L), fog * 0.52);

  gl_FragColor = vec4(col, 1.0);
}
`;

const LILY_GLOW_VERT = /* glsl */ `
attribute float aPhase;

uniform float uTime;

varying vec2 vUv;
varying float vPulse;

void main() {
  vUv = uv;
  vPulse = 0.72 + 0.28 * sin(uTime * 1.45 + aPhase);
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const LILY_GLOW_FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;
varying float vPulse;

void main() {
  float d = length(vUv - 0.5) * 2.0;
  if (d > 1.0) discard;
  float glow = exp(-(d * d) * 4.8) * (1.0 - smoothstep(0.65, 1.0, d));
  vec3 col = mix(vec3(0.06, 0.30, 1.15), vec3(0.32, 0.72, 1.65), exp(-(d * d) * 10.0));
  gl_FragColor = vec4(col * glow * vPulse * 0.42, glow * vPulse * 0.42);
}
`;

function appendMonolithPillar(
  baseX: number,
  baseY: number,
  baseZ: number,
  width: number,
  height: number,
  depth: number,
  tiltX: number,
  tiltZ: number,
  rotY: number,
  hasRuneStripe: boolean,
  positions: number[],
  normals: number[],
  runeMasks: number[],
  runeHeights: number[],
  indices: number[]
) {
  const segsY = 6;
  const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltX, rotY, tiltZ, 'YXZ'));
  const offset = new THREE.Vector3(baseX, baseY, baseZ);

  const rings: THREE.Vector3[][] = [];
  for (let iy = 0; iy <= segsY; iy++) {
    const t = iy / segsY;
    const taper = 1.0 - t * 0.26;
    const hw = width * 0.5 * taper;
    const hd = depth * 0.5 * taper;
    const bevel = Math.min(hw, hd) * 0.22;
    const y = t * height - (iy === segsY ? (width + depth) * 0.08 : 0);

    // Asymmetric fractured slanted top edge
    const slopeTop = iy === segsY ? 0.16 * width : 0;

    const localPts = [
      new THREE.Vector3(-hw + bevel, y, -hd),
      new THREE.Vector3(hw - bevel, y + slopeTop * 0.4, -hd),
      new THREE.Vector3(hw, y + slopeTop * 0.7, -hd + bevel),
      new THREE.Vector3(hw, y + slopeTop, hd - bevel),
      new THREE.Vector3(hw - bevel, y + slopeTop * 0.8, hd),
      new THREE.Vector3(-hw + bevel, y + slopeTop * 0.2, hd),
      new THREE.Vector3(-hw, y, hd - bevel),
      new THREE.Vector3(-hw, y, -hd + bevel),
    ];

    rings.push(localPts.map((pt) => pt.applyQuaternion(quat).add(offset)));
  }

  const pushQuad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, rune: number, h0: number, h1: number) => {
    const ab = new THREE.Vector3().subVectors(b, a);
    const ac = new THREE.Vector3().subVectors(c, a);
    const n = new THREE.Vector3().crossVectors(ab, ac).normalize();
    const vBase = positions.length / 3;
    const pts = [a, b, c, d];
    const hs = [h0, h0, h1, h1];
    for (let i = 0; i < 4; i++) {
      positions.push(pts[i].x, pts[i].y, pts[i].z);
      normals.push(n.x, n.y, n.z);
      runeMasks.push(rune);
      runeHeights.push(hs[i]);
    }
    indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
  };

  for (let iy = 0; iy < segsY; iy++) {
    const r0 = rings[iy];
    const r1 = rings[iy + 1];
    const h0 = iy / segsY;
    const h1 = (iy + 1) / segsY;
    const runeBand = hasRuneStripe && iy >= 1 && iy <= segsY - 1 ? 1.0 : 0.0;
    for (let i = 0; i < r0.length; i++) {
      const next = (i + 1) % r0.length;
      // Glowing etched circuit strips only along the thin beveled chamfer seams (i === 1, 5)
      const isRuneSeam = runeBand > 0.5 && (i === 1 || i === 5) ? 1.0 : 0.0;
      pushQuad(r0[i], r0[next], r1[next], r1[i], isRuneSeam, h0, h1);
    }
  }

  // Top fractured cap fan
  const topRing = rings[segsY];
  const center = new THREE.Vector3();
  for (const p of topRing) center.add(p);
  center.divideScalar(topRing.length);
  center.y += 0.08;

  const topN = new THREE.Vector3(0, 1, 0).applyQuaternion(quat).normalize();
  const cIdx = positions.length / 3;
  positions.push(center.x, center.y, center.z);
  normals.push(topN.x, topN.y, topN.z);
  runeMasks.push(0);
  runeHeights.push(1);

  for (let i = 0; i < topRing.length; i++) {
    const p = topRing[i];
    positions.push(p.x, p.y, p.z);
    normals.push(topN.x, topN.y, topN.z);
    runeMasks.push(0);
    runeHeights.push(1);
  }
  for (let i = 0; i < topRing.length; i++) {
    const next = (i + 1) % topRing.length;
    indices.push(cIdx, cIdx + 1 + i, cIdx + 1 + next);
  }
}

function buildShorelineCobbleGeometry(): THREE.BufferGeometry {
  const geo = new THREE.DodecahedronGeometry(0.18, 1);
  const pos = geo.attributes.position;
  const rand = seededRandom(3319);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = 0.85 + rand() * 0.25;
    pos.setXYZ(i, x * 1.25 * n, y * 0.54, z * 1.05 * n);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildDoubleCrystalShardGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  const sides = 6;
  const rMid = 0.24;
  const hMid = 0.42;
  const hTip = 0.98;

  const ringTop: THREE.Vector3[] = [];
  const ringBot: THREE.Vector3[] = [];
  for (let s = 0; s < sides; s++) {
    const a = (s / sides) * Math.PI * 2;
    const rad = rMid * (s % 2 === 0 ? 1.05 : 0.88);
    ringTop.push(new THREE.Vector3(Math.cos(a) * rad, hMid, Math.sin(a) * rad));
    ringBot.push(new THREE.Vector3(Math.cos(a + 0.12) * rad * 0.85, -hMid, Math.sin(a + 0.12) * rad * 0.85));
  }
  const topApex = new THREE.Vector3(0.03, hTip, -0.02);
  const botApex = new THREE.Vector3(-0.02, -hTip * 0.85, 0.02);

  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    const ab = new THREE.Vector3().subVectors(b, a);
    const ac = new THREE.Vector3().subVectors(c, a);
    const n = new THREE.Vector3().crossVectors(ab, ac).normalize();
    const base = positions.length / 3;
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    normals.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
    indices.push(base, base + 1, base + 2);
  };

  for (let s = 0; s < sides; s++) {
    const sn = (s + 1) % sides;
    pushTri(ringBot[s], ringBot[sn], ringTop[sn]);
    pushTri(ringBot[s], ringTop[sn], ringTop[s]);
    pushTri(ringTop[s], ringTop[sn], topApex);
    pushTri(ringBot[sn], ringBot[s], botApex);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

function buildFloatingLilyGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const cores: number[] = [];
  const indices: number[] = [];

  const centerIdx = 0;
  positions.push(0, 0.008, 0);
  normals.push(0, 1, 0);
  cores.push(1.0);

  for (let p = 0; p < 5; p++) {
    const ang = (p / 5) * Math.PI * 2;
    const leftAng = ang - 0.36;
    const rightAng = ang + 0.36;

    const iL = positions.length / 3;
    positions.push(Math.cos(leftAng) * 0.085, 0.028, Math.sin(leftAng) * 0.085);
    normals.push(Math.cos(leftAng) * 0.22, 0.96, Math.sin(leftAng) * 0.22);
    cores.push(0.0);

    const iR = positions.length / 3;
    positions.push(Math.cos(rightAng) * 0.085, 0.028, Math.sin(rightAng) * 0.085);
    normals.push(Math.cos(rightAng) * 0.22, 0.96, Math.sin(rightAng) * 0.22);
    cores.push(0.0);

    const iTip = positions.length / 3;
    positions.push(Math.cos(ang) * 0.145, 0.042, Math.sin(ang) * 0.145);
    normals.push(Math.cos(ang) * 0.32, 0.94, Math.sin(ang) * 0.32);
    cores.push(0.0);

    indices.push(centerIdx, iL, iTip, centerIdx, iTip, iR);
  }

  // Soft tiny glowing stamen heart
  const coreGeo = new THREE.OctahedronGeometry(0.024, 0);
  coreGeo.translate(0, 0.024, 0);
  const cp = coreGeo.attributes.position;
  const cn = coreGeo.attributes.normal;
  const cBase = positions.length / 3;
  for (let i = 0; i < cp.count; i++) {
    positions.push(cp.getX(i), cp.getY(i), cp.getZ(i));
    normals.push(cn.getX(i), cn.getY(i), cn.getZ(i));
    cores.push(1.0);
  }
  if (coreGeo.index) {
    for (let i = 0; i < coreGeo.index.count; i++) indices.push(cBase + coreGeo.index.getX(i));
  } else {
    for (let i = 0; i < cp.count; i++) indices.push(cBase + i);
  }
  coreGeo.dispose();

  // Dark wet notched circular lily-pad leaf disc right under the blossom
  const padSegs = 12;
  const padR = 0.165;
  const padCenter = positions.length / 3;
  positions.push(0, 0.002, 0);
  normals.push(0, 1, 0);
  cores.push(-1.0);
  const padRingStart = positions.length / 3;
  for (let i = 0; i <= padSegs; i++) {
    const a = (i / padSegs) * Math.PI * 1.88 + 0.18;
    positions.push(Math.cos(a) * padR, 0.004, Math.sin(a) * padR);
    normals.push(0, 1, 0);
    cores.push(-1.0);
  }
  for (let i = 0; i < padSegs; i++) {
    indices.push(padCenter, padRingStart + i, padRingStart + i + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aCore', new THREE.Float32BufferAttribute(cores, 1));
  geo.setIndex(indices);
  return geo;
}

function isInsideCollider(x: number, z: number, colliders: RockCollider[], pad = 0.92): boolean {
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const dx = x - c.x;
    const dz = z - c.z;
    const r = c.radius * pad;
    if (dx * dx + dz * dz < r * r) return true;
  }
  return false;
}

export function createLandmarks(
  scene: THREE.Scene,
  basaltTextures: BasaltPBRTextures,
  rockColliders: RockCollider[],
  coralPositions: THREE.Vector3[]
): LandmarksSystem {
  const group = new THREE.Group();
  group.name = 'BlackShoresLandmarks';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  // 1. Black Shores Fractured Rune Monoliths & Coastal Archway Framing the Sanctuary
  const monoPos: number[] = [];
  const monoNorm: number[] = [];
  const monoRuneMask: number[] = [];
  const monoRuneHeight: number[] = [];
  const monoIndices: number[] = [];

  const landmarkColliders: RockCollider[] = [];

  const pillarSpecs = [
    // Northwest Sunset Obelisk Pair + Grounded Stepped Basalt Plinths (zero floating lintel)
    { x: -17.5, z: -13.2, w: 0.92, h: 4.8, d: 0.84, tx: 0.08, tz: -0.22, ry: 0.42, rune: true },
    { x: -17.5, z: -13.2, w: 1.55, h: 0.55, d: 1.45, tx: 0.0, tz: 0.0, ry: 0.42, rune: false },
    { x: -21.2, z: -8.8, w: 0.86, h: 3.9, d: 0.78, tx: -0.10, tz: 0.18, ry: -0.35, rune: true },
    { x: -21.2, z: -8.8, w: 1.42, h: 0.48, d: 1.32, tx: 0.0, tz: 0.0, ry: -0.35, rune: false },
    // Northern Lagoon Sanctuary Monolith Trio
    { x: 15.8, z: -11.4, w: 0.88, h: 4.4, d: 0.82, tx: -0.08, tz: 0.15, ry: 0.55, rune: true },
    { x: 19.4, z: -7.2, w: 0.74, h: 3.1, d: 0.68, tx: 0.12, tz: -0.14, ry: -0.40, rune: true },
    { x: 17.8, z: -9.5, w: 0.60, h: 2.2, d: 0.56, tx: 0.06, tz: 0.20, ry: 0.12, rune: false },
    // Right-midground volcanic-cliff headland (26, -36) weathered sentinel & plinth
    { x: 27.4, z: -35.6, w: 1.05, h: 5.4, d: 0.94, tx: 0.12, tz: -0.20, ry: 0.38, rune: true },
    { x: 27.4, z: -35.6, w: 1.75, h: 0.58, d: 1.62, tx: 0.0, tz: 0.0, ry: 0.38, rune: false },
    { x: 24.4, z: -37.2, w: 0.76, h: 2.35, d: 0.70, tx: -0.14, tz: 0.16, ry: -0.32, rune: true },
    // Ruin-Sanctuary (-30, -48): Terraced temple ensemble with leaning obelisk & flanking fractured columns
    { x: -29.2, z: -47.0, w: 1.06, h: 5.3, d: 0.96, tx: -0.10, tz: 0.18, ry: -0.45, rune: true },
    { x: -29.2, z: -47.0, w: 1.78, h: 0.56, d: 1.64, tx: 0.0, tz: 0.0, ry: -0.45, rune: false },
    { x: -32.4, z: -49.2, w: 0.80, h: 3.1, d: 0.74, tx: 0.10, tz: -0.12, ry: 0.25, rune: true },
    { x: -26.8, z: -49.8, w: 0.72, h: 2.2, d: 0.68, tx: -0.12, tz: -0.14, ry: 0.78, rune: false },
    // Ruin-Sanctuary (8, -64): Staggered 3-obelisk descending shrine colonnade
    { x: 7.4, z: -63.0, w: 1.08, h: 5.6, d: 0.98, tx: -0.09, tz: 0.14, ry: 0.44, rune: true },
    { x: 7.4, z: -63.0, w: 1.78, h: 0.56, d: 1.66, tx: 0.0, tz: 0.0, ry: 0.44, rune: false },
    { x: 10.6, z: -64.8, w: 0.82, h: 3.8, d: 0.76, tx: 0.08, tz: -0.16, ry: 0.44, rune: true },
    { x: 5.0, z: -66.0, w: 0.68, h: 2.4, d: 0.64, tx: -0.10, tz: 0.10, ry: 0.44, rune: false },
    // Basalt-Columns (-46, -72) lone weathered sentinel obelisk beside the column causeway
    { x: -49.2, z: -73.8, w: 0.98, h: 4.8, d: 0.90, tx: -0.08, tz: 0.14, ry: 0.35, rune: true },
    { x: -49.2, z: -73.8, w: 1.62, h: 0.52, d: 1.52, tx: 0.0, tz: 0.0, ry: 0.35, rune: false },
  ];

  // Giant's Causeway stepped hexagonal basalt column fortresses on basalt-columns islets
  const causewayRand = seededRandom(4252);
  const appendBasaltFortress = (
    cx: number,
    cz: number,
    count: number,
    spread: number,
    maxH: number,
    runeCount: number
  ) => {
    for (let k = 0; k < count; k++) {
      const radial = k === 0 ? 0 : Math.sqrt(k / count) * spread;
      const ang = k * 2.39996 + causewayRand() * 0.25;
      const x = cx + Math.cos(ang) * radial;
      const z = cz + Math.sin(ang) * radial;
      const distNorm = radial / Math.max(spread, 1);
      const h = (0.55 + (1.0 - distNorm * 0.82) * maxH) * (0.78 + causewayRand() * 0.36);
      const w = 1.0 + causewayRand() * 0.36;
      const d = 0.96 + causewayRand() * 0.34;
      const tx = (causewayRand() - 0.5) * 0.10;
      const tz = (causewayRand() - 0.5) * 0.10;
      const ry = causewayRand() * Math.PI;
      const hasRune = k < runeCount;
      pillarSpecs.push({ x, z, w, h, d, tx, tz, ry, rune: hasRune });
    }
  };
  appendBasaltFortress(42.0, -52.0, 18, 5.2, 4.1, 4);
  appendBasaltFortress(-45.2, -71.2, 14, 4.4, 3.4, 3);

  for (const ps of pillarSpecs) {
    const baseY = Math.max(-0.22, getTerrainHeight(ps.x, ps.z) - 0.14);
    appendMonolithPillar(
      ps.x,
      baseY,
      ps.z,
      ps.w,
      ps.h,
      ps.d,
      ps.tx,
      ps.tz,
      ps.ry,
      ps.rune,
      monoPos,
      monoNorm,
      monoRuneMask,
      monoRuneHeight,
      monoIndices
    );
    if (ps.h >= 0.45) {
      landmarkColliders.push({
        x: ps.x,
        z: ps.z,
        radius: Math.max(ps.w, ps.d) * 0.62,
        topY: baseY + ps.h,
        baseY,
        kind: 'monolith',
      });
    }
  }

  // Stepped Hexagonal Mini-Basalt Column Clusters flanking shoreline ledges
  const rand = seededRandom(9201);
  const clusterSpots: Array<[number, number, number]> = [
    [-12.8, 3.8, 7],
    [13.6, 6.2, 6],
    [-8.8, -5.8, 6],
    [9.4, -8.8, 7],
    [1.8, 9.8, 5],
    [-15.8, 1.2, 5],
    // Satellite headland, ruin & column-islet hexagonal ledges
    [24.2, -33.6, 7],
    [-27.2, -44.8, 7],
    [11.4, -61.8, 6],
    [39.6, -48.6, 7],
    [-43.2, -68.4, 7],
  ];
  for (const [cx, cz, count] of clusterSpots) {
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + rand() * 0.5;
      const dist = 0.25 + rand() * 0.85;
      const px = cx + Math.cos(a) * dist;
      const pz = cz + Math.sin(a) * dist;
      const gh = getTerrainHeight(px, pz);
      const colH = 0.24 + rand() * 0.52;
      const colW = 0.28 + rand() * 0.16;
      const baseY = Math.max(-0.12, gh - 0.08);
      appendMonolithPillar(
        px,
        baseY,
        pz,
        colW,
        colH,
        colW,
        (rand() - 0.5) * 0.12,
        (rand() - 0.5) * 0.12,
        rand() * Math.PI,
        false,
        monoPos,
        monoNorm,
        monoRuneMask,
        monoRuneHeight,
        monoIndices
      );
      if (colH >= 0.45) {
        landmarkColliders.push({
          x: px,
          z: pz,
          radius: colW * 0.62,
          topY: baseY + colH,
          baseY,
          kind: 'column',
        });
      }
    }
  }

  const monoGeo = new THREE.BufferGeometry();
  monoGeo.setAttribute('position', new THREE.Float32BufferAttribute(monoPos, 3));
  monoGeo.setAttribute('normal', new THREE.Float32BufferAttribute(monoNorm, 3));
  monoGeo.setAttribute('aRuneMask', new THREE.Float32BufferAttribute(monoRuneMask, 1));
  monoGeo.setAttribute('aRuneHeight', new THREE.Float32BufferAttribute(monoRuneHeight, 1));
  monoGeo.setIndex(monoIndices);
  monoGeo.computeBoundingSphere();
  geometries.push(monoGeo);

  const monoMat = new THREE.ShaderMaterial({
    vertexShader: MONOLITH_VERTEX_SHADER,
    fragmentShader: MONOLITH_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      tRockNormal: { value: basaltTextures.normalMap },
      tRockDetail: { value: basaltTextures.detailMap },
    },
  });
  materials.push(monoMat);

  const monoMesh = new THREE.Mesh(monoGeo, monoMat);
  monoMesh.name = 'BlackShoresMonoliths';
  group.add(monoMesh);

  // 2. Levitating Stellar Crystal Shards + Orbiting Astrolabe Halo Rings
  const shardGeo = buildDoubleCrystalShardGeometry();
  geometries.push(shardGeo);

  const shardMat = new THREE.ShaderMaterial({
    vertexShader: SHARD_VERTEX_SHADER,
    fragmentShader: SHARD_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
    },
  });
  materials.push(shardMat);

  const ringGeoInner = new THREE.TorusGeometry(0.95, 0.016, 8, 96);
  const ringGeoOuter = new THREE.TorusGeometry(1.32, 0.012, 8, 96);
  const beadGeo = new THREE.SphereGeometry(0.044, 10, 8);
  geometries.push(ringGeoInner, ringGeoOuter, beadGeo);

  const ringMat = new THREE.ShaderMaterial({
    vertexShader: ASTROLABE_VERTEX_SHADER,
    fragmentShader: ASTROLABE_FRAGMENT_SHADER,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  materials.push(ringMat);

  const beadMat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      void main() {
        vec4 wp = instanceMatrix * vec4(position, 1.0);
        vec3 wn = normalize(mat3(instanceMatrix) * normal);
        vNormalView = normalize((viewMatrix * modelMatrix * vec4(wn, 0.0)).xyz);
        gl_Position = projectionMatrix * modelViewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec3 vNormalView;
      void main() {
        float edge = clamp(abs(vNormalView.z), 0.0, 1.0);
        float core = pow(max(edge, 1e-4), 1.6);
        vec3 col = mix(vec3(0.28, 0.68, 1.65), vec3(0.95, 1.15, 1.85), core);
        gl_FragColor = vec4(col * core, core * 0.92);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  materials.push(beadMat);

  const shardSpecs = [
    { pos: [-9.4, 2.7, 1.9], scale: 0.95, phase: 0.4 },
    { pos: [8.8, 2.75, -9.8], scale: 0.98, phase: 2.3 },
    { pos: [16.5, 5.2, 19.5], scale: 1.32, phase: 4.1 },
    // Beacon shards hovering above signature surrounding rocky islets
    { pos: [26.8, 5.9, -35.2], scale: 1.38, phase: 1.2 },
    { pos: [-29.6, 5.6, -47.2], scale: 1.44, phase: 3.1 },
    { pos: [14.4, 5.7, 47.6], scale: 1.42, phase: 5.0 },
  ];

  const shardCount = shardSpecs.length;
  const innerSeeds = new Float32Array(shardCount);
  const outerSeeds = new Float32Array(shardCount);
  for (let i = 0; i < shardCount; i++) {
    innerSeeds[i] = shardSpecs[i].phase;
    outerSeeds[i] = shardSpecs[i].phase + 2.7;
  }
  ringGeoInner.setAttribute('aSeed', new THREE.InstancedBufferAttribute(innerSeeds, 1));
  ringGeoOuter.setAttribute('aSeed', new THREE.InstancedBufferAttribute(outerSeeds, 1));

  const shardInstMesh = new THREE.InstancedMesh(shardGeo, shardMat, shardCount);
  const ringInnerInstMesh = new THREE.InstancedMesh(ringGeoInner, ringMat, shardCount);
  const ringOuterInstMesh = new THREE.InstancedMesh(ringGeoOuter, ringMat, shardCount);
  const beadInstMesh = new THREE.InstancedMesh(beadGeo, beadMat, shardCount * 4);

  const pivotDummy = new THREE.Object3D();
  const childDummy = new THREE.Object3D();
  const combinedMat = new THREE.Matrix4();

  const updateShardInstances = (time: number) => {
    for (let i = 0; i < shardCount; i++) {
      const ss = shardSpecs[i];
      const py = ss.pos[1] + Math.sin(time * 0.9 + ss.phase) * 0.16;
      pivotDummy.position.set(ss.pos[0], py, ss.pos[2]);
      pivotDummy.rotation.set(0, 0, 0);
      pivotDummy.scale.setScalar(ss.scale);
      pivotDummy.updateMatrix();

      // Shard
      childDummy.position.set(0, 0, 0);
      childDummy.rotation.set(0, time * 0.22 + ss.phase, 0);
      childDummy.scale.set(1, 1, 1);
      childDummy.updateMatrix();
      combinedMat.multiplyMatrices(pivotDummy.matrix, childDummy.matrix);
      shardInstMesh.setMatrixAt(i, combinedMat);

      // Inner Ring
      childDummy.rotation.set(0.65, 0.25 + Math.sin(time * 0.35 + ss.phase) * 0.18, 0.35 + time * 0.28);
      childDummy.updateMatrix();
      combinedMat.multiplyMatrices(pivotDummy.matrix, childDummy.matrix);
      ringInnerInstMesh.setMatrixAt(i, combinedMat);

      // Outer Ring
      childDummy.rotation.set(-0.55 + Math.cos(time * 0.28 + ss.phase) * 0.15, 0.42, -0.48 - time * 0.21);
      childDummy.updateMatrix();
      combinedMat.multiplyMatrices(pivotDummy.matrix, childDummy.matrix);
      ringOuterInstMesh.setMatrixAt(i, combinedMat);

      // 4 Orbiting Beads
      for (let b = 0; b < 4; b++) {
        const ang = time * 0.58 + (b / 4) * Math.PI * 2 + ss.phase;
        const r = 1.14 + (b % 2) * 0.28;
        childDummy.position.set(
          Math.cos(ang) * r,
          Math.sin(ang * 1.5 + ss.phase) * 0.36,
          Math.sin(ang) * r
        );
        childDummy.rotation.set(0, time * 1.4, 0);
        childDummy.updateMatrix();
        combinedMat.multiplyMatrices(pivotDummy.matrix, childDummy.matrix);
        beadInstMesh.setMatrixAt(i * 4 + b, combinedMat);
      }
    }
    shardInstMesh.instanceMatrix.needsUpdate = true;
    ringInnerInstMesh.instanceMatrix.needsUpdate = true;
    ringOuterInstMesh.instanceMatrix.needsUpdate = true;
    beadInstMesh.instanceMatrix.needsUpdate = true;
  };

  updateShardInstances(0);
  for (const im of [shardInstMesh, ringInnerInstMesh, ringOuterInstMesh, beadInstMesh]) {
    im.computeBoundingSphere();
    if (im.boundingSphere) im.boundingSphere.radius += 3.0;
    im.frustumCulled = true;
  }
  group.add(shardInstMesh, ringInnerInstMesh, ringOuterInstMesh, beadInstMesh);

  // 3. Floating Bioluminescent Water Star-Lilies in Open Lagoons
  const lilyGeo = buildFloatingLilyGeometry();
  geometries.push(lilyGeo);

  const lilyMat = new THREE.ShaderMaterial({
    vertexShader: WATER_LILY_VERTEX_SHADER,
    fragmentShader: WATER_LILY_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
    },
    side: THREE.DoubleSide,
  });
  materials.push(lilyMat);

  const lilyGlowGeo = new THREE.PlaneGeometry(0.62, 0.62);
  lilyGlowGeo.rotateX(-Math.PI / 2);
  geometries.push(lilyGlowGeo);

  const lilyGlowMat = new THREE.ShaderMaterial({
    vertexShader: LILY_GLOW_VERT,
    fragmentShader: LILY_GLOW_FRAG,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  materials.push(lilyGlowMat);

  const maxLilies = 115;
  const lilyMesh = new THREE.InstancedMesh(lilyGeo, lilyMat, maxLilies);
  lilyMesh.frustumCulled = false;

  const lilyGlowMesh = new THREE.InstancedMesh(lilyGlowGeo, lilyGlowMat, maxLilies);
  lilyGlowMesh.frustumCulled = false;

  const lilyPhases = new Float32Array(maxLilies);
  const glowDummy = new THREE.Object3D();
  const dummy = new THREE.Object3D();
  const mainLilyBasins: Array<[number, number, number]> = [
    [12.0, 5.2, 7.2],   // Right cobalt tidal lagoon
    [-13.8, -9.8, 7.5], // Northwest sunset mirror lagoon
    [-13.2, 5.5, 6.0],  // Left coral cove
  ];
  const satLilyBasins: Array<[number, number, number]> = [
    [24.0, -32.0, 6.5],
    [-8.9, -56.9, 3.8],   // Coral-Atoll (-10, -58) inner tide-pool
    [-33.3, 29.3, 3.8],   // Coral-Atoll (-34, 28) inner tide-pool
    [-26.0, -42.0, 6.4],
    [35.0, 19.0, 5.8],
  ];

  let lilyIdx = 0;
  let lilyTry = 0;
  while (lilyIdx < 65 && lilyTry < 2400) {
    lilyTry++;
    const basin = mainLilyBasins[lilyIdx % mainLilyBasins.length];
    const ang = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * basin[2];
    const x = basin[0] + Math.cos(ang) * rad;
    const z = basin[1] + Math.sin(ang) * rad;
    if (getTerrainHeight(x, z) >= -0.04) continue;
    if (isInsideCollider(x, z, rockColliders, 1.05)) continue;

    dummy.position.set(x, WATER_Y + 0.015, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    const s = (0.85 + rand() * 0.55) * 1.25;
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    lilyPhases[lilyIdx] = rand() * Math.PI * 2;
    lilyMesh.setMatrixAt(lilyIdx, dummy.matrix);

    glowDummy.position.set(x, WATER_Y + 0.008, z);
    glowDummy.scale.set(s, 1, s);
    glowDummy.updateMatrix();
    lilyGlowMesh.setMatrixAt(lilyIdx, glowDummy.matrix);
    lilyIdx++;
  }

  let satLilyTry = 0;
  while (lilyIdx < maxLilies && satLilyTry < 2000) {
    satLilyTry++;
    const basin = satLilyBasins[(lilyIdx - 65) % satLilyBasins.length];
    const ang = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * basin[2];
    const x = basin[0] + Math.cos(ang) * rad;
    const z = basin[1] + Math.sin(ang) * rad;
    if (getTerrainHeight(x, z) >= -0.04) continue;
    if (isInsideCollider(x, z, rockColliders, 1.05)) continue;

    dummy.position.set(x, WATER_Y + 0.015, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    const s = (0.85 + rand() * 0.55) * 1.25;
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    lilyPhases[lilyIdx] = rand() * Math.PI * 2;
    lilyMesh.setMatrixAt(lilyIdx, dummy.matrix);

    glowDummy.position.set(x, WATER_Y + 0.008, z);
    glowDummy.scale.set(s, 1, s);
    glowDummy.updateMatrix();
    lilyGlowMesh.setMatrixAt(lilyIdx, glowDummy.matrix);
    lilyIdx++;
  }
  const phaseAttr = new THREE.InstancedBufferAttribute(lilyPhases, 1);
  lilyGeo.setAttribute('aPhase', phaseAttr);
  lilyGlowGeo.setAttribute('aPhase', phaseAttr);
  lilyMesh.count = lilyIdx;
  lilyMesh.instanceMatrix.needsUpdate = true;
  lilyMesh.computeBoundingSphere();
  if (lilyMesh.boundingSphere) lilyMesh.boundingSphere.radius += 1.5;
  lilyMesh.frustumCulled = true;

  lilyGlowMesh.count = lilyIdx;
  lilyGlowMesh.instanceMatrix.needsUpdate = true;
  lilyGlowMesh.computeBoundingSphere();
  if (lilyGlowMesh.boundingSphere) lilyGlowMesh.boundingSphere.radius += 1.5;
  lilyGlowMesh.frustumCulled = true;
  group.add(lilyGlowMesh, lilyMesh);

  // 4. Shoreline Volcanic Pebbles along Damp Margins (-0.06m .. +0.22m)
  const pebbleGeo = buildShorelineCobbleGeometry();
  geometries.push(pebbleGeo);

  const coralUniformArray = Array.from({ length: MAX_CORALS }, (_, i) =>
    i < coralPositions.length ? coralPositions[i].clone() : new THREE.Vector3()
  );

  const pebbleMat = new THREE.ShaderMaterial({
    vertexShader: PEBBLE_VERTEX_SHADER,
    fragmentShader: PEBBLE_FRAGMENT_SHADER,
    uniforms: {
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      tRockDetail: { value: basaltTextures.detailMap },
      uCoralPos: { value: coralUniformArray },
      uCoralCount: { value: Math.min(coralPositions.length, MAX_CORALS) },
    },
  });
  materials.push(pebbleMat);

  const maxPebbles = 720;
  const pebbleMesh = new THREE.InstancedMesh(pebbleGeo, pebbleMat, maxPebbles);
  pebbleMesh.frustumCulled = false;

  let pebIdx = 0;
  let pebTry = 0;
  while (pebIdx < 480 && pebTry < 16000) {
    pebTry++;
    const x = (rand() - 0.5) * 46;
    const z = (rand() - 0.5) * 38;
    const h = getTerrainHeight(x, z);
    if (h < -0.06 || h > 0.22) continue;
    if (isInsideCollider(x, z, rockColliders, 0.82)) continue;

    // Slight clustering near glow spots and rocky shores
    let nearInterest = false;
    for (let i = 0; i < BIOLUM_GLOW_SPOTS.length; i++) {
      if (Math.hypot(x - BIOLUM_GLOW_SPOTS[i].x, z - BIOLUM_GLOW_SPOTS[i].z) < 4.5) {
        nearInterest = true;
        break;
      }
    }
    if (!nearInterest && rand() > 0.35) continue;

    const clusterN = 1 + Math.floor(rand() * 3);
    for (let c = 0; c < clusterN && pebIdx < 480; c++) {
      const px = x + (rand() - 0.5) * 0.55;
      const pz = z + (rand() - 0.5) * 0.55;
      const ph = getTerrainHeight(px, pz);
      if (ph < -0.07 || ph > 0.24 || isInsideCollider(px, pz, rockColliders, 0.80)) continue;

      dummy.position.set(px, ph - 0.015, pz);
      dummy.rotation.set((rand() - 0.5) * 0.4, rand() * Math.PI * 2, (rand() - 0.5) * 0.4);
      const sx = 0.55 + rand() * 1.15;
      const sy = 0.45 + rand() * 0.75;
      const sz = 0.55 + rand() * 1.15;
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      pebbleMesh.setMatrixAt(pebIdx++, dummy.matrix);
    }
  }

  // Wet shoreline volcanic cobbles around nearby rocky satellite islets
  const pebIslets: Array<[number, number, number]> = [
    [26, -36, 9.5],
    [38, 22, 9.5],
    [-34, 28, 10.0],
    [-30, -48, 11.5],
    [-10, -58, 10.0],
    [14, 48, 9.5],
  ];
  let satPebTry = 0;
  while (pebIdx < maxPebbles && satPebTry < 10000) {
    satPebTry++;
    const spot = pebIslets[satPebTry % pebIslets.length];
    const ang = rand() * Math.PI * 2;
    const rad = spot[2] * (0.55 + rand() * 0.52);
    const px = spot[0] + Math.cos(ang) * rad;
    const pz = spot[1] + Math.sin(ang) * rad;
    const ph = getTerrainHeight(px, pz);
    if (ph < -0.06 || ph > 0.24 || isInsideCollider(px, pz, rockColliders, 0.80)) continue;

    dummy.position.set(px, ph - 0.015, pz);
    dummy.rotation.set((rand() - 0.5) * 0.4, rand() * Math.PI * 2, (rand() - 0.5) * 0.4);
    const sx = 0.62 + rand() * 1.22;
    const sy = 0.48 + rand() * 0.78;
    const sz = 0.62 + rand() * 1.22;
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    pebbleMesh.setMatrixAt(pebIdx++, dummy.matrix);
  }
  pebbleMesh.count = pebIdx;
  pebbleMesh.instanceMatrix.needsUpdate = true;
  pebbleMesh.computeBoundingSphere();
  if (pebbleMesh.boundingSphere) pebbleMesh.boundingSphere.radius += 1.5;
  pebbleMesh.frustumCulled = true;
  group.add(pebbleMesh);

  scene.add(group);

  return {
    group,
    colliders: landmarkColliders,
    update(time: number, camera: THREE.Camera) {
      monoMat.uniforms.uTime.value = time;
      monoMat.uniforms.uCameraPos.value.copy(camera.position);
      shardMat.uniforms.uTime.value = time;
      shardMat.uniforms.uCameraPos.value.copy(camera.position);
      ringMat.uniforms.uTime.value = time;
      lilyMat.uniforms.uTime.value = time;
      lilyMat.uniforms.uCameraPos.value.copy(camera.position);
      lilyGlowMat.uniforms.uTime.value = time;
      pebbleMat.uniforms.uCameraPos.value.copy(camera.position);
      updateShardInstances(time);
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
