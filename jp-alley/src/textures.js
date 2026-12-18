// textures.js — 程序化纹理模块（SPEC: jp-alley / 雨上がり日本路地）
// 约定：全部 512px canvas 程序绘制，mulberry32 种子随机保证确定性，禁止外部图片。
// 物理尺度：1 tile（0..1）≈ 1m 见方。map=SRGB，rough/normal=NoColorSpace，anisotropy=8。

const S = 512; // 所有贴图分辨率

// ---------- 随机与噪声 ----------

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 整数坐标哈希，返回 0..1
function hash2(x, y, s) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// 可平铺的 value noise：格点按周期 P 取模，保证 uv 0/1 处无缝
function vnoise(x, y, s, P) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const x0 = ((xi % P) + P) % P, y0 = ((yi % P) + P) % P;
  const x1 = (x0 + 1) % P, y1 = (y0 + 1) % P;
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(x0, y0, s), b = hash2(x1, y0, s), c = hash2(x0, y1, s), d = hash2(x1, y1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// 分形噪声：坐标以格点周期为单位传入，P 为基频格点数（2 的倍数），oct 层倍频仍保持平铺
function fbm(x, y, s, P, oct = 4) {
  let v = 0, amp = 0.5, f = 1, t = 0;
  for (let i = 0; i < oct; i++) { v += amp * vnoise(x * f, y * f, s + i * 131, P * f); t += amp; amp *= 0.5; f *= 2; }
  return v / t;
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
function hexA(h, a) { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; }

// ---------- canvas 工具 ----------

function newCanvas() {
  const c = document.createElement('canvas');
  c.width = c.height = S;
  return c;
}

// 逐像素生成：fn(x, y, data, i) 直接写 RGBA
function pixelCanvas(fn) {
  const c = newCanvas();
  const ctx = c.getContext('2d');
  const id = ctx.createImageData(S, S);
  const d = id.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) fn(x, y, d, (y * S + x) * 4);
  ctx.putImageData(id, 0, 0);
  return { c, ctx };
}

// 高度图 → 法线贴图（Sobel）。canvas y 向下、纹理 V 向上，故 ny 取「下-上」差分即 OpenGL 约定。
function makeNormalFromHeight(heightCanvas, strength = 1) {
  const hc = heightCanvas.getContext('2d').getImageData(0, 0, S, S).data;
  const h = (x, y) => hc[((((y + S) % S) * S) + ((x + S) % S)) * 4] / 255;
  const c = newCanvas();
  const ctx = c.getContext('2d');
  const out = ctx.createImageData(S, S);
  const o = out.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const sx = (h(x - 1, y - 1) + 2 * h(x - 1, y) + h(x - 1, y + 1)) - (h(x + 1, y - 1) + 2 * h(x + 1, y) + h(x + 1, y + 1));
    const sy = (h(x - 1, y + 1) + 2 * h(x, y + 1) + h(x + 1, y + 1)) - (h(x - 1, y - 1) + 2 * h(x, y - 1) + h(x + 1, y - 1));
    const nx = sx * strength, ny = sy * strength, nz = 1;
    const l = Math.hypot(nx, ny, nz);
    const i = (y * S + x) * 4;
    o[i] = (nx / l * 0.5 + 0.5) * 255;
    o[i + 1] = (ny / l * 0.5 + 0.5) * 255;
    o[i + 2] = (nz / l * 0.5 + 0.5) * 255;
    o[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  return c;
}

// ---------- 通用绘制元素 ----------

// 随机游走裂缝（带分叉），返回折线数组
function crackLines(rng, x, y, ang, len, depth) {
  const lines = [];
  let pts = [[x, y]];
  let a = ang;
  for (let d = 0; d < len; d += 7) {
    a += (rng() - 0.5) * 0.85;
    x += Math.cos(a) * 7; y += Math.sin(a) * 7;
    pts.push([x, y]);
    if (depth > 0 && rng() < 0.07) {
      lines.push(pts);
      pts = [[x, y]];
      lines.push(...crackLines(rng, x, y, a + (rng() < 0.5 ? 1 : -1) * (0.5 + rng() * 0.7), len * 0.45, depth - 1));
    }
  }
  lines.push(pts);
  return lines;
}

function strokeLines(ctx, lines, color, width) {
  ctx.strokeStyle = color; ctx.lineWidth = width;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const ln of lines) {
    ctx.beginPath();
    ctx.moveTo(ln[0][0], ln[0][1]);
    for (let i = 1; i < ln.length; i++) ctx.lineTo(ln[i][0], ln[i][1]);
    ctx.stroke();
  }
}

// 縦方向の雨だれ筋：上端から垂れる、揺らぐ半透明の筋
function streaks(ctx, rng, n, { color, minW, maxW, minA, maxA }) {
  ctx.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const x0 = rng() * S, w = minW + rng() * (maxW - minW);
    const amp = 2 + rng() * 6, f = 0.01 + rng() * 0.02, ph = rng() * 6.28;
    const y0 = -10 - rng() * 30, y1 = S * (0.35 + rng() * 0.75);
    ctx.strokeStyle = color;
    ctx.globalAlpha = minA + rng() * (maxA - minA);
    ctx.lineWidth = w;
    ctx.beginPath();
    for (let y = y0; y <= y1; y += 8) ctx.lineTo(x0 + Math.sin(y * f + ph) * amp, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// 下部に寄る苔じみ：y が大きいほど密度・濃度が増す緑がかった暗色斑
function mossBottom(ctx, rng, n, color) {
  for (let i = 0; i < n; i++) {
    const y = S - rng() * rng() * S * 0.45;
    const x = rng() * S, r = 4 + rng() * 24;
    ctx.fillStyle = color;
    ctx.globalAlpha = (0.04 + rng() * 0.14) * (0.3 + 0.7 * (y / S));
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 6.2832);
    ctx.fill();
    // 横方向にもタイル状ににじむ
    if (x < r) { ctx.beginPath(); ctx.arc(x + S, y, r, 0, 6.2832); ctx.fill(); }
    if (x > S - r) { ctx.beginPath(); ctx.arc(x - S, y, r, 0, 6.2832); ctx.fill(); }
  }
  ctx.globalAlpha = 1;
}

// 不規則な補修パッチ風のブロブ経路
function blobPath(ctx, rng, cx, cy, r) {
  ctx.beginPath();
  const n = 9;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 6.2832;
    const rr = r * (0.65 + hash2(i + Math.round(cx), Math.round(cy), 99) * 0.7);
    const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr * 0.8;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.closePath();
}

// 縦方向の摩耗帯（車輪軌跡）：横方向グラデーションで帯を塗る
function bandGrad(ctx, xc, hw, color, alpha) {
  const g = ctx.createLinearGradient((xc - hw) * S, 0, (xc + hw) * S, 0);
  g.addColorStop(0, hexA(color, 0));
  g.addColorStop(0.5, hexA(color, alpha));
  g.addColorStop(1, hexA(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect((xc - hw) * S, 0, hw * 2 * S, S);
}

// ---------- 各テクスチャ生成 ----------
// 各 gen*() は { colorCanvas, roughCanvas, heightCanvas, strength } を返す。

function genAsphalt() {
  const rng = mulberry32(11);
  // 車輪が通る 2 本の帯（低 rough の摩耗部）
  const wear = (x) => {
    const u = x / S;
    let b = 0;
    for (const c of [0.3, 0.72]) b = Math.max(b, Math.max(0, 1 - Math.abs(u - c) / 0.11));
    return smoothstep(0, 1, b);
  };
  const col = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    const n = fbm(u * 8, v * 8, 11, 8, 4);
    const fine = vnoise(u * 180, v * 180, 12, 180);
    let g = 56 + (n - 0.5) * 26 + (fine - 0.5) * 14 + wear(x) * 10;
    d[i] = g * 0.97; d[i + 1] = g; d[i + 2] = g * 1.04; d[i + 3] = 255;
  });
  const rgh = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    let r = 0.88 + (fbm(u * 8, v * 8, 15, 8, 3) - 0.5) * 0.08;
    r = mix(r, 0.7, wear(x));
    d[i] = d[i + 1] = d[i + 2] = clamp(r, 0, 1) * 255; d[i + 3] = 255;
  });
  const hgt = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    let h = 128 + (fbm(u * 8, v * 8, 13, 8, 4) - 0.5) * 70;
    const gr = vnoise(u * 150, v * 150, 14, 150);
    if (gr > 0.62) h += (gr - 0.62) * 170; // 骨材の飛び出し
    h -= wear(x) * 18;                      // 摩耗部はすり減って低い
    d[i] = d[i + 1] = d[i + 2] = clamp(h, 0, 255); d[i + 3] = 255;
  });
  // 補修パッチ跡（明るいアスファルト）
  for (let p = 0; p < 2; p++) {
    const cx = 80 + rng() * (S - 160), cy = 80 + rng() * (S - 160), r = 45 + rng() * 40;
    blobPath(col.ctx, rng, cx, cy, r); col.ctx.fillStyle = '#5b5e60'; col.ctx.fill();
    col.ctx.save(); blobPath(col.ctx, rng, cx, cy, r); col.ctx.clip();
    for (let q = 0; q < 300; q++) { // パッチ内の砂粒
      col.ctx.fillStyle = hexA(rng() < 0.5 ? '#3f4244' : '#6d7072', 0.5);
      col.ctx.fillRect(cx + (rng() - 0.5) * r * 2, cy + (rng() - 0.5) * r * 1.6, 1.5, 1.5);
    }
    col.ctx.restore();
    blobPath(hgt.ctx, rng, cx, cy, r); hgt.ctx.fillStyle = '#9c9c9c'; hgt.ctx.fill(); // 平らに
    blobPath(rgh.ctx, rng, cx, cy, r); rgh.ctx.fillStyle = '#bfbfbf'; rgh.ctx.fill(); // 0.75
  }
  // 骨材の粒
  for (let q = 0; q < 2600; q++) {
    const g = 62 + rng() * 90;
    col.ctx.fillStyle = hexA(`#${(g | 0).toString(16).padStart(2, '0')}${(g | 0).toString(16).padStart(2, '0')}${(g | 0).toString(16).padStart(2, '0')}`, 0.35);
    col.ctx.beginPath(); col.ctx.arc(rng() * S, rng() * S, 0.5 + rng(), 0, 6.2832); col.ctx.fill();
  }
  // 黒い裂缝（分叉）
  for (let c = 0; c < 3; c++) {
    const lines = crackLines(rng, rng() * S, rng() * S, rng() * 6.28, 260 + rng() * 200, 2);
    strokeLines(col.ctx, lines, '#101112', 2.2);
    strokeLines(col.ctx, lines, '#1c1d1f', 0.8);
    strokeLines(hgt.ctx, lines, '#3a3a3a', 3);
    strokeLines(rgh.ctx, lines, '#f2f2f2', 3.5); // 割れ目は最も粗い
  }
  // 車輪軌跡の摩耗（色も締めて低 rough らしく）
  for (const xc of [0.3, 0.72]) {
    bandGrad(col.ctx, xc, 0.11, '#4d5053', 0.4);
    bandGrad(hgt.ctx, xc, 0.11, '#606060', 0.5);
  }
  return { colorCanvas: col.c, roughCanvas: rgh.c, heightCanvas: hgt.c, strength: 1.4 };
}

