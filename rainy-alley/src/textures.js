// 手続き型テクスチャライブラリ（Canvas 2D + 値配列、シード固定・完全オフライン）
// すべてのテクスチャは周期ノイズでタイル可能。アルベドは sRGB、データマップは NoColorSpace。
import * as THREE from 'three';

const TAU = Math.PI * 2;
const PERF = { sobel: 0, tex: 0 };

// ---------------------------------------------------------------------------
// 基本ユーティリティ
// ---------------------------------------------------------------------------
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a, b, t) => a + (b - a) * t;
function sstep(a, b, x) {
  let t = (x - a) / (b - a);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}
const mixc = (c, target, t) => {
  c[0] += (target[0] - c[0]) * t;
  c[1] += (target[1] - c[1]) * t;
  c[2] += (target[2] - c[2]) * t;
};

// ---------------------------------------------------------------------------
// 周期ノイズ（パーリンノイズ / fBm / セルノイズ）
// ---------------------------------------------------------------------------
const GX = new Float32Array(256);
const GY = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const a = (i / 256) * TAU + 0.173;
  GX[i] = Math.cos(a);
  GY[i] = Math.sin(a);
}
// 決定的な置換表（周期ノイズの高速ハッシュ用）
const PERM = new Uint8Array(256);
(function () {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  let a = 0x9e3779b9;
  for (let i = 255; i > 0; i--) {
    a = (Math.imul(a, 1664525) + 1013904223) | 0;
    const j = ((a >>> 8) & 0x7fffffff) % (i + 1);
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  for (let i = 0; i < 256; i++) PERM[i] = p[i];
})();

function ihash(x, y, seed) {
  let h = Math.imul(x | 0, 0x27d4eb2d) + Math.imul(y | 0, 0x165667b1) + Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return h >>> 0;
}
const hash01 = (x, y, seed) => ihash(x, y, seed) / 4294967296;

// 周期パーリンノイズ。x*y 格子を px, py (<=256) で折り返す。出力はおよそ [-1, 1]。
function perlin(x, y, px, py, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  let x0 = ix % px;
  if (x0 < 0) x0 += px;
  let x1 = x0 + 1;
  if (x1 >= px) x1 -= px;
  let y0 = iy % py;
  if (y0 < 0) y0 += py;
  let y1 = y0 + 1;
  if (y1 >= py) y1 -= py;
  const s1 = (seed * 137 + 11) & 255;
  const s2 = (seed * 53 + 97) & 255;
  const r0 = PERM[(x0 + s1) & 255];
  const r1 = PERM[(x1 + s1) & 255];
  const h00 = PERM[(r0 + y0 + s2) & 255];
  const h10 = PERM[(r1 + y0 + s2) & 255];
  const h01 = PERM[(r0 + y1 + s2) & 255];
  const h11 = PERM[(r1 + y1 + s2) & 255];
  const n00 = GX[h00] * fx + GY[h00] * fy;
  const n10 = GX[h10] * (fx - 1) + GY[h10] * fy;
  const n01 = GX[h01] * fx + GY[h01] * (fy - 1);
  const n11 = GX[h11] * (fx - 1) + GY[h11] * (fy - 1);
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = n00 + (n10 - n00) * ux;
  const b = n01 + (n11 - n01) * ux;
  return (a + (b - a) * uy) * 1.4;
}

// 周期 fBm。fx, fy は整数（周期格子数）。u, v は [0,1)。
function fbm(u, v, fx, fy, oct, seed, gain = 0.5) {
  let amp = 1;
  let sum = 0;
  let norm = 0;
  let x = fx;
  let y = fy;
  for (let o = 0; o < oct; o++) {
    sum += amp * perlin(u * x, v * y, x, y, seed + o * 131);
    norm += amp;
    amp *= gain;
    x *= 2;
    y *= 2;
  }
  return sum / norm;
}

// 低解像度スカラー場（周期）と、そのバイリニア周期サンプリング。
function field(res, fn) {
  const f = new Float32Array(res * res);
  for (let y = 0; y < res; y++) {
    const v = y / res;
    const row = y * res;
    for (let x = 0; x < res; x++) f[row + x] = fn(x / res, v);
  }
  return f;
}
// res は 2 の累乗（64/128/256）。ビットマスクで周期折り返しする。
function sampleField(f, res, u, v) {
  const x = u * res;
  const y = v * res;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const m = res - 1;
  const x0 = ix & m;
  const y0 = iy & m;
  const x1 = (x0 + 1) & m;
  const y1 = (y0 + 1) & m;
  const r0 = y0 * res;
  const r1 = y1 * res;
  const a = f[r0 + x0];
  const b = f[r0 + x1];
  const c = f[r1 + x0];
  const d = f[r1 + x1];
  const top = a + (b - a) * fx;
  return top + (c + (d - c) * fx - top) * fy;
}

// 周期ボロノイ。out = [f1, f2, cellHash]（距離はセル単位）。
const _vor = new Float64Array(5);
function voronoi(u, v, freq, seed, jitter, out = _vor) {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  let bx = 0;
  let by = 0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      let wx = cx % freq;
      if (wx < 0) wx += freq;
      let wy = cy % freq;
      if (wy < 0) wy += freq;
      const h = ihash(wx, wy, seed);
      const jx = ((h & 0xffff) / 65535) * jitter + (1 - jitter) * 0.5;
      const jy = (((h >>> 16) & 0xffff) / 65535) * jitter + (1 - jitter) * 0.5;
      const px = ox + jx - fx;
      const py = oy + jy - fy;
      const d = px * px + py * py;
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = h;
        bx = px;
        by = py;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  out[0] = Math.sqrt(f1);
  out[1] = Math.sqrt(f2);
  out[2] = id;
  out[3] = bx;
  out[4] = by;
  return out;
}

// ---------------------------------------------------------------------------
// テクスチャ化ヘルパ
// ---------------------------------------------------------------------------
function dataTexture(data, w, h, colorSpace, aniso, name) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.putImageData(new ImageData(data, w, h), 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = colorSpace;
  t.anisotropy = aniso;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.name = name || '';
  return t;
}

// 高さ配列（0..1）から Sobel でタンジェント空間法線を生成。
// CanvasTexture は flipY=true なので、画像 Y 下向きの傾き → 法線 +Y（G 増加）。
function normalFromHeight(hgt, size, strength) {
  const out = new Uint8ClampedArray(size * size * 4);
  const k = strength * 0.25;
  for (let y = 0; y < size; y++) {
    const y0 = y * size;
    const ym = (y === 0 ? size - 1 : y - 1) * size;
    const yp = (y === size - 1 ? 0 : y + 1) * size;
    for (let x = 0; x < size; x++) {
      const xm = x === 0 ? size - 1 : x - 1;
      const xp = x === size - 1 ? 0 : x + 1;
      const tl = hgt[ym + xm];
      const tc = hgt[ym + x];
      const tr = hgt[ym + xp];
      const ml = hgt[y0 + xm];
      const mr = hgt[y0 + xp];
      const bl = hgt[yp + xm];
      const bc = hgt[yp + x];
      const br = hgt[yp + xp];
      const dx = tr + 2 * mr + br - (tl + 2 * ml + bl);
      const dy = bl + 2 * bc + br - (tl + 2 * tc + tr);
      let nx = -dx * k;
      let ny = dy * k;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      nx *= inv;
      ny *= inv;
      const i = (y0 + x) * 4;
      out[i] = (nx * 0.5 + 0.5) * 255;
      out[i + 1] = (ny * 0.5 + 0.5) * 255;
      out[i + 2] = (inv * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  return out;
}

// 512/1024 用の標準セット生成（アルベド・高さ・ラフネス配列を受け取りテクスチャ化）
function makeSet(size, alb, hgt, rgh, strength, aniso, tileMeters, prefix) {
  const _pn = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const nrm = normalFromHeight(hgt, size, strength);
  const _pt = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  PERF.sobel += _pt - _pn;
  const map = dataTexture(alb, size, size, THREE.SRGBColorSpace, aniso, prefix + '_map');
  const normalMap = dataTexture(nrm, size, size, THREE.NoColorSpace, aniso, prefix + '_normal');
  const roughnessMap = dataTexture(rgh, size, size, THREE.NoColorSpace, aniso, prefix + '_rough');
  PERF.tex += (typeof performance !== 'undefined' ? performance.now() : Date.now()) - _pt;
  map.userData.tileMeters = tileMeters;
  normalMap.userData.tileMeters = tileMeters;
  roughnessMap.userData.tileMeters = tileMeters;
  return { map, normalMap, roughnessMap, tileMeters };
}

// ラフネスは G チャンネル（Three の roughnessMap 仕様）。R も同じ値、B は 255。
function setRgh(rgh, i, value) {
  const v = clamp01(value) * 255;
  rgh[i] = v;
  rgh[i + 1] = v;
  rgh[i + 2] = 255;
  rgh[i + 3] = 255;
}

// ---------------------------------------------------------------------------
// 1. アスファルト（1024、タイル可能）: 骨材・ひび・補修パッチ・タイヤ摩耗・水たまり
// ---------------------------------------------------------------------------
function genAsphalt(aniso) {
  const S = 1024;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);
  const pud = new Uint8ClampedArray(S * S * 4);
  const ao = new Uint8ClampedArray(S * S * 4);
  const R = 128;

  // 水たまりの土台場: 大きな盆地 + 中規模のゆらぎ + 歪み
  const fPuddle = field(R, (u, v) => {
    const wx = 0.085 * fbm(u, v, 2, 2, 3, 7101);
    const wy = 0.085 * fbm(u, v, 2, 2, 3, 7213);
    const base = fbm(u + wx, v + wy, 2, 2, 4, 7307);
    const basin = fbm(u, v, 1, 1, 2, 7411);
    const lobes = fbm(u + wx * 0.6, v + wy * 0.6, 5, 5, 3, 7523);
    return base * 0.80 + basin * 0.60 + lobes * 0.24;
  });
  // しきい値は分位点で決める（水たまりの中心が約 27% を覆う）
  const sorted = Array.from(fPuddle).sort((a, b) => a - b);
  const PUD_TH = sorted[Math.floor(sorted.length * 0.75)];

  const fWet = field(R, (u, v) => fbm(u, v, 3, 3, 3, 7613));
  const fStain = field(R, (u, v) => fbm(u, v, 4, 4, 3, 7717));
  // ひびのゼロ交差と水たまり縁の細部は 256 解像度の場として先に計算
  const fCrack1 = field(256, (u, v) => {
    const cw = 0.04 * fbm(u, v, 3, 3, 2, 808);
    return perlin((u + cw) * 3, (v + cw) * 3, 3, 3, 404);
  });
  const fCrack2 = field(256, (u, v) => {
    const cw = 0.04 * fbm(u, v, 3, 3, 2, 808);
    return perlin((u - cw * 0.7 + 0.37) * 2, (v + cw) * 2, 2, 2, 505);
  });
  const fEdge = field(256, (u, v) => perlin(u * 38, v * 38, 38, 38, 606));

  // 補修パッチ（縦長の掘削補修と小型の補修）
  const patches = [
    { u0: 0.1, u1: 0.44, v0: 0.06, v1: 0.6, tone: 5, seed: 8111 },
    { u0: 0.56, u1: 0.9, v0: 0.68, v1: 0.93, tone: -4, seed: 8233 },
  ];

  let puddlePx = 0;
  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fPuddle, R, u, v);
      const wetLow = sampleField(fWet, R, u, v);
      const stain = sampleField(fStain, R, u, v);

      // 骨材の粒（高周波）
      const gA = perlin(u * 180, v * 180, 180, 180, 101);
      const gB = perlin(u * 192, v * 192, 192, 192, 202);
      const gC = perlin(u * 90, v * 90, 90, 90, 303);

      // ひび: ドメインワープしたゼロ交差（事前計算した場から）
      const c1 = sampleField(fCrack1, 256, u, v);
      const c2 = sampleField(fCrack2, 256, u, v);
      const crackW = 0.0045 + 0.006 * (0.5 + 0.5 * stain);
      const crack1 = 1 - sstep(0, crackW, Math.abs(c1));
      const crack2 = (1 - sstep(0, crackW * 0.8, Math.abs(c2))) * sstep(0.05, 0.32, stain + 0.22);
      let crack = Math.max(crack1, crack2 * 0.85);

      // タイヤ摩耗帯（u 方向に 2 本、v 方向に連続）
      const w1 = Math.exp(-Math.pow((u - 0.26) / 0.085, 2));
      const w2 = Math.exp(-Math.pow((u - 0.74) / 0.085, 2));
      const wear = clamp01((w1 + w2) * (0.78 + 0.22 * stain));

      // 補修パッチ
      let patchMask = 0;
      let patchSeam = 0;
      let patchTone = 0;
      for (let pi = 0; pi < patches.length; pi++) {
        const p = patches[pi];
        const wob = 0.009 * gC + 0.004 * gB;
        const d = Math.min(u - p.u0, p.u1 - u, v - p.v0, p.v1 - v) + wob;
        const pm = sstep(0, 0.005, d);
        const ps = 1 - sstep(0.001, 0.008, Math.abs(d));
        if (pm > patchMask) patchMask = pm;
        if (ps > patchSeam) patchSeam = ps;
        patchTone += pm * p.tone;
      }
      crack *= 1 - 0.6 * patchMask;

      // 水たまりマスク（縁は高周波で自然に崩す）
      const edgeDetail = 0.036 * sampleField(fEdge, 256, u, v) + 0.022 * gC;
      const pVal = low + edgeDetail;
      const puddle = sstep(PUD_TH - 0.032, PUD_TH + 0.032, pVal);
      const halo = sstep(PUD_TH - 0.15, PUD_TH - 0.01, pVal);
      if (puddle > 0.5) puddlePx++;

      // 濡れ膜 G / 細かい湿りムラ B
      const wet = clamp01(0.38 + 0.34 * (0.5 + 0.5 * wetLow) + 0.22 * halo + 0.42 * puddle - 0.09 * wear - 0.06 * stain + 0.05 * crack);
      const wetFine = clamp01(0.5 + 0.42 * wetLow + 0.24 * gC + 0.18 * gA);

      // 骨材マスクと粒ごとの明暗
      const aggField = gA * 0.65 + gB * 0.45;
      const agg = sstep(0.02, 0.28, aggField);
      const aggTone = clamp01(0.5 + 0.6 * gA + 0.22 * gC + 0.15 * gB);

      // アルベド（暗いアスファルトに骨材の粒・補修・ひび・濡れ）
      let lum = 45 + 9 * (stain * 0.5 + wetLow * 0.2) + 4 * gC;
      lum += agg * (-7 + 36 * aggTone);
      const spark = sstep(0.34, 0.52, gB) * agg;
      lum += spark * 15;
      lum = lum * (1 - 0.13 * wear) + wear * 6;
      lum += patchTone * 2.1;
      lum -= patchSeam * 13;
      lum -= crack * 25;
      lum *= 1 - 0.34 * puddle;
      lum *= 1 - 0.11 * wet * (1 - puddle);
      lum += gA * 2.6 + gB * 2.2;
      lum = Math.max(8, Math.min(150, lum));

      let r = lum * (1.0 + 0.035 * stain - 0.03 * puddle - 0.02 * wet * (1 - puddle));
      let g = lum * (1.0 + 0.012 * stain);
      let b = lum * (1.05 + 0.035 * puddle - 0.025 * aggTone * agg);
      // 暖色の骨材を少し混ぜる
      const warmStone = sstep(0.68, 0.9, aggTone) * agg;
      r += 7 * warmStone;
      g += 3 * warmStone;
      b -= 2 * warmStone;
      // ひびの内側は黒っぽく
      r -= crack * 6;
      g -= crack * 5;
      b -= crack * 4;
      alb[i4] = r;
      alb[i4 + 1] = g;
      alb[i4 + 2] = b;
      alb[i4 + 3] = 255;

      // 高さ
      let h = 0.42 + 0.13 * gA + 0.08 * gB + 0.1 * agg + 0.06 * gC + 0.05 * stain;
      h += patchMask * 0.05 - patchSeam * 0.2 - crack * 0.38;
      h = mix(h, 0.44, wear * 0.55);
      h = mix(h, 0.3, puddle * 0.92);
      hgt[idx] = clamp01(h);

      // ラフネス（白=乾燥/粗い、黒=濡れ/鏡面）
      const dry = clamp01(1 - wet * 0.94);
      let ro = 0.28 + 0.66 * dry;
      ro += 0.05 * (agg - 0.5) + 0.04 * gC - 0.06 * wear * dry;
      ro = clamp01(ro);
      ro = mix(ro, 0.3, halo * (1 - puddle) * 0.45);
      ro = mix(ro, 0.045 + 0.02 * gC, puddle);
      setRgh(rgh, i4, Math.max(0.03, Math.min(0.95, ro)));

      // 水たまりマップ: R=水たまり, G=濡れ膜, B=細かい湿りムラ
      pud[i4] = puddle * 255;
      pud[i4 + 1] = wet * 255;
      pud[i4 + 2] = wetFine * 255;
      pud[i4 + 3] = 255;

      // AO（ひび・継ぎ目・骨材の谷）
      const aoV = clamp01(1 - crack * 0.5 - patchSeam * 0.28 - 0.1 * (1 - agg));
      ao[i4] = aoV * 255;
      ao[i4 + 1] = aoV * 255;
      ao[i4 + 2] = aoV * 255;
      ao[i4 + 3] = 255;
    }
  }

  const nrm = normalFromHeight(hgt, S, 1.35);
  const map = dataTexture(alb, S, S, THREE.SRGBColorSpace, aniso, 'asphalt_map');
  const normalMap = dataTexture(nrm, S, S, THREE.NoColorSpace, aniso, 'asphalt_normal');
  const roughnessMap = dataTexture(rgh, S, S, THREE.NoColorSpace, aniso, 'asphalt_roughness');
  const puddleMap = dataTexture(pud, S, S, THREE.NoColorSpace, aniso, 'asphalt_puddle');
  const aoMap = dataTexture(ao, S, S, THREE.NoColorSpace, aniso, 'asphalt_ao');
  const tileMeters = 3.2;
  for (const t of [map, normalMap, roughnessMap, puddleMap, aoMap]) t.userData.tileMeters = tileMeters;
  return {
    map,
    normalMap,
    roughnessMap,
    puddleMap,
    aoMap,
    tileMeters,
    puddleCoverage: puddlePx / (S * S),
    channelSpec: {
      puddleMap: 'R=大きな水たまりマスク, G=全体の濡れ膜, B=細かい湿りムラ（NoColorSpace）',
      roughnessMap: 'G=ラフネス（白=乾燥/粗い, 黒=濡れ）',
      albedo: 'sRGB 黒〜濃灰。骨材・ひび・補修パッチ・タイヤ摩耗・水たまりの暗色化',
    },
  };
}

