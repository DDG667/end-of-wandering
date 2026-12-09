import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SUN_DIR, seededRandom } from './config';
import { SKY_HORIZON_GLSL } from './sky';
import type { BasaltPBRTextures } from './textures';
import type { RockCollider } from './terrain';

export interface RuinsSystem {
  group: THREE.Group;
  colliders: RockCollider[];
  update: (time: number, camera: THREE.Camera) => void;
  dispose: () => void;
}

type TowerArchetype = 'twin-cutout' | 'clustered-ruin' | 'broken-slab' | 'twin-bridge';

interface LocalOBB {
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  baseY: number;
  topY: number;
}

const RUIN_VERTEX_SHADER = /* glsl */ `
attribute float aMatType;
attribute float aAO;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vMatType;
varying float vAO;

void main() {
  vMatType = aMatType;
  vAO = aAO;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const RUIN_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uCameraPos;
uniform sampler2D tRockNormal;
uniform sampler2D tRockDetail;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vMatType;
varying float vAO;

${SKY_HORIZON_GLSL}

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

void main() {
  vec3 N0 = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 viewRay = vWorldPos - uCameraPos;
  float dist = length(viewRay);

  vec2 dXZ = normalize(viewRay.xz + vec2(1e-5));
  float sunAlign = clamp(dot(dXZ, L.xz) * 0.5 + 0.5, 0.0, 1.0);

  // Glowing Black Shores cyan vertical conduits & spire tip beacons
  if (vMatType >= 2.5) {
    float waveUp = sin(vWorldPos.y * 0.45 - uTime * 2.2) * 0.5 + 0.5;
    float pulse = 0.62 + 0.38 * (waveUp * waveUp);
    vec3 coreCol = mix(vec3(0.14, 0.48, 1.38), vec3(0.54, 0.94, 1.78), pulse);
    float distHaze = smoothstep(260.0, 820.0, dist);
    float lowMist = exp(-max(vWorldPos.y, 0.0) * 0.078);
    vec3 horizonCol = computeHorizonColor(viewRay, uSunDir);
    vec3 col = mix(coreCol * (0.92 + 0.35 * pulse), horizonCol, clamp(distHaze * 0.24 + lowMist * 0.30, 0.0, 0.78));
    gl_FragColor = vec4(col, 1.0);
    return;
  }

  // Gated close-up triplanar basalt-concrete weathering (< 280m)
  float detailBlend = 1.0 - smoothstep(140.0, 280.0, dist);
  vec3 N = N0;
  float texTonal = 0.55;
  float texCrevice = 1.0;
  float texWear = 0.0;

  if (detailBlend > 0.01) {
    vec3 n2 = abs(N0);
    n2 *= n2;
    vec3 blendW = n2 * n2;
    blendW /= max(blendW.x + blendW.y + blendW.z, 1e-4);

    vec4 det1 = vec4(0.0);
    vec3 nPerturb = vec3(0.0);
    float sTex = 0.22;
    if (blendW.x > 0.005) {
      det1 += texture2D(tRockDetail, vWorldPos.zy * sTex) * blendW.x;
      vec3 tYZ = texture2D(tRockNormal, vWorldPos.zy * 0.52).xyz * 2.0 - 1.0;
      nPerturb += vec3(0.0, tYZ.y, tYZ.x) * blendW.x;
    }
    if (blendW.y > 0.005) {
      det1 += texture2D(tRockDetail, vWorldPos.xz * sTex) * blendW.y;
      vec3 tXZ = texture2D(tRockNormal, vWorldPos.xz * 0.52).xyz * 2.0 - 1.0;
      nPerturb += vec3(tXZ.x, 0.0, tXZ.y) * blendW.y;
    }
    if (blendW.z > 0.005) {
      det1 += texture2D(tRockDetail, vWorldPos.xy * sTex) * blendW.z;
      vec3 tXY = texture2D(tRockNormal, vWorldPos.xy * 0.52).xyz * 2.0 - 1.0;
      nPerturb += vec3(tXY.x, tXY.y, 0.0) * blendW.z;
    }

    float bumpWeight = vMatType < 0.5 ? 0.34 : vMatType < 1.5 ? 0.08 : 0.18;
    N = normalize(N0 + nPerturb * bumpWeight * detailBlend);
    texTonal = mix(0.55, det1.r, detailBlend);
    texCrevice = mix(1.0, clamp(det1.b, 0.34, 1.0), detailBlend);
    texWear = det1.a * detailBlend;
  }

  float verticalFace = 1.0 - abs(N0.y);
  float floorFrac = fract(vWorldPos.y * 0.56);
  float colFrac = fract((vWorldPos.x + vWorldPos.z) * 0.72);
  float panelNoise = hash21(vec2(floor((vWorldPos.x + vWorldPos.z) * 0.35), floor(vWorldPos.y * 0.42)));

  vec3 albedo;
  float glossMul = 1.0;
  if (vMatType < 0.5) {
    // Weathered basalt-concrete facade & seawall blocks
    albedo = mix(vec3(0.014, 0.013, 0.028), vec3(0.036, 0.030, 0.056), panelNoise * 0.6 + texTonal * 0.4);
    float floorSlit = smoothstep(0.76, 0.92, floorFrac) * verticalFace;
    float panelSeam = smoothstep(0.92, 0.99, colFrac) * verticalFace;
    albedo *= (1.0 + floorSlit * 0.18 - panelSeam * 0.24) * texCrevice * vAO;
    albedo += vec3(0.014, 0.016, 0.028) * texWear * smoothstep(0.15, 0.85, N.y + 0.25);
  } else if (vMatType < 1.5) {
    // Recessed dark obsidian architectural glazing bay with crisp mullion ribs
    albedo = vec3(0.007, 0.010, 0.025) * vAO;
    float mullion = smoothstep(0.86, 0.96, colFrac) * verticalFace;
    float transom = smoothstep(0.84, 0.95, floorFrac) * verticalFace;
    albedo += vec3(0.014, 0.018, 0.036) * max(mullion, transom);
    glossMul = 2.4;
  } else {
    // Dark structural buttresses, spandrel collars & steel cross-bracing
    albedo = mix(vec3(0.012, 0.014, 0.028), vec3(0.024, 0.028, 0.048), texTonal) * vAO * mix(0.65, 1.0, texCrevice);
    albedo += vec3(0.016, 0.020, 0.036) * texWear * 0.8;
    glossMul = 1.75;
  }

  float ndotl = max(dot(N, L), 0.0);
  float hemi = N.y * 0.5 + 0.5;
  vec3 amb = mix(vec3(0.16, 0.20, 0.44), vec3(0.32, 0.34, 0.58), hemi);

  float fresnel = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-4), 3.6);
  float rimGate = pow(max(sunAlign, 1e-4), 2.2);
  vec3 sunRim = vec3(0.94, 0.52, 0.34) * (ndotl * 0.14 + fresnel * 0.68) * rimGate * vAO;

  float wetZone = 1.0 - smoothstep(0.2, 3.5, vWorldPos.y);
  vec3 H = normalize(L + V);
  float specPow = mix(28.0, 84.0, max(wetZone, vMatType > 0.5 ? 0.65 : 0.0));
  float spec = pow(max(dot(N, H), 1e-4), specPow) * (0.06 + 0.12 * glossMul + wetZone * 0.32) * vAO;
  vec3 glassSky = vec3(0.14, 0.28, 0.64) * fresnel * (vMatType > 0.5 && vMatType < 1.5 ? 0.42 : 0.10 + wetZone * 0.24);

  // Subtle Black Shores cyber trace slits confined to recessed glazing bays
  float cellId = hash21(vec2(floor(vWorldPos.y * 0.56), floor((vWorldPos.x + vWorldPos.z) * 0.72)));
  float litCell = step(0.66, cellId);
  float gridPulse = 0.72 + 0.28 * sin(uTime * 0.85 + cellId * 18.0);
  float bayMask = vMatType < 1.5 ? 1.0 : 0.0;
  float traceMask = verticalFace * bayMask * smoothstep(0.84, 0.96, floorFrac) * step(0.28, colFrac) * litCell;
  vec3 nightTrace = vec3(0.12, 0.42, 1.24);
  vec3 warmWindowPeek = vec3(0.86, 0.46, 0.34);
  vec3 traceCol = mix(nightTrace, warmWindowPeek, pow(max(sunAlign, 1e-4), 2.8) * 0.72);
  vec3 circuitGlow = traceCol * traceMask * 0.48 * gridPulse;

  vec3 col = albedo * amb + sunRim + vec3(0.92, 0.62, 0.44) * spec + glassSky + circuitGlow;

  // Dark wet basalt seawall base near waterline
  float waterBase = exp(-max(vWorldPos.y, 0.0) * 0.48);
  col = mix(col, vec3(0.010, 0.014, 0.036), waterBase * 0.42);

  // Ethereal apricot-peach horizon fog concentrated on flooded lower third + radial sun-glare towers
  float distHaze = smoothstep(260.0, 820.0, dist);
  float lowMist = exp(-max(vWorldPos.y, 0.0) * 0.078);
  float sunGlareMist = pow(max(sunAlign, 1e-4), 6.0) * 0.48;
  float hazeAmount = clamp(
    distHaze * 0.24 + lowMist * (0.22 + 0.42 * pow(max(sunAlign, 1e-4), 2.5)) + sunGlareMist * (0.32 + 0.68 * lowMist),
    0.0,
    0.84
  );
  vec3 horizonCol = computeHorizonColor(viewRay, uSunDir);
  col = mix(col, horizonCol, hazeAmount);

  gl_FragColor = vec4(col, 1.0);
}
`;

