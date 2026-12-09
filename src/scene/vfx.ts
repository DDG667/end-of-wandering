import * as THREE from 'three';
import { BIOLUM_GLOW_SPOTS, SUN_DIR, seededRandom } from './config';
import { SKY_HORIZON_GLSL } from './sky';

export interface VFXSystem {
  group: THREE.Group;
  update: (time: number, camera: THREE.Camera) => void;
  dispose: () => void;
}

const LIGHT_STREAM_GLSL = /* glsl */ `
vec3 evalLightStream(
  vec3 origin,
  float cycle,
  float reach,
  float lateralAmp,
  float heightGain,
  float seed,
  float uTime,
  vec3 sunDir
) {
  vec2 sunXZ = normalize(sunDir.xz + vec2(1e-5));
  vec2 perpXZ = vec2(-sunXZ.y, sunXZ.x);

  float c = clamp(cycle, 0.0, 1.0);
  float prog = pow(max(c, 1e-4), 1.58);
  float forwardDist = prog * reach;

  // Organic multi-frequency S-curve meander (not a straight line)
  float mainBend = sin(c * 8.6 + 0.55) * (3.4 + prog * 13.5)
                 + cos(c * 15.2 - 1.1) * (1.4 + prog * 5.2);
  float braid = lateralAmp * sin(c * 5.5 + seed * 6.28318) * (0.45 + 0.75 * prog);
  float flutter = sin(uTime * 0.65 + seed * 14.0 + c * 6.0) * 0.65;
  float funnel = 1.0 - smoothstep(0.76, 1.0, c) * 0.35;
  float lateral = (mainBend + braid + flutter) * funnel;

  // Rolling 3D elevation wave soaring decisively toward the horizon light (not flat horizontal)
  float arcRise = pow(max(c, 1e-4), 1.20) * heightGain;
  float airWave = sin(c * 7.8 - 0.6) * (1.45 + prog * 4.2)
                + cos(c * 13.5 + seed * 9.0) * (0.55 + prog * 1.45);

  vec3 pos = origin;
  pos.xz += sunXZ * forwardDist + perpXZ * lateral;
  pos.y += arcRise + airWave;
  pos.y = max(pos.y, 0.28);
  return pos;
}
`;

const PETAL_VERTEX_SHADER = /* glsl */ `
attribute float aCore;
attribute float aEdge;
attribute vec3 aOrigin;
attribute vec4 aParams; // x: phase, y: speed, z: scale, w: lateralAmp
attribute vec3 aStream; // x: reach, y: heightGain, z: seed
attribute vec3 aSpin;

uniform float uTime;
uniform vec3 uSunDir;

varying vec3 vNormal;
varying vec3 vWorldPos;
varying float vAlpha;
varying float vCore;
varying float vEdge;

${LIGHT_STREAM_GLSL}

mat3 rotateAxisAngle(vec3 axis, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  float oc = 1.0 - c;
  return mat3(
    oc * axis.x * axis.x + c, oc * axis.x * axis.y - axis.z * s, oc * axis.z * axis.x + axis.y * s,
    oc * axis.x * axis.y + axis.z * s, oc * axis.y * axis.y + c, oc * axis.y * axis.z - axis.x * s,
    oc * axis.z * axis.x - axis.y * s, oc * axis.y * axis.z + axis.x * s, oc * axis.z * axis.z + c
  );
}

void main() {
  vCore = aCore;
  vEdge = aEdge;
  float cycle = fract(aParams.x + uTime * aParams.y);

  vec3 center = evalLightStream(
    aOrigin,
    cycle,
    aStream.x,
    aParams.w,
    aStream.y,
    aStream.z,
    uTime,
    uSunDir
  );
  center.x += sin(uTime * 0.55 + aParams.x * 12.0) * 0.42;
  center.z += cos(uTime * 0.50 + aParams.x * 9.0) * 0.42;

  vec3 axis = normalize(aSpin + vec3(0.01));
  float rotAngle = uTime * (0.75 + aParams.y * 8.0) + aParams.x * 24.0;
  mat3 rot = rotateAxisAngle(axis, rotAngle);

  float distBoost = 1.0 + cycle * 0.85;
  vec3 localP = rot * (position * (aParams.z * distBoost));
  vec3 worldP = center + localP;

  vNormal = normalize(rot * normal);
  vWorldPos = worldP;
  vAlpha = smoothstep(0.0, 0.08, cycle) * (1.0 - smoothstep(0.84, 1.0, cycle));

  gl_Position = projectionMatrix * viewMatrix * vec4(worldP, 1.0);
}
`;

const PETAL_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uCameraPos;
uniform vec3 uSunDir;

varying vec3 vNormal;
varying vec3 vWorldPos;
varying float vAlpha;
varying float vCore;
varying float vEdge;

${SKY_HORIZON_GLSL}