function genConcrete() {
  const rng = mulberry32(21);
  const col = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    const g = 150 + (fbm(u * 5, v * 5, 21, 8, 4) - 0.5) * 18 + (vnoise(u * 220, v * 220, 22, 220) - 0.5) * 10;
    d[i] = g + 3; d[i + 1] = g + 1; d[i + 2] = g - 5; d[i + 3] = 255;
  });
  const rgh = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    d[i] = d[i + 1] = d[i + 2] = clamp(0.84 + (fbm(u * 8, v * 8, 25, 8, 3) - 0.5) * 0.07, 0, 1) * 255; d[i + 3] = 255;
  });
  const hgt = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    d[i] = d[i + 1] = d[i + 2] = clamp(128 + (fbm(u * 12, v * 12, 23, 8, 4) - 0.5) * 50, 0, 255); d[i + 3] = 255;
  });
  // 打継ぎ・型枠跡：水平の継ぎ目＋型枠の継ぎすじ
  for (const ctxPair of [[col.ctx, 'rgba(60,60,58,0.35)', 2], [hgt.ctx, '#8a8a8a', 3]]) {
    const [ctx, c, w] = ctxPair;
    ctx.fillStyle = c; ctx.fillRect(0, 0, S, w); ctx.fillRect(0, S - w, S, w);
    ctx.fillRect(0, S * 0.52, S, 1);
  }
  // 型枠タイ孔
  for (const [tx, ty] of [[0.24, 0.3], [0.76, 0.72]]) {
    col.ctx.fillStyle = 'rgba(70,70,66,0.8)';
    col.ctx.beginPath(); col.ctx.arc(tx * S, ty * S, 5, 0, 6.2832); col.ctx.fill();
    col.ctx.strokeStyle = 'rgba(120,120,115,0.6)'; col.ctx.lineWidth = 1.5; col.ctx.stroke();
    hgt.ctx.fillStyle = '#5a5a5a';
    hgt.ctx.beginPath(); hgt.ctx.arc(tx * S, ty * S, 5, 0, 6.2832); hgt.ctx.fill();
  }
  // 雨だれ筋
  streaks(col.ctx, rng, 7, { color: '#3a3f38', minW: 2, maxW: 7, minA: 0.05, maxA: 0.13 });
  streaks(rgh.ctx, rng, 5, { color: '#e6e6e6', minW: 2, maxW: 6, minA: 0.15, maxA: 0.3 });
  streaks(hgt.ctx, rng, 5, { color: '#9a9a9a', minW: 2, maxW: 6, minA: 0.2, maxA: 0.35 });
  // 苔じみ（下部）
  mossBottom(col.ctx, rng, 26, '#3f5230');
  mossBottom(rgh.ctx, rng, 20, '#f0f0f0');
  return { colorCanvas: col.c, roughCanvas: rgh.c, heightCanvas: hgt.c, strength: 0.8 };
}