/**
 * Appends a CCW outward-facing 8-sided chamfered vertical block with top & bottom caps.
 */
function appendChamferedBlock(
  cx: number,
  yBot: number,
  yTop: number,
  cz: number,
  w: number,
  d: number,
  chamfer: number,
  matType: number,
  ao: number,
  positions: number[],
  normals: number[],
  matTypes: number[],
  aos: number[],
  indices: number[]
) {
  if (w <= 0.04 || d <= 0.04 || yTop - yBot <= 0.04) return;
  const hw = w * 0.5;
  const hd = d * 0.5;
  const c = Math.min(chamfer, hw * 0.42, hd * 0.42);

  // CCW perimeter looking down (-Y)
  const pts2D: Array<[number, number]> = [
    [-hw + c, hd],
    [hw - c, hd],
    [hw, hd - c],
    [hw, -hd + c],
    [hw - c, -hd],
    [-hw + c, -hd],
    [-hw, -hd + c],
    [-hw, hd - c],
  ];

  const rBot = pts2D.map(([x, z]) => new THREE.Vector3(cx + x, yBot, cz + z));
  const rTop = pts2D.map(([x, z]) => new THREE.Vector3(cx + x, yTop, cz + z));

  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, cc: THREE.Vector3, aoMul: number) => {
    const ab = new THREE.Vector3().subVectors(b, a);
    const ac = new THREE.Vector3().subVectors(cc, a);
    const n = new THREE.Vector3().crossVectors(ab, ac).normalize();
    const base = positions.length / 3;
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, cc.x, cc.y, cc.z);
    normals.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
    matTypes.push(matType, matType, matType);
    const vAO = ao * aoMul;
    aos.push(vAO, vAO, vAO);
    indices.push(base, base + 1, base + 2);
  };

  const pushQuad = (a: THREE.Vector3, b: THREE.Vector3, cc: THREE.Vector3, dPt: THREE.Vector3) => {
    const ab = new THREE.Vector3().subVectors(b, a);
    const ac = new THREE.Vector3().subVectors(cc, a);
    const n = new THREE.Vector3().crossVectors(ab, ac).normalize();
    const base = positions.length / 3;
    const pts = [a, b, cc, dPt];
    for (let i = 0; i < 4; i++) {
      positions.push(pts[i].x, pts[i].y, pts[i].z);
      normals.push(n.x, n.y, n.z);
      matTypes.push(matType);
      aos.push(ao);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let i = 0; i < rBot.length; i++) {
    const next = (i + 1) % rBot.length;
    pushQuad(rBot[i], rBot[next], rTop[next], rTop[i]);
  }

  const topCenter = new THREE.Vector3(cx, yTop, cz);
  const botCenter = new THREE.Vector3(cx, yBot, cz);
  for (let i = 0; i < rTop.length; i++) {
    const next = (i + 1) % rTop.length;
    pushTri(topCenter, rTop[i], rTop[next], 1.0);
    pushTri(botCenter, rBot[next], rBot[i], 0.65);
  }
}