void main() {
  if (vAlpha < 0.02) discard;

  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  float dist = length(uCameraPos - vWorldPos);
  float fog = smoothstep(75.0, 290.0, dist);
  vec3 horizonCol = computeHorizonColor(vWorldPos - uCameraPos, L);

  if (vCore > 0.5) {
    // Soft glowing pale-lavender stamen heart blending gracefully toward horizon
    vec3 coreCol = mix(vec3(0.76, 0.78, 1.18), horizonCol + vec3(0.28, 0.20, 0.34), fog * 0.72);
    gl_FragColor = vec4(coreCol, vAlpha * (0.96 - fog * 0.32));
    return;
  }

  vec3 N = normalize(vNormal);
  float rim = pow(max(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 1e-4), 2.2);
  float backlit = pow(max(dot(-V, L), 1e-4), 3.0);
  float sunFace = max(dot(N, L), 0.0);

  // Velvety obsidian-plum petals with luminous twilight/horizon rim translucency
  vec3 baseObsidian = vec3(0.012, 0.007, 0.022);
  vec3 darkPlum = vec3(0.036, 0.018, 0.068);
  vec3 col = mix(baseObsidian, darkPlum, vEdge * 0.55);
  col += vec3(0.24, 0.16, 0.52) * (rim * 0.44 + backlit * vEdge * 0.38);
  col += vec3(0.86, 0.48, 0.38) * (sunFace * 0.18 + backlit * 0.24);
  col = mix(col, horizonCol, fog * 0.78);

  gl_FragColor = vec4(col, vAlpha);
}
`;

const BUTTERFLY_VERTEX_SHADER = /* glsl */ `
attribute vec4 aFlight; // x,y,z: center/origin, w: phase
attribute vec4 aOrbit;  // stream: (speed, seed, unused, baseScale) | local: (radX, radZ, speed, scale)
attribute vec4 aStream; // x: reach, y: heightGain, z: lateralAmp, w: isStream (1.0 = horizon stream, 0.0 = local orbit)
attribute float aKind;  // 0.0 = glowing azure energy, 1.0 = glossy obsidian cyan-core

uniform float uTime;
uniform vec3 uSunDir;

varying vec2 vWingUv;
varying float vKind;
varying float vSideDist;
varying float vIsBody;
varying float vAlpha;
varying vec3 vWorldPos;

${LIGHT_STREAM_GLSL}