function genMortar() {
  const rng = mulberry32(31);
  const col = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    const n = fbm(u * 4, v * 4, 31, 8, 4);
    const stip = vnoise(u * 300, v * 300, 32, 300); // コテ目の微細な凹凸
    const m = 1 + (n - 0.5) * 0.14 + (stip - 0.5) * 0.05;
    d[i] = clamp(180 * m, 0, 255); d[i + 1] = clamp(172 * m, 0, 255); d[i + 2] = clamp(156 * m, 0, 255); d[i + 3] = 255;
  });
  const rgh = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    d[i] = d[i + 1] = d[i + 2] = clamp(0.82 + (fbm(u * 6, v * 6, 35, 8, 3) - 0.5) * 0.14, 0.7, 0.96) * 255; d[i + 3] = 255;
  });
  const hgt = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    d[i] = d[i + 1] = d[i + 2] = clamp(128 + (fbm(u * 40, v * 40, 33, 8, 3) - 0.5) * 36, 0, 255); d[i + 3] = 255;
  });
  // 縦方向の雨だれ筋（複数本・揺らぎ・濃淡）
  streaks(col.ctx, rng, 10, { color: '#4a463c', minW: 2, maxW: 9, minA: 0.05, maxA: 0.14 });
  streaks(col.ctx, rng, 3, { color: '#57534a', minW: 16, maxW: 34, minA: 0.03, maxA: 0.05 }); // 太い滲み
  streaks(rgh.ctx, rng, 6, { color: '#d9d9d9', minW: 2, maxW: 8, minA: 0.15, maxA: 0.3 });
  streaks(hgt.ctx, rng, 6, { color: '#8e8e8e', minW: 2, maxW: 8, minA: 0.2, maxA: 0.35 });
  // 微細クラック
  for (let c = 0; c < 2; c++) {
    const lines = crackLines(rng, rng() * S, rng() * S, rng() * 6.28, 130 + rng() * 120, 1);
    strokeLines(col.ctx, lines, 'rgba(72,66,56,0.5)', 1);
    strokeLines(hgt.ctx, lines, '#7c7c7c', 1.2);
  }
  // 下部の汚れ・苔気味
  mossBottom(col.ctx, rng, 14, '#4c5238');
  return { colorCanvas: col.c, roughCanvas: rgh.c, heightCanvas: hgt.c, strength: 0.6 };
}