// ---------------------------------------------------------------------------
// 2. モルタル壁（クリーム / 暖色 / 灰色 / 風化）共通ジェネレータ
// ---------------------------------------------------------------------------
function genMortarPair(aniso, oA, oB) {
  const S = 512;
  const R = 128;
  const seed = oA.seed;
  const variants = [oA, oB];
  const albs = [new Uint8ClampedArray(S * S * 4), new Uint8ClampedArray(S * S * 4)];
  const rghs = [new Uint8ClampedArray(S * S * 4), new Uint8ClampedArray(S * S * 4)];
  const hgt = new Float32Array(S * S);

  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fMed = field(R, (u, v) => fbm(u, v, 7, 7, 3, seed + 2));
  const fDrip = field(R, (u, v) => fbm(u, v, 22, 2, 2, seed + 3) * 0.65 + fbm(u, v, 48, 3, 2, seed + 4) * 0.35);
  const fPatch = field(R, (u, v) => fbm(u, v, 4, 4, 3, seed + 5));
  const fMold = field(R, (u, v) => fbm(u, v, 9, 9, 2, seed + 6));
  const fStain = field(R, (u, v) => fbm(u, v, 5, 5, 3, seed + 7));
  const fSpeck = field(R, (u, v) => fbm(u, v, 34, 34, 2, seed + 8) * 0.7 + fbm(u, v, 70, 70, 1, seed + 16) * 0.3);
  const fGrain2 = field(256, (u, v) => perlin(u * 92, v * 92, 92, 92, seed + 11));
  const fTrowel = field(256, (u, v) => perlin((u + 0.05 * sampleField(fLow, R, u, v)) * 5, v * 18, 5, 18, seed + 12));
  const fCrack = field(256, (u, v) => {
    const low = sampleField(fLow, R, u, v);
    return perlin((u + 0.05 * low) * 4, v * 4, 4, 4, seed + 15);
  });

  // 高さ用の平均パラメータ（2 色で共通の法線マップ）
  const hWeather = (oA.weather + oB.weather) * 0.5;
  const hPeel = (oA.peelAmt + oB.peelAmt) * 0.5;
  const hCrack = (oA.crackAmt + oB.crackAmt) * 0.5;
  const hMold = (oA.moldAmt + oB.moldAmt) * 0.5;
  const hTrowel = (oA.trowel + oB.trowel) * 0.5;

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const med = sampleField(fMed, R, u, v);
      const dripF = sampleField(fDrip, R, u, v);
      const patchF = sampleField(fPatch, R, u, v);
      const moldF = sampleField(fMold, R, u, v);
      const stainF = sampleField(fStain, R, u, v);
      const speck = sampleField(fSpeck, R, u, v);

      const grain = perlin(u * 190, v * 190, 190, 190, seed + 10);
      const grain2 = sampleField(fGrain2, 256, u, v);
      const trowelN = sampleField(fTrowel, 256, u, v);
      const crackRaw = 1 - sstep(0.0, 0.012 + 0.004 * med, Math.abs(sampleField(fCrack, 256, u, v)));

      const dripRaw = sstep(0.04, 0.52, dripF);
      const stainRaw = sstep(0.05, 0.5, stainF + 0.25 * med);
      const moldRaw = sstep(0.04, 0.42, moldF) * sstep(0.08, 0.5, speck + 0.15 * grain);
      const peelRaw = sstep(0.28, 0.32, patchF + 0.07 * med + 0.02 * grain2);

      for (let k = 0; k < 2; k++) {
        const o = variants[k];
        const weather = o.weather;
        const dripAmt = dripRaw * (0.35 + 0.65 * weather);
        const stainAmt = stainRaw * (0.35 + 0.65 * weather);
        const moldAmt = moldRaw * (0.22 + 0.78 * weather) * o.moldAmt;
        const peel = o.peelAmt * peelRaw;
        const crack = o.crackAmt * crackRaw;

        let lum = 1 + 0.06 * low + 0.04 * med + 0.022 * grain + 0.014 * grain2;
        lum += 0.024 * trowelN * o.trowel;
        lum *= 1 - 0.02 * dripAmt;

        const c = [o.base[0] * lum, o.base[1] * lum, o.base[2] * lum];
        mixc(c, o.stain, stainAmt * 0.3);
        mixc(c, o.streak, dripAmt * 0.55);
        mixc(c, o.alt, peel * 0.8);
        mixc(c, o.mold, moldAmt * 0.72);
        const sp = grain * 13 + grain2 * 7;
        c[0] += sp;
        c[1] += sp;
        c[2] += sp * 0.96;
        c[0] -= crack * 26;
        c[1] -= crack * 24;
        c[2] -= crack * 22;
        const alb = albs[k];
        alb[i4] = c[0];
        alb[i4 + 1] = c[1];
        alb[i4 + 2] = c[2];
        alb[i4 + 3] = 255;

        const ro = 0.9 + 0.04 * low - 0.07 * dripAmt - 0.04 * peel + 0.02 * grain2 - 0.03 * moldAmt;
        setRgh(rghs[k], i4, Math.max(0.8, Math.min(0.95, ro)));
      }

      const hDrip = dripRaw * (0.35 + 0.65 * hWeather);
      const hMoldAmt = moldRaw * (0.22 + 0.78 * hWeather) * hMold;
      const hPeelAmt = hPeel * peelRaw;
      let h = 0.5 + 0.1 * trowelN * hTrowel + 0.07 * grain + 0.045 * grain2 + 0.05 * med - 0.03 * hDrip;
      h -= hPeelAmt * 0.16;
      h -= hCrack * crackRaw * 0.34;
      h -= hMoldAmt * 0.012;
      hgt[idx] = clamp01(h);
    }
  }

  const nrm = normalFromHeight(hgt, S, 1.7);
  const normalMap = dataTexture(nrm, S, S, THREE.NoColorSpace, aniso, oA.name + '_' + oB.name + '_normal');
  normalMap.userData.tileMeters = 1.6;
  const out = {};
  for (let k = 0; k < 2; k++) {
    const o = variants[k];
    const map = dataTexture(albs[k], S, S, THREE.SRGBColorSpace, aniso, o.name + '_map');
    const roughnessMap = dataTexture(rghs[k], S, S, THREE.NoColorSpace, aniso, o.name + '_rough');
    map.userData.tileMeters = 1.6;
    roughnessMap.userData.tileMeters = 1.6;
    out[k === 0 ? 'a' : 'b'] = { map, normalMap, roughnessMap, tileMeters: 1.6 };
  }
  return out;
}

