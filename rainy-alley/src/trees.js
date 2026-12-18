// 樹木・庭木・生け垣モジュール。
// 路地両側の庭から張り出す松・広葉樹・奥のシルエット高木・背景の樹冠・塀から顔を出す生け垣を
// すべて手続き生成（CanvasTexture の葉カード + 曲がったチューブの幹/枝）で構築する。
//
// 座標系: 歩行方向は -Z、lateral > 0 が右側。木は roadPoint(z, lateral, 0) を根元に、
// ローカル +X が「路地中心方向」になるよう回転して配置する。
// 葉カードは InstancedMesh（交叉 2 面 / 垂れ下がりは単面）で数百枚単位、影は幹・枝のみ。
import * as THREE from 'three';
import { SUN_DIR } from './config.js';
import {
  makeRng, roadPoint, alleyFrame, contactShadowTexture, TAU, clamp, lerp,
} from './lib.js';

// ============================================================
// 葉の色（リニア RGB・テクスチャに乗算するインスタンスカラー）
// ============================================================
const PAL_BROAD = {
  dark: [0.140, 0.250, 0.215], // 影の深い青緑
  mid: [0.330, 0.560, 0.235],  // 瑞々しい黄緑
  warm: [0.900, 0.580, 0.220], // 夕日に透ける暖色（黄金〜アンバー寄り）
};
const PAL_PINE = {
  dark: [0.130, 0.245, 0.235],
  mid: [0.320, 0.520, 0.340],
  warm: [0.840, 0.520, 0.220],
};
const PAL_TALL = {
  dark: [0.095, 0.175, 0.185],
  mid: [0.230, 0.390, 0.250],
  warm: [0.560, 0.380, 0.190],
};
const PAL_HEDGE = {
  dark: [0.095, 0.185, 0.150],
  mid: [0.195, 0.360, 0.195],
  light: [0.330, 0.470, 0.230],
  warm: [0.600, 0.460, 0.210],
};
const PAL_BG = {
  dark: [0.056, 0.108, 0.122],
  mid: [0.112, 0.205, 0.148],
  warm: [0.420, 0.300, 0.170],
};

// 太陽方向との一致度 → 色の配分（warmBase/Gain, darkBase/Gain）
const PINE_TONE = { warmBase: 0.045, warmGain: 0.23, darkBase: 0.58, darkGain: 0.30 };
const BROAD_TONE = { warmBase: 0.06, warmGain: 0.36, darkBase: 0.52, darkGain: 0.30 };
const TALL_TONE = { warmBase: 0.015, warmGain: 0.085, darkBase: 0.66, darkGain: 0.22 };
const MED_TONE = { warmBase: 0.07, warmGain: 0.36, darkBase: 0.50, darkGain: 0.30 };
const HEDGE_TONE = { warmBase: 0.05, warmGain: 0.17, darkBase: 0.46, darkGain: 0.28 };
const BG_TONE = { warmBase: 0.0, warmGain: 0.06, darkBase: 0.80, darkGain: 0.22 };

// ============================================================
// CanvasTexture（起動時に一度だけ生成してキャッシュ）
// ============================================================
let _TEX = null;

function makeCanvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
const cl = (v) => Math.max(0, Math.min(255, v));
const rgb = (r, g, b) => `rgb(${Math.round(cl(r))},${Math.round(cl(g))},${Math.round(cl(b))})`;
const rgba = (r, g, b, a) => `rgba(${Math.round(cl(r))},${Math.round(cl(g))},${Math.round(cl(b))},${a})`;

function canvasTexture(c) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 4;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// 折れ線上の点と接線角（t ∈ [0,1] を長さで補間）
function polyPoint(stem, t) {
  const seg = [];
  let total = 0;
  for (let i = 1; i < stem.length; i++) {
    const d = Math.hypot(stem[i][0] - stem[i - 1][0], stem[i][1] - stem[i - 1][1]);
    seg.push(d); total += d;
  }
  let want = t * total;
  for (let i = 0; i < seg.length; i++) {
    if (want <= seg[i] || i === seg.length - 1) {
      const k = seg[i] > 0 ? Math.min(1, want / seg[i]) : 0;
      return {
        x: lerp(stem[i][0], stem[i + 1][0], k),
        y: lerp(stem[i][1], stem[i + 1][1], k),
        ang: Math.atan2(stem[i + 1][1] - stem[i][1], stem[i + 1][0] - stem[i][0]),
      };
    }
    want -= seg[i];
  }
  const l = stem[stem.length - 1];
  return { x: l[0], y: l[1], ang: 0 };
}

// 葉 1 枚（楕円〜披針形）。col は sRGB の [r,g,b]。濡れの艶ハイライト付き。
function drawBroadLeaf(g, x, y, len, wid, ang, col, rng, glow = 0) {
  g.save();
  g.translate(x, y);
  g.rotate(ang);
  // 葉身
  g.beginPath();
  g.moveTo(0, 0);
  g.bezierCurveTo(len * 0.20, -wid * 0.56, len * 0.66, -wid * 0.50, len, 0);
  g.bezierCurveTo(len * 0.66, wid * 0.50, len * 0.20, wid * 0.56, 0, 0);
  g.closePath();
  // 幅方向のグラデーション（上側が明るく、下側が暗い）
  let gr = g.createLinearGradient(0, -wid * 0.55, 0, wid * 0.55);
  gr.addColorStop(0, rgb(col[0] * 1.16 + 10, col[1] * 1.15 + 9, col[2] * 1.10 + 6));
  gr.addColorStop(0.45, rgb(col[0], col[1], col[2]));
  gr.addColorStop(1, rgb(col[0] * 0.66, col[1] * 0.70, col[2] * 0.68));
  g.fillStyle = gr;
  g.fill();
  // 先端側の明るみ（夕日を透かしたような淡い暖色）
  gr = g.createLinearGradient(0, 0, len, 0);
  gr.addColorStop(0, 'rgba(255,252,220,0)');
  gr.addColorStop(0.62, `rgba(255,250,205,${0.10 + glow * 0.14})`);
  gr.addColorStop(1, 'rgba(255,244,185,0)');
  g.fillStyle = gr;
  g.fill();
  // 葉脈（主脈＋側脈）
  g.strokeStyle = 'rgba(28,46,30,0.36)';
  g.lineWidth = Math.max(1, len * 0.022);
  g.beginPath();
  g.moveTo(len * 0.04, 0);
  g.quadraticCurveTo(len * 0.5, -wid * 0.02, len * 0.93, 0);
  g.stroke();
  g.lineWidth = 1;
  g.strokeStyle = 'rgba(28,46,30,0.22)';
  for (let k = 0; k < 4; k++) {
    const px = len * (0.20 + k * 0.17);
    const off = wid * 0.34 * (1 - k * 0.14);
    g.beginPath();
    g.moveTo(px, 0); g.lineTo(px + len * 0.13, -off);
    g.moveTo(px, 0); g.lineTo(px + len * 0.13, off);
    g.stroke();
  }
  // 濡れの艶（上側に細長いハイライト）
  const hx = len * (0.42 + rng.range(-0.08, 0.1));
  const hy = -wid * 0.22;
  const hr = len * 0.26;
  const hg = g.createRadialGradient(hx, hy, 0, hx, hy, hr);
  hg.addColorStop(0, 'rgba(255,255,242,0.62)');
  hg.addColorStop(0.45, 'rgba(246,255,236,0.22)');
  hg.addColorStop(1, 'rgba(240,255,230,0)');
  g.save();
  g.translate(hx, hy); g.scale(1, 0.42); g.translate(-hx, -hy);
  g.fillStyle = hg;
  g.beginPath(); g.arc(hx, hy, hr, 0, TAU); g.fill();
  g.restore();
  g.restore();
}

