// src/props.js — 電柱・電線・街灯・室外機・植木鉢・自転車・標識・生活小物。
// 依存は three と ./lib.js のみ。CanvasTexture はすべて自前生成。
import * as THREE from 'three';
import {
  makeRng, box, cyl, plane, sphere, mesh, glowSprite, contactShadowTexture,
  roadPoint, alleyFrame, placeOnSide, sideYaw, yawTowardCamera, catenary,
  applyUV, TAU, clamp, lerp,
} from './lib.js';

// ---------- 汎用ヘルパ ----------
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const frameYaw = (z) => -alleyFrame(z).theta;

function trs(px, py, pz, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  return new THREE.Matrix4().compose(V3(px, py, pz), q, V3(sx, sy, sz));
}
function qY(a) { return new THREE.Quaternion().setFromAxisAngle(AXIS_Y, a); }
function qZ(a) { return new THREE.Quaternion().setFromAxisAngle(AXIS_Z, a); }

// 単位円柱（半径1・高さ1・+Y）を a→b に合わせてスケールする行列。
function tubeMatrix(a, b, r) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length() || 1e-5;
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(AXIS_Y, dir.multiplyScalar(1 / len));
  return new THREE.Matrix4().compose(mid, q, V3(r, len, r));
}

function cloneMat(m, hex) {
  const c = m.clone();
  if (hex !== undefined) c.color = new THREE.Color(hex);
  c.needsUpdate = true;
  return c;
}

function makeCanvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// 複数ジオメトリを 1 つに結合（position / normal / uv）。インデックス付きは展開する。
function mergeGeos(geos) {
  const src = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  let count = 0;
  let hasUV = true;
  for (const g of src) {
    count += g.attributes.position.count;
    if (!g.attributes.uv) hasUV = false;
  }
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const uv = hasUV ? new Float32Array(count * 2) : null;
  let o = 0;
  for (const g of src) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3);
    if (uv) uv.set(g.attributes.uv.array, o * 2);
    o += n;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (uv) out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}

function addInstanced(parent, geo, mat, mats, opts = {}) {
  const im = new THREE.InstancedMesh(geo, mat, mats.length);
  for (let i = 0; i < mats.length; i++) im.setMatrixAt(i, mats[i]);
  im.instanceMatrix.needsUpdate = true;
  im.castShadow = opts.cast ?? true;
  im.receiveShadow = opts.receive ?? true;
  im.frustumCulled = false;
  if (opts.renderOrder !== undefined) im.renderOrder = opts.renderOrder;
  parent.add(im);
  return im;
}

