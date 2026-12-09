import * as THREE from 'three';
import { SUN_DIR, seededRandom } from './config';

/**
 * Shared GLSL snippet computing the exact directional horizon haze color in linear space
 * so ocean water, ruined skyscrapers, and sky dome blend seamlessly with zero visible seam.
 */
export const SKY_HORIZON_GLSL = /* glsl */ `
vec3 computeHorizonColor(vec3 dirXZ, vec3 sunDir) {
  vec2 d = normalize(dirXZ.xz + vec2(1e-5));
  vec2 s = normalize(sunDir.xz + vec2(1e-5));
  float sunAlign = clamp(dot(d, s) * 0.5 + 0.5, 0.0, 1.0);

  vec3 nightHorizon = vec3(0.010, 0.015, 0.052);
  vec3 mauveHorizon = vec3(0.085, 0.062, 0.165);
  vec3 apricotHorizon = vec3(0.56, 0.28, 0.24);
  vec3 sunHorizonGlow = vec3(0.88, 0.50, 0.32);

  vec3 col = mix(nightHorizon, mauveHorizon, smoothstep(0.22, 0.66, sunAlign));
  col = mix(col, apricotHorizon, smoothstep(0.64, 0.94, sunAlign));
  float sg = smoothstep(0.88, 1.0, sunAlign);
  col = mix(col, sunHorizonGlow, (sg * sg) * 0.65);
  return col;
}
`;

export interface SkySystem {
  group: THREE.Group;
  update: (time: number, camera?: THREE.Camera) => void;
  dispose: () => void;
}

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDir;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldDir = position;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;
uniform vec3 uSunDir;

varying vec3 vWorldDir;

${SKY_HORIZON_GLSL}

float hash31(vec3 p) {
  p = fract(p * vec3(443.897, 441.423, 437.195));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 6; i++) {
    v += a * noise2(p);
    p = rot * p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

// Isotropic 3D value noise & 4-octave FBM for singularity-free upper sky & Milky Way
float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);

  float n000 = hash31(i);
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);

  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise3(p);
    p = p.yzx * 2.04 + vec3(3.1, 5.7, 1.9);
    a *= 0.5;
  }
  return v;
}

// Painterly volumetric V-plume cloud density with sharp ridged cumulus tuft definition
float sampleCloudPlume(vec2 sunPlane, float elevPos, float sunAlign) {
  if (elevPos <= 0.015 || elevPos >= 0.44) return 0.0;
  float absX = abs(sunPlane.x);
  float radialDist = length(vec2(sunPlane.x, max(sunPlane.y + 0.015, 0.0)));
  float fanAngle = atan(max(sunPlane.y + 0.03, 0.0), absX + 0.055);

  vec2 plumeUV = vec2(
    (sunPlane.x >= 0.0 ? 1.0 : -1.0) * (fanAngle * 2.5 + radialDist * 1.1),
    radialDist * 3.35 - fanAngle * 0.90
  );
  plumeUV += vec2(uTime * 0.0025, -uTime * 0.002);

  float base = fbm(plumeUV * 1.40 + vec2(3.4, -1.2));
  float detail = fbm(plumeUV * 3.4 - vec2(base * 0.95, uTime * 0.0035));
  float ridged = 1.0 - abs(detail * 2.0 - 1.0);
  float billow = base * 0.64 + detail * 0.22 + ridged * 0.18;

  // Crisp V-parting channel around central sun pillar, leaving upper sapphire sky open for aurora & stars
  float vParting = smoothstep(0.018, 0.145, absX + max(sunPlane.y, 0.0) * 0.14);
  float elevEnv = smoothstep(0.015, 0.085, elevPos) * (1.0 - smoothstep(0.20, 0.44, elevPos));
  float hemiEnv = smoothstep(0.36, 0.88, sunAlign);

  float rawDensity = smoothstep(0.50, 0.76, billow);
  return rawDensity * elevEnv * (0.06 + 0.94 * hemiEnv) * (0.18 + 0.82 * vParting);
}

float starLayer(vec3 dir, float scale, float density) {
  vec3 p = dir * scale;
  vec3 id = floor(p);
  vec3 f = fract(p) - 0.5;
  float r = hash31(id);
  if (r < density) return 0.0;
  vec3 offset = (vec3(hash31(id + 1.3), hash31(id + 2.7), hash31(id + 4.1)) - 0.5) * 0.62;
  float d = length(f - offset);
  float size = mix(0.075, 0.165, fract(r * 37.3));
  float core = smoothstep(size, 0.0, d);
  float halo = exp(-(d * d) * 65.0) * 0.45 * smoothstep(size * 1.8, 0.0, d);
  float twinkle = 0.72 + 0.28 * sin(uTime * (1.2 + fract(r * 19.1) * 2.8) + r * 62.8);
  return (core * core * 1.45 + halo) * twinkle;
}

