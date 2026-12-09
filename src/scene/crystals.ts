import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AMETHYST_LIGHT_POSITIONS, CORAL_LIGHT_POSITIONS, SUN_DIR, seededRandom } from './config';
import type { AmethystAnchor, CoralAnchor, RockCollider } from './terrain';
import { SKY_HORIZON_GLSL } from './sky';

export interface CoralSystem {
  group: THREE.Group;
  coralPositions: THREE.Vector3[];
  amethystPositions: THREE.Vector3[];
  colliders: RockCollider[];
  update: (time: number, camera: THREE.Camera) => void;
  dispose: () => void;
}

const CORAL_VERTEX_SHADER = /* glsl */ `
attribute float aTip;
attribute float aClusterPhase;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vTip;
varying float vPhase;

void main() {
  vTip = aTip;
  vPhase = aClusterPhase;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CORAL_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform float uIsAmethyst;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vTip;
varying float vPhase;

${SKY_HORIZON_GLSL}

float hash31(vec3 p) {
  p = fract(p * vec3(443.897, 441.423, 437.195));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = pow(max(1.0 - ndotv, 1e-4), 2.2);
  float pores = noise3(vWorldPos * 14.0) * 0.55 + noise3(vWorldPos * 32.0) * 0.45;

  if (uIsAmethyst > 0.5) {
    // Translucent multi-faceted amethyst prism crystals (step_69_shot_1 bottom-right rock!)
    float internalVein = noise3(vWorldPos * 6.5 + vec3(0.0, 1.2, 0.0));
    vec3 baseCol = vec3(0.055, 0.022, 0.20);
    vec3 midCol = vec3(0.22, 0.08, 0.72);
    vec3 tipCol = vec3(0.76, 0.52, 1.48);

    float tipT = clamp(vTip, 0.0, 1.0);
    vec3 col = mix(baseCol, midCol, smoothstep(0.02, 0.48, tipT));
    col = mix(col, tipCol, smoothstep(0.45, 1.0, tipT));
    col *= 0.85 + 0.30 * internalVein;

    float contactAO = smoothstep(-0.08, 0.14, vTip);
    col *= mix(0.42, 1.0, contactAO);

    // Internal crystalline refraction radiance + iridescent chromatic prism glint & glassy sharp specular
    float pulse = 0.92 + 0.10 * sin(uTime * 1.4 + vPhase - tipT * 2.0);
    float chromaShift = pow(max(1.0 - ndotv, 1e-4), 1.8);
    vec3 iris = mix(vec3(0.58, 0.32, 1.24), vec3(0.32, 0.82, 1.56), smoothstep(0.38, 0.92, chromaShift));
    col *= pulse;
    col += iris * fresnel * (0.52 + 0.58 * tipT);

    vec3 H = normalize(L + V);
    float glassSpec = pow(max(dot(N, H), 1e-4), 108.0);
    float secSpec = pow(max(dot(N, normalize(vec3(0.25, 0.72, 0.64) + V)), 1e-4), 76.0);
    float facetCatch = max(dot(N, L), 0.0) * 0.20;
    col += vec3(0.95, 0.84, 1.24) * glassSpec * 0.95 + vec3(0.55, 0.85, 1.35) * secSpec * 0.36 + vec3(0.55, 0.32, 0.78) * facetCatch;

    gl_FragColor = vec4(col, 1.0);
    return;
  }

  // Organic staghorn cobalt-to-azure coral with volcanic moss root collar (vTip < 0)
  if (vTip < 0.0) {
    vec3 collarBase = vec3(0.010, 0.015, 0.042);
    vec3 collarMoss = vec3(0.022, 0.052, 0.185);
    float blend = smoothstep(-0.22, 0.0, vTip);
    vec3 col = mix(collarBase, collarMoss, blend) * (0.82 + 0.36 * pores);
    col += vec3(0.05, 0.16, 0.45) * fresnel * 0.35;
    gl_FragColor = vec4(col, 1.0);
    return;
  }

  float tipT = clamp(vTip, 0.0, 1.0);
  vec3 baseCol = vec3(0.010, 0.038, 0.32);
  vec3 midCol = vec3(0.048, 0.28, 1.04);
  vec3 tipCol = vec3(0.24, 0.78, 1.62);
  vec3 rimTint = vec3(0.18, 0.58, 1.38);

  vec3 col = mix(baseCol, midCol, smoothstep(0.04, 0.52, tipT));
  col = mix(col, tipCol, smoothstep(0.50, 1.0, tipT));
  col *= 0.86 + 0.26 * pores;

  // Soft ground-contact occlusion at branch sockets
  float rootAO = smoothstep(0.0, 0.14, tipT);
  col *= mix(0.62, 1.0, rootAO);

  float pulse = 0.90 + 0.12 * sin(uTime * 1.5 + vPhase - tipT * 2.2);
  col *= pulse;
  col += rimTint * fresnel * (0.36 + 0.54 * tipT);

  vec3 H = normalize(L + V);
  float sunSpec = pow(max(dot(N, H), 1e-4), 48.0);
  col += vec3(0.72, 0.78, 1.05) * sunSpec * 0.28;

  float dist = length(uCameraPos - vWorldPos);
  float fog = smoothstep(95.0, 420.0, dist);
  vec3 fogCol = computeHorizonColor(vWorldPos - uCameraPos, L);
  col = mix(col, fogCol, fog * 0.58);

  gl_FragColor = vec4(col, 1.0);
}
`;