// 広葉樹の葉クラスター（枝に沿って小葉が密に付くカード）。512px。
function makeBroadleafTexture(seed, variant = 0) {
  const S = 512, CX = 256, CY = 256, R = 236;
  const c = makeCanvas(S);
  const g = c.getContext('2d');
  const rng = makeRng(seed);
  const pal = [
    [148, 184, 120], [168, 196, 126], [188, 200, 132], [136, 172, 116],
    [196, 194, 128], [120, 158, 124], [176, 188, 110], [158, 178, 104],
  ];
  const stems = variant === 0 ? [
    [[256, 500], [252, 420], [262, 335], [250, 235], [258, 138], [254, 84]],
    [[250, 438], [176, 392], [136, 328], [112, 258], [104, 204]],
    [[260, 410], [332, 366], [384, 314], [412, 250], [420, 196]],
    [[258, 340], [322, 288], [360, 226], [372, 162]],
    [[254, 326], [194, 282], [156, 224], [142, 162]],
    [[256, 460], [326, 450], [392, 424], [432, 380]],
    [[252, 464], [180, 452], [118, 424], [84, 374]],
    [[258, 396], [272, 334], [296, 276], [306, 222]],
    [[256, 240], [230, 184], [220, 130]],
  ] : [
    [[256, 500], [248, 428], [264, 344], [252, 250], [260, 156], [252, 96]],
    [[250, 446], [168, 404], [124, 344], [100, 276]],
    [[262, 420], [340, 376], [392, 320], [420, 252]],
    [[256, 356], [190, 300], [148, 238], [132, 172]],
    [[260, 344], [328, 296], [372, 236], [390, 170]],
    [[254, 470], [188, 462], [134, 440], [92, 396]],
    [[258, 468], [330, 458], [392, 434], [426, 392]],
    [[256, 440], [282, 384], [296, 322], [300, 262]],
  ];
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // 小枝
  for (const st of stems) {
    g.strokeStyle = variant === 0 ? 'rgba(60,48,36,0.88)' : 'rgba(56,46,36,0.82)';
    g.lineWidth = variant === 0 ? 3.8 : 2.9;
    g.beginPath();
    g.moveTo(st[0][0], st[0][1]);
    for (let i = 1; i < st.length; i++) g.lineTo(st[i][0], st[i][1]);
    g.stroke();
  }
  const nBack = variant === 0 ? 48 : 36;
  const nFront = variant === 0 ? 112 : 90;
  const total = nBack + nFront;
  for (let i = 0; i < total; i++) {
    const back = i < nBack;
    const st = stems[Math.floor(rng() * stems.length) % stems.length];
    const pt = polyPoint(st, rng.range(0.08, 1.0));
    const side = rng.chance(0.5) ? 1 : -1;
    const baseAng = pt.ang + side * rng.range(0.52, 1.15) + rng.range(-0.16, 0.16);
    const len = (variant === 0 ? rng.range(38, 62) : rng.range(42, 68)) * (back ? 1.06 : 1.0);
    const wid = len * (variant === 0 ? rng.range(0.46, 0.56) : rng.range(0.36, 0.46));
    let bx = pt.x + rng.range(-10, 10);
    let by = pt.y + rng.range(-10, 10);
    // カードの縁に葉が接しないよう内側へ寄せる
    const radial = Math.hypot(bx - CX, by - CY);
    if (radial > 176) {
      bx = CX + (bx - CX) * (176 / radial);
      by = CY + (by - CY) * (176 / radial);
    }
    let ang = baseAng;
    let ex = bx + Math.cos(ang) * len;
    let ey = by + Math.sin(ang) * len;
    if (Math.hypot(ex - CX, ey - CY) > R) {
      const toC = Math.atan2(CY - by, CX - bx);
      ang = toC + rng.range(-0.8, 0.8);
      ex = bx + Math.cos(ang) * len; ey = by + Math.sin(ang) * len;
      if (Math.hypot(ex - CX, ey - CY) > R) ang = toC;
    }
    let col = pal[Math.floor(rng() * pal.length) % pal.length];
    if (back) {
      col = [col[0] * 0.60, col[1] * 0.66, col[2] * 0.64];
    } else {
      const v = rng.range(0.92, 1.1);
      col = [col[0] * v + rng.range(-6, 8), col[1] * v, col[2] * v + rng.range(-8, 4)];
    }
    drawBroadLeaf(g, bx, by, len, wid, ang, col, rng, back ? 0 : 0.5);
  }
  return canvasTexture(c);
}

// 松の針葉の房（細い針が放射状に集まる）。512px に 6 房。
function drawNeedleTuft(g, cx, cy, r, rng) {
  // 房の芯の暗がり
  const bg = g.createRadialGradient(cx, cy, 0, cx, cy, r * 0.55);
  bg.addColorStop(0, 'rgba(26,44,44,0.55)');
  bg.addColorStop(0.6, 'rgba(30,50,46,0.22)');
  bg.addColorStop(1, 'rgba(30,50,46,0)');
  g.fillStyle = bg;
  g.beginPath(); g.arc(cx, cy, r * 0.55, 0, TAU); g.fill();

  const n = 84;
  for (let i = 0; i < n; i++) {
    const a = rng.range(0, TAU);
    const len = r * rng.range(0.52, 1.02) * (0.9 + 0.2 * Math.abs(Math.cos(a)));
    const ca = Math.cos(a), sa = Math.sin(a);
    const ex = cx + ca * len;
    const ey = cy + sa * len + len * 0.10; // わずかに垂れる
    const mx = cx + ca * len * 0.55 - sa * len * 0.07;
    const my = cy + sa * len * 0.55 + ca * len * 0.02;
    const tone = rng();
    const c0 = [60, 92, 84];
    const c1 = [112, 150, 114];
    const c2 = tone > 0.72 ? [196, 196, 128] : [172, 198, 138];
    const gr = g.createLinearGradient(cx, cy, ex, ey);
    gr.addColorStop(0, rgb(c0[0], c0[1], c0[2]));
    gr.addColorStop(0.55, rgb(c1[0] + rng.range(-8, 10), c1[1] + rng.range(-8, 8), c1[2] + rng.range(-8, 8)));
    gr.addColorStop(1, rgb(c2[0], c2[1], c2[2]));
    g.strokeStyle = gr;
    g.lineWidth = rng.range(1.7, 2.7);
    g.beginPath();
    g.moveTo(cx, cy);
    g.quadraticCurveTo(mx, my, ex, ey);
    g.stroke();
  }
  // 濡れた針のハイライト
  for (let i = 0; i < 8; i++) {
    const a = rng.range(0, TAU);
    const len = r * rng.range(0.42, 0.95);
    g.strokeStyle = `rgba(240,248,226,${rng.range(0.32, 0.62)})`;
    g.lineWidth = rng.range(1.1, 1.9);
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len + len * 0.08);
    g.stroke();
  }
  // 芽（枝先の芯）
  g.fillStyle = 'rgba(56,46,34,0.92)';
  g.beginPath(); g.arc(cx, cy, rng.range(3.6, 5.4), 0, TAU); g.fill();
}

function makePineTexture(seed = 7001) {
  const S = 512;
  const c = makeCanvas(S);
  const g = c.getContext('2d');
  const rng = makeRng(seed);
  g.lineCap = 'round';
  const tufts = [
    [178, 168, 92], [340, 152, 96], [256, 262, 100],
    [150, 352, 96], [366, 348, 92], [258, 404, 84],
  ];
  // 小枝（下中心から各房へ）
  for (const [tx, ty] of tufts) {
    g.strokeStyle = 'rgba(62,50,38,0.82)';
    g.lineWidth = 4.4;
    g.beginPath();
    g.moveTo(256, 484);
    g.quadraticCurveTo(256 + (tx - 256) * 0.5, 384, tx, ty);
    g.stroke();
  }
  for (const [tx, ty, r] of tufts) drawNeedleTuft(g, tx, ty, r, rng);
  return canvasTexture(c);
}

// 生け垣用の小さな葉の密なテクスチャ。512px。
function scatterHedgeLeaf(g, rng, pal, mode) {
  const CX = 256, CY = 256, R = 244;
  // mode: 0=奥葉（暗い）, 1=手前葉, 2=若葉（明るい）
  let bx = 0, by = 0;
  for (let tries = 0; tries < 14; tries++) {
    bx = CX + rng.range(-196, 196);
    by = CY + rng.range(-196, 196);
    const d = Math.hypot(bx - CX, by - CY);
    if (d < 222 || (d < 238 && rng.chance(0.35))) break;
  }
  const len = mode === 0 ? rng.range(34, 48) : mode === 2 ? rng.range(20, 30) : rng.range(26, 40);
  const wid = len * rng.range(0.45, 0.60);
  let ang = rng.range(0, TAU);
  let ex = bx + Math.cos(ang) * len, ey = by + Math.sin(ang) * len;
  if (Math.hypot(ex - CX, ey - CY) > R) {
    const toC = Math.atan2(CY - by, CX - bx);
    ang = toC + rng.range(-0.9, 0.9);
    ex = bx + Math.cos(ang) * len; ey = by + Math.sin(ang) * len;
    if (Math.hypot(ex - CX, ey - CY) > R) ang = toC;
  }
  let col = pal[Math.floor(rng() * pal.length) % pal.length];
  if (mode === 0) {
    col = [col[0] * 0.56, col[1] * 0.64, col[2] * 0.60];
  } else if (mode === 2) {
    col = [col[0] * 1.1 + 14, col[1] * 1.1 + 12, col[2] * 1.02 + 4];
  } else {
    const v = rng.range(0.92, 1.08);
    col = [col[0] * v + rng.range(-6, 8), col[1] * v, col[2] * v + rng.range(-8, 4)];
  }
  drawBroadLeaf(g, bx, by, len, wid, ang, col, rng, mode === 2 ? 0.8 : mode === 0 ? 0 : 0.4);
}

function makeHedgeTexture(seed = 8001) {
  const S = 512;
  const c = makeCanvas(S);
  const g = c.getContext('2d');
  const rng = makeRng(seed);
  const pal = [
    [152, 188, 120], [172, 200, 128], [190, 206, 136], [140, 176, 118],
    [204, 202, 132], [126, 164, 122], [166, 190, 108],
  ];
  g.lineCap = 'round';
  // 奥の細い茎
  for (let i = 0; i < 12; i++) {
    const x0 = 256 + rng.range(-140, 140), y0 = 470 + rng.range(-40, 20);
    g.strokeStyle = 'rgba(50,42,32,0.55)';
    g.lineWidth = rng.range(2, 3.4);
    g.beginPath();
    g.moveTo(x0, y0);
    g.quadraticCurveTo(x0 + rng.range(-40, 40), 300 + rng.range(-60, 60), x0 + rng.range(-90, 90), 120 + rng.range(-40, 80));
    g.stroke();
  }
  for (let i = 0; i < 80; i++) scatterHedgeLeaf(g, rng, pal, 0);
  for (let i = 0; i < 205; i++) scatterHedgeLeaf(g, rng, pal, 1);
  for (let i = 0; i < 30; i++) scatterHedgeLeaf(g, rng, pal, 2);
  return canvasTexture(c);
}

function getTextures() {
  if (_TEX) return _TEX;
  _TEX = {
    broadA: makeBroadleafTexture(4107, 0),
    broadB: makeBroadleafTexture(4219, 1),
    pine: makePineTexture(7001),
    hedge: makeHedgeTexture(8001),
  };
  return _TEX;
}