// 細長い葉（虎の尾・ラン・シダ用）。根元が原点、+Y に伸び +Z に反る。
function makeBladeGeo() {
  const segs = 5;
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const w = 0.5 * (0.55 + 0.8 * t) * Math.pow(1 - t, 0.6) + 0.02 * (1 - t);
    const z = 0.30 * t * t;
    pos.push(-w, t, z, w, t, z);
    uv.push(0, t, 1, t);
    if (i < segs) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// 丸葉（ベゴニア・低木・多肉用）。根元が原点、+Y に長さ 1。
function makeOvalLeafGeo() {
  const g = new THREE.CircleGeometry(0.5, 10);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    p.setXYZ(i, x * 0.68, y + 0.5, 0.20 * x * x);
  }
  p.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

function leafMat4(x, y, z, yaw, tilt, sx, sy, sz) {
  const q = qY(yaw).multiply(new THREE.Quaternion().setFromAxisAngle(AXIS_X, tilt));
  return new THREE.Matrix4().compose(V3(x, y, z), q, V3(sx, sy, sz));
}
function flowerMat4(x, y, z, yaw, tilt, s) {
  const q = qY(yaw).multiply(new THREE.Quaternion().setFromAxisAngle(AXIS_X, -Math.PI / 2 + tilt));
  return new THREE.Matrix4().compose(V3(x, y, z), q, V3(s, s, s));
}

// ============================================================================
export function buildProps(scene, M) {
  void scene;
  const group = new THREE.Group();
  group.name = 'props';
  const rng = makeRng(20261217);
  const lights = [];
  const pools = [];
  const batches = [];
  const sharedGeos = [];
  const makeGeo = (g) => { sharedGeos.push(g); return g; };

  // ---------- インスタンス / 結合バッチの管理 ----------
  function makePool(geo, mat, opts = {}) {
    const p = { geo, mat, opts, m: [], c: null };
    pools.push(p);
    return p;
  }
  function poolAdd(p, matrix, color) {
    p.m.push(matrix);
    if (color !== undefined) {
      if (!p.c) p.c = [];
      p.c.push(new THREE.Color(color));
    }
    return p;
  }
  function makeBatch(mat, opts = {}) {
    const b = { mat, opts, geos: [] };
    batches.push(b);
    return b;
  }
  function batchAdd(b, geo, matrix) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (matrix) g.applyMatrix4(matrix);
    b.geos.push(g);
    return g;
  }

  // ---------- 共有ジオメトリ ----------
  const unitCylGeo = makeGeo(new THREE.CylinderGeometry(1, 1, 1, 8));
  const insulatorPts = [
    [0.0, 0.0], [0.03, 0.0], [0.03, 0.035], [0.077, 0.046], [0.082, 0.062],
    [0.05, 0.076], [0.036, 0.09], [0.066, 0.1], [0.07, 0.116], [0.042, 0.128],
    [0.028, 0.14], [0.03, 0.155], [0.017, 0.168], [0.0, 0.17],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const insulatorGeo = makeGeo(new THREE.LatheGeometry(insulatorPts, 10));

  // ---------- 接地影（インスタンス共有） ----------
  const shadowGeo = makeGeo(new THREE.PlaneGeometry(1, 1));
  const shadowMatSoft = new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, opacity: 0.30, depthWrite: false, color: 0x05060a, toneMapped: false, fog: false });
  const shadowMatMed = new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, opacity: 0.46, depthWrite: false, color: 0x05060a, toneMapped: false, fog: false });
  const shadowMatStrong = new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, opacity: 0.60, depthWrite: false, color: 0x05060a, toneMapped: false, fog: false });
  const shadowSoft = makePool(shadowGeo, shadowMatSoft, { cast: false, receive: false, renderOrder: 1 });
  const shadowMed = makePool(shadowGeo, shadowMatMed, { cast: false, receive: false, renderOrder: 1 });
  const shadowStrong = makePool(shadowGeo, shadowMatStrong, { cast: false, receive: false, renderOrder: 1 });
  const _qFlat = new THREE.Quaternion().setFromAxisAngle(AXIS_X, -Math.PI / 2);
  function addShadow(x, z, w, d, rotY = 0, strength = 0.46, y = 0.02) {
    const pool = strength > 0.56 ? shadowStrong : strength > 0.4 ? shadowMed : shadowSoft;
    const q = qY(rotY).multiply(_qFlat);
    poolAdd(pool, new THREE.Matrix4().compose(V3(x, y, z), q, V3(w, d, 1)));
  }

  // ---------- マテリアル（clone で汚し・色調整） ----------
  const concreteMat = cloneMat(M.concrete, 0xdedbd4);
  concreteMat.roughness = 0.93; concreteMat.metalness = 0.0; concreteMat.needsUpdate = true;
  const porcelainMat = cloneMat(M.porcelain);
  porcelainMat.roughness = 0.32; porcelainMat.metalness = 0.0;
  const darkMetalMat = cloneMat(M.metalDark, 0x2a2d32);
  darkMetalMat.roughness = 0.55; darkMetalMat.metalness = 0.65;
  const galvMat = cloneMat(M.metalGalvanized, 0x8f9396);
  galvMat.roughness = 0.55; galvMat.metalness = 0.55;
  const boxMat = cloneMat(M.metalGalvanized, 0x7e8487);
  boxMat.roughness = 0.6; boxMat.metalness = 0.45;
  const wireMat = cloneMat(M.metalDark, 0x0b0c0f);
  wireMat.roughness = 0.7; wireMat.metalness = 0.25;
  const enamelMat = cloneMat(M.metalDark, 0x16281f);
  enamelMat.roughness = 0.34; enamelMat.metalness = 0.55; enamelMat.side = THREE.DoubleSide; enamelMat.needsUpdate = true;
  const lampInnerMat = cloneMat(M.porcelain, 0xfff1dd);
  lampInnerMat.side = THREE.DoubleSide; lampInnerMat.roughness = 0.45;
  lampInnerMat.emissive = new THREE.Color(0xffb15e); lampInnerMat.emissiveIntensity = 0.55; lampInnerMat.needsUpdate = true;
  const bulbMat = cloneMat(M.lampGlow);
  const transformerMat = cloneMat(M.metalGalvanized, 0x8c9297);
  transformerMat.roughness = 0.62; transformerMat.metalness = 0.45;
  const acBodyMat = cloneMat(M.plasticBeige, 0xd8d4c5);
  acBodyMat.roughness = 0.62; acBodyMat.metalness = 0.06;
  const acLidMat = cloneMat(M.plasticBeige, 0xc9c5b6);
  const acDiscMat = cloneMat(M.metalDark, 0x101215);
  acDiscMat.roughness = 0.85;
  const acBladeMat = cloneMat(M.plasticGray, 0x565a5e);
  const acBarMat = cloneMat(M.metalDark, 0x2d3035);
  acBarMat.roughness = 0.5; acBarMat.metalness = 0.4;
  const acFeetMat = cloneMat(M.plasticGray, 0x3f4245);
  const pipeMat = cloneMat(M.plasticBeige, 0xcfc8b4); pipeMat.roughness = 0.72;
  const hoseMat = cloneMat(M.plasticGray, 0x3a3d3f); hoseMat.roughness = 0.7;
  const gasMat = cloneMat(M.metalGalvanized, 0x9aa0a2);
  gasMat.roughness = 0.5; gasMat.metalness = 0.5;
  const gasAccMat = cloneMat(M.metalDark, 0x363a3d);
  const orangeMat = cloneMat(M.metalGalvanized, 0xd95f1b);
  orangeMat.roughness = 0.45; orangeMat.metalness = 0.25;
  const orangeDoubleMat = orangeMat.clone(); orangeDoubleMat.side = THREE.DoubleSide; orangeDoubleMat.needsUpdate = true;
  const mirrorMat = cloneMat(M.chrome, 0xcfd8e6);
  mirrorMat.metalness = 1.0; mirrorMat.roughness = 0.04; mirrorMat.envMapIntensity = 1.6;
  const mirrorBackMat = cloneMat(M.metalGalvanized, 0x7d8388);
  mirrorBackMat.roughness = 0.62; mirrorBackMat.metalness = 0.45;
  const signPoleMat = cloneMat(M.metalGalvanized, 0x8b9093);
  signPoleMat.roughness = 0.55; signPoleMat.metalness = 0.5;

  // ---------- バッチ ----------
  const bConcrete = makeBatch(concreteMat);
  const bHazard = makeBatch(null);
  const bDark = makeBatch(darkMetalMat);
  const bGalv = makeBatch(galvMat);
  const bBox = makeBatch(boxMat);
  const bEnamel = makeBatch(enamelMat);
  const bLampInner = makeBatch(lampInnerMat);
  const bBulb = makeBatch(bulbMat, { cast: false, receive: false });
  const bTransformer = makeBatch(transformerMat);
  const bPipe = makeBatch(pipeMat);
  const bHose = makeBatch(hoseMat);
  const bAlu = makeBatch(cloneMat(M.aluminum));
  const bWood = makeBatch(cloneMat(M.woodBrown, 0x9a7a4c));
  const bStraw = makeBatch(cloneMat(M.woodBrown, 0xb39458));
  const bGasAcc = makeBatch(gasAccMat);
  const bChain = makeBatch(darkMetalMat);

  // ============================================================================
  // テクスチャ
  // ============================================================================
  const hazardTex = makeCanvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#f0c222'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#15161a';
    for (let i = -4; i < 8; i++) {
      const x = i * 32;
      ctx.beginPath();
      ctx.moveTo(x, h); ctx.lineTo(x + 16, h); ctx.lineTo(x + 16 + h, 0); ctx.lineTo(x + h, 0);
      ctx.closePath(); ctx.fill();
    }
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(36,30,22,0.04)');
    g.addColorStop(0.7, 'rgba(36,30,22,0.08)');
    g.addColorStop(1, 'rgba(22,18,14,0.34)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 16; i++) {
      const x = rng.range(0, w), y = rng.range(0, h * 0.7), l = rng.range(10, 46);
      ctx.fillStyle = 'rgba(25,20,14,0.16)';
      ctx.fillRect(x, y, rng.range(1, 3), l);
    }
    ctx.fillStyle = 'rgba(190,190,180,0.10)';
    for (let i = 0; i < 8; i++) ctx.fillRect(rng.range(0, w), rng.range(0, h), rng.range(2, 10), 1);
  });
  hazardTex.wrapS = hazardTex.wrapT = THREE.RepeatWrapping;
  hazardTex.repeat.set(2, 1);
  bHazard.mat = new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.82, metalness: 0.05 });

  function makePlateTex(num) {
    return makeCanvasTex(96, 144, (ctx, w, h) => {
      ctx.fillStyle = '#e9e7dc'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#25437a'; ctx.lineWidth = 6; ctx.strokeRect(4, 4, w - 8, h - 8);
      ctx.fillStyle = '#b8382c'; ctx.fillRect(10, 10, w - 20, 20);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#efece2'; ctx.font = 'bold 13px "Hiragino Sans", "Arial", sans-serif';
      ctx.fillText('電柱', w / 2, 21);
      ctx.fillStyle = '#1d2f52'; ctx.font = 'bold 44px "Arial", sans-serif';
      ctx.fillText(num, w / 2, 76);
      ctx.font = 'bold 12px "Arial", sans-serif';
      ctx.fillText('No.', w / 2, 114);
      ctx.fillStyle = 'rgba(70,60,40,0.20)'; ctx.fillRect(0, h - 24, w, 24);
      ctx.fillStyle = 'rgba(60,52,36,0.14)';
      for (let i = 0; i < 5; i++) ctx.fillRect(rng.range(8, w - 10), rng.range(30, h - 30), rng.range(2, 8), rng.range(6, 22));
    });
  }

  const acFaceTex = makeCanvasTex(256, 192, (ctx, w, h) => {
    ctx.fillStyle = '#d6d1c1'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(70,68,60,0.55)';
    for (let i = 0; i < 5; i++) ctx.fillRect(196 + i * 10, 22, 4, 148);
    ctx.fillStyle = 'rgba(60,62,66,0.8)'; ctx.fillRect(196, 162, 44, 10);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath(); ctx.arc(95, 93, 66, 0, TAU); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(40,38,32,0.55)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(95, 93, 68, 0, TAU); ctx.stroke();
    const g = ctx.createLinearGradient(0, h - 46, 0, h);
    g.addColorStop(0, 'rgba(90,60,30,0)'); g.addColorStop(1, 'rgba(80,52,28,0.48)');
    ctx.fillStyle = g; ctx.fillRect(0, h - 46, w, 46);
    ctx.fillStyle = 'rgba(60,45,25,0.35)'; ctx.fillRect(0, h - 6, w, 6);
    ctx.fillStyle = 'rgba(110,70,40,0.22)'; ctx.fillRect(14, 120, 8, 58);
    ctx.strokeStyle = 'rgba(120,116,104,0.85)'; ctx.lineWidth = 5; ctx.strokeRect(3, 3, w - 6, h - 6);
  });
  const acCoverMat = new THREE.MeshStandardMaterial({ map: acFaceTex, alphaTest: 0.5, roughness: 0.62, metalness: 0.08 });

  const signTex = makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f2f1ec'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#cd2a20'; ctx.lineWidth = 30;
    ctx.beginPath(); ctx.arc(128, 128, 101, 0, TAU); ctx.stroke();
    ctx.fillStyle = '#1e3f9c';
    ctx.font = '900 118px "Arial Black", "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('30', 128, 134);
    const g = ctx.createLinearGradient(0, 190, 0, h);
    g.addColorStop(0, 'rgba(50,45,30,0)'); g.addColorStop(1, 'rgba(50,45,30,0.16)');
    ctx.fillStyle = g; ctx.fillRect(0, 190, w, 66);
  });
  const signFaceMat = new THREE.MeshStandardMaterial({
    map: signTex, roughness: 0.45, metalness: 0.05,
    emissive: 0x2a3448, emissiveMap: signTex, emissiveIntensity: 0.28,
  });

  const gridTex = makeCanvasTex(64, 64, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#20232a'; ctx.lineWidth = 5;
    for (let i = 0; i <= 4; i++) {
      const p = 3 + (i * (w - 6)) / 4;
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(w, p); ctx.stroke();
    }
  });
  const bikeBasketMat = new THREE.MeshStandardMaterial({
    map: gridTex, alphaTest: 0.45, side: THREE.DoubleSide, color: 0xffffff,
    roughness: 0.55, metalness: 0.45,
  });

  const crateTex = makeCanvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#e3e3e3'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#c2c2c2'; ctx.fillRect(0, 0, w, 12); ctx.fillRect(0, h - 12, w, 12);
    ctx.fillStyle = '#474747';
    for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) {
      ctx.fillRect(10 + c * 28, 24 + r * 42, 20, 28);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.32)';
    for (let c = 0; c < 5; c++) ctx.fillRect(4 + c * 26, 14, 4, h - 28);
    ctx.fillStyle = 'rgba(40,35,25,0.22)'; ctx.fillRect(0, h - 22, w, 22);
    ctx.strokeStyle = 'rgba(60,60,60,0.5)'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, w - 4, h - 4);
  });
  const crateMat = cloneMat(M.plasticBeige, 0xffffff);
  crateMat.map = crateTex; crateMat.roughness = 0.65; crateMat.metalness = 0.04; crateMat.needsUpdate = true;

  // ============================================================================
  // 電柱
  // ============================================================================
  const POLES = [
    { z: 24, side: -1, id: '24' },
    { z: 8, side: 1, id: '08' },
    { z: -9, side: -1, id: '09' },
    { z: -26, side: 1, id: '26' },
    { z: -42, side: -1, id: '42' },
  ];
  const POLE_LAT = 2.04;
  const POLE_H = 9.5;
  const poleR = (y) => 0.185 - 0.08 * (y / POLE_H);
  const poleAttach = (i, off, y) => {
    const p = POLES[i];
    return roadPoint(p.z, p.side * (POLE_LAT - off), y);
  };
  // アーム段（y・左右オフセット範囲・碍子位置）。ワイヤも同じ値を使う。
  const ARMS = [
    { y: 8.6, offMin: -0.22, offMax: 1.23, ins: [0.98, 0.42, -0.12] },
    { y: 7.9, offMin: -0.20, offMax: 1.00, ins: [0.74, 0.18] },
    { y: 7.2, offMin: -0.18, offMax: 0.75, ins: [0.48] },
  ];
  const poolInsulator = makePool(insulatorGeo, porcelainMat);

  POLES.forEach((p) => {
    const base = roadPoint(p.z, p.side * POLE_LAT, 0);
    const yaw = frameYaw(p.z);
    const rx = base.x, rz = base.z;

    // テーパー付きコンクリート柱（radial 18）
    const body = new THREE.CylinderGeometry(0.105, 0.185, POLE_H, 18, 6);
    applyUV(body, 2, 6);
    batchAdd(bConcrete, body, trs(rx, POLE_H / 2, rz, 0, rng.range(0, TAU), 0));
    // 根元の台座と頂部キャップ
    batchAdd(bConcrete, new THREE.CylinderGeometry(0.245, 0.275, 0.22, 18, 1), trs(rx, 0.07, rz));
    batchAdd(bConcrete, new THREE.CylinderGeometry(0.112, 0.105, 0.07, 16, 1), trs(rx, POLE_H + 0.02, rz));

    // 黄黒の危険帯（下部 1.2m）
    const band = new THREE.CylinderGeometry(0.187, 0.203, 1.2, 18, 1, true);
    batchAdd(bHazard, band, trs(rx, 0.70, rz, 0, rng.range(0, TAU), 0));

    // 腕金 3 段 + 筋交い + 碍子
    for (const arm of ARMS) {
      const L = arm.offMax - arm.offMin;
      const offC = (arm.offMin + arm.offMax) / 2;
      const ax = roadPoint(p.z, p.side * (POLE_LAT - offC), arm.y);
      batchAdd(bDark, new THREE.BoxGeometry(L, 0.085, 0.07), trs(ax.x, ax.y, ax.z, 0, yaw, 0));
      // アーム先端の補強
      const armEnd = roadPoint(p.z, p.side * (POLE_LAT - arm.offMax), arm.y);
      batchAdd(bDark, new THREE.BoxGeometry(0.05, 0.13, 0.085), trs(armEnd.x, armEnd.y, armEnd.z, 0, yaw, 0));
      // 筋交い（内側・外側）
      const braceA = roadPoint(p.z, p.side * (POLE_LAT - 0.55), arm.y - 0.04);
      const braceB = roadPoint(p.z, p.side * POLE_LAT, arm.y - 0.58);
      batchAdd(bDark, unitCylGeo, tubeMatrix(braceB, braceA, 0.013));
      const braceC = roadPoint(p.z, p.side * (POLE_LAT - 0.04), arm.y - 0.04);
      const braceD = roadPoint(p.z, p.side * POLE_LAT, arm.y - 0.4);
      batchAdd(bDark, unitCylGeo, tubeMatrix(braceD, braceC, 0.012));
      for (const off of arm.ins) {
        const ip = roadPoint(p.z, p.side * (POLE_LAT - off), arm.y + 0.045);
        poolAdd(poolInsulator, trs(ip.x, ip.y, ip.z));
      }
    }

    // 番線バンド
    for (const by of [8.6, 7.9, 7.2, 6.78, 6.24, 5.92, 5.55, 4.95, 4.55, 3.4, 2.6, 1.45]) {
      const r0 = poleR(by) + 0.006;
      batchAdd(bGalv, new THREE.CylinderGeometry(r0, r0, 0.038, 14, 1, true), trs(rx, by, rz));
    }

    // ステップボルト（左右交互）
    for (let k = 0; k < 13; k++) {
      const by = 2.35 + k * 0.48;
      const sgn = k % 2 === 0 ? 1 : -1;
      const bp = roadPoint(p.z, p.side * POLE_LAT + sgn * (poleR(by) + 0.075), by);
      const q = qY(yaw).multiply(qZ(Math.PI / 2));
      batchAdd(bGalv, new THREE.CylinderGeometry(0.011, 0.011, 0.18, 5),
        new THREE.Matrix4().compose(bp, q, V3(1, 1, 1)));
    }

    // 接続箱・通信クランプ
    const jb = roadPoint(p.z, p.side * (POLE_LAT - 0.225), 4.35);
    batchAdd(bBox, new THREE.BoxGeometry(0.14, 0.36, 0.25), trs(jb.x, jb.y, jb.z, 0, yaw, 0));
    batchAdd(bGalv, new THREE.BoxGeometry(0.05, 0.03, 0.2), trs(jb.x - p.side * 0.08 * (1), jb.y, jb.z, 0, yaw, 0));
    const cj = roadPoint(p.z, p.side * (POLE_LAT - 0.165), 5.92);
    batchAdd(bBox, new THREE.BoxGeometry(0.10, 0.10, 0.17), trs(cj.x, cj.y, cj.z, 0, yaw, 0));

    // 通信用の配管
    const c0 = roadPoint(p.z, p.side * (POLE_LAT - 0.215), 0.3);
    const c1 = roadPoint(p.z, p.side * (POLE_LAT - 0.16), 4.17);
    batchAdd(bGalv, unitCylGeo, tubeMatrix(c0, c1, 0.019));
    batchAdd(bGalv, new THREE.BoxGeometry(0.07, 0.05, 0.07), trs(c0.x, 0.34, c0.z, 0, yaw, 0));

    // 電柱番号プレート（路地中心よりややカメラ寄りへ 40° ほど回して見えやすく）
    const plateMat = new THREE.MeshStandardMaterial({ map: makePlateTex(p.id), roughness: 0.6, metalness: 0.1 });
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.25), plateMat);
    const pcen = roadPoint(p.z, p.side * POLE_LAT, 2.05);
    pl.position.set(pcen.x - p.side * 0.135, 2.05, pcen.z + 0.125);
    pl.rotation.y = sideYaw(p.side, p.z) + p.side * 0.72;
    pl.castShadow = false; pl.receiveShadow = true;
    group.add(pl);

    // 根元の接地影
    addShadow(rx, rz, 1.05, 1.05, 0, 0.62);
  });

  // ---------- 変圧器（z=8 の右電柱、1 基） ----------
  {
    const p = POLES[1];
    const base = roadPoint(p.z, p.side * POLE_LAT, 0);
    const yaw = frameYaw(p.z);
    const tc = roadPoint(p.z - 0.42, p.side * 1.97, 0); // 柱の奥側へ張り出す（塀に干渉しない範囲）
    const tx = tc.x, tz = tc.z;
    const ty = 6.45;
    // ドラム本体・上下リング・蓋
    batchAdd(bTransformer, new THREE.CylinderGeometry(0.25, 0.25, 0.60, 16, 1), trs(tx, ty, tz));
    batchAdd(bTransformer, new THREE.CylinderGeometry(0.268, 0.268, 0.045, 16, 1), trs(tx, ty + 0.315, tz));
    batchAdd(bTransformer, new THREE.CylinderGeometry(0.268, 0.268, 0.045, 16, 1), trs(tx, ty - 0.315, tz));
    batchAdd(bTransformer, new THREE.CylinderGeometry(0.20, 0.25, 0.07, 16, 1), trs(tx, ty + 0.365, tz));
    // 放熱フィン 8 枚
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU + 0.2;
      batchAdd(bTransformer, new THREE.BoxGeometry(0.035, 0.40, 0.09),
        trs(tx + Math.sin(a) * 0.285, ty - 0.01, tz + Math.cos(a) * 0.285, 0, a, 0));
    }
    // 上部ブッシング（碍子を流用）
    poolAdd(poolInsulator, trs(tx - 0.09, ty + 0.39, tz, 0, 0, 0, 0.85, 0.85, 0.85));
    poolAdd(poolInsulator, trs(tx + 0.09, ty + 0.39, tz, 0, 0, 0, 0.85, 0.85, 0.85));
    // 取付金具（柱と変圧器を結ぶ）
    const mid = roadPoint(p.z - 0.20, p.side * 2.04, ty);
    batchAdd(bDark, new THREE.BoxGeometry(0.07, 0.06, 0.52), trs(mid.x, ty + 0.18, mid.z, 0, yaw, 0));
    batchAdd(bDark, new THREE.BoxGeometry(0.07, 0.06, 0.52), trs(mid.x, ty - 0.18, mid.z, 0, yaw, 0));
    batchAdd(bDark, new THREE.BoxGeometry(0.06, 0.70, 0.06), trs(mid.x, ty, mid.z, 0, yaw, 0));
    // 電柱側のリング
    const r0 = poleR(ty);
    batchAdd(bDark, new THREE.CylinderGeometry(r0 + 0.02, r0 + 0.02, 0.06, 14, 1, true), trs(base.x, ty + 0.18, base.z));
    batchAdd(bDark, new THREE.CylinderGeometry(r0 + 0.02, r0 + 0.02, 0.06, 14, 1, true), trs(base.x, ty - 0.18, base.z));
  }

  // ============================================================================
  // 電線（CatmullRom + TubeGeometry → 1 ジョブに結合）
  // ============================================================================
  const wireGeos = [];
  let wireCount = 0;
  function addWire(a, b, radius, sag, segs = 28, radial = 4, offset = null) {
    let pts = catenary(a, b, sag, 12);
    if (offset) pts = pts.map((p) => p.clone().add(offset));
    const curve = new THREE.CatmullRomCurve3(pts);
    wireGeos.push(new THREE.TubeGeometry(curve, segs, radius, radial, false));
    wireCount++;
  }
  const TOP_OFFS = ARMS[0].ins;
  const MID_OFFS = ARMS[1].ins;
  const LOW_OFF = ARMS[2].ins[0];
  for (let i = 0; i < POLES.length - 1; i++) {
    // 高圧線 3 本 × 各スパン
    for (let k = 0; k < 3; k++) {
      addWire(poleAttach(i, TOP_OFFS[k], 8.6 + 0.165), poleAttach(i + 1, TOP_OFFS[k], 8.6 + 0.165),
        rng.range(0.026, 0.03), rng.range(0.42, 0.62), 40, 5);
    }
    // 低圧線 2 本 × 各スパン
    for (let k = 0; k < 2; k++) {
      addWire(poleAttach(i, MID_OFFS[k], 7.9 + 0.165), poleAttach(i + 1, MID_OFFS[k], 7.9 + 0.165),
        rng.range(0.019, 0.022), rng.range(0.55, 0.78), 34, 4);
    }
    // 低圧線 1 本（最下段アーム）
    addWire(poleAttach(i, LOW_OFF, 7.2 + 0.165), poleAttach(i + 1, LOW_OFF, 7.2 + 0.165),
      rng.range(0.017, 0.019), rng.range(0.62, 0.85), 32, 4);
    // 通信ケーブル束（2 本束ね）
    const a1 = poleAttach(i, 0.16, 5.92), b1 = poleAttach(i + 1, 0.16, 5.92);
    addWire(a1, b1, 0.034, rng.range(0.6, 0.78), 32, 5);
    addWire(a1, b1, 0.019, rng.range(0.66, 0.84), 28, 4, V3(0, -0.028, 0.034));
  }

  // 引き込み線（電柱 → 家屋の軒・壁）15 本
  const drops = [
    [0, 0.15, 6.7, 19.0, 1, 2.46, 5.2, 0.30],
    [0, 0.20, 6.4, 26.5, -1, 2.45, 4.6, 0.28],
    [0, 0.45, 7.4, 14.2, 1, 2.50, 5.5, 0.38],
    [0, 0.10, 5.9, 22.6, -1, 2.46, 4.2, 0.25],
    [1, 0.20, 6.6, 13.0, -1, 2.50, 4.9, 0.34],
    [1, 0.16, 6.2, 11.6, 1, 2.44, 4.4, 0.25],
    [1, 0.30, 7.3, 1.5, -1, 2.48, 5.3, 0.42],
    [2, 0.18, 6.6, -4.0, 1, 2.50, 4.8, 0.34],
    [2, 0.25, 6.9, -14.0, -1, 2.46, 5.0, 0.36],
    [2, 0.50, 7.3, -19.0, 1, 2.48, 5.4, 0.42],
    [3, 0.20, 6.5, -31.0, -1, 2.50, 5.0, 0.36],
    [3, 0.15, 6.3, -23.0, 1, 2.44, 4.5, 0.26],
    [3, 0.35, 7.0, -37.5, -1, 2.48, 5.2, 0.40],
    [4, 0.20, 6.5, -38.0, 1, 2.46, 4.9, 0.36],
    [4, 0.15, 6.3, -45.0, -1, 2.45, 4.6, 0.30],
  ];
  for (const [pi, off, y, tz, tSide, tLat, tY, sag] of drops) {
    addWire(poleAttach(pi, off, y), roadPoint(tz, tSide * tLat, tY), rng.range(0.013, 0.017), sag, 28, 4);
  }

  // 家屋間を斜めに横切る線（路地の上空を網目状に覆う）6 本
  const crosses = [
    [-1, 27.5, 5.6, 1, 14.5, 5.1, 0.55],
    [1, 22.0, 5.9, -1, 10.0, 5.3, 0.60],
    [-1, 18.2, 5.4, 1, 6.5, 4.9, 0.45],
    [-1, 12.0, 5.6, 1, -2.0, 5.0, 0.65],
    [1, 3.0, 6.0, -1, -12.0, 5.2, 0.70],
    [1, -13.5, 5.4, -1, -27.5, 4.9, 0.55],
  ];
  for (const [s1, z1, y1, s2, z2, y2, sag] of crosses) {
    const a = roadPoint(z1, s1 * rng.range(2.44, 2.56), y1);
    const b = roadPoint(z2, s2 * rng.range(2.44, 2.56), y2);
    addWire(a, b, rng.range(0.014, 0.018), sag, 38, 4);
  }

  {
    const wm = new THREE.Mesh(mergeGeos(wireGeos), wireMat);
    wm.name = 'wires';
    wm.castShadow = false; wm.receiveShadow = false;
    group.add(wm);
    group.userData.wireCount = wireCount;
  }
  wireGeos.length = 0;

  // ============================================================================
  // 街灯（レトロな腕付きランプ 2 灯 + 小さな玄関灯）
  // ============================================================================
  const lampGlows = [];
  const shadeOuterPts = [
    [0.272, -0.215], [0.278, -0.21], [0.265, -0.185], [0.215, -0.115],
    [0.155, -0.04], [0.10, 0.02], [0.072, 0.055], [0.05, 0.08],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const shadeInnerPts = [
    [0.258, -0.212], [0.212, -0.125], [0.152, -0.052], [0.098, 0.008], [0.07, 0.042],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const shadeOuterGeo = makeGeo(new THREE.LatheGeometry(shadeOuterPts, 24));
  const shadeInnerGeo = makeGeo(new THREE.LatheGeometry(shadeInnerPts, 24));
  const bulbGeo = makeGeo(new THREE.SphereGeometry(0.062, 14, 10));

  function buildStreetLamp(z, side, height, intensity, dist, glowSize, glowInt) {
    const poleLat = 2.0;
    const lampLat = poleLat - 0.45;
    const yaw = frameYaw(z);
    const base = roadPoint(z, side * poleLat, 0);
    const poleTop = height - 0.26;
    const y0 = 0.12;

    // コンクリート基礎と台座
    batchAdd(bConcrete, new THREE.CylinderGeometry(0.095, 0.12, 0.17, 14, 1), trs(base.x, 0.085, base.z));
    batchAdd(bEnamel, new THREE.CylinderGeometry(0.062, 0.072, 0.09, 12, 1), trs(base.x, 0.2, base.z));
    // ポール
    batchAdd(bEnamel, new THREE.CylinderGeometry(0.034, 0.052, poleTop - y0, 12, 1),
      trs(base.x, (poleTop + y0) / 2, base.z));
    // 装飾リング
    batchAdd(bEnamel, new THREE.CylinderGeometry(0.055, 0.055, 0.035, 12, 1), trs(base.x, 0.32, base.z));
    batchAdd(bEnamel, new THREE.CylinderGeometry(0.043, 0.043, 0.03, 12, 1), trs(base.x, 1.15, base.z));

    // 路地へ張り出す湾曲アーム（0.45m）
    const armPts = [
      roadPoint(z, side * poleLat, poleTop - 0.06),
      roadPoint(z, side * (poleLat - 0.04), poleTop + 0.10),
      roadPoint(z, side * (poleLat - 0.16), poleTop + 0.20),
      roadPoint(z, side * (poleLat - 0.32), poleTop + 0.245),
      roadPoint(z, side * lampLat, poleTop + 0.235),
    ];
    const armCurve = new THREE.CatmullRomCurve3(armPts);
    batchAdd(bEnamel, new THREE.TubeGeometry(armCurve, 14, 0.02, 6, false), null);
    // 飾り巻き（スクロール）
    const scrollPts = [
      roadPoint(z, side * poleLat, poleTop - 0.36),
      roadPoint(z, side * (poleLat - 0.025), poleTop - 0.20),
      roadPoint(z, side * (poleLat - 0.09), poleTop - 0.02),
      roadPoint(z, side * (poleLat - 0.19), poleTop + 0.19),
    ];
    batchAdd(bEnamel, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(scrollPts), 12, 0.012, 5, false), null);

    // シェード（すり鉢形）とフィニアル
    const shadeTop = roadPoint(z, side * lampLat, height - 0.02);
    batchAdd(bEnamel, shadeOuterGeo, trs(shadeTop.x, shadeTop.y, shadeTop.z));
    batchAdd(bLampInner, shadeInnerGeo, trs(shadeTop.x, shadeTop.y, shadeTop.z));
    batchAdd(bEnamel, new THREE.CylinderGeometry(0.028, 0.032, 0.07, 10, 1), trs(shadeTop.x, shadeTop.y + 0.11, shadeTop.z));
    batchAdd(bEnamel, new THREE.SphereGeometry(0.034, 10, 8), trs(shadeTop.x, shadeTop.y + 0.165, shadeTop.z));
    // ソケットと電球
    batchAdd(bEnamel, new THREE.CylinderGeometry(0.036, 0.036, 0.09, 10, 1), trs(shadeTop.x, shadeTop.y - 0.09, shadeTop.z));
    const bulbP = roadPoint(z, side * lampLat, height - 0.175);
    batchAdd(bBulb, bulbGeo, trs(bulbP.x, bulbP.y, bulbP.z));

    // 光暈スプライト
    const sprite = glowSprite(0xffc986, glowSize, glowInt, 0.92);
    sprite.position.copy(bulbP);
    group.add(sprite);
    lampGlows.push({ sprite, base: 0.92 });

    // 暖色 PointLight
    const light = new THREE.PointLight(0xffb15e, intensity, dist, 2);
    light.position.copy(roadPoint(z, side * lampLat, height - 0.3));
    light.castShadow = false;
    group.add(light);
    lights.push(light);

    // 建物からの配線・接続箱
    const jb = roadPoint(z, side * (poleLat - 0.062), 1.55);
    batchAdd(bBox, new THREE.BoxGeometry(0.075, 0.17, 0.11), trs(jb.x, jb.y, jb.z, 0, yaw, 0));
    const cond0 = roadPoint(z, side * (poleLat - 0.06), 0.24);
    const cond1 = roadPoint(z, side * (poleLat - 0.05), 3.0);
    batchAdd(bDark, unitCylGeo, tubeMatrix(cond0, cond1, 0.012));
    const cond2 = roadPoint(z, side * (poleLat - 0.056), 1.55);
    const cond3 = roadPoint(z, side * (poleLat - 0.04), poleTop + 0.02);
    batchAdd(bDark, unitCylGeo, tubeMatrix(cond2, cond3, 0.010));

    // 接地影
    addShadow(base.x, base.z, 0.78, 0.78, 0, 0.55);
  }
  buildStreetLamp(7.0, 1, 3.5, 95, 15, 1.45, 2.5);
  buildStreetLamp(-18.0, -1, 3.4, 65, 15, 1.35, 2.3);

  // (c) 左 z=21.5 の小さな玄関灯
  let entranceLight = null;
  {
    const eg = new THREE.Group();
    placeOnSide(eg, 21.5, -1, 2.30, 2.12);
    const ironMat = cloneMat(M.metalDark, 0x1d2422);
    // 壁付けプレート（厚みを持たせて塀の位置ズレを吸収）
    eg.add(box(0.13, 0.18, 0.075, ironMat, { y: 0, z: -0.022, tile: 0 }));
    // 曲がりアーム
    const armPts = [V3(0, 0.05, 0.02), V3(0, 0.03, 0.09), V3(0, -0.02, 0.16), V3(0, -0.075, 0.195)];
    eg.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(armPts), 10, 0.011, 5, false), ironMat));
    // 小さなすり鉢シェード
    const smallShade = new THREE.LatheGeometry(shadeOuterPts.map((p) => new THREE.Vector2(p.x * 0.42, p.y * 0.42)), 16);
    eg.add(mesh(smallShade, ironMat, { y: -0.022, z: 0.195 }));
    // 電球
    eg.add(sphere(0.032, bulbMat, { y: -0.088, z: 0.195, widthSegments: 10, heightSegments: 8, cast: false }));
    // 壁を上る配管
    eg.add(cyl(0.009, 0.009, 0.48, ironMat, { y: 0.34, z: 0.006, radialSegments: 6, cast: false }));
    eg.add(box(0.07, 0.05, 0.075, ironMat, { y: 0.59, z: -0.02, tile: 0 }));
    // 光暈とライト
    const spr = glowSprite(0xffc27d, 0.62, 1.9, 0.86);
    spr.position.set(0, -0.085, 0.21);
    eg.add(spr);
    lampGlows.push({ sprite: spr, base: 0.86 });
    const light = new THREE.PointLight(0xffb15e, 11, 6, 2);
    light.position.set(0, -0.13, 0.26);
    light.castShadow = false;
    eg.add(light);
    lights.push(light);
    entranceLight = light;
    group.add(eg);
  }

  // ============================================================================
  // 室外機 5 台（地上 3 + ブロック台 1 + 壁掛け 2）
  // ============================================================================
  const acUnits = [
    { z: 13.5, side: 1, lat: 1.93, y: 0.10, mounted: false, block: false, yawJ: 0.03 },
    { z: 3.5, side: -1, lat: 1.96, y: 0.29, mounted: false, block: true, yawJ: -0.04 },
    { z: -6.0, side: 1, lat: 1.95, y: 0.10, mounted: false, block: false, yawJ: 0.05 },
    { z: -1.8, side: 1, lat: 2.02, y: 2.50, mounted: true, block: false, yawJ: -0.03 },
    { z: -12.5, side: -1, lat: 2.00, y: 2.35, mounted: true, block: false, yawJ: 0.04 },
  ];
  {
    const poolAcBody = makePool(makeGeo(new THREE.BoxGeometry(0.78, 0.55, 0.29)), acBodyMat);
    const poolAcLid = makePool(makeGeo(new THREE.BoxGeometry(0.80, 0.022, 0.31)), acLidMat);
    const poolAcCover = makePool(makeGeo(new THREE.PlaneGeometry(0.78, 0.55)), acCoverMat, { cast: false });
    const poolAcDisc = makePool(makeGeo(new THREE.CircleGeometry(0.196, 20)), acDiscMat, { cast: false });
    const poolAcBlade = makePool(makeGeo(new THREE.BoxGeometry(0.065, 0.16, 0.007)), acBladeMat, { cast: false });
    const poolAcBar = makePool(makeGeo(new THREE.BoxGeometry(0.006, 0.185, 0.007)), acBarMat, { cast: false });
    const poolAcRing = makePool(makeGeo(new THREE.TorusGeometry(1, 0.052, 6, 28)), acBarMat, { cast: false });
    const poolAcHub = makePool(makeGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.028, 10)), acBarMat, { cast: false });
    const poolAcFeet = makePool(makeGeo(new THREE.BoxGeometry(0.07, 0.10, 0.27)), acFeetMat);
    const fx = -0.10, fy = 0.285;

    for (const u of acUnits) {
      const pos = roadPoint(u.z, u.side * u.lat, u.y);
      const yaw = sideYaw(u.side, u.z) + u.yawJ;
      const unitM = new THREE.Matrix4().compose(pos, qY(yaw), V3(1, 1, 1));
      const mul = (m) => unitM.clone().multiply(m);

      // 筐体・天板
      poolAdd(poolAcBody, mul(trs(0, 0.275, 0)));
      poolAdd(poolAcLid, mul(trs(0, 0.561, 0)));
      // 前面カバー（円形の穴あき）
      poolAdd(poolAcCover, mul(trs(0, 0.275, 0.1465)));
      // 内部の暗い円盤
      poolAdd(poolAcDisc, mul(trs(fx, fy, 0.096)));
      // ファン羽根 4 枚
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * TAU + 0.35;
        poolAdd(poolAcBlade, mul(trs(fx + Math.cos(a) * 0.10, fy + Math.sin(a) * 0.10, 0.120, 0, 0, a + 0.55)));
      }
      // 放射バー 18 本
      for (let k = 0; k < 18; k++) {
        const a = (k / 18) * TAU;
        poolAdd(poolAcBar, mul(trs(fx + Math.cos(a) * 0.105, fy + Math.sin(a) * 0.105, 0.138, 0, 0, a - Math.PI / 2)));
      }
      // リング 2 重 + ハブ
      poolAdd(poolAcRing, mul(trs(fx, fy, 0.143, 0, 0, 0, 0.198, 0.198, 0.198)));
      poolAdd(poolAcRing, mul(trs(fx, fy, 0.136, 0, 0, 0, 0.112, 0.112, 0.112)));
      poolAdd(poolAcHub, mul(trs(fx, fy, 0.126, Math.PI / 2, 0, 0)));

      // 配管（曲がった保温材）とドレンホース
      const pipeLocal = [V3(0.38, 0.12, -0.04), V3(0.47, 0.13, -0.10), V3(0.52, 0.30, -0.20), V3(0.545, 0.54, -0.335)];
      const pipeW = pipeLocal.map((p) => p.clone().applyMatrix4(unitM));
      batchAdd(bPipe, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pipeW), 14, 0.024, 6, false), null);
      const endY = 0.03 - u.y;
      const hoseLocal = [V3(0.24, 0.0, -0.04), V3(0.31, -0.07, 0.0), V3(0.35, endY * 0.5, -0.10), V3(0.405, endY, -0.19)];
      const hoseW = hoseLocal.map((p) => p.clone().applyMatrix4(unitM));
      batchAdd(bHose, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hoseW), 16, 0.012, 5, false), null);

      if (!u.mounted) {
        // 脚
        poolAdd(poolAcFeet, mul(trs(-0.28, -0.05, 0)));
        poolAdd(poolAcFeet, mul(trs(0.28, -0.05, 0)));
        if (u.block) {
          // コンクリートブロック台
          batchAdd(bConcrete, new THREE.BoxGeometry(0.39, 0.19, 0.19), mul(trs(-0.20, -0.195, 0)));
          batchAdd(bConcrete, new THREE.BoxGeometry(0.39, 0.19, 0.19), mul(trs(0.20, -0.195, 0)));
        }
        const gx = pos.x, gz = pos.z;
        addShadow(gx, gz, 1.04, 0.54, yaw, 0.52, 0.012);
      } else {
        // 壁掛け金具（L 字ブラケット × 2 + 斜め筋交い）
        for (const sx of [-0.26, 0.26]) {
          batchAdd(bDark, new THREE.BoxGeometry(0.045, 0.045, 0.42), mul(trs(sx, -0.022, -0.13)));
          batchAdd(bDark, new THREE.BoxGeometry(0.052, 0.46, 0.045), mul(trs(sx, -0.16, -0.335)));
          batchAdd(bDark, new THREE.BoxGeometry(0.035, 0.035, 0.46), mul(trs(sx, -0.20, -0.18, -0.80, 0, 0)));
          batchAdd(bDark, new THREE.BoxGeometry(0.09, 0.04, 0.02), mul(trs(sx, 0.08, -0.348)));
        }
      }
    }
  }

  // ============================================================================
  // 植木鉢 30 個 + 植物
  // ============================================================================
  const potGeo = makeGeo(new THREE.LatheGeometry([
    new THREE.Vector2(0.0, 0.0), new THREE.Vector2(0.62, 0.0), new THREE.Vector2(0.67, 0.04),
    new THREE.Vector2(0.84, 0.76), new THREE.Vector2(0.96, 0.84), new THREE.Vector2(1.0, 0.86),
    new THREE.Vector2(1.0, 1.0), new THREE.Vector2(0.93, 1.0), new THREE.Vector2(0.90, 0.86),
    new THREE.Vector2(0.0, 0.86),
  ], 14));
  const potPools = {
    terracotta: makePool(potGeo, cloneMat(M.terracotta)),
    white: makePool(potGeo, cloneMat(M.potWhite)),
    blue: makePool(potGeo, cloneMat(M.potBlue)),
    beige: makePool(potGeo, cloneMat(M.plasticBeige)),
    ceramic: makePool(potGeo, cloneMat(M.potCeramic)),
  };
  const poolSoil = makePool(makeGeo(new THREE.CylinderGeometry(1, 1, 1, 12)), M.soil);
  const poolSaucer = makePool(makeGeo(new THREE.CylinderGeometry(1, 0.82, 1, 14)), cloneMat(M.terracotta, 0x9c5f40));

  const leafDS = (m) => { const c = m.clone(); c.side = THREE.DoubleSide; c.needsUpdate = true; return c; };
  const bladeGeo = makeGeo(makeBladeGeo());
  const ovalGeo = makeGeo(makeOvalLeafGeo());
  const flowerGeo = makeGeo(new THREE.CircleGeometry(0.5, 6));
  const poolBladeDark = makePool(bladeGeo, leafDS(M.leafDark));
  const poolBladeMid = makePool(bladeGeo, leafDS(M.leafMid));
  const poolBladeLight = makePool(bladeGeo, leafDS(M.leafLight));
  const poolOvalDark = makePool(ovalGeo, leafDS(M.leafDark));
  const poolOvalMid = makePool(ovalGeo, leafDS(M.leafMid));
  const poolOvalLight = makePool(ovalGeo, leafDS(M.leafLight));
  const poolFlowerPink = makePool(flowerGeo, leafDS(M.flowerPink));
  const poolFlowerYellow = makePool(flowerGeo, leafDS(M.flowerYellow));
  const poolFlowerWhite = makePool(flowerGeo, leafDS(M.flowerWhite));
  const poolFlowerRed = makePool(flowerGeo, leafDS(M.flowerRed));
  const poolBush = makePool(makeGeo(new THREE.IcosahedronGeometry(1, 1)), M.hedge.clone());
  const poolPine = makePool(makeGeo(new THREE.SphereGeometry(1, 8, 5)), M.pine.clone());
  const poolStem = makePool(unitCylGeo, cloneMat(M.woodBrown, 0x5a4632));

  const _sin = Math.sin, _cos = Math.cos;
  function addFlowerSingle(x, y, z, pool, s) {
    const yaw = rng.range(0, TAU);
    const tilt = rng.range(-0.55, 0.55);
    poolAdd(pool, flowerMat4(x, y, z, yaw, tilt, s));
  }
  function addFlowerCluster(x, y, z, pool, s, count = 3) {
    for (let i = 0; i < count; i++) {
      addFlowerSingle(x + rng.range(-0.04, 0.04), y + rng.range(-0.025, 0.025), z + rng.range(-0.04, 0.04), pool, s * rng.range(0.8, 1.15));
    }
  }

  function addPlant(kind, cx, cz, y0, size) {
    if (kind === 'snake') {
      // 虎の尾：細長い葉を束ねて直立
      const n = 9 + Math.floor(size * 3);
      for (let k = 0; k < n; k++) {
        const yaw = rng.range(0, TAU);
        const r0 = rng.range(0.015, 0.07) * size;
        const tilt = rng.range(0.05, 0.34);
        const L = rng.range(0.42, 0.78) * size;
        const W = rng.range(0.055, 0.085) * size;
        const pool = rng.pick([poolBladeDark, poolBladeMid, poolBladeMid, poolBladeLight]);
        poolAdd(pool, leafMat4(cx + _sin(yaw) * r0, y0, cz + _cos(yaw) * r0, yaw, tilt, W, L, L));
      }
    } else if (kind === 'fern' || kind === 'orchid') {
      // シダ / ラン：外向きに反る細長い葉
      const n = 13 + Math.floor(rng.range(0, 5));
      for (let k = 0; k < n; k++) {
        const yaw = (k / n) * TAU + rng.range(-0.25, 0.25);
        const r0 = rng.range(0.02, 0.06) * size;
        const tilt = rng.range(0.45, 1.05);
        const L = rng.range(0.28, 0.52) * size;
        const W = rng.range(0.03, 0.05) * size;
        const pool = rng.pick([poolBladeDark, poolBladeMid, poolBladeLight]);
        poolAdd(pool, leafMat4(cx + _sin(yaw) * r0, y0, cz + _cos(yaw) * r0, yaw, tilt, W, L, L));
      }
    } else if (kind === 'begonia') {
      // ベゴニア：丸葉 + 小花
      const n = 11 + Math.floor(rng.range(0, 5));
      for (let k = 0; k < n; k++) {
        const yaw = rng.range(0, TAU);
        const r0 = rng.range(0.02, 0.08) * size;
        const tilt = rng.range(0.55, 1.25);
        const L = rng.range(0.13, 0.20) * size;
        const W = rng.range(0.11, 0.16) * size;
        const yb = y0 + rng.range(0.03, 0.15) * size;
        const pool = rng.pick([poolOvalDark, poolOvalMid, poolOvalMid, poolOvalLight]);
        poolAdd(pool, leafMat4(cx + _sin(yaw) * r0, yb, cz + _cos(yaw) * r0, yaw, tilt, W, L, L));
      }
      for (let k = 0; k < 4; k++) {
        addFlowerCluster(cx + rng.range(-0.09, 0.09) * size, y0 + rng.range(0.2, 0.34) * size, cz + rng.range(-0.09, 0.09) * size,
          rng.pick([poolFlowerPink, poolFlowerRed, poolFlowerWhite, poolFlowerPink]), 0.05 * size);
      }
    } else if (kind === 'shrub') {
      // 低木：丸い塊 + 葉 + 花
      const blobN = 3 + (rng.chance(0.5) ? 1 : 0);
      for (let k = 0; k < blobN; k++) {
        const a = rng.range(0, TAU);
        const r0 = k === 0 ? 0 : rng.range(0.07, 0.13) * size;
        const sx = rng.range(0.13, 0.19) * size, sy = rng.range(0.10, 0.15) * size, sz = rng.range(0.13, 0.19) * size;
        poolAdd(poolBush, trs(cx + _sin(a) * r0, y0 + (k === 0 ? 0.26 : rng.range(0.2, 0.34)) * size, cz + _cos(a) * r0,
          rng.range(-0.2, 0.2), rng.range(0, TAU), rng.range(-0.2, 0.2), sx, sy, sz));
      }
      for (let k = 0; k < 10; k++) {
        const yaw = rng.range(0, TAU), r0 = rng.range(0.09, 0.17) * size;
        const tilt = rng.range(0.7, 1.35);
        const L = rng.range(0.09, 0.14) * size, W = rng.range(0.075, 0.11) * size;
        const pool = rng.pick([poolOvalMid, poolOvalDark, poolOvalLight]);
        poolAdd(pool, leafMat4(cx + _sin(yaw) * r0, y0 + rng.range(0.18, 0.4) * size, cz + _cos(yaw) * r0, yaw, tilt, W, L, L));
      }
      for (let k = 0; k < 3; k++) {
        addFlowerCluster(cx + rng.range(-0.1, 0.1) * size, y0 + rng.range(0.36, 0.46) * size, cz + rng.range(-0.1, 0.1) * size,
          rng.pick([poolFlowerWhite, poolFlowerYellow]), 0.045 * size);
      }
    } else if (kind === 'succulent') {
      // 多肉：ロゼット状の丸葉
      const rings = [[0.35, 9, 0.09], [0.9, 14, 0.115]];
      for (const [tilt, count, len] of rings) {
        for (let k = 0; k < count; k++) {
          const yaw = (k / count) * TAU + rng.range(-0.15, 0.15);
          const L = len * size * rng.range(0.85, 1.15);
          const W = L * 0.95;
          const pool = rng.pick([poolOvalMid, poolOvalLight, poolOvalDark]);
          poolAdd(pool, leafMat4(cx + _sin(yaw) * 0.015, y0 + 0.01, cz + _cos(yaw) * 0.015, yaw, tilt + rng.range(-0.08, 0.08), W, L, L));
        }
      }
    } else if (kind === 'pine') {
      // ミニ松：曲がった幹 + 雲状の針葉パッド
      const lean = rng.range(0, TAU);
      const dx = _sin(lean) * 0.06 * size, dz = _cos(lean) * 0.06 * size;
      const p0 = V3(cx, y0, cz);
      const p1 = V3(cx + dx * 0.6, y0 + 0.30 * size, cz + dz * 0.6);
      const p2 = V3(cx + dx, y0 + 0.58 * size, cz + dz);
      poolAdd(poolStem, tubeMatrix(p0, p1, 0.02 * size));
      poolAdd(poolStem, tubeMatrix(p1, p2, 0.015 * size));
      poolAdd(poolStem, tubeMatrix(V3(cx + dx * 0.5, y0 + 0.4 * size, cz + dz * 0.5), p0.clone().add(V3(dx * 0.5, 0.44 * size, dz * 0.5)), 0.011 * size));
      const pads = [
        [p2.x, p2.y + 0.03, p2.z, 0.175],
        [cx + 0.13 * size, y0 + 0.43 * size, cz + 0.03 * size, 0.15],
        [cx - 0.12 * size, y0 + 0.36 * size, cz + 0.07 * size, 0.135],
        [cx + 0.03 * size, y0 + 0.51 * size, cz - 0.12 * size, 0.13],
        [cx - 0.02 * size, y0 + 0.29 * size, cz - 0.06 * size, 0.11],
      ];
      for (const [x, y, z, r] of pads) {
        poolAdd(poolPine, trs(x, y, z, rng.range(-0.14, 0.14), rng.range(0, TAU), rng.range(-0.14, 0.14),
          r * size * 1.18, r * 0.40 * size, r * size));
      }
    } else if (kind === 'flowers') {
      // 草花：低い丸葉 + 花
      const ln = 10 + Math.floor(rng.range(0, 5));
      for (let k = 0; k < ln; k++) {
        const yaw = rng.range(0, TAU), r0 = rng.range(0.02, 0.09) * size;
        const tilt = rng.range(0.75, 1.3);
        const L = rng.range(0.08, 0.13) * size, W = rng.range(0.07, 0.1) * size;
        const pool = rng.pick([poolOvalMid, poolOvalDark, poolOvalLight]);
        poolAdd(pool, leafMat4(cx + _sin(yaw) * r0, y0 + 0.02, cz + _cos(yaw) * r0, yaw, tilt, W, L, L));
      }
      const fn = 8 + Math.floor(rng.range(0, 5));
      const fps = [poolFlowerPink, poolFlowerYellow, poolFlowerWhite, poolFlowerRed];
      for (let k = 0; k < fn; k++) {
        const yaw = rng.range(0, TAU), r0 = rng.range(0.01, 0.09) * size;
        const s = rng.range(0.04, 0.06) * size;
        addFlowerSingle(cx + _sin(yaw) * r0, y0 + rng.range(0.14, 0.26) * size, cz + _cos(yaw) * r0, rng.pick(fps), s);
      }
    }
  }

  // [side, z, lateral, potType, radius, height, plant, size]
  const potList = [
    [-1, 21.2, 1.97, 'terracotta', 0.17, 0.34, 'snake', 1.0],
    [-1, 20.3, 2.06, 'blue', 0.12, 0.21, 'begonia', 1.0],
    [1, 19.5, 2.00, 'white', 0.15, 0.29, 'fern', 1.0],
    [1, 18.6, 2.08, 'terracotta', 0.105, 0.19, 'flowers', 1.0],
    [1, 17.5, 2.02, 'terracotta', 0.18, 0.37, 'pine', 1.0],
    [-1, 16.3, 2.00, 'beige', 0.145, 0.25, 'shrub', 1.0],
    [-1, 15.3, 1.95, 'white', 0.10, 0.18, 'succulent', 1.0],
    [1, 15.7, 2.06, 'blue', 0.13, 0.26, 'orchid', 1.0],
    [1, 14.5, 2.09, 'terracotta', 0.10, 0.19, 'flowers', 1.0],
    [-1, 13.0, 2.05, 'terracotta', 0.15, 0.29, 'begonia', 1.0],
    [1, 11.9, 2.00, 'terracotta', 0.125, 0.24, 'snake', 0.8],
    [1, 10.7, 2.08, 'beige', 0.14, 0.25, 'shrub', 1.0],
    [1, 9.25, 2.04, 'terracotta', 0.135, 0.26, 'fern', 1.0],
    [-1, 9.6, 1.92, 'white', 0.09, 0.17, 'succulent', 1.0],
    [-1, 6.6, 2.05, 'blue', 0.13, 0.24, 'begonia', 1.0],
    [-1, 5.3, 1.99, 'terracotta', 0.17, 0.33, 'shrub', 1.0],
    [1, 5.0, 2.06, 'beige', 0.14, 0.25, 'orchid', 1.0],
    [1, 4.15, 2.02, 'white', 0.105, 0.20, 'succulent', 1.0],
    [-1, 1.8, 2.08, 'terracotta', 0.155, 0.30, 'pine', 0.95],
    [-1, 0.5, 1.99, 'blue', 0.105, 0.20, 'flowers', 1.0],
    [1, 0.8, 2.05, 'terracotta', 0.14, 0.27, 'snake', 0.9],
    [1, -3.1, 2.06, 'white', 0.12, 0.23, 'fern', 1.0],
    [-1, -4.8, 2.05, 'terracotta', 0.16, 0.31, 'begonia', 1.0],
    [-1, -7.4, 2.00, 'beige', 0.14, 0.26, 'shrub', 1.0],
    [1, -8.1, 2.10, 'terracotta', 0.105, 0.20, 'flowers', 1.0],
    [1, -10.6, 2.00, 'blue', 0.125, 0.24, 'orchid', 1.0],
    [-1, -14.6, 2.02, 'terracotta', 0.15, 0.29, 'fern', 1.0],
    [-1, -23.6, 2.05, 'terracotta', 0.16, 0.32, 'pine', 0.9],
    [1, -24.2, 2.02, 'white', 0.105, 0.20, 'flowers', 1.0],
    [-1, -30.5, 2.04, 'terracotta', 0.14, 0.27, 'shrub', 1.0],
    [1, -33.0, 2.03, 'blue', 0.12, 0.23, 'snake', 0.85],
    [-1, -40.0, 2.05, 'terracotta', 0.15, 0.29, 'begonia', 1.0],
  ];
  const POT_Y = 0.044; // 受け皿の上に乗る鉢底の高さ
  for (const [side, z, lat, type, r, h, plant, size] of potList) {
    const c = roadPoint(z, side * lat, 0);
    const yaw = rng.range(0, TAU);
    // 鉢本体
    poolAdd(potPools[type], trs(c.x, POT_Y, c.z, 0, yaw, 0, r, h, r));
    // 土
    const soilR = r * 0.885;
    poolAdd(poolSoil, trs(c.x, POT_Y + h * 0.86 + 0.006, c.z, 0, 0, 0, soilR, 0.026, soilR));
    // 受け皿
    poolAdd(poolSaucer, trs(c.x, 0.030, c.z, 0, yaw, 0, r * 1.08, 0.030, r * 1.08));
    // 植物
    const y0 = POT_Y + h * 0.875;
    addPlant(plant, c.x, c.z, y0, size);
    // 接地影
    addShadow(c.x, c.z, r * 3.2, r * 3.2, 0, 0.5, 0.010);
  }

  // ---------- プランター 3 基 ----------
  {
    const poolPlanter = makePool(makeGeo(new THREE.BoxGeometry(0.62, 0.2, 0.19)), cloneMat(M.terracotta, 0xb0613f));
    const poolPlanterSoil = makePool(makeGeo(new THREE.BoxGeometry(0.58, 0.03, 0.15)), M.soil);
    const planters = [
      [1, 22.6, 2.11, 'flowers'],
      [1, 2.55, 2.10, 'flowers'],
      [-1, -19.9, 2.10, 'fern'],
    ];
    for (const [side, z, lat, kind] of planters) {
      const c = roadPoint(z, side * lat, 0);
      const f = alleyFrame(z);
      const yaw = sideYaw(side, z);
      poolAdd(poolPlanter, trs(c.x, 0.10, c.z, 0, yaw, 0));
      poolAdd(poolPlanterSoil, trs(c.x, 0.205, c.z, 0, yaw, 0));
      addShadow(c.x, c.z, 0.78, 0.42, -f.theta, 0.5, 0.010);
      for (let k = 0; k < 12; k++) {
        const u = rng.range(-0.25, 0.25), v = rng.range(-0.055, 0.055);
        const x = c.x + f.forwardX * u + f.rightX * v;
        const zz = c.z + f.forwardZ * u + f.rightZ * v;
        if (kind === 'fern') {
          const yawL = rng.range(0, TAU);
          const L = rng.range(0.2, 0.32), W = rng.range(0.028, 0.04);
          poolAdd(rng.pick([poolBladeDark, poolBladeMid, poolBladeLight]),
            leafMat4(x, 0.215, zz, yawL, rng.range(0.25, 0.75), W, L, L));
        } else {
          const yawL = rng.range(0, TAU);
          const L = rng.range(0.08, 0.12), W = rng.range(0.07, 0.095);
          poolAdd(rng.pick([poolOvalMid, poolOvalDark, poolOvalLight]),
            leafMat4(x, 0.21, zz, yawL, rng.range(0.7, 1.25), W, L, L));
          if (k % 2 === 0) {
            addFlowerSingle(x + rng.range(-0.03, 0.03), 0.21 + rng.range(0.13, 0.22), zz + rng.range(-0.02, 0.02),
              rng.pick([poolFlowerPink, poolFlowerYellow, poolFlowerWhite, poolFlowerRed]), rng.range(0.04, 0.055));
          }
        }
      }
    }
  }

  // ============================================================================
  // 自転車（左 z≈11.55、塀にもたれさせる）
  // ============================================================================
  {
    const bikeOuter = new THREE.Group();
    placeOnSide(bikeOuter, 11.55, -1, 1.87, 0);
    const bike = new THREE.Group();
    bike.rotation.x = -0.13; // 塀側（ローカル -Z）へ傾ける
    bikeOuter.add(bike);
    group.add(bikeOuter);

    const bikeFrameMat = cloneMat(M.bicycleFrame, 0x24323c);
    bikeFrameMat.roughness = 0.45; bikeFrameMat.metalness = 0.55; bikeFrameMat.needsUpdate = true;
    const bikeChromeMat = cloneMat(M.chrome, 0xb4bac2);
    bikeChromeMat.roughness = 0.28; bikeChromeMat.metalness = 0.9; bikeChromeMat.needsUpdate = true;
    const bikeRubberMat = cloneMat(M.rubber);
    const bikeSaddleMat = cloneMat(M.bicycleBlack);
    const bikeDarkMat = cloneMat(M.metalDark, 0x1c1e21);

    const frameT = [], chromeT = [], rubberT = [];
    const tA = (a, b, r) => frameT.push(tubeMatrix(a, b, r));
    const tC = (a, b, r) => chromeT.push(tubeMatrix(a, b, r));
    const tR = (a, b, r) => rubberT.push(tubeMatrix(a, b, r));

    const rearC = V3(-0.53, 0.32, 0), frontC = V3(0.53, 0.32, 0), bb = V3(-0.10, 0.30, 0);

    // ダイヤモンドフレーム
    tA(bb, V3(-0.235, 0.80, 0), 0.016);
    tA(V3(-0.53, 0.32, 0.045), V3(-0.235, 0.78, 0.02), 0.011);
    tA(V3(-0.53, 0.32, -0.045), V3(-0.235, 0.78, -0.02), 0.011);
    tA(V3(-0.53, 0.32, 0.045), V3(-0.10, 0.30, 0.04), 0.011);
    tA(V3(-0.53, 0.32, -0.045), V3(-0.10, 0.30, -0.04), 0.011);
    tA(V3(-0.22, 0.77, 0), V3(0.37, 0.83, 0), 0.016);
    tA(V3(0.39, 0.78, 0), V3(-0.10, 0.31, 0), 0.017);
    tA(V3(0.39, 0.68, 0), V3(0.38, 0.86, 0), 0.02);
    // フォーク
    tA(V3(0.39, 0.68, 0.045), V3(0.47, 0.50, 0.045), 0.012);
    tA(V3(0.47, 0.50, 0.045), V3(0.53, 0.32, 0.045), 0.012);
    tA(V3(0.39, 0.68, -0.045), V3(0.47, 0.50, -0.045), 0.012);
    tA(V3(0.47, 0.50, -0.045), V3(0.53, 0.32, -0.045), 0.012);
    // チェーン
    tA(V3(-0.10, 0.385, 0.06), V3(-0.53, 0.345, 0.06), 0.004);
    tA(V3(-0.10, 0.215, 0.06), V3(-0.53, 0.295, 0.06), 0.004);
    // スタンド
    tA(V3(-0.43, 0.30, 0.05), V3(-0.50, 0.03, 0.17), 0.009);
    // クランク
    tA(V3(-0.10, 0.30, 0.075), V3(0.05, 0.19, 0.075), 0.012);
    tA(V3(-0.10, 0.30, -0.075), V3(-0.25, 0.41, -0.075), 0.012);
    // 荷台
    tA(V3(-0.36, 0.78, 0.08), V3(-0.76, 0.80, 0.12), 0.007);
    tA(V3(-0.36, 0.78, -0.08), V3(-0.76, 0.80, -0.12), 0.007);
    tA(V3(-0.76, 0.80, 0.12), V3(-0.76, 0.80, -0.12), 0.007);

    // クローム系（シートポスト・ステム・ハンドル・ハブ・カゴ枠）
    tC(V3(-0.235, 0.79, 0), V3(-0.255, 0.885, 0), 0.012);
    tC(V3(0.38, 0.86, 0), V3(0.425, 1.0, 0), 0.013);
    tC(V3(0.425, 1.0, -0.25), V3(0.44, 1.01, -0.12), 0.011);
    tC(V3(0.44, 1.01, -0.12), V3(0.44, 1.01, 0.12), 0.011);
    tC(V3(0.44, 1.01, 0.12), V3(0.425, 1.0, 0.25), 0.011);
    tC(V3(rearC.x, rearC.y, -0.045), V3(rearC.x, rearC.y, 0.045), 0.022);
    tC(V3(frontC.x, frontC.y, -0.045), V3(frontC.x, frontC.y, 0.045), 0.022);
    // 後カゴの枠と支柱
    for (const sz of [-0.17, 0.17]) {
      tC(V3(-0.76, 1.05, sz), V3(-0.46, 1.05, sz), 0.006);
      tC(V3(-0.76, 0.81, sz), V3(-0.46, 0.81, sz), 0.006);
      tC(V3(-0.46, 0.81, sz), V3(-0.40, 0.80, sz * 0.6), 0.006);
    }
    for (const sx of [-0.76, -0.46]) {
      tC(V3(sx, 1.05, -0.17), V3(sx, 1.05, 0.17), 0.006);
      tC(V3(sx, 0.81, -0.17), V3(sx, 0.81, 0.17), 0.006);
      tC(V3(sx, 0.81, -0.17), V3(sx, 1.05, -0.17), 0.006);
      tC(V3(sx, 0.81, 0.17), V3(sx, 1.05, 0.17), 0.006);
    }
    // グリップ
    tR(V3(0.441, 1.01, -0.13), V3(0.43, 1.005, -0.275), 0.016);
    tR(V3(0.441, 1.01, 0.13), V3(0.43, 1.005, 0.275), 0.016);

    addInstanced(bike, unitCylGeo, bikeFrameMat, frameT);
    addInstanced(bike, unitCylGeo, bikeChromeMat, chromeT);
    addInstanced(bike, unitCylGeo, bikeRubberMat, rubberT);

    // タイヤ・リム・泥除け
    const tireGeo = makeGeo(new THREE.TorusGeometry(0.32, 0.021, 8, 36));
    const rimGeo = makeGeo(new THREE.TorusGeometry(0.289, 0.011, 6, 32));
    const fenderGeo = makeGeo(new THREE.TorusGeometry(0.356, 0.022, 5, 18, Math.PI * 1.12));
    addInstanced(bike, tireGeo, bikeRubberMat, [trs(rearC.x, rearC.y, rearC.z), trs(frontC.x, frontC.y, frontC.z)]);
    addInstanced(bike, rimGeo, bikeChromeMat, [trs(rearC.x, rearC.y, rearC.z), trs(frontC.x, frontC.y, frontC.z)]);
    addInstanced(bike, fenderGeo, bikeChromeMat, [
      trs(rearC.x, rearC.y, rearC.z, 0, 0, 0.38),
      trs(frontC.x, frontC.y, frontC.z, 0, 0, 0.95),
    ]);

    // スポーク 14 本 × 2 輪
    const spokeGeo = makeGeo(new THREE.CylinderGeometry(0.0035, 0.0035, 0.27, 4));
    const spokeM = [];
    for (const wc of [rearC, frontC]) {
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * TAU + 0.2;
        spokeM.push(trs(wc.x - _sin(a) * 0.145, wc.y + _cos(a) * 0.145, (i % 2 ? 0.013 : -0.013), 0, 0, a));
      }
    }
    addInstanced(bike, spokeGeo, bikeChromeMat, spokeM, { cast: false });

    // サドル
    const saddle = new THREE.Mesh(makeGeo(new THREE.SphereGeometry(1, 12, 8)), bikeSaddleMat);
    saddle.scale.set(0.14, 0.042, 0.085);
    saddle.position.set(-0.265, 0.905, 0);
    saddle.castShadow = true; saddle.receiveShadow = true;
    bike.add(saddle);

    // チェーンリング
    const chainring = new THREE.Mesh(makeGeo(new THREE.CylinderGeometry(0.086, 0.086, 0.006, 20)), bikeDarkMat);
    chainring.rotation.x = Math.PI / 2;
    chainring.position.set(-0.10, 0.30, 0.06);
    chainring.castShadow = true; bike.add(chainring);

    // ペダル・スタンドの足
    const bikeBoxGeo = makeGeo(new THREE.BoxGeometry(1, 1, 1));
    addInstanced(bike, bikeBoxGeo, bikeDarkMat, [
      trs(0.05, 0.185, 0.085, 0, 0, 0, 0.095, 0.022, 0.06),
      trs(-0.25, 0.415, -0.085, 0, 0, 0, 0.095, 0.022, 0.06),
      trs(-0.505, 0.018, 0.175, 0, 0.3, 0, 0.06, 0.014, 0.04),
    ]);

    // 後カゴ（格子テクスチャ 5 面）
    const gridPlane = makeGeo(new THREE.PlaneGeometry(1, 1));
    addInstanced(bike, gridPlane, bikeBasketMat, [
      trs(-0.46, 0.93, 0, 0, Math.PI / 2, 0, 0.34, 0.24, 1),
      trs(-0.76, 0.93, 0, 0, -Math.PI / 2, 0, 0.34, 0.24, 1),
      trs(-0.61, 0.93, 0.17, 0, 0, 0, 0.30, 0.24, 1),
      trs(-0.61, 0.93, -0.17, 0, Math.PI, 0, 0.30, 0.24, 1),
      trs(-0.61, 0.81, 0, -Math.PI / 2, 0, 0, 0.30, 0.34, 1),
    ], { cast: false });

    // リフレクター
    const reflector = new THREE.Mesh(makeGeo(new THREE.BoxGeometry(0.014, 0.05, 0.04)), M.emissiveRed);
    reflector.position.set(-0.876, 0.47, 0);
    reflector.rotation.z = -0.35;
    reflector.castShadow = false;
    bike.add(reflector);

    // 接地影
    const bs = roadPoint(11.55, -1.9, 0.012);
    addShadow(bs.x, bs.z, 0.66, 2.1, 0, 0.55, 0.012);
  }

  // ============================================================================
  // カーブミラー（右 z=-20）と「30」標識（左 z=18）
  // ============================================================================
  {
    const z = -20.0, side = 1, lat = 1.98;
    const g = new THREE.Group();
    const base = roadPoint(z, side * lat, 0);
    g.position.copy(base);
    g.rotation.y = yawTowardCamera(z);
    // オレンジのポール
    g.add(cyl(0.038, 0.045, 2.4, orangeMat, { radialSegments: 12, y: 1.2, tile: 0.5 }));
    g.add(cyl(0.10, 0.115, 0.15, concreteMat, { radialSegments: 12, y: 0.075 }));
    g.add(cyl(0.048, 0.042, 0.055, orangeMat, { radialSegments: 12, y: 2.42 }));
    // ステー
    g.add(box(0.06, 0.08, 0.14, mirrorBackMat, { y: 2.28, z: 0.06, tile: 0 }));
    // 鏡ユニット（やや下向き）
    const head = new THREE.Group();
    head.position.set(0, 2.28, 0.12);
    head.rotation.x = 0.14;
    g.add(head);
    const cap = new THREE.SphereGeometry(1.25, 28, 10, 0, TAU, 0, 0.225);
    cap.rotateX(Math.PI / 2);
    const mirrorMesh = new THREE.Mesh(cap, mirrorMat);
    mirrorMesh.position.z = 0.10 - 1.25 * Math.cos(0.225);
    mirrorMesh.castShadow = false; mirrorMesh.receiveShadow = false;
    head.add(mirrorMesh);
    const frame = new THREE.Mesh(new THREE.TorusGeometry(0.288, 0.026, 8, 36), orangeMat);
    frame.position.z = 0.105;
    head.add(frame);
    const back = new THREE.Mesh(new THREE.CircleGeometry(0.292, 30), mirrorBackMat);
    back.position.z = 0.088; back.rotation.y = Math.PI;
    back.castShadow = false;
    head.add(back);
    // ひさし
    const hoodGeo = new THREE.CylinderGeometry(0.335, 0.335, 0.15, 22, 1, true, Math.PI * 0.38, Math.PI * 1.24);
    hoodGeo.rotateX(Math.PI / 2);
    const hood = new THREE.Mesh(hoodGeo, orangeDoubleMat);
    hood.position.z = 0.135;
    head.add(hood);
    addShadow(base.x, base.z, 0.75, 0.75, 0, 0.55);
    group.add(g);
  }
  {
    const z = 18.0, side = -1, lat = 1.95;
    const g = new THREE.Group();
    const base = roadPoint(z, side * lat, 0);
    g.position.copy(base);
    g.rotation.y = yawTowardCamera(z);
    g.add(cyl(0.03, 0.034, 2.2, signPoleMat, { radialSegments: 10, y: 1.1, tile: 0.4 }));
    g.add(cyl(0.095, 0.11, 0.14, concreteMat, { radialSegments: 12, y: 0.07 }));
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.30, 40), signFaceMat);
    face.position.set(0, 1.92, 0.042); face.castShadow = false; face.receiveShadow = true;
    g.add(face);
    const back = new THREE.Mesh(new THREE.CircleGeometry(0.30, 32), signPoleMat);
    back.position.set(0, 1.92, 0.036); back.rotation.y = Math.PI;
    g.add(back);
    g.add(box(0.11, 0.035, 0.035, signPoleMat, { y: 2.05, z: 0.014, tile: 0 }));
    g.add(box(0.11, 0.035, 0.035, signPoleMat, { y: 1.79, z: 0.014, tile: 0 }));
    g.add(box(0.05, 0.05, 0.05, signPoleMat, { y: 2.2, z: 0.0, tile: 0 }));
    group.add(g);
    addShadow(base.x, base.z, 0.72, 0.72, 0, 0.55);
  }

  // ============================================================================
  // 生活ディテール
  // ============================================================================

  // ---------- プロパンガスボンベ 2 本 + 固定チェーン（左 z≈-2.6） ----------
  {
    const bodyGeo = makeGeo(new THREE.LatheGeometry([
      [0.0, 0.0], [0.14, 0.0], [0.16, 0.02], [0.16, 0.74], [0.15, 0.80], [0.12, 0.88],
      [0.08, 0.93], [0.045, 0.955], [0.04, 0.97], [0.0, 0.97],
    ].map(([r, y]) => new THREE.Vector2(r, y)), 16));
    const poolGas = makePool(bodyGeo, gasMat);
    const g1 = roadPoint(-2.42, -2.12, 0), g2 = roadPoint(-2.82, -2.14, 0);
    poolAdd(poolGas, trs(g1.x, 0.0, g1.z, 0, 0.3, 0));
    poolAdd(poolGas, trs(g2.x, 0.0, g2.z, 0, -0.2, 0));
    for (const gp of [g1, g2]) {
      // 台座リング・首・バルブ
      batchAdd(bGasAcc, new THREE.CylinderGeometry(0.165, 0.17, 0.05, 16, 1), trs(gp.x, 0.03, gp.z));
      batchAdd(bGasAcc, new THREE.CylinderGeometry(0.058, 0.062, 0.085, 12, 1), trs(gp.x, 1.0, gp.z));
      batchAdd(bGasAcc, new THREE.CylinderGeometry(0.02, 0.02, 0.06, 8, 1), trs(gp.x, 1.06, gp.z - 0.01));
      addShadow(gp.x, gp.z, 0.52, 0.52, 0, 0.55, 0.012);
    }
    // 調整器（片方だけ）
    batchAdd(bGasAcc, new THREE.BoxGeometry(0.09, 0.06, 0.06), trs(g1.x, 1.04, g1.z + 0.075));
    batchAdd(bGasAcc, new THREE.CylinderGeometry(0.035, 0.035, 0.04, 10, 1), trs(g1.x, 1.05, g1.z + 0.11, Math.PI / 2, 0, 0));
    // 固定チェーン（壁のフックからボンベ前面へ）
    const chainPts = [
      roadPoint(-2.12, -2.26, 0.74),
      roadPoint(-2.30, -1.99, 0.80),
      roadPoint(-2.62, -1.93, 0.84),
      roadPoint(-2.94, -1.99, 0.80),
      roadPoint(-3.10, -2.26, 0.74),
    ];
    batchAdd(bChain, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(chainPts), 16, 0.013, 6, false), null);
    batchAdd(bChain, new THREE.BoxGeometry(0.05, 0.07, 0.05), trs(chainPts[0].x, chainPts[0].y, chainPts[0].z));
    batchAdd(bChain, new THREE.BoxGeometry(0.05, 0.07, 0.05), trs(chainPts[4].x, chainPts[4].y, chainPts[4].z));
  }

  // ---------- ビールケース / プラ箱 ----------
  {
    const crateGeo = makeGeo(new THREE.BoxGeometry(1, 1, 1));
    const poolCrate = makePool(crateGeo, crateMat);
    const crates = [
      [6.08, 2.07, 0.15, 0.03, 0xd9a52b],
      [6.56, 2.09, 0.15, -0.06, 0x2b5ea6],
      [6.10, 2.07, 0.45, 0.14, 0xd9a52b],
      [-6.2, -2.08, 0.15, 0.2, 0x2b5ea6],
    ];
    for (const [z, lat, y, yj, col] of crates) {
      const c = roadPoint(z, lat, y);
      poolAdd(poolCrate, trs(c.x, y, c.z, 0, frameYaw(z) + yj, 0, 0.36, 0.30, 0.44), col);
    }
    const s1 = roadPoint(6.3, 2.08, 0.01), s2 = roadPoint(-6.2, -2.08, 0.01);
    addShadow(s1.x, s1.z, 0.62, 1.05, 0, 0.55, 0.012);
    addShadow(s2.x, s2.z, 0.55, 0.62, 0, 0.5, 0.012);
  }

  // ---------- バケツ（左 z≈14.3） ----------
  {
    const c = roadPoint(14.3, -1.95, 0);
    const bucketMat = cloneMat(M.signBlue, 0x3e7fa8);
    bucketMat.roughness = 0.5;
    const bucketGeo = makeGeo(new THREE.LatheGeometry([
      [0.0, 0.0], [0.10, 0.0], [0.108, 0.015], [0.14, 0.26], [0.147, 0.265],
      [0.145, 0.28], [0.136, 0.28], [0.105, 0.025], [0.0, 0.025],
    ].map(([r, y]) => new THREE.Vector2(r, y)), 16));
    const b = new THREE.Mesh(bucketGeo, bucketMat);
    b.position.set(c.x, 0.012, c.z); b.rotation.y = 0.5;
    b.castShadow = true; b.receiveShadow = true;
    group.add(b);
    const handle = new THREE.Mesh(makeGeo(new THREE.TorusGeometry(0.142, 0.007, 5, 14, Math.PI)), cloneMat(M.metalDark));
    handle.position.set(c.x, 0.275, c.z);
    handle.rotation.set(0, 0.5, 1.05);
    group.add(handle);
    addShadow(c.x, c.z, 0.44, 0.44, 0, 0.55, 0.010);
  }

  // ---------- ホウキ（左 z≈17.2、壁に立てかけ） ----------
  {
    const a = roadPoint(17.2, -2.02, 0.02), b = roadPoint(17.32, -2.26, 1.22);
    batchAdd(bWood, unitCylGeo, tubeMatrix(a, b, 0.013));
    const dir = new THREE.Vector3().subVectors(a, b).normalize();
    const headC = a.clone().addScaledVector(dir, 0.13);
    headC.y = Math.max(headC.y, 0.09);
    const headGeo = new THREE.CylinderGeometry(0.05, 0.085, 0.28, 9, 1);
    const q = new THREE.Quaternion().setFromUnitVectors(AXIS_Y, dir.clone().negate());
    batchAdd(bStraw, headGeo, new THREE.Matrix4().compose(headC, q, V3(1, 1, 1)));
    batchAdd(bStraw, new THREE.CylinderGeometry(0.058, 0.058, 0.03, 9, 1),
      new THREE.Matrix4().compose(a.clone().addScaledVector(dir, 0.0), q, V3(1, 1, 1)));
    addShadow(a.x, a.z, 0.36, 0.36, 0, 0.45, 0.010);
  }

  // ---------- ホースリール（右 z≈1.3、壁掛け） ----------
  {
    const g = new THREE.Group();
    placeOnSide(g, 1.3, 1, 2.27, 0.76);
    const reelGreen = cloneMat(M.metalDark, 0x2c4a3c);
    reelGreen.roughness = 0.5; reelGreen.metalness = 0.35;
    // 背板（厚みを持たせて塀に密着させる）
    g.add(box(0.28, 0.36, 0.07, boxMat, { z: 0.0, tile: 0 }));
    // ドラムとフランジ
    const drum = new THREE.Mesh(makeGeo(new THREE.CylinderGeometry(0.145, 0.145, 0.14, 18)), reelGreen);
    drum.rotation.x = Math.PI / 2; drum.position.set(0, 0, 0.11);
    g.add(drum);
    addInstanced(g, makeGeo(new THREE.CylinderGeometry(0.172, 0.172, 0.018, 18)), reelGreen, [
      trs(0, 0, 0.045, Math.PI / 2, 0, 0),
      trs(0, 0, 0.185, Math.PI / 2, 0, 0),
    ]);
    // 巻かれたホース
    const hoseCoilMat = cloneMat(M.rubber, 0x1d2a24);
    addInstanced(g, makeGeo(new THREE.TorusGeometry(0.138, 0.017, 6, 22)), hoseCoilMat, [
      trs(0, 0, 0.08), trs(0, 0, 0.11), trs(0, 0, 0.14),
    ]);
    // クランク
    const crank = new THREE.Mesh(makeGeo(new THREE.CylinderGeometry(0.011, 0.011, 0.16, 6)), darkMetalMat);
    crank.position.set(0.075, -0.05, 0.215); crank.rotation.z = 0.5; g.add(crank);
    const knob = new THREE.Mesh(makeGeo(new THREE.CylinderGeometry(0.014, 0.014, 0.06, 8)), darkMetalMat);
    knob.position.set(0.15, -0.095, 0.235); knob.rotation.x = Math.PI / 2; g.add(knob);
    // 垂れ下がるホースの先
    const tail = new THREE.Mesh(makeGeo(new THREE.CylinderGeometry(0.013, 0.013, 0.55, 6)), hoseCoilMat);
    tail.position.set(0.15, -0.33, 0.12); tail.rotation.z = 0.12; g.add(tail);
    group.add(g);
  }

  // ---------- ゴミ袋（黒 / 半透明） ----------
  {
    const bagGeoBase = new THREE.SphereGeometry(0.5, 12, 9);
    const displace = (geo, seed) => {
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const k = 1 + 0.16 * Math.sin(x * 7.1 + seed) * Math.cos(z * 6.3 + seed * 1.7) + 0.08 * Math.sin(y * 9.0 + seed * 2.3);
        x *= k; z *= k;
        y = y < -0.34 ? -0.34 + (y + 0.34) * 0.15 : y;
        p.setXYZ(i, x, y, z);
      }
      p.needsUpdate = true;
      geo.computeVertexNormals();
      return geo;
    };
    const blackGeo = makeGeo(displace(bagGeoBase.clone(), 1.3));
    const whiteGeo = makeGeo(displace(bagGeoBase.clone(), 4.1));
    // 結び目（小さなコーン）を結合
    const knot = new THREE.ConeGeometry(0.075, 0.14, 6).toNonIndexed();
    knot.translate(0, 0.5, 0);
    const knot2 = knot.clone(); knot2.rotateZ(0.3); knot2.translate(0.02, 0.02, 0);
    const blackBagGeo = makeGeo(mergeGeos([blackGeo.toNonIndexed(), knot.clone(), knot2.clone()]));
    const whiteBagGeo = makeGeo(mergeGeos([whiteGeo.toNonIndexed(), knot.clone()]));
    const bagBlackMat = cloneMat(M.rubber, 0x15161a);
    bagBlackMat.roughness = 0.32; bagBlackMat.metalness = 0.1;
    const bagWhiteMat = cloneMat(M.plasticWhite, 0xe8ebea);
    bagWhiteMat.roughness = 0.42; bagWhiteMat.transparent = true; bagWhiteMat.opacity = 0.82; bagWhiteMat.needsUpdate = true;

    const poolBagBlack = makePool(blackBagGeo, bagBlackMat);
    const poolBagWhite = makePool(whiteBagGeo, bagWhiteMat);
    const bags = [
      [-11.55, 2.00, 0.34, 0.38, 0.36, 0.35, 0],
      [-11.92, 2.10, 0.30, 0.32, 0.32, 0.30, 1.2, 1],
      [-11.28, 2.12, 0.28, 0.30, 0.30, 0.32, 2.1, 0],
      [7.55, 2.08, 0.30, 0.34, 0.32, 0.32, 0.7, 0],
      [7.86, 2.12, 0.26, 0.28, 0.27, 0.28, 1.9, 1],
    ];
    for (const [z, lat, h, sx, sy, sz, yr, white] of bags) {
      const c = roadPoint(z, lat, 0);
      const m = trs(c.x, h * 0.5 + 0.02, c.z, 0, yr, 0, sx, sy, sz);
      if (white) poolAdd(poolBagWhite, m); else poolAdd(poolBagBlack, m);
      addShadow(c.x, c.z, sx * 1.45, sz * 1.45, 0, 0.6, 0.012);
    }
  }

  // ---------- 郵便受け（左 z=19.3 / 右 z=-4.6、壁掛け） ----------
  function buildMailbox(z, side, y) {
    const g = new THREE.Group();
    placeOnSide(g, z, side, 2.30, y);
    const bodyMat = cloneMat(M.mailboxSilver);
    // 壁との隙間を埋める取付台
    g.add(box(0.21, 0.20, 0.09, cloneMat(M.metalDark, 0x2a2d32), { z: 0.0, tile: 0 }));
    g.add(box(0.26, 0.17, 0.10, bodyMat, { z: 0.055, tile: 0.5 }));
    g.add(box(0.275, 0.022, 0.13, bodyMat, { y: 0.094, z: 0.058, rx: 0.18, tile: 0.5 }));
    g.add(box(0.18, 0.022, 0.014, darkMetalMat, { y: 0.012, z: 0.108, tile: 0 }));
    g.add(box(0.05, 0.07, 0.01, cloneMat(M.mailboxRed), { x: -0.094, y: 0.05, z: 0.108, tile: 0 }));
    g.add(box(0.28, 0.03, 0.05, darkMetalMat, { y: -0.10, z: 0.03, tile: 0 }));
    group.add(g);
  }
  buildMailbox(19.3, -1, 1.12);
  buildMailbox(-4.6, 1, 1.10);

  // ---------- 物干し竿の一部（右 z≈10.3） ----------
  {
    const z = 10.3, side = 1;
    const wallY = 4.12, wallLat = 2.34, endLat = 1.48, endY = 3.98;
    const a = roadPoint(z, side * wallLat, wallY), b = roadPoint(z, side * endLat, endY);
    batchAdd(bAlu, unitCylGeo, tubeMatrix(a, b, 0.017));
    // 壁側の受け金具
    const br = roadPoint(z, side * (wallLat - 0.02), wallY - 0.02);
    batchAdd(bDark, new THREE.BoxGeometry(0.05, 0.09, 0.12), trs(br.x, br.y, br.z, 0, frameYaw(z), 0));
    batchAdd(bDark, new THREE.BoxGeometry(0.05, 0.06, 0.30), trs(br.x, br.y + 0.05, br.z, 0, frameYaw(z), 0));
    batchAdd(bDark, new THREE.BoxGeometry(0.05, 0.05, 0.05), trs(a.x, a.y, a.z, 0, frameYaw(z), 0));
    // 竿に引っかけた布 2 枚（波打つ平面）
    const clothGeo = (() => {
      const g = new THREE.PlaneGeometry(0.34, 0.5, 4, 5);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i);
        p.setZ(i, 0.028 * Math.sin(x * 16 + y * 2.2) + 0.02 * Math.sin(y * 7.5));
      }
      p.needsUpdate = true;
      g.computeVertexNormals();
      return g;
    })();
    const mkCloth = (m, lat) => {
      const t = (wallLat - lat) / (wallLat - endLat);
      const py = lerp(wallY, endY, t);
      const c = new THREE.Mesh(clothGeo, leafDS(m));
      c.position.copy(roadPoint(z, side * lat, py - 0.26));
      c.rotation.y = frameYaw(z);
      c.castShadow = true;
      group.add(c);
    };
    mkCloth(M.clothWhite, 2.06);
    mkCloth(M.clothBlue, 1.74);
  }

  // ---------- 道路端の小石と落ち葉 ----------
  {
    const pebbleGeo = makeGeo(new THREE.IcosahedronGeometry(1, 0));
    const poolPebbleA = makePool(pebbleGeo, cloneMat(M.concrete, 0x8b887f), { cast: false });
    const poolPebbleB = makePool(pebbleGeo, cloneMat(M.stone, 0x6f6a60), { cast: false });
    for (let i = 0; i < 46; i++) {
      const z = rng.range(-45, 28);
      const side = rng.chance(0.5) ? 1 : -1;
      const lat = rng.range(1.62, 2.16);
      const c = roadPoint(z, side * lat, 0.012);
      const s = rng.range(0.016, 0.045);
      const m = trs(c.x, s * 0.4, c.z, rng.range(-0.3, 0.3), rng.range(0, TAU), rng.range(-0.3, 0.3),
        s * rng.range(0.9, 1.5), s * rng.range(0.5, 0.8), s);
      if (rng.chance(0.5)) poolAdd(poolPebbleA, m); else poolAdd(poolPebbleB, m);
    }
    // 落ち葉（丸葉ジオメトリを流用、茶・黄の 2 色）
    const leafA = cloneMat(M.woodBrown, 0x8f5f2c); leafA.side = THREE.DoubleSide; leafA.roughness = 0.85; leafA.needsUpdate = true;
    const leafB = cloneMat(M.woodBrown, 0xb98d3c); leafB.side = THREE.DoubleSide; leafB.roughness = 0.85; leafB.needsUpdate = true;
    const poolFallenA = makePool(ovalGeo, leafA, { cast: false });
    const poolFallenB = makePool(ovalGeo, leafB, { cast: false });
    for (let i = 0; i < 64; i++) {
      const z = rng.range(-44, 28);
      const side = rng.chance(0.5) ? 1 : -1;
      const lat = rng.range(1.36, 2.16);
      const c = roadPoint(z, side * lat, 0.014);
      const yaw = rng.range(0, TAU);
      const q = qY(yaw).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2 + rng.range(-0.14, 0.14), 0, 0)));
      const L = rng.range(0.05, 0.085);
      const m = new THREE.Matrix4().compose(V3(c.x, 0.014, c.z), q, V3(L * 0.75, L, L));
      if (rng.chance(0.5)) poolAdd(poolFallenA, m); else poolAdd(poolFallenB, m);
    }
  }

  // ============================================================================
  // バッチ・インスタンスを確定
  // ============================================================================
  for (const b of batches) {
    if (!b.geos.length) continue;
    const geo = mergeGeos(b.geos);
    const m = new THREE.Mesh(geo, b.mat);
    m.castShadow = b.opts.cast ?? true;
    m.receiveShadow = b.opts.receive ?? true;
    group.add(m);
    b.geos.length = 0;
  }
  for (const p of pools) {
    if (!p.m.length) continue;
    const im = new THREE.InstancedMesh(p.geo, p.mat, p.m.length);
    for (let i = 0; i < p.m.length; i++) im.setMatrixAt(i, p.m[i]);
    if (p.c) {
      for (let i = 0; i < p.c.length; i++) im.setColorAt(i, p.c[i]);
      im.instanceColor.needsUpdate = true;
    }
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = p.opts.cast ?? true;
    im.receiveShadow = p.opts.receive ?? true;
    im.frustumCulled = false;
    if (p.opts.renderOrder !== undefined) im.renderOrder = p.opts.renderOrder;
    group.add(im);
  }
  for (const g of sharedGeos) g.dispose();

  // ---------- 微細な揺らぎ（玄関灯の明滅・街灯光暈の呼吸） ----------
  function update(t) {
    if (entranceLight) {
      entranceLight.intensity = 11 + Math.sin(t * 8.7) * 0.45 + Math.sin(t * 21.3) * 0.22;
    }
    if (lampGlows.length > 0) {
      const s = lampGlows[0];
      s.sprite.material.opacity = s.base * (1 + Math.sin(t * 2.2) * 0.018);
    }
  }

  return { group, lights, update };
}
