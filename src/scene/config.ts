import * as THREE from 'three';

export const WATER_Y = 0.0;

/**
 * Low horizon sun direction in the -X / -Z quadrant, sitting right on the
 * crisp ocean horizon to cast the iconic vertical rose-gold-to-violet light pillar.
 */
export const SUN_DIR = new THREE.Vector3(-0.62, 0.036, -0.78).normalize();

export const PALETTE = {
  skyNight: 0x090d22,
  skyIndigo: 0x1a2048,
  skyMauve: 0x624d84,
  skyApricot: 0xf4b68c,
  sunCore: 0xfff8dc,
  auroraCyan: 0x63e6e2,
  auroraBlue: 0x74a6ff,
  auroraViolet: 0x8d7ae6,
  basaltDark: 0x171b24,
  basaltSlate: 0x293040,
  coralBase: 0x142c82,
  coralMid: 0x2a6bff,
  coralTip: 0x94dcff,
  amethystBase: 0x5234c8,
  amethystTip: 0xb898ff,
  grassBase: 0x3f4d8c,
  grassMid: 0xb8c2de,
  grassTip: 0xedf1fa,
  lavenderDark: 0x5d4ac2,
  lavenderLight: 0xa28cf8,
  starFlower: 0x141022,
  cobaltGlow: 0x2962ff,
} as const;

export interface CameraPreset {
  id: 'sunset' | 'pillar' | 'aurora' | 'tide' | 'orbit';
  labelZh: string;
  labelEn: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  autoOrbit?: boolean;
}

export const CAMERA_PRESETS: CameraPreset[] = [
  {
    id: 'sunset',
    labelZh: '日落星海',
    labelEn: 'Sunset Sanctuary',
    position: [12.8, 1.85, 14.4],
    target: [-6.2, 1.55, -8.5],
    fov: 48,
  },
  {
    id: 'pillar',
    labelZh: '天际光柱',
    labelEn: 'Horizon Pillar',
    position: [0.6, 1.18, 1.2],
    target: [-15.5, 2.2, -19.8],
    fov: 48,
  },
  {
    id: 'aurora',
    labelZh: '极光星穹',
    labelEn: 'Aurora Night',
    position: [-15.2, 2.15, -16.2],
    target: [8.5, 4.8, 11.8],
    fov: 52,
  },
  {
    id: 'tide',
    labelZh: '镜海星澜',
    labelEn: 'Mirror Tide',
    position: [18.5, 1.05, -14.5],
    target: [-10.0, 1.35, -36.0],
    fov: 50,
  },
  {
    id: 'orbit',
    labelZh: '全景巡游',
    labelEn: 'Grand Orbit',
    position: [24.0, 4.2, 20.0],
    target: [0.0, 1.5, 0.0],
    fov: 48,
    autoOrbit: true,
  },
];

export type IsletTheme =
  | 'volcanic-cliff'
  | 'amethyst-geode'
  | 'coral-atoll'
  | 'ruin-sanctuary'
  | 'lupine-meadow'
  | 'basalt-columns';

export interface SatelliteIslet {
  x: number;
  z: number;
  radius: number;
  height: number;
  hasCoral: boolean;
  hasGrass: boolean;
  isCrag?: boolean;
  theme: IsletTheme;
  seed: number;
}