// ---------------------------------------------------------------------------
// 3. 白漆喰 / スタッコ
// ---------------------------------------------------------------------------
function genPlaster(aniso) {
  const S = 512;
  const R = 128;
  const seed = 5100;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);

  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fDrip = field(R, (u, v) => fbm(u, v, 20, 2, 2, seed + 3) * 0.6 + fbm(u, v, 46, 3, 2, seed + 4) * 0.4);
  const fStain = field(R, (u, v) => fbm(u, v, 5, 5, 3, seed + 5));
  const fMold = field(R, (u, v) => fbm(u, v, 10, 10, 2, seed + 6));
  const fG2 = field(256, (u, v) => perlin(u * 84, v * 84, 84, 84, seed + 11));
  const fTrowel = field(256, (u, v) => perlin((u + 0.06 * sampleField(fLow, R, u, v)) * 4, v * 14, 4, 14, seed + 13));
  const fSpeck2 = field(256, (u, v) => perlin(u * 120, v * 120, 120, 120, seed + 14));
  const fCrack = field(256, (u, v) => {
    const low = sampleField(fLow, R, u, v);
    return perlin((u + 0.035 * low) * 5, (v + 0.035 * low) * 5, 5, 5, seed + 15);
  });

  const base = [230, 225, 213];
  const stain = [196, 186, 168];
  const streak = [156, 152, 144];
  const moldCol = [70, 76, 62];

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const dripF = sampleField(fDrip, R, u, v);
      const stainF = sampleField(fStain, R, u, v);
      const moldF = sampleField(fMold, R, u, v);

      // 砂粒感の強いスタッコ
      const g1 = perlin(u * 200, v * 200, 200, 200, seed + 10);
      const g2 = sampleField(fG2, 256, u, v);
      const trowelN = sampleField(fTrowel, 256, u, v);
      const dripAmt = sstep(0.05, 0.55, dripF) * 0.55;
      const stainAmt = sstep(0.08, 0.5, stainF + 0.2 * low) * 0.4;
      const speck = sampleField(fMold, R, u, v) + 0.25 * sampleField(fSpeck2, 256, u, v);
      const moldAmt = sstep(0.1, 0.45, moldF) * sstep(0.16, 0.55, speck) * 0.35;
      const crackN = sampleField(fCrack, 256, u, v);
      const crack = (1 - sstep(0.0, 0.012, Math.abs(crackN))) * 0.35;

      let lum = 1 + 0.05 * low + 0.03 * g2 + 0.028 * g1 + 0.02 * trowelN;
      const c = [base[0] * lum, base[1] * lum, base[2] * lum];
      mixc(c, stain, stainAmt * 0.5);
      mixc(c, streak, dripAmt * 0.5);
      mixc(c, moldCol, moldAmt * 0.5);
      const sp = g1 * 14 + g2 * 6;
      c[0] += sp;
      c[1] += sp;
      c[2] += sp * 0.95;
      c[0] -= crack * 18;
      c[1] -= crack * 17;
      c[2] -= crack * 15;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      let h = 0.5 + 0.13 * g1 + 0.09 * g2 + 0.06 * trowelN - 0.03 * dripAmt - crack * 0.3;
      hgt[idx] = clamp01(h);

      const ro = 0.91 + 0.03 * low - 0.05 * dripAmt - 0.03 * moldAmt + 0.02 * g2;
      setRgh(rgh, i4, Math.max(0.82, Math.min(0.96, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 1.9, aniso, 1.5, 'plasterWhite');
}

// ---------------------------------------------------------------------------
// 4. 打ち放しコンクリート（型枠パネルの継ぎ目・タイ孔・汚れ・雨だれ）
// ---------------------------------------------------------------------------
function genConcrete(aniso) {
  const S = 512;
  const R = 128;
  const seed = 6200;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);

  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fMed = field(R, (u, v) => fbm(u, v, 8, 8, 3, seed + 2));
  const fStain = field(R, (u, v) => fbm(u, v, 5, 5, 3, seed + 3));
  const fEff = field(R, (u, v) => fbm(u, v, 4, 4, 3, seed + 4));
  const fDrip = field(R, (u, v) => fbm(u, v, 26, 2, 2, seed + 5) * 0.65 + fbm(u, v, 52, 3, 2, seed + 6) * 0.35);
  const fG2 = field(256, (u, v) => perlin(u * 70, v * 70, 70, 70, seed + 11));
  const fBoard = field(256, (u, v) => perlin((u + u * 0) * 8, v * 44, 8, 44, seed + 21));

  const cols = 2;
  const rows = 4;
  const base = [152, 152, 148];
  const damp = [102, 104, 100];
  const chalk = [196, 194, 186];
  const seamCol = [84, 84, 82];
  const holeCol = [66, 64, 60];
  const dirt = [104, 102, 96];

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const med = sampleField(fMed, R, u, v);
      const stainF = sampleField(fStain, R, u, v);
      const effF = sampleField(fEff, R, u, v);
      const dripF = sampleField(fDrip, R, u, v);

      const g1 = perlin(u * 190, v * 190, 190, 190, seed + 10);
      const g2 = sampleField(fG2, 256, u, v);

      // 型枠パネル（2 列 × 4 段）
      const gu = u * cols;
      const gv = v * rows;
      const cu = Math.floor(gu);
      const cv = Math.floor(gv);
      const fu = gu - cu;
      const fv = gv - cv;
      const du = Math.min(fu, 1 - fu) / cols;
      const dv = Math.min(fv, 1 - fv) / rows;
      const seamD = Math.min(du, dv);
      const seam = 1 - sstep(0.0022, 0.0052, seamD + 0.0006 * med);
      // タイ孔（パネル中央）
      const hx = (fu - 0.5) / cols;
      const hy = (fv - 0.5) / rows;
      const hd = Math.sqrt(hx * hx + hy * hy);
      const hole = 1 - sstep(0.0055, 0.0105, hd + 0.0012 * med);
      const holeRim = sstep(0.007, 0.014, hd) * (1 - sstep(0.014, 0.024, hd));

      const panelTone = (hash01(cu, cv, seed + 20) - 0.5) * 0.07;
      const boardGrain = sampleField(fBoard, 256, (u + cu * 0.046) % 1, (v + cv * 0.016) % 1);

      const st = sstep(0.02, 0.48, stainF + 0.2 * low) * 0.55;
      const ef = sstep(0.12, 0.5, effF + 0.15 * med) * 0.5;
      const dripAmt = sstep(0.05, 0.52, dripF) * 0.6;

      const lum = 1 + 0.09 * low + 0.05 * med + panelTone + 0.022 * g1 + 0.014 * g2 + 0.02 * boardGrain;
      const c = [base[0] * lum, base[1] * lum, base[2] * lum];
      mixc(c, damp, st * 0.5);
      mixc(c, chalk, ef * 0.42);
      mixc(c, dirt, dripAmt * 0.45);
      mixc(c, [118, 92, 62], dripAmt * st * 0.3);
      // 型枠板の木目っぽい筋
      const bg = boardGrain * 5;
      c[0] += bg;
      c[1] += bg;
      c[2] += bg;
      mixc(c, seamCol, seam * 0.85);
      mixc(c, holeCol, hole * 0.9);
      c[0] -= holeRim * 12;
      c[1] -= holeRim * 12;
      c[2] -= holeRim * 12;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      let h = 0.58 + 0.05 * low + 0.03 * med + 0.05 * g1 + 0.03 * g2 + 0.016 * boardGrain;
      h -= seam * 0.2;
      h -= hole * 0.42;
      h += holeRim * 0.05;
      hgt[idx] = clamp01(h);

      const ro = 0.88 + 0.03 * low - 0.08 * st - 0.06 * dripAmt - 0.05 * ef + 0.02 * g2;
      setRgh(rgh, i4, Math.max(0.78, Math.min(0.94, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 2.5, aniso, 1.8, 'concrete');
}

// ---------------------------------------------------------------------------
// 5. コンクリートブロック塀（4 列 × 8 段、目地・欠け・汚れ・苔。512 タイル可能）
// ---------------------------------------------------------------------------
function genBlockWalls(aniso) {
  const S = 512;
  const R = 128;
  const seed = 7000;
  const mossAmts = [0.42, 1.0];
  const names = ['blockWall', 'blockWallMoss'];
  const albs = [new Uint8ClampedArray(S * S * 4), new Uint8ClampedArray(S * S * 4)];
  const rghs = [new Uint8ClampedArray(S * S * 4), new Uint8ClampedArray(S * S * 4)];
  const hgt = new Float32Array(S * S);

  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fMed = field(R, (u, v) => fbm(u, v, 8, 8, 3, seed + 2));
  const fWob = field(R, (u, v) => fbm(u, v, 6, 6, 2, seed + 3));
  const fStain = field(R, (u, v) => fbm(u, v, 4, 4, 3, seed + 4));
  const fDrip = field(R, (u, v) => fbm(u, v, 24, 2, 2, seed + 5) * 0.65 + fbm(u, v, 46, 3, 2, seed + 6) * 0.35);
  const fMoss = field(R, (u, v) => fbm(u, v, 5, 5, 3, seed + 7));
  const fG2 = field(256, (u, v) => perlin(u * 80, v * 80, 80, 80, seed + 11));
  const fEdgeN = field(256, (u, v) => perlin(u * 96, v * 96, 96, 96, seed + 12));

  const cols = 3;
  const rows = 6;
  const blockBase = [148, 147, 141];
  const jointCol = [158, 153, 142];
  const mossLight = [86, 108, 52];
  const mossDark = [42, 60, 32];
  const grimeCol = [86, 90, 80];
  const chipCol = [178, 174, 164];

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const med = sampleField(fMed, R, u, v);
      const wob = sampleField(fWob, R, u, v);
      const stainF = sampleField(fStain, R, u, v);
      const dripF = sampleField(fDrip, R, u, v);
      const mossF = sampleField(fMoss, R, u, v);

      const g1 = perlin(u * 190, v * 190, 190, 190, seed + 10);
      const g2 = sampleField(fG2, 256, u, v);
      const edgeN = sampleField(fEdgeN, 256, u, v);

      // ブロック割り（奇数段は半個ずらし）
      const rowF = v * rows + 0.042 * wob;
      const rowI = Math.floor(rowF);
      const fy = rowF - rowI;
      const bi = ((rowI % rows) + rows) % rows;
      const colF = u * cols + (bi & 1) * 0.5;
      const colI = Math.floor(colF);
      const fx = colF - colI;
      const bj = ((colI % cols) + cols) % cols;

      const cellTone = hash01(bj, bi, seed + 20);
      const cellTone2 = hash01(bj + 31, bi + 17, seed + 21);

      const dx = Math.min(fx, 1 - fx) / cols;
      const dy = Math.min(fy, 1 - fy) / rows;
      const dist = Math.min(dx, dy) + 0.0011 * edgeN;
      const bead = sstep(0.0042, 0.011, dist); // 1=ブロック面, 0=目地
      const joint = 1 - sstep(0.0018, 0.0052, dist);

      const poreN = perlin(u * 160, v * 160, 160, 160, seed + 22);
      const pore = sstep(0.44, 0.62, poreN) * bead;
      const cx = Math.min(fx, 1 - fx) / cols;
      const cy = Math.min(fy, 1 - fy) / rows;
      const chipR = 0.032 + 0.034 * cellTone2;
      const chip = cellTone2 > 0.55 ? 1 - sstep(chipR * 0.25, chipR, Math.hypot(cx, cy) + 0.008 * med) : 0;

      let faceH =
        0.62 +
        0.06 * (cellTone - 0.5) +
        0.05 * low +
        0.04 * med +
        0.05 * g1 +
        0.03 * g2 +
        0.05 * Math.sin(fx * Math.PI) * Math.sin(fy * Math.PI);
      faceH -= pore * 0.1;
      faceH -= chip * 0.17;
      const jointH = 0.18 + 0.05 * med + 0.03 * g2 + 0.02 * g1;
      hgt[idx] = clamp01(mix(jointH, faceH, bead));

      const grimeRaw = sstep(0.02, 0.46, stainF + 0.25 * med);
      const dripRaw = sstep(0.06, 0.5, dripF);
      const mossField = mossF + 0.2 * med + 0.12 * g2;
      const lum = 1 + 0.1 * low + 0.055 * med + 0.04 * (cellTone - 0.5) + 0.032 * g1 + 0.02 * g2;
      const warm = (cellTone2 - 0.5) * 14;
      const jl = 1 + 0.05 * med + 0.03 * g1;
      const sp = g1 * 10 + g2 * 6;

      for (let k = 0; k < 2; k++) {
        const m = mossAmts[k];
        const grime = grimeRaw * (0.4 + 0.6 * m);
        const dripAmt = dripRaw * (0.45 + 0.55 * m);
        const mossBase = sstep(0.02 - 0.12 * m, 0.34 - 0.12 * m, mossField);
        const moss = clamp01(
          mossBase * (0.25 + 0.75 * joint + 0.35 * (1 - bead)) * m * 1.15 + joint * m * 0.25 * sstep(0.0, 0.3, mossF + 0.3)
        );
        const blackSpot = sstep(0.1, 0.4, mossF) * sstep(0.34, 0.54, poreN) * m;

        const block = [blockBase[0] * lum + warm, blockBase[1] * lum + warm * 0.9, blockBase[2] * lum + warm * 0.7];
        block[0] -= pore * 22;
        block[1] -= pore * 22;
        block[2] -= pore * 20;
        mixc(block, grimeCol, grime * 0.55);
        mixc(block, [92, 98, 90], dripAmt * 0.5);
        mixc(block, chipCol, chip * 0.7);

        const jointC = [jointCol[0] * jl, jointCol[1] * jl, jointCol[2] * jl];
        mixc(jointC, [112, 112, 102], sstep(0.0, 0.5, med) * 0.4);

        const c = [mix(jointC[0], block[0], bead), mix(jointC[1], block[1], bead), mix(jointC[2], block[2], bead)];
        mixc(c, mossLight, moss * 0.68);
        mixc(c, mossDark, moss * sstep(0.35, 0.8, poreN) * 0.55);
        mixc(c, [40, 44, 38], blackSpot * 0.6);
        c[0] += sp;
        c[1] += sp;
        c[2] += sp * 0.95;
        const alb = albs[k];
        alb[i4] = c[0];
        alb[i4 + 1] = c[1];
        alb[i4 + 2] = c[2];
        alb[i4 + 3] = 255;

        let ro = mix(0.93, 0.89 + 0.03 * low + 0.02 * g1 - 0.03 * (cellTone - 0.5), bead);
        ro -= 0.08 * dripAmt + 0.06 * grime;
        ro = mix(ro, 0.9, moss * 0.8);
        setRgh(rghs[k], i4, Math.max(0.76, Math.min(0.95, ro)));
      }
    }
  }

  const nrm = normalFromHeight(hgt, S, 3.0);
  const normalMap = dataTexture(nrm, S, S, THREE.NoColorSpace, aniso, 'blockWall_normal');
  normalMap.userData.tileMeters = 1.6;
  const out = {};
  for (let k = 0; k < 2; k++) {
    const map = dataTexture(albs[k], S, S, THREE.SRGBColorSpace, aniso, names[k] + '_map');
    const roughnessMap = dataTexture(rghs[k], S, S, THREE.NoColorSpace, aniso, names[k] + '_rough');
    map.userData.tileMeters = 1.6;
    roughnessMap.userData.tileMeters = 1.6;
    out[k === 0 ? 'a' : 'b'] = { map, normalMap, roughnessMap, tileMeters: 1.6 };
  }
  return out;
}