function genWood() {
  const rng = mulberry32(41);
  const planks = 5; // 1m に 5 本 ≈ 幅 20cm の板
  const grainAt = (u, v, p) => fbm(u * 44 + p * 17, v * 5, 41, 44, 4); // 縦に走る木目
  const col = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    const p = Math.floor(u * planks);
    const local = u * planks - p;
    const edge = Math.min(local, 1 - local) * S / planks;
    const sh = 0.78 + 0.44 * grainAt(u, v, p) + (hash2(p, 7, 42) - 0.5) * 0.22; // 板ごとの色ムラ
    let r = 112 * sh, g = 84 * sh, b = 56 * sh;
    if (edge < 2.5) { const t = 1 - edge / 2.5; r *= 1 - 0.55 * t; g *= 1 - 0.58 * t; b *= 1 - 0.5 * t; } // 継ぎ目の陰
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
  });
  const rgh = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    d[i] = d[i + 1] = d[i + 2] = clamp(0.78 + (fbm(u * 20, v * 8, 43, 8, 3) - 0.5) * 0.1, 0, 1) * 255; d[i + 3] = 255;
  });
  const hgt = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    const p = Math.floor(u * planks);
    const local = u * planks - p;
    const edge = Math.min(local, 1 - local) * S / planks;
    let h = 128 + (grainAt(u, v, p) - 0.5) * 46;
    if (edge < 3) h -= (1 - edge / 3) * 80; // 板の継ぎ目は凹み
    d[i] = d[i + 1] = d[i + 2] = clamp(h, 0, 255); d[i + 3] = 255;
  });
  // 節（年輪リング）
  for (let k = 0; k < 3; k++) {
    const kx = (Math.floor(rng() * planks) + 0.5) * S / planks + (rng() - 0.5) * 20;
    const ky = rng() * S, kr = 5 + rng() * 7;
    for (let ring = 3; ring >= 0; ring--) {
      col.ctx.strokeStyle = ring === 0 ? '#3d2a17' : hexA('#4a3421', 0.5);
      col.ctx.lineWidth = 1.6;
      col.ctx.beginPath(); col.ctx.ellipse(kx, ky, kr + ring * 3, (kr + ring * 3) * 1.35, 0, 0, 6.2832); col.ctx.stroke();
    }
    col.ctx.fillStyle = '#33220f';
    col.ctx.beginPath(); col.ctx.ellipse(kx, ky, kr * 0.5, kr * 0.7, 0, 0, 6.2832); col.ctx.fill();
    hgt.ctx.fillStyle = '#c2c2c2';
    hgt.ctx.beginPath(); hgt.ctx.ellipse(kx, ky, kr + 4, (kr + 4) * 1.35, 0, 0, 6.2832); hgt.ctx.fill();
    hgt.ctx.fillStyle = '#6a6a6a';
    hgt.ctx.beginPath(); hgt.ctx.ellipse(kx, ky, kr * 0.5, kr * 0.7, 0, 0, 6.2832); hgt.ctx.fill();
  }
  // 色あせ：上側は日焼けで明るい／下側は濡れて暗い
  let g1 = col.ctx.createLinearGradient(0, 0, 0, S * 0.45);
  g1.addColorStop(0, 'rgba(255,240,210,0.16)'); g1.addColorStop(1, 'rgba(255,240,210,0)');
  col.ctx.fillStyle = g1; col.ctx.fillRect(0, 0, S, S * 0.45);
  let g2 = col.ctx.createLinearGradient(0, S * 0.55, 0, S);
  g2.addColorStop(0, 'rgba(8,6,4,0)'); g2.addColorStop(1, 'rgba(8,6,4,0.4)');
  col.ctx.fillStyle = g2; col.ctx.fillRect(0, 0, S, S);
  // 下側＝濡れ：rough を下げる
  let g3 = rgh.ctx.createLinearGradient(0, S * 0.55, 0, S);
  g3.addColorStop(0, 'rgba(115,115,115,0)'); g3.addColorStop(1, 'rgba(115,115,115,0.75)');
  rgh.ctx.fillStyle = g3; rgh.ctx.fillRect(0, 0, S, S);
  return { colorCanvas: col.c, roughCanvas: rgh.c, heightCanvas: hgt.c, strength: 1.0 };
}