void main() {
  vec3 dir = normalize(vWorldDir);
  float elev = clamp(dir.y, -0.25, 1.0);
  vec3 zenithNight = vec3(0.004, 0.007, 0.032);
  vec3 horizonCol = computeHorizonColor(dir, uSunDir);
  if (elev < 0.0) {
    gl_FragColor = vec4(mix(horizonCol, zenithNight, clamp(-elev * 3.0, 0.0, 1.0)), 1.0);
    return;
  }
  float elevPos = elev;

  // Singularity-free horizontal azimuth weight: smooth collapse to radial symmetry at zenith
  float horizLen = length(dir.xz);
  vec2 dXZ = horizLen > 1e-4 ? dir.xz / horizLen : vec2(0.0, 1.0);
  vec2 sXZ = normalize(uSunDir.xz + vec2(1e-5));
  float azBlend = smoothstep(0.0, 0.45, horizLen);
  float sunAlign = mix(0.5, clamp(dot(dXZ, sXZ) * 0.5 + 0.5, 0.0, 1.0), azBlend);
  vec3 sunDirN = normalize(uSunDir);
  float sunDot = max(dot(dir, sunDirN), 0.0);

  // Continuous 3-stage twilight-to-zenith gradient with uniform deep sapphire zenith apex
  vec3 zenithApex = vec3(0.0025, 0.0055, 0.026);
  vec3 zenithSunHemi = vec3(0.014, 0.022, 0.078);
  vec3 midNight = vec3(0.009, 0.014, 0.054);
  vec3 midMauve = vec3(0.088, 0.056, 0.165);
  vec3 midApricot = vec3(0.32, 0.145, 0.21);

  vec3 zenithMid = mix(zenithNight, zenithSunHemi, smoothstep(0.28, 0.96, sunAlign));
  vec3 midCol = mix(midNight, midMauve, smoothstep(0.25, 0.72, sunAlign));
  midCol = mix(midCol, midApricot, smoothstep(0.74, 0.98, sunAlign) * 0.58);

  vec3 skyCol = mix(horizonCol, midCol, smoothstep(0.0, 0.16, elevPos));
  skyCol = mix(skyCol, zenithMid, smoothstep(0.10, 0.42, elevPos));
  skyCol = mix(skyCol, zenithApex, smoothstep(0.36, 0.95, elevPos));

  // Soft ambient aurora wash & singularity-free overhead gossamer canopy
  float auroraBg = smoothstep(0.18, 0.48, elevPos) * (1.0 - smoothstep(0.58, 0.96, elevPos));
  float auroraAz = mix(0.38, smoothstep(0.78, 0.12, sunAlign), azBlend);
  skyCol += vec3(0.011, 0.026, 0.082) * auroraBg * auroraAz;

  // Tangent plane around low sun for razor-sharp vertical light pillar & V-plume clouds
  vec3 sunRight = normalize(cross(vec3(0.0, 1.0, 0.0), sunDirN));
  vec3 sunUp = cross(sunDirN, sunRight);
  vec2 sunPlane = vec2(dot(dir, sunRight), dot(dir, sunUp));

  // Tight controlled horizon sun core + delicate anamorphic horizontal lens streak (zero huge white blob)
  float safeSunDot = max(sunDot, 1e-4);
  float sunCore = smoothstep(0.99982, 0.99997, sunDot);
  float sunInnerHalo = pow(safeSunDot, 1300.0);
  float sunOuterHalo = pow(safeSunDot, 85.0);
  float sunWideGlow = pow(safeSunDot, 14.0);
  float horizStreak = exp(-abs(sunPlane.y) * 185.0) * exp(-abs(sunPlane.x) * 6.0) * smoothstep(0.94, 1.0, sunDot);

  // Iconic crisp vertical rose-gold-to-violet light pillar fading smoothly before reaching zenith
  float pillarCore = exp(-abs(sunPlane.x) * 64.0);
  float pillarVeil = exp(-abs(sunPlane.x) * 16.0);
  float pillarHeightEnv = smoothstep(-0.015, 0.035, sunPlane.y) * exp(-max(sunPlane.y, 0.0) * 2.15) * (1.0 - smoothstep(0.42, 0.78, elevPos));
  vec3 pillarCol = mix(vec3(1.95, 1.42, 0.92), vec3(1.25, 0.44, 0.72), smoothstep(0.06, 0.24, sunPlane.y));
  pillarCol = mix(pillarCol, vec3(0.42, 0.24, 0.96), smoothstep(0.28, 0.68, sunPlane.y));
  float forwardMask = smoothstep(0.04, 0.44, dot(dir, sunDirN));
  float pillarIntensity = (pillarCore * 0.92 + pillarVeil * 0.28) * pillarHeightEnv * forwardMask;

  skyCol += vec3(0.62, 0.30, 0.22) * sunWideGlow * 0.10;
  skyCol += vec3(0.95, 0.54, 0.34) * sunOuterHalo * 0.20;
  skyCol += vec3(1.65, 1.22, 0.86) * sunInnerHalo * 0.65;
  skyCol += vec3(2.80, 2.35, 1.85) * sunCore;
  skyCol += vec3(1.55, 1.05, 0.68) * horizStreak * 0.65;
  skyCol += pillarCol * pillarIntensity * 0.62;

  // Delicate diagonal crepuscular horizon sun shafts fanning upward through the V-parting gap
  if (forwardMask > 0.001 && elevPos < 0.36 && sunPlane.y > 0.01) {
    float rayAngle = atan(sunPlane.x, max(sunPlane.y + 0.04, 0.02));
    float rayNoise = noise2(vec2(rayAngle * 7.5 + uTime * 0.015, 1.7)) * 0.58 +
                     noise2(vec2(rayAngle * 16.0 - uTime * 0.02, 4.3)) * 0.42;
    float crepMask = smoothstep(0.45, 0.92, rayNoise) * exp(-abs(sunPlane.x) * 3.8) *
                     smoothstep(0.01, 0.06, sunPlane.y) * (1.0 - smoothstep(0.18, 0.36, elevPos)) * forwardMask;
    skyCol += mix(vec3(1.05, 0.64, 0.44), vec3(0.72, 0.46, 0.84), smoothstep(0.06, 0.28, elevPos)) * crepMask * 0.14;
  }

  // Volumetric V-plume clouds with 3-step optical-depth light marching toward sun
  float cloudDensity = sampleCloudPlume(sunPlane, elevPos, sunAlign);
  if (cloudDensity > 0.002) {
    vec2 toSunDir = normalize(-sunPlane + vec2(0.0, -0.008));
    float s1 = sampleCloudPlume(sunPlane + toSunDir * 0.016, elevPos, sunAlign);
    float s2 = sampleCloudPlume(sunPlane + toSunDir * 0.038, elevPos, sunAlign);
    float s3 = sampleCloudPlume(sunPlane + toSunDir * 0.072, elevPos, sunAlign);
    float shadowAccum = s1 * 0.45 + s2 * 0.35 + s3 * 0.20;
    float lightTransmit = exp(-shadowAccum * 2.8);

    // Henyey-Greenstein forward scattering lobe near sun direction
    float g = 0.64;
    float hg = (1.0 - g * g) / (4.0 * 3.14159 * pow(max(1.0 + g * g - 2.0 * g * sunDot, 0.05), 1.5));
    float forwardScatter = clamp(hg * 0.32, 0.0, 1.25);

    vec3 cloudDeep = mix(vec3(0.018, 0.028, 0.088), vec3(0.095, 0.072, 0.185), smoothstep(0.42, 0.90, sunAlign));
    vec3 cloudNight = vec3(0.052, 0.082, 0.195);
    vec3 cloudFlank = vec3(0.42, 0.22, 0.30);
    vec3 cloudCoral = vec3(0.84, 0.42, 0.32);
    vec3 cloudSilverRim = vec3(1.12, 0.68, 0.44);

    vec3 cloudWarm = mix(cloudFlank, cloudCoral, smoothstep(0.56, 0.94, sunAlign));
    vec3 cloudLit = mix(cloudNight, cloudWarm, smoothstep(0.42, 0.88, sunAlign));
    float sunDot5 = pow(safeSunDot, 5.0);
    cloudLit = mix(cloudLit, cloudSilverRim, clamp(forwardScatter * 0.65 + sunDot5 * 0.5, 0.0, 1.0));

    vec3 cloudCol = mix(cloudDeep, cloudLit, clamp(lightTransmit * 0.96, 0.0, 1.0));

    // Crisp illuminated silver-gold lining along thin cloud edges facing the sun
    float edgeMask = smoothstep(0.03, 0.36, cloudDensity) * (1.0 - smoothstep(0.36, 0.88, cloudDensity));
    float backlitCrest = max(0.0, cloudDensity - s1 * 0.92);
    cloudCol += cloudSilverRim * (edgeMask * 0.55 + backlitCrest * 1.15) * (0.28 + 0.72 * pow(max(sunAlign, 1e-4), 2.2));

    skyCol = mix(skyCol, cloudCol, clamp(cloudDensity * 0.94, 0.0, 0.95));
    // Upper sun pillar cleanly pierces the central V-parting gap in front of thin clouds
    skyCol += pillarCol * pillarIntensity * 0.55;
  } else {
    skyCol += pillarCol * pillarIntensity * 0.38;
  }

  // Pure 3D singularity-free Milky Way & cosmic stardust ribbon (zero polar vortex/seam)
  float starVis = (1.0 - clamp(cloudDensity * 1.6, 0.0, 1.0)) * (1.0 - pow(safeSunDot, 4.0) * 0.92);
  vec3 galacticPole = normalize(vec3(0.56, 0.28, -0.78));
  float galLat = dot(dir, galacticPole);
  float bandCore = exp(-(galLat * galLat) * 14.0);
  float bandHalo = exp(-(galLat * galLat) * 3.2);
  if (elevPos > 0.08 && starVis > 0.002 && bandHalo > 0.002) {
    float dustDetail = fbm3(dir * 5.2 + vec3(4.2, -1.8, 2.7));
    float dustFine = fbm3(dir * 12.5 - vec3(1.5, 3.3, -2.1));
    float dustRift = 0.0;
    if (bandCore > 0.001) {
      dustRift = smoothstep(0.36, 0.68, fbm3(dir * 8.4 + vec3(-2.1, 1.9, 4.4))) * exp(-(galLat * galLat) * 32.0);
    }
    float milkyDensity = (bandCore * (0.40 + 0.60 * dustDetail) + bandHalo * dustFine * 0.26) * (1.0 - dustRift * 0.62);
    float milkyBand = milkyDensity * smoothstep(0.08, 0.32, elevPos) * starVis;
    vec3 milkyCol = mix(vec3(0.018, 0.032, 0.098), vec3(0.052, 0.042, 0.145), dustDetail);
    milkyCol = mix(milkyCol, vec3(0.036, 0.078, 0.155), dustFine * 0.46);
    skyCol += milkyCol * milkyBand * 0.56;
  }

  // Singularity-free perspective UV overhead for delicate gossamer cirrus wisps & zenith aurora veil
  vec2 overheadUV = dir.xz / (elevPos + 0.32);
  float overheadMask = smoothstep(0.18, 0.56, elevPos) * starVis;

  if (overheadMask > 0.001) {
    float cirrusBase = fbm(overheadUV * 1.45 + vec2(uTime * 0.003, -uTime * 0.002));
    float cirrusDetail = fbm(overheadUV * 3.8 - vec2(cirrusBase * 0.9, uTime * 0.004));
    float cirrusWisp = smoothstep(0.56, 0.84, cirrusBase * 0.58 + cirrusDetail * 0.42) * overheadMask * (0.35 + 0.65 * smoothstep(0.25, 0.85, sunAlign));
    vec3 cirrusCol = mix(vec3(0.024, 0.032, 0.095), vec3(0.16, 0.10, 0.20), smoothstep(0.45, 0.95, sunAlign));
    skyCol = mix(skyCol, cirrusCol, clamp(cirrusWisp * 0.12, 0.0, 0.12));
  }

  // Overhead gossamer aurora canopy merging surrounding vertical curtains softly across the zenith
  if (elevPos > 0.26) {
    float overheadAuroraFold = fbm(overheadUV * 0.95 + vec2(-uTime * 0.007, uTime * 0.005));
    float overheadAuroraFine = fbm(overheadUV * 2.4 - vec2(overheadAuroraFold * 1.2, uTime * 0.009));
    float zenithAurora = smoothstep(0.26, 0.68, elevPos) *
                         smoothstep(0.44, 0.82, overheadAuroraFold * 0.62 + overheadAuroraFine * 0.38) *
                         (1.0 - pow(safeSunDot, 3.0) * 0.85);
    vec3 zenithAuroraCol = mix(vec3(0.022, 0.072, 0.145), vec3(0.042, 0.038, 0.140), overheadAuroraFine);
    skyCol += zenithAuroraCol * zenithAurora * 0.34;
  }

  // Crisp multi-magnitude natural starfield across deep sapphire sky & Milky Way
  float starFade = smoothstep(0.08, 0.26, elevPos);
  if (starFade * starVis > 0.001) {
    float s1 = starLayer(dir, 145.0, 0.968) * 1.35;
    float s2 = starLayer(dir + vec3(0.37, 0.11, -0.23), 245.0, 0.980) * 0.95;
    float s3 = starLayer(dir + vec3(-0.19, 0.41, 0.17), 92.0, 0.988) * 1.65;
    float s4 = starLayer(dir + vec3(0.23, -0.31, 0.41), 330.0, 0.962) * (0.42 + 0.65 * bandCore);
    float tempRand = hash31(floor(dir * 145.0));
    vec3 starTint = mix(vec3(0.58, 0.82, 1.28), vec3(1.08, 0.98, 0.92), smoothstep(0.20, 0.78, tempRand));
    starTint = mix(starTint, vec3(1.16, 0.88, 0.68), smoothstep(0.84, 1.0, tempRand) * 0.7);
    skyCol += starTint * (s1 + s2 + s3 + s4) * starFade * starVis;
  }

  gl_FragColor = vec4(skyCol, 1.0);
}
`;

const AURORA_VERTEX_SHADER = /* glsl */ `
attribute float aSeed;
attribute float aIntensity;