interface TubePoint {
  pos: THREE.Vector3;
  radius: number;
  tip: number;
}

function appendSmoothStaghornBranch(
  points: TubePoint[],
  sides: number,
  clusterPhase: number,
  positions: number[],
  normals: number[],
  tips: number[],
  phases: number[],
  indices: number[]
) {
  const baseVertexIndex = positions.length / 3;
  const ringCount = points.length;

  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i < ringCount; i++) {
    const prev = points[Math.max(0, i - 1)].pos;
    const next = points[Math.min(ringCount - 1, i + 1)].pos;
    tangents.push(new THREE.Vector3().subVectors(next, prev).normalize());
  }

  const upRef = Math.abs(tangents[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const frameN = new THREE.Vector3().crossVectors(tangents[0], upRef).normalize();
  const frameB = new THREE.Vector3().crossVectors(tangents[0], frameN).normalize();

  for (let i = 0; i < ringCount; i++) {
    const tVec = tangents[i];
    if (i > 0) {
      const rotAxis = new THREE.Vector3().crossVectors(tangents[i - 1], tVec);
      const axisLen = rotAxis.length();
      if (axisLen > 1e-5) {
        rotAxis.divideScalar(axisLen);
        const angle = Math.asin(Math.min(1, axisLen));
        frameN.applyAxisAngle(rotAxis, angle).normalize();
        frameB.crossVectors(tVec, frameN).normalize();
      }
    }

    const pt = points[i];
    for (let s = 0; s < sides; s++) {
      const theta = (s / sides) * Math.PI * 2;
      const radial = new THREE.Vector3()
        .addScaledVector(frameN, Math.cos(theta))
        .addScaledVector(frameB, Math.sin(theta));

      positions.push(
        pt.pos.x + radial.x * pt.radius,
        pt.pos.y + radial.y * pt.radius,
        pt.pos.z + radial.z * pt.radius
      );
      normals.push(radial.x, radial.y, radial.z);
      tips.push(pt.tip);
      phases.push(clusterPhase);
    }
  }

  for (let i = 0; i < ringCount - 1; i++) {
    for (let s = 0; s < sides; s++) {
      const sNext = (s + 1) % sides;
      const a = baseVertexIndex + i * sides + s;
      const b = baseVertexIndex + i * sides + sNext;
      const c = baseVertexIndex + (i + 1) * sides + s;
      const d = baseVertexIndex + (i + 1) * sides + sNext;
      indices.push(a, c, b, b, c, d);
    }
  }

  // Smooth rounded coral tip dome
  const lastTip = points[ringCount - 1];
  const tipApexIdx = positions.length / 3;
  const apexPos = lastTip.pos.clone().addScaledVector(tangents[ringCount - 1], lastTip.radius * 0.85);
  positions.push(apexPos.x, apexPos.y, apexPos.z);
  normals.push(tangents[ringCount - 1].x, tangents[ringCount - 1].y, tangents[ringCount - 1].z);
  tips.push(Math.min(1.0, lastTip.tip + 0.05));
  phases.push(clusterPhase);

  const lastRingStart = baseVertexIndex + (ringCount - 1) * sides;
  for (let s = 0; s < sides; s++) {
    const sNext = (s + 1) % sides;
    indices.push(lastRingStart + s, tipApexIdx, lastRingStart + sNext);
  }
}

function appendRootCollarMound(
  rand: () => number,
  scale: number,
  clusterPhase: number,
  positions: number[],
  normals: number[],
  tips: number[],
  phases: number[],
  indices: number[]
) {
  const raw = new THREE.CylinderGeometry(0.18 * scale, 0.34 * scale, 0.16 * scale, 14, 2);
  const pos = raw.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const wobble = 0.84 + 0.32 * Math.sin(Math.atan2(z, x) * 5.0 + clusterPhase);
    const jitter = (rand() - 0.5) * 0.02 * scale;
    pos.setXYZ(i, x * wobble + jitter, y - 0.03 * scale, z * wobble + jitter);
  }
  raw.computeVertexNormals();

  const base = positions.length / 3;
  const n = raw.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const yNorm = Math.max(-1, Math.min(1, pos.getY(i) / (0.09 * scale)));
    positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    normals.push(n.getX(i), n.getY(i), n.getZ(i));
    tips.push(-0.22 + (yNorm * 0.5 + 0.5) * 0.20);
    phases.push(clusterPhase);
  }
  if (raw.index) {
    for (let i = 0; i < raw.index.count; i++) indices.push(base + raw.index.getX(i));
  }
  raw.dispose();
}