// ---------------------------------------------------------------------------
// 6. 石積み（4 段の不規則な石、目地・苔・地衣類）
// ---------------------------------------------------------------------------
function genStone(aniso) {
  const S = 512;
  const R = 128;
  const seed = 9300;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);

  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fMed = field(R, (u, v) => fbm(u, v, 9, 9, 3, seed + 2));
  const fLichen = field(R, (u, v) => fbm(u, v, 6, 6, 3, seed + 3));
  const fMoss = field(R, (u, v) => fbm(u, v, 7, 7, 2, seed + 4));
  const fG2 = field(256, (u, v) => perlin(u * 80, v * 80, 80, 80, seed + 11));
  const fChisel = field(256, (u, v) => perlin(u * 64, v * 20, 64, 20, seed + 12));

  const rowBase = [0, 0.24, 0.52, 0.77];
  const rowWidths = [
    [0.34, 0.3, 0.36],
    [0.24, 0.44, 0.32],
    [0.42, 0.28, 0.3],
    [0.3, 0.34, 0.36],
  ];
  const pal = [
    [138, 134, 126],
    [118, 123, 126],
    [152, 140, 122],
    [106, 104, 98],
    [130, 120, 110],
    [144, 142, 134],
  ];
  const lichenCol = [164, 168, 146];
  const mossCol = [58, 78, 40];

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const med = sampleField(fMed, R, u, v);
      const lichenF = sampleField(fLichen, R, u, v);
      const mossF = sampleField(fMoss, R, u, v);

      const g1 = perlin(u * 160, v * 160, 160, 160, seed + 10);
      const g2 = sampleField(fG2, 256, u, v);
      const chisel = sampleField(fChisel, 256, u, v);

      // 段境界（u 方向に周期的なゆらぎ）
      const b0 = rowBase[0] + 0.011 * perlin(u * 5, 0.3, 5, 7, seed + 20);
      const b1 = rowBase[1] + 0.011 * perlin(u * 5, 1.6, 5, 7, seed + 21);
      const b2 = rowBase[2] + 0.011 * perlin(u * 5, 2.9, 5, 7, seed + 22);
      const b3 = rowBase[3] + 0.011 * perlin(u * 5, 4.2, 5, 7, seed + 23);

      let vv = v;
      if (vv < b0) vv += 1;
      if (vv >= 1 + b0) vv -= 1;
      const tops = [b0, b1, b2, b3];
      const bots = [b1, b2, b3, 1 + b0];
      let ri = 3;
      let vloc = 0;
      let hloc = 1;
      for (let r = 0; r < 4; r++) {
        if (vv >= tops[r] && vv < bots[r]) {
          ri = r;
          vloc = vv - tops[r];
          hloc = bots[r] - tops[r];
          break;
        }
      }
      const w = rowWidths[ri];
      const c0 = 0.012 * perlin(vv * 6, ri * 1.7 + 0.3, 6, 9, seed + 40 + ri);
      const c1 = w[0] + 0.012 * perlin(vv * 6, ri * 1.7 + 1.9, 6, 9, seed + 41 + ri);
      const c2 = w[0] + w[1] + 0.012 * perlin(vv * 6, ri * 1.7 + 3.4, 6, 9, seed + 42 + ri);
      let uu = u;
      if (uu < c0) uu += 1;
      if (uu >= 1 + c0) uu -= 1;
      let ci = 2;
      let uloc = 0;
      let wloc = 1;
      if (uu < c1) {
        ci = 0;
        uloc = uu - c0;
        wloc = c1 - c0;
      } else if (uu < c2) {
        ci = 1;
        uloc = uu - c1;
        wloc = c2 - c1;
      } else {
        ci = 2;
        uloc = uu - c2;
        wloc = 1 + c0 - c2;
      }
      const dx = Math.min(uloc, wloc - uloc);
      const dy = Math.min(vloc, hloc - vloc);
      const dist = Math.min(dx, dy) + 0.0025 * med;
      const stoneM = sstep(0.007, 0.03, dist);
      const bulge = sstep(0.02, 0.11, dist);

      const cellHash = hash01(ci + ri * 7, ri + 3, seed + 60);
      const cellHash2 = hash01(ci + 11, ri + 19, seed + 61);
      const pi = Math.floor(cellHash * 6) % 6;
      const pc = pal[pi];
      const tone = 1.08 + 0.12 * low + 0.07 * med + 0.06 * g1 + 0.18 * (cellHash2 - 0.5);

      // 石の表面色（左上からの光で丸みを焼き込む）
      const bulgeShade = 0.84 + 0.26 * bulge;
      const stone = [pc[0] * tone * bulgeShade, pc[1] * tone * bulgeShade, pc[2] * tone * bulgeShade];
      const ch = chisel * 8;
      stone[0] += ch;
      stone[1] += ch;
      stone[2] += ch;
      // 地衣類
      const lichen = sstep(0.1, 0.45, lichenF + 0.2 * g2) * stoneM * 0.36;
      mixc(stone, lichenCol, lichen);
      // 濡れ・汚れ
      mixc(stone, [92, 86, 76], sstep(0.05, 0.45, mossF) * 0.22 * stoneM);

      // 目地（土・砂）
      const jl = 1 + 0.06 * med + 0.04 * g1;
      const jointC = [100 * jl, 92 * jl, 78 * jl];
      const c = [mix(jointC[0], stone[0], stoneM), mix(jointC[1], stone[1], stoneM), mix(jointC[2], stone[2], stoneM)];
      // 目地と石の縁の苔
      const moss = clamp01(sstep(0.06, 0.4, mossF + 0.2 * g2) * (1 - stoneM * 0.86) * 0.85 + sstep(0.08, 0.36, mossF) * 0.1 * (1 - bulge));
      mixc(c, mossCol, moss * 0.55);
      // 細かい粒
      const sp = g1 * 11 + g2 * 7;
      c[0] += sp;
      c[1] += sp;
      c[2] += sp * 0.95;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const stoneH = 0.52 + 0.22 * bulge + 0.07 * (cellHash2 - 0.5) + 0.06 * low + 0.05 * g1 + 0.03 * g2 + 0.02 * chisel;
      const jointH = 0.14 + 0.06 * med + 0.04 * g1;
      hgt[idx] = clamp01(mix(jointH, stoneH, stoneM));

      let ro = mix(0.93, 0.85 + 0.03 * low + 0.02 * g1 + 0.03 * (cellHash2 - 0.5), stoneM);
      ro -= 0.06 * sstep(0, 0.45, mossF) * stoneM;
      ro = mix(ro, 0.9, moss * 0.8);
      setRgh(rgh, i4, Math.max(0.76, Math.min(0.95, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 3.0, aniso, 1.6, 'stone');
}

// ---------------------------------------------------------------------------
// 7. 和瓦（桟瓦）: 4 列 × 4 段、釉薬の艶ムラ・苔・汚れ。3 色バリエーション
// ---------------------------------------------------------------------------
const ROOF_PALETTES = [
  { key: 'main', name: 'roofTile', dark: [38, 41, 46], base: [72, 76, 82], light: [120, 124, 128] },
  { key: 'dark', name: 'roofTileDark', dark: [21, 23, 27], base: [43, 46, 51], light: [78, 82, 88] },
  { key: 'brown', name: 'roofTileBrown', dark: [40, 25, 20], base: [90, 55, 38], light: [142, 86, 56] },
];

function genRoofTiles(aniso) {
  const S = 512;
  const R = 128;
  const seed = 10400;
  const albs = [new Uint8ClampedArray(S * S * 4), new Uint8ClampedArray(S * S * 4), new Uint8ClampedArray(S * S * 4)];
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);

  const fGlaze = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fMoss = field(R, (u, v) => fbm(u, v, 5, 5, 3, seed + 2));
  const fTone = field(R, (u, v) => fbm(u, v, 2, 2, 2, seed + 3));
  const fGrain2 = field(256, (u, v) => perlin(u * 58, v * 58, 58, 58, seed + 31));

  const cols = 4;
  const rows = 4;

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const glaze = sampleField(fGlaze, R, u, v);
      const mossF = sampleField(fMoss, R, u, v);
      const toneF = sampleField(fTone, R, u, v);
      const grain2 = sampleField(fGrain2, 256, u, v);

      const gf = u * cols;
      const ci = Math.floor(gf);
      const fx = gf - ci;
      const col = ((ci % cols) + cols) % cols;
      const rf = v * rows;
      const ri = Math.floor(rf);
      const fy = rf - ri;
      const rowI = ((ri % rows) + rows) % rows;

      const h1 = hash01(col, rowI, seed + 20);
      const h2 = hash01(col + 17, rowI + 31, seed + 21);

      const grain = perlin(u * 180, v * 180, 180, 180, seed + 30);

      // 横断面: 丸瓦の盛り上がり（fx≈0.13）+ 平瓦の浅い凹み
      const rx = (fx - 0.13) / 0.145;
      const roll = Math.abs(rx) < 1 ? Math.sqrt(1 - rx * rx) : 0;
      const panW = clamp01((fx - 0.275) / 0.725);
      const pan = Math.sin(panW * Math.PI);
      const prof = 0.48 + 0.46 * Math.pow(roll, 0.72) - 0.09 * pan;

      // 縦断面: 上の段の小口が下の段に重なる
      const vprof = 0.4 + 0.3 * sstep(0.02, 0.8, fy);
      const lip = sstep(0.78, 0.88, fy) * (1 - sstep(0.965, 0.995, fy));

      // 重なりの影・目地
      const gapTop = 1 - sstep(0.0, 0.085, fy);
      const bottomEdge = 1 - sstep(0.0, 0.024, 1 - fy);
      const seamX = 1 - sstep(0.0, 0.026, Math.abs(fx - 0.275));
      const edgeX = 1 - sstep(0.0, 0.03, 1 - fx);
      const crease = Math.max(seamX * 0.7, edgeX * 0.85, bottomEdge * 0.8);

      const valley = sstep(0.3, 0.6, fx) * (1 - sstep(0.84, 0.99, fx));
      const damp = sstep(0.02, 0.46, mossF + 0.24 * grain2 + 0.1 * toneF);
      const mossMask = clamp01(damp * (0.22 + 0.62 * valley + 0.6 * gapTop) * (0.55 + 0.45 * h2));
      const dirt = clamp01(gapTop * 0.75 + valley * 0.2 + 0.22 * sstep(-0.1, 0.4, -mossF));
      const lichen = sstep(0.22, 0.5, grain + 0.2 * grain2) * sstep(0.05, 0.4, mossF + 0.2 * toneF) * 0.35;

      // 釉薬の色ムラ（タイルごと + 大きなうねり + 微細な斑）
      const t = clamp01(0.5 + 0.5 * (glaze * 0.72 + 0.42 * (h1 - 0.5) + 0.26 * (h2 - 0.5) + 0.2 * grain2 + 0.12 * toneF));
      const kLo = sstep(0, 0.52, t);
      const hi = sstep(0.5, 0.96, t);
      const crest = roll * roll;
      const sheen = sstep(0.42, 0.8, t + 0.15 * grain2) * 18 + crest * 15;

      // 瓦の丸みを焼き込む陰影（左上からの光を想定）
      const rollShade = -rx * Math.pow(Math.max(0, roll), 0.6) * 0.4;
      const panShade = -0.12 * Math.cos(panW * Math.PI) * pan;
      const lipHi = sstep(0.78, 0.86, fy) * (1 - sstep(0.9, 0.975, fy)) * 0.16;
      const rollBaseShadow = sstep(0.135, 0.27, fx) * (1 - sstep(0.28, 0.38, fx));
      const shade = 1 + rollShade + panShade + lipHi - 0.34 * gapTop - 0.08 * valley - 0.08 * rollBaseShadow - 0.05 * (1 - Math.min(1, fy / 0.1));
      const mossDarkT = sstep(0.2, 0.6, grain2) * 0.5;
      const sp = grain * 6;

      for (let k = 0; k < 3; k++) {
        const pal = ROOF_PALETTES[k];
        const c0 = mix(pal.dark[0], pal.base[0], kLo);
        const c1 = mix(pal.dark[1], pal.base[1], kLo);
        const c2 = mix(pal.dark[2], pal.base[2], kLo);
        let r = mix(mix(c0, pal.light[0], hi) * shade + sheen, 30, dirt * 0.42);
        let g = mix(mix(c1, pal.light[1], hi) * shade + sheen, 28, dirt * 0.42);
        let b = mix(mix(c2, pal.light[2], hi) * shade + sheen, 24, dirt * 0.42);
        r = mix(r, 150, lichen * 0.5);
        g = mix(g, 150, lichen * 0.5);
        b = mix(b, 136, lichen * 0.5);
        r = mix(r, 58, mossMask * 0.68);
        g = mix(g, 76, mossMask * 0.68);
        b = mix(b, 42, mossMask * 0.68);
        r = mix(r, 34, mossMask * mossDarkT);
        g = mix(g, 46, mossMask * mossDarkT);
        b = mix(b, 28, mossMask * mossDarkT);
        r = mix(r, 14, crease * 0.6);
        g = mix(g, 13, crease * 0.6);
        b = mix(b, 12, crease * 0.6);
        const alb = albs[k];
        alb[i4] = r + sp;
        alb[i4 + 1] = g + sp;
        alb[i4 + 2] = b + sp;
        alb[i4 + 3] = 255;
      }

      let h = prof * 0.78 + vprof * 0.42 + lip * 0.16;
      h += (h1 - 0.5) * 0.09 + (h2 - 0.5) * 0.04;
      h -= gapTop * 0.1 + seamX * 0.04;
      h += 0.016 * grain + 0.014 * grain2 + 0.03 * mossMask;
      hgt[idx] = clamp01(h);

      let ro = mix(0.34, 0.54, 0.5 + 0.5 * glaze) + 0.07 * grain2 + 0.04 * grain;
      ro += 0.1 * sstep(0.58, 0.92, h1) + 0.05 * dirt;
      ro = mix(ro, 0.8, dirt * 0.55);
      ro = mix(ro, 0.88, mossMask);
      ro = mix(ro, 0.85, crease * 0.7);
      setRgh(rgh, i4, Math.max(0.24, Math.min(0.92, ro)));
    }
  }
  const nrm = normalFromHeight(hgt, S, 2.9);
  const normalMap = dataTexture(nrm, S, S, THREE.NoColorSpace, aniso, 'japaneseRoofTile_normal');
  const roughnessMap = dataTexture(rgh, S, S, THREE.NoColorSpace, aniso, 'japaneseRoofTile_rough');
  normalMap.userData.tileMeters = 1.2;
  roughnessMap.userData.tileMeters = 1.2;
  const out = {};
  for (let k = 0; k < 3; k++) {
    const pal = ROOF_PALETTES[k];
    const map = dataTexture(albs[k], S, S, THREE.SRGBColorSpace, aniso, pal.name + '_map');
    map.userData.tileMeters = 1.2;
    out[pal.key] = { map, normalMap, roughnessMap, tileMeters: 1.2 };
  }
  return out;
}

// ---------------------------------------------------------------------------
// 8. 折板・瓦棒葺き金属屋根（縦の立ち上がり + 塗装の白化・雨だれ・錆）
// ---------------------------------------------------------------------------
function genRoofMetal(aniso) {
  const S = 512;
  const R = 128;
  const seed = 12800;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);

  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fChalk = field(R, (u, v) => fbm(u, v, 5, 5, 3, seed + 2));
  const fRust = field(R, (u, v) => fbm(u, v, 8, 8, 3, seed + 3));
  const fDrip = field(R, (u, v) => fbm(u, v, 28, 2, 2, seed + 4) * 0.65 + fbm(u, v, 54, 3, 2, seed + 5) * 0.35);
  const fG2 = field(256, (u, v) => perlin(u * 70, v * 70, 70, 70, seed + 11));
  const fScratch = field(256, (u, v) => perlin(u * 4, v * 40, 4, 40, seed + 12));

  const ribs = 4;
  const paint = [124, 130, 136];
  const chalkC = [176, 178, 174];
  const dirtC = [84, 88, 88];
  const rustC = [148, 86, 44];

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const chalkF = sampleField(fChalk, R, u, v);
      const rustF = sampleField(fRust, R, u, v);
      const dripF = sampleField(fDrip, R, u, v);

      const g1 = perlin(u * 180, v * 180, 180, 180, seed + 10);
      const g2 = sampleField(fG2, 256, u, v);

      const fu = u * ribs;
      const ri = Math.floor(fu);
      const fx = fu - ri;
      const ribIdx = ((ri % ribs) + ribs) % ribs;
      const ribTone = hash01(ribIdx, 3, seed + 20);

      // 立ち上がり（幅 0.17 セル、頂部は少し丸い）
      const dxr = Math.abs(fx - 0.5);
      let rib = 1 - sstep(0.045, 0.09, dxr + 0.008 * low);
      rib *= 1 - 0.12 * sstep(0, 0.03, dxr);
      // パン部の油缶現象（ゆるい波打ち）+ パネルごとの反り
      const panX = Math.min(dxr, 1 - dxr);
      const sag = Math.sin(panX * Math.PI * 2) * 0.5 + 0.5; // 0..1
      const panelWarp = 0.5 + 0.5 * Math.sin(v * TAU + ribTone * 6 + 0.4 * low);
      const ribBaseShadow = sstep(0.085, 0.16, dxr) * 0 + (1 - sstep(0.09, 0.15, dxr)) * sstep(0.075, 0.095, dxr);

      const chalkAmt = sstep(0.0, 0.45, chalkF + 0.25 * low) * 0.65;
      const dripAmt = sstep(0.06, 0.5, dripF) * 0.55;
      const ribBand = sstep(0.075, 0.13, dxr) * (1 - sstep(0.14, 0.26, dxr));
      const rustAmt = clamp01(sstep(0.06, 0.42, rustF + 0.2 * low) * (0.12 + 0.88 * ribBand) * sstep(-0.1, 0.3, dripF + 0.3) * 0.62);
      const scratchN = sampleField(fScratch, 256, u, v);
      const scratch = (1 - sstep(0.0, 0.02, Math.abs(scratchN))) * 0.5;

      const lum = 1 + 0.07 * low + 0.03 * g2 + 0.02 * g1 + 0.05 * (ribTone - 0.5);
      const c = [paint[0] * lum, paint[1] * lum, paint[2] * lum];
      mixc(c, chalkC, chalkAmt * 0.55);
      mixc(c, dirtC, dripAmt * 0.5 + ribBaseShadow * 0.25);
      mixc(c, rustC, rustAmt * 0.8);
      mixc(c, [206, 208, 204], scratch * 0.25);
      const sp = g1 * 7 + g2 * 5;
      c[0] += sp;
      c[1] += sp;
      c[2] += sp;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      let h = 0.32 + rib * 0.5 + 0.05 * sag * (1 - rib) * panelWarp + 0.025 * (ribTone - 0.5);
      h += 0.02 * low + 0.014 * g1 + 0.01 * g2;
      hgt[idx] = clamp01(h);

      let ro = 0.44 + 0.1 * (0.5 + 0.5 * low) + 0.05 * g2;
      ro = mix(ro, 0.7, chalkAmt * 0.6);
      ro = mix(ro, 0.86, rustAmt * 0.8);
      ro = mix(ro, 0.68, dripAmt * 0.4);
      setRgh(rgh, i4, Math.max(0.32, Math.min(0.92, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 4.2, aniso, 1.0, 'roofMetal');
}

// ---------------------------------------------------------------------------
// 9. 下見板張り（縦板 6 枚）: 木目・節・雨染み。4 色を共通の高さ/法線から生成
// ---------------------------------------------------------------------------
const WOOD_PALETTES = {
  dark: {
    name: 'woodDark', dark: [24, 19, 15], base: [50, 37, 28], light: [82, 60, 42],
    dripCol: [18, 15, 13], knotCol: [30, 21, 14], roughBase: 0.69, dripStr: 0.5, mossAmt: 0, seed: 0,
  },
  brown: {
    name: 'woodBrown', dark: [54, 36, 25], base: [100, 69, 44], light: [140, 98, 62],
    dripCol: [48, 34, 24], knotCol: [54, 34, 20], roughBase: 0.73, dripStr: 0.45, mossAmt: 0, seed: 100,
  },
  weathered: {
    name: 'woodWeathered', dark: [62, 58, 52], base: [116, 110, 99], light: [158, 150, 136],
    dripCol: [50, 48, 42], knotCol: [72, 64, 54], roughBase: 0.8, dripStr: 0.75, mossAmt: 0.55, seed: 200,
  },
  red: {
    name: 'woodRed', dark: [60, 28, 22], base: [110, 52, 37], light: [146, 78, 54],
    dripCol: [46, 22, 18], knotCol: [58, 26, 18], roughBase: 0.71, dripStr: 0.5, mossAmt: 0, seed: 300,
  },
};

function genWoodPlanks(aniso) {
  const S = 512;
  const R = 128;
  const seed = 14200;
  const NB = 6;
  const widths = [0.16, 0.18, 0.15, 0.17, 0.16, 0.18];
  const starts = [0, 0.16, 0.34, 0.49, 0.66, 0.82];

  // 節（板ごとに 1〜2 個、決定的）
  const knotsByBoard = [];
  for (let b = 0; b < NB; b++) {
    const n = hash01(b, 0, seed + 2) > 0.5 ? 2 : 1;
    const arr = [];
    for (let k = 0; k < n; k++) {
      arr.push({
        ku: starts[b] + widths[b] * (0.26 + 0.48 * hash01(b, k + 1, seed + 3)),
        kv: 0.08 + 0.84 * hash01(b + 11, k + 5, seed + 4),
        kr: 0.015 + 0.014 * hash01(b + 21, k + 9, seed + 5),
        ks: 0.65 + 0.35 * hash01(b + 31, k + 13, seed + 6),
      });
    }
    knotsByBoard.push(arr);
  }

  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fDrip = field(R, (u, v) => fbm(u, v, 20, 2, 2, seed + 7) * 0.62 + fbm(u, v, 44, 3, 2, seed + 8) * 0.38);
  const fDamp = field(R, (u, v) => fbm(u, v, 5, 5, 3, seed + 9));
  const fWarp = field(R, (u, v) => fbm(u, v, 3, 3, 2, seed + 10));
  const fG2 = field(256, (u, v) => fbm(u, v, 14, 2, 2, seed + 40));
  const fEdgeN = field(256, (u, v) => perlin(u * 120, v * 120, 120, 120, seed + 12));

  // 共通の高さ・法線
  const hgt = new Float32Array(S * S);
  const g1A = new Float32Array(S * S);
  const g2A = new Float32Array(S * S);
  const dripA = new Float32Array(S * S);
  const knotA = new Float32Array(S * S);
  const seamA = new Float32Array(S * S);
  const edgeA = new Float32Array(S * S);
  const bxA = new Float32Array(S * S);
  const btA = new Float32Array(S * S);
  const dampA = new Float32Array(S * S);
  const lineA = new Float32Array(S * S);
  const grA = new Float32Array(S * S);

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;

      // 板の特定
      let bi = NB - 1;
      for (let b = 0; b < NB; b++) {
        if (u < starts[b] + widths[b]) {
          bi = b;
          break;
        }
      }
      const x0 = starts[bi];
      const bw = widths[bi];
      const bx = (u - x0) / bw;
      const dL = u - x0;
      let dR = x0 + bw - u;
      if (dR < 0) dR += 1;
      const edgeD = Math.min(dL, dR);
      const edgeN = sampleField(fEdgeN, 256, u, v);
      const edgeW = edgeD + 0.0012 * edgeN;
      const seam = 1 - sstep(0.0016, 0.0055, edgeW);
      const edgeT = sstep(0.003, 0.022, edgeW); // 0=板の縁（面取り）, 1=板の中央

      const low = sampleField(fLow, R, u, v);
      const dripF = sampleField(fDrip, R, u, v);
      const dampF = sampleField(fDamp, R, u, v);
      const bwarp = 0.03 * sampleField(fWarp, R, u, v);

      const g1 = fbm(u + bwarp, v, 46, 3, 2, seed + 20 + bi * 7);
      const g2 = sampleField(fG2, 256, u + bwarp * 0.6 + bi * 0.13, v + bi * 0.07);
      const lineN = perlin((u + bwarp) * 84, (v + bwarp * 0.4) * 4, 84, 4, seed + 60 + bi * 5);
      const lineDark = sstep(0.24, 0.46, lineN);
      const gr = perlin(u * 210, v * 210, 210, 210, seed + 90);
      const bt = hash01(bi, 3, seed + 70) - 0.5;

      // 節
      let knot = 0;
      const ks = knotsByBoard[bi];
      for (let k = 0; k < ks.length; k++) {
        const kn = ks[k];
        const kdx = (u - kn.ku) / kn.kr;
        const kdy = (v - kn.kv) / (kn.kr * 1.9);
        const kd = Math.hypot(kdx, kdy) + 0.14 * g1;
        if (kd < 1.25) {
          const core = 1 - sstep(0.12, 0.48, kd);
          const ring = (1 - sstep(0.45, 1.15, kd)) * (0.55 + 0.45 * Math.sin(kd * 21));
          knot = Math.max(knot, (core * 0.95 + ring * 0.4) * kn.ks);
        }
      }
      knotA[idx] = knot;

      const dripAmt = sstep(-0.02, 0.48, dripF) + (1 - sstep(0.0, 0.05, edgeD)) * 0.22 + 0.12 * low;
      const damp = sstep(0.0, 0.4, dampF + 0.15 * g2);

      g1A[idx] = g1;
      g2A[idx] = g2;
      dripA[idx] = clamp01(dripAmt);
      seamA[idx] = seam;
      edgeA[idx] = edgeT;
      bxA[idx] = bx;
      btA[idx] = bt;
      dampA[idx] = damp;
      lineA[idx] = lineDark;
      grA[idx] = gr;

      const cup = hash01(bi + 7, 9, seed + 71) > 0.5 ? 1 : -1;
      let h = 0.64 + 0.035 * Math.sin(bx * Math.PI) * cup + 0.06 * g1 + 0.045 * g2 - 0.018 * lineDark - 0.07 * knot + 0.03 * low;
      h -= (1 - edgeT) * 0.13;
      h = mix(h, 0.1 + 0.02 * edgeN, seam);
      hgt[idx] = clamp01(h);
    }
  }

  const nrm = normalFromHeight(hgt, S, 2.3);
  const normalMap = dataTexture(nrm, S, S, THREE.NoColorSpace, aniso, 'woodPlank_normal');
  normalMap.userData.tileMeters = 1.2;

  const out = {};
  for (const key of Object.keys(WOOD_PALETTES)) {
    const p = WOOD_PALETTES[key];
    const alb = new Uint8ClampedArray(S * S * 4);
    const rgh = new Uint8ClampedArray(S * S * 4);
    for (let y = 0; y < S; y++) {
      const v = (y + 0.5) / S;
      const row = y * S;
      for (let x = 0; x < S; x++) {
        const u = (x + 0.5) / S;
        const idx = row + x;
        const i4 = idx * 4;
        const g1 = g1A[idx];
        const g2 = g2A[idx];
        const dripAmt = dripA[idx];
        const knot = knotA[idx];
        const seam = seamA[idx];
        const edgeT = edgeA[idx];
        const bt = btA[idx];
        const damp = dampA[idx];
        const gr = grA[idx];
        const lineDark = lineA[idx];
        const t = clamp01(0.5 + 0.42 * g1 + 0.3 * g2 + 0.46 * bt - 0.28 * lineDark + 0.08 * gr - 0.3 * knot);
        const c = [
          t < 0.5 ? mix(p.dark[0], p.base[0], sstep(0, 0.5, t)) : mix(p.base[0], p.light[0], sstep(0.5, 1, t)),
          t < 0.5 ? mix(p.dark[1], p.base[1], sstep(0, 0.5, t)) : mix(p.base[1], p.light[1], sstep(0.5, 1, t)),
          t < 0.5 ? mix(p.dark[2], p.base[2], sstep(0, 0.5, t)) : mix(p.base[2], p.light[2], sstep(0.5, 1, t)),
        ];
        mixc(c, p.knotCol, knot * 0.78);
        mixc(c, p.dripCol, clamp01(dripAmt) * p.dripStr * 0.55);
        if (p.mossAmt > 0) {
          mixc(c, [84, 94, 70], damp * p.mossAmt * 0.42);
          mixc(c, [112, 110, 96], sstep(0.3, 0.8, g1) * 0.1);
        }
        // 面取り部分の擦れ（明るい縁）
        const edgeWorn = (1 - edgeT) * (1 - seam);
        c[0] += edgeWorn * 10;
        c[1] += edgeWorn * 8;
        c[2] += edgeWorn * 6;
        const sp = gr * 5 + g1 * 4;
        c[0] += sp;
        c[1] += sp;
        c[2] += sp;
        mixc(c, [8, 7, 6], seam * 0.92);
        alb[i4] = c[0];
        alb[i4 + 1] = c[1];
        alb[i4 + 2] = c[2];
        alb[i4 + 3] = 255;

        let ro = p.roughBase + 0.05 * g1 + 0.03 * bt + 0.04 * g2 - 0.1 * dripAmt - 0.05 * damp * p.mossAmt + 0.02 * gr;
        ro = mix(ro, 0.93, seam * 0.8);
        ro = mix(ro, p.roughBase + 0.07, knot * 0.5);
        setRgh(rgh, i4, Math.max(0.6, Math.min(0.85, ro)));
      }
    }
    const map = dataTexture(alb, S, S, THREE.SRGBColorSpace, aniso, p.name + '_map');
    const roughnessMap = dataTexture(rgh, S, S, THREE.NoColorSpace, aniso, p.name + '_rough');
    map.userData.tileMeters = 1.2;
    roughnessMap.userData.tileMeters = 1.2;
    out[key] = { map, normalMap, roughnessMap, tileMeters: 1.2 };
  }
  return out;
}