function genTile() {
  const rng = mulberry32(51);
  const cols = 8;        // 日本瓦：1m に約 8 列
  const rowH = 0.35;     // 段（横目地）の間隔 m
  const rib = (x, y) => {
    const u = x / S, v = y / S;
    const c = Math.floor(u * cols), lx = u * cols - c;
    const prof = Math.sin(Math.PI * lx); // 半円リブ断面 0..1
    const rowv = ((v % rowH) + rowH) % rowH;
    return { c, lx, prof, rowv, u, v };
  };
  const col = pixelCanvas((x, y, d, i) => {
    const { c, prof, rowv, u, v } = rib(x, y);
    const colSh = 0.85 + 0.3 * hash2(c, 7, 51);
    let sh = (0.3 + 0.7 * Math.pow(prof, 0.65)) * colSh;
    const n = fbm(u * cols * 2, v * 6, 51, 64, 3);
    sh *= 0.9 + n * 0.2;
    let r = 56 * sh, g = 64 * sh, b = 78 * sh; // 藍釉がかった瓦色
    if (rowv < 0.008) { r *= 0.55; g *= 0.55; b *= 0.58; } // 段の接合線
    // 溝に入った苔（下部多め）
    if (prof < 0.22 && v > 0.45 && hash2(x >> 2, y >> 2, 52) < 0.22 * (0.4 + v)) {
      const m = 0.5 + hash2(x, y, 53) * 0.5;
      r = mix(r, 52, m); g = mix(g, 74, m); b = mix(b, 34, m);
    }
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
  });
  const rgh = pixelCanvas((x, y, d, i) => {
    const { prof, rowv, v } = rib(x, y);
    let r = mix(0.2, 0.85, smoothstep(0.42, 0.68, 1 - prof)); // リブ頂は釉薬で低 rough
    if (rowv < 0.01) r = 0.8;
    if (prof < 0.22 && v > 0.45 && hash2(x >> 2, y >> 2, 52) < 0.22 * (0.4 + v)) r = 0.92; // 苔
    d[i] = d[i + 1] = d[i + 2] = r * 255; d[i + 3] = 255;
  });
  const hgt = pixelCanvas((x, y, d, i) => {
    const { prof, rowv, u, v } = rib(x, y);
    let h = 40 + prof * 195 + (fbm(u * 30, v * 30, 55, 32, 3) - 0.5) * 18;
    if (rowv < 0.01) h -= 55; // 段の凹み
    d[i] = d[i + 1] = d[i + 2] = clamp(h, 0, 255); d[i + 3] = 255;
  });
  // 釉薬の縦ハイライト（リブ頂に沿う細い光沢すじ）
  col.ctx.globalAlpha = 0.1;
  for (let c = 0; c < cols; c++) {
    const cx = (c + 0.5) * S / cols;
    col.ctx.fillStyle = '#aebdd4';
    col.ctx.fillRect(cx - 3, 0, 6, S);
  }
  col.ctx.globalAlpha = 1;
  // 割れ・欠け
  for (let k = 0; k < 2; k++) strokeLines(col.ctx, crackLines(rng, rng() * S, rng() * S, 1.57 + (rng() - 0.5), 90, 0), '#22262c', 1.2);
  return { colorCanvas: col.c, roughCanvas: rgh.c, heightCanvas: hgt.c, strength: 2.4 };
}