varying vec2 vUv;
varying vec3 vWorldPos;
varying float vSeed;
varying float vIntensity;

void main() {
  vUv = uv;
  vSeed = aSeed;
  vIntensity = aIntensity;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const AURORA_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;

varying vec2 vUv;
varying vec3 vWorldPos;
varying float vSeed;
varying float vIntensity;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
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
  float x = vUv.x;
  float y = vUv.y;

  // Flowing undulating silky aurora drapery instead of rigid broken vertical bars
  float drift = uTime * 0.036;
  float undulation = 0.032 * sin(x * 14.0 + vSeed * 1.4 + drift * 2.0) + 0.018 * cos(x * 31.0 - drift * 1.6) + 0.012 * sin(x * 6.0 - drift * 0.9 + vSeed);
  float yr = clamp(y - undulation, 0.0, 1.0);

  float ray1 = noise(vec2(x * 48.0 + vSeed + drift * 1.3, yr * 0.55 - drift * 0.25));
  float ray2 = noise(vec2(x * 115.0 - vSeed * 2.3 - drift * 1.7, yr * 0.95 + drift * 0.18));
  float fineFilaments = 0.5 + 0.5 * sin(x * 190.0 + ray1 * 6.0 + drift * 2.8);
  float curtainFold = noise(vec2(x * 6.5 + vSeed * 0.8 + drift * 0.28, yr * 0.5));

  float rayFactor = 0.52 + 0.48 * pow(max(ray1 * 0.52 + ray2 * 0.30 + fineFilaments * 0.18, 1e-4), 1.45);
  float curtainBody = 0.42 + 0.58 * curtainFold;
  float striations = rayFactor * curtainBody;

  float bottomFade = smoothstep(0.0, 0.12, yr);
  float topFade = pow(max(1.0 - smoothstep(0.10, 0.96, yr), 1e-4), 1.85);
  float endFade = smoothstep(0.0, 0.18, x) * smoothstep(1.0, 0.82, x);

  float alpha = striations * bottomFade * topFade * endFade * vIntensity * 0.85;

  // Ice-cyan luminous lower hem rising into sapphire-blue and royal violet crest
  vec3 colHem = vec3(0.28, 0.82, 1.02);
  vec3 colMid = vec3(0.22, 0.46, 1.05);
  vec3 colTop = vec3(0.26, 0.18, 0.74);
  vec3 col = mix(colHem, colMid, smoothstep(0.04, 0.36, yr));
  col = mix(col, colTop, smoothstep(0.36, 0.90, yr));

  float brightHem = exp(-abs(yr - 0.08) * 24.0) * (0.45 + 0.85 * ray2);
  col += vec3(0.42, 0.86, 1.32) * brightHem * 0.92;

  gl_FragColor = vec4(col * alpha, alpha);
}
`;

const CONSTELLATION_POINT_VERT = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute float aNode;

uniform float uTime;

varying float vAlpha;
varying float vNode;

void main() {
  vNode = aNode;
  float twinkle = 0.72 + 0.28 * sin(uTime * (1.4 + aNode * 1.1) + aPhase);
  vAlpha = twinkle;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * (980.0 / max(-mvPos.z, 1.0)) * (0.88 + 0.18 * twinkle);
  gl_Position = projectionMatrix * mvPos;
}
`;