/**
 * Builds organic gnarled 12-sided staghorn coral clusters with nodular growth rings,
 * asymmetric S-curves, dichotomous Y-forking, and a dark volcanic moss root collar.
 */
function buildStaghornCoralGeometry(seed: number, scale: number): THREE.BufferGeometry {
  const rand = seededRandom(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const tips: number[] = [];
  const phases: number[] = [];
  const indices: number[] = [];

  const clusterPhase = rand() * Math.PI * 2;
  appendRootCollarMound(rand, scale, clusterPhase, positions, normals, tips, phases, indices);

  const mainBranchCount = 5 + Math.floor(rand() * 3);

  for (let b = 0; b < mainBranchCount; b++) {
    const az = (b / mainBranchCount) * Math.PI * 2 + (rand() - 0.5) * 0.62;
    const tilt = 0.24 + rand() * 0.62;
    const height = (0.76 + rand() * 0.66) * scale;
    const baseRadius = (0.072 + rand() * 0.030) * scale;

    const dir = new THREE.Vector3(
      Math.cos(az) * Math.sin(tilt),
      Math.cos(tilt),
      Math.sin(az) * Math.sin(tilt)
    ).normalize();
    const curveOut = new THREE.Vector3(Math.cos(az), 0.35, Math.sin(az)).normalize();
    const curveSide = new THREE.Vector3(-Math.sin(az), 0, Math.cos(az));

    const steps = 9;
    const mainPts: TubePoint[] = [];
    const root = new THREE.Vector3(
      Math.cos(az) * (0.06 + rand() * 0.08) * scale,
      -0.06 * scale,
      Math.sin(az) * (0.06 + rand() * 0.08) * scale
    );
    const sSign = rand() > 0.5 ? 1 : -1;
    const nodPhase = rand() * Math.PI * 2;

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const p = root
        .clone()
        .addScaledVector(dir, height * t)
        .addScaledVector(curveOut, Math.sin(t * Math.PI * 0.95) * 0.17 * scale)
        .addScaledVector(curveSide, Math.sin(t * Math.PI * 1.55 + nodPhase * 0.3) * 0.095 * scale * sSign);
      p.y += t * t * 0.20 * scale;
      const nodularWave = 1.0 + 0.14 * Math.sin(t * Math.PI * 5.0 + nodPhase);
      const radius = baseRadius * (1.0 - t * 0.56) * nodularWave;
      mainPts.push({ pos: p, radius, tip: t * 0.94 });
    }

    appendSmoothStaghornBranch(mainPts, 16, clusterPhase, positions, normals, tips, phases, indices);

    // Append delicate glowing polyp micro-buds along upper trunk nodes
    for (let bud = 4; bud <= 7; bud += 2) {
      if (rand() < 0.25) continue;
      const bp = mainPts[bud];
      const budAz = az + (rand() - 0.5) * 1.6;
      const budDir = new THREE.Vector3(Math.cos(budAz) * 0.72, 0.68, Math.sin(budAz) * 0.72).normalize();
      const budLen = (0.09 + rand() * 0.08) * scale;
      const budPts: TubePoint[] = [
        { pos: bp.pos.clone(), radius: bp.radius * 0.55, tip: bp.tip },
        { pos: bp.pos.clone().addScaledVector(budDir, budLen * 0.6), radius: bp.radius * 0.42, tip: Math.min(1.0, bp.tip + 0.08) },
        { pos: bp.pos.clone().addScaledVector(budDir, budLen), radius: bp.radius * 0.20, tip: Math.min(1.0, bp.tip + 0.14) },
      ];
      appendSmoothStaghornBranch(budPts, 6, clusterPhase, positions, normals, tips, phases, indices);
    }

    const forkCount = rand() > 0.22 ? 2 : 1;
    for (let f = 0; f < forkCount; f++) {
      const forkStartIdx = 3 + Math.floor(rand() * 3);
      const startPt = mainPts[forkStartIdx];
      const forkAz = az + (f === 0 ? 0.66 : -0.68) + (rand() - 0.5) * 0.34;
      const forkDir = new THREE.Vector3(
        Math.cos(forkAz) * 0.58,
        0.81,
        Math.sin(forkAz) * 0.58
      ).normalize();

      const forkLen = height * (0.34 + rand() * 0.22);
      const forkPts: TubePoint[] = [];
      for (let fs = 0; fs <= 5; fs++) {
        const ft = fs / 5;
        const fp = startPt.pos
          .clone()
          .addScaledVector(forkDir, forkLen * ft)
          .add(new THREE.Vector3(0, ft * ft * 0.08 * scale, 0));
        const fNod = 1.0 + 0.10 * Math.sin(ft * Math.PI * 3.0 + nodPhase);
        forkPts.push({
          pos: fp,
          radius: startPt.radius * (0.76 - ft * 0.42) * fNod,
          tip: Math.min(1.0, startPt.tip + ft * (1.0 - startPt.tip)),
        });
      }
      appendSmoothStaghornBranch(forkPts, 12, clusterPhase, positions, normals, tips, phases, indices);

      if (f === 0 && rand() > 0.35) {
        const subStart = forkPts[2];
        const subAz = forkAz + (rand() > 0.5 ? 0.52 : -0.52);
        const subDir = new THREE.Vector3(Math.cos(subAz) * 0.48, 0.88, Math.sin(subAz) * 0.48).normalize();
        const subLen = forkLen * 0.52;
        const subPts: TubePoint[] = [0, 0.5, 1].map((st) => ({
          pos: subStart.pos.clone().addScaledVector(subDir, subLen * st),
          radius: subStart.radius * (0.72 - st * 0.36),
          tip: Math.min(1.0, subStart.tip + st * (1.0 - subStart.tip)),
        }));
        appendSmoothStaghornBranch(subPts, 8, clusterPhase, positions, normals, tips, phases, indices);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aTip', new THREE.Float32BufferAttribute(tips, 1));
  geo.setAttribute('aClusterPhase', new THREE.Float32BufferAttribute(phases, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Appends one crisp faceted 6-sided hexagonal quartz/amethyst prism crystal spire
 * with a pointed pyramidal termination.
 */
function appendHexPrismSpire(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  radius: number,
  length: number,
  clusterPhase: number,
  positions: number[],
  normals: number[],
  tips: number[],
  phases: number[],
  indices: number[]
) {
  const axisY = dir.clone().normalize();
  const ref = Math.abs(axisY.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const axisX = new THREE.Vector3().crossVectors(axisY, ref).normalize();
  const axisZ = new THREE.Vector3().crossVectors(axisX, axisY).normalize();

  const sides = 6;
  const shaftLen = length * 0.72;
  const tipPt = origin.clone().addScaledVector(axisY, length);

  const ringBase: THREE.Vector3[] = [];
  const ringMid: THREE.Vector3[] = [];

  for (let s = 0; s < sides; s++) {
    const a = (s / sides) * Math.PI * 2;
    const radVec = new THREE.Vector3()
      .addScaledVector(axisX, Math.cos(a))
      .addScaledVector(axisZ, Math.sin(a));
    ringBase.push(origin.clone().addScaledVector(radVec, radius * 1.05));
    ringMid.push(origin.clone().addScaledVector(axisY, shaftLen).addScaledVector(radVec, radius * 0.88));
  }

  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, tA: number, tB: number, tC: number) => {
    const ab = new THREE.Vector3().subVectors(b, a);
    const ac = new THREE.Vector3().subVectors(c, a);
    const fn = new THREE.Vector3().crossVectors(ab, ac).normalize();
    const base = positions.length / 3;
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    normals.push(fn.x, fn.y, fn.z, fn.x, fn.y, fn.z, fn.x, fn.y, fn.z);
    tips.push(tA, tB, tC);
    phases.push(clusterPhase, clusterPhase, clusterPhase);
    indices.push(base, base + 1, base + 2);
  };

  for (let s = 0; s < sides; s++) {
    const sn = (s + 1) % sides;
    // Prismatic shaft face (two flat-faceted triangles)
    pushTri(ringBase[s], ringBase[sn], ringMid[sn], 0.0, 0.0, 0.72);
    pushTri(ringBase[s], ringMid[sn], ringMid[s], 0.0, 0.72, 0.72);
    // Pointed pyramidal termination facet
    pushTri(ringMid[s], ringMid[sn], tipPt, 0.72, 0.72, 1.0);
  }
}

/**
 * Builds rich 12-spire hexagonal prismatic amethyst crystal clusters & slanted crystalline
 * spurs nestled into foreground basalt rock clefts (step_69_shot_1 bottom-right).
 */
function buildAmethystClusterGeometry(seed: number, scale: number): THREE.BufferGeometry {
  const rand = seededRandom(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const tips: number[] = [];
  const phases: number[] = [];
  const indices: number[] = [];

  const clusterPhase = rand() * Math.PI * 2;
  const spireCount = 11 + Math.floor(rand() * 4);

  for (let i = 0; i < spireCount; i++) {
    const isHeroSpire = i < 3;
    const az = (i / spireCount) * Math.PI * 2 + (rand() - 0.5) * 0.45;
    const tilt = isHeroSpire ? 0.16 + rand() * 0.28 : 0.42 + rand() * 0.65;
    const dir = new THREE.Vector3(
      Math.cos(az) * Math.sin(tilt),
      Math.cos(tilt),
      Math.sin(az) * Math.sin(tilt)
    ).normalize();

    const offsetR = (isHeroSpire ? rand() * 0.08 : 0.08 + rand() * 0.18) * scale;
    const origin = new THREE.Vector3(
      Math.cos(az) * offsetR,
      -0.06 * scale,
      Math.sin(az) * offsetR
    );

    const len = (isHeroSpire ? 0.52 + rand() * 0.26 : 0.24 + rand() * 0.28) * scale;
    const rad = (isHeroSpire ? 0.075 + rand() * 0.032 : 0.042 + rand() * 0.030) * scale;

    appendHexPrismSpire(origin, dir, rad, len, clusterPhase, positions, normals, tips, phases, indices);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aTip', new THREE.Float32BufferAttribute(tips, 1));
  geo.setAttribute('aClusterPhase', new THREE.Float32BufferAttribute(phases, 1));
  geo.setIndex(indices);
  return geo;
}

export function createCoralCrystals(
  scene: THREE.Scene,
  anchors: CoralAnchor[],
  amethystAnchors: AmethystAnchor[] = []
): CoralSystem {
  const group = new THREE.Group();
  group.name = 'CoralCrystals';

  CORAL_LIGHT_POSITIONS.length = 0;
  AMETHYST_LIGHT_POSITIONS.length = 0;

  const coralPositions: THREE.Vector3[] = [];
  const amethystPositions: THREE.Vector3[] = [];
  const crystalColliders: RockCollider[] = [];
  const geometries: THREE.BufferGeometry[] = [];

  const coralMat = new THREE.ShaderMaterial({
    vertexShader: CORAL_VERTEX_SHADER,
    fragmentShader: CORAL_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uIsAmethyst: { value: 0.0 },
    },
  });

  const amethystMat = new THREE.ShaderMaterial({
    vertexShader: CORAL_VERTEX_SHADER,
    fragmentShader: CORAL_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uIsAmethyst: { value: 1.0 },
    },
  });

  const coralBuckets = new Map<string, THREE.BufferGeometry[]>();
  const amethystBuckets = new Map<string, THREE.BufferGeometry[]>();
  const bakeMatrix = new THREE.Matrix4();
  const unitScale = new THREE.Vector3(1, 1, 1);
  const upVec = new THREE.Vector3(0, 1, 0);
  const tmpQuat = new THREE.Quaternion();
  const yAxis = new THREE.Vector3(0, 1, 0);

  const pushBucket = (map: Map<string, THREE.BufferGeometry[]>, x: number, z: number, geo: THREE.BufferGeometry) => {
    const key = `${Math.floor(x / 36)}_${Math.floor(z / 36)}`;
    let list = map.get(key);
    if (!list) {
      list = [];
      map.set(key, list);
    }
    list.push(geo);
  };

  for (let i = 0; i < anchors.length; i++) {
    const anchor = anchors[i];
    const geo = buildStaghornCoralGeometry(anchor.seed, anchor.scale);
    tmpQuat.setFromAxisAngle(yAxis, (anchor.seed * 1.37) % (Math.PI * 2));
    bakeMatrix.compose(anchor.position, tmpQuat, unitScale);
    geo.applyMatrix4(bakeMatrix);
    pushBucket(coralBuckets, anchor.position.x, anchor.position.z, geo);

    const lightPos = anchor.position.clone().add(new THREE.Vector3(0, 0.55 * anchor.scale, 0));
    coralPositions.push(lightPos);

    if (anchor.isHero && CORAL_LIGHT_POSITIONS.length < 8) {
      CORAL_LIGHT_POSITIONS.push(lightPos);
    }
    if (anchor.scale >= 1.15) {
      crystalColliders.push({
        x: anchor.position.x,
        z: anchor.position.z,
        radius: 0.48 * anchor.scale,
        topY: anchor.position.y + 1.05 * anchor.scale,
        baseY: anchor.position.y,
        kind: 'crystal',
      });
    }
  }

  for (let i = 0; i < amethystAnchors.length; i++) {
    const aa = amethystAnchors[i];
    const geo = buildAmethystClusterGeometry(aa.seed, aa.scale);
    tmpQuat.setFromUnitVectors(upVec, aa.normal);
    bakeMatrix.compose(aa.position, tmpQuat, unitScale);
    geo.applyMatrix4(bakeMatrix);
    pushBucket(amethystBuckets, aa.position.x, aa.position.z, geo);

    const aLightPos = aa.position.clone().addScaledVector(aa.normal, 0.35 * aa.scale);
    amethystPositions.push(aLightPos);
    if (AMETHYST_LIGHT_POSITIONS.length < 8) {
      AMETHYST_LIGHT_POSITIONS.push(aLightPos);
    }
    if (aa.scale >= 1.25) {
      crystalColliders.push({
        x: aa.position.x,
        z: aa.position.z,
        radius: 0.48 * aa.scale,
        topY: aa.position.y + 1.05 * aa.scale,
        baseY: aa.position.y,
        kind: 'crystal',
      });
    }
  }

  for (const [key, list] of coralBuckets) {
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    geometries.push(merged);
    const mesh = new THREE.Mesh(merged, coralMat);
    mesh.name = `CoralClusterChunk_${key}`;
    mesh.frustumCulled = true;
    group.add(mesh);
  }

  for (const [key, list] of amethystBuckets) {
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    geometries.push(merged);
    const mesh = new THREE.Mesh(merged, amethystMat);
    mesh.name = `AmethystClusterChunk_${key}`;
    mesh.frustumCulled = true;
    group.add(mesh);
  }

  scene.add(group);

  return {
    group,
    coralPositions,
    amethystPositions,
    colliders: crystalColliders,
    update(time: number, camera: THREE.Camera) {
      coralMat.uniforms.uTime.value = time;
      coralMat.uniforms.uCameraPos.value.copy(camera.position);
      amethystMat.uniforms.uTime.value = time;
      amethystMat.uniforms.uCameraPos.value.copy(camera.position);
    },
    dispose() {
      for (const g of geometries) g.dispose();
      coralMat.dispose();
      amethystMat.dispose();
    },
  };
}