function genBrick() {
  const rng = mulberry32(61);
  const bw = 0.5, bh = 0.25, jt = 0.018; // ブロック 50×25cm、目地 1.8cm
  const at = (u, v) => {
    const row = Math.floor(v / bh);
    const off = (row % 2) * 0.25; // 2 段ずつ半丁ずらし
    const bx = (u + off) % bw;
    const hy = v % bh;
    const joint = bx < jt || bx > bw - jt || hy < jt;
    const bid = Math.floor((u + off) / bw);
    return { row, bid, joint };
  };
  const col = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    const { row, bid, joint } = at(u, v);
    const n = fbm(u * 10, v * 10, 61, 8, 4);
    const sp = vnoise(u * 260, v * 260, 62, 260);
    if (joint) {
      const g = 168 + (n - 0.5) * 16 + (sp - 0.5) * 8;
      d[i] = g; d[i + 1] = g - 2; d[i + 2] = g - 8;
    } else {
      const sh = 0.9 + 0.2 * hash2(bid, row, 63) + (n - 0.5) * 0.16 + (sp - 0.5) * 0.07;
      d[i] = 145 * sh; d[i + 1] = 142 * sh; d[i + 2] = 136 * sh;
    }
    d[i + 3] = 255;
  });
  const rgh = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    const { joint } = at(u, v);
    const r = joint ? 0.92 : 0.84 + (fbm(u * 12, v * 12, 65, 8, 3) - 0.5) * 0.08;
    d[i] = d[i + 1] = d[i + 2] = clamp(r, 0, 1) * 255; d[i + 3] = 255;
  });
  const hgt = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    const { joint } = at(u, v);
    const h = joint ? 62 : 128 + (fbm(u * 14, v * 14, 64, 8, 4) - 0.5) * 44;
    d[i] = d[i + 1] = d[i + 2] = clamp(h, 0, 255); d[i + 3] = 255;
  });
  // 風化欠け：ブロック縁の小さなカケラ（中は新しい明るい断面）
  for (let k = 0; k < 6; k++) {
    const cx = rng() * S, cy = rng() * S, r = 4 + rng() * 9;
    col.ctx.fillStyle = '#b9b6ae';
    col.ctx.beginPath();
    for (let p = 0; p < 6; p++) {
      const a = rng() * 6.2832, rr = r * (0.4 + rng() * 0.6);
      p === 0 ? col.ctx.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr)
              : col.ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    col.ctx.closePath(); col.ctx.fill();
    col.ctx.strokeStyle = 'rgba(70,68,62,0.5)'; col.ctx.lineWidth = 1; col.ctx.stroke();
    hgt.ctx.fillStyle = '#8f8f8f'; hgt.ctx.fill();
  }
  // 下部コケ
  mossBottom(col.ctx, rng, 30, '#3a4f28');
  mossBottom(rgh.ctx, rng, 24, '#f2f2f2');
  mossBottom(hgt.ctx, rng, 18, '#a8a8a8');
  return { colorCanvas: col.c, roughCanvas: rgh.c, heightCanvas: hgt.c, strength: 1.4 };
}

