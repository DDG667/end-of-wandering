import * as THREE from 'three';
import { SUN_DIR, seededRandom } from './config';
import { SKY_HORIZON_GLSL } from './sky';

export interface RuinsSystem {
  group: THREE.Group;
  update: (time: number, camera: THREE.Camera) => void;
  dispose: () => void;
}

type TowerArchetype = 'twin-cutout' | 'clustered-ruin' | 'broken-slab' | 'twin-bridge';

const RUIN_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vNormal;

void main() {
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

varying vec3 vWorldPos;
varying vec3 vNormal;

${SKY_HORIZON_GLSL}

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  // Dark weathered twilight purple-charcoal silhouettes (never flat bright beige)
  float panelNoise = hash21(vec2(floor((vWorldPos.x + vWorldPos.z) * 0.35), floor(vWorldPos.y * 0.42)));
  vec3 baseConcrete = mix(vec3(0.015, 0.014, 0.030), vec3(0.036, 0.030, 0.056), panelNoise);

  // Fine recessed horizontal floor-slab & dark window-grid slits across facades
  float verticalFace = 1.0 - abs(N.y);
  float floorFrac = fract(vWorldPos.y * 0.56);
  float colFrac = fract((vWorldPos.x + vWorldPos.z) * 0.72);
  float floorSlit = smoothstep(0.76, 0.92, floorFrac) * verticalFace;
  float windowRecess = smoothstep(0.18, 0.25, colFrac) * (1.0 - smoothstep(0.78, 0.85, colFrac)) *
                       smoothstep(0.22, 0.30, floorFrac) * (1.0 - smoothstep(0.68, 0.76, floorFrac)) * verticalFace;
  baseConcrete *= (1.0 - windowRecess * 0.62) * (1.0 + floorSlit * 0.18);

  float ndotl = max(dot(N, L), 0.0);
  float hemi = N.y * 0.5 + 0.5;
  vec3 amb = mix(vec3(0.16, 0.20, 0.44), vec3(0.32, 0.34, 0.58), hemi);

  vec3 viewRay = vWorldPos - uCameraPos;
  vec2 dXZ = normalize(viewRay.xz + vec2(1e-5));
  float sunAlign = clamp(dot(dXZ, L.xz) * 0.5 + 0.5, 0.0, 1.0);
  float rimGate = pow(max(sunAlign, 1e-4), 2.2);

  // Sharp warm rose-gold backlit Fresnel rim catching tower silhouettes (step_67_shot_1 & step_69_shot_1)
  float fresnel = pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-4), 3.6);
  vec3 sunRim = vec3(0.94, 0.52, 0.34) * (ndotl * 0.12 + fresnel * 0.68) * rimGate;

  // Fine cyan night circuit traces + subtle warm horizon sky-peek slits
  float cellId = hash21(vec2(floor(vWorldPos.y * 0.56), floor((vWorldPos.x + vWorldPos.z) * 0.72)));
  float litCell = step(0.64, cellId);
  float gridPulse = 0.72 + 0.28 * sin(uTime * 0.85 + cellId * 18.0);
  float traceMask = verticalFace * smoothstep(0.84, 0.96, floorFrac) * step(0.28, colFrac) * litCell;

  vec3 nightTrace = vec3(0.12, 0.42, 1.24);
  vec3 warmWindowPeek = vec3(0.86, 0.46, 0.34);
  vec3 traceCol = mix(nightTrace, warmWindowPeek, pow(max(sunAlign, 1e-4), 2.8) * 0.72);
  vec3 circuitGlow = traceCol * traceMask * 0.48 * gridPulse;

  // Faint azure resonant spire beacon shimmer confined strictly to top rooftop spire tips
  float roofHeight = smoothstep(74.0, 94.0, vWorldPos.y) * smoothstep(0.55, 0.95, abs(N.y));
  float beaconPulse = 0.5 + 0.5 * sin(uTime * 1.9 + vWorldPos.x * 0.08 + vWorldPos.z * 0.08);
  vec3 beaconGlow = vec3(0.28, 0.74, 1.52) * roofHeight * beaconPulse * 0.52;

  vec3 col = baseConcrete * amb + sunRim + circuitGlow + beaconGlow;

  // Subtle dark wet base near waterline
  float waterBase = exp(-max(vWorldPos.y, 0.0) * 0.48);
  col = mix(col, vec3(0.010, 0.014, 0.036), waterBase * 0.40);

  // Ethereal apricot-peach horizon fog concentrated on flooded lower third + radial sun-glare towers
  float dist = length(viewRay);
  float distHaze = smoothstep(260.0, 820.0, dist);
  float lowMist = exp(-max(vWorldPos.y, 0.0) * 0.078);
  float sunGlareMist = pow(max(sunAlign, 1e-4), 6.0) * 0.48;
  float hazeAmount = clamp(distHaze * 0.24 + lowMist * (0.22 + 0.42 * pow(max(sunAlign, 1e-4), 2.5)) + sunGlareMist * (0.32 + 0.68 * lowMist), 0.0, 0.84);
  vec3 horizonCol = computeHorizonColor(viewRay, uSunDir);
  col = mix(col, horizonCol, hazeAmount);

  gl_FragColor = vec4(col, 1.0);
}
`;

function appendBox(
  cx: number,
  cy: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  positions: number[],
  normals: number[],
  indices: number[]
) {
  if (w <= 0.05 || h <= 0.05 || d <= 0.05) return;
  const box = new THREE.BoxGeometry(w, h, d);
  box.translate(cx, cy, cz);
  const p = box.attributes.position;
  const n = box.attributes.normal;
  const base = positions.length / 3;
  for (let i = 0; i < p.count; i++) {
    positions.push(p.getX(i), p.getY(i), p.getZ(i));
    normals.push(n.getX(i), n.getY(i), n.getZ(i));
  }
  if (box.index) {
    for (let i = 0; i < box.index.count; i++) {
      indices.push(base + box.index.getX(i));
    }
  }
  box.dispose();
}

function appendFloorCornices(
  cx: number,
  cz: number,
  w: number,
  d: number,
  yMin: number,
  yMax: number,
  step: number,
  positions: number[],
  normals: number[],
  indices: number[]
) {
  for (let y = yMin; y < yMax; y += step) {
    appendBox(cx, y, cz, w + 0.42, 0.34, d + 0.42, positions, normals, indices);
  }
}

function buildSkyscraperArchetypeGeometry(
  width: number,
  height: number,
  depth: number,
  seed: number,
  archetype: TowerArchetype,
  cutoutCount: 1 | 2
): THREE.BufferGeometry {
  const rand = seededRandom(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  if (archetype === 'twin-cutout') {
    const pillarW = width * (0.35 + rand() * 0.05);
    const gapW = width - pillarW * 2;
    const leftH = height * (0.94 + rand() * 0.12);
    const rightH = height * (0.88 + rand() * 0.12);

    appendBox(-width * 0.5 + pillarW * 0.5, leftH * 0.5 - 2.0, 0, pillarW, leftH + 2.0, depth, positions, normals, indices);
    appendBox(width * 0.5 - pillarW * 0.5, rightH * 0.5 - 2.0, 0, pillarW, rightH + 2.0, depth, positions, normals, indices);
    appendFloorCornices(-width * 0.5 + pillarW * 0.5, 0, pillarW, depth, 6, leftH - 2, 7.5, positions, normals, indices);
    appendFloorCornices(width * 0.5 - pillarW * 0.5, 0, pillarW, depth, 6, rightH - 2, 7.5, positions, normals, indices);

    if (cutoutCount === 1) {
      const holeBot = height * (0.32 + rand() * 0.06);
      const holeTop = height * (0.56 + rand() * 0.06);
      const crownTop = Math.min(leftH, rightH) * (0.85 + rand() * 0.05);
      appendBox(0, holeBot * 0.5 - 1.5, 0, gapW + 0.1, holeBot + 1.5, depth * 0.88, positions, normals, indices);
      appendBox(0, (holeTop + crownTop) * 0.5, 0, gapW + 0.1, Math.max(2.2, crownTop - holeTop), depth * 0.88, positions, normals, indices);
    } else {
      const h1b = height * 0.24;
      const h1t = height * 0.40;
      const h2b = height * 0.56;
      const h2t = height * 0.72;
      const crownTop = Math.min(leftH, rightH) * 0.86;
      appendBox(0, h1b * 0.5 - 1.5, 0, gapW + 0.1, h1b + 1.5, depth * 0.88, positions, normals, indices);
      appendBox(0, (h1t + h2b) * 0.5, 0, gapW + 0.1, h2b - h1t, depth * 0.88, positions, normals, indices);
      appendBox(0, (h2t + crownTop) * 0.5, 0, gapW + 0.1, Math.max(2.2, crownTop - h2t), depth * 0.88, positions, normals, indices);
    }

    for (let r = 0; r < 6; r++) {
      const onLeft = r < 3;
      const rx = (onLeft ? -width * 0.5 + pillarW * 0.5 : width * 0.5 - pillarW * 0.5) + (rand() - 0.5) * pillarW * 0.6;
      const ry = (onLeft ? leftH : rightH) - 1.4;
      const rh = height * (0.04 + rand() * 0.06);
      appendBox(rx, ry + rh * 0.5, (rand() - 0.5) * depth * 0.4, 0.34, rh, 0.34, positions, normals, indices);
    }
  } else if (archetype === 'clustered-ruin') {
    // Main slender shaft + 2 staggered companion narrow towers & broken terraces (step_67_shot_1 left cluster)
    const mainH = height * (0.95 + rand() * 0.10);
    const wing1H = height * (0.64 + rand() * 0.18);
    const wing2H = height * (0.46 + rand() * 0.16);
    const w0 = width * 0.56;
    const w1 = width * 0.44;
    const w2 = width * 0.38;

    appendBox(0, mainH * 0.5 - 2.0, 0, w0, mainH + 2.0, depth, positions, normals, indices);
    appendBox(-w0 * 0.5 - w1 * 0.45, wing1H * 0.5 - 2.0, depth * 0.18, w1, wing1H + 2.0, depth * 0.82, positions, normals, indices);
    appendBox(w0 * 0.5 + w2 * 0.45, wing2H * 0.5 - 2.0, -depth * 0.15, w2, wing2H + 2.0, depth * 0.78, positions, normals, indices);

    appendFloorCornices(0, 0, w0, depth, 6, mainH - 3, 6.8, positions, normals, indices);
    appendFloorCornices(-w0 * 0.5 - w1 * 0.45, depth * 0.18, w1, depth * 0.82, 5, wing1H - 2, 6.8, positions, normals, indices);

    // Asymmetrical stepped roof collapse + protruding girders
    appendBox(-w0 * 0.18, mainH + height * 0.04, 0, w0 * 0.52, height * 0.08, depth * 0.86, positions, normals, indices);
    for (let r = 0; r < 5; r++) {
      const rx = (rand() - 0.5) * w0 * 0.7;
      const rh = height * (0.04 + rand() * 0.07);
      appendBox(rx, mainH + rh * 0.5, (rand() - 0.5) * depth * 0.5, 0.32, rh, 0.32, positions, normals, indices);
    }
  } else if (archetype === 'broken-slab') {
    // Sleek monolith slab with jagged fractured crown & notched hollow core
    const hL = height * (0.88 + rand() * 0.14);
    const hR = height * (0.62 + rand() * 0.16);
    const colW = width * 0.42;
    const gap = width - colW * 2;
    appendBox(-width * 0.5 + colW * 0.5, hL * 0.5 - 2.0, 0, colW, hL + 2.0, depth, positions, normals, indices);
    appendBox(width * 0.5 - colW * 0.5, hR * 0.5 - 2.0, 0, colW, hR + 2.0, depth, positions, normals, indices);
    const bridgeTop = Math.min(hL, hR) * 0.78;
    appendBox(0, bridgeTop * 0.45 - 1.5, 0, gap + 0.1, bridgeTop * 0.90 + 1.5, depth * 0.86, positions, normals, indices);
    appendFloorCornices(0, 0, width, depth, 5, bridgeTop * 0.88, 6.5, positions, normals, indices);
    // Stepped jagged parapet & trusses on tall side
    appendBox(-width * 0.28, hL + height * 0.03, 0, colW * 0.55, height * 0.06, depth * 0.8, positions, normals, indices);
    for (let r = 0; r < 4; r++) {
      appendBox((rand() - 0.5) * width * 0.6, Math.max(hL, hR) * 0.86 + r * 0.8, 0, 0.30, height * 0.07, 0.30, positions, normals, indices);
    }
  } else {
    // twin-bridge: Two tall narrow fins linked by suspended skybridges with open mid-air void
    const finW = width * 0.32;
    const span = width - finW * 2;
    const h1 = height * (0.96 + rand() * 0.08);
    const h2 = height * (0.90 + rand() * 0.08);
    appendBox(-width * 0.5 + finW * 0.5, h1 * 0.5 - 2.0, 0, finW, h1 + 2.0, depth, positions, normals, indices);
    appendBox(width * 0.5 - finW * 0.5, h2 * 0.5 - 2.0, 0, finW, h2 + 2.0, depth, positions, normals, indices);

    // Lower podium + two recessed upper skybridges (depth * 0.72 avoids Z-fighting with pillar faces)
    appendBox(0, height * 0.16 - 1.0, 0, span + 0.05, height * 0.32 + 1.0, depth * 0.72, positions, normals, indices);
    appendBox(0, height * 0.54, 0, span + 0.05, height * 0.09, depth * 0.72, positions, normals, indices);
    appendBox(0, height * 0.76, 0, span + 0.05, height * 0.10, depth * 0.72, positions, normals, indices);
    appendFloorCornices(-width * 0.5 + finW * 0.5, 0, finW + 0.06, depth + 0.06, 5, h1 - 2, 7.0, positions, normals, indices);
    appendFloorCornices(width * 0.5 - finW * 0.5, 0, finW + 0.06, depth + 0.06, 5, h2 - 2, 7.0, positions, normals, indices);

    // Slender rooftop spire antennas anchored directly into the two main towers
    appendBox(-width * 0.5 + finW * 0.5, h1 + height * 0.07 - 0.3, 0, 0.28, height * 0.14, 0.28, positions, normals, indices);
    appendBox(width * 0.5 - finW * 0.5, h2 + height * 0.05 - 0.3, 0, 0.26, height * 0.10, 0.26, positions, normals, indices);
  }

  // Rugged stepped basal foundation shoal anchoring tower silhouettes cleanly into twilight water
  appendBox(0, 0.1, 0, width * 1.48, 4.2, depth * 1.55, positions, normals, indices);
  appendBox(-width * 0.28, 0.65, depth * 0.12, width * 0.85, 2.8, depth * 1.25, positions, normals, indices);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

export function createRuinedTowers(scene: THREE.Scene): RuinsSystem {
  const group = new THREE.Group();
  group.name = 'RuinedTowers';

  const mat = new THREE.ShaderMaterial({
    vertexShader: RUIN_VERTEX_SHADER,
    fragmentShader: RUIN_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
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

  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const geo = buildSkyscraperArchetypeGeometry(
      s.width,
      s.height,
      s.depth,
      5100 + i * 31,
      s.archetype,
      s.cutouts
    );
    geometries.push(geo);

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(Math.cos(s.az) * s.dist, 0, Math.sin(s.az) * s.dist);
    mesh.lookAt(0, 0, 0);
    if (s.yawOffset) mesh.rotateY(s.yawOffset);
    group.add(mesh);
  }

  scene.add(group);

  return {
    group,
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