export const SATELLITE_ISLETS: SatelliteIslet[] = [
  // Far-left coastal volcanic headland base (zero grass, sharp cliff crags)
  { x: -54, z: -18, radius: 13.5, height: 1.1, hasCoral: true, hasGrass: false, isCrag: true, theme: 'volcanic-cliff', seed: 101 },
  // Right-midground angular rocky headland (multi-tiered basalt sea-stack & sentinel)
  { x: 26, z: -36, radius: 8.5, height: 1.05, hasCoral: true, hasGrass: false, isCrag: true, theme: 'volcanic-cliff', seed: 202 },

  // De-homogenized archipelago islets around the sanctuary
  { x: -30, z: -48, radius: 10.5, height: 0.92, hasCoral: true, hasGrass: true, theme: 'ruin-sanctuary', seed: 303 },
  { x: -56, z: -42, radius: 11.0, height: 1.08, hasCoral: false, hasGrass: true, theme: 'lupine-meadow', seed: 311 },
  { x: -10, z: -58, radius: 9.2, height: 0.68, hasCoral: true, hasGrass: false, theme: 'coral-atoll', seed: 317 },
  { x: 8, z: -64, radius: 11.5, height: 0.95, hasCoral: false, hasGrass: true, theme: 'ruin-sanctuary', seed: 331 },
  { x: -46, z: -72, radius: 12.0, height: 1.05, hasCoral: true, hasGrass: false, theme: 'basalt-columns', seed: 347 },
  { x: -72, z: -52, radius: 13.5, height: 1.15, hasCoral: false, hasGrass: false, theme: 'amethyst-geode', seed: 359 },
  { x: 42, z: -52, radius: 10.8, height: 1.02, hasCoral: true, hasGrass: false, theme: 'basalt-columns', seed: 367 },
  { x: 38, z: 22, radius: 8.6, height: 0.85, hasCoral: false, hasGrass: true, theme: 'lupine-meadow', seed: 373 },
  { x: -34, z: 28, radius: 9.4, height: 0.78, hasCoral: true, hasGrass: false, theme: 'coral-atoll', seed: 389 },
  { x: 14, z: 48, radius: 8.8, height: 0.88, hasCoral: false, hasGrass: false, theme: 'amethyst-geode', seed: 397 },
  { x: -64, z: -92, radius: 15.0, height: 1.15, hasCoral: true, hasGrass: false, theme: 'volcanic-cliff', seed: 409 },
  { x: -24, z: -108, radius: 14.0, height: 0.95, hasCoral: true, hasGrass: false, theme: 'coral-atoll', seed: 419 },
];

/**
 * Curated bioluminescent ground-glow centers along the cove shore, meadow hollows,
 * and terrace edges so white grass roots & shallow water emit soft cobalt radiance.
 */
export const BIOLUM_GLOW_SPOTS: THREE.Vector3[] = [
  new THREE.Vector3(-9.5, 0.18, 2.2),
  new THREE.Vector3(-4.2, 0.25, -4.8),
  new THREE.Vector3(2.8, 0.28, 6.2),
  new THREE.Vector3(9.4, 0.12, 8.8),
  new THREE.Vector3(-11.8, 0.14, -4.6),
  new THREE.Vector3(5.6, 0.22, -6.2),
  new THREE.Vector3(-1.5, 0.30, 1.4),
  new THREE.Vector3(-14.2, 0.12, 6.8),
];