function appendDiagonalTruss(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  thick: number,
  matType: number,
  ao: number,
  positions: number[],
  normals: number[],
  matTypes: number[],
  aos: number[],
  indices: number[]
) {
  const start = new THREE.Vector3(x0, y0, z0);
  const end = new THREE.Vector3(x1, y1, z1);
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = dir.length();
  if (len < 0.2) return;
  dir.divideScalar(len);

  const box = new THREE.BoxGeometry(thick, len, thick);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
  const m = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
  box.applyMatrix4(m);

  const p = box.attributes.position;
  const n = box.attributes.normal;
  const base = positions.length / 3;
  for (let i = 0; i < p.count; i++) {
    positions.push(p.getX(i), p.getY(i), p.getZ(i));
    normals.push(n.getX(i), n.getY(i), n.getZ(i));
    matTypes.push(matType);
    aos.push(ao);
  }
  if (box.index) {
    for (let i = 0; i < box.index.count; i++) {
      indices.push(base + box.index.getX(i));
    }
  }
  box.dispose();
}

function appendTowerShaft(
  cx: number,
  cz: number,
  yBot: number,
  yTop: number,
  w: number,
  d: number,
  includeSpire: boolean,
  rand: () => number,
  registerOBB: (bx: number, bz: number, hw: number, hd: number, minY: number, maxY: number) => void,
  positions: number[],
  normals: number[],
  matTypes: number[],
  aos: number[],
  indices: number[]
) {
  const span = yTop - yBot;
  if (span < 1.2) return;

  // Register exact horizontal shaft OBB
  registerOBB(cx, cz, w * 0.5 + 0.35, d * 0.5 + 0.35, yBot, yTop);

  // Core chamfered weathered basalt-concrete monolith
  appendChamferedBlock(cx, yBot, yTop, cz, w, d, Math.min(w, d) * 0.08, 0, 0.94, positions, normals, matTypes, aos, indices);

  // 4 stepped chamfered corner buttress pilasters standing proud of core
  const pW = Math.min(1.45, Math.max(0.55, w * 0.22));
  const pD = Math.min(1.45, Math.max(0.55, d * 0.22));
  const cornerX = w * 0.5 - pW * 0.26;
  const cornerZ = d * 0.5 - pD * 0.26;
  const pTop1 = yBot + span * 0.72;
  const pTop2 = yTop - 0.6;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      appendChamferedBlock(
        cx + sx * cornerX,
        yBot,
        pTop1,
        cz + sz * cornerZ,
        pW,
        pD,
        pW * 0.22,
        2,
        0.90,
        positions,
        normals,
        matTypes,
        aos,
        indices
      );
      if (pTop2 > pTop1 + 0.8) {
        appendChamferedBlock(
          cx + sx * (cornerX - pW * 0.1),
          pTop1,
          pTop2,
          cz + sz * (cornerZ - pD * 0.1),
          pW * 0.78,
          pD * 0.78,
          pW * 0.18,
          2,
          0.92,
          positions,
          normals,
          matTypes,
          aos,
          indices
        );
      }
    }
  }

  // Stepped glazing curtain-wall bays cleanly offset outside core & recessed inside spandrel frames
  const bayW = Math.max(0.8, w - pW * 1.55);
  const bayY0 = yBot + 1.8;
  const bayY1 = yTop - 2.2;
  if (bayW > 0.8 && bayY1 > bayY0 + 2.0) {
    appendChamferedBlock(
      cx,
      bayY0,
      bayY1,
      cz,
      bayW,
      d + 0.16,
      0.08,
      1,
      0.62,
      positions,
      normals,
      matTypes,
      aos,
      indices
    );
  }

  // Crisp overhanging horizontal spandrel collars proud of glazing bays (zero Z-fighting)
  const spandrelStep = 7.2;
  for (let sy = yBot + 5.5; sy < yTop - 2.0; sy += spandrelStep) {
    appendChamferedBlock(
      cx,
      sy,
      sy + 0.44,
      cz,
      w + 0.44,
      d + 0.44,
      0.16,
      2,
      0.86,
      positions,
      normals,
      matTypes,
      aos,
      indices
    );
  }

  // Side Black Shores cyan vertical energy conduits
  if (span > 16) {
    const condH = span * 0.68;
    const condY0 = yBot + span * 0.14;
    for (const sx of [-1, 1]) {
      appendChamferedBlock(
        cx + sx * (w * 0.5 + 0.08),
        condY0,
        condY0 + condH,
        cz,
        0.16,
        0.24,
        0.04,
        3,
        1.0,
        positions,
        normals,
        matTypes,
        aos,
        indices
      );
    }
  }

  // Asymmetric fractured crown parapet + rooftop resonance spire
  appendChamferedBlock(
    cx - w * 0.16,
    yTop,
    yTop + span * (0.04 + rand() * 0.03),
    cz,
    w * 0.56,
    d * 0.88,
    0.22,
    0,
    0.92,
    positions,
    normals,
    matTypes,
    aos,
    indices
  );
  if (includeSpire) {
    const sx = cx + (rand() - 0.5) * w * 0.35;
    const spireBase = yTop + 0.2;
    const spireH = Math.max(4.0, span * (0.09 + rand() * 0.05));
    appendChamferedBlock(
      sx,
      spireBase,
      spireBase + spireH * 0.78,
      cz,
      0.34,
      0.34,
      0.08,
      2,
      0.95,
      positions,
      normals,
      matTypes,
      aos,
      indices
    );
    appendChamferedBlock(
      sx,
      spireBase + spireH * 0.78,
      spireBase + spireH,
      cz,
      0.22,
      0.22,
      0.05,
      3,
      1.0,
      positions,
      normals,
      matTypes,
      aos,
      indices
    );
  }
}

