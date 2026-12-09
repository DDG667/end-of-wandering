import * as THREE from 'three';

export interface BasaltPBRTextures {
  normalMap: THREE.DataTexture;
  detailMap: THREE.DataTexture;
  dispose: () => void;
}

function hash2Int(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function periodicNoise2D(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uy = fy * fy * (3.0 - 2.0 * fy);

  const a = hash2Int(ix, iy, period, seed);
  const b = hash2Int(ix + 1, iy, period, seed);
  const c = hash2Int(ix, iy + 1, period, seed);
  const d = hash2Int(ix + 1, iy + 1, period, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * Generates seamless 1024x1024 procedural basalt rock PBR maps:
 * - normalMap: tangent-space rock micro-relief + fissure slopes (mipmapped & anisotropic)
 * - detailMap: RGBA packed [R: tonal grain, G: roughness, B: crevice AO, A: edge wear]
 */
export function createBasaltPBRTextures(maxAnisotropy: number): BasaltPBRTextures {
  const size = 1024;
  const count = size * size;
  const heightField = new Float32Array(count);
  const crackField = new Float32Array(count);
  const grainField = new Float32Array(count);

  const vorPeriod = 10;
  const vor2Period = 22;

  // Precompute periodic cell points for both fracture Voronoi scales
  const v1X = new Float32Array(vorPeriod * vorPeriod);
  const v1Y = new Float32Array(vorPeriod * vorPeriod);
  for (let cy = 0; cy < vorPeriod; cy++) {
    for (let cx = 0; cx < vorPeriod; cx++) {
      const idx = cy * vorPeriod + cx;
      v1X[idx] = 0.14 + 0.72 * hash2Int(cx, cy, vorPeriod, 101);
      v1Y[idx] = 0.14 + 0.72 * hash2Int(cx, cy, vorPeriod, 203);
    }
  }

  const v2X = new Float32Array(vor2Period * vor2Period);
  const v2Y = new Float32Array(vor2Period * vor2Period);
  for (let cy = 0; cy < vor2Period; cy++) {
    for (let cx = 0; cx < vor2Period; cx++) {
      const idx = cy * vor2Period + cx;
      v2X[idx] = 0.12 + 0.76 * hash2Int(cx, cy, vor2Period, 409);
      v2Y[idx] = 0.12 + 0.76 * hash2Int(cx, cy, vor2Period, 507);
    }
  }

  const invSize = 1.0 / size;

  for (let py = 0; py < size; py++) {
    const v = py * invSize;
    const strataBase =
      Math.sin(v * Math.PI * 2.0 * 6.0) * 0.5 +
      Math.sin(v * Math.PI * 2.0 * 14.0 + 1.2) * 0.3 +
      Math.cos(v * Math.PI * 2.0 * 3.0 - 0.7) * 0.2;

    for (let px = 0; px < size; px++) {
      const u = px * invSize;
      const idx = py * size + px;

      // Periodic 5-octave FBM (4, 8, 16, 32, 64)
      const n4 = periodicNoise2D(u, v, 4, 11);
      const n8 = periodicNoise2D(u, v, 8, 23);
      const n16 = periodicNoise2D(u, v, 16, 37);
      const n32 = periodicNoise2D(u, v, 32, 53);
      const n64 = periodicNoise2D(u, v, 64, 71);
      const fbm = n4 * 0.42 + n8 * 0.25 + n16 * 0.16 + n32 * 0.10 + n64 * 0.07;

      // Domain warp for realistic organic basalt fractures
      const wu = u + (n8 - 0.5) * 0.055 + (n16 - 0.5) * 0.018;
      const wv = v + (n4 - 0.5) * 0.055 + (n32 - 0.5) * 0.015;

      // Primary macro Voronoi fracture (F2 - F1)
      const gx1 = wu * vorPeriod;
      const gy1 = wv * vorPeriod;
      const ix1 = Math.floor(gx1);
      const iy1 = Math.floor(gy1);
      let d1Sq = 9999.0;
      let d2Sq = 9999.0;
      for (let oy = -1; oy <= 1; oy++) {
        const cy = (((iy1 + oy) % vorPeriod) + vorPeriod) % vorPeriod;
        const cyRow = cy * vorPeriod;
        const dyBase = iy1 + oy - gy1;
        for (let ox = -1; ox <= 1; ox++) {
          const cx = (((ix1 + ox) % vorPeriod) + vorPeriod) % vorPeriod;
          const ci = cyRow + cx;
          const dx = ix1 + ox + v1X[ci] - gx1;
          const dy = dyBase + v1Y[ci];
          const distSq = dx * dx + dy * dy;
          if (distSq < d1Sq) {
            d2Sq = d1Sq;
            d1Sq = distSq;
          } else if (distSq < d2Sq) {
            d2Sq = distSq;
          }
        }
      }
      const edge1 = Math.min(1.0, (Math.sqrt(d2Sq) - Math.sqrt(d1Sq)) * 4.5);

      // Secondary fine fissure network
      const gx2 = wu * vor2Period;
      const gy2 = wv * vor2Period;
      const ix2 = Math.floor(gx2);
      const iy2 = Math.floor(gy2);
      let s1Sq = 9999.0;
      let s2Sq = 9999.0;
      for (let oy = -1; oy <= 1; oy++) {
        const cy = (((iy2 + oy) % vor2Period) + vor2Period) % vor2Period;
        const cyRow = cy * vor2Period;
        const dyBase = iy2 + oy - gy2;
        for (let ox = -1; ox <= 1; ox++) {
          const cx = (((ix2 + ox) % vor2Period) + vor2Period) % vor2Period;
          const ci = cyRow + cx;
          const dx = ix2 + ox + v2X[ci] - gx2;
          const dy = dyBase + v2Y[ci];
          const distSq = dx * dx + dy * dy;
          if (distSq < s1Sq) {
            s2Sq = s1Sq;
            s1Sq = distSq;
          } else if (distSq < s2Sq) {
            s2Sq = distSq;
          }
        }
      }
      const edge2 = Math.min(1.0, (Math.sqrt(s2Sq) - Math.sqrt(s1Sq)) * 5.2);

      // Sharp crack grooves where Voronoi edges are narrow
      const macroCrack = 1.0 - Math.min(1.0, Math.max(0.0, (edge1 - 0.02) / 0.16));
      const microCrack = 1.0 - Math.min(1.0, Math.max(0.0, (edge2 - 0.02) / 0.22));
      const combinedCrack = Math.min(1.0, macroCrack * 0.85 + microCrack * 0.42);

      const strataWarp = Math.sin((v + (n8 - 0.5) * 0.08) * Math.PI * 2.0 * 10.0) * 0.5 + 0.5;
      const strataRib = strataBase * 0.12 + strataWarp * 0.18;

      const h = fbm * 0.65 + strataRib + (1.0 - combinedCrack) * 0.24 - macroCrack * 0.34;
      heightField[idx] = h;
      crackField[idx] = combinedCrack;
      grainField[idx] = n16 * 0.45 + n32 * 0.32 + n64 * 0.23;
    }
  }

  const normalData = new Uint8Array(count * 4);
  const detailData = new Uint8Array(count * 4);

  const normalStrength = 2.85;
  const mask = size - 1;

  for (let py = 0; py < size; py++) {
    const pyUp = (py - 1) & mask;
    const pyDn = (py + 1) & mask;
    for (let px = 0; px < size; px++) {
      const pxL = (px - 1) & mask;
      const pxR = (px + 1) & mask;
      const idx = py * size + px;

      const hL = heightField[py * size + pxL];
      const hR = heightField[py * size + pxR];
      const hU = heightField[pyUp * size + px];
      const hD = heightField[pyDn * size + px];

      const dx = (hL - hR) * normalStrength;
      const dy = (hU - hD) * normalStrength;
      const dz = 1.0;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const outIdx = idx * 4;
      normalData[outIdx] = Math.max(0, Math.min(255, Math.round((dx * invLen * 0.5 + 0.5) * 255)));
      normalData[outIdx + 1] = Math.max(0, Math.min(255, Math.round((dy * invLen * 0.5 + 0.5) * 255)));
      normalData[outIdx + 2] = Math.max(0, Math.min(255, Math.round((dz * invLen * 0.5 + 0.5) * 255)));
      normalData[outIdx + 3] = 255;

      const crack = crackField[idx];
      const grain = grainField[idx];
      const h = heightField[idx];

      // R: Albedo tonal variation (0.35..0.95)
      const tonal = Math.max(0.35, Math.min(0.95, 0.50 + (h - 0.5) * 0.45 + (grain - 0.5) * 0.28 - crack * 0.24));
      // G: Roughness (0.28..0.92 - glossy mineral streaks vs matte gritty hollows)
      const rough = Math.max(0.28, Math.min(0.92, 0.48 + crack * 0.34 + (1.0 - grain) * 0.16 - (h > 0.72 ? 0.14 : 0.0)));
      // B: Crevice AO (0.18..1.0 - deeply darkened in Voronoi fractures & strata seams)
      const ao = Math.max(0.18, Math.min(1.0, 1.0 - crack * 0.76 - Math.max(0, 0.48 - h) * 0.32));
      // A: Edge wear mask (highlight just outside crack lips & high mineral ridges)
      const ridgeLaplacian = Math.max(0, (h * 4 - (hL + hR + hU + hD)) * 6.5);
      const wear = Math.max(0.0, Math.min(1.0, ridgeLaplacian + Math.max(0, (h - 0.78) * 1.8) * (1.0 - crack)));

      detailData[outIdx] = Math.round(tonal * 255);
      detailData[outIdx + 1] = Math.round(rough * 255);
      detailData[outIdx + 2] = Math.round(ao * 255);
      detailData[outIdx + 3] = Math.round(wear * 255);
    }
  }

  const aniso = Math.min(8, Math.max(1, maxAnisotropy));

  const normalMap = new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.generateMipmaps = true;
  normalMap.anisotropy = aniso;
  normalMap.needsUpdate = true;

  const detailMap = new THREE.DataTexture(detailData, size, size, THREE.RGBAFormat);
  detailMap.wrapS = THREE.RepeatWrapping;
  detailMap.wrapT = THREE.RepeatWrapping;
  detailMap.minFilter = THREE.LinearMipmapLinearFilter;
  detailMap.magFilter = THREE.LinearFilter;
  detailMap.generateMipmaps = true;
  detailMap.anisotropy = aniso;
  detailMap.needsUpdate = true;

  return {
    normalMap,
    detailMap,
    dispose() {
      normalMap.dispose();
      detailMap.dispose();
    },
  };
}