const CONSTELLATION_POINT_FRAG = /* glsl */ `
precision highp float;

varying float vAlpha;
varying float vNode;

void main() {
  vec2 p = gl_PointCoord - 0.5;
  float d = length(p);
  if (d > 0.5) discard;

  float core = smoothstep(0.20, 0.0, d);
  float halo = exp(-d * 8.5);
  float crossSpike = (exp(-abs(p.x) * 28.0) * exp(-abs(p.y) * 5.0) + exp(-abs(p.y) * 28.0) * exp(-abs(p.x) * 5.0)) * vNode;

  vec3 baseCol = mix(vec3(0.36, 0.60, 1.08), vec3(0.75, 0.90, 1.30), vNode);
  float alpha = (core * 0.92 + halo * 0.45 + crossSpike * 0.65) * vAlpha;
  gl_FragColor = vec4(baseCol * (1.0 + vNode * 0.45), alpha);
}
`;

const METEOR_VERTEX_SHADER = /* glsl */ `
attribute float aPeriod;
attribute float aPhase;
attribute float aWarmth;
attribute vec3 aTravel;

uniform float uTime;

varying vec2 vUv;
varying float vAlpha;
varying float vWarmth;

void main() {
  vUv = uv;
  vWarmth = aWarmth;

  float cycleT = mod(uTime + aPhase, aPeriod);
  float duration = 1.05;
  float progress = cycleT / duration;
  float isVisible = step(cycleT, duration);

  vec3 pos = position + aTravel * clamp(progress, 0.0, 1.0);
  vAlpha = isVisible * smoothstep(0.0, 0.16, progress) * (1.0 - smoothstep(0.55, 1.0, progress));

  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

const METEOR_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec2 vUv;
varying float vAlpha;
varying float vWarmth;

void main() {
  if (vAlpha <= 0.004) discard;
  float across = abs(vUv.y - 0.5) * 2.0;
  float coreWidth = exp(-(across * across) * 14.0);
  float headFactor = smoothstep(0.0, 0.96, vUv.x);
  float headTip = exp(-pow(max(1.0 - vUv.x, 1e-4), 1.4) * 18.0);
  float intensity = (coreWidth * headFactor * headFactor * 0.9 + headTip * coreWidth * 1.1) * vAlpha;

  vec3 coolStreak = vec3(0.52, 0.84, 1.55);
  vec3 warmStreak = vec3(1.45, 0.98, 0.72);
  vec3 col = mix(coolStreak, warmStreak, vWarmth);
  col = mix(col, vec3(1.65, 1.72, 1.85), headTip * 0.65);

  gl_FragColor = vec4(col * intensity, intensity);
}
`;