// ---------------------------------------------------------------------------
// 10. 合板 / ベニヤ（ロータリー単板の大らかな木目・汚れ・擦り傷）
// ---------------------------------------------------------------------------
function genPlywood(aniso) {
  const S = 512;
  const R = 128;
  const seed = 16500;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);

  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fWave = field(R, (u, v) => fbm(u, v, 2, 3, 2, seed + 2));
  const fStain = field(R, (u, v) => fbm(u, v, 4, 4, 3, seed + 3));
  const fG2 = field(256, (u, v) => perlin(u * 40, v * 40, 40, 40, seed + 11));
  const fStreak = field(256, (u, v) => fbm(u, v, 2, 44, 2, seed + 12));
  const fSc1 = field(256, (u, v) => perlin((u + v) * 14, (u - v) * 3, 14, 3, seed + 13));
  const fSc2 = field(256, (u, v) => perlin(u * 3, v * 22, 3, 22, seed + 14));

  const dark = [138, 108, 68];
  const base = [190, 160, 112];
  const light = [216, 190, 144];

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const wave = sampleField(fWave, R, u, v);
      const stainF = sampleField(fStain, R, u, v);

      const g2 = sampleField(fG2, 256, u, v);

      const band = Math.sin((v * 12 + 1.7 * wave + 0.25 * g2) * TAU);
      const streak = sampleField(fStreak, 256, u, v);
      const g1 = g2;
      const t = clamp01(0.5 + 0.22 * band + 0.34 * streak + 0.2 * low + 0.06 * g1);
      const c = [
        t < 0.5 ? mix(dark[0], base[0], sstep(0, 0.5, t)) : mix(base[0], light[0], sstep(0.5, 1, t)),
        t < 0.5 ? mix(dark[1], base[1], sstep(0, 0.5, t)) : mix(base[1], light[1], sstep(0.5, 1, t)),
        t < 0.5 ? mix(dark[2], base[2], sstep(0, 0.5, t)) : mix(base[2], light[2], sstep(0.5, 1, t)),
      ];
      const late = sstep(0.55, 0.9, 0.5 + 0.5 * band) * 0.4;
      mixc(c, dark, late * 0.5);
      const st = sstep(0.05, 0.5, stainF + 0.2 * low) * 0.45;
      mixc(c, [128, 100, 66], st * 0.65);
      // 擦り傷（細い明るい線）
      const sc1 = 1 - sstep(0.0, 0.018, Math.abs(sampleField(fSc1, 256, u, v)));
      const sc2 = 1 - sstep(0.0, 0.014, Math.abs(sampleField(fSc2, 256, u, v)));
      const scratch = Math.max(sc1 * 0.6, sc2 * 0.5) * sstep(0.0, 0.4, stainF + 0.3);
      mixc(c, [224, 204, 166], scratch * 0.45);
      const sp = g1 * 6 + g2 * 4;
      c[0] += sp;
      c[1] += sp;
      c[2] += sp;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.5 + 0.06 * band + 0.05 * streak + 0.04 * low + 0.03 * g1 - scratch * 0.05 - st * 0.02;
      hgt[idx] = clamp01(h);

      const ro = 0.76 + 0.05 * low - 0.06 * st + 0.04 * streak + 0.03 * g1 + 0.08 * scratch;
      setRgh(rgh, i4, Math.max(0.66, Math.min(0.88, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 1.1, aniso, 1.2, 'plywood');
}

// ---------------------------------------------------------------------------
// 11. 亜鉛メッキ / トタン（スパングル結晶・白錆・雨だれ・傷）
// ---------------------------------------------------------------------------
function genGalvanized(aniso) {
  const S = 512;
  const R = 128;
  const seed = 18800;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);

  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fChalk = field(R, (u, v) => fbm(u, v, 6, 6, 3, seed + 2));
  const fDrip = field(R, (u, v) => fbm(u, v, 24, 2, 2, seed + 3) * 0.65 + fbm(u, v, 50, 3, 2, seed + 4) * 0.35);
  const fG2 = field(256, (u, v) => perlin(u * 64, v * 64, 64, 64, seed + 11));
  const fSc = field(256, (u, v) => perlin(u * 3, v * 34, 3, 34, seed + 12));
  const vo = new Float64Array(5);

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const chalkF = sampleField(fChalk, R, u, v);
      const dripF = sampleField(fDrip, R, u, v);

      voronoi(u, v, 14, seed + 5, 0.88, vo);
      const edge = sstep(0.0, 0.14, vo[1] - vo[0]);
      const cellT = (vo[2] & 1023) / 1023;
      const cellT2 = ((vo[2] >>> 10) & 1023) / 1023;
      const cellT3 = ((vo[2] >>> 20) & 1023) / 1023;

      const g1 = perlin(u * 200, v * 200, 200, 200, seed + 10);
      const g2 = sampleField(fG2, 256, u, v);
      const crystal = Math.sin(u * 34 + v * 26 + cellT * 9) * 0.5 + Math.sin(u * 17 - v * 40 + cellT2 * 7) * 0.5;

      const chalkAmt = sstep(0.05, 0.42, chalkF + 0.22 * low) * 0.5;
      const dripAmt = sstep(0.05, 0.5, dripF) * 0.45;
      const scN = sampleField(fSc, 256, u, v);
      const scratch = (1 - sstep(0.0, 0.02, Math.abs(scN))) * 0.5;

      const lum = 1 + 0.07 * low + 0.045 * (cellT - 0.5) + 0.028 * (cellT2 - 0.5) + 0.03 * crystal + 0.02 * g1 + 0.015 * g2;
      const c = [
        154 * lum + (cellT2 - 0.5) * 4 + (cellT3 - 0.5) * 3,
        157 * lum + (cellT - 0.5) * 3,
        159 * lum + (cellT3 - 0.5) * 4,
      ];
      mixc(c, [208, 210, 206], chalkAmt * 0.55);
      mixc(c, [106, 112, 112], dripAmt * 0.5);
      mixc(c, [100, 104, 108], (1 - edge) * 0.22);
      mixc(c, [208, 212, 214], scratch * 0.4);
      const sp = g1 * 5 + g2 * 3;
      c[0] += sp;
      c[1] += sp;
      c[2] += sp;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.5 + 0.035 * (cellT - 0.5) + 0.02 * (cellT2 - 0.5) - 0.04 * (1 - edge) + 0.025 * low + 0.015 * g1 - 0.05 * scratch;
      hgt[idx] = clamp01(h);

      const ro = 0.36 + 0.11 * cellT2 + 0.05 * g1 - 0.05 * edge + 0.25 * chalkAmt + 0.1 * dripAmt + 0.05 * scratch;
      setRgh(rgh, i4, Math.max(0.3, Math.min(0.72, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 1.4, aniso, 0.9, 'metalGalvanized');
}

// ---------------------------------------------------------------------------
// 12. 錆（赤錆〜黒錆・剥離・孔）
// ---------------------------------------------------------------------------
function genRust(aniso) {
  const S = 512;
  const R = 128;
  const seed = 20200;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);

  const fPatch = field(R, (u, v) => fbm(u, v, 4, 4, 3, seed + 1));
  const fGran = field(R, (u, v) => fbm(u, v, 10, 10, 3, seed + 2));
  const fDust = field(R, (u, v) => fbm(u, v, 6, 6, 2, seed + 3));
  const fG2 = field(256, (u, v) => perlin(u * 74, v * 74, 74, 74, seed + 11));
  const vo = new Float64Array(5);

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const patchF = sampleField(fPatch, R, u, v);
      const granF = sampleField(fGran, R, u, v);
      const dustF = sampleField(fDust, R, u, v);

      voronoi(u, v, 22, seed + 5, 0.92, vo);
      const cellT = (vo[2] & 1023) / 1023;
      const cellT2 = ((vo[2] >>> 10) & 1023) / 1023;
      const edge = sstep(0.0, 0.1, vo[1] - vo[0]);

      const g1 = perlin(u * 210, v * 210, 210, 210, seed + 10);
      const g2 = sampleField(fG2, 256, u, v);

      const t = clamp01(0.5 + 0.52 * patchF + 0.26 * (cellT - 0.5) + 0.22 * g2 + 0.16 * g1 + 0.16 * granF - 0.2 * (1 - edge));
      let c;
      if (t < 0.4) {
        const k = sstep(0, 0.4, t);
        c = [mix(48, 112, k), mix(32, 62, k), mix(24, 34, k)];
      } else if (t < 0.75) {
        const k = sstep(0.4, 0.75, t);
        c = [mix(112, 172, k), mix(62, 92, k), mix(34, 42, k)];
      } else {
        const k = sstep(0.75, 1, t);
        c = [mix(172, 198, k), mix(92, 114, k), mix(42, 50, k)];
      }
      mixc(c, [160, 130, 96], sstep(0.12, 0.45, dustF + 0.2 * g2) * 0.32);
      mixc(c, [42, 30, 24], (1 - edge) * 0.5);
      const pit = sstep(0.36, 0.56, g1) * (1 - edge * 0.5);
      mixc(c, [34, 26, 22], pit * 0.55);
      const sp = g1 * 7 + g2 * 5;
      c[0] += sp;
      c[1] += sp * 0.8;
      c[2] += sp * 0.6;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.42 + 0.14 * (cellT - 0.5) + 0.12 * patchF + 0.1 * g2 + 0.06 * g1 + 0.05 * granF - 0.12 * (1 - edge) - 0.1 * pit;
      hgt[idx] = clamp01(h);

      const ro = 0.89 + 0.045 * g2 + 0.035 * g1 + 0.02 * (cellT2 - 0.5) - 0.03 * edge;
      setRgh(rgh, i4, Math.max(0.82, Math.min(0.97, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 3.0, aniso, 0.7, 'metalRust');
}

// ---------------------------------------------------------------------------
// 13. 黒皮・塗装鋼板（ダークメタル。微細な傷・擦れ・粉塵・点錆）
// ---------------------------------------------------------------------------
function genMetalDark(aniso) {
  const S = 512;
  const R = 128;
  const seed = 22600;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);

  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fDust = field(R, (u, v) => fbm(u, v, 6, 6, 3, seed + 2));
  const fRust = field(R, (u, v) => fbm(u, v, 9, 9, 2, seed + 3));
  const fG2 = field(256, (u, v) => perlin(u * 66, v * 66, 66, 66, seed + 11));
  const fSc1 = field(256, (u, v) => {
    const wx = 0.035 * sampleField(fLow, R, u, v);
    return perlin((v + wx) * 26, (u + wx) * 3, 26, 3, seed + 12);
  });
  const fSc2 = field(256, (u, v) => perlin((u + v) * 12 + 0.3, (u - v) * 4, 12, 4, seed + 13));
  const fSc3 = field(256, (u, v) => perlin((u - v) * 3, (u + v) * 22, 3, 22, seed + 14));

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const dustF = sampleField(fDust, R, u, v);
      const rustF = sampleField(fRust, R, u, v);

      const g1 = perlin(u * 190, v * 190, 190, 190, seed + 10);
      const g2 = sampleField(fG2, 256, u, v);

      const sc1 = 1 - sstep(0.0, 0.02, Math.abs(sampleField(fSc1, 256, u, v)));
      const sc2 = 1 - sstep(0.0, 0.016, Math.abs(sampleField(fSc2, 256, u, v)));
      const sc3 = 1 - sstep(0.0, 0.014, Math.abs(sampleField(fSc3, 256, u, v)));
      const scratch = Math.max(sc1 * 0.8, sc2 * 0.55, sc3 * 0.5) * sstep(-0.1, 0.25, low + 0.15);

      const worn = sstep(0.05, 0.42, dustF + 0.25 * low);
      const rustAmt = sstep(0.14, 0.4, rustF + 0.2 * g2) * 0.7;

      const lum = 1 + 0.11 * low + 0.03 * g2 + 0.02 * g1;
      const c = [36 * lum, 38 * lum, 42 * lum];
      mixc(c, [74, 76, 78], worn * 0.4);
      mixc(c, [84, 80, 74], sstep(0.0, 0.4, dustF) * 0.22);
      mixc(c, [112, 68, 40], rustAmt * 0.55);
      mixc(c, [120, 122, 124], scratch * 0.5);
      const sp = g1 * 4 + g2 * 3;
      c[0] += sp;
      c[1] += sp;
      c[2] += sp;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.5 + 0.05 * low + 0.022 * g1 + 0.012 * g2 - 0.055 * scratch - 0.03 * rustAmt;
      hgt[idx] = clamp01(h);

      const ro = 0.43 + 0.1 * (0.5 + 0.5 * low) + 0.1 * worn * 0.5 + 0.3 * rustAmt - 0.08 * scratch + 0.04 * g2;
      setRgh(rgh, i4, Math.max(0.3, Math.min(0.8, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 1.2, aniso, 0.8, 'metalDark');
}

// ---------------------------------------------------------------------------
// 14. 車用メタリック塗装（微細なフレーク + オレンジピール）
// ---------------------------------------------------------------------------
function genCarPaint(aniso) {
  const S = 512;
  const R = 128;
  const seed = 24000;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);
  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 2, seed + 1));
  const fG1 = field(256, (u, v) => perlin(u * 64, v * 64, 64, 64, seed + 2));
  const fG2 = field(256, (u, v) => perlin(u * 32, v * 32, 32, 32, seed + 3));

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const g1 = sampleField(fG1, 256, u, v);
      const g2 = sampleField(fG2, 256, u, v);
      const peel = perlin(u * 120, v * 120, 120, 120, seed + 4);

      // フレーク: 画素単位のハッシュで 1〜2px のキラめき
      const fl = hash01(x, y, seed + 10);
      const flakeB = fl > 0.865 ? (fl - 0.865) / 0.135 : 0;
      const flakeD = fl < 0.06 ? 1 : 0;

      const lum = 1 + 0.03 * low + 0.012 * g1 + 0.01 * g2;
      const c = [
        198 * lum + flakeB * 52 - flakeD * 20,
        200 * lum + flakeB * 52 - flakeD * 20,
        204 * lum + flakeB * 56 - flakeD * 20,
      ];
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      hgt[idx] = clamp01(0.5 + 0.07 * peel + 0.05 * g2 + 0.02 * g1 + 0.03 * flakeB);

      const ro = 0.23 + 0.07 * (0.5 + 0.5 * low) + 0.12 * flakeB + 0.03 * g1 + 0.02 * g2;
      setRgh(rgh, i4, Math.max(0.16, Math.min(0.42, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 0.8, aniso, 0.75, 'carPaint');
}

// ---------------------------------------------------------------------------
// 15. 土（濡れた土・小石・腐葉の粒）
// ---------------------------------------------------------------------------
function genSoil(aniso) {
  const S = 512;
  const R = 128;
  const seed = 25600;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);

  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fClump = field(R, (u, v) => fbm(u, v, 12, 12, 3, seed + 2));
  const fDamp = field(R, (u, v) => fbm(u, v, 4, 4, 2, seed + 3));
  const fG2 = field(256, (u, v) => perlin(u * 80, v * 80, 80, 80, seed + 11));
  const vo = new Float64Array(5);

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const clump = sampleField(fClump, R, u, v);
      const dampF = sampleField(fDamp, R, u, v);

      const g1 = perlin(u * 200, v * 200, 200, 200, seed + 10);
      const g2 = sampleField(fG2, 256, u, v);

      voronoi(u, v, 16, seed + 5, 0.95, vo);
      const cellT = (vo[2] & 0xffff) / 65535;
      const cellT2 = ((vo[2] >>> 16) & 0xffff) / 65535;
      const peb = cellT > 0.88 ? 1 - sstep(0.15, 0.27, vo[0] + 0.05 * g1) : 0;

      const damp = sstep(0.0, 0.4, dampF + 0.15 * low);
      const t = clamp01(0.5 + 0.42 * clump + 0.2 * g2 + 0.15 * g1 + 0.12 * low - 0.25 * damp);
      let c;
      if (t < 0.5) {
        const k = sstep(0, 0.5, t);
        c = [mix(52, 86, k), mix(40, 66, k), mix(30, 48, k)];
      } else {
        const k = sstep(0.5, 1, t);
        c = [mix(86, 120, k), mix(66, 94, k), mix(48, 68, k)];
      }
      // 小石（落ち着いた灰褐色）
      mixc(c, [96 + 28 * cellT2, 92 + 26 * cellT2, 84 + 22 * cellT2], peb * 0.88);
      // 湿った腐植
      mixc(c, [40, 32, 26], damp * 0.35 * (1 - peb));
      const sp = g1 * 9 + g2 * 6;
      c[0] += sp;
      c[1] += sp * 0.9;
      c[2] += sp * 0.75;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.4 + 0.2 * clump + 0.1 * g1 + 0.06 * g2 + 0.04 * low - 0.05 * damp * (1 - peb) + peb * 0.34;
      hgt[idx] = clamp01(h);

      let ro = 0.9 + 0.035 * g1 - 0.14 * damp + 0.02 * g2;
      ro = mix(ro, 0.76, peb);
      setRgh(rgh, i4, Math.max(0.7, Math.min(0.96, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 3.2, aniso, 0.8, 'soil');
}

// ---------------------------------------------------------------------------
// 16. 苔（こんもりした緑のクッション + 枯れ・黄緑）
// ---------------------------------------------------------------------------
function genMoss(aniso) {
  const S = 256;
  const R = 64;
  const seed = 27000;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);

  const fClump = field(R, (u, v) => fbm(u, v, 8, 8, 3, seed + 1));
  const fPatch = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 2));
  const fDead = field(R, (u, v) => fbm(u, v, 5, 5, 2, seed + 3));
  const fG2 = field(128, (u, v) => perlin(u * 56, v * 56, 56, 56, seed + 11));

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const clump = sampleField(fClump, R, u, v);
      const patch = sampleField(fPatch, R, u, v);
      const deadF = sampleField(fDead, R, u, v);
      const g2 = sampleField(fG2, 128, u, v);

      const g1 = perlin(u * 96, v * 96, 96, 96, seed + 10);
      const tiny = perlin(u * 120, v * 120, 120, 120, seed + 12);

      const cushion = clamp01(0.5 + 0.55 * clump + 0.22 * g2 + 0.16 * g1 + 0.1 * patch);
      const t = clamp01(0.5 + 0.62 * clump + 0.22 * patch + 0.16 * g2 + 0.1 * g1);
      let c;
      if (t < 0.35) {
        const k = sstep(0, 0.35, t);
        c = [mix(28, 64, k), mix(40, 88, k), mix(20, 36, k)];
      } else if (t < 0.7) {
        const k = sstep(0.35, 0.7, t);
        c = [mix(64, 112, k), mix(88, 132, k), mix(36, 52, k)];
      } else {
        const k = sstep(0.7, 1, t);
        c = [mix(112, 146, k), mix(132, 146, k), mix(52, 72, k)];
      }
      mixc(c, [102, 90, 54], sstep(0.12, 0.48, deadF + 0.15 * g2) * 0.5);
      mixc(c, [34, 44, 22], sstep(0.28, 0.6, -g1) * 0.35);
      mixc(c, [168, 170, 96], sstep(0.42, 0.78, tiny) * 0.3);
      mixc(c, [24, 32, 16], (1 - cushion) * 0.4);
      const sp = g1 * 6 + tiny * 6;
      c[0] += sp;
      c[1] += sp;
      c[2] += sp * 0.6;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.27 + 0.45 * cushion + 0.12 * g1 + 0.07 * tiny + 0.04 * g2;
      hgt[idx] = clamp01(h);

      const ro = 0.9 + 0.04 * g1 + 0.02 * clump + 0.02 * tiny;
      setRgh(rgh, i4, Math.max(0.84, Math.min(0.96, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 1.5, aniso, 0.5, 'moss');
}

// ---------------------------------------------------------------------------
// 17. 樹皮（縦の割れ・板状の隆起・地衣類・苔）
// ---------------------------------------------------------------------------
function genBark(aniso) {
  const S = 512;
  const R = 128;
  const seed = 28600;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);

  const fWarp = field(R, (u, v) => fbm(u, v, 3, 3, 2, seed + 1));
  const fLichen = field(R, (u, v) => fbm(u, v, 6, 6, 3, seed + 2));
  const fMoss = field(R, (u, v) => fbm(u, v, 5, 5, 2, seed + 3));
  const fLow = field(R, (u, v) => fbm(u, v, 2, 2, 2, seed + 4));
  const fG2 = field(256, (u, v) => perlin(u * 60, v * 60, 60, 60, seed + 11));
  const fN1 = field(256, (u, v) => {
    const w = sampleField(fWarp, R, u, v);
    return perlin((u + 0.055 * w) * 12, v * 2, 12, 2, seed + 12);
  });
  const fN2 = field(256, (u, v) => {
    const w = sampleField(fWarp, R, u, v);
    return perlin((u + 0.055 * w) * 24 + 3, v * 4, 24, 4, seed + 13);
  });
  const fHC = field(256, (u, v) => {
    const w = sampleField(fWarp, R, u, v);
    return perlin((u + 0.03 * w) * 5, v * 15, 5, 15, seed + 14);
  });

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const lichenF = sampleField(fLichen, R, u, v);
      const mossF = sampleField(fMoss, R, u, v);
      const warp = sampleField(fWarp, R, u, v);

      const g1 = perlin(u * 180, v * 180, 180, 180, seed + 10);
      const g2 = sampleField(fG2, 256, u, v);

      const n1 = sampleField(fN1, 256, u, v);
      const n2 = sampleField(fN2, 256, u, v);
      const plate = sstep(0.03, 0.48, Math.abs(n1) * 0.8 + Math.abs(n2) * 0.34 + 0.06 * warp);
      const hc = Math.abs(sampleField(fHC, 256, u, v));
      const hcrack = 1 - sstep(0.0, 0.05, hc);

      const t = clamp01(0.5 + 0.55 * (plate - 0.5) - 0.22 * hcrack + 0.13 * g1 + 0.1 * g2 + 0.14 * low);
      let c;
      if (t < 0.5) {
        const k = sstep(0, 0.5, t);
        c = [mix(34, 82, k), mix(29, 70, k), mix(24, 58, k)];
      } else {
        const k = sstep(0.5, 1, t);
        c = [mix(82, 132, k), mix(70, 118, k), mix(58, 98, k)];
      }
      const lichen = sstep(0.06, 0.42, lichenF + 0.18 * g2) * 0.42 * (0.4 + 0.6 * plate);
      mixc(c, [152, 154, 134], lichen);
      const moss = sstep(0.0, 0.36, mossF + 0.18 * g1) * 0.4;
      mixc(c, [66, 84, 46], moss * (1 - plate * 0.4));
      const sp = g1 * 7 + g2 * 4;
      c[0] += sp;
      c[1] += sp;
      c[2] += sp * 0.9;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.18 + 0.62 * plate - 0.18 * hcrack + 0.05 * g1 + 0.03 * g2 + 0.04 * low;
      hgt[idx] = clamp01(h);

      const ro = 0.88 + 0.04 * g2 + 0.02 * g1 - 0.05 * lichen + 0.03 * moss;
      setRgh(rgh, i4, Math.max(0.8, Math.min(0.95, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 3.2, aniso, 0.9, 'bark');
}

// ---------------------------------------------------------------------------
// 18. テラコッタ（素焼き鉢。ろくろ目・白華・湿り・気孔）
// ---------------------------------------------------------------------------
function genTerracotta(aniso) {
  const S = 512;
  const R = 128;
  const seed = 30000;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);

  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fStain = field(R, (u, v) => fbm(u, v, 5, 5, 3, seed + 2));
  const fDamp = field(R, (u, v) => fbm(u, v, 4, 4, 2, seed + 3));
  const fG2 = field(256, (u, v) => perlin(u * 70, v * 70, 70, 70, seed + 11));
  const fRing2 = field(256, (u, v) => perlin(u * 4, v * 56, 4, 56, seed + 12));

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const stainF = sampleField(fStain, R, u, v);
      const dampF = sampleField(fDamp, R, u, v);

      const g1 = perlin(u * 180, v * 180, 180, 180, seed + 10);
      const g2 = sampleField(fG2, 256, u, v);
      const ring2 = sampleField(fRing2, 256, u, v);
      const pore = sstep(0.38, 0.58, perlin(u * 150, v * 150, 150, 150, seed + 13));

      const band = Math.sin((v * 12 + 0.2 * low + 0.12 * g2) * TAU);
      const t = clamp01(0.5 + 0.26 * low + 0.15 * band + 0.09 * ring2 + 0.12 * g2 + 0.1 * g1);
      let c;
      if (t < 0.5) {
        const k = sstep(0, 0.5, t);
        c = [mix(132, 172, k), mix(72, 100, k), mix(46, 64, k)];
      } else {
        const k = sstep(0.5, 1, t);
        c = [mix(172, 198, k), mix(100, 124, k), mix(64, 82, k)];
      }
      const ringLum = 1 + 0.038 * band + 0.03 * ring2;
      c[0] *= ringLum;
      c[1] *= ringLum;
      c[2] *= ringLum;
      const white = sstep(0.05, 0.45, stainF + 0.2 * low);
      mixc(c, [208, 192, 170], white * 0.4);
      const damp = sstep(0.0, 0.4, dampF + 0.15 * low);
      mixc(c, [112, 68, 46], damp * 0.38);
      mixc(c, [96, 104, 68], damp * 0.22);
      const poreD = pore * 25;
      c[0] -= poreD;
      c[1] -= poreD * 0.9;
      c[2] -= poreD * 0.8;
      const sp = g1 * 7 + g2 * 4;
      c[0] += sp;
      c[1] += sp * 0.85;
      c[2] += sp * 0.7;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.5 + 0.075 * band + 0.05 * ring2 + 0.06 * g1 + 0.04 * g2 + 0.03 * low - 0.14 * pore;
      hgt[idx] = clamp01(h);

      const ro = 0.85 + 0.04 * low - 0.12 * damp + 0.03 * g1 - 0.02 * white + 0.02 * g2;
      setRgh(rgh, i4, Math.max(0.72, Math.min(0.93, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 1.7, aniso, 0.6, 'terracotta');
}

// ---------------------------------------------------------------------------
// 19. 釉薬陶器（汎用グレーズ）/ 磁器
// ---------------------------------------------------------------------------
function genCeramic(aniso, o) {
  const S = 256;
  const R = 64;
  const seed = o.seed;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);
  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fPool = field(R, (u, v) => fbm(u, v, 4, 4, 2, seed + 2));

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const pool = sampleField(fPool, R, u, v);
      const g1 = perlin(u * 120, v * 120, 120, 120, seed + 10);
      const g2 = perlin(u * 40, v * 40, 40, 40, seed + 11);
      const dirt = sstep(0.5, 0.62, perlin(u * 90, v * 90, 90, 90, seed + 13)) * sstep(0.0, 0.35, low + 0.2);
      const craz = (1 - sstep(0.0, 0.016, Math.abs(perlin((u + 0.04 * low) * 6, (v + 0.04 * low) * 6, 6, 6, seed + 12)))) * o.crazing;

      const lum = 1 + 0.028 * low + 0.02 * pool + 0.012 * g1 + 0.008 * g2;
      const c = [o.base[0] * lum, o.base[1] * lum, o.base[2] * lum];
      mixc(c, o.pool, sstep(0.0, 0.45, pool) * o.poolAmt);
      mixc(c, o.speck, dirt * 0.55);
      mixc(c, [120, 112, 100], craz * 0.3);
      const sp = g1 * 4;
      c[0] += sp;
      c[1] += sp;
      c[2] += sp;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.5 + 0.05 * g2 + 0.03 * g1 + 0.025 * low - 0.035 * craz;
      hgt[idx] = clamp01(h);

      const ro = o.roughBase + 0.08 * (0.5 + 0.5 * pool) + 0.04 * g1 + 0.06 * dirt + 0.05 * craz;
      setRgh(rgh, i4, Math.max(o.roughMin, Math.min(o.roughMax, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, o.strength, aniso, 0.4, o.name);
}

// ---------------------------------------------------------------------------
// 20. 布（平織りの織り目 + しわ）/ タープ
// ---------------------------------------------------------------------------
function genCloth(aniso, o) {
  const S = 512;
  const R = 128;
  const N = o.threads;
  const seed = o.seed;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);
  const fWrinkle = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fLow = field(R, (u, v) => fbm(u, v, 5, 5, 2, seed + 2));
  const fCrease = o.crease
    ? field(256, (u, v) => {
        const wr = sampleField(fWrinkle, R, u, v);
        return perlin((u + 0.06 * wr) * 4, (v + 0.06 * wr) * 4, 4, 4, seed + 9);
      })
    : null;

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const wr = sampleField(fWrinkle, R, u, v);
      const low = sampleField(fLow, R, u, v);

      const tu = u * N;
      const tv = v * N;
      const iu = Math.floor(tu);
      const iv = Math.floor(tv);
      const fu = tu - iu;
      const fv = tv - iv;
      const over = ((iu + iv) & 1) === 0;
      const wp = Math.sin(Math.PI * fu);
      const wf = Math.sin(Math.PI * fv);
      const hWarp = 0.5 + 0.42 * wp * (0.72 + 0.28 * wf);
      const hWeft = 0.5 + 0.42 * wf * (0.72 + 0.28 * wp);
      const hw = over ? hWarp : hWeft;
      const thTone = over ? hash01(iu, 0, seed + 5) : hash01(0, iv, seed + 6);
      const slub = perlin(u * 24, v * 140, 24, 140, seed + 7) * 0.5 + perlin(u * 140, v * 24, 140, 24, seed + 8) * 0.5;

      // タープは折り目（クリース）を追加
      let crease = 0;
      if (o.crease) {
        const cn = Math.abs(sampleField(fCrease, 256, u, v));
        crease = 1 - sstep(0.0, 0.07, cn);
      }

      const lum = 1 + 0.055 * wr + 0.04 * (thTone - 0.5) + 0.035 * slub + 0.03 * (hw - 0.5) - 0.03 * crease + 0.02 * low;
      const gap = 1 - sstep(0.3, 0.78, hw);
      const wt = o.crease ? 0.982 : 0.952; // 経糸と緯糸の色差
      const wTint = over ? 1.0 : wt;
      const c = [o.base[0] * lum * wTint, o.base[1] * lum * (wTint + 0.006), o.base[2] * lum * (wTint + 0.012)];
      mixc(c, o.gap, gap * 0.42);
      if (o.crease) mixc(c, o.dirt, sstep(0.1, 0.5, low + 0.2 * wr) * 0.18 + crease * 0.08);
      const sp = slub * 4;
      c[0] += sp;
      c[1] += sp;
      c[2] += sp;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.18 + 0.62 * hw + 0.05 * slub + 0.08 * wr + 0.12 * crease;
      hgt[idx] = clamp01(h);

      let ro = o.roughBase + 0.04 * wr + 0.02 * (thTone - 0.5) + 0.04 * gap - 0.05 * crease;
      setRgh(rgh, i4, Math.max(o.roughMin, Math.min(o.roughMax, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 1.6, aniso, o.tileMeters, o.name);
}

// ---------------------------------------------------------------------------
// 21. 葉・生け垣用（ボロノイの葉むら + 隙間の暗がり）
// ---------------------------------------------------------------------------
function genFoliage(aniso) {
  const S = 256;
  const R = 128;
  const seed = 34000;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);
  const fClump = field(R, (u, v) => fbm(u, v, 4, 4, 3, seed + 1));
  const fTint = field(R, (u, v) => fbm(u, v, 6, 6, 2, seed + 2));
  const fG2 = field(128, (u, v) => perlin(u * 50, v * 50, 50, 50, seed + 11));
  const fVein = field(128, (u, v) => perlin(u * 70, v * 70, 70, 70, seed + 12));
  const vo = new Float64Array(5);
  const vo2 = new Float64Array(5);

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const clump = sampleField(fClump, R, u, v);
      const tintF = sampleField(fTint, R, u, v);
      const g2 = sampleField(fG2, 128, u, v);
      const vein = sampleField(fVein, 128, u, v);

      // 大きな葉むら（14）と小さな葉（30）の 2 層ボロノイ
      voronoi(u, v, 14, seed + 4, 0.9, vo);
      const f1 = vo[0];
      const edge = vo[1] - vo[0];
      const dx = vo[3];
      const dy = vo[4];
      const cellT = (vo[2] & 1023) / 1023;
      const cellT2 = ((vo[2] >>> 10) & 1023) / 1023;
      voronoi(u, v, 30, seed + 14, 0.95, vo2);
      const f1s = vo2[0];
      const edgeS = vo2[1] - vo2[0];
      const dxS = vo2[3];
      const dyS = vo2[4];
      const cellS = (vo2[2] & 1023) / 1023;
      const cellS2 = ((vo2[2] >>> 10) & 1023) / 1023;

      const g1 = perlin(u * 96, v * 96, 96, 96, seed + 10);

      // 葉の縁の暗がりは細く柔らかく。セルごとに濃さを変えて格子っぽさを消す
      const rim = 1 - sstep(0.008, 0.125, edge);
      const gap = rim * (0.25 + 0.6 * cellT2);
      const rimS = 1 - sstep(0.006, 0.14, edgeS);
      const gapS = rimS * (0.2 + 0.6 * cellS2);
      const dome = 1 - sstep(0.0, 0.55, f1);
      const domeS = 1 - sstep(0.0, 0.5, f1s);
      // 左上からの光を想定した葉の丸み
      const lit = clamp01(
        0.5 + 0.72 * (dx * 0.55 + dy * 0.8) + 0.34 * (dxS * 0.55 + dyS * 0.8) + 0.16 * clump + 0.14 * (cellT - 0.5)
      );
      const t = clamp01(
        0.5 + 0.2 * (cellT - 0.5) + 0.1 * dome + 0.14 * (cellS - 0.5) + 0.14 * domeS + 0.28 * clump + 0.1 * g2 + 0.1 * g1 + 0.26 * (lit - 0.5) + 0.08 * (cellT2 - 0.5)
      );
      let c;
      if (t < 0.5) {
        const k = sstep(0, 0.5, t);
        c = [mix(50, 148, k), mix(68, 166, k), mix(44, 132, k)];
      } else {
        const k = sstep(0.5, 1, t);
        c = [mix(148, 218, k), mix(166, 226, k), mix(132, 196, k)];
      }
      mixc(c, [40, 56, 38], clamp01(gap * 0.85 + gapS * 0.5) * 0.6);
      mixc(c, [206, 204, 150], sstep(0.1, 0.5, tintF + 0.2 * cellT2) * 0.2);
      mixc(c, [92, 108, 70], sstep(0.3, 0.6, -vein) * 0.12);
      const sp = g1 * 7 + g2 * 4;
      c[0] += sp;
      c[1] += sp;
      c[2] += sp * 0.8;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.2 + 0.34 * dome + 0.22 * domeS + 0.09 * g1 + 0.06 * clump - 0.2 * gap - 0.1 * gapS + 0.04 * g2 + 0.06 * (lit - 0.5);
      hgt[idx] = clamp01(h);

      const ro = 0.74 + 0.09 * g1 - 0.08 * dome - 0.04 * domeS + 0.07 * gap + 0.05 * gapS - 0.04 * clump + 0.03 * g2;
      setRgh(rgh, i4, Math.max(0.55, Math.min(0.9, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 1.4, aniso, 0.9, 'foliage');
}

// ---------------------------------------------------------------------------
// 22. プラスチック（微細な傷・粉塵・ゆるい凹凸）
// ---------------------------------------------------------------------------
function genPlastic(aniso) {
  const S = 256;
  const R = 64;
  const seed = 35600;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);
  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fDust = field(R, (u, v) => fbm(u, v, 6, 6, 2, seed + 2));

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const dustF = sampleField(fDust, R, u, v);
      const g1 = perlin(u * 130, v * 130, 130, 130, seed + 10);
      const g2 = perlin(u * 44, v * 44, 44, 44, seed + 11);
      const peel = perlin(u * 60, v * 60, 60, 60, seed + 12);
      const scN = perlin(u * 3, v * 26, 3, 26, seed + 13);
      const scratch = (1 - sstep(0.0, 0.012, Math.abs(scN))) * sstep(-0.1, 0.25, low + 0.2);

      const lum = 1 + 0.03 * low + 0.015 * g1 + 0.01 * g2;
      const c = [203 * lum, 204 * lum, 203 * lum];
      mixc(c, [168, 164, 156], sstep(0.1, 0.45, dustF + 0.2 * low) * 0.3);
      mixc(c, [236, 236, 234], scratch * 0.45);
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.5 + 0.05 * peel + 0.04 * low + 0.015 * g1 - 0.045 * scratch;
      hgt[idx] = clamp01(h);

      const ro = 0.55 + 0.09 * low + 0.05 * g1 + 0.05 * scratch;
      setRgh(rgh, i4, Math.max(0.42, Math.min(0.72, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 0.7, aniso, 0.5, 'plastic');
}

// ---------------------------------------------------------------------------
// 23. 段ボール（段の筋・クラフト紙の繊維・擦れ・湿り）
// ---------------------------------------------------------------------------
function genCardboard(aniso) {
  const S = 256;
  const R = 64;
  const seed = 37000;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);
  const fLow = field(R, (u, v) => fbm(u, v, 3, 3, 3, seed + 1));
  const fDamp = field(R, (u, v) => fbm(u, v, 4, 4, 2, seed + 2));

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const low = sampleField(fLow, R, u, v);
      const dampF = sampleField(fDamp, R, u, v);
      const g1 = perlin(u * 150, v * 150, 150, 150, seed + 10);
      const g2 = perlin(u * 50, v * 50, 50, 50, seed + 11);
      const flute = Math.sin(u * TAU * 20 + 0.6 * g2);
      const sc1 = 1 - sstep(0.0, 0.02, Math.abs(perlin((u + v) * 12, (u - v) * 3, 12, 3, seed + 12)));
      const scuff = sc1 * sstep(0.0, 0.35, low + 0.2 * g2);

      const lum = 1 + 0.06 * low + 0.035 * g1 + 0.03 * g2 + 0.018 * flute;
      const c = [160 * lum, 126 * lum, 84 * lum];
      mixc(c, [108, 82, 54], sstep(0.05, 0.45, dampF + 0.2 * low) * 0.45);
      mixc(c, [204, 180, 140], scuff * 0.45);
      const sp = g1 * 7;
      c[0] += sp;
      c[1] += sp * 0.9;
      c[2] += sp * 0.7;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.5 + 0.03 * flute + 0.05 * low + 0.045 * g1 + 0.03 * g2 - 0.03 * scuff;
      hgt[idx] = clamp01(h);

      const ro = 0.89 + 0.04 * low - 0.03 * scuff + 0.02 * g2;
      setRgh(rgh, i4, Math.max(0.82, Math.min(0.96, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 1.3, aniso, 0.5, 'cardboard');
}

// ---------------------------------------------------------------------------
// 24. 側溝の蓋（鋳鉄グレーチング。スリットと滑り止め、錆・泥）
// ---------------------------------------------------------------------------
function genDrainGrate(aniso) {
  const S = 256;
  const R = 64;
  const seed = 39000;
  const alb = new Uint8ClampedArray(S * S * 4);
  const hgt = new Float32Array(S * S);
  const rgh = new Uint8ClampedArray(S * S * 4);
  const fRust = field(R, (u, v) => fbm(u, v, 4, 4, 3, seed + 1));
  const fDirt = field(R, (u, v) => fbm(u, v, 6, 6, 2, seed + 2));
  const fG2 = field(256, (u, v) => perlin(u * 52, v * 52, 52, 52, seed + 11));
  const fEdgeN = field(256, (u, v) => perlin(u * 90, v * 90, 90, 90, seed + 12));

  const cols = 4;
  const rows = 4;

  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const idx = row + x;
      const i4 = idx * 4;

      const rustF = sampleField(fRust, R, u, v);
      const dirtF = sampleField(fDirt, R, u, v);
      const g1 = perlin(u * 140, v * 140, 140, 140, seed + 10);
      const g2 = sampleField(fG2, 256, u, v);
      const edgeN = sampleField(fEdgeN, 256, u, v);

      const su = u * cols;
      const sv = v * rows;
      const fu = su - Math.floor(su);
      const fv = sv - Math.floor(sv);
      const qx = Math.abs(fu - 0.5) - 0.265;
      const qy = Math.abs(fv - 0.5) - 0.3;
      const sd = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 0.05 + 0.012 * edgeN;

      const top = sstep(-0.018, 0.028, sd + 0.015 * g1);
      const rim = sstep(-0.08, -0.02, sd + 0.01 * g1) * (1 - top);
      const deep = 1 - sstep(-0.13, -0.035, sd + 0.02 * g1);
      const topEdge = sstep(-0.02, 0.0, sd) * (1 - sstep(0.0, 0.05, sd));

      const rustAmt = sstep(0.02, 0.4, rustF + 0.2 * low0(g2, g1)) * 0.85;
      const dirtAmt = sstep(0.05, 0.4, dirtF + 0.2 * g2);
      const worn = sstep(0.0, 0.35, 0.5 + 0.3 * g2 + 0.2 * g1);

      // バー上面
      const lum = 1 + 0.1 * g2 + 0.06 * g1;
      const bar = [68 * lum, 67 * lum, 65 * lum];
      mixc(bar, [116, 70, 40], rustAmt * 0.75);
      mixc(bar, [36, 34, 30], dirtAmt * (1 - topEdge) * 0.5);
      mixc(bar, [124, 120, 112], topEdge * 0.55 * worn);
      const rimC = [42, 41, 39];
      mixc(rimC, [100, 62, 38], rustAmt * 0.5);
      const deepC = [8, 8, 8];

      const c = [
        mix(deepC[0], mix(rimC[0], bar[0], top), 1 - deep * 0.9),
        mix(deepC[1], mix(rimC[1], bar[1], top), 1 - deep * 0.9),
        mix(deepC[2], mix(rimC[2], bar[2], top), 1 - deep * 0.9),
      ];
      const sp = g1 * 5;
      c[0] += sp;
      c[1] += sp;
      c[2] += sp;
      alb[i4] = c[0];
      alb[i4 + 1] = c[1];
      alb[i4 + 2] = c[2];
      alb[i4 + 3] = 255;

      const h = 0.08 + 0.64 * top + 0.26 * rim + 0.05 * g1 * top - 0.03 * dirtAmt * top + 0.04 * rustAmt * top;
      hgt[idx] = clamp01(h);

      let ro = 0.52 - 0.1 * worn * topEdge + 0.03 * g2;
      ro = mix(ro, 0.86, rustAmt * 0.7);
      ro = mix(ro, 0.7, rim * 0.5);
      ro = mix(ro, 0.92, deep * 0.9);
      setRgh(rgh, i4, Math.max(0.34, Math.min(0.95, ro)));
    }
  }
  return makeSet(S, alb, hgt, rgh, 4.2, aniso, 0.45, 'drainGrate');
}

// 小さな補助（グレーチング用の合成値）
function low0(a, b) {
  return a * 0.5 + b * 0.5 - 0.5;
}

// ---------------------------------------------------------------------------
// 25. ナンバープレート（白地に緑文字の普通車仕様。汚れ・雨筋つき）
// ---------------------------------------------------------------------------
function genLicensePlate(aniso) {
  const W = 256;
  const H = 128;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  // 地色
  ctx.fillStyle = '#e6e6d8';
  ctx.fillRect(0, 0, W, H);
  // 枠
  ctx.strokeStyle = '#1d5a3a';
  ctx.lineWidth = 5;
  ctx.strokeRect(7, 7, W - 14, H - 14);
  // 文字（システムフォント。決定的な配置）
  ctx.fillStyle = '#1d5a3a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('品川 500', W * 0.56, 35);
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText('あ', 38, 84);
  ctx.font = 'bold 60px sans-serif';
  ctx.fillText('30-15', W * 0.56, 88);
  // ボルト
  ctx.fillStyle = '#b4b4ac';
  ctx.beginPath();
  ctx.arc(20, 22, 6, 0, TAU);
  ctx.arc(W - 20, 22, 6, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#5a5a56';
  ctx.beginPath();
  ctx.arc(20, 22, 2.6, 0, TAU);
  ctx.arc(W - 20, 22, 2.6, 0, TAU);
  ctx.fill();

  const img = ctx.getImageData(0, 0, W, H);
  const src = img.data;
  const alb = new Uint8ClampedArray(W * H * 4);
  const rgh = new Uint8ClampedArray(W * H * 4);
  const fLow = field(64, (u, v) => fbm(u, v, 3, 3, 2, 9101));
  const fDrip = field(64, (u, v) => fbm(u, v, 16, 2, 2, 9102));

  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const i4 = (y * W + x) * 4;
      const low = sampleField(fLow, 64, u, v);
      const drip = sampleField(fDrip, 64, u, v);
      const g1 = perlin(u * 90, v * 45, 90, 45, 9103);
      const grime = sstep(0.02, 0.45, low + 0.2 * drip);
      const dripAmt = sstep(0.08, 0.5, drip) * 0.5;
      const lum = 1 - 0.22 * grime - 0.14 * dripAmt + 0.02 * g1;
      alb[i4] = src[i4] * lum;
      alb[i4 + 1] = src[i4 + 1] * lum;
      alb[i4 + 2] = src[i4 + 2] * lum * 0.98;
      alb[i4 + 3] = 255;
      setRgh(rgh, i4, 0.42 + 0.1 * low + 0.25 * grime + 0.05 * g1);
    }
  }
  const map = dataTexture(alb, W, H, THREE.SRGBColorSpace, aniso, 'licensePlate_map');
  const roughnessMap = dataTexture(rgh, W, H, THREE.NoColorSpace, aniso, 'licensePlate_rough');
  map.userData.tileMeters = 0.33;
  roughnessMap.userData.tileMeters = 0.33;
  return { map, roughnessMap, tileMeters: 0.33 };
}

// ---------------------------------------------------------------------------
// 26. 窓明かり用（カーテンのひだと室内の影。グレースケールで HDR 色と乗算）
// ---------------------------------------------------------------------------
function genWindowGlow(aniso = 1) {
  const S = 256;
  const R = 64;
  const seed = 9200;
  const data = new Uint8ClampedArray(S * S * 4);
  const fLow = field(R, (u, v) => fbm(u, v, 2, 2, 2, seed + 1));
  const fBlob = field(R, (u, v) => fbm(u, v, 3, 3, 2, seed + 2));
  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const i4 = (y * S + x) * 4;
      const low = sampleField(fLow, R, u, v);
      const blob = sampleField(fBlob, R, u, v);
      const pleat = 0.5 + 0.5 * Math.cos(u * TAU * 7 + 1.5 * low + 0.35 * Math.sin(v * Math.PI));
      const fine = perlin(u * 150, v * 150, 150, 150, seed + 3);
      let lum = 0.72 + 0.22 * pleat + 0.07 * low + 0.015 * fine;
      // 室内の家具・人影のような柔らかい暗がり（下側）
      const shadow = sstep(0.06, 0.46, blob + 0.1) * (0.3 + 0.7 * sstep(0.55, 0.95, v));
      lum *= 1 - 0.3 * shadow;
      // 上側をやや明るく、下側をわずかに落とす
      lum *= 0.9 + 0.12 * sstep(0.0, 0.55, 1 - v);
      // 左右の縁を少し落とす（カーテンの重なり）
      lum *= 0.86 + 0.14 * Math.min(1, Math.min(u, 1 - u) / 0.12);
      lum = clamp01(lum);
      data[i4] = lum * 255;
      data[i4 + 1] = lum * 252;
      data[i4 + 2] = lum * 244;
      data[i4 + 3] = 255;
    }
  }
  const map = dataTexture(data, S, S, THREE.SRGBColorSpace, aniso, 'windowGlow_map');
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  return { map };
}

// 27. ランプ・ヘッドライト用のレンズ光芒（中心が強く、外周へ落ちる）
function genGlowLens(aniso = 1) {
  const S = 128;
  const data = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++) {
    const v = (y + 0.5) / S;
    for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S;
      const i4 = (y * S + x) * 4;
      const r = Math.min(1, Math.hypot(u - 0.5, v - 0.5) * 2);
      let lum = Math.pow(1 - r, 0.62);
      lum *= 0.9 + 0.1 * Math.cos(r * 15);
      lum = clamp01(lum);
      data[i4] = lum * 255;
      data[i4 + 1] = lum * 255;
      data[i4 + 2] = lum * 255;
      data[i4 + 3] = 255;
    }
  }
  const map = dataTexture(data, S, S, THREE.SRGBColorSpace, aniso, 'glowLens_map');
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  return { map };
}

// ---------------------------------------------------------------------------
// 公開 API: createTextures(renderer)
// ---------------------------------------------------------------------------
export function createTextures(renderer) {
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const t0 = now();
  let maxAniso = 4;
  try {
    if (renderer && renderer.capabilities && renderer.capabilities.getMaxAnisotropy) {
      maxAniso = renderer.capabilities.getMaxAnisotropy();
    }
  } catch (e) {
    maxAniso = 4;
  }
  const aniso = Math.max(1, Math.min(8, maxAniso));

  const timing = {};
  const tm = (k, fn) => {
    const a = now();
    const r = fn();
    timing[k] = Math.round(now() - a);
    return r;
  };

  const asphalt = tm('asphalt', () => genAsphalt(aniso));

  // 壁
  const mortarCW = tm('mortarCW', () => genMortarPair(aniso,
    {
      name: 'mortarCream', seed: 3000,
      base: [224, 212, 190], alt: [198, 186, 164], stain: [186, 160, 120], streak: [150, 140, 124], mold: [58, 64, 46],
      weather: 0.35, moldAmt: 0.45, peelAmt: 0, crackAmt: 0.15, trowel: 1.0,
    },
    {
      name: 'mortarWarm', seed: 3000,
      base: [206, 176, 140], alt: [180, 150, 114], stain: [156, 120, 80], streak: [128, 108, 88], mold: [60, 64, 42],
      weather: 0.55, moldAmt: 0.55, peelAmt: 0.25, crackAmt: 0.25, trowel: 1.1,
    }
  ));
  const mortarGW = tm('mortarGW', () => genMortarPair(aniso,
    {
      name: 'mortarGray', seed: 3800,
      base: [170, 170, 166], alt: [140, 140, 138], stain: [120, 118, 110], streak: [104, 104, 100], mold: [58, 62, 50],
      weather: 0.65, moldAmt: 0.55, peelAmt: 0.2, crackAmt: 0.3, trowel: 0.9,
    },
    {
      name: 'mortarWeathered', seed: 3800,
      base: [176, 168, 150], alt: [132, 124, 108], stain: [128, 108, 78], streak: [88, 84, 74], mold: [48, 54, 38],
      weather: 1.0, moldAmt: 1.0, peelAmt: 1.0, crackAmt: 0.8, trowel: 0.8,
    }
  ));
  const mortarCream = mortarCW.a;
  const mortarWarm = mortarCW.b;
  const mortarGray = mortarGW.a;
  const mortarWeathered = mortarGW.b;
  const plasterWhite = tm('plasterWhite', () => genPlaster(aniso));
  const concrete = tm('concrete', () => genConcrete(aniso));
  const blockWalls = tm('blockWall', () => genBlockWalls(aniso));
  const blockWall = blockWalls.a;
  const blockWallMoss = blockWalls.b;
  const stone = tm('stone', () => genStone(aniso));

  // 屋根
  const roofTiles = tm('roofTile', () => genRoofTiles(aniso));
  const roofTile = roofTiles.main;
  const roofTileDark = roofTiles.dark;
  const roofTileBrown = roofTiles.brown;
  const roofMetal = tm('roofMetal', () => genRoofMetal(aniso));

  // 木
  const woodPlank = tm('woodPlank', () => genWoodPlanks(aniso));
  const plywood = tm('plywood', () => genPlywood(aniso));

  // 金属
  const galvanized = tm('galvanized', () => genGalvanized(aniso));
  const rust = tm('rust', () => genRust(aniso));
  const metalDark = tm('metalDark', () => genMetalDark(aniso));
  const carPaint = tm('carPaint', () => genCarPaint(aniso));

  // その他
  const soil = tm('soil', () => genSoil(aniso));
  const moss = tm('moss', () => genMoss(aniso));
  const bark = tm('bark', () => genBark(aniso));
  const terracotta = tm('terracotta', () => genTerracotta(aniso));
  const ceramic = tm('ceramic', () => genCeramic(aniso, {
    name: 'ceramic', seed: 31000, tileMeters: 0.4,
    base: [232, 231, 226], pool: [206, 208, 206], poolAmt: 0.35, speck: [112, 98, 84],
    crazing: 0.55, roughBase: 0.17, roughMin: 0.1, roughMax: 0.36, strength: 0.7,
  }));
  const porcelain = tm('porcelain', () => genCeramic(aniso, {
    name: 'porcelain', seed: 31600, tileMeters: 0.4,
    base: [241, 239, 233], pool: [212, 220, 230], poolAmt: 0.4, speck: [120, 128, 142],
    crazing: 0.12, roughBase: 0.1, roughMin: 0.06, roughMax: 0.2, strength: 0.4,
  }));
  const cloth = tm('cloth', () => genCloth(aniso, {
    name: 'cloth', seed: 32000, threads: 96, tileMeters: 0.8, crease: false,
    base: [205, 200, 192], gap: [146, 142, 134], dirt: [150, 148, 140],
    roughBase: 0.89, roughMin: 0.82, roughMax: 0.95,
  }));
  const tarp = tm('tarp', () => genCloth(aniso, {
    name: 'tarp', seed: 32400, threads: 56, tileMeters: 0.6, crease: true,
    base: [212, 214, 214], gap: [158, 162, 162], dirt: [150, 152, 148],
    roughBase: 0.56, roughMin: 0.46, roughMax: 0.7,
  }));
  const foliage = tm('foliage', () => genFoliage(aniso));
  const plastic = tm('plastic', () => genPlastic(aniso));
  const cardboard = tm('cardboard', () => genCardboard(aniso));
  const drainGrate = tm('drainGrate', () => genDrainGrate(aniso));
  const licensePlate = tm('licensePlate', () => genLicensePlate(aniso));
  const windowGlow = tm('windowGlow', () => genWindowGlow(aniso));
  const glowLens = tm('glowLens', () => genGlowLens(aniso));

  const textures = {
    // 路面（メイン担当が直接使用）
    asphalt,
    // 壁
    mortar: { cream: mortarCream, warm: mortarWarm, gray: mortarGray, weathered: mortarWeathered },
    mortarCream,
    mortarWarm,
    mortarGray,
    mortarWeathered,
    plaster: plasterWhite,
    plasterWhite,
    concrete,
    blockWall,
    blockWallMoss,
    stone,
    // 屋根
    japaneseRoofTile: { main: roofTile, dark: roofTileDark, brown: roofTileBrown },
    roofTile,
    roofTileDark,
    roofTileBrown,
    roofMetal,
    // 木
    woodPlank,
    woodDark: woodPlank.dark,
    woodBrown: woodPlank.brown,
    woodWeathered: woodPlank.weathered,
    woodRed: woodPlank.red,
    plywood,
    // 金属
    galvanized,
    rust,
    metalDark,
    carPaint,
    // その他
    soil,
    moss,
    bark,
    terracotta,
    ceramic,
    porcelain,
    cloth,
    tarp,
    foliage,
    plastic,
    cardboard,
    drainGrate,
    licensePlate,
    windowGlow,
    glowLens,
    generationMs: Math.round(now() - t0),
    timing: { ...timing, _sobel: Math.round(PERF.sobel), _tex: Math.round(PERF.tex) },
  };
  return textures;
}

export default createTextures;