void main() {
  vKind = aKind;
  vWingUv = uv;
  vSideDist = abs(position.x);
  vIsBody = step(abs(position.x), 0.012);

  float phase = aFlight.w;
  vec3 center = aFlight.xyz;
  float yaw = 0.0;
  float pitch = 0.0;
  float scale = aOrbit.w;
  float alpha = 1.0;

  if (aStream.w > 1.5) {
    // Grand Perimeter Orbital Ring Mode: sweeping ribbons encircling outer islets & horizon
    float t0 = phase + uTime * aOrbit.z;
    float t1 = t0 + 0.04;

    float wave0 = sin(t0 * 2.0 + phase * 3.0) * aStream.y;
    float rX0 = aOrbit.x + wave0;
    float rZ0 = aOrbit.y + wave0 * 0.86;
    float p0x = aFlight.x + cos(t0) * rX0;
    float p0z = aFlight.z + sin(t0) * rZ0;
    float p0y = aFlight.y + sin(t0) * aOrbit.x * sin(aStream.z) + sin(t0 * 3.0 + phase * 5.0) * aStream.x;

    float wave1 = sin(t1 * 2.0 + phase * 3.0) * aStream.y;
    float rX1 = aOrbit.x + wave1;
    float rZ1 = aOrbit.y + wave1 * 0.86;
    float p1x = aFlight.x + cos(t1) * rX1;
    float p1z = aFlight.z + sin(t1) * rZ1;
    float p1y = aFlight.y + sin(t1) * aOrbit.x * sin(aStream.z) + sin(t1 * 3.0 + phase * 5.0) * aStream.x;

    center = vec3(p0x, max(p0y, 1.2), p0z);
    vec3 nextPos = vec3(p1x, max(p1y, 1.2), p1z);
    vec3 delta = nextPos - center;
    float horizD = length(delta.xz) + 1e-4;
    yaw = atan(delta.x, delta.z);
    pitch = clamp(atan(delta.y, horizD), -0.62, 0.62);
    alpha = 0.94;
  } else if (aStream.w > 0.5) {
    float cycle = fract(phase + uTime * aOrbit.x);
    vec3 p0 = evalLightStream(aFlight.xyz, cycle, aStream.x, aStream.z, aStream.y, aOrbit.y, uTime, uSunDir);
    vec3 p1 = evalLightStream(aFlight.xyz, min(1.0, cycle + 0.004), aStream.x, aStream.z, aStream.y, aOrbit.y, uTime, uSunDir);

    // Lively individual butterfly weave & gentle altitude flutter around the stream ribbon
    vec3 weave0 = vec3(
      sin(uTime * 2.4 + phase * 12.0) * 0.48,
      sin(uTime * 3.1 + phase * 16.0) * 0.24,
      cos(uTime * 1.9 + phase * 10.0) * 0.36
    );
    vec3 weave1 = vec3(
      sin(uTime * 2.4 + 0.05 + phase * 12.0) * 0.48,
      sin(uTime * 3.1 + 0.05 + phase * 16.0) * 0.24,
      cos(uTime * 1.9 + 0.05 + phase * 10.0) * 0.36
    );
    center = p0 + weave0 * 0.55;
    vec3 nextPos = p1 + weave1 * 0.55;
    vec3 delta = nextPos - center;
    float horizD = length(delta.xz) + 1e-4;
    yaw = atan(delta.x, delta.z);
    pitch = clamp(atan(delta.y, horizD), -0.68, 0.68);

    scale *= (1.0 + cycle * 0.72);
    alpha = smoothstep(0.0, 0.07, cycle) * (1.0 - smoothstep(0.84, 1.0, cycle));
  } else {
    float t = uTime * aOrbit.z + phase;
    float px = aFlight.x + sin(t) * aOrbit.x + cos(t * 1.7) * (aOrbit.x * 0.35);
    float pz = aFlight.z + cos(t * 0.85) * aOrbit.y + sin(t * 1.4) * (aOrbit.y * 0.3);
    float py = aFlight.y + sin(t * 2.1 + phase) * 0.38 + cos(uTime * 1.3 + phase) * 0.12;

    float dt = 0.04;
    float nx = aFlight.x + sin(t + dt) * aOrbit.x + cos((t + dt) * 1.7) * (aOrbit.x * 0.35);
    float nz = aFlight.z + cos((t + dt) * 0.85) * aOrbit.y + sin((t + dt) * 1.4) * (aOrbit.y * 0.3);
    vec2 fwd = normalize(vec2(nx - px, nz - pz) + vec2(1e-4));
    yaw = atan(fwd.x, fwd.y);
    center = vec3(px, py, pz);
  }

  vAlpha = alpha;

  float flapFreq = aKind < 0.5 ? 10.6 : 8.2;
  float flapAngle = sin(uTime * flapFreq + phase * 18.0) * 0.86;
  vec3 p = position * scale;
  float side = sign(position.x);
  if (abs(p.x) > 0.014 * scale) {
    float distX = abs(p.x);
    float c = cos(flapAngle);
    float s = sin(flapAngle);
    p.x = side * distX * c;
    p.y += distX * s;
  }

  p.y -= sin(uTime * flapFreq + phase * 18.0) * 0.015 * scale;

  // Pitch along flight slope (+Z head tilts up when delta.y > 0)
  float cp = cos(pitch);
  float sp = sin(pitch);
  vec3 pitched = vec3(p.x, p.y * cp + p.z * sp, -p.y * sp + p.z * cp);

  float cy = cos(yaw);
  float sy = sin(yaw);
  vec3 rotated = vec3(pitched.x * cy + pitched.z * sy, pitched.y, -pitched.x * sy + pitched.z * cy);

  vec3 worldPos = center + rotated;
  vWorldPos = worldPos;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const BUTTERFLY_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uCameraPos;
uniform vec3 uSunDir;

varying vec2 vWingUv;
varying float vKind;
varying float vSideDist;
varying float vIsBody;
varying float vAlpha;
varying vec3 vWorldPos;

${SKY_HORIZON_GLSL}

void main() {
  if (vAlpha < 0.02) discard;

  float rv = max(0.0, sin(vWingUv.x * 24.0 - vWingUv.y * 8.0));
  float radialVeins = rv * rv * rv;
  float crossVein = exp(-abs(vWingUv.y - 0.52) * 9.0);
  float veinFiligree = clamp(radialVeins * 0.55 + crossVein * 0.45, 0.0, 1.0);
  float coreMask = exp(-vSideDist * 16.0);
  float edgeSoft = 1.0 - smoothstep(0.84, 1.0, vWingUv.x);

  float dist = length(uCameraPos - vWorldPos);
  float fog = smoothstep(115.0, 350.0, dist);
  vec3 horizonCol = computeHorizonColor(vWorldPos - uCameraPos, normalize(uSunDir));

  if (vKind < 0.5) {
    vec3 azure = vec3(0.07, 0.32, 1.18);
    vec3 icy = vec3(0.45, 0.96, 1.85);
    vec3 col = mix(azure, icy, clamp(coreMask * 0.8 + veinFiligree * 0.48, 0.0, 1.0));
    col = mix(col, horizonCol + vec3(0.24, 0.36, 0.58), fog * 0.65);
    float alpha = (0.72 + 0.28 * coreMask) * (0.25 + 0.75 * edgeSoft) * vAlpha;
    gl_FragColor = vec4(col, alpha);
  } else {
    vec3 obsidian = vec3(0.008, 0.010, 0.024);
    vec3 coreGlow = vec3(0.62, 1.02, 1.82);
    float baseVein = exp(-vSideDist * 10.5) * (0.38 + 0.62 * veinFiligree);
    float mixFactor = clamp(vIsBody * 0.95 + baseVein * 0.88, 0.0, 1.0);
    vec3 col = mix(obsidian, coreGlow, mixFactor);
    col += vec3(0.10, 0.22, 0.55) * smoothstep(0.60, 0.95, vWingUv.x) * 0.35;
    col = mix(col, horizonCol + vec3(0.16, 0.14, 0.24), fog * 0.72);
    float alpha = 0.96 * (0.45 + 0.55 * edgeSoft) * vAlpha;
    gl_FragColor = vec4(col, alpha);
  }
}
`;

const MOTES_VERTEX_SHADER = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute float aWarmth;

uniform float uTime;

varying float vAlpha;
varying float vWarmth;

void main() {
  vWarmth = aWarmth;
  vec3 pos = position;
  pos.y += sin(uTime * 0.55 + aPhase) * 0.30 + mod(uTime * 0.14 + aPhase, 3.2) * 0.22;
  pos.x += cos(uTime * 0.42 + aPhase * 1.7) * 0.26;
  pos.z += sin(uTime * 0.38 + aPhase * 1.3) * 0.26;

  float pulse = 0.45 + 0.55 * sin(uTime * 1.8 + aPhase * 4.0);
  vAlpha = pulse * smoothstep(0.0, 0.32, pos.y);

  vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
  gl_PointSize = min(aSize * (42.0 / max(-mvPos.z, 1.0)), 5.5);
  gl_Position = projectionMatrix * mvPos;
}
`;

const MOTES_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying float vAlpha;
varying float vWarmth;

void main() {
  vec2 p = gl_PointCoord - 0.5;
  float d = length(p);
  if (d > 0.5) discard;
  float glow = exp(-d * 9.5) * smoothstep(0.5, 0.08, d);
  vec3 coolCol = vec3(0.24, 0.62, 1.42);
  vec3 warmCol = vec3(1.16, 0.82, 0.52);
  vec3 col = mix(coolCol, warmCol, vWarmth);
  gl_FragColor = vec4(col, glow * vAlpha * 0.62);
}
`;

const MIST_VERTEX_SHADER = /* glsl */ `
attribute float aSeed;
attribute float aWarmth;

uniform float uTime;

varying vec2 vUv;
varying float vWarmth;
varying float vPulse;

void main() {
  vUv = uv;
  vWarmth = aWarmth;
  vPulse = 0.78 + 0.22 * sin(uTime * 0.45 + aSeed * 12.0);
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  wp.x += sin(uTime * 0.18 + aSeed * 8.0) * 0.85;
  wp.z += cos(uTime * 0.15 + aSeed * 6.0) * 0.85;
  wp.y += sin(uTime * 0.35 + aSeed * 10.0) * 0.06;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const MIST_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec2 vUv;
varying float vWarmth;
varying float vPulse;

void main() {
  vec2 c = (vUv - 0.5) * 2.0;
  float d2 = dot(c, c);
  if (d2 > 1.0) discard;
  float radial = exp(-d2 * 4.2) * (1.0 - smoothstep(0.60, 1.0, sqrt(d2)));
  vec3 coolMist = vec3(0.10, 0.32, 0.92);
  vec3 warmMist = vec3(0.62, 0.34, 0.56);
  vec3 col = mix(coolMist, warmMist, vWarmth);
  float alpha = radial * vPulse * 0.068;
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

const FILAMENT_VERTEX_SHADER = /* glsl */ `
attribute float aPhase;
attribute float aSpeed;

uniform float uTime;

varying vec2 vUv;
varying float vAlpha;

void main() {
  vUv = uv;
  float cycle = fract(aPhase + uTime * aSpeed);
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  wp.y += cycle * 4.2;
  wp.x += sin(uTime * 1.1 + aPhase * 18.0 + cycle * 4.0) * 0.16;
  wp.z += cos(uTime * 0.9 + aPhase * 14.0 + cycle * 4.0) * 0.16;
  vAlpha = smoothstep(0.0, 0.18, cycle) * (1.0 - smoothstep(0.68, 1.0, cycle));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FILAMENT_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec2 vUv;
varying float vAlpha;

void main() {
  if (vAlpha < 0.01) discard;
  float across = abs(vUv.x - 0.5) * 2.0;
  float widthFade = exp(-(across * across) * 9.0);
  float lenFade = sin(vUv.y * 3.14159);
  float intensity = widthFade * (lenFade * lenFade) * vAlpha;
  vec3 col = mix(vec3(0.14, 0.48, 1.45), vec3(0.65, 0.92, 1.85), smoothstep(0.35, 0.95, vUv.y));
  gl_FragColor = vec4(col * intensity * 0.72, intensity * 0.72);
}
`;

/**
 * Builds a full-bodied cupped 3D 5-petal star lily using a 3-segment curved grid
 * per petal (base -> wide cupped mid-lobe ±0.44 rad -> tapered recurved tip)
 * plus a delicate 5-pointed pale-lavender stamen heart.
 */
function buildDetailedStarPetalGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const cores: number[] = [];
  const edges: number[] = [];
  const indices: number[] = [];

  const cupCenterIdx = 0;
  positions.push(0, -0.024, 0);
  cores.push(0.0);
  edges.push(0.0);

  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const cosC = Math.cos(a);
    const sinC = Math.sin(a);

    // Ring 1 (base waist)
    const r1 = 0.048;
    const w1 = 0.24;
    const r1L = positions.length / 3;
    positions.push(Math.cos(a - w1) * r1, -0.008, Math.sin(a - w1) * r1);
    cores.push(0.0);
    edges.push(0.25);

    const r1C = positions.length / 3;
    positions.push(cosC * (r1 * 1.05), -0.016, sinC * (r1 * 1.05));
    cores.push(0.0);
    edges.push(0.05);

    const r1R = positions.length / 3;
    positions.push(Math.cos(a + w1) * r1, -0.008, Math.sin(a + w1) * r1);
    cores.push(0.0);
    edges.push(0.25);

    // Ring 2 (broad cupped mid-lobe ±0.44 rad)
    const r2 = 0.118;
    const w2 = 0.44;
    const r2L = positions.length / 3;
    positions.push(Math.cos(a - w2) * r2, 0.032, Math.sin(a - w2) * r2);
    cores.push(0.0);
    edges.push(0.85);

    const r2C = positions.length / 3;
    positions.push(cosC * (r2 * 1.06), 0.012, sinC * (r2 * 1.06));
    cores.push(0.0);
    edges.push(0.35);

    const r2R = positions.length / 3;
    positions.push(Math.cos(a + w2) * r2, 0.032, Math.sin(a + w2) * r2);
    cores.push(0.0);
    edges.push(0.85);

    // Ring 3 (tapered recurved petal shoulder)
    const r3 = 0.168;
    const w3 = 0.22;
    const r3L = positions.length / 3;
    positions.push(Math.cos(a - w3) * r3, 0.028, Math.sin(a - w3) * r3);
    cores.push(0.0);
    edges.push(0.95);

    const r3R = positions.length / 3;
    positions.push(Math.cos(a + w3) * r3, 0.028, Math.sin(a + w3) * r3);
    cores.push(0.0);
    edges.push(0.95);

    // Tapered recurved tip
    const r4 = 0.205;
    const tipIdx = positions.length / 3;
    positions.push(cosC * r4, 0.014, sinC * r4);
    cores.push(0.0);
    edges.push(1.0);

    indices.push(cupCenterIdx, r1L, r1C, cupCenterIdx, r1C, r1R);
    indices.push(r1L, r2L, r2C, r1L, r2C, r1C);
    indices.push(r1C, r2C, r2R, r1C, r2R, r1R);
    indices.push(r2L, r3L, r2C, r2C, r3L, r3R, r2C, r3R, r2R);
    indices.push(r3L, tipIdx, r3R);
  }

  // Delicate 5-pointed star stamen heart
  const coreCenterIdx = positions.length / 3;
  positions.push(0, 0.018, 0);
  cores.push(1.0);
  edges.push(0.0);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const tip = positions.length / 3;
    positions.push(Math.cos(a) * 0.034, 0.016, Math.sin(a) * 0.034);
    cores.push(1.0);
    edges.push(0.0);
    const vL = positions.length / 3;
    positions.push(Math.cos(a - 0.34) * 0.014, 0.010, Math.sin(a - 0.34) * 0.014);
    cores.push(1.0);
    edges.push(0.0);
    const vR = positions.length / 3;
    positions.push(Math.cos(a + 0.34) * 0.014, 0.010, Math.sin(a + 0.34) * 0.014);
    cores.push(1.0);
    edges.push(0.0);
    indices.push(coreCenterIdx, vL, tip, coreCenterIdx, tip, vR);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aCore', new THREE.Float32BufferAttribute(cores, 1));
  geo.setAttribute('aEdge', new THREE.Float32BufferAttribute(edges, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildSculptedButterflyGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    -0.009, 0.006, 0.075,
     0.009, 0.006, 0.075,
     0.009, 0.006, -0.075,
    -0.009, 0.006, -0.075,

    0.009, 0.0, 0.045,
    0.175, 0.028, 0.145,
    0.205, 0.014, -0.015,
    0.009, 0.0, -0.035,

    0.009, 0.0, -0.012,
    0.155, -0.008, -0.048,
    0.115, -0.014, -0.185,
    0.009, 0.0, -0.082,

    -0.009, 0.0, 0.045,
    -0.175, 0.028, 0.145,
    -0.205, 0.014, -0.015,
    -0.009, 0.0, -0.035,

    -0.009, 0.0, -0.012,
    -0.155, -0.008, -0.048,
    -0.115, -0.014, -0.185,
    -0.009, 0.0, -0.082,
  ]);

  const uvs = new Float32Array([
    0, 0.5, 0, 0.5, 0, 0.2, 0, 0.2,
    0, 0.6, 0.9, 1.0, 1.0, 0.4, 0, 0.3,
    0, 0.4, 0.85, 0.2, 0.75, 0.0, 0, 0.1,
    0, 0.6, 0.9, 1.0, 1.0, 0.4, 0, 0.3,
    0, 0.4, 0.85, 0.2, 0.75, 0.0, 0, 0.1,
  ]);

  const indices = [
    0, 1, 2, 0, 2, 3,
    4, 5, 6, 4, 6, 7,
    8, 9, 10, 8, 10, 11,
    12, 14, 13, 12, 15, 14,
    16, 18, 17, 16, 19, 18,
  ];

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

export function createVFX(
  scene: THREE.Scene,
  coralPositions: THREE.Vector3[]
): VFXSystem {
  const group = new THREE.Group();
  group.name = 'VFX';
  const rand = seededRandom(8842);

  // 320 star lilies: 260 endless meandering stream soaring toward horizon light + 60 closer foreground drifts
  const petalCount = 320;
  const petalBaseGeo = buildDetailedStarPetalGeometry();
  const petalGeo = new THREE.InstancedBufferGeometry();
  petalGeo.index = petalBaseGeo.index;
  petalGeo.attributes.position = petalBaseGeo.attributes.position;
  petalGeo.attributes.normal = petalBaseGeo.attributes.normal;
  petalGeo.attributes.aCore = petalBaseGeo.attributes.aCore;
  petalGeo.attributes.aEdge = petalBaseGeo.attributes.aEdge;
  petalGeo.instanceCount = petalCount;

  const origins = new Float32Array(petalCount * 3);
  const params = new Float32Array(petalCount * 4);
  const streams = new Float32Array(petalCount * 3);
  const spins = new Float32Array(petalCount * 3);

  for (let i = 0; i < petalCount; i++) {
    if (i < 260) {
      // Endless curving 3D stream launching across meadow & lagoons far into the horizon sun pillar
      origins[i * 3] = -11.0 + rand() * 20.0;
      origins[i * 3 + 1] = 0.30 + rand() * 1.1;
      origins[i * 3 + 2] = -5.0 + rand() * 17.0;

      params[i * 4] = (i / 260 + rand() * 0.04) % 1.0;
      params[i * 4 + 1] = 0.0085 + rand() * 0.0070;
      params[i * 4 + 2] = 0.72 + rand() * 0.64;
      params[i * 4 + 3] = (rand() - 0.5) * 14.0;

      streams[i * 3] = 195 + rand() * 80;   // reach
      streams[i * 3 + 1] = 28 + rand() * 24; // heightGain
      streams[i * 3 + 2] = rand();           // seed
    } else {
      // Closer sanctuary wind-drift lilies around left cove & foreground meadow
      const isLeft = i % 2 === 0;
      origins[i * 3] = (isLeft ? -8.5 : 1.5) + (rand() - 0.5) * 7.5;
      origins[i * 3 + 1] = 0.32 + rand() * 0.55;
      origins[i * 3 + 2] = (isLeft ? 1.5 : 4.5) + (rand() - 0.5) * 7.0;

      params[i * 4] = rand();
      params[i * 4 + 1] = 0.015 + rand() * 0.015;
      params[i * 4 + 2] = 0.85 + rand() * 0.62;
      params[i * 4 + 3] = (rand() - 0.5) * 7.5;

      streams[i * 3] = 28 + rand() * 34;
      streams[i * 3 + 1] = 11 + rand() * 10;
      streams[i * 3 + 2] = rand();
    }

    spins[i * 3] = rand() - 0.5;
    spins[i * 3 + 1] = rand() - 0.5;
    spins[i * 3 + 2] = rand() - 0.5;
  }

  petalGeo.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(origins, 3));
  petalGeo.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 4));
  petalGeo.setAttribute('aStream', new THREE.InstancedBufferAttribute(streams, 3));
  petalGeo.setAttribute('aSpin', new THREE.InstancedBufferAttribute(spins, 3));

  const petalMat = new THREE.ShaderMaterial({
    vertexShader: PETAL_VERTEX_SHADER,
    fragmentShader: PETAL_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const petalMesh = new THREE.Mesh(petalGeo, petalMat);
  petalMesh.frustumCulled = false;
  group.add(petalMesh);

  // 328 swallowtail butterflies: 124 endless light-stream + 44 sanctuary/meadow flyers + 160 grand perimeter orbital swarms
  const butterflyCount = 328;
  const bfBaseGeo = buildSculptedButterflyGeometry();
  const bfGeo = new THREE.InstancedBufferGeometry();
  bfGeo.index = bfBaseGeo.index;
  bfGeo.attributes.position = bfBaseGeo.attributes.position;
  bfGeo.attributes.uv = bfBaseGeo.attributes.uv;
  bfGeo.instanceCount = butterflyCount;

  const bfFlight = new Float32Array(butterflyCount * 4);
  const bfOrbit = new Float32Array(butterflyCount * 4);
  const bfStream = new Float32Array(butterflyCount * 4);
  const bfKind = new Float32Array(butterflyCount);

  interface GrandOrbitRing {
    count: number;
    cx: number;
    cy: number;
    cz: number;
    rxMin: number;
    rxMax: number;
    rzMin: number;
    rzMax: number;
    speedMin: number;
    speedMax: number;
    scaleMin: number;
    scaleMax: number;
    vertMin: number;
    vertMax: number;
    weaveMin: number;
    weaveMax: number;
    tilt: number;
    azureRatio: number;
  }

  const grandRings: GrandOrbitRing[] = [
    // 1. Outer Archipelago Grand Halo (64)
    { count: 64, cx: 0, cy: 12.0, cz: -8, rxMin: 104, rxMax: 134, rzMin: 94, rzMax: 122, speedMin: 0.032, speedMax: 0.052, scaleMin: 1.55, scaleMax: 2.35, vertMin: 4.5, vertMax: 7.5, weaveMin: 5.0, weaveMax: 10.0, tilt: 0.12, azureRatio: 0.58 },
    // 2. SE Aurora Skyline Ring (28)
    { count: 28, cx: 68, cy: 16.5, cz: 58, rxMin: 42, rxMax: 62, rzMin: 34, rzMax: 52, speedMin: 0.048, speedMax: 0.072, scaleMin: 1.45, scaleMax: 2.15, vertMin: 3.6, vertMax: 6.2, weaveMin: 4.0, weaveMax: 8.5, tilt: -0.16, azureRatio: 0.70 },
    // 3. W-SW Volcanic Cliff Vortex (24)
    { count: 24, cx: -68, cy: 11.0, cz: 16, rxMin: 34, rxMax: 50, rzMin: 28, rzMax: 44, speedMin: -0.078, speedMax: -0.052, scaleMin: 1.40, scaleMax: 2.05, vertMin: 3.2, vertMax: 5.8, weaveMin: 3.8, weaveMax: 7.5, tilt: 0.18, azureRatio: 0.54 },
    // 4. NE Basalt-Column & Headland Orbit (24)
    { count: 24, cx: 44, cy: 12.5, cz: -56, rxMin: 28, rxMax: 44, rzMin: 24, rzMax: 38, speedMin: 0.055, speedMax: 0.082, scaleMin: 1.38, scaleMax: 1.98, vertMin: 3.0, vertMax: 5.2, weaveMin: 3.2, weaveMax: 6.5, tilt: 0.15, azureRatio: 0.62 },
    // 5. NW Sunset Outer Crown (20)
    { count: 20, cx: -52, cy: 17.5, cz: -78, rxMin: 36, rxMax: 54, rzMin: 30, rzMax: 46, speedMin: -0.068, speedMax: -0.045, scaleMin: 1.50, scaleMax: 2.20, vertMin: 3.8, vertMax: 6.4, weaveMin: 4.2, weaveMax: 8.0, tilt: -0.14, azureRatio: 0.55 },
  ];

  for (let i = 0; i < butterflyCount; i++) {
    if (i < 124) {
      const isAzure = i < 66;
      bfKind[i] = isAzure ? 0.0 : 1.0;

      bfFlight[i * 4] = -10.5 + rand() * 20.0;
      bfFlight[i * 4 + 1] = 0.45 + rand() * 1.25;
      bfFlight[i * 4 + 2] = -5.5 + rand() * 17.5;
      bfFlight[i * 4 + 3] = (i / 124 + rand() * 0.05) % 1.0;

      bfOrbit[i * 4] = 0.010 + rand() * 0.008;
      bfOrbit[i * 4 + 1] = rand();
      bfOrbit[i * 4 + 2] = 0.25;
      bfOrbit[i * 4 + 3] = isAzure ? 0.85 + rand() * 0.42 : 0.92 + rand() * 0.46;

      bfStream[i * 4] = 165 + rand() * 70;
      bfStream[i * 4 + 1] = 25 + rand() * 22;
      bfStream[i * 4 + 2] = (rand() - 0.5) * 13.0;
      bfStream[i * 4 + 3] = 1.0;
    } else if (i < 168) {
      const localIdx = i - 124;
      const isAzure = localIdx < 24;
      bfKind[i] = isAzure ? 0.0 : 1.0;

      if (localIdx >= 32) {
        // 12 local flyers over the East-Southeast lupine-meadow island (38, 22)
        bfFlight[i * 4] = 38.0 + (rand() - 0.5) * 7.5;
        bfFlight[i * 4 + 1] = 0.95 + rand() * 1.45;
        bfFlight[i * 4 + 2] = 22.0 + (rand() - 0.5) * 7.5;
        bfOrbit[i * 4] = 1.6 + rand() * 2.5;
        bfOrbit[i * 4 + 1] = 1.5 + rand() * 2.4;
        bfOrbit[i * 4 + 2] = 0.22 + rand() * 0.18;
        bfOrbit[i * 4 + 3] = 0.82 + rand() * 0.36;
      } else if (isAzure) {
        const anchorCoral =
          coralPositions.length > 0 && localIdx < 12
            ? coralPositions[localIdx % Math.min(coralPositions.length, 8)]
            : null;
        bfFlight[i * 4] = anchorCoral ? anchorCoral.x : (rand() - 0.5) * 20;
        bfFlight[i * 4 + 1] = anchorCoral ? anchorCoral.y + 0.65 + rand() * 0.85 : 0.85 + rand() * 1.35;
        bfFlight[i * 4 + 2] = anchorCoral ? anchorCoral.z : (rand() - 0.5) * 16;
        bfOrbit[i * 4] = 1.4 + rand() * 2.4;
        bfOrbit[i * 4 + 1] = 1.4 + rand() * 2.4;
        bfOrbit[i * 4 + 2] = 0.24 + rand() * 0.20;
        bfOrbit[i * 4 + 3] = 0.72 + rand() * 0.34;
      } else {
        const inTideChannel = localIdx % 2 === 0;
        bfFlight[i * 4] = inTideChannel ? 10.5 + (rand() - 0.5) * 8.0 : -11.5 + (rand() - 0.5) * 12.0;
        bfFlight[i * 4 + 1] = 0.42 + rand() * 0.80;
        bfFlight[i * 4 + 2] = inTideChannel ? -6.5 + (rand() - 0.5) * 9.0 : -3.0 + (rand() - 0.5) * 12.0;
        bfOrbit[i * 4] = 1.8 + rand() * 2.8;
        bfOrbit[i * 4 + 1] = 1.6 + rand() * 2.8;
        bfOrbit[i * 4 + 2] = 0.20 + rand() * 0.16;
        bfOrbit[i * 4 + 3] = 0.76 + rand() * 0.32;
      }
      bfFlight[i * 4 + 3] = rand() * Math.PI * 2;
      bfStream[i * 4] = 0;
      bfStream[i * 4 + 1] = 0;
      bfStream[i * 4 + 2] = 0;
      bfStream[i * 4 + 3] = 0.0;
    } else {
      // Grand perimeter orbital rings
      let rem = i - 168;
      let ring = grandRings[0];
      for (let rIdx = 0; rIdx < grandRings.length; rIdx++) {
        if (rem < grandRings[rIdx].count) {
          ring = grandRings[rIdx];
          break;
        }
        rem -= grandRings[rIdx].count;
      }
      bfKind[i] = rand() < ring.azureRatio ? 0.0 : 1.0;

      const signFlip = ring === grandRings[0] && rem % 3 === 0 ? -1.0 : 1.0;
      const spd = (ring.speedMin + rand() * (ring.speedMax - ring.speedMin)) * signFlip;

      bfFlight[i * 4] = ring.cx;
      bfFlight[i * 4 + 1] = ring.cy + (rand() - 0.5) * 3.0;
      bfFlight[i * 4 + 2] = ring.cz;
      bfFlight[i * 4 + 3] = (rem / ring.count) * Math.PI * 2 + (rand() - 0.5) * 0.35;

      bfOrbit[i * 4] = ring.rxMin + rand() * (ring.rxMax - ring.rxMin);
      bfOrbit[i * 4 + 1] = ring.rzMin + rand() * (ring.rzMax - ring.rzMin);
      bfOrbit[i * 4 + 2] = spd;
      bfOrbit[i * 4 + 3] = ring.scaleMin + rand() * (ring.scaleMax - ring.scaleMin);

      bfStream[i * 4] = ring.vertMin + rand() * (ring.vertMax - ring.vertMin);
      bfStream[i * 4 + 1] = ring.weaveMin + rand() * (ring.weaveMax - ring.weaveMin);
      bfStream[i * 4 + 2] = ring.tilt + (rand() - 0.5) * 0.05;
      bfStream[i * 4 + 3] = 2.0;
    }
  }

  bfGeo.setAttribute('aFlight', new THREE.InstancedBufferAttribute(bfFlight, 4));
  bfGeo.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(bfOrbit, 4));
  bfGeo.setAttribute('aStream', new THREE.InstancedBufferAttribute(bfStream, 4));
  bfGeo.setAttribute('aKind', new THREE.InstancedBufferAttribute(bfKind, 1));

  const bfMat = new THREE.ShaderMaterial({
    vertexShader: BUTTERFLY_VERTEX_SHADER,
    fragmentShader: BUTTERFLY_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: new THREE.Vector3() },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const bfMesh = new THREE.Mesh(bfGeo, bfMat);
  bfMesh.frustumCulled = false;
  group.add(bfMesh);

  // 1400 delicate pinpoint micro-stardust motes
  const moteCount = 1400;
  const motePos = new Float32Array(moteCount * 3);
  const moteSize = new Float32Array(moteCount);
  const motePhase = new Float32Array(moteCount);
  const moteWarmth = new Float32Array(moteCount);

  for (let i = 0; i < moteCount; i++) {
    const r = Math.pow(rand(), 0.72) * 30.0;
    const ang = rand() * Math.PI * 2;
    const x = Math.cos(ang) * r;
    const z = Math.sin(ang) * r;
    motePos[i * 3] = x;
    motePos[i * 3 + 1] = 0.12 + rand() * 3.2;
    motePos[i * 3 + 2] = z;

    moteSize[i] = 1.4 + rand() * 2.2;
    motePhase[i] = rand() * Math.PI * 2;

    const sunDot = (x * SUN_DIR.x + z * SUN_DIR.z) / Math.max(r, 1.0);
    moteWarmth[i] = sunDot > 0.25 && rand() > 0.45 ? 0.85 : 0.1;
  }

  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  moteGeo.setAttribute('aSize', new THREE.BufferAttribute(moteSize, 1));
  moteGeo.setAttribute('aPhase', new THREE.BufferAttribute(motePhase, 1));
  moteGeo.setAttribute('aWarmth', new THREE.BufferAttribute(moteWarmth, 1));

  const moteMat = new THREE.ShaderMaterial({
    vertexShader: MOTES_VERTEX_SHADER,
    fragmentShader: MOTES_FRAGMENT_SHADER,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const motePoints = new THREE.Points(moteGeo, moteMat);
  motePoints.frustumCulled = false;
  group.add(motePoints);

  // 40 soft drifting low-altitude lagoon & satellite islet mist veils
  const mistCount = 40;
  const mistGeo = new THREE.PlaneGeometry(7.2, 7.2);
  mistGeo.rotateX(-Math.PI / 2);
  const mistMat = new THREE.ShaderMaterial({
    vertexShader: MIST_VERTEX_SHADER,
    fragmentShader: MIST_FRAGMENT_SHADER,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mistMesh = new THREE.InstancedMesh(mistGeo, mistMat, mistCount);
  mistMesh.frustumCulled = false;

  const mistSeeds = new Float32Array(mistCount);
  const mistWarmths = new Float32Array(mistCount);
  const dummy = new THREE.Object3D();
  const mistZones: Array<[number, number, number]> = [
    [12.0, 5.2, 7.5],
    [-13.8, -9.8, 8.0],
    [-13.2, 5.5, 6.5],
    [-1.5, 1.5, 11.0],
    [26.0, -36.0, 6.8],
    [-30.0, -48.0, 8.2],
    [38.0, 22.0, 6.5],
    [-34.0, 28.0, 7.0],
    [14.0, 48.0, 6.5],
  ];
  for (let i = 0; i < mistCount; i++) {
    const zInfo = mistZones[i % mistZones.length];
    const ang = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * zInfo[2];
    const mx = zInfo[0] + Math.cos(ang) * rad;
    const mz = zInfo[1] + Math.sin(ang) * rad;
    dummy.position.set(mx, 0.22 + rand() * 0.72, mz);
    dummy.rotation.set((rand() - 0.5) * 0.16, rand() * Math.PI * 2, (rand() - 0.5) * 0.16);
    const s = 0.75 + rand() * 0.85;
    dummy.scale.set(s * 1.2, 1, s);
    dummy.updateMatrix();
    mistMesh.setMatrixAt(i, dummy.matrix);
    mistSeeds[i] = rand();
    const sunAlign = ((mx * SUN_DIR.x + mz * SUN_DIR.z) / Math.max(Math.hypot(mx, mz), 1.0)) * 0.5 + 0.5;
    mistWarmths[i] = sunAlign * 0.55;
  }
  mistGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(mistSeeds, 1));
  mistGeo.setAttribute('aWarmth', new THREE.InstancedBufferAttribute(mistWarmths, 1));
  mistMesh.instanceMatrix.needsUpdate = true;
  group.add(mistMesh);

  // 168 rising bioluminescent light-filaments above coral groves, satellite islets & glow spots
  const filCount = 168;
  const filGeo = new THREE.BufferGeometry();
  const filPositions = new Float32Array([
    -0.012, 0, 0,  0.012, 0, 0,  0.012, 0.42, 0,  -0.012, 0.42, 0,
     0, 0, -0.012, 0, 0, 0.012,  0, 0.42, 0.012,  0, 0.42, -0.012,
  ]);
  const filUvs = new Float32Array([
    0, 0,  1, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,  0, 1,
  ]);
  filGeo.setAttribute('position', new THREE.BufferAttribute(filPositions, 3));
  filGeo.setAttribute('uv', new THREE.BufferAttribute(filUvs, 2));
  filGeo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);

  const filMat = new THREE.ShaderMaterial({
    vertexShader: FILAMENT_VERTEX_SHADER,
    fragmentShader: FILAMENT_FRAGMENT_SHADER,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const filMesh = new THREE.InstancedMesh(filGeo, filMat, filCount);
  filMesh.frustumCulled = false;

  const filPhases = new Float32Array(filCount);
  const filSpeeds = new Float32Array(filCount);
  for (let i = 0; i < filCount; i++) {
    const anchor =
      i >= 120 && coralPositions.length > 0
        ? coralPositions[(i * 7) % coralPositions.length]
        : i % 2 === 0 && coralPositions.length > 0
          ? coralPositions[i % coralPositions.length]
          : BIOLUM_GLOW_SPOTS[i % BIOLUM_GLOW_SPOTS.length];
    const ang = rand() * Math.PI * 2;
    const rad = rand() * 2.2;
    dummy.position.set(
      anchor.x + Math.cos(ang) * rad,
      Math.max(0.05, anchor.y) + rand() * 0.4,
      anchor.z + Math.sin(ang) * rad
    );
    dummy.rotation.set(0, rand() * Math.PI, 0);
    const s = 0.75 + rand() * 0.9;
    dummy.scale.set(s, s * (0.85 + rand() * 0.65), s);
    dummy.updateMatrix();
    filMesh.setMatrixAt(i, dummy.matrix);
    filPhases[i] = rand();
    filSpeeds[i] = 0.07 + rand() * 0.08;
  }
  filGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(filPhases, 1));
  filGeo.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(filSpeeds, 1));
  filMesh.instanceMatrix.needsUpdate = true;
  group.add(filMesh);

  scene.add(group);

  return {
    group,
    update(time: number, camera: THREE.Camera) {
      petalMat.uniforms.uTime.value = time;
      petalMat.uniforms.uCameraPos.value.copy(camera.position);
      bfMat.uniforms.uTime.value = time;
      bfMat.uniforms.uCameraPos.value.copy(camera.position);
      moteMat.uniforms.uTime.value = time;
      mistMat.uniforms.uTime.value = time;
      filMat.uniforms.uTime.value = time;
    },
    dispose() {
      petalBaseGeo.dispose();
      petalGeo.dispose();
      petalMat.dispose();
      bfBaseGeo.dispose();
      bfGeo.dispose();
      bfMat.dispose();
      moteGeo.dispose();
      moteMat.dispose();
      mistGeo.dispose();
      mistMat.dispose();
      filGeo.dispose();
      filMat.dispose();
    },
  };
}