// ============================================================
// マテリアル
// ============================================================
function cloneBase(M, key, fallbackHex, o = {}) {
  const src = M && M[key];
  let m;
  if (src && src.isMaterial) {
    m = src.clone();
    if (m.color) m.color = m.color.clone();
  } else {
    m = new THREE.MeshStandardMaterial({ color: fallbackHex, roughness: 0.86, metalness: 0.0 });
  }
  if (!m.color) m.color = new THREE.Color(0xffffff);
  if (o.colorMul) m.color.multiply(new THREE.Color(o.colorMul[0], o.colorMul[1], o.colorMul[2]));
  if (o.roughness !== undefined && 'roughness' in m) m.roughness = o.roughness;
  if (o.envMapIntensity !== undefined && 'envMapIntensity' in m) m.envMapIntensity = o.envMapIntensity;
  if (o.vertexColors) m.vertexColors = true;
  m.needsUpdate = true;
  return m;
}

function makeMaterials(M, tex) {
  const coolLeaf = (map, o = {}) => new THREE.MeshStandardMaterial({
    map,
    color: 0xffffff,
    alphaTest: o.alphaTest ?? 0.42,
    transparent: false,
    side: THREE.DoubleSide,
    depthWrite: true,
    roughness: o.roughness ?? 0.50,
    metalness: 0.0,
    envMapIntensity: o.env ?? 1.05,
  });
  const warmLeaf = (map, emissiveHex, strength, o = {}) => new THREE.MeshStandardMaterial({
    map,
    color: 0xffffff,
    alphaTest: o.alphaTest ?? 0.42,
    transparent: false,
    side: THREE.DoubleSide,
    depthWrite: true,
    roughness: o.roughness ?? 0.47,
    metalness: 0.0,
    envMapIntensity: o.env ?? 1.0,
    emissive: new THREE.Color(emissiveHex),
    emissiveIntensity: strength,
    emissiveMap: map,
  });
  return {
    // 葉カード（通常は透明切断のみ、warm は逆光で透けるよう弱い自己発光）
    broadCoolA: coolLeaf(tex.broadA, { roughness: 0.50, env: 1.05 }),
    broadWarmA: warmLeaf(tex.broadA, 0x74340f, 0.95, { roughness: 0.46 }),
    broadCoolB: coolLeaf(tex.broadB, { roughness: 0.50, env: 1.05 }),
    broadWarmB: warmLeaf(tex.broadB, 0x74340f, 0.95, { roughness: 0.46 }),
    pineCool: coolLeaf(tex.pine, { roughness: 0.54, env: 1.0, alphaTest: 0.36 }),
    pineWarm: warmLeaf(tex.pine, 0x6a3812, 0.58, { roughness: 0.50, alphaTest: 0.36 }),
    hedgeCool: coolLeaf(tex.hedge, { roughness: 0.50, env: 0.95, alphaTest: 0.40 }),
    hedgeWarm: warmLeaf(tex.hedge, 0x63360f, 0.55, { roughness: 0.46, alphaTest: 0.40 }),
    bgCool: coolLeaf(tex.broadB, { roughness: 0.60, env: 0.75, alphaTest: 0.34 }),
    // 幹・枝（M.bark / M.trunk を clone して色ムラを乗せる）
    barkPine: cloneBase(M, 'bark', 0x3b2f27, { colorMul: [0.82, 0.74, 0.68], roughness: 0.72, envMapIntensity: 0.85, vertexColors: true }),
    barkBroad: cloneBase(M, 'bark', 0x3a342e, { colorMul: [0.72, 0.74, 0.74], roughness: 0.76, envMapIntensity: 0.80, vertexColors: true }),
    barkFar: cloneBase(M, 'trunk', 0x34302c, { colorMul: [0.58, 0.62, 0.68], roughness: 0.82, envMapIntensity: 0.65, vertexColors: true }),
    twig: cloneBase(M, 'bark', 0x2f2822, { colorMul: [0.46, 0.42, 0.38], roughness: 0.80, envMapIntensity: 0.60, vertexColors: true }),
    hedgeCore: cloneBase(M, 'hedge', 0x27381f, { colorMul: [0.48, 0.56, 0.46], roughness: 0.84, envMapIntensity: 0.5 }),
  };
}

// ============================================================
// 葉カードのジオメトリ（交叉 2 面 / 単面）と InstancedMesh
// ============================================================
function makeCardGeometry(crossed = true) {
  const pos = [], nor = [], uv = [], idx = [];
  const UP = 0.42; // 法線を上向き寄りに（空 IBL が回り込む）
  const addQuad = (ax, ay, az, nx, ny, nz, flip) => {
    const base = pos.length / 3;
    const nl = Math.hypot(nx, ny + UP, nz) || 1;
    const NX = nx / nl, NY = (ny + UP) / nl, NZ = nz / nl;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let k = 0; k < 4; k++) {
      const u = corners[k][0], v = corners[k][1];
      pos.push(ax * u * 0.5, ay * v * 0.5, az * u * 0.5);
      nor.push(NX, NY, NZ);
      uv.push(u * 0.5 + 0.5, v * 0.5 + 0.5);
    }
    if (flip) idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    else idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  addQuad(1, 1, 0, 0, 0, 1, false); // X-Y 面
  if (crossed) addQuad(0, 1, 1, 1, 0, 0, true); // Z-Y 面
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

function makeInstanced(geometry, material, cards) {
  const im = new THREE.InstancedMesh(geometry, material, cards.length);
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    _e.set(c.tilt, c.yaw, c.roll, 'YXZ');
    _q.setFromEuler(_e);
    _p.set(c.x, c.y, c.z);
    _s.set(c.scale, c.scale * c.sy, c.scale);
    _m4.compose(_p, _q, _s);
    im.setMatrixAt(i, _m4);
    im.setColorAt(i, c.color);
  }
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.castShadow = false; // 葉カードは影を落とさない（幹・枝のみ）
  im.receiveShadow = true;
  if (im.computeBoundingSphere) im.computeBoundingSphere();
  return im;
}

// ============================================================
// 曲がった幹・枝（テーパー付きチューブを 1 ジオメトリへ統合）
// ============================================================
class Skeleton {
  constructor(seed = 1) {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = [];
    this.idx = [];
    this.count = 0;
    this.rng = makeRng(seed);
  }

  // points: [[x,y,z], ...]（CatmullRom で滑らかに）、r0→r1 へテーパー
  addTube(points, r0, r1, o = {}) {
    const rng = this.rng;
    const vecs = points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    const curve = new THREE.CatmullRomCurve3(vecs, false, 'catmullrom', 0.5);
    const len = curve.getLength();
    const segs = o.segs ?? clamp(Math.round(len * 1.5), 4, 16);
    const radial = o.radial ?? 6;
    const frames = curve.computeFrenetFrames(segs, false);
    const taper = o.taper ?? 0.9;
    const uScale = o.uScale ?? 0.5;
    const vScale = o.vScale ?? 2;
    const shade0 = o.shade ?? 1;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const p = curve.getPointAt(t);
      const N = frames.normals[i];
      const B = frames.binormals[i];
      const rad = r0 + (r1 - r0) * Math.pow(t, taper);
      // 根元は少し暗く（湿った樹皮）、周方向に色ムラ
      const ringShade = shade0 * (0.80 + 0.20 * rng()) * (t < 0.12 ? 0.84 + 0.16 * (t / 0.12) : 1.0);
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * TAU;
        const cs = Math.cos(a), sn = Math.sin(a);
        const ox = cs * N.x + sn * B.x;
        const oy = cs * N.y + sn * B.y;
        const oz = cs * N.z + sn * B.z;
        this.pos.push(p.x + ox * rad, p.y + oy * rad, p.z + oz * rad);
        this.nor.push(ox, oy, oz);
        this.uv.push(t * len * uScale, (j / radial) * vScale);
        const sh = clamp(ringShade * (0.84 + 0.26 * rng()), 0.42, 1.2);
        this.col.push(sh * (0.98 + 0.04 * rng()), sh, sh * (0.94 + 0.06 * rng()));
      }
    }
    const ring = radial + 1;
    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < radial; j++) {
        const a = this.count + i * ring + j;
        const b = a + 1;
        const c = a + ring;
        const d = c + 1;
        this.idx.push(a, b, c, b, d, c);
      }
    }
    this.count += (segs + 1) * ring;
    return this;
  }

  build() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setIndex(this.idx);
    geo.computeBoundingSphere();
    return geo;
  }
}

// 根張り（地面に少し埋める）
function addRootFlare(sk, rng, n = 4, spread = 0.9) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rng.range(-0.4, 0.4);
    const d = spread * rng.range(0.78, 1.15);
    const ca = Math.cos(a), sa = Math.sin(a);
    sk.addTube([
      [0, 0.48, 0],
      [ca * 0.38 * spread, 0.36, sa * 0.38 * spread],
      [ca * d * 0.64, 0.08, sa * d * 0.64],
      [ca * d, -0.28, sa * d],
    ], 0.13, 0.035, { radial: 5, segs: 5, shade: 0.82 });
  }
}