function genMetal() {
  const rng = mulberry32(71);
  const rustAt = (u, v) => {
    // 広い範囲に淡く滲むさび + 細かな斑点。しつこい点々にならないよう敷居を下げぼかす
    let rm = smoothstep(0.4, 0.66, fbm(u * 7 + 2, v * 7 - 1, 72, 8, 4));
    rm = clamp((rm * 0.85 + fbm(u * 20, v * 20, 73, 16, 2) * 0.3 - 0.22) / 0.68, 0, 1);
    return rm;
  };
  const col = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    const corr = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 4); // トタンの波板うねり
    const n = fbm(u * 6, v * 6, 71, 8, 4);
    let g = 122 + corr * 16 + (n - 0.5) * 22;
    let r = g * 0.98, gg = g, b = g * 1.02;
    const gm = smoothstep(0.58, 0.78, fbm(u * 4, v * 4 + 3, 74, 8, 3)); // 汚れのまだら
    r = mix(r, 62, gm * 0.5); gg = mix(gg, 60, gm * 0.5); b = mix(b, 55, gm * 0.5);
    const rm = rustAt(u, v); // さび斑（くすんだオレンジ茶）
    if (rm > 0) {
      const rn = 0.72 + 0.5 * vnoise(u * 90, v * 90, 75, 90);
      r = mix(r, 126 * rn, rm); gg = mix(gg, 64 * rn, rm); b = mix(b, 32 * rn, rm);
    }
    d[i] = r; d[i + 1] = gg; d[i + 2] = b; d[i + 3] = 255;
  });
  const rgh = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    const rm = rustAt(u, v);
    const gm = smoothstep(0.58, 0.78, fbm(u * 4, v * 4 + 3, 74, 8, 3));
    const r = clamp(0.45 + rm * 0.45 + gm * 0.15, 0.4, 0.9);
    d[i] = d[i + 1] = d[i + 2] = r * 255; d[i + 3] = 255;
  });
  const hgt = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    const corr = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 4);
    const h = 128 + (corr - 0.5) * 26 + (fbm(u * 30, v * 30, 77, 32, 3) - 0.5) * 26 + rustAt(u, v) * 14;
    d[i] = d[i + 1] = d[i + 2] = clamp(h, 0, 255); d[i + 3] = 255;
  });
  // さび斑から垂れた筋
  for (let k = 0; k < 8; k++) {
    const x0 = rng() * S, y0 = rng() * S * 0.6, len = 40 + rng() * 120;
    const g = col.ctx.createLinearGradient(0, y0, 0, y0 + len);
    g.addColorStop(0, 'rgba(122,64,30,0.4)'); g.addColorStop(1, 'rgba(122,64,30,0)');
    col.ctx.fillStyle = g;
    col.ctx.fillRect(x0 - 1.5, y0, 3, len);
  }
  // 汚れの雨だれ
  streaks(col.ctx, rng, 5, { color: '#2e3033', minW: 2, maxW: 6, minA: 0.05, maxA: 0.12 });
  return { colorCanvas: col.c, roughCanvas: rgh.c, heightCanvas: hgt.c, strength: 0.5 };
}