export function seededRandom(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hash2D(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

export function noise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uz = fz * fz * (3.0 - 2.0 * fz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2D(x: number, z: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    value += amp * (noise2D(x * freq, z * freq) * 2.0 - 1.0);
    freq *= 2.03;
    amp *= 0.5;
  }
  return value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Expansive terraced volcanic tidal flat (~52m x 40m, low flat 0.08m - 0.78m)
 * with northwest sunset mirror lagoon, shallow right-hand tidal channel,
 * and left-hand coral cove.
 */
export function getMainIsletHeight(x: number, z: number): number {
  if (x < -42 || x > 42 || z < -36 || z > 36) return -0.58;
  const rx = (x - 0.5) * 0.92 + z * 0.18;
  const rz = (z - 0.5) * 1.12 - x * 0.14;
  const baseDist = Math.hypot(rx / 24.5, rz / 19.5);

  const coastNoise = fbm2D(x * 0.068 + 3.1, z * 0.068 - 1.7, 4) * 0.25;
  const shapeFactor = 1.0 - smoothstep(0.46, 1.14 + coastNoise, baseDist);

  // Broad, very low flat tidal sanctuary terrace
  let h = -0.58 + shapeFactor * 1.12;
  h += shapeFactor * fbm2D(x * 0.14 + 10.4, z * 0.14 + 4.2, 3) * 0.13;

  // Gently mounded meadow drift in center (x in [-6, 7], z in [-4, 9])
  const meadowCrown = 1.0 - smoothstep(0.15, 1.0, Math.hypot((x - 0.5) / 10.5, (z - 1.5) / 8.8));
  h += meadowCrown * 0.14;

  // Sunset-side northwest glassy mirror lagoon carved smoothly toward (-14.5, -11.5) for Preset 2
  const nwLagoonDist = Math.hypot((x + 14.5) / 9.2, (z + 11.5) / 7.8);
  h -= (1.0 - smoothstep(0.18, 1.0, nwLagoonDist)) * 0.82;

  // Left-hand shallow coral cove carved at x in [-22, -7], z in [0, 14]
  const leftCoveDist = Math.hypot((x + 13.8) / 7.2, (z - 5.8) / 6.0);
  h -= (1.0 - smoothstep(0.18, 1.0, leftCoveDist)) * 0.68;

  // Enlarged & deepened right-hand foreground glowing cobalt tidal basin (step_67_shot_1 bottom-right)
  const rightTideDist = Math.hypot((x - 12.2) / 8.4, (z - 4.8) / 7.6);
  h -= (1.0 - smoothstep(0.15, 1.0, rightTideDist)) * 0.86;

  // Secondary western rock-spit anchoring foreground/midground coral ledges
  const spitDist = Math.hypot((x + 11.5) / 6.5, (z - 0.5) / 3.8);
  const spit = 1.0 - smoothstep(0.25, 1.05, spitDist);
  h = Math.max(h, -0.52 + spit * 0.72);

  return Math.max(-0.66, Math.min(0.72, h));
}

export function getSatelliteIsletHeight(x: number, z: number, islet: SatelliteIslet): number {
  const dx = x - islet.x;
  const dz = z - islet.z;
  const dist = Math.hypot(dx, dz);
  if (dist > islet.radius * 1.48) return -0.65;

  const rot = islet.seed * 0.73;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const rx = (dx * cosR - dz * sinR) * 0.88;
  const rz = (dx * sinR + dz * cosR) * 1.14;
  const ellipDist = Math.hypot(rx, rz);

  const wobble = fbm2D(x * 0.12 + islet.seed, z * 0.12 - islet.seed, 3) * 0.30;
  const normR = ellipDist / islet.radius;

  let innerEdge = 0.16;
  let outerEdge = 1.04;
  let ridgeScale = 0.16;
  if (islet.theme === 'lupine-meadow') {
    innerEdge = 0.22;
    outerEdge = 1.12;
    ridgeScale = 0.09;
  } else if (islet.theme === 'amethyst-geode' || islet.theme === 'basalt-columns') {
    innerEdge = 0.10;
    outerEdge = 0.96;
    ridgeScale = 0.18;
  }

  const t = 1.0 - smoothstep(innerEdge, outerEdge + wobble, normR);
  const ridgeNoise = fbm2D(x * 0.24 - islet.seed, z * 0.24 + islet.seed, 3) * ridgeScale;
  let h = -0.64 + t * (islet.height + 0.64) + t * ridgeNoise;

  if (islet.theme === 'coral-atoll') {
    // Carve an off-center shallow cobalt lagoon inside a crescent rocky rim
    const innerCx = islet.x + cosR * islet.radius * 0.16;
    const innerCz = islet.z + sinR * islet.radius * 0.16;
    const innerDist = Math.hypot(x - innerCx, z - innerCz);
    const pool = 1.0 - smoothstep(0.08, 0.54, innerDist / islet.radius);
    h -= pool * (islet.height + 0.36);
  } else if (islet.theme === 'ruin-sanctuary') {
    // Stepped ancient sanctuary plaza terrace on the upper crown
    h = Math.min(h, islet.height * 0.72 + t * 0.05);
  }

  return Math.max(-0.65, h);
}

export function getTerrainHeight(x: number, z: number): number {
  let h = getMainIsletHeight(x, z);
  for (let i = 0; i < SATELLITE_ISLETS.length; i++) {
    const sh = getSatelliteIsletHeight(x, z, SATELLITE_ISLETS[i]);
    if (sh > h) h = sh;
  }
  return h;
}

export const CORAL_LIGHT_POSITIONS: THREE.Vector3[] = [];
export const AMETHYST_LIGHT_POSITIONS: THREE.Vector3[] = [];