// インデックス付きジオメトリ（position/normal/uv）の結合
function mergeIndexed(geos) {
  let vc = 0, ic = 0;
  for (const g of geos) {
    vc += g.attributes.position.count;
    ic += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(vc * 3);
  const nor = new Float32Array(vc * 3);
  const uv = new Float32Array(vc * 2);
  const idx = new Uint32Array(ic);
  let vo = 0, io = 0;
  for (const g of geos) {
    const pa = g.attributes.position.array;
    const na = g.attributes.normal.array;
    const ua = g.attributes.uv ? g.attributes.uv.array : null;
    pos.set(pa, vo * 3);
    nor.set(na, vo * 3);
    if (ua) uv.set(ua, vo * 2);
    if (g.index) {
      const gi = g.index.array;
      for (let k = 0; k < gi.length; k++) idx[io + k] = gi[k] + vo;
      io += gi.length;
    } else {
      for (let k = 0; k < pa.length / 3; k++) idx[io + k] = k + vo;
      io += pa.length / 3;
    }
    vo += pa.length / 3;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

// ============================================================
// 配置・色決めの小ヘルパ
// ============================================================
const _va = new THREE.Vector3();

// 根元 origin の木のフレーム。ローカル +X が路地中心方向、+Y 上。
function makeTreeFrame(z, lateral) {
  const origin = roadPoint(z, lateral, 0);
  const center = roadPoint(z, 0, 0);
  const ux = center.x - origin.x, uz = center.z - origin.z;
  const yaw = Math.atan2(-uz, ux);
  return { origin, yaw };
}

// rotation.y = yaw のローカル座標 → ワールド
function localToWorldXYZ(lx, ly, lz, origin, yaw, out) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return out.set(origin.x + lx * c + lz * s, ly, origin.z - lx * s + lz * c);
}

function sampleEllipsoid(c, r, rng, inner = 0.4) {
  const u = rng() * 2 - 1;
  const th = rng() * TAU;
  const s = Math.sqrt(Math.max(0, 1 - u * u));
  const k = inner + (1 - inner) * Math.pow(rng(), 0.55);
  return [
    c[0] + s * Math.cos(th) * r[0] * k,
    c[1] + u * r[1] * k,
    c[2] + s * Math.sin(th) * r[2] * k,
  ];
}

// カードの上下端の余裕（回転込みの控えめな最大値）
function cardHalfH(scale, sy, tilt, roll) {
  return 0.5 * scale * (sy * 1.08 + Math.abs(tilt) * 0.9 + Math.abs(roll) * 0.7);
}
function cardHalfW(scale, tilt, roll) {
  return 0.5 * scale * (1.08 + Math.abs(tilt) * 0.9 + Math.abs(roll) * 0.5);
}

// カードの実際の左右（X）・上下（Y）方向の半サイズ。生け垣の張り出し制限に使う。
const _extE = new THREE.Euler();
const _extQ = new THREE.Quaternion();
const _extV = new THREE.Vector3();
function cardExtents(scale, sy, tilt, roll, yaw, crossed = true) {
  _extE.set(tilt, yaw, roll, 'YXZ');
  _extQ.setFromEuler(_extE);
  const a = 0.5 * scale, b = 0.5 * scale * sy;
  let mx = 0, my = 0;
  const n = crossed ? 8 : 4;
  for (let i = 0; i < n; i++) {
    const q = i >> 2;
    const sx = (i & 1) ? 1 : -1, v = (i & 2) ? 1 : -1;
    _extV.set(q === 0 ? a * sx : 0, b * v, q === 0 ? 0 : a * sx);
    _extV.applyQuaternion(_extQ);
    const ax = Math.abs(_extV.x), ay = Math.abs(_extV.y);
    if (ax > mx) mx = ax;
    if (ay > my) my = ay;
  }
  return [mx, my];
}

// 太陽方向との一致度で dark / mid / warm を選ぶ
function pickTone(wx, wy, wz, cx, cy, cz, sun, rng, cfg) {
  const dx = wx - cx, dy = wy - cy, dz = wz - cz;
  const l = Math.hypot(dx, dy, dz) || 1;
  const dot = (dx * sun.x + dy * sun.y + dz * sun.z) / l;
  const score = clamp(0.5 + 0.5 * dot, 0, 1);
  const q = rng();
  const warmP = cfg.warmBase + cfg.warmGain * Math.pow(score, 1.25);
  const darkP = cfg.darkBase - cfg.darkGain * score;
  if (q < warmP) return 'warm';
  if (q < warmP + darkP) return 'dark';
  return 'mid';
}

function jitterColor(base, rng) {
  const j = rng.range(0.86, 1.14);
  return new THREE.Color(
    Math.max(0, base[0] * j * rng.range(0.93, 1.08)),
    Math.max(0, base[1] * j * rng.range(0.94, 1.06)),
    Math.max(0, base[2] * j * rng.range(0.90, 1.10))
  );
}

// 樹冠の微小な揺れを登録
function addSway(list, obj, az, ax, ay, speed, rng) {
  list.push({
    obj, az, ax, ay, speed,
    ph: rng.range(0, TAU), ph2: rng.range(0, TAU), ph3: rng.range(0, TAU),
  });
}

// ============================================================
// 1) 黒松（右 z=12.5）: ねじれた太い幹 + 横へ張り出す枝 + 雲状の針葉パッド
// ============================================================
function buildPine(ctx, spec) {
  const { mats, geoCross, sun, group, swayers, contact } = ctx;
  const rng = makeRng(spec.seed);
  const { origin, yaw } = makeTreeFrame(spec.z, spec.lateral);
  const root = new THREE.Group();
  root.name = 'pine';
  root.position.copy(origin);
  root.rotation.y = yaw;
  group.add(root);
  const crown = new THREE.Group();
  crown.name = 'pineCrown';
  root.add(crown);

  const sk = new Skeleton(spec.seed + 7);
  // ねじれた太い幹（根元は地面に埋める）
  sk.addTube([
    [0.0, -0.45, 0.0], [0.14, 0.7, 0.12], [-0.10, 1.7, -0.16], [0.20, 2.65, 0.12],
    [0.08, 3.6, 0.28], [0.42, 4.5, 0.12], [0.82, 5.4, -0.06], [1.06, 6.3, 0.06], [1.22, 6.95, -0.05],
  ], 0.28, 0.08, { radial: 8, taper: 0.82, segs: 18, uScale: 0.45, vScale: 2, shade: 0.96 });
  addRootFlare(sk, rng, 4, 0.95);
  // 横へ張り出す枝と小枝
  const limbs = [
    { p: [[0.12, 3.55, 0.25], [0.9, 3.95, 0.3], [1.8, 4.2, 0.15], [2.55, 4.4, -0.05], [3.1, 4.52, -0.15]], r: [0.15, 0.045] },
    { p: [[1.8, 4.2, 0.15], [2.15, 4.55, 0.66], [2.5, 4.72, 1.05]], r: [0.06, 0.02] },
    { p: [[0.42, 4.45, 0.1], [1.2, 4.85, 0.85], [2.0, 5.1, 1.35], [2.7, 5.15, 1.7]], r: [0.13, 0.04] },
    { p: [[1.2, 4.85, 0.85], [1.5, 5.4, 0.92], [1.82, 5.72, 1.0]], r: [0.05, 0.02] },
    { p: [[0.25, 4.05, 0.18], [0.9, 4.45, -0.7], [1.6, 4.7, -1.3], [2.2, 4.8, -1.7]], r: [0.12, 0.035] },
    { p: [[0.9, 4.45, -0.7], [1.3, 5.0, -0.92], [1.6, 5.28, -1.02]], r: [0.05, 0.02] },
    { p: [[0.05, 4.9, 0.02], [-0.7, 5.25, 0.45], [-1.35, 5.45, 0.8], [-1.9, 5.5, 1.0]], r: [0.12, 0.035] },
    { p: [[-0.7, 5.25, 0.45], [-1.0, 5.75, 0.22], [-1.15, 6.0, 0.1]], r: [0.055, 0.02] },
    { p: [[0.6, 5.3, -0.02], [0.3, 5.7, -0.9], [0.1, 6.0, -1.5]], r: [0.09, 0.03] },
    { p: [[1.0, 5.9, 0.02], [0.6, 6.4, 0.55], [0.35, 6.75, 0.9]], r: [0.08, 0.025] },
    { p: [[1.12, 6.5, 0.02], [1.45, 6.95, 0.3], [1.6, 7.2, 0.42]], r: [0.07, 0.025] },
  ];
  for (const b of limbs) {
    sk.addTube(b.p, b.r[0], b.r[1], { radial: 5, taper: 0.95, uScale: 0.8, vScale: 1.5, shade: 0.9 });
  }
  const wood = new THREE.Mesh(sk.build(), mats.barkPine);
  wood.castShadow = true;
  wood.receiveShadow = true;
  crown.add(wood);

  // 雲状の針葉パッド（横に広い楕円体に葉カードを散らす）
  const pads = [
    { c: [2.72, 4.84, -0.10], r: [0.50, 0.28, 0.72], n: 30 },
    { c: [2.36, 5.12, 1.22], r: [0.62, 0.32, 0.72], n: 26 },
    { c: [2.02, 5.02, -1.24], r: [0.66, 0.32, 0.72], n: 26 },
    { c: [1.35, 5.30, 0.86], r: [0.62, 0.32, 0.60], n: 22 },
    { c: [1.14, 4.78, 0.10], r: [0.68, 0.26, 0.64], n: 22 },
    { c: [-1.34, 5.62, 0.72], r: [0.75, 0.34, 0.70], n: 22 },
    { c: [-0.86, 5.96, 0.26], r: [0.60, 0.30, 0.60], n: 16 },
    { c: [0.42, 6.02, -1.28], r: [0.64, 0.30, 0.62], n: 16 },
    { c: [0.96, 6.68, 0.36], r: [0.70, 0.34, 0.70], n: 24 },
    { c: [1.26, 6.98, -0.20], r: [0.62, 0.30, 0.62], n: 20 },
    { c: [0.46, 6.56, -0.64], r: [0.60, 0.28, 0.60], n: 16 },
    { c: [1.62, 7.15, 0.42], r: [0.50, 0.26, 0.50], n: 14 },
    { c: [1.16, 7.02, 0.02], r: [0.44, 0.26, 0.44], n: 12 },
  ];
  const cards = [];
  for (const pad of pads) {
    for (let i = 0; i < pad.n; i++) {
      const p = sampleEllipsoid(pad.c, pad.r, rng, 0.35);
      const scale = rng.range(0.72, 1.02);
      const sy = rng.range(0.86, 1.10);
      const tilt = rng.range(-0.85, 0.85);
      const roll = rng.range(-0.55, 0.55);
      const half = cardHalfH(scale, sy, tilt, roll);
      let x = p[0];
      let y = p[1];
      // 路地側（local x > 0.8 = lateral 3.1 より中心側）は高さ 3.86m 以上の下端を保証
      if (x > 2.62) x = 2.62 + (x - 2.62) * 0.5; // 張り出しの先端は lateral +0.4 付近まで
      if (x > 0.8 && y - half < 3.86) y = 3.86 + half;
      if (y - half < 2.7) y = 2.7 + half;
      cards.push({ x, y, z: p[2], yaw: rng.range(0, TAU), tilt, roll, scale, sy });
    }
  }
  const cw = localToWorldXYZ(1.0, 5.6, 0.0, origin, yaw, new THREE.Vector3());
  const cool = [], warm = [];
  for (const c of cards) {
    localToWorldXYZ(c.x, c.y, c.z, origin, yaw, _va);
    const tone = pickTone(_va.x, _va.y, _va.z, cw.x, cw.y, cw.z, sun, rng, PINE_TONE);
    if (tone === 'warm') { c.color = jitterColor(PAL_PINE.warm, rng); warm.push(c); }
    else { c.color = jitterColor(PAL_PINE[tone], rng); cool.push(c); }
  }
  if (cool.length) crown.add(makeInstanced(geoCross, mats.pineCool, cool));
  if (warm.length) crown.add(makeInstanced(geoCross, mats.pineWarm, warm));

  addSway(swayers, crown, 0.0030, 0.0024, 0.0018, 0.55, rng);
  contact.push({ x: origin.x, z: origin.z, s: 4.2 });
}

// ============================================================
// 広葉樹（大・奥の高木・手前の庭木で共通のビルダー）
// ============================================================
function buildLeafTree(ctx, spec) {
  const { mats, geoCross, sun, group, swayers, contact } = ctx;
  const rng = makeRng(spec.seed);
  const { origin, yaw } = makeTreeFrame(spec.z, spec.lateral);
  const root = new THREE.Group();
  root.name = spec.name;
  root.position.copy(origin);
  root.rotation.y = yaw;
  group.add(root);
  const crown = new THREE.Group();
  crown.name = spec.name + 'Crown';
  root.add(crown);

  const sk = new Skeleton(spec.seed + 3);
  sk.addTube(spec.trunk, spec.trunkR[0], spec.trunkR[1], {
    radial: 8, taper: spec.trunkTaper ?? 0.85, segs: spec.trunkSegs ?? 16,
    uScale: 0.45, vScale: 2, shade: 0.97,
  });
  addRootFlare(sk, rng, spec.roots ?? 4, spec.rootSpread ?? 1.0);
  for (const b of spec.limbs) {
    sk.addTube(b.p, b.r[0], b.r[1], { radial: 5, taper: 0.95, uScale: 0.8, vScale: 1.5, shade: 0.9 });
  }
  const wood = new THREE.Mesh(sk.build(), spec.barkMat);
  wood.castShadow = true;
  wood.receiveShadow = true;
  crown.add(wood);

  // 葉カード（複数の楕円体ボリュームに分布）
  const o = spec.card;
  const cards = [];
  for (const vol of spec.volumes) {
    for (let i = 0; i < vol.n; i++) {
      const p = sampleEllipsoid(vol.c, vol.r, rng, vol.inner ?? o.inner);
      const scale = rng.range(o.sMin, o.sMax);
      const sy = rng.range(o.syMin ?? 0.84, o.syMax ?? 1.14);
      const tilt = rng.range(-o.tiltMax, o.tiltMax);
      const roll = rng.range(-o.rollMax, o.rollMax);
      const half = cardHalfH(scale, sy, tilt, roll);
      let x = p[0];
      let y = p[1];
      if (x > o.softX) x = o.softX + (x - o.softX) * (o.softK ?? 0.45);
      // 路地の上へ張り出す部分は下端の高さを保証して視界を塞がない
      if (x > o.clearX && y - half < o.clearY) y = o.clearY + half;
      if (y - half < o.minY) y = o.minY + half;
      const variant = o.twoVariants ? (rng() < 0.58 ? 0 : 1) : (o.variant ?? 0);
      cards.push({ x, y, z: p[2], yaw: rng.range(0, TAU), tilt, roll, scale, sy, variant });
    }
  }
  const cw = localToWorldXYZ(spec.crownC[0], spec.crownC[1], spec.crownC[2], origin, yaw, new THREE.Vector3());
  const coolA = [], warmA = [], coolB = [], warmB = [];
  for (const c of cards) {
    localToWorldXYZ(c.x, c.y, c.z, origin, yaw, _va);
    const tone = pickTone(_va.x, _va.y, _va.z, cw.x, cw.y, cw.z, sun, rng, spec.tone);
    const pal = spec.pal;
    if (tone === 'warm') {
      c.color = jitterColor(pal.warm, rng);
      (c.variant === 0 ? warmA : warmB).push(c);
    } else {
      c.color = jitterColor(pal[tone], rng);
      (c.variant === 0 ? coolA : coolB).push(c);
    }
  }
  if (coolA.length) crown.add(makeInstanced(geoCross, mats[spec.matCoolA], coolA));
  if (warmA.length) crown.add(makeInstanced(geoCross, mats[spec.matWarmA], warmA));
  if (coolB.length) crown.add(makeInstanced(geoCross, mats[spec.matCoolB], coolB));
  if (warmB.length) crown.add(makeInstanced(geoCross, mats[spec.matWarmB], warmB));

  addSway(swayers, crown, spec.sway[0], spec.sway[1], spec.sway[2], spec.sway[3], rng);
  contact.push({ x: origin.x, z: origin.z, s: spec.shadow ?? 4.5 });
  return cards.length;
}

// ============================================================
// 背景用の暗い樹冠シルエット（家屋の後ろ・lateral ±5 付近）
// ============================================================
function buildBgCanopies(ctx, list) {
  const { mats, geoCross, sun, group, contact } = ctx;
  const sk = new Skeleton(9001);
  const cards = [];
  for (const b of list) {
    const rng = makeRng(b.seed);
    const origin = roadPoint(b.z, b.lateral, 0);
    // 樹冠は少し路地側へ寄せる（家屋のファサードより奥に留め、路地へ張り出しすぎない）
    const center = roadPoint(b.z, b.lateral - Math.sign(b.lateral) * 0.22, 0);
    const cx = center.x, cz = center.z;
    const cy = b.top - b.r * 0.78;

    // 幹（見上げたときに浮かないよう樹冠まで通す）
    sk.addTube([
      [origin.x, -0.4, origin.z],
      [origin.x + (cx - origin.x) * 0.45 + 0.12, cy * 0.45, origin.z + (cz - origin.z) * 0.45 - 0.1],
      [cx - 0.15, cy - 1.2, cz + 0.12],
      [cx, cy - 0.2, cz],
    ], 0.27, 0.08, { radial: 6, taper: 0.85, segs: 8, shade: 0.82 });
    for (let k = 0; k < 3; k++) {
      const a = rng.range(0, TAU);
      const rr = b.r * rng.range(0.45, 0.7);
      sk.addTube([
        [cx, cy - rng.range(0.9, 1.5), cz],
        [cx + Math.cos(a) * rr * 0.55, cy - 0.4, cz + Math.sin(a) * rr * 0.55],
        [cx + Math.cos(a) * rr, cy + rng.range(0.1, 0.6), cz + Math.sin(a) * rr],
      ], 0.10, 0.03, { radial: 5, segs: 5, shade: 0.8 });
    }

    const vols = [
      { c: [cx, cy, cz], r: [b.r, b.r * 0.82, b.r * 0.94], n: Math.round(b.n * 0.50) },
      { c: [cx + rng.range(-0.9, 0.9), cy + b.r * 0.32, cz + rng.range(-0.8, 0.8)], r: [b.r * 0.66, b.r * 0.62, b.r * 0.66], n: Math.round(b.n * 0.28) },
      { c: [cx + rng.range(-1.1, 1.1), cy - b.r * 0.30, cz + rng.range(-1.0, 1.0)], r: [b.r * 0.68, b.r * 0.50, b.r * 0.68], n: Math.round(b.n * 0.22) },
    ];
    const local = [];
    for (const vol of vols) {
      for (let i = 0; i < vol.n; i++) {
        const p = sampleEllipsoid(vol.c, vol.r, rng, 0.38);
        const scale = rng.range(1.30, 1.82);
        const sy = rng.range(0.86, 1.12);
        const tilt = rng.range(-0.55, 0.55);
        const roll = rng.range(-0.35, 0.35);
        const half = cardHalfH(scale, sy, tilt, roll);
        const y = Math.max(p[1], 3.3 + half);
        local.push({ x: p[0], y, z: p[2], yaw: rng.range(0, TAU), tilt, roll, scale, sy });
      }
    }
    for (const c of local) {
      const tone = pickTone(c.x, c.y, c.z, cx, cy, cz, sun, rng, BG_TONE);
      const t = tone === 'warm' ? 'mid' : tone;
      c.color = jitterColor(PAL_BG[t], rng);
      cards.push(c);
    }
    contact.push({ x: origin.x, z: origin.z, s: b.r * 1.35 });
  }
  const wood = new THREE.Mesh(sk.build(), mats.barkFar);
  wood.castShadow = true;
  wood.receiveShadow = true;
  group.add(wood);
  if (cards.length) group.add(makeInstanced(geoCross, mats.bgCool, cards));
  return cards.length;
}

// ============================================================
// 生け垣（塀の上・塀際から顔を出す低木。電柱位置は避ける）
//   家屋のファサード／塀の面は概ね lateral 2.46〜2.52。生け垣はその手前の帯
//   （lateral 2.26〜2.50 付近）に沿わせ、塀の上へ 0.4〜0.7m 顔を出し、一部を塀の表へ垂らす。
//   路地中心方向の端は 2.26m より内側へ出さない（2.5m 基準で 0.24m 以内）。
// ============================================================
function buildHedges(ctx, list) {
  const { mats, geoCross, geoDroop, sun, group, swayers } = ctx;
  const coreGeos = [];
  const twigSk = new Skeleton(8801);
  const droopCards = [];
  let mainCount = 0;

  for (const h of list) {
    const rng = makeRng(h.seed);
    const side = h.side;
    const f = alleyFrame(h.z);
    // 基準は lateral 2.74。ローカル +X が右方向（lateral）、+Z が路地に沿う。
    const origin = roadPoint(h.z, side * 2.74, 0);
    const yaw = -f.theta;
    const hg = new THREE.Group();
    hg.name = 'hedge';
    hg.position.copy(origin);
    hg.rotation.y = yaw;
    group.add(hg);
    hg.updateMatrix();

    const pivotY = h.top - 0.62;
    const sg = new THREE.Group();
    sg.position.set(0, pivotY, 0);
    hg.add(sg);
    const pivotW = localToWorldXYZ(0, pivotY, 0, origin, yaw, new THREE.Vector3());

    // 芯（塀の表に沿う暗い塊。葉の隙間から壁ではなく濃い緑が見えるように）
    const blob = (latAbs, y, zo, rx, ry, rz) => {
      const g = new THREE.SphereGeometry(1, 10, 7);
      g.scale(rx, ry, rz);
      g.translate(side * (latAbs - 2.74), y, zo);
      g.applyMatrix4(hg.matrix);
      coreGeos.push(g);
    };
    blob(2.445, h.top - 0.56, 0, 0.072, 0.50, h.len * 0.42);
    blob(2.435, h.top - 0.32, rng.range(-0.2, 0.2) * h.len, 0.060, 0.30, h.len * 0.22);
    blob(2.445, h.top - 0.70, -h.len * 0.25 * (rng.chance(0.5) ? 1 : -1), 0.060, 0.38, h.len * 0.24);

    // 主流の葉カード（交叉 2 面・揺れる）
    const n = Math.round(h.len * 24 + 18);
    const nMain = Math.round(n * 0.74);
    const cool = [], warm = [];
    for (let i = 0; i < nMain; i++) {
      const hump = i >= nMain * 0.68;
      let y, zo;
      if (!hump) {
        // (y, z) 平面の楕円体に沿わせる
        const u = rng() * 2 - 1;
        const th = rng() * TAU;
        const rr = Math.sqrt(Math.max(0, 1 - u * u));
        const k = 0.45 + 0.55 * Math.pow(rng(), 0.55);
        y = (h.top - 0.50) + u * 0.50 * k;
        zo = rr * Math.sin(th) * h.len * 0.46 * k;
      } else {
        y = h.top - 0.16 + rng.range(-0.24, 0.10);
        zo = rng.range(-0.46, 0.46) * h.len;
      }
      const scale = rng.range(0.50, 0.72);
      const sy = rng.range(0.86, 1.14);
      const tilt = rng.range(-0.36, 0.36);
      const roll = rng.range(-0.30, 0.30);
      const yawC = rng.range(0, TAU);
      const [halfX, halfY] = cardExtents(scale, sy, tilt, roll, yawC, true);
      // 路地側の端が lateral 2.26m より内側（中心方向）へ出ないように配置
      const latAbs = 2.262 + halfX + rng.range(0, 0.07);
      y = clamp(y, 1.10 + halfY, Math.min(2.44 - halfY, h.top + 0.05 - halfY));
      const card = {
        x: side * (latAbs - 2.74), y: y - pivotY, z: zo,
        yaw: yawC, tilt, roll, scale, sy,
      };
      localToWorldXYZ(card.x, y, zo, origin, yaw, _va);
      const tone = pickTone(_va.x, _va.y, _va.z, pivotW.x, pivotW.y, pivotW.z, sun, rng, HEDGE_TONE);
      let t = tone;
      if (t === 'mid' && rng() < 0.32) t = 'light';
      if (t === 'warm') { card.color = jitterColor(PAL_HEDGE.warm, rng); warm.push(card); }
      else { card.color = jitterColor(PAL_HEDGE[t], rng); cool.push(card); }
    }
    if (cool.length) sg.add(makeInstanced(geoCross, mats.hedgeCool, cool));
    if (warm.length) sg.add(makeInstanced(geoCross, mats.hedgeWarm, warm));
    addSway(swayers, sg, h.sway[0], h.sway[1], h.sway[2], h.sway[3], rng);
    mainCount += nMain;

    // 塀の表へ垂れ下がるカード（塀の面に沿う単面カード・世界座標で 1 つの InstancedMesh に）
    const nDroop = Math.max(10, Math.round(n * 0.30));
    const dSpan = h.len * (h.droop ?? 0.42);
    const dOff = rng.range(-1, 1) * Math.max(0, h.len - dSpan) * 0.35;
    for (let i = 0; i < nDroop; i++) {
      const scale = rng.range(0.46, 0.64);
      const sy = rng.range(0.82, 1.08);
      const tilt = rng.range(-0.06, 0.06);
      const roll = rng.range(-0.26, 0.26);
      const yawLocal = -Math.PI / 2 + rng.range(-0.15, 0.15);
      const [halfX, halfY] = cardExtents(scale, sy, tilt, roll, yawLocal, false);
      const latAbs = Math.min(2.40, 2.262 + halfX + rng.range(0, 0.02));
      const y = clamp(
        rng.range(Math.max(1.24 + halfY, h.top - 1.02), h.top - 0.04),
        1.20 + halfY, 2.42 - halfY
      );
      const zo = dOff + rng.range(-0.5, 0.5) * dSpan;
      const w = localToWorldXYZ(side * (latAbs - 2.74), y, zo, origin, yaw, _va);
      const tone = pickTone(w.x, w.y, w.z, pivotW.x, pivotW.y, pivotW.z, sun, rng, HEDGE_TONE);
      const t = tone === 'warm' ? 'warm' : (tone === 'mid' && rng() < 0.4 ? 'light' : tone);
      droopCards.push({
        x: w.x, y: w.y, z: w.z, yaw: yaw + yawLocal, tilt, roll, scale, sy,
        color: jitterColor(PAL_HEDGE[t], rng),
      });
    }

    // 小枝（塀の上へ突き出す枝と、塀の表へ垂れる細枝）
    const twigN = 5 + Math.round(h.len * 1.2);
    for (let i = 0; i < twigN; i++) {
      const zo = rng.range(-0.42, 0.42) * h.len;
      const lat0 = 2.40 + rng.range(-0.04, 0.05);
      const y0 = h.top - 0.38;
      const lat1 = lat0 - rng.range(0.02, 0.10);
      const y1 = Math.min(2.44, h.top + rng.range(0.02, 0.14));
      const lat2 = lat1 + rng.range(-0.06, 0.08);
      const y2 = Math.min(2.47, y1 + rng.range(0.04, 0.12));
      const zo1 = zo + rng.range(-0.10, 0.10);
      const zo2 = zo + rng.range(-0.20, 0.20);
      const p0 = localToWorldXYZ(side * (lat0 - 2.74), y0, zo, origin, yaw, new THREE.Vector3());
      const p1 = localToWorldXYZ(side * (lat1 - 2.74), y1, zo1, origin, yaw, new THREE.Vector3());
      const p2 = localToWorldXYZ(side * (lat2 - 2.74), y2, zo2, origin, yaw, new THREE.Vector3());
      twigSk.addTube([[p0.x, p0.y, p0.z], [p1.x, p1.y, p1.z], [p2.x, p2.y, p2.z]], 0.018, 0.005, { radial: 4, segs: 4, shade: 0.85 });
    }
    for (let i = 0; i < 2; i++) {
      const zo = dOff + rng.range(-0.4, 0.4) * dSpan;
      const p0 = localToWorldXYZ(side * (2.40 - 2.74), h.top - 0.10, zo, origin, yaw, new THREE.Vector3());
      const p1 = localToWorldXYZ(side * (2.32 - 2.74), h.top - 0.50, zo + rng.range(-0.2, 0.2), origin, yaw, new THREE.Vector3());
      const p2 = localToWorldXYZ(side * (2.30 - 2.74), Math.max(1.40, h.top - 1.0), zo + rng.range(-0.3, 0.3), origin, yaw, new THREE.Vector3());
      twigSk.addTube([[p0.x, p0.y, p0.z], [p1.x, p1.y, p1.z], [p2.x, p2.y, p2.z]], 0.012, 0.004, { radial: 4, segs: 4, shade: 0.8 });
    }
  }

  if (coreGeos.length) {
    const core = new THREE.Mesh(mergeIndexed(coreGeos), mats.hedgeCore);
    core.castShadow = true;
    core.receiveShadow = true;
    core.name = 'hedgeCores';
    group.add(core);
    for (const g of coreGeos) g.dispose();
  }
  if (twigSk.count > 0) {
    const twig = new THREE.Mesh(twigSk.build(), mats.twig);
    twig.castShadow = true;
    twig.receiveShadow = true;
    twig.name = 'hedgeTwigs';
    group.add(twig);
  }
  if (droopCards.length) group.add(makeInstanced(geoDroop, mats.hedgeCool, droopCards));
  return mainCount + droopCards.length;
}

// ============================================================
// 接地影（根元・塀際）
// ============================================================
function addContactShadows(group, list) {
  if (!list.length) return;
  const geo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.MeshBasicMaterial({
    map: contactShadowTexture(),
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
    color: 0x05060a,
    toneMapped: false,
    fog: false,
  });
  const im = new THREE.InstancedMesh(geo, mat, list.length);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    p.set(c.x, 0.022, c.z);
    sc.set(c.s, c.s, 1);
    m.compose(p, q, sc);
    im.setMatrixAt(i, m);
  }
  im.instanceMatrix.needsUpdate = true;
  im.castShadow = false;
  im.receiveShadow = false;
  im.renderOrder = 1;
  im.frustumCulled = false;
  im.name = 'treeContactShadows';
  group.add(im);
}

// ============================================================
// メイン
// ============================================================
export function buildTrees(scene, M) {
  const tex = getTextures();
  const mats = makeMaterials(M, tex);
  const geoCross = makeCardGeometry(true);
  const geoDroop = makeCardGeometry(false);
  const sun = new THREE.Vector3(SUN_DIR[0], SUN_DIR[1], SUN_DIR[2]).normalize();

  const group = new THREE.Group();
  group.name = 'trees';
  const lights = [];
  const swayers = [];
  const contact = [];
  const ctx = { M, mats, tex, geoCross, geoDroop, sun, group, swayers, contact, lights };

  // 1) 右 z=12.5・根元 lateral 3.9: 黒松（高さ 5.5〜8m、枝葉が路地へ張り出す）
  buildPine(ctx, { z: 12.5, lateral: 3.9, seed: 1101 });

  // 2) 左 z=1.0・根元 lateral -3.7: 大きな広葉樹（高さ 8.5〜10.5m、樹冠が路地上部を覆う）
  buildLeafTree(ctx, {
    name: 'broadleaf',
    z: 1.0, lateral: -3.7, seed: 2201,
    barkMat: mats.barkBroad,
    trunk: [
      [0.0, -0.45, 0.0], [0.12, 0.9, 0.14], [-0.08, 2.0, -0.12], [0.22, 3.1, 0.12],
      [0.42, 4.1, 0.0], [0.70, 5.0, 0.12], [0.95, 6.0, 0.0], [1.05, 7.2, 0.05],
    ],
    trunkR: [0.34, 0.12], trunkTaper: 0.85, trunkSegs: 18, roots: 5, rootSpread: 1.15,
    limbs: [
      { p: [[0.45, 4.5, 0.0], [1.3, 5.35, 0.15], [2.4, 6.0, -0.1], [3.45, 6.45, 0.1], [4.3, 6.8, 0.25]], r: [0.21, 0.05] },
      { p: [[2.4, 6.0, -0.1], [3.0, 6.95, -0.8], [3.55, 7.55, -1.15]], r: [0.09, 0.03] },
      { p: [[2.4, 6.0, -0.1], [2.95, 5.72, 0.8], [3.4, 5.65, 1.42]], r: [0.08, 0.03] },
      { p: [[3.45, 6.45, 0.1], [3.88, 7.32, 0.55], [4.15, 7.8, 0.8]], r: [0.07, 0.025] },
      { p: [[0.8, 5.2, 0.1], [0.55, 6.4, 0.55], [0.35, 7.6, 0.85], [0.25, 8.8, 0.85], [0.3, 9.5, 0.7]], r: [0.19, 0.04] },
      { p: [[0.5, 6.8, 0.5], [0.0, 7.8, 0.0], [-0.15, 8.75, -0.15]], r: [0.08, 0.025] },
      { p: [[0.85, 5.35, 0.1], [1.25, 6.6, 0.95], [1.5, 7.7, 1.5], [1.35, 8.65, 1.95], [1.1, 9.3, 2.2]], r: [0.17, 0.04] },
      { p: [[1.5, 7.7, 1.5], [2.25, 8.4, 1.85], [2.6, 8.8, 1.95]], r: [0.07, 0.025] },
      { p: [[0.6, 4.9, 0.0], [-0.4, 5.65, -0.5], [-1.3, 6.3, -0.85], [-2.1, 6.8, -1.0], [-2.7, 7.0, -1.05]], r: [0.18, 0.045] },
      { p: [[-0.4, 5.65, -0.5], [-0.85, 6.85, -0.2], [-1.05, 7.9, 0.0]], r: [0.085, 0.03] },
      { p: [[-1.3, 6.3, -0.85], [-1.9, 7.4, -1.5], [-2.2, 8.0, -1.75]], r: [0.06, 0.02] },
      { p: [[0.65, 4.8, 0.0], [1.65, 5.55, -0.95], [2.7, 6.0, -1.6], [3.5, 6.25, -2.05], [4.0, 6.45, -2.3]], r: [0.16, 0.04] },
      { p: [[2.7, 6.0, -1.6], [3.15, 6.85, -2.2], [3.4, 7.3, -2.5]], r: [0.07, 0.025] },
      { p: [[0.95, 5.9, 0.05], [1.05, 7.0, -0.55], [1.05, 8.1, -0.95], [0.95, 9.05, -1.15]], r: [0.13, 0.035] },
      { p: [[1.0, 6.6, -0.3], [1.9, 7.5, -0.6], [2.45, 8.05, -0.55]], r: [0.08, 0.025] },
    ],
    volumes: [
      { c: [3.85, 7.0, 0.2], r: [0.80, 0.75, 1.02], n: 50 },
      { c: [3.3, 6.05, -1.5], r: [0.90, 0.68, 0.95], n: 40 },
      { c: [3.25, 6.3, 1.35], r: [0.85, 0.70, 0.90], n: 38 },
      { c: [2.5, 7.3, -0.65], r: [0.95, 0.85, 0.95], n: 42 },
      { c: [1.45, 7.9, 1.55], r: [0.90, 0.80, 0.85], n: 36 },
      { c: [0.35, 8.35, 0.35], r: [1.10, 1.00, 1.10], n: 46 },
      { c: [0.85, 9.0, 1.3], r: [0.80, 0.62, 0.88], n: 32 },
      { c: [-1.35, 7.2, -0.75], r: [1.0, 0.85, 0.95], n: 40 },
      { c: [-2.5, 7.1, -1.0], r: [0.80, 0.72, 0.90], n: 30 },
      { c: [1.05, 5.9, -0.5], r: [0.85, 0.75, 0.85], n: 32 },
      { c: [1.45, 8.85, -0.95], r: [0.85, 0.75, 0.90], n: 34 },
      { c: [2.55, 7.75, 0.9], r: [0.80, 0.70, 0.80], n: 30 },
      { c: [0.30, 9.25, 0.65], r: [0.62, 0.52, 0.68], n: 16 },
      { c: [2.45, 8.60, 1.75], r: [0.60, 0.52, 0.60], n: 16 },
      { c: [3.25, 7.10, -2.35], r: [0.62, 0.55, 0.62], n: 16 },
      { c: [-0.35, 5.90, -0.55], r: [0.60, 0.55, 0.60], n: 14 },
    ],
    crownC: [1.0, 6.6, 0.0],
    card: {
      sMin: 0.95, sMax: 1.36, syMin: 0.84, syMax: 1.14, tiltMax: 0.55, rollMax: 0.32,
      inner: 0.40, softX: 3.5, softK: 0.45, clearX: 1.7, clearY: 4.55, minY: 2.72, twoVariants: true,
    },
    tone: BROAD_TONE,
    pal: PAL_BROAD,
    matCoolA: 'broadCoolA', matWarmA: 'broadWarmA', matCoolB: 'broadCoolB', matWarmB: 'broadWarmB',
    sway: [0.0040, 0.0030, 0.0024, 0.42],
    shadow: 5.2,
  });

  // 3) 右 z=-22・根元 lateral 3.3: 奥のシルエット用の高木（高さ 10〜12m）
  buildLeafTree(ctx, {
    name: 'tallTree',
    z: -22.0, lateral: 3.3, seed: 3301,
    barkMat: mats.barkFar,
    trunk: [
      [0.0, -0.5, 0.0], [0.05, 1.5, 0.2], [-0.15, 3.0, -0.15], [0.15, 4.5, 0.1],
      [0.25, 6.0, -0.1], [0.45, 7.5, 0.15], [0.55, 9.0, 0.0], [0.5, 10.2, 0.1],
    ],
    trunkR: [0.36, 0.09], trunkTaper: 0.86, trunkSegs: 18, roots: 4, rootSpread: 1.1,
    limbs: [
      { p: [[0.2, 4.8, 0], [0.9, 5.9, 0.3], [1.7, 6.7, 0.1], [2.4, 7.2, 0.3]], r: [0.18, 0.05] },
      { p: [[1.7, 6.7, 0.1], [2.1, 7.7, -0.5], [2.3, 8.4, -0.8]], r: [0.08, 0.03] },
      { p: [[0.25, 5.5, 0], [0.95, 6.6, -0.75], [1.7, 7.4, -1.2], [2.2, 7.9, -1.4]], r: [0.16, 0.045] },
      { p: [[1.7, 7.4, -1.2], [1.4, 8.3, -1.7]], r: [0.07, 0.025] },
      { p: [[0.3, 6.4, 0], [-0.5, 7.4, 0.6], [-1.2, 8.1, 0.9], [-1.8, 8.5, 1.0]], r: [0.15, 0.04] },
      { p: [[-0.5, 7.4, 0.6], [-0.7, 8.6, 0.3]], r: [0.07, 0.025] },
      { p: [[0.4, 7.2, 0], [1.0, 8.3, 0.6], [1.5, 9.2, 0.9], [1.8, 9.9, 1.0]], r: [0.13, 0.035] },
      { p: [[0.5, 8.0, 0], [0.3, 9.2, -0.5], [0.2, 9.95, -0.8], [0.25, 10.4, -0.9]], r: [0.11, 0.03] },
      { p: [[0.35, 6.9, 0], [0.0, 7.8, -0.9], [-0.25, 8.5, -1.4], [-0.4, 9.0, -1.8]], r: [0.12, 0.035] },
      { p: [[0.55, 9.0, 0], [0.9, 9.8, 0.4], [1.1, 10.3, 0.6]], r: [0.08, 0.025] },
      { p: [[0.25, 5.9, 0], [0.55, 6.9, 0.8], [0.75, 7.8, 1.2]], r: [0.10, 0.03] },
    ],
    volumes: [
      { c: [2.25, 7.55, 0.3], r: [0.90, 0.82, 0.92], n: 34 },
      { c: [2.0, 8.15, -1.32], r: [0.88, 0.78, 0.88], n: 30 },
      { c: [1.25, 9.25, 0.85], r: [0.92, 0.82, 0.88], n: 32 },
      { c: [0.45, 10.05, -0.6], r: [0.90, 0.82, 0.90], n: 32 },
      { c: [-1.2, 8.6, 0.9], r: [0.92, 0.82, 0.92], n: 30 },
      { c: [-0.15, 8.75, -1.45], r: [0.88, 0.80, 0.88], n: 28 },
      { c: [0.5, 9.0, 0.1], r: [1.0, 0.9, 1.0], n: 30 },
      { c: [0.4, 10.50, 0.15], r: [0.82, 0.60, 0.82], n: 26 },
      { c: [0.72, 7.75, 1.15], r: [0.78, 0.66, 0.78], n: 24 },
      { c: [-0.45, 7.3, 0.5], r: [0.78, 0.62, 0.80], n: 22 },
      { c: [0.72, 6.80, -0.86], r: [0.62, 0.52, 0.62], n: 18 },
      { c: [0.36, 6.42, 0.32], r: [0.58, 0.48, 0.58], n: 16 },
    ],
    crownC: [0.4, 8.6, 0.0],
    card: {
      sMin: 1.25, sMax: 1.72, syMin: 0.84, syMax: 1.14, tiltMax: 0.55, rollMax: 0.34,
      inner: 0.38, softX: 2.6, softK: 0.45, clearX: 0.9, clearY: 5.0, minY: 3.2, twoVariants: false, variant: 1,
    },
    tone: TALL_TONE,
    pal: PAL_TALL,
    matCoolA: 'broadCoolB', matWarmA: 'broadWarmB', matCoolB: 'broadCoolB', matWarmB: 'broadWarmB',
    sway: [0.0036, 0.0028, 0.0022, 0.36],
    shadow: 4.4,
  });

  // 4) 左 z=23.4・根元 lateral -3.55: 手前の左フレームを縁取る中木（高さ 6〜7m）
  buildLeafTree(ctx, {
    name: 'foregroundTree',
    z: 23.4, lateral: -3.55, seed: 4401,
    barkMat: mats.barkBroad,
    trunk: [
      [0.0, -0.4, 0.0], [0.10, 0.8, 0.1], [-0.05, 1.9, -0.1], [0.2, 2.9, 0.1],
      [0.42, 3.8, 0.0], [0.68, 4.6, 0.1], [0.84, 5.25, 0.0],
    ],
    trunkR: [0.22, 0.07], trunkTaper: 0.86, trunkSegs: 14, roots: 4, rootSpread: 0.85,
    limbs: [
      { p: [[0.4, 3.6, 0], [1.1, 4.3, 0.2], [1.9, 4.8, 0.0], [2.55, 5.0, 0.15], [2.95, 5.16, 0.25]], r: [0.14, 0.035] },
      { p: [[0.45, 3.8, 0], [0.3, 4.9, 0.7], [0.25, 5.48, 1.1], [0.3, 5.88, 1.3]], r: [0.11, 0.03] },
      { p: [[0.5, 4.0, 0], [0.6, 5.0, -0.7], [0.65, 5.65, -1.1]], r: [0.10, 0.03] },
      { p: [[0.55, 4.2, 0], [-0.2, 4.9, 0.3], [-0.8, 5.4, 0.5], [-1.2, 5.55, 0.6]], r: [0.10, 0.03] },
      { p: [[0.7, 4.7, 0], [1.25, 5.3, 0.55], [1.55, 5.85, 0.8]], r: [0.08, 0.025] },
      { p: [[0.8, 5.0, 0.05], [0.6, 5.62, -0.4], [0.55, 5.98, -0.6]], r: [0.08, 0.025] },
      { p: [[1.1, 4.3, 0.2], [1.5, 4.55, -0.55], [1.85, 4.7, -0.95]], r: [0.07, 0.025] },
    ],
    volumes: [
      { c: [2.58, 5.38, 0.2], r: [0.62, 0.56, 0.74], n: 30 },
      { c: [1.85, 5.05, 0.0], r: [0.68, 0.56, 0.72], n: 24 },
      { c: [0.95, 5.36, 0.2], r: [0.85, 0.70, 0.85], n: 34 },
      { c: [0.35, 5.80, 1.12], r: [0.72, 0.58, 0.72], n: 24 },
      { c: [0.65, 5.92, -0.98], r: [0.70, 0.58, 0.70], n: 22 },
      { c: [-0.95, 5.72, 0.55], r: [0.72, 0.60, 0.75], n: 24 },
      { c: [0.55, 6.02, 0.0], r: [0.60, 0.46, 0.60], n: 20 },
      { c: [1.74, 4.74, -0.84], r: [0.46, 0.40, 0.46], n: 12 },
      { c: [-0.34, 5.06, 0.40], r: [0.54, 0.46, 0.54], n: 14 },
    ],
    crownC: [0.8, 5.2, 0.0],
    card: {
      sMin: 0.92, sMax: 1.30, syMin: 0.84, syMax: 1.13, tiltMax: 0.50, rollMax: 0.30,
      inner: 0.40, softX: 2.3, softK: 0.45, clearX: 1.15, clearY: 4.35, minY: 2.72, twoVariants: true,
    },
    tone: MED_TONE,
    pal: PAL_BROAD,
    matCoolA: 'broadCoolA', matWarmA: 'broadWarmA', matCoolB: 'broadCoolB', matWarmB: 'broadWarmB',
    sway: [0.0040, 0.0030, 0.0024, 0.62],
    shadow: 3.4,
  });

  // 5) 背景の暗い樹冠シルエット（家屋の後ろ・lateral ±5 付近、5 か所）
  buildBgCanopies(ctx, [
    { z: 18.6, lateral: 5.5, top: 8.7, r: 2.5, n: 66, seed: 5101 },
    { z: -5.6, lateral: -5.4, top: 9.2, r: 2.7, n: 72, seed: 5102 },
    { z: -15.6, lateral: -5.3, top: 9.4, r: 2.7, n: 72, seed: 5103 },
    { z: -34.2, lateral: 5.3, top: 9.8, r: 2.8, n: 74, seed: 5104 },
    { z: -39.5, lateral: -5.3, top: 8.9, r: 2.6, n: 68, seed: 5105 },
  ]);

  // 6) 生け垣（電柱 z=[24, 8, -9, -26, -42] 付近は避け、家屋の塀・ファサード前へ配置）
  buildHedges(ctx, [
    { z: 21.0, side: 1, len: 1.4, top: 2.12, droop: 0.42, seed: 6101, sway: [0.0042, 0.0032, 0.0018, 0.90] },   // R1 のブロック塀(h1.55)
    { z: 18.8, side: -1, len: 1.3, top: 2.15, droop: 0.38, seed: 6102, sway: [0.0040, 0.0030, 0.0018, 0.82] },  // L2 ファサード前
    { z: 5.5, side: 1, len: 1.2, top: 2.10, droop: 0.42, seed: 6103, sway: [0.0044, 0.0032, 0.0018, 0.95] },    // R3 のブロック塀(h1.42)
    { z: 5.0, side: -1, len: 1.4, top: 2.08, droop: 0.44, seed: 6104, sway: [0.0042, 0.0032, 0.0018, 0.88] },   // L4 ファサード前
    { z: -2.15, side: 1, len: 1.15, top: 2.02, droop: 0.46, seed: 6106, sway: [0.0042, 0.0032, 0.0018, 0.86] }, // R4 の短い塀(h1.3)
    { z: -14.45, side: 1, len: 1.2, top: 2.2, droop: 0.34, seed: 6107, sway: [0.0040, 0.0030, 0.0018, 0.80] },  // R6 の塀(h1.74)・窓の間
    { z: -28.1, side: -1, len: 1.3, top: 2.26, droop: 0.30, seed: 6108, sway: [0.0038, 0.0028, 0.0016, 0.84] }, // L9 の板塀(h1.78)
    { z: -33.7, side: 1, len: 1.2, top: 2.2, droop: 0.32, seed: 6109, sway: [0.0040, 0.0030, 0.0018, 0.90] },   // R9 の塀(h1.5)
  ]);

  // 7) 根元・塀際の接地影
  addContactShadows(group, contact);

  // 風: 樹冠・生け垣グループを微小に揺らす（角度 0.002〜0.006 rad、位相ずらし）
  const update = (t) => {
    const tt = Number.isFinite(t) ? t : 0;
    for (let i = 0; i < swayers.length; i++) {
      const s = swayers[i];
      const w = tt * s.speed + s.ph;
      const o = s.obj;
      o.rotation.z = Math.sin(w) * s.az + Math.sin(w * 1.73 + s.ph3) * s.az * 0.32;
      o.rotation.x = Math.sin(w * 0.81 + s.ph2) * s.ax + Math.sin(w * 1.37 + s.ph3) * s.ax * 0.25;
      o.rotation.y = Math.sin(w * 0.63 + s.ph3) * s.ay;
    }
  };

  return { group, lights, update };
}