function appendSteppedSeawallBase(
  width: number,
  depth: number,
  registerOBB: (bx: number, bz: number, hw: number, hd: number, minY: number, maxY: number) => void,
  positions: number[],
  normals: number[],
  matTypes: number[],
  aos: number[],
  indices: number[]
) {
  const tiers = [
    { y0: -2.4, y1: 0.45, w: width * 1.46, d: depth * 1.50, ao: 0.72 },
    { y0: 0.45, y1: 1.65, w: width * 1.26, d: depth * 1.30, ao: 0.84 },
    { y0: 1.65, y1: 2.75, w: width * 1.08, d: depth * 1.12, ao: 0.92 },
  ];
  for (const t of tiers) {
    appendChamferedBlock(0, t.y0, t.y1, 0, t.w, t.d, 0.75, 0, t.ao, positions, normals, matTypes, aos, indices);
    registerOBB(0, 0, t.w * 0.5, t.d * 0.5, t.y0, t.y1);
  }
}

function buildSkyscraperArchetypeGeometry(
  width: number,
  height: number,
  depth: number,
  seed: number,
  archetype: TowerArchetype,
  cutoutCount: 1 | 2
): { geometry: THREE.BufferGeometry; localBoxes: LocalOBB[] } {
  const rand = seededRandom(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const matTypes: number[] = [];
  const aos: number[] = [];
  const indices: number[] = [];
  const localBoxes: LocalOBB[] = [];

  const registerOBB = (cx: number, cz: number, halfW: number, halfD: number, baseY: number, topY: number) => {
    localBoxes.push({ cx, cz, halfW, halfD, baseY, topY });
  };

  // Clean non-overlapping 3-tier stepped chamfered seawall base (top at Y = 2.75)
  appendSteppedSeawallBase(width, depth, registerOBB, positions, normals, matTypes, aos, indices);
  const deckY = 2.75;

  if (archetype === 'twin-cutout') {
    const pillarW = width * (0.35 + rand() * 0.04);
    const gapW = width - pillarW * 2;
    const leftH = height * (0.94 + rand() * 0.12);
    const rightH = height * (0.88 + rand() * 0.12);
    const leftX = -width * 0.5 + pillarW * 0.5;
    const rightX = width * 0.5 - pillarW * 0.5;

    appendTowerShaft(leftX, 0, deckY, leftH, pillarW, depth, true, rand, registerOBB, positions, normals, matTypes, aos, indices);
    appendTowerShaft(rightX, 0, deckY, rightH, pillarW, depth, true, rand, registerOBB, positions, normals, matTypes, aos, indices);

    if (cutoutCount === 1) {
      const holeBot = Math.max(deckY + 4.5, height * (0.32 + rand() * 0.06));
      const holeTop = height * (0.56 + rand() * 0.06);
      const crownTop = Math.min(leftH, rightH) * (0.86 + rand() * 0.04);
      appendTowerShaft(0, 0, deckY, holeBot, gapW, depth * 0.84, false, rand, registerOBB, positions, normals, matTypes, aos, indices);
      appendTowerShaft(0, 0, holeTop, crownTop, gapW, depth * 0.84, false, rand, registerOBB, positions, normals, matTypes, aos, indices);
      // Structural X-bracing trusses across the hollow portal void
      appendDiagonalTruss(-gapW * 0.48, holeBot, 0, gapW * 0.48, holeTop, 0, 0.34, 2, 0.85, positions, normals, matTypes, aos, indices);
      appendDiagonalTruss(gapW * 0.48, holeBot, 0, -gapW * 0.48, holeTop, 0, 0.34, 2, 0.85, positions, normals, matTypes, aos, indices);
    } else {
      const h1b = Math.max(deckY + 4.0, height * 0.24);
      const h1t = height * 0.40;
      const h2b = height * 0.56;
      const h2t = height * 0.72;
      const crownTop = Math.min(leftH, rightH) * 0.86;
      appendTowerShaft(0, 0, deckY, h1b, gapW, depth * 0.84, false, rand, registerOBB, positions, normals, matTypes, aos, indices);
      appendTowerShaft(0, 0, h1t, h2b, gapW, depth * 0.84, false, rand, registerOBB, positions, normals, matTypes, aos, indices);
      appendTowerShaft(0, 0, h2t, crownTop, gapW, depth * 0.84, false, rand, registerOBB, positions, normals, matTypes, aos, indices);
      appendDiagonalTruss(-gapW * 0.46, h1b, 0, gapW * 0.46, h1t, 0, 0.32, 2, 0.85, positions, normals, matTypes, aos, indices);
      appendDiagonalTruss(gapW * 0.46, h2b, 0, -gapW * 0.46, h2t, 0, 0.32, 2, 0.85, positions, normals, matTypes, aos, indices);
    }
  } else if (archetype === 'clustered-ruin') {
    const mainH = height * (0.95 + rand() * 0.10);
    const wing1H = height * (0.64 + rand() * 0.18);
    const wing2H = height * (0.46 + rand() * 0.16);
    const w0 = width * 0.52;
    const w1 = width * 0.40;
    const w2 = width * 0.36;
    // Slight gap between shafts + structural connector bridges -> crisp architectural separation
    const w1X = -w0 * 0.5 - w1 * 0.5 - 0.15;
    const w2X = w0 * 0.5 + w2 * 0.5 + 0.15;

    appendTowerShaft(0, 0, deckY, mainH, w0, depth, true, rand, registerOBB, positions, normals, matTypes, aos, indices);
    appendTowerShaft(w1X, depth * 0.16, deckY, wing1H, w1, depth * 0.80, true, rand, registerOBB, positions, normals, matTypes, aos, indices);
    appendTowerShaft(w2X, -depth * 0.14, deckY, wing2H, w2, depth * 0.76, false, rand, registerOBB, positions, normals, matTypes, aos, indices);
  } else if (archetype === 'broken-slab') {
    const hL = height * (0.88 + rand() * 0.14);
    const hR = height * (0.62 + rand() * 0.16);
    const colW = width * 0.40;
    const gap = width - colW * 2;
    const leftX = -width * 0.5 + colW * 0.5;
    const rightX = width * 0.5 - colW * 0.5;

    appendTowerShaft(leftX, 0, deckY, hL, colW, depth, true, rand, registerOBB, positions, normals, matTypes, aos, indices);
    appendTowerShaft(rightX, 0, deckY, hR, colW, depth, false, rand, registerOBB, positions, normals, matTypes, aos, indices);

    const bridgeTop = Math.min(hL, hR) * 0.76;
    appendTowerShaft(0, 0, deckY, bridgeTop, gap, depth * 0.84, false, rand, registerOBB, positions, normals, matTypes, aos, indices);
    appendDiagonalTruss(0, bridgeTop, 0, leftX + colW * 0.35, hL * 0.92, 0, 0.32, 2, 0.86, positions, normals, matTypes, aos, indices);
  } else {
    // twin-bridge: Two tall chamfered fins linked by suspended skybridges with open mid-air void
    const finW = width * 0.32;
    const span = width - finW * 2;
    const h1 = height * (0.96 + rand() * 0.08);
    const h2 = height * (0.90 + rand() * 0.08);
    const leftX = -width * 0.5 + finW * 0.5;
    const rightX = width * 0.5 - finW * 0.5;

    appendTowerShaft(leftX, 0, deckY, h1, finW, depth, true, rand, registerOBB, positions, normals, matTypes, aos, indices);
    appendTowerShaft(rightX, 0, deckY, h2, finW, depth, true, rand, registerOBB, positions, normals, matTypes, aos, indices);

    const podiumTop = Math.max(deckY + 5.0, height * 0.32);
    appendTowerShaft(0, 0, deckY, podiumTop, span, depth * 0.72, false, rand, registerOBB, positions, normals, matTypes, aos, indices);

    const b1Bot = height * 0.50;
    const b1Top = b1Bot + height * 0.09;
    const b2Bot = height * 0.72;
    const b2Top = b2Bot + height * 0.10;
    appendChamferedBlock(0, b1Bot, b1Top, 0, span, depth * 0.70, 0.14, 1, 0.76, positions, normals, matTypes, aos, indices);
    appendChamferedBlock(0, b1Bot - 0.3, b1Bot + 0.15, 0, span, depth * 0.74, 0.12, 2, 0.88, positions, normals, matTypes, aos, indices);
    registerOBB(0, 0, span * 0.5 + 0.25, depth * 0.38 + 0.25, b1Bot - 0.3, b1Top);

    appendChamferedBlock(0, b2Bot, b2Top, 0, span, depth * 0.70, 0.14, 1, 0.76, positions, normals, matTypes, aos, indices);
    appendChamferedBlock(0, b2Bot - 0.3, b2Bot + 0.15, 0, span, depth * 0.74, 0.12, 2, 0.88, positions, normals, matTypes, aos, indices);
    registerOBB(0, 0, span * 0.5 + 0.25, depth * 0.38 + 0.25, b2Bot - 0.3, b2Top);

    // Structural underside diagonal struts under lower skybridge
    appendDiagonalTruss(-span * 0.48, b1Bot - 4.5, 0, -span * 0.12, b1Bot, 0, 0.28, 2, 0.85, positions, normals, matTypes, aos, indices);
    appendDiagonalTruss(span * 0.48, b1Bot - 4.5, 0, span * 0.12, b1Bot, 0, 0.28, 2, 0.85, positions, normals, matTypes, aos, indices);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aMatType', new THREE.Float32BufferAttribute(matTypes, 1));
  geo.setAttribute('aAO', new THREE.Float32BufferAttribute(aos, 1));
  geo.setIndex(indices);
  return { geometry: geo, localBoxes };
}

export function createRuinedTowers(
  scene: THREE.Scene,
  basaltTextures: BasaltPBRTextures
): RuinsSystem {
  const group = new THREE.Group();
  group.name = 'RuinedTowers';

  const mat = new THREE.ShaderMaterial({
    vertexShader: RUIN_VERTEX_SHADER,
    fragmentShader: RUIN_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      tRockNormal: { value: basaltTextures.normalMap },
      tRockDetail: { value: basaltTextures.detailMap },
    },
  });

  const sunAz = Math.atan2(SUN_DIR.z, SUN_DIR.x);

  interface TowerSpec {
    az: number;
    dist: number;
    width: number;
    height: number;
    depth: number;
    archetype: TowerArchetype;
    cutouts: 1 | 2;
    yawOffset?: number;
  }

  const specs: TowerSpec[] = [
    // Distant sun-hemisphere ruined skyline (430m-610m, slender ~11-18% sky height, framing sun pillar)
    { az: sunAz - 0.16, dist: 560, width: 15, height: 50, depth: 10, archetype: 'twin-cutout', cutouts: 1, yawOffset: 0.12 },
    { az: sunAz - 0.28, dist: 495, width: 17, height: 56, depth: 11, archetype: 'twin-bridge', cutouts: 2, yawOffset: -0.18 },
    { az: sunAz - 0.48, dist: 445, width: 19, height: 64, depth: 12, archetype: 'clustered-ruin', cutouts: 2, yawOffset: 0.22 },
    { az: sunAz - 0.72, dist: 470, width: 20, height: 68, depth: 13, archetype: 'clustered-ruin', cutouts: 1, yawOffset: -0.15 },
    { az: sunAz - 0.92, dist: 520, width: 16, height: 52, depth: 11, archetype: 'broken-slab', cutouts: 1, yawOffset: 0.28 },

    { az: sunAz + 0.17, dist: 575, width: 15, height: 48, depth: 10, archetype: 'twin-cutout', cutouts: 1, yawOffset: -0.14 },
    { az: sunAz + 0.31, dist: 515, width: 18, height: 58, depth: 12, archetype: 'broken-slab', cutouts: 2, yawOffset: 0.20 },
    { az: sunAz + 0.56, dist: 440, width: 19, height: 66, depth: 13, archetype: 'twin-bridge', cutouts: 2, yawOffset: -0.16 },
    { az: sunAz + 0.84, dist: 490, width: 16, height: 54, depth: 11, archetype: 'clustered-ruin', cutouts: 1, yawOffset: 0.24 },

    // Night-side monumental hollow skyscraper ruins towering toward aurora sky (step_43_shot_1)
    { az: sunAz + 1.25, dist: 380, width: 19, height: 74, depth: 14, archetype: 'twin-cutout', cutouts: 2, yawOffset: 0.12 },
    { az: sunAz + 1.72, dist: 340, width: 20, height: 84, depth: 14, archetype: 'twin-bridge', cutouts: 2, yawOffset: -0.20 },
    { az: sunAz + 2.24, dist: 410, width: 21, height: 78, depth: 15, archetype: 'clustered-ruin', cutouts: 1, yawOffset: 0.16 },
    { az: sunAz + 2.74, dist: 325, width: 18, height: 90, depth: 13, archetype: 'twin-cutout', cutouts: 2, yawOffset: -0.14 },
    { az: sunAz + 3.28, dist: 390, width: 21, height: 82, depth: 15, archetype: 'broken-slab', cutouts: 2, yawOffset: 0.22 },
    { az: sunAz - 1.92, dist: 350, width: 19, height: 78, depth: 14, archetype: 'twin-bridge', cutouts: 2, yawOffset: 0.18 },
    { az: sunAz - 1.40, dist: 420, width: 18, height: 68, depth: 13, archetype: 'twin-cutout', cutouts: 2, yawOffset: -0.15 },

    // 6 additional outer depth-layer silhouettes & tall spires (340m-650m)
    { az: sunAz - 0.08, dist: 635, width: 14, height: 46, depth: 10, archetype: 'clustered-ruin', cutouts: 1, yawOffset: 0.08 },
    { az: sunAz + 0.09, dist: 645, width: 15, height: 44, depth: 10, archetype: 'twin-bridge', cutouts: 1, yawOffset: -0.12 },
    { az: sunAz - 1.12, dist: 460, width: 17, height: 60, depth: 12, archetype: 'broken-slab', cutouts: 2, yawOffset: 0.20 },
    { az: sunAz + 1.05, dist: 470, width: 17, height: 62, depth: 12, archetype: 'clustered-ruin', cutouts: 2, yawOffset: -0.16 },
    { az: sunAz + 2.48, dist: 375, width: 19, height: 88, depth: 14, archetype: 'twin-bridge', cutouts: 2, yawOffset: 0.14 },
    { az: sunAz - 2.35, dist: 440, width: 20, height: 72, depth: 14, archetype: 'clustered-ruin', cutouts: 1, yawOffset: -0.22 },
  ];

  const geometries: THREE.BufferGeometry[] = [];
  const colliders: RockCollider[] = [];
  const sectorBuckets: THREE.BufferGeometry[][] = Array.from({ length: 6 }, () => []);
  const dummy = new THREE.Object3D();

  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const built = buildSkyscraperArchetypeGeometry(
      s.width,
      s.height,
      s.depth,
      5100 + i * 31,
      s.archetype,
      s.cutouts
    );

    const tx = Math.cos(s.az) * s.dist;
    const tz = Math.sin(s.az) * s.dist;
    dummy.position.set(tx, 0, tz);
    dummy.lookAt(0, 0, 0);
    if (s.yawOffset) dummy.rotateY(s.yawOffset);
    dummy.updateMatrix();
    built.geometry.applyMatrix4(dummy.matrix);

    const m = dummy.matrix.elements;
    const axX = m[0];
    const axZ = m[2];
    const azX = m[8];
    const azZ = m[10];

    for (const lb of built.localBoxes) {
      const wx = tx + lb.cx * axX + lb.cz * azX;
      const wz = tz + lb.cx * axZ + lb.cz * azZ;
      colliders.push({
        x: wx,
        z: wz,
        radius: Math.hypot(lb.halfW, lb.halfD),
        halfW: lb.halfW,
        halfD: lb.halfD,
        axX,
        axZ,
        azX,
        azZ,
        baseY: lb.baseY,
        topY: lb.topY,
        kind: 'ruin',
      });
    }

    const normAz = ((s.az % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const sector = Math.min(5, Math.floor(normAz / (Math.PI / 3)));
    sectorBuckets[sector].push(built.geometry);
  }

  for (let sec = 0; sec < sectorBuckets.length; sec++) {
    const list = sectorBuckets[sec];
    if (list.length === 0) continue;
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    geometries.push(merged);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = `RuinedTowersSector_${sec}`;
    mesh.frustumCulled = true;
    group.add(mesh);
  }

  scene.add(group);

  return {
    group,
    colliders,
    update(time: number, camera: THREE.Camera) {
      mat.uniforms.uTime.value = time;
      mat.uniforms.uCameraPos.value.copy(camera.position);
    },
    dispose() {
      for (const g of geometries) g.dispose();
      mat.dispose();
    },
  };
}