function genDirt() {
  const rng = mulberry32(81);
  const col = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    const n = fbm(u * 6, v * 6, 81, 8, 4);
    const sp = vnoise(u * 240, v * 240, 82, 240);
    const m = 0.82 + (n - 0.5) * 0.5 + (sp - 0.5) * 0.12; // 湿った土
    d[i] = clamp(96 * m, 0, 255); d[i + 1] = clamp(76 * m, 0, 255); d[i + 2] = clamp(52 * m, 0, 255); d[i + 3] = 255;
  });
  const rgh = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    d[i] = d[i + 1] = d[i + 2] = clamp(0.93 + (fbm(u * 10, v * 10, 85, 8, 3) - 0.5) * 0.06, 0, 1) * 255; d[i + 3] = 255;
  });
  const hgt = pixelCanvas((x, y, d, i) => {
    const u = x / S, v = y / S;
    d[i] = d[i + 1] = d[i + 2] = clamp(128 + (fbm(u * 14, v * 14, 84, 8, 4) - 0.5) * 80, 0, 255); d[i + 3] = 255;
  });
  // 小石
  for (let k = 0; k < 320; k++) {
    const x = rng() * S, y = rng() * S, r = 1 + rng() * 3.5;
    const g = 82 + rng() * 46; // 湿った土に映えすぎない暗めの石
    const hex = `#${(g | 0).toString(16).padStart(2, '0')}${((g * 0.96) | 0).toString(16).padStart(2, '0')}${((g * 0.9) | 0).toString(16).padStart(2, '0')}`;
    col.ctx.globalAlpha = 0.85;
    col.ctx.fillStyle = hex;
    col.ctx.beginPath(); col.ctx.arc(x, y, r, 0, 6.2832); col.ctx.fill();
    col.ctx.globalAlpha = 0.3;
    col.ctx.fillStyle = 'rgb(225,220,210)'; // 左上のハイライト
    col.ctx.beginPath(); col.ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.45, 0, 6.2832); col.ctx.fill();
    hgt.ctx.fillStyle = '#c9c9c9';
    hgt.ctx.beginPath(); hgt.ctx.arc(x, y, r, 0, 6.2832); hgt.ctx.fill();
    rgh.ctx.fillStyle = '#a6a6a6'; // 石は少し低め 0.65
    rgh.ctx.beginPath(); rgh.ctx.arc(x, y, r, 0, 6.2832); rgh.ctx.fill();
  }
  col.ctx.globalAlpha = 1;
  // 落ち葉
  for (let k = 0; k < 55; k++) {
    const x = rng() * S, y = rng() * S, a = rng() * 6.2832;
    const rx = 4 + rng() * 5, ry = 2 + rng() * 2.6;
    const pal = ['#7d5628', '#8a6832', '#6b4520', '#96742f', '#7a4c1e', '#5f3a18'];
    col.ctx.save(); col.ctx.translate(x, y); col.ctx.rotate(a);
    col.ctx.fillStyle = pal[(rng() * pal.length) | 0];
    col.ctx.beginPath(); col.ctx.ellipse(0, 0, rx, ry, 0, 0, 6.2832); col.ctx.fill();
    col.ctx.strokeStyle = 'rgba(30,20,10,0.5)'; col.ctx.lineWidth = 0.7;
    col.ctx.beginPath(); col.ctx.moveTo(-rx, 0); col.ctx.lineTo(rx, 0); col.ctx.stroke(); // 葉脈
    col.ctx.restore();
    hgt.ctx.fillStyle = '#b8b8b8';
    hgt.ctx.beginPath(); hgt.ctx.ellipse(x, y, rx, ry, a, 0, 6.2832); hgt.ctx.fill();
    rgh.ctx.fillStyle = '#8c8c8c'; // 葉は湿って低め 0.55
    rgh.ctx.beginPath(); rgh.ctx.ellipse(x, y, rx, ry, a, 0, 6.2832); rgh.ctx.fill();
  }
  return { colorCanvas: col.c, roughCanvas: rgh.c, heightCanvas: hgt.c, strength: 1.5 };
}

// ---------- 仕上げ ----------

export function createTextures(THREE) {
  function tex(canvas, srgb) {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace; // rough/normal はデフォルト(NoColorSpace)のまま
    t.anisotropy = 8;
    return t;
  }
  function pack(g) {
    return {
      map: tex(g.colorCanvas, true),
      rough: tex(g.roughCanvas, false),
      normal: tex(makeNormalFromHeight(g.heightCanvas, g.strength), false),
    };
  }
  // 3 枚つづりを clone して repeat を設定した同形オブジェクトを返す
  function retex(texObj, rx, ry) {
    const o = {};
    for (const k of ['map', 'rough', 'normal']) {
      const t = texObj[k].clone();
      t.repeat.set(rx, ry);
      t.needsUpdate = true;
      o[k] = t;
    }
    return o;
  }
  return {
    asphalt: pack(genAsphalt()),
    concrete: pack(genConcrete()),
    mortar: pack(genMortar()),
    wood: pack(genWood()),
    tile: pack(genTile()),
    brick: pack(genBrick()),
    metal: pack(genMetal()),
    dirt: pack(genDirt()),
    retex,
  };
}