function createShootingStars(): {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
} {
  const rand = seededRandom(7741);
  const count = 8;
  const positions: number[] = [];
  const uvs: number[] = [];
  const periods: number[] = [];
  const phases: number[] = [];
  const warmths: number[] = [];
  const travels: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    // Place primarily across upper sky dome
    const az = -Math.PI + rand() * Math.PI * 2;
    const elev = 0.36 + rand() * 0.62;
    const radius = 820;
    const dir = new THREE.Vector3(
      Math.cos(elev) * Math.cos(az),
      Math.sin(elev),
      Math.cos(elev) * Math.sin(az)
    ).normalize();
    const origin = dir.clone().multiplyScalar(radius);

    const tangentH = new THREE.Vector3(-Math.sin(az), 0, Math.cos(az)).normalize();
    const tangentV = new THREE.Vector3().crossVectors(tangentH, dir).normalize();
    const slope = (rand() > 0.5 ? 1 : -1) * (0.45 + rand() * 0.55);
    const glideDir = tangentH
      .clone()
      .multiplyScalar(slope)
      .addScaledVector(tangentV, -0.58 - rand() * 0.32)
      .normalize();

    const sideDir = new THREE.Vector3().crossVectors(glideDir, dir).normalize();
    const streakLen = 58 + rand() * 38;
    const halfWidth = 0.95 + rand() * 0.45;
    const travelDist = 140 + rand() * 90;
    const period = 12 + rand() * 8;
    const phase = rand() * period;
    const warmth = rand() * 0.65;

    const tailCenter = origin.clone();
    const headCenter = origin.clone().addScaledVector(glideDir, streakLen);

    const vBase = i * 4;
    const corners = [
      tailCenter.clone().addScaledVector(sideDir, -halfWidth),
      tailCenter.clone().addScaledVector(sideDir, halfWidth),
      headCenter.clone().addScaledVector(sideDir, -halfWidth * 0.38),
      headCenter.clone().addScaledVector(sideDir, halfWidth * 0.38),
    ];
    const cornerUvs = [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
    ];

    for (let c = 0; c < 4; c++) {
      positions.push(corners[c].x, corners[c].y, corners[c].z);
      uvs.push(cornerUvs[c][0], cornerUvs[c][1]);
      periods.push(period);
      phases.push(phase);
      warmths.push(warmth);
      travels.push(
        glideDir.x * travelDist,
        glideDir.y * travelDist,
        glideDir.z * travelDist
      );
    }

    indices.push(vBase, vBase + 1, vBase + 2, vBase + 1, vBase + 3, vBase + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aPeriod', new THREE.Float32BufferAttribute(periods, 1));
  geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(phases, 1));
  geo.setAttribute('aWarmth', new THREE.Float32BufferAttribute(warmths, 1));
  geo.setAttribute('aTravel', new THREE.Float32BufferAttribute(travels, 3));
  geo.setIndex(indices);

  const material = new THREE.ShaderMaterial({
    vertexShader: METEOR_VERTEX_SHADER,
    fragmentShader: METEOR_FRAGMENT_SHADER,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  return { mesh, material };
}

interface AuroraRibbonSpec {
  arcStart: number;
  arcSpan: number;
  radius: number;
  baseY: number;
  height: number;
  seed: number;
  intensity: number;
}

function createMergedAuroras(specs: AuroraRibbonSpec[]): {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
} {
  const segsX = 128;
  const segsY = 18;
  const positions: number[] = [];
  const uvs: number[] = [];
  const seeds: number[] = [];
  const intensities: number[] = [];
  const indices: number[] = [];

  for (const spec of specs) {
    const baseVertex = positions.length / 3;
    for (let iy = 0; iy <= segsY; iy++) {
      const v = iy / segsY;
      for (let ix = 0; ix <= segsX; ix++) {
        const u = ix / segsX;
        const angle = spec.arcStart + u * spec.arcSpan;
        const wave =
          Math.sin(u * Math.PI * 3.4 + spec.seed) * 68 +
          Math.cos(u * Math.PI * 7.1 - spec.seed * 1.7) * 28;
        const r = spec.radius + wave - v * 38;
        const y = spec.baseY + v * spec.height + Math.sin(u * Math.PI * 2.6 + spec.seed) * 26;
        positions.push(Math.cos(angle) * r, y, Math.sin(angle) * r);
        uvs.push(u, v);
        seeds.push(spec.seed);
        intensities.push(spec.intensity);
      }
    }

    for (let iy = 0; iy < segsY; iy++) {
      for (let ix = 0; ix < segsX; ix++) {
        const a = baseVertex + iy * (segsX + 1) + ix;
        const b = a + 1;
        const c = a + (segsX + 1);
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1));
  geo.setAttribute('aIntensity', new THREE.Float32BufferAttribute(intensities, 1));
  geo.setIndex(indices);

  const mat = new THREE.ShaderMaterial({
    vertexShader: AURORA_VERTEX_SHADER,
    fragmentShader: AURORA_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;
  return { mesh, material: mat };
}

function createDendriticConstellations(): {
  group: THREE.Group;
  pointMat: THREE.ShaderMaterial;
  lineMat: THREE.LineBasicMaterial;
} {
  const group = new THREE.Group();
  const pointPositions: number[] = [];
  const pointSizes: number[] = [];
  const pointPhases: number[] = [];
  const pointNodes: number[] = [];
  const linePositions: number[] = [];

  const rand = seededRandom(1303);

  const treeSpecs = [
    { azimuth: 0.38, radius: 850, baseY: 36, height: 390 },
    { azimuth: 0.98, radius: 890, baseY: 48, height: 425 },
    { azimuth: 1.65, radius: 830, baseY: 32, height: 365 },
    { azimuth: 2.32, radius: 910, baseY: 52, height: 430 },
    { azimuth: 2.95, radius: 850, baseY: 44, height: 360 },
    { azimuth: -0.32, radius: 870, baseY: 54, height: 385 },
    { azimuth: -0.96, radius: 860, baseY: 85, height: 375 },
    { azimuth: -1.42, radius: 890, baseY: 160, height: 340 },
    { azimuth: -2.92, radius: 880, baseY: 95, height: 370 },
    { azimuth: -3.28, radius: 860, baseY: 42, height: 365 },
  ];

  const growBranch = (
    start: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    depth: number,
    tangent: THREE.Vector3
  ) => {
    const end = start.clone().addScaledVector(dir, length);
    linePositions.push(start.x, start.y, start.z, end.x, end.y, end.z);

    const beads = Math.max(4, Math.floor(length / 15));
    for (let i = 0; i <= beads; i++) {
      const t = i / beads;
      const p = new THREE.Vector3().lerpVectors(start, end, t);
      const isNode = i === 0 || i === beads;
      pointPositions.push(p.x, p.y, p.z);
      pointSizes.push(isNode ? (depth === 0 ? 5.2 : 3.8) : 1.7 + rand() * 0.9);
      pointPhases.push(rand() * Math.PI * 2);
      pointNodes.push(isNode ? 1.0 : 0.15);
    }

    if (depth >= 3) return;

    const children = depth === 0 ? 3 : 2;
    for (let c = 0; c < children; c++) {
      const side = c === 0 ? -1 : c === 1 ? 1 : (rand() - 0.5) * 0.6;
      const spreadAngle = (0.34 + rand() * 0.36) * side;
      const nextDir = dir
        .clone()
        .addScaledVector(tangent, Math.sin(spreadAngle) * 0.95)
        .add(new THREE.Vector3(0, 0.25 + rand() * 0.25, 0))
        .normalize();
      growBranch(
        end,
        nextDir,
        length * (0.58 + rand() * 0.16),
        depth + 1,
        tangent
      );
    }
  };

  for (const spec of treeSpecs) {
    const cx = Math.cos(spec.azimuth) * spec.radius;
    const cz = Math.sin(spec.azimuth) * spec.radius;
    const base = new THREE.Vector3(cx, spec.baseY, cz);
    const tangent = new THREE.Vector3(-Math.sin(spec.azimuth), 0, Math.cos(spec.azimuth));
    const trunkDir = new THREE.Vector3(
      tangent.x * (rand() - 0.5) * 0.24,
      1.0,
      tangent.z * (rand() - 0.5) * 0.24
    ).normalize();

    growBranch(base, trunkDir, spec.height * 0.42, 0, tangent);
  }

  const pointGeo = new THREE.BufferGeometry();
  pointGeo.setAttribute('position', new THREE.Float32BufferAttribute(pointPositions, 3));
  pointGeo.setAttribute('aSize', new THREE.Float32BufferAttribute(pointSizes, 1));
  pointGeo.setAttribute('aPhase', new THREE.Float32BufferAttribute(pointPhases, 1));
  pointGeo.setAttribute('aNode', new THREE.Float32BufferAttribute(pointNodes, 1));

  const pointMat = new THREE.ShaderMaterial({
    vertexShader: CONSTELLATION_POINT_VERT,
    fragmentShader: CONSTELLATION_POINT_FRAG,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(pointGeo, pointMat);
  points.frustumCulled = false;

  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
  const lineMat = new THREE.LineBasicMaterial({
    color: 0x6ba2ff,
    transparent: true,
    opacity: 0.13,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const lines = new THREE.LineSegments(lineGeo, lineMat);
  lines.frustumCulled = false;

  group.add(lines, points);
  return { group, pointMat, lineMat };
}

export function createSkySystem(scene: THREE.Scene): SkySystem {
  const group = new THREE.Group();
  group.name = 'SkySystem';

  const skyGeo = new THREE.IcosahedronGeometry(2100, 3);
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
    },
    side: THREE.BackSide,
    depthWrite: false,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  // Draw after opaque geometry writes depth so hardware Early-Z skips occluded sky pixels
  skyMesh.renderOrder = 100;
  group.add(skyMesh);

  const sunAz = Math.atan2(SUN_DIR.z, SUN_DIR.x);

  // 6 silky vertical-ray aurora curtains merged into 1 draw call
  const auroras = createMergedAuroras([
    { arcStart: -0.18, arcSpan: Math.PI * 1.15, radius: 620, baseY: 125, height: 310, seed: 1.3, intensity: 1.05 },
    { arcStart: 0.28, arcSpan: Math.PI * 0.95, radius: 560, baseY: 155, height: 290, seed: 4.7, intensity: 0.85 },
    { arcStart: -0.68, arcSpan: Math.PI * 0.75, radius: 680, baseY: 115, height: 260, seed: 8.2, intensity: 0.65 },
    { arcStart: sunAz - 0.62, arcSpan: 0.85, radius: 620, baseY: 185, height: 155, seed: 11.4, intensity: 1.05 },
    { arcStart: sunAz + 0.35, arcSpan: 0.88, radius: 680, baseY: 235, height: 215, seed: 15.1, intensity: 0.55 },
    { arcStart: 0.95, arcSpan: Math.PI * 0.88, radius: 720, baseY: 230, height: 320, seed: 19.3, intensity: 0.62 },
  ]);
  group.add(auroras.mesh);

  const constellations = createDendriticConstellations();
  constellations.group.renderOrder = -4;
  group.add(constellations.group);

  const shootingStars = createShootingStars();
  shootingStars.mesh.renderOrder = -3;
  group.add(shootingStars.mesh);

  scene.add(group);

  return {
    group,
    update(time: number, camera?: THREE.Camera) {
      if (camera) {
        group.position.set(camera.position.x, 0, camera.position.z);
      }
      skyMat.uniforms.uTime.value = time;
      auroras.material.uniforms.uTime.value = time;
      constellations.pointMat.uniforms.uTime.value = time;
      shootingStars.material.uniforms.uTime.value = time;
    },
    dispose() {
      skyGeo.dispose();
      skyMat.dispose();
      auroras.mesh.geometry.dispose();
      auroras.material.dispose();
      constellations.group.traverse((obj) => {
        if (obj instanceof THREE.Points || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
        }
      });
      constellations.pointMat.dispose();
      constellations.lineMat.dispose();
      shootingStars.mesh.geometry.dispose();
      shootingStars.material.dispose();
    },
  };
}
