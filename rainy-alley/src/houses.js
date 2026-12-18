// 路地両側の家屋群・塀・門柱・生活ディテール。
// ローカル規約: ファサードは +Z 向き、本体は -Z に奥行き。placeOnSide で配置する。
// 形状はマテリアル単位で 1 メッシュにベイクし、ドローコールを抑える。
import * as THREE from 'three';
import {
  box, plane, cyl, mesh, makeRng, placeOnSide, glowSprite,
} from './lib.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const PI = Math.PI;

// ============================================================
// Canvas アトラス（表札・番地プレート / 汚れデカール）
// ============================================================

const SURNAMES = [
  '山田', '佐藤', '鈴木', '田中', '高橋', '渡辺', '伊藤', '小林',
  '中村', '加藤', '吉田', '山本', '松本', '井上', '木村', '林',
  '清水', '山口', '森田', '池田', '橋本', '石川', '前田', '藤田',
];
const ADDRS = ['1-14', '2-8', '3-21', '1-5', '4-12', '2-17', '3-4', '5-9'];

function makePlateAtlas() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const x = c.getContext('2d');
  // 縦の表札: 8 列 × 3 行 (64 × 150)
  for (let r = 0; r < 3; r++) {
    for (let i = 0; i < 8; i++) {
      const cx = i * 64, cy = r * 150;
      if (r === 0) {
        x.fillStyle = '#e8e1d1'; x.fillRect(cx + 2, cy + 2, 60, 146);
        x.strokeStyle = '#8a7f6a'; x.lineWidth = 2; x.strokeRect(cx + 5, cy + 5, 54, 140);
        x.fillStyle = '#2a2620';
      } else if (r === 1) {
        x.fillStyle = '#1c3c76'; x.fillRect(cx + 2, cy + 2, 60, 146);
        x.strokeStyle = '#d6dbe4'; x.lineWidth = 2; x.strokeRect(cx + 5, cy + 5, 54, 140);
        x.fillStyle = '#eef1f6';
      } else {
        const g = x.createLinearGradient(cx, 0, cx + 64, 0);
        g.addColorStop(0, '#5d584e');
        g.addColorStop(0.45, '#8c8475');
        g.addColorStop(0.62, '#6c655a');
        g.addColorStop(1, '#4d4941');
        x.fillStyle = g; x.fillRect(cx + 2, cy + 2, 60, 146);
        x.strokeStyle = '#3a352d'; x.lineWidth = 2; x.strokeRect(cx + 5, cy + 5, 54, 140);
        x.fillStyle = '#1d1914';
      }
      const name = SURNAMES[(r * 8 + i) % SURNAMES.length];
      x.font = 'bold 33px "Hiragino Mincho ProN","Yu Mincho",serif';
      x.textAlign = 'center'; x.textBaseline = 'middle';
      const chars = name.split('');
      chars.forEach((ch, k) => x.fillText(ch, cx + 32, cy + 46 + k * 42));
      x.font = '11px "Hiragino Sans",sans-serif';
      x.fillText(ADDRS[(i + r) % ADDRS.length].replace('-', '・'), cx + 32, cy + 133);
    }
  }
  // 横の番地プレート: 4 列 (128 × 62) y=450..512
  for (let i = 0; i < 4; i++) {
    const cx = i * 128, cy = 450;
    if (i < 2) {
      x.fillStyle = '#173a74'; x.fillRect(cx + 2, cy + 2, 124, 58);
      x.strokeStyle = '#dfe4ec'; x.lineWidth = 2; x.strokeRect(cx + 4, cy + 4, 120, 54);
      x.fillStyle = '#eef2f8';
    } else if (i === 2) {
      x.fillStyle = '#efe8d8'; x.fillRect(cx + 2, cy + 2, 124, 58);
      x.strokeStyle = '#8f8674'; x.lineWidth = 2; x.strokeRect(cx + 4, cy + 4, 120, 54);
      x.fillStyle = '#2c2820';
    } else {
      x.fillStyle = '#6f6a5e'; x.fillRect(cx + 2, cy + 2, 124, 58);
      x.strokeStyle = '#38342c'; x.lineWidth = 2; x.strokeRect(cx + 4, cy + 4, 120, 54);
      x.fillStyle = '#1c1813';
    }
    x.font = i < 2 ? 'bold 30px "Hiragino Sans",sans-serif' : 'bold 26px "Hiragino Mincho ProN",serif';
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(i < 2 ? ADDRS[i + 2] : (i === 2 ? '雨宮 邸' : '月見荘'), cx + 64, cy + 32);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// 汚れデカール: 4 列 × 2 行 (128 × 256)
// 0-3: 雨だれ / 4-5: 苔・湿気 / 6-7: 錆・土汚れ
function makeDecalAtlas() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const x = c.getContext('2d');
  const rng = makeRng(9917);
  const cell = (i, fn) => {
    const cx = (i % 4) * 128, cy = Math.floor(i / 4) * 256;
    x.save(); x.translate(cx, cy);
    x.beginPath(); x.rect(0, 0, 128, 256); x.clip();
    fn(x, cx, cy);
    x.restore();
  };
  for (let i = 0; i < 4; i++) {
    cell(i, (ctx) => {
      // 縦の雨だれ筋
      const n = 5 + Math.floor(rng() * 5);
      for (let k = 0; k < n; k++) {
        const sx = 8 + rng() * 112, sw = 2 + rng() * 9, len = 110 + rng() * 145;
        const g = ctx.createLinearGradient(0, 0, 0, len);
        const a = 0.22 + rng() * 0.3;
        g.addColorStop(0, `rgba(34,30,24,${a})`);
        g.addColorStop(0.55, `rgba(40,36,30,${a * 0.55})`);
        g.addColorStop(1, 'rgba(40,36,30,0)');
        ctx.fillStyle = g;
        ctx.fillRect(sx, 0, sw, len);
      }
    });
  }
  for (let i = 4; i < 6; i++) {
    cell(i, (ctx) => {
      // 苔・湿気のまだら
      for (let k = 0; k < 14; k++) {
        const px = 16 + rng() * 96, py = 90 + rng() * 150, r = 14 + rng() * 30;
        const g = ctx.createRadialGradient(px, py, 0, px, py, r);
        const a = 0.18 + rng() * 0.3;
        g.addColorStop(0, `rgba(52,66,36,${a})`);
        g.addColorStop(0.6, `rgba(44,56,34,${a * 0.6})`);
        g.addColorStop(1, 'rgba(40,52,30,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(px, py, r, 0, PI * 2); ctx.fill();
      }
    });
  }
  for (let i = 6; i < 8; i++) {
    cell(i, (ctx) => {
      const n = 4 + Math.floor(rng() * 4);
      for (let k = 0; k < n; k++) {
        const sx = 10 + rng() * 104, sw = 4 + rng() * 12, len = 120 + rng() * 130;
        const g = ctx.createLinearGradient(0, 0, 0, len);
        const a = 0.2 + rng() * 0.26;
        g.addColorStop(0, `rgba(84,58,34,${a})`);
        g.addColorStop(0.6, `rgba(72,52,34,${a * 0.5})`);
        g.addColorStop(1, 'rgba(60,46,32,0)');
        ctx.fillStyle = g;
        ctx.fillRect(sx, 0, sw, len);
      }
    });
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const plateCellV = (r, i) => [i * 64 / 512, 1 - (r * 150 + 150) / 512, (i + 1) * 64 / 512, 1 - (r * 150) / 512];
const plateCellH = (i) => [i * 128 / 512, 0, (i + 1) * 128 / 512, 62 / 512];

// ============================================================
// ジオメトリ・ベイク
// ============================================================

function polyMesh(pts, uvs, mat, opts = {}) {
  const pos = [], nor = [], uv = [];
  const a = V3(...pts[0]), b = V3(...pts[1]), c = V3(...pts[2]);
  const n = V3().subVectors(b, a).cross(V3().subVectors(c, a)).normalize();
  for (let i = 1; i < pts.length - 1; i++) {
    for (const k of [0, i, i + 1]) {
      pos.push(pts[k][0], pts[k][1], pts[k][2]);
      nor.push(n.x, n.y, n.z);
      uv.push(uvs[k][0], uvs[k][1]);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return mesh(geo, mat, opts);
}

class GeoBatch {
  constructor() { this.buckets = new Map(); }
  add(geo, mat, cast, receive, renderOrder = 0) {
    const pos = geo.attributes.position.array;
    const nor = geo.attributes.normal.array;
    const uvA = geo.attributes.uv;
    const key = mat.uuid + '|' + (cast ? 1 : 0) + (receive ? 1 : 0) + '|' + renderOrder;
    let b = this.buckets.get(key);
    if (!b) { b = { mat, cast, receive, renderOrder, pos: [], nor: [], uv: [] }; this.buckets.set(key, b); }
    const bp = b.pos, bn = b.nor, bu = b.uv;
    for (let i = 0; i < pos.length; i++) bp.push(pos[i]);
    for (let i = 0; i < nor.length; i++) bn.push(nor[i]);
    if (uvA) {
      const u = uvA.array;
      for (let i = 0; i < u.length; i++) bu.push(u[i]);
    } else {
      for (let i = 0; i < pos.length / 3 * 2; i++) bu.push(0);
    }
    geo.dispose();
  }
  build(group) {
    for (const b of this.buckets.values()) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      const m = new THREE.Mesh(g, b.mat);
      m.castShadow = b.cast;
      m.receiveShadow = b.receive;
      m.renderOrder = b.renderOrder;
      m.name = 'houses-baked';
      group.add(m);
    }
  }
}

// 一時グループ（ローカル座標）をワールドへ焼き込む。sway 付きの布は個別メッシュとして残す。
function bakeGroup(g, ctx) {
  g.updateMatrixWorld(true);
  const meshes = [];
  g.traverse((o) => { if (o.isMesh) meshes.push(o); });
  // スプライト登録
  for (const gl of g.userData.glows || []) {
    const p = g.localToWorld(V3(gl.x, gl.y, gl.z));
    const sp = glowSprite(gl.color ?? 0xffb066, gl.size ?? 0.9, gl.intensity ?? 1.4);
    sp.position.copy(p);
    ctx.group.add(sp);
  }
  for (const pl of g.userData.lights || []) {
    const p = g.localToWorld(V3(pl.x, pl.y, pl.z));
    const L = new THREE.PointLight(0xffb066, pl.intensity, pl.dist, 2);
    L.position.copy(p);
    L.castShadow = false;
    ctx.group.add(L);
    ctx.lights.push(L);
  }
  for (const o of meshes) {
    if (o.userData.sway) {
      const pos = V3(), quat = new THREE.Quaternion(), scl = V3();
      o.matrixWorld.decompose(pos, quat, scl);
      const m = new THREE.Mesh(o.geometry, o.material);
      m.position.copy(pos); m.quaternion.copy(quat); m.scale.copy(scl);
      m.castShadow = true; m.receiveShadow = true;
      ctx.group.add(m);
      ctx.sways.push({
        mesh: m, baseQ: quat.clone(),
        phase: ctx.rng() * PI * 2,
        amp: o.userData.sway.amp ?? 0.06,
        speed: o.userData.sway.speed ?? 1.4,
      });
      continue;
    }
    const g0 = o.geometry;
    const geo = g0.index ? g0.toNonIndexed() : g0.clone();
    geo.applyMatrix4(o.matrixWorld);
    ctx.batch.add(geo, o.material, o.castShadow, o.receiveShadow, o.renderOrder);
    g0.dispose();
  }
}

// ============================================================
// 小物ビルダー（すべてローカル座標）
// ============================================================

function addGlow(g, x, y, z, size = 0.9, intensity = 1.4, color = 0xffb066) {
  (g.userData.glows ||= []).push({ x, y, z, size, intensity, color });
}
function addPointLight(g, x, y, z, intensity, dist) {
  (g.userData.lights ||= []).push({ x, y, z, intensity, dist });
}
function addPlate(g, ctx, x, y, z, w, h, cell) {
  const geo = new THREE.PlaneGeometry(w, h);
  const uv = geo.attributes.uv;
  const [u0, v0, u1, v1] = cell;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  }
  g.add(mesh(geo, ctx.plateMat, { x, y, z, cast: false, receive: true }));
}
function addDecal(g, ctx, x, y, z, w, h, cell, rx = 0, ry = 0, rz = 0, quat = null) {
  const geo = new THREE.PlaneGeometry(w, h);
  const uv = geo.attributes.uv;
  const col = cell % 4, row = Math.floor(cell / 4);
  const u0 = col / 4, u1 = (col + 1) / 4;
  const v0 = 1 - (row + 1) / 2, v1 = 1 - row / 2;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  }
  const m = mesh(geo, ctx.decalMat, { x, y, z, rx, ry, rz, cast: false, receive: true, renderOrder: 2 });
  if (quat) m.quaternion.copy(quat);
  g.add(m);
}

function addPipeBetween(g, a, b, r, mat) {
  const va = V3(...a), vb = V3(...b);
  const dir = V3().subVectors(vb, va);
  const len = dir.length();
  dir.normalize();
  const m = cyl(r, r, len, mat, { radialSegments: 6, cast: false });
  m.position.copy(va).add(vb).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(V3(0, 1, 0), dir);
  g.add(m);
}

// 壁面沿いの縦雨どい（路地側へはみ出さないようファサード面に沿わせる）
function addDownspoutAt(g, ctx, x, z, yTop, yBot = 0.05, mat) {
  const m = mat || ctx.M.metalGalvanized;
  g.add(cyl(0.036, 0.036, yTop - yBot, m, { x, y: (yTop + yBot) / 2, z, radialSegments: 6, cast: false }));
  for (const yy of [yBot + 0.55, yTop - 0.8]) {
    if (yy > yBot + 0.1 && yy < yTop - 0.1) {
      g.add(cyl(0.05, 0.05, 0.065, m, { x, y: yy, z, radialSegments: 6, cast: false }));
    }
  }
  for (const yy of [yTop - 0.3, (yTop + yBot) / 2]) {
    g.add(box(0.05, 0.035, 0.075, ctx.M.metalDark, { x, y: yy, z: z - 0.035, cast: false }));
  }
}

// --- 窓 ---
function addWindow(g, ctx, L, c, zo = 0) {
  const { M } = ctx;
  const w = c.w, h = c.h, y = c.y;
  const frameMat = c.frame === 'wood' ? M.woodDark : (c.frame === 'dark' ? M.metalDark : M.aluminum);
  const style = c.style || 'slide';
  const isSweep = style === 'sweep';
  const panels = isSweep ? (w > 1.95 ? 4 : 2) : 2;
  const ft = 0.06, fd = 0.085;
  const zf = zo + 0.04;
  g.add(box(w, ft, fd, frameMat, { x: L, y: y + h / 2 - ft / 2, z: zf, cast: false }));
  g.add(box(w, ft, fd, frameMat, { x: L, y: y - h / 2 + ft / 2, z: zf, cast: false }));
  g.add(box(ft, h, fd, frameMat, { x: L - w / 2 + ft / 2, y, z: zf, cast: false }));
  g.add(box(ft, h, fd, frameMat, { x: L + w / 2 - ft / 2, y, z: zf, cast: false }));
  const innerW = w - ft * 2, innerH = h - ft * 2;
  for (let i = 1; i < panels; i++) {
    const px = L - innerW / 2 + innerW * i / panels;
    const bw = (panels > 2 || isSweep) ? 0.075 : 0.05;
    g.add(box(bw, h - ft * 1.4, 0.06, frameMat, { x: px, y, z: zo + 0.045, cast: false }));
  }
  const gz = zo + 0.018;
  const litMats = [null, M.windowLitDim, M.windowLitWarm, M.windowLitAmber, M.windowLitCool];
  const gw = innerW - 0.02, gh = innerH - 0.02;
  if (c.lit) {
    const gm = litMats[c.lit] || M.windowLitWarm;
    g.add(plane(gw, gh, gm, { x: L, y, z: gz, cast: false, receive: false }));
    const ct = c.curtain || 'curtain';
    if (ct === 'curtain') {
      const pw = innerW * 0.34;
      g.add(plane(pw, innerH - 0.04, M.curtain, { x: L - innerW / 2 + pw / 2 + 0.01, y, z: gz + 0.012, cast: false, receive: false }));
      g.add(plane(pw, innerH - 0.04, M.curtain, { x: L + innerW / 2 - pw / 2 - 0.01, y, z: gz + 0.012, cast: false, receive: false }));
      g.add(box(innerW, 0.045, 0.03, frameMat, { x: L, y: y + innerH / 2 - 0.02, z: gz + 0.03, cast: false }));
    } else if (ct === 'shoji') {
      const nv = Math.max(3, Math.round(innerW / 0.28));
      const nh = Math.max(2, Math.round(innerH / 0.34));
      for (let i = 1; i < nv; i++) {
        const px = L - innerW / 2 + innerW * i / nv;
        g.add(box(0.022, innerH - 0.02, 0.022, M.woodDark, { x: px, y, z: gz + 0.022, cast: false, receive: false }));
      }
      for (let j = 1; j < nh; j++) {
        const py = y - innerH / 2 + innerH * j / nh;
        g.add(box(innerW - 0.02, 0.022, 0.022, M.woodDark, { x: L, y: py, z: gz + 0.022, cast: false, receive: false }));
      }
      if (isSweep) {
        for (let i = 0; i <= panels; i++) {
          const px = Math.max(L - innerW / 2 + 0.022, Math.min(L + innerW / 2 - 0.022, L - innerW / 2 + innerW * i / panels));
          g.add(box(0.045, innerH, 0.035, M.woodDark, { x: px, y, z: gz + 0.03, cast: false, receive: false }));
        }
      }
    } else if (ct === 'lace') {
      g.add(plane(gw, gh, M.curtain, { x: L, y, z: gz + 0.012, cast: false, receive: false }));
      const pw = innerW * 0.2;
      g.add(plane(pw, innerH - 0.04, M.curtain, { x: L - innerW / 2 + pw / 2 + 0.01, y, z: gz + 0.024, cast: false, receive: false }));
      g.add(plane(pw, innerH - 0.04, M.curtain, { x: L + innerW / 2 - pw / 2 - 0.01, y, z: gz + 0.024, cast: false, receive: false }));
    }
  } else {
    const gm = c.glass === 'blue' ? M.glassBlue : M.glassDark;
    g.add(plane(gw, gh, gm, { x: L, y, z: gz, cast: false, receive: false }));
    // 暗い窓にもサッシの見切りを入れる
    g.add(box(innerW * 0.55, 0.012, 0.012, frameMat, { x: L, y: y + innerH * 0.18, z: gz + 0.01, cast: false, receive: false }));
  }
  // 窓台
  g.add(box(w + 0.12, 0.045, 0.11, frameMat, { x: L, y: y - h / 2 - 0.02, z: zo + 0.055, cast: false }));
  // 面格子
  if (c.grille) {
    const gz2 = zo + 0.095;
    const nb = Math.max(3, Math.round(w / 0.17));
    for (let i = 0; i <= nb; i++) {
      const px = L - w / 2 + 0.04 + (w - 0.08) * i / nb;
      g.add(box(0.018, h - 0.04, 0.022, M.metalDark, { x: px, y, z: gz2, cast: false }));
    }
    g.add(box(w - 0.02, 0.022, 0.024, M.metalDark, { x: L, y: y + h / 2 - 0.13, z: gz2 + 0.012, cast: false }));
    g.add(box(w - 0.02, 0.022, 0.024, M.metalDark, { x: L, y: y - h / 2 + 0.15, z: gz2 + 0.012, cast: false }));
  }
  // 木格子
  if (c.lattice) {
    const lz = zo + 0.105;
    const nb = Math.max(4, Math.round(w / 0.14));
    for (let i = 0; i <= nb; i++) {
      const px = L - w / 2 + 0.05 + (w - 0.10) * i / nb;
      g.add(box(0.028, h + 0.05, 0.04, M.woodDark, { x: px, y, z: lz }));
    }
    g.add(box(w + 0.09, 0.06, 0.065, M.woodDark, { x: L, y: y + h / 2 + 0.01, z: lz + 0.005 }));
    g.add(box(w + 0.09, 0.06, 0.065, M.woodDark, { x: L, y: y - h / 2 - 0.01, z: lz + 0.005 }));
  }
}

// --- 玄関ドア ---
function addDoor(g, ctx, L, c) {
  const { M } = ctx;
  const style = c.style || 'wood';
  const dw = c.w || (style === 'sliding' ? 1.66 : 0.94);
  const bot = 0.15, dh = 1.98, top = bot + dh;
  const fMat = style === 'iron' ? M.metalDark : M.woodDark;
  // 枠
  g.add(box(0.075, 2.09, 0.10, fMat, { x: L - dw / 2 - 0.04, y: bot + 1.045, z: 0.045 }));
  g.add(box(0.075, 2.09, 0.10, fMat, { x: L + dw / 2 + 0.04, y: bot + 1.045, z: 0.045 }));
  g.add(box(dw + 0.17, 0.08, 0.11, fMat, { x: L, y: top + 0.04, z: 0.045 }));
  // 敷居
  g.add(box(dw + 0.14, 0.07, 0.14, M.concreteDark, { x: L, y: 0.115, z: 0.06 }));
  if (style === 'wood') {
    const dm = M[c.mat || 'woodBrown'];
    g.add(box(dw, dh - 0.02, 0.055, dm, { x: L, y: bot + dh / 2, z: 0.045, tile: 1 }));
    for (const sx of [-1, 1]) {
      g.add(box(0.014, dh - 0.16, 0.014, M.woodDark, { x: L + sx * dw * 0.19, y: bot + dh / 2, z: 0.076, cast: false }));
    }
    g.add(box(dw - 0.04, 0.06, 0.016, M.woodDark, { x: L, y: bot + 0.42, z: 0.076, cast: false }));
    g.add(box(dw - 0.04, 0.06, 0.016, M.woodDark, { x: L, y: top - 0.42, z: 0.076, cast: false }));
    g.add(box(dw, 0.16, 0.06, M.woodDark, { x: L, y: bot + 0.1, z: 0.048, cast: false }));
    g.add(box(0.028, 0.2, 0.04, M.chrome, { x: L + dw / 2 - 0.15, y: bot + 0.86, z: 0.09, cast: false }));
    g.add(box(0.05, 0.26, 0.012, M.metalDark, { x: L + dw / 2 - 0.15, y: bot + 0.86, z: 0.075, cast: false }));
    if (c.slot) {
      g.add(box(0.26, 0.055, 0.02, M.metalGalvanized, { x: L, y: 1.42, z: 0.078, cast: false }));
      g.add(box(0.2, 0.018, 0.012, M.metalDark, { x: L, y: 1.42, z: 0.09, cast: false }));
    }
  } else if (style === 'iron') {
    g.add(box(dw, dh - 0.02, 0.05, M.metalDark, { x: L, y: bot + dh / 2, z: 0.045, tile: 1 }));
    for (let i = 0; i < 4; i++) {
      g.add(box(dw - 0.08, 0.034, 0.024, M.metalGalvanized, { x: L, y: bot + 0.36 + i * 0.42, z: 0.077, cast: false }));
    }
    g.add(box(0.028, 0.2, 0.04, M.chrome, { x: L + dw / 2 - 0.15, y: bot + 0.86, z: 0.09, cast: false }));
    g.add(box(0.2, 0.055, 0.02, M.metalGalvanized, { x: L, y: 1.42, z: 0.075, cast: false }));
  } else {
    // 引き戸（木枠 + ガラス + 格子）
    const pw = dw / 2 + 0.03;
    for (const [k, px, pz] of [[0, L - dw / 4, 0.035], [1, L + dw / 4, 0.08]]) {
      const pm = k === 0 ? (M[c.mat || 'woodBrown']) : M.woodDark;
      g.add(box(pw, dh - 0.02, 0.045, pm, { x: px, y: bot + dh / 2, z: pz, tile: 1 }));
      const gLit = c.slitLit && k === 1 ? [null, M.windowLitDim, M.windowLitWarm, M.windowLitAmber, M.windowLitCool][c.slitLit] : M.glassDark;
      g.add(plane(pw - 0.18, 0.62, gLit, { x: px, y: top - 0.45, z: pz + 0.024, cast: false, receive: false }));
      for (let i = 1; i < 4; i++) {
        g.add(box(0.02, 0.62, 0.022, M.woodDark, { x: px - (pw - 0.18) / 2 + (pw - 0.18) * i / 4, y: top - 0.45, z: pz + 0.036, cast: false }));
      }
      g.add(box(0.025, 0.2, 0.035, M.metalDark, { x: px + (k === 0 ? pw / 2 - 0.07 : -pw / 2 + 0.07), y: bot + 0.95, z: pz + 0.04, cast: false }));
    }
  }
  // ステップ
  if (c.step !== false) {
    const sw = dw + 0.22;
    g.add(box(sw, 0.15, 0.24, M.concrete, { x: L, y: 0.075, z: 0.12 }));
    g.add(box(sw - 0.06, 0.022, 0.2, M.concreteDark, { x: L, y: 0.156, z: 0.12, cast: false }));
  }
  // 庇
  if (c.canopy) addCanopy(g, ctx, L, dw + 0.62, { mat: c.canopyMat || 'roofTile' });
  // ポーチ灯
  if (c.light !== false) {
    const ls = c.lampSide ?? -1;
    const lx = L + ls * (dw / 2 + 0.3);
    const ly = 2.12, lz = 0.08;
    g.add(box(0.05, 0.05, 0.12, M.metalDark, { x: lx, y: ly + 0.13, z: lz + 0.04, cast: false }));
    g.add(box(0.16, 0.03, 0.17, M.metalDark, { x: lx, y: ly + 0.095, z: lz + 0.08, cast: false }));
    g.add(box(0.095, 0.14, 0.095, M.emissiveWarm, { x: lx, y: ly, z: lz + 0.08, cast: false }));
    g.add(box(0.12, 0.022, 0.12, M.metalDark, { x: lx, y: ly - 0.082, z: lz + 0.08, cast: false }));
    addGlow(g, lx, ly, lz + 0.15, 0.9, 1.5);
  }
  // 暖簾
  if (c.noren) {
    const nz = 0.16, ny = 2.16;
    g.add(cyl(0.016, 0.016, dw + 0.1, M.woodDark, { x: L, y: ny, z: nz, rz: PI / 2, radialSegments: 5, cast: false }));
    const pairs = [[-0.5, 'clothBlue'], [0, 'clothWhite'], [0.5, 'clothBlue']];
    for (const [f, mat] of pairs) {
      const sw = dw / 3 - 0.05;
      const m = box(sw, 0.56, 0.014, M[mat], { tile: 1 });
      m.geometry.translate(0, -0.28, 0);
      m.position.set(L + f * (dw / 3), ny - 0.015, nz);
      m.userData.sway = { amp: 0.05, speed: 1.7 };
      g.add(m);
    }
  }
}

// --- 1階庇・玄関庇 ---
function addHisashi(g, ctx, x0, x1, opt = {}) {
  const { M } = ctx;
  const mat = M[opt.mat || 'roofTile'];
  const depth = opt.depth ?? 0.62;
  const yTop = opt.yTop ?? 2.92;
  const pitch = opt.pitch ?? 0.5;
  const yE = yTop - depth * pitch;
  const th = Math.atan(pitch), cs = Math.cos(th), sn = Math.sin(th);
  const cx = (x0 + x1) / 2, width = Math.abs(x1 - x0);
  const Ls = depth / cs;
  const yMid = (yTop + yE) / 2, zMid = depth / 2;
  g.add(box(width, 0.06, Ls, mat, { x: cx, y: yMid - cs * 0.03, z: zMid - sn * 0.03, rx: th, tile: 1 }));
  // 化粧板
  g.add(box(width + 0.02, 0.075, 0.05, M.woodDark, { x: cx, y: yE - 0.05, z: depth + 0.02 }));
  // 腕木
  const nb = Math.max(2, Math.round(width / 1.5));
  for (let i = 0; i <= nb; i++) {
    const bx = x0 + 0.12 + (width - 0.24) * i / nb;
    g.add(box(0.06, 0.07, depth - 0.06, M.woodDark, { x: bx, y: yE + 0.09, z: depth / 2 - 0.03, rx: th * 0.9, cast: false }));
  }
  // 軒先の瓦
  if (opt.tiles !== false) {
    const nT = Math.max(3, Math.round((width - 0.2) / 0.29));
    const rxT = th + PI / 2;
    for (let i = 0; i <= nT; i++) {
      const x = x0 + 0.1 + (width - 0.2) * i / nT;
      g.add(cyl(0.056, 0.056, 0.075, mat, { x, y: yE - sn * 0.012, z: depth + cs * 0.012, rx: rxT, radialSegments: 6, cast: false }));
    }
  }
  // 雨樋
  g.add(cyl(0.045, 0.045, width + 0.04, M.metalGalvanized, { x: cx, y: yE - 0.07, z: depth + 0.065, rz: PI / 2, radialSegments: 6, openEnded: true, cast: false }));
}
function addCanopy(g, ctx, L, width, opt = {}) {
  addHisashi(g, ctx, L - width / 2, L + width / 2, { ...opt, depth: opt.depth ?? 0.58, yTop: opt.yTop ?? 2.9, pitch: 0.52 });
}

// --- 物干し・布（sway 付き） ---
function addSwayCloth(g, ctx, o) {
  const m = box(o.w, o.h, o.thick ?? 0.012, o.mat, { tile: 1, cast: true, receive: true });
  m.geometry.translate(0, -o.h / 2, 0);
  m.position.set(o.x, o.topY, o.topZ);
  if (o.rz) m.rotation.z = o.rz;
  m.userData.sway = { amp: o.amp ?? 0.06, speed: o.speed ?? 1.4 };
  g.add(m);
}

// --- バルコニー（2F 壁を奥へ入れた庇付きバルコニー） ---
function addBalcony(g, ctx, cfg, lx, x0, x1, bd, h2, y2c, wall2Mat) {
  const { M } = ctx;
  const b = cfg.balcony;
  const w = cfg.w, d = cfg.d, bandY = cfg.bandY ?? 2.72;
  const bw = x1 - x0, cx = (x0 + x1) / 2;
  const floorY = 2.90;
  const h2b = cfg.H - bandY - 0.07;
  // 2F 壁の分割（バルコニー部分を bd だけ奥へ）
  const lw = x0 + w / 2, rw = w / 2 - x1;
  if (lw > 0.05) g.add(box(lw, h2b, d, wall2Mat, { x: (-w / 2 + x0) / 2, y: y2c, z: -d / 2, tile: 1 }));
  if (rw > 0.05) g.add(box(rw, h2b, d, wall2Mat, { x: (x1 + w / 2) / 2, y: y2c, z: -d / 2, tile: 1 }));
  g.add(box(bw, h2b, d - bd, wall2Mat, { x: cx, y: y2c, z: -(d + bd) / 2, tile: 1 }));
  g.add(box(0.09, h2b, bd, wall2Mat, { x: x0 + 0.045, y: y2c, z: -bd / 2, tile: 1 }));
  g.add(box(0.09, h2b, bd, wall2Mat, { x: x1 - 0.045, y: y2c, z: -bd / 2, tile: 1 }));
  // 床スラブ（外へ 0.53m）
  g.add(box(bw + 0.16, 0.14, bd + 0.53, M.concrete, { x: cx, y: floorY - 0.10, z: (0.53 - bd) / 2, tile: 1 }));
  g.add(box(bw + 0.16, 0.04, 0.05, M.metalDark, { x: cx, y: floorY - 0.03, z: 0.55, cast: false }));
  // 手すり
  const railZ = 0.53, rm = M.aluminum;
  const topY = floorY + 1.05;
  g.add(box(bw, 0.055, 0.06, rm, { x: cx, y: topY, z: railZ }));
  g.add(box(bw, 0.035, 0.035, rm, { x: cx, y: floorY + 0.11, z: railZ, cast: false }));
  g.add(box(bw, 0.028, 0.028, rm, { x: cx, y: floorY + 0.58, z: railZ, cast: false }));
  const n = Math.max(6, Math.round(bw / 0.14));
  for (let i = 0; i <= n; i++) {
    const px = x0 + 0.04 + (bw - 0.08) * i / n;
    g.add(box(0.022, 1.0, 0.022, rm, { x: px, y: floorY + 0.55, z: railZ, cast: false }));
  }
  g.add(box(0.055, 1.06, 0.055, rm, { x: x0 + 0.035, y: floorY + 0.53, z: railZ }));
  g.add(box(0.055, 1.06, 0.055, rm, { x: x1 - 0.035, y: floorY + 0.53, z: railZ }));
  // 妻手すり
  for (const sx of [x0 + 0.025, x1 - 0.025]) {
    g.add(box(0.045, 0.045, 0.53, rm, { x: sx, y: topY, z: 0.265 }));
    g.add(box(0.02, 0.9, 0.02, rm, { x: sx, y: floorY + 0.5, z: 0.28, cast: false }));
    g.add(box(0.02, 0.9, 0.02, rm, { x: sx, y: floorY + 0.5, z: 0.42, cast: false }));
  }
  // 物干し竿 2 本
  const poleY = floorY + 1.64;
  for (const dy of [0, -0.34]) {
    g.add(cyl(0.019, 0.019, bw + 0.36, M.metalGalvanized, { x: cx, y: poleY + dy, z: 0.17, rz: PI / 2, radialSegments: 6, cast: false }));
  }
  for (const sx of [x0 + 0.07, x1 - 0.07]) {
    g.add(box(0.04, 0.32, 0.04, M.metalDark, { x: sx, y: poleY - 0.1, z: 0.17, cast: false }));
  }
  // 布団（手すり掛け）＋竿掛け
  for (const f of b.futons || []) {
    addSwayCloth(g, ctx, {
      x: cx + f.dx, topY: topY + 0.03, topZ: railZ + 0.06, w: f.w ?? 0.72, h: f.h ?? 0.92,
      thick: 0.055, mat: M.futon, amp: 0.022, speed: 0.9,
    });
  }
  if (b.futonPole) {
    const f = b.futonPole;
    addSwayCloth(g, ctx, {
      x: cx + f.dx, topY: poleY + 0.035, topZ: 0.17, w: 1.05, h: 0.86,
      thick: 0.09, mat: M.futon, amp: 0.03, speed: 0.85,
    });
  }
  // 洗濯物
  for (const cl of b.cloths || []) {
    addSwayCloth(g, ctx, {
      x: cx + cl.dx, topY: poleY - 0.02, topZ: 0.17, w: cl.w ?? 0.42, h: cl.h ?? 0.6,
      thick: 0.012, mat: M[cl.mat], amp: 0.07, speed: 1.5,
    });
  }
  // 2F 掃き出し窓（奥の壁）
  addWindow(g, ctx, cx + (b.winDx ?? 0) * (cfg.side || 1), {
    y: floorY + 1.0, w: b.winW ?? 1.65, h: 1.93, lit: b.lit ?? 2, style: 'sweep',
    curtain: b.curtain || 'curtain', frame: 'aluminum', glass: 'blue',
  }, -bd);
}

// --- 壁面ディテール ---
function addMeter(g, ctx, L, y = 1.78) {
  const { M } = ctx;
  g.add(box(0.30, 0.38, 0.11, M.plasticGray, { x: L, y, z: 0.058, tile: 1 }));
  g.add(box(0.16, 0.09, 0.02, M.metalDark, { x: L, y: y + 0.07, z: 0.118, cast: false }));
  g.add(box(0.26, 0.03, 0.04, M.metalGalvanized, { x: L, y: y - 0.14, z: 0.115, cast: false }));
  g.add(cyl(0.016, 0.016, 2.1, M.metalGalvanized, { x: L + 0.1, y: y + 1.3, z: 0.03, radialSegments: 5, cast: false }));
  g.add(cyl(0.016, 0.016, y - 0.22, M.metalGalvanized, { x: L - 0.1, y: (y - 0.2) / 2 + 0.02, z: 0.03, radialSegments: 5, cast: false }));
}
function addIntercom(g, ctx, L, y = 1.4) {
  const { M } = ctx;
  g.add(box(0.11, 0.17, 0.03, M.plasticWhite, { x: L, y, z: 0.03, cast: false }));
  g.add(box(0.035, 0.035, 0.012, M.metalDark, { x: L, y: y + 0.035, z: 0.048, cast: false }));
  g.add(box(0.06, 0.012, 0.01, M.metalDark, { x: L, y: y - 0.035, z: 0.048, cast: false }));
}
function addMailbox(g, ctx, L, y = 1.22, mat = 'mailboxSilver') {
  const { M } = ctx;
  g.add(box(0.25, 0.32, 0.085, M[mat], { x: L, y, z: 0.07, tile: 1 }));
  g.add(box(0.18, 0.07, 0.014, M.metalDark, { x: L, y: y + 0.08, z: 0.118, cast: false }));
  g.add(box(0.21, 0.012, 0.012, M.metalDark, { x: L, y: y - 0.035, z: 0.118, cast: false }));
  addPlate(g, ctx, L, y - 0.105, 0.115, 0.15, 0.048, plateCellH(2));
}
function addGas(g, ctx, L) {
  const { M } = ctx;
  g.add(cyl(0.022, 0.022, 1.5, M.metalGalvanized, { x: L, y: 0.86, z: 0.055, radialSegments: 6, cast: false }));
  g.add(box(0.09, 0.07, 0.09, M.metalGalvanized, { x: L, y: 1.62, z: 0.05, cast: false }));
  g.add(cyl(0.022, 0.022, 0.12, M.metalGalvanized, { x: L + 0.04, y: 1.62, z: 0.0, rz: PI / 2, radialSegments: 6, cast: false }));
  g.add(box(0.3, 0.32, 0.15, M.metalGalvanized, { x: L, y: 1.05, z: 0.075, tile: 1 }));
  g.add(box(0.12, 0.1, 0.02, M.metalDark, { x: L, y: 1.1, z: 0.155, cast: false }));
  g.add(cyl(0.02, 0.02, 0.5, M.metalGalvanized, { x: L, y: 0.32, z: 0.06, radialSegments: 6, cast: false }));
}
function addHeater(g, ctx, L, y = 1.62) {
  const { M } = ctx;
  g.add(box(0.44, 0.62, 0.2, M.plasticBeige, { x: L, y, z: 0.1, tile: 1 }));
  g.add(cyl(0.07, 0.07, 0.025, M.metalDark, { x: L, y: y + 0.14, z: 0.212, rx: PI / 2, radialSegments: 8, cast: false }));
  g.add(box(0.2, 0.06, 0.012, M.metalGalvanized, { x: L - 0.06, y: y - 0.16, z: 0.204, cast: false }));
  g.add(box(0.05, 0.05, 0.02, M.emissiveRed, { x: L + 0.13, y: y - 0.2, z: 0.2, cast: false }));
  g.add(cyl(0.018, 0.018, 0.9, M.metalGalvanized, { x: L - 0.1, y: y - 0.75, z: 0.07, radialSegments: 5, cast: false }));
  g.add(cyl(0.018, 0.018, 0.9, M.metalGalvanized, { x: L + 0.08, y: y - 0.75, z: 0.07, radialSegments: 5, cast: false }));
  g.add(box(0.5, 0.05, 0.05, M.metalDark, { x: L, y: y - 0.33, z: 0.055, cast: false }));
  g.add(box(0.5, 0.05, 0.05, M.metalDark, { x: L, y: y + 0.33, z: 0.055, cast: false }));
}
function addVent(g, ctx, L, y = 2.2, mat = 'metalGalvanized') {
  const { M } = ctx;
  g.add(box(0.32, 0.24, 0.035, M[mat], { x: L, y, z: 0.025, cast: false }));
  for (const dy of [-0.065, 0, 0.065]) {
    g.add(box(0.26, 0.026, 0.022, M.metalDark, { x: L, y: y + dy, z: 0.05, cast: false }));
  }
}
function addAcPipe(g, ctx, L, y0 = 0.55, y1 = 3.25) {
  const { M } = ctx;
  g.add(box(0.09, y1 - y0, 0.06, M.plasticBeige, { x: L, y: (y0 + y1) / 2, z: 0.045, tile: 1 }));
  g.add(box(0.09, 0.14, 0.16, M.plasticBeige, { x: L, y: y1, z: 0.08, tile: 1 }));
  for (const yy of [y0 + 0.6, y0 + 1.7]) {
    g.add(box(0.12, 0.035, 0.075, M.plasticGray, { x: L, y: yy, z: 0.045, cast: false }));
  }
}
function addFg(g, ctx, L) {
  const { M } = ctx;
  g.add(box(0.24, 0.3, 0.12, M.plasticGray, { x: L, y: 0.17, z: 0.072, tile: 1 }));
  g.add(box(0.2, 0.02, 0.13, M.plasticWhite, { x: L, y: 0.325, z: 0.072, cast: false }));
  g.add(box(0.1, 0.05, 0.012, M.metalDark, { x: L, y: 0.2, z: 0.136, cast: false }));
}
function addPot(g, ctx, x, y, z, kind = 0) {
  const { M } = ctx;
  const pm = [M.terracotta, M.potBlue, M.potCeramic, M.potWhite][kind % 4];
  const r = [0.095, 0.085, 0.075, 0.09][kind % 4];
  const h = [0.16, 0.15, 0.13, 0.14][kind % 4];
  g.add(cyl(r, r * 0.72, h, pm, { x, y: y + h / 2, z, radialSegments: 8, tile: 1 }));
  g.add(cyl(r * 0.94, r * 0.94, 0.025, pm, { x, y: y + h - 0.01, z, radialSegments: 8, tile: 1 }));
  const fm = [M.leafMid, M.leafDark, M.flowerPink, M.leafMid][kind % 4];
  const sm = mesh(new THREE.SphereGeometry(r * 1.25, 7, 5), fm, { x, y: y + h + r * 0.75, z, cast: true, receive: false });
  g.add(sm);
}
function addStand(g, ctx, L, kinds = [0, 1, 2]) {
  const { M } = ctx;
  const w = 0.66, d = 0.24, zc = 0.115;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    g.add(box(0.035, 0.52, 0.035, M.woodDark, { x: L + sx * (w / 2 - 0.03), y: 0.26, z: zc + sz * (d / 2 - 0.03) }));
  }
  g.add(box(w, 0.035, d, M.woodBrown, { x: L, y: 0.2, z: zc, tile: 1 }));
  g.add(box(w, 0.035, d, M.woodBrown, { x: L, y: 0.5, z: zc, tile: 1 }));
  addPot(g, ctx, L - 0.2, 0.218, zc - 0.01, kinds[0]);
  addPot(g, ctx, L + 0.02, 0.218, zc + 0.01, kinds[1]);
  addPot(g, ctx, L - 0.12, 0.518, zc - 0.01, kinds[2]);
  addPot(g, ctx, L + 0.16, 0.518, zc - 0.01, kinds[0]);
}
function addUmbrellaStand(g, ctx, L) {
  const { M } = ctx;
  g.add(cyl(0.115, 0.1, 0.44, M.potCeramic, { x: L, y: 0.22, z: 0.16, radialSegments: 9, tile: 1 }));
  for (const [dx, rz, mat] of [[-0.03, 0.16, 'clothBlue'], [0.04, -0.12, 'plasticGray']]) {
    const m = cyl(0.018, 0.03, 0.86, M[mat], { x: L + dx, y: 0.62, z: 0.16, rz, radialSegments: 5, cast: false });
    g.add(m);
    g.add(box(0.03, 0.12, 0.03, M.woodDark, { x: L + dx - Math.sin(rz) * 0.44, y: 1.08, z: 0.16, rz, cast: false }));
  }
}
function addSleeve(g, ctx, L, y = 0.55) {
  const { M } = ctx;
  g.add(cyl(0.055, 0.055, 0.14, M.plasticGray, { x: L, y, z: 0.07, rx: PI / 2, radialSegments: 8, cast: false }));
  g.add(cyl(0.065, 0.065, 0.03, M.plasticGray, { x: L, y, z: 0.132, rx: PI / 2, radialSegments: 8, cast: false }));
  g.add(cyl(0.04, 0.04, 0.02, M.metalDark, { x: L, y, z: 0.146, rx: PI / 2, radialSegments: 8, cast: false }));
}
function addAntenna(g, ctx, x, y, z) {
  const { M } = ctx;
  g.add(box(0.24, 0.07, 0.24, M.metalDark, { x, y: y + 0.03, z }));
  g.add(cyl(0.022, 0.022, 2.3, M.metalGalvanized, { x, y: y + 1.2, z, radialSegments: 5, cast: false }));
  for (const [hy, len] of [[1.5, 1.25], [1.85, 1.05], [2.2, 0.8]]) {
    g.add(cyl(0.012, 0.012, len, M.metalGalvanized, { x, y: y + hy, z, rz: PI / 2, radialSegments: 4, cast: false }));
  }
  for (const hy of [1.45, 1.8]) {
    for (const sx of [-0.2, 0, 0.2]) {
      g.add(cyl(0.008, 0.008, 0.5, M.metalGalvanized, { x: x + sx, y: y + hy - 0.02, z: z + 0.06, rx: PI / 2, radialSegments: 4, cast: false }));
    }
  }
}
function addVentPipe(g, ctx, x, y, z) {
  const { M } = ctx;
  g.add(cyl(0.05, 0.05, 0.85, M.metalDark, { x, y: y + 0.42, z, radialSegments: 6 }));
  g.add(cyl(0.09, 0.05, 0.12, M.metalDark, { x, y: y + 0.9, z, radialSegments: 6 }));
}

// ============================================================
// 屋根
// ============================================================

function roofGableSide(g, ctx, S, C) {
  const { M } = ctx;
  const { w, d, H, pitch } = S;
  const th = Math.atan(pitch), cs = Math.cos(th), sn = Math.sin(th), t = 0.12;
  const W = w / 2 + S.ovX;
  const yR = H + (d / 2) * pitch;
  const yE = H - S.ov * pitch;
  // 前面スロープ
  const Lf = (d / 2 + S.ov) / cs, zf = (S.ov - d / 2) / 2;
  const ymf = H + pitch * (d / 2 + S.ov) / 2;
  g.add(box(2 * W, t, Lf, C.roofMat, { x: 0, y: ymf - cs * t / 2, z: zf - sn * t / 2, rx: th, tile: 1 }));
  // 背面スロープ
  const Lb = (d / 2 + S.ovB) / cs, zb = -(3 * d / 2 + S.ovB) / 2;
  const ymb = yR - pitch * (d / 2 + S.ovB) / 2;
  g.add(box(2 * W, t, Lb, C.roofMat, { x: 0, y: ymb - cs * t / 2, z: zb + sn * t / 2, rx: -th, tile: 1 }));
  // 軒裏（前面）
  const Ls = S.ov / cs;
  const off = t + 0.02;
  g.add(box(w - 0.1, 0.035, Ls, M.woodBrown, { x: 0, y: H - pitch * S.ov / 2 - cs * off, z: S.ov / 2 - sn * off, rx: th, tile: 1, cast: false }));
  // 垂木
  const nb = Math.max(3, Math.round(w / 0.7));
  const off2 = t + 0.075;
  for (let i = 0; i <= nb; i++) {
    const x = -w / 2 + 0.3 + (w - 0.6) * i / nb;
    g.add(box(0.055, 0.08, Ls + 0.04, M.woodDark, { x, y: H - pitch * S.ov / 2 - cs * off2, z: S.ov / 2 - sn * off2 - 0.02, rx: th, cast: false }));
  }
  // 鼻隠し
  g.add(box(2 * W + 0.02, 0.105, 0.055, M.woodDark, { x: 0, y: yE - 0.06, z: S.ov + 0.024 }));
  // 軒先の瓦
  const nT = Math.max(4, Math.round((2 * W - 0.22) / 0.29));
  for (let i = 0; i <= nT; i++) {
    const x = -W + 0.11 + (2 * W - 0.22) * i / nT;
    g.add(cyl(0.062, 0.062, 0.085, C.roofMat, { x, y: yE - sn * 0.015, z: S.ov + cs * 0.015, rx: th + PI / 2, radialSegments: 6, cast: false }));
  }
  // 雨樋
  g.add(cyl(0.062, 0.062, 2 * W + 0.08, M.metalGalvanized, { x: 0, y: yE - 0.08, z: S.ov + 0.085, rz: PI / 2, radialSegments: 6, openEnded: true, cast: false }));
  // 縦の雨どい（ファサード隅に沿わせる）
  const sgn = S.downspout ?? 1;
  const dsx = sgn * (w / 2 - 0.1);
  addDownspoutAt(g, ctx, dsx, 0.055, yE - 0.34);
  addPipeBetween(g, [sgn * (W - 0.06), yE - 0.085, S.ov + 0.085], [dsx, yE - 0.34, 0.055], 0.036, M.metalGalvanized);
  // 棟
  const rl = 2 * W - 0.1;
  g.add(box(rl, 0.1, 0.3, C.roofMat, { x: 0, y: yR + 0.03, z: -d / 2 }));
  g.add(cyl(0.105, 0.105, rl, M.ridgeTile, { x: 0, y: yR + 0.1, z: -d / 2, rz: PI / 2, radialSegments: 7 }));
  for (const s of [-1, 1]) g.add(box(0.17, 0.36, 0.36, M.ridgeTile, { x: s * (W - 0.04), y: yR + 0.13, z: -d / 2 }));
  // 妻壁（三角）
  g.add(polyMesh([[-w / 2, H, 0], [-w / 2, yR, -d / 2], [-w / 2, H, -d]], [[0, H], [d / 2, yR], [d, H]], C.gableMat, { cast: false }));
  g.add(polyMesh([[w / 2, H, 0], [w / 2, H, -d], [w / 2, yR, -d / 2]], [[0, H], [d, H], [d / 2, yR]], C.gableMat, { cast: false }));
  // 屋根の苔・汚れ
  if (S.moss) {
    for (let k = 0; k < S.moss; k++) {
      const mx = (ctx.rng() - 0.5) * (w - 1.8);
      const mz = -d / 2 + 0.6 + ctx.rng() * (d / 2 + S.ov - 1.3);
      const my = yR + (mz + d / 2) * pitch + cs * 0.014;
      const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), V3(0, cs, sn).normalize());
      addDecal(g, ctx, mx, my, mz + sn * 0.014, 1.1 + ctx.rng() * 0.8, 0.75 + ctx.rng() * 0.4, 4 + (k % 2), 0, 0, 0, q);
    }
  }
  return { yE, yR, yB: yE };
}

function roofGableFront(g, ctx, S, C) {
  const { M } = ctx;
  const { w, d, H, pitch } = S;
  const th = Math.atan(pitch), cs = Math.cos(th), sn = Math.sin(th), t = 0.12;
  const Wb = w / 2 + S.ovX, Lz = d + S.ovF + S.ovB, zc = (S.ovF - d - S.ovB) / 2;
  const yR = H + (w / 2) * pitch, yE = H - S.ovX * pitch;
  const Ls = Wb / cs, xm = w / 2 + S.ovX / 2, ym = H - S.ovX * pitch / 2;
  // スロープ
  g.add(box(Ls, t, Lz, C.roofMat, { x: xm - sn * t / 2, y: ym - cs * t / 2, z: zc, rz: -th, tile: 1 }));
  g.add(box(Ls, t, Lz, C.roofMat, { x: -(xm - sn * t / 2), y: ym - cs * t / 2, z: zc, rz: th, tile: 1 }));
  // 破風板
  const boff = t / 2 + 0.07;
  const bz = S.ovF - 0.03;
  g.add(box(Ls + 0.04, 0.24, 0.075, M.woodDark, { x: xm - sn * boff, y: ym - cs * boff, z: bz, rz: -th }));
  g.add(box(Ls + 0.04, 0.24, 0.075, M.woodDark, { x: -(xm - sn * boff), y: ym - cs * boff, z: bz, rz: th }));
  // 妻梁
  g.add(box(w + 0.06, 0.15, 0.13, M.woodDark, { x: 0, y: H - 0.03, z: 0.03 }));
  // 妻壁
  g.add(polyMesh([[-w / 2, H, 0], [w / 2, H, 0], [0, yR, 0]], [[-w / 2, H], [w / 2, H], [0, yR]], C.gableMat, { cast: false }));
  // 妻飾り
  g.add(box(0.22, 0.3, 0.07, M.woodDark, { x: 0, y: yR - 0.28, z: S.ovF + 0.005 }));
  g.add(box(0.46, 0.06, 0.06, M.woodDark, { x: 0, y: H + 0.36, z: 0.035 }));
  if (C.gableTrim) {
    g.add(box(0.09, Math.min(1.1, (w / 2) * pitch * 0.8), 0.06, M.woodDark, { x: -w * 0.22, y: H + Math.min(1.1, (w / 2) * pitch * 0.8) / 2, z: 0.03 }));
    g.add(box(0.09, Math.min(1.1, (w / 2) * pitch * 0.8), 0.06, M.woodDark, { x: w * 0.22, y: H + Math.min(1.1, (w / 2) * pitch * 0.8) / 2, z: 0.03 }));
  }
  // 妻壁の換気口
  if (S.gableVent) {
    const vy = H + (w / 2) * pitch * 0.36;
    g.add(box(0.56, 0.36, 0.04, M.metalGalvanized, { x: 0, y: vy, z: 0.02, cast: false }));
    for (const dy of [-0.1, 0, 0.1]) g.add(box(0.46, 0.035, 0.025, M.metalDark, { x: 0, y: vy + dy, z: 0.045, cast: false }));
  }
  // 前面の軒裏（水平ボード）＋垂木
  const sofY = yE - 0.06;
  g.add(box(2 * Wb, 0.06, S.ovF, M.woodBrown, { x: 0, y: sofY, z: S.ovF / 2, tile: 1 }));
  const nR = Math.max(4, Math.round(2 * Wb / 0.72));
  for (let i = 0; i <= nR; i++) {
    const x = -Wb + 0.22 + (2 * Wb - 0.44) * i / nR;
    g.add(box(0.055, 0.075, S.ovF, M.woodDark, { x, y: sofY - 0.065, z: S.ovF / 2, cast: false }));
  }
  // 側面の軒先瓦
  const z0 = zc - Lz / 2 + 0.2, z1 = zc + Lz / 2 - 0.08;
  for (const s of [-1, 1]) {
    const nT = Math.max(4, Math.round((z1 - z0) / 0.29));
    for (let i = 0; i <= nT; i++) {
      const z = z0 + (z1 - z0) * i / nT;
      g.add(cyl(0.06, 0.06, 0.085, C.roofMat, {
        x: s * (Wb + cs * 0.02), y: yE - sn * 0.02, z,
        rz: s > 0 ? -(PI / 2 + th) : (PI / 2 + th), radialSegments: 6, cast: false,
      }));
    }
    // 側面の雨樋
    g.add(cyl(0.06, 0.06, Lz + 0.05, M.metalGalvanized, { x: s * (Wb + 0.075), y: yE - 0.08, z: zc, rx: PI / 2, radialSegments: 6, openEnded: true, cast: false }));
  }
  // 縦の雨どい（前面隅）
  const sgn = S.downspout ?? 1;
  const dsx = sgn * (w / 2 - 0.1);
  addDownspoutAt(g, ctx, dsx, 0.055, yE - 0.36);
  addPipeBetween(g, [sgn * (Wb + 0.075), yE - 0.09, 0.3], [dsx, yE - 0.36, 0.055], 0.036, M.metalGalvanized);
  // 棟
  const rz0 = zc - Lz / 2 + 0.12, rz1 = zc + Lz / 2 - 0.12, rlen = rz1 - rz0;
  g.add(box(0.3, 0.1, rlen, C.roofMat, { x: 0, y: yR + 0.03, z: (rz0 + rz1) / 2 }));
  g.add(cyl(0.105, 0.105, rlen, M.ridgeTile, { x: 0, y: yR + 0.1, z: (rz0 + rz1) / 2, rx: PI / 2, radialSegments: 7 }));
  g.add(box(0.32, 0.34, 0.17, M.ridgeTile, { x: 0, y: yR + 0.14, z: zc + Lz / 2 - 0.03 }));
  // 苔・汚れ
  if (S.moss) {
    const s = ctx.rng() > 0.5 ? 1 : -1;
    for (let k = 0; k < S.moss; k++) {
      const mx = s * (0.7 + ctx.rng() * (Wb - 1.5));
      const mz = zc - Lz / 2 + 0.8 + ctx.rng() * (Lz - 1.8);
      const myy = (H - (Math.abs(mx) - w / 2) * pitch) + cs * 0.014;
      const n = V3(sn * s, cs, 0).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), n);
      addDecal(g, ctx, mx + n.x * 0.014, myy, mz, 1.0 + ctx.rng() * 0.7, 0.7 + ctx.rng() * 0.4, 4 + (k % 2), 0, 0, 0, q);
    }
  }
  return { yE, yR, yB: yE };
}

function roofHip(g, ctx, S, C) {
  const { M } = ctx;
  const { w, d, H, pitch } = S;
  const W = w / 2 + S.ovX, D = d / 2 + S.ovZ;
  const yR = H + (d / 2) * pitch;
  const yE = H - S.ovZ * pitch;
  const rx = Math.max(0.45, W - D * 0.82);
  const Lf = Math.hypot(d / 2 + S.ovZ, yR - yE);
  const Ls = Math.hypot(W - rx, yR - yE);
  const sn = (yR - yE) / Lf, cs = (d / 2 + S.ovZ) / Lf;
  // 前面
  g.add(polyMesh([[-W, yE, S.ovZ], [W, yE, S.ovZ], [rx, yR, -d / 2], [-rx, yR, -d / 2]], [[-W, 0], [W, 0], [rx, Lf], [-rx, Lf]], C.roofMat));
  // 背面
  g.add(polyMesh([[W, yE, -d - S.ovZ], [-W, yE, -d - S.ovZ], [-rx, yR, -d / 2], [rx, yR, -d / 2]], [[W, 0], [-W, 0], [-rx, Lf], [rx, Lf]], C.roofMat));
  // 右側面
  g.add(polyMesh([[W, yE, S.ovZ], [W, yE, -d - S.ovZ], [rx, yR, -d / 2]], [[S.ovZ, 0], [-d - S.ovZ, 0], [-d / 2, Ls]], C.roofMat));
  // 左側面
  g.add(polyMesh([[-W, yE, -d - S.ovZ], [-W, yE, S.ovZ], [-rx, yR, -d / 2]], [[-d - S.ovZ, 0], [S.ovZ, 0], [-d / 2, Ls]], C.roofMat));
  // 軒裏（底面）
  g.add(polyMesh([[-W, yE, -d - S.ovZ], [W, yE, -d - S.ovZ], [W, yE, S.ovZ], [-W, yE, S.ovZ]], [[-W, -d - S.ovZ], [W, -d - S.ovZ], [W, S.ovZ], [-W, S.ovZ]], M.woodBrown, { cast: false }));
  // 軒先化粧板
  g.add(box(2 * W + 0.02, 0.09, 0.06, M.woodDark, { x: 0, y: yE - 0.04, z: S.ovZ + 0.022 }));
  for (const s of [-1, 1]) g.add(box(0.06, 0.09, 2 * D, M.woodDark, { x: s * (W + 0.022), y: yE - 0.04, z: -d / 2 }));
  // 隅棟
  const corners = [[-W, S.ovZ], [W, S.ovZ], [W, -d - S.ovZ], [-W, -d - S.ovZ]];
  const ridgeEnds = [[-rx, -d / 2], [rx, -d / 2]];
  for (const [ci, ri] of [[0, 0], [1, 1], [2, 1], [3, 0]]) {
    const a = V3(corners[ci][0], yE + 0.02, corners[ci][1]);
    const b = V3(ridgeEnds[ri][0], yR + 0.07, ridgeEnds[ri][1]);
    const dir = V3().subVectors(b, a);
    const len = dir.length();
    dir.normalize();
    const m = cyl(0.078, 0.078, len, M.ridgeTile, { radialSegments: 6 });
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(V3(0, 1, 0), dir);
    g.add(m);
  }
  // 棟
  const rl = 2 * rx + 0.15;
  g.add(box(rl, 0.1, 0.3, C.roofMat, { x: 0, y: yR + 0.03, z: -d / 2 }));
  g.add(cyl(0.105, 0.105, rl, M.ridgeTile, { x: 0, y: yR + 0.1, z: -d / 2, rz: PI / 2, radialSegments: 7 }));
  for (const s of [-1, 1]) g.add(box(0.2, 0.34, 0.32, M.ridgeTile, { x: s * (rx + 0.04), y: yR + 0.13, z: -d / 2 }));
  // 軒先の瓦
  const nT = Math.max(4, Math.round((2 * W - 0.22) / 0.29));
  const rxTile = Math.atan2(yR - yE, d / 2 + S.ovZ) + PI / 2;
  for (let i = 0; i <= nT; i++) {
    const x = -W + 0.11 + (2 * W - 0.22) * i / nT;
    g.add(cyl(0.062, 0.062, 0.085, C.roofMat, { x, y: yE - sn * 0.015, z: S.ovZ + cs * 0.015, rx: rxTile, radialSegments: 6, cast: false }));
  }
  // 雨樋
  g.add(cyl(0.062, 0.062, 2 * W + 0.08, M.metalGalvanized, { x: 0, y: yE - 0.08, z: S.ovZ + 0.085, rz: PI / 2, radialSegments: 6, openEnded: true, cast: false }));
  const sgn = S.downspout ?? 1;
  const dsx = sgn * (w / 2 - 0.1);
  addDownspoutAt(g, ctx, dsx, 0.055, yE - 0.34);
  addPipeBetween(g, [sgn * (W - 0.06), yE - 0.085, S.ovZ + 0.085], [dsx, yE - 0.34, 0.055], 0.036, M.metalGalvanized);
  // 苔・汚れ
  if (S.moss) {
    const mc = V3(0, cs, sn).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), mc);
    for (let k = 0; k < S.moss; k++) {
      const mx = (ctx.rng() - 0.5) * (w * 0.7);
      const mz = -d / 2 + 0.7 + ctx.rng() * (d / 2 + S.ovZ - 1.4);
      const f = (mz - (-d / 2)) / (d / 2 + S.ovZ);
      const my = yR - f * (yR - yE);
      addDecal(g, ctx, mx, my + cs * 0.014, mz + sn * 0.014, 1.0 + ctx.rng() * 0.7, 0.7 + ctx.rng() * 0.4, 4 + (k % 2), 0, 0, 0, q);
    }
  }
  return { yE, yR, yB: yE };
}

function roofShed(g, ctx, S, C) {
  const { M } = ctx;
  const { w, d, H, pitch } = S;
  const th = Math.atan(pitch), cs = Math.cos(th), sn = Math.sin(th), t = 0.12;
  const yE = H - S.ov * pitch, yB = H + d * pitch;
  const zF = S.ov, zB = -d - 0.28;
  const Lh = zF - zB, Ls = Lh / cs;
  const zm = (zF + zB) / 2, ym = H - zm * pitch;
  const W = w / 2 + S.ovX;
  g.add(box(2 * W, t, Ls, C.roofMat, { x: 0, y: ym - cs * t / 2, z: zm - sn * t / 2, rx: th, tile: 1 }));
  // 背面の立ち上がり壁
  g.add(box(w, d * pitch + 0.08, 0.16, C.wall2Mat, { x: 0, y: H + d * pitch / 2, z: -d + 0.08, tile: 1 }));
  // 妻壁の三角（直角三角形）
  const hy = d * pitch;
  g.add(polyMesh([[w / 2, H, 0], [w / 2, H, -d], [w / 2, yB, -d]], [[0, H], [d, H], [d, yB]], C.wall2Mat, { cast: false }));
  g.add(polyMesh([[-w / 2, H, 0], [-w / 2, yB, -d], [-w / 2, H, -d]], [[0, H], [d, yB], [d, H]], C.wall2Mat, { cast: false }));
  // 軒裏・垂木・鼻隠し
  const off = t + 0.02, Ls2 = S.ov / cs;
  g.add(box(w - 0.1, 0.035, Ls2, M.woodBrown, { x: 0, y: H - pitch * S.ov / 2 - cs * off, z: S.ov / 2 - sn * off, rx: th, tile: 1, cast: false }));
  const nb = Math.max(3, Math.round(w / 0.7));
  const off2 = t + 0.075;
  for (let i = 0; i <= nb; i++) {
    const x = -w / 2 + 0.3 + (w - 0.6) * i / nb;
    g.add(box(0.055, 0.08, Ls2 + 0.04, M.woodDark, { x, y: H - pitch * S.ov / 2 - cs * off2, z: S.ov / 2 - sn * off2 - 0.02, rx: th, cast: false }));
  }
  g.add(box(2 * W + 0.02, 0.105, 0.055, M.woodDark, { x: 0, y: yE - 0.06, z: S.ov + 0.024 }));
  // 軒先の瓦
  const nT = Math.max(4, Math.round((2 * W - 0.22) / 0.29));
  for (let i = 0; i <= nT; i++) {
    const x = -W + 0.11 + (2 * W - 0.22) * i / nT;
    g.add(cyl(0.062, 0.062, 0.085, C.roofMat, { x, y: yE - sn * 0.015, z: S.ov + cs * 0.015, rx: th + PI / 2, radialSegments: 6, cast: false }));
  }
  // 雨樋
  g.add(cyl(0.062, 0.062, 2 * W + 0.08, M.metalGalvanized, { x: 0, y: yE - 0.08, z: S.ov + 0.085, rz: PI / 2, radialSegments: 6, openEnded: true, cast: false }));
  const sgn = S.downspout ?? 1;
  const dsx = sgn * (w / 2 - 0.1);
  addDownspoutAt(g, ctx, dsx, 0.055, yE - 0.34);
  addPipeBetween(g, [sgn * (W - 0.06), yE - 0.085, S.ov + 0.085], [dsx, yE - 0.34, 0.055], 0.036, M.metalGalvanized);
  // 立ち上がり天端の笠
  g.add(box(2 * W, 0.09, 0.26, C.roofMat, { x: 0, y: yB - 0.05, z: -d - 0.16 }));
  if (S.moss) {
    const mc = V3(0, cs, -sn).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), mc);
    for (let k = 0; k < S.moss; k++) {
      const mx = (ctx.rng() - 0.5) * (w * 0.7);
      const mz = -d * 0.25 - ctx.rng() * (d * 0.5);
      const my = H - mz * pitch;
      addDecal(g, ctx, mx, my + cs * 0.014, mz - sn * 0.014, 1.1 + ctx.rng() * 0.6, 0.7 + ctx.rng() * 0.4, 4 + (k % 2), 0, 0, 0, q);
    }
  }
  return { yE, yR: yB, yB };
}

function roofFlat(g, ctx, S, C) {
  const { M } = ctx;
  const { w, d, H } = S;
  const ph = 0.44, pt = 0.15;
  g.add(box(w + 0.06, 0.16, d + 0.06, M.concreteDark, { x: 0, y: H + 0.08, z: -d / 2, tile: 1 }));
  g.add(box(w + 0.16, ph, pt, C.wall2Mat, { x: 0, y: H + 0.16 + ph / 2, z: 0.02, tile: 1 }));
  g.add(box(w + 0.16, ph, pt, C.wall2Mat, { x: 0, y: H + 0.16 + ph / 2, z: -d - 0.02, tile: 1 }));
  g.add(box(pt, ph, d, C.wall2Mat, { x: -(w / 2 + 0.01), y: H + 0.16 + ph / 2, z: -d / 2, tile: 1 }));
  g.add(box(pt, ph, d, C.wall2Mat, { x: (w / 2 + 0.01), y: H + 0.16 + ph / 2, z: -d / 2, tile: 1 }));
  g.add(box(w + 0.26, 0.055, pt + 0.1, M.concrete, { x: 0, y: H + 0.16 + ph + 0.028, z: 0.02, tile: 1 }));
  g.add(box(w + 0.26, 0.055, pt + 0.1, M.concrete, { x: 0, y: H + 0.16 + ph + 0.028, z: -d - 0.02, tile: 1 }));
  for (const s of [-1, 1]) g.add(box(pt + 0.1, 0.055, d, M.concrete, { x: s * (w / 2 + 0.01), y: H + 0.16 + ph + 0.028, z: -d / 2, tile: 1 }));
  // 屋上の塔屋
  if (S.bulkhead) {
    const b = S.bulkhead;
    g.add(box(b.w, b.h, b.d, M.mortarGray, { x: b.x, y: H + 0.16 + b.h / 2, z: b.z, tile: 1 }));
    g.add(box(b.w + 0.14, 0.1, b.d + 0.14, M.concreteDark, { x: b.x, y: H + 0.16 + b.h + 0.05, z: b.z, tile: 1 }));
    g.add(box(0.7, 1.85, 0.05, M.metalDark, { x: b.x, y: H + 0.16 + 0.93, z: b.z + b.d / 2 + 0.03 }));
  }
  // 縦の雨どい（前面隅から）
  const sgn = S.downspout ?? 1;
  const dsx = sgn * (w / 2 - 0.1);
  addDownspoutAt(g, ctx, dsx, 0.055, H - 0.1);
  addPipeBetween(g, [dsx, H - 0.1, 0.055], [dsx, H + 0.05, 0.055], 0.036, M.metalGalvanized);
  addPipeBetween(g, [dsx, H + 0.06, 0.06], [sgn * (w / 2 + 0.02), H + 0.06, 0.3], 0.036, M.metalGalvanized);
  return { yE: H + 0.1, yR: H + 0.6, yB: H + 0.1 };
}

// ============================================================
// 塀・門柱（設定ヘルパ + ビルダー）
// ============================================================

// 設定生成: span から電柱帯などの gaps と門扉開口を自動で除いた runs / posts を作る
function frontBlock(o) {
  const span = o.span;
  const gaps = (o.gaps || []).map((g) => g.slice());
  const gate = o.gate;
  const cuts = [];
  const gateCut = gate ? [gate.dz - (gate.w ?? 1.3) / 2 - 0.12, gate.dz + (gate.w ?? 1.3) / 2 + 0.12] : null;
  if (gateCut) cuts.push(gateCut);
  const gapCuts = gaps.map((g) => [g[0] - 0.18, g[1] + 0.18]);
  for (const c of gapCuts) cuts.push(c);
  cuts.sort((a, b) => a[0] - b[0]);
  const runs = [];
  const pillars = (o.pillars || []).slice();
  let cur = span[0];
  for (const [a, b] of cuts) {
    if (a > cur + 0.06) runs.push([cur, a]);
    cur = Math.max(cur, b);
  }
  if (cur < span[1] - 0.06) runs.push([cur, span[1]]);
  // 電柱帯の縁には柱を立てる（短い残り壁しかない場合は省略）
  for (let i = 0; i < gaps.length; i++) {
    const [ga, gb] = gaps[i];
    const leftCut = ga - 0.18, rightCut = gb + 0.18;
    const leftSpans = runs.some(([a, b]) => Math.abs(b - leftCut) < 0.03);
    if (leftSpans && leftCut - span[0] > 0.5) pillars.push(leftCut - 0.09);
    const rightSpans = runs.some(([a, b]) => Math.abs(a - rightCut) < 0.03);
    if (rightSpans && span[1] - rightCut > 0.5) pillars.push(rightCut + 0.09);
  }
  const f = { ...o, runs, pillars };
  if (gate) {
    const gw = gate.w ?? 1.3;
    const postH = gate.postH ?? 1.68;
    const pMat = gate.postMat ?? 'concrete';
    const cap = gate.cap ?? 'concreteDark';
    const lightSide = gate.light ?? 'L';
    const leftDz = gate.dz - gw / 2 - 0.12, rightDz = gate.dz + gw / 2 + 0.12;
    f.posts = [
      {
        dz: leftDz, h: postH, mat: pMat, cap,
        plate: gate.plate === 'none' ? null : { type: 'v', cell: gate.cell ?? 0, y: postH - 0.44 },
        secondPlate: null,
        intercom: gate.intercom !== false,
        mail: gate.mail === null ? null : (gate.mail ?? 'mailboxSilver'),
        light: lightSide === 'L',
      },
      {
        dz: rightDz, h: postH, mat: pMat, cap,
        plate: { type: 'h', cell: (gate.addr ?? 0) % 4, y: postH - 0.76 },
        secondPlate: null, intercom: false, mail: null, light: lightSide === 'R',
      },
    ];
    f.gate = (gate.type ?? 'iron') === 'none' ? null : { dz: gate.dz, w: gw - 0.05, h: gate.gateH ?? 1.24, type: gate.type ?? 'iron', mat: gate.gateMat };
  }
  return f;
}

function buildFront(g, ctx, cfg, f, lx) {
  const { M } = ctx;
  const lat = cfg.lat;
  const fLat = f.lat ?? 2.46;
  const zc = lat - fLat; // 塀中心のローカル z（+ が路地側）
  const mat = M[f.mat];
  const capMat = M[f.cap || 'concrete'];
  const h = f.h;
  const span = f.span;
  // 塀本体
  for (const [a, b] of f.runs || []) {
    const xa = lx(a), xb = lx(b);
    const x0 = Math.min(xa, xb), x1 = Math.max(xa, xb);
    const len = x1 - x0, cx = (x0 + x1) / 2;
    if (len < 0.12) continue;
    if (f.type === 'wood') {
      g.add(box(len, h - 0.06, 0.045, mat, { x: cx, y: (h - 0.06) / 2 + 0.04, z: zc, tile: 1 }));
      for (const yy of [h * 0.3, h * 0.78]) g.add(box(len, 0.07, 0.035, M.woodDark, { x: cx, y: yy, z: zc - 0.045, tile: 1 }));
      g.add(box(len + 0.02, 0.05, 0.13, M.woodDark, { x: cx, y: h + 0.005, z: zc, tile: 1 }));
      const np = Math.max(1, Math.round(len / 1.55));
      for (let i = 0; i <= np; i++) {
        const px = Math.min(x1 - 0.05, Math.max(x0 + 0.05, x0 + len * i / np));
        g.add(box(0.105, h + 0.07, 0.115, M.woodDark, { x: px, y: (h + 0.07) / 2, z: zc - 0.035, tile: 1 }));
      }
      g.add(box(len, 0.14, 0.17, M.concreteDark, { x: cx, y: 0.07, z: zc, tile: 1 }));
      // 板塀の汚れ
      if (len > 1.4) addDecal(g, ctx, cx + (ctx.rng() - 0.5) * (len * 0.4), h * 0.55, zc + 0.03, 0.5, h * 0.8, 0 + (ctx.rng() * 4 | 0));
    } else {
      // block / mortar
      g.add(box(len, 0.16, 0.18, M.concreteDark, { x: cx, y: 0.08, z: zc, tile: 1 }));
      const bh = h - 0.18;
      g.add(box(len, bh, 0.14, mat, { x: cx, y: 0.16 + bh / 2, z: zc, tile: 1 }));
      g.add(box(len + 0.015, 0.095, 0.2, capMat, { x: cx, y: h - 0.045, z: zc, tile: 1 }));
      // 笠石の継ぎ目
      const nj = Math.max(1, Math.round(len / 1.9));
      for (let i = 1; i < nj; i++) {
        g.add(box(0.02, 0.098, 0.205, M.concreteDark, { x: x0 + len * i / nj, y: h - 0.045, z: zc, cast: false }));
      }
      // 汚れ・苔
      addDecal(g, ctx, cx + (ctx.rng() - 0.5) * (len * 0.4), h * 0.42, zc + 0.072, Math.min(1.2, len * 0.6), h * 0.72, 4 + (ctx.rng() * 2 | 0));
      if (ctx.rng() < 0.8) addDecal(g, ctx, cx + (ctx.rng() - 0.5) * (len * 0.5), h * 0.62, zc + 0.073, 0.44, h * 0.55, 0 + (ctx.rng() * 4 | 0));
    }
  }
  // 端の柱
  for (const pz of f.pillars || []) {
    const x = lx(pz);
    const ph = h + 0.07;
    g.add(box(0.19, ph, 0.22, M.concrete, { x, y: ph / 2, z: zc, tile: 1 }));
    g.add(box(0.25, 0.06, 0.28, M.concreteDark, { x, y: ph + 0.03, z: zc, tile: 1 }));
  }
  // 門柱
  for (const p of f.posts || []) {
    const x = lx(p.dz), ph = p.h ?? 1.68, pz = zc;
    const pw = 0.24, pd = 0.2;
    const pm = M[p.mat || 'concrete'];
    g.add(box(pw, ph, pd, pm, { x, y: ph / 2, z: pz, tile: 1 }));
    g.add(box(pw + 0.05, 0.11, pd + 0.05, M.concreteDark, { x, y: 0.055, z: pz, tile: 1 }));
    // 縦の目地（化粧モルタル風の線）
    g.add(box(0.02, ph - 0.16, 0.012, M.concreteDark, { x: x - 0.05, y: ph / 2 + 0.04, z: pz + pd / 2 + 0.002, cast: false }));
    g.add(box(0.02, ph - 0.16, 0.012, M.concreteDark, { x: x + 0.05, y: ph / 2 + 0.04, z: pz + pd / 2 + 0.002, cast: false }));
    const fzFront = pz + pd / 2;
    if (p.light) {
      // 笠付きポストライト（柱頂部）
      g.add(box(0.22, 0.035, 0.22, M.metalDark, { x, y: ph + 0.018, z: pz }));
      g.add(box(0.125, 0.16, 0.125, M.emissiveWarm, { x, y: ph + 0.115, z: pz, cast: false }));
      g.add(box(0.2, 0.028, 0.2, M.metalDark, { x, y: ph + 0.21, z: pz }));
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        g.add(box(0.018, 0.16, 0.018, M.metalDark, { x: x + sx * 0.062, y: ph + 0.115, z: pz + sz * 0.062, cast: false }));
      }
      addGlow(g, x, ph + 0.11, pz + 0.08, 0.95, 1.55);
    } else {
      g.add(box(pw + 0.09, 0.07, pd + 0.09, M[p.cap || 'concreteDark'], { x, y: ph + 0.035, z: pz, tile: 1 }));
    }
    if (p.plate) {
      const pl = p.plate;
      if (pl.type === 'v') addPlate(g, ctx, x, pl.y ?? ph - 0.44, fzFront + 0.006, 0.105, 0.275, plateCellV((pl.cell ?? 0) % 3, (pl.cell ?? 0) % 8));
      else addPlate(g, ctx, x, pl.y ?? ph - 0.76, fzFront + 0.006, 0.21, 0.1, plateCellH(pl.cell ?? 0));
    }
    if (p.secondPlate) addPlate(g, ctx, x, p.secondPlate.y, fzFront + 0.006, 0.19, 0.09, plateCellH(p.secondPlate.cell));
    if (p.mail) {
      g.add(box(0.25, 0.31, 0.06, M[p.mail], { x, y: 1.2, z: fzFront + 0.03, tile: 1 }));
      g.add(box(0.18, 0.07, 0.012, M.metalDark, { x, y: 1.28, z: fzFront + 0.062, cast: false }));
      g.add(box(0.21, 0.012, 0.01, M.metalDark, { x, y: 1.17, z: fzFront + 0.062, cast: false }));
      addPlate(g, ctx, x, 1.09, fzFront + 0.061, 0.15, 0.048, plateCellH(2));
    }
    if (p.intercom) {
      g.add(box(0.11, 0.16, 0.03, M.plasticWhite, { x, y: 1.42, z: fzFront + 0.015, cast: false }));
      g.add(box(0.035, 0.035, 0.012, M.metalDark, { x, y: 1.455, z: fzFront + 0.035, cast: false }));
      g.add(box(0.06, 0.012, 0.01, M.metalDark, { x, y: 1.385, z: fzFront + 0.035, cast: false }));
    }
    // ポストまわりの汚れ
    addDecal(g, ctx, x + 0.02, 0.5, pz + pd / 2 + 0.003, 0.26, 0.7, 4 + (ctx.rng() * 2 | 0));
  }
  // 門扉
  const gate = f.gate;
  if (gate) {
    const gx = lx(gate.dz), gw = gate.w, gh = gate.h, gz = zc;
    const gmat = gate.type === 'wood' ? (M[gate.mat || 'woodBrown']) : M.metalDark;
    const y0 = 0.2;
    const fw = 0.045;
    g.add(box(gw, 0.055, 0.045, gmat, { x: gx, y: y0, z: gz }));
    g.add(box(gw, 0.055, 0.045, gmat, { x: gx, y: y0 + gh - 0.03, z: gz }));
    g.add(box(fw, gh, 0.045, gmat, { x: gx - gw / 2 + fw / 2, y: y0 + gh / 2, z: gz }));
    g.add(box(fw, gh, 0.045, gmat, { x: gx + gw / 2 - fw / 2, y: y0 + gh / 2, z: gz }));
    if (gate.type === 'iron') {
      const nb = Math.max(6, Math.round(gw / 0.115));
      for (let i = 1; i < nb; i++) {
        const px = gx - gw / 2 + gw * i / nb;
        g.add(box(0.018, gh - 0.06, 0.018, gmat, { x: px, y: y0 + gh / 2, z: gz, cast: false }));
      }
      g.add(box(gw - 0.06, 0.03, 0.022, gmat, { x: gx, y: y0 + gh * 0.55, z: gz, cast: false }));
    } else {
      g.add(box(gw - 0.06, gh - 0.05, 0.035, gmat, { x: gx, y: y0 + gh / 2, z: gz, tile: 1 }));
      for (let i = 1; i < 5; i++) {
        const px = gx - gw / 2 + gw * i / 5;
        g.add(box(0.015, gh - 0.08, 0.012, M.woodDark, { x: px, y: y0 + gh / 2, z: gz + 0.024, cast: false }));
      }
      g.add(box(gw - 0.1, 0.06, 0.02, M.woodDark, { x: gx, y: y0 + 0.42, z: gz + 0.03, cast: false }));
      g.add(box(gw - 0.1, 0.06, 0.02, M.woodDark, { x: gx, y: y0 + gh - 0.42, z: gz + 0.03, cast: false }));
      g.add(box(0.03, 0.16, 0.03, M.chrome, { x: gx + gw / 2 - 0.15, y: y0 + 0.8, z: gz + 0.045, cast: false }));
    }
  }
  // 門の中のステップ（門扉の有無にかかわらず）
  if (f.posts && f.posts.length >= 2 && f.step !== false) {
    const xs = f.posts.map((p) => lx(p.dz));
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    g.add(box(x1 - x0 - 0.08, 0.13, 0.2, M.concrete, { x: (x0 + x1) / 2, y: 0.065, z: zc - 0.06, tile: 1 }));
  }
  // 塀沿いの小物（需要があれば）
  if (f.stand) addStand(g, ctx, lx(f.stand));
  if (f.pots) for (const p of f.pots) addPot(g, ctx, lx(p.dz), 0.16, zc - 0.24, p.kind ?? 0);
}

// ============================================================
// 家屋 1 棟
// ============================================================

function buildHouse(ctx, cfg) {
  const { M } = ctx;
  const g = new THREE.Group();
  const side = cfg.side;
  const lx = (dz) => dz * side;
  const w = cfg.w, d = cfg.d, H = cfg.H;
  const bandY = cfg.bandY ?? 2.72;
  const wall1Mat = cfg.wallMul1 ? tintMat(ctx, cfg.wall1, cfg.wallMul1) : M[cfg.wall1];
  const wall2Mat = cfg.wallMul2 ? tintMat(ctx, cfg.wall2, cfg.wallMul2) : M[cfg.wall2];
  const trimMat = M[cfg.trim || 'woodDark'];
  const roofMat = M[cfg.roof.mat];
  const gableMat = M[cfg.gableMat || cfg.wall2];
  // --- 基礎・1F・2F 壁 ---
  g.add(box(w + 0.03, 0.34, d + 0.03, M.concreteDark, { x: 0, y: 0.17, z: -d / 2, tile: 1 }));
  const y0 = 0.30, h1 = bandY - y0;
  g.add(box(w, h1, d, wall1Mat, { x: 0, y: y0 + h1 / 2, z: -d / 2, tile: 1 }));
  g.add(box(w + 0.05, 0.14, d + 0.05, trimMat, { x: 0, y: bandY, z: -d / 2, tile: 1 }));
  const h2 = H - bandY - 0.07;
  const y2c = (bandY + 0.07 + H) / 2;
  if (cfg.balcony) {
    const b = cfg.balcony;
    const bd = b.bd ?? 0.36;
    const xa = lx(b.dz - b.w / 2), xb = lx(b.dz + b.w / 2);
    const x0 = Math.min(xa, xb), x1 = Math.max(xa, xb);
    addBalcony(g, ctx, cfg, lx, x0, x1, bd, h2, y2c, wall2Mat);
  } else {
    g.add(box(w, h2, d, wall2Mat, { x: 0, y: y2c, z: -d / 2, tile: 1 }));
  }
  // --- 化粧材（隅木・下見板の押縁・真壁風の柱） ---
  if (cfg.battens1) {
    const n = Math.max(3, Math.round(h1 / 0.44));
    for (let i = 1; i < n; i++) {
      g.add(box(w - 0.04, 0.035, 0.035, trimMat, { x: 0, y: y0 + h1 * i / n, z: 0.012, cast: false }));
    }
  }
  if (cfg.battens2 && !cfg.balcony) {
    const n = Math.max(3, Math.round(h2 / 0.44));
    for (let i = 1; i < n; i++) {
      g.add(box(w - 0.04, 0.035, 0.035, trimMat, { x: 0, y: bandY + 0.07 + h2 * i / n, z: 0.012, cast: false }));
    }
  }
  if (cfg.battens2 && cfg.balcony) {
    const b = cfg.balcony;
    const xa = lx(b.dz - b.w / 2), xb = lx(b.dz + b.w / 2);
    const x0 = Math.min(xa, xb), x1 = Math.max(xa, xb);
    const n = Math.max(3, Math.round(h2 / 0.44));
    for (let i = 1; i < n; i++) {
      const yy = bandY + 0.07 + h2 * i / n;
      if (x0 + w / 2 > 0.2) g.add(box(x0 + w / 2, 0.035, 0.035, trimMat, { x: (-w / 2 + x0) / 2, y: yy, z: 0.012, cast: false }));
      if (w / 2 - x1 > 0.2) g.add(box(w / 2 - x1, 0.035, 0.035, trimMat, { x: (x1 + w / 2) / 2, y: yy, z: 0.012, cast: false }));
    }
  }
  if (cfg.timber2) {
    // 真壁風の縦柱
    const n = Math.max(2, Math.round(w / 2.2));
    for (let i = 0; i <= n; i++) {
      const px = -w / 2 + 0.08 + (w - 0.16) * i / n;
      g.add(box(0.11, h2, 0.055, trimMat, { x: px, y: y2c, z: 0.022, tile: 1 }));
    }
    g.add(box(w, 0.1, 0.06, trimMat, { x: 0, y: H - 0.14, z: 0.022, tile: 1 }));
  }
  if (cfg.trim !== 'none') {
    for (const s of [-1, 1]) {
      g.add(box(0.11, bandY - 0.3, 0.055, trimMat, { x: s * (w / 2 - 0.055), y: 0.3 + (bandY - 0.3) / 2, z: 0.012, tile: 1 }));
      g.add(box(0.11, h2, 0.055, trimMat, { x: s * (w / 2 - 0.055), y: y2c, z: 0.012, tile: 1 }));
    }
  }
  // --- 屋根 ---
  const S = { ...cfg.roof, w, d, H, ovB: cfg.roof.ovB ?? 0.45, ovF: cfg.roof.ovF ?? 0.6 };
  const C = { roofMat, gableMat, wall2Mat, trimMat, M, rng: ctx.rng };
  let roofInfo;
  if (cfg.roof.type === 'gableSide') roofInfo = roofGableSide(g, ctx, S, C);
  else if (cfg.roof.type === 'gableFront') roofInfo = roofGableFront(g, ctx, S, C);
  else if (cfg.roof.type === 'hip') roofInfo = roofHip(g, ctx, S, C);
  else if (cfg.roof.type === 'shed') roofInfo = roofShed(g, ctx, S, C);
  else roofInfo = roofFlat(g, ctx, S, C);
  // --- 1階庇 ---
  for (const hs of cfg.hisashi || []) {
    addHisashi(g, ctx, lx(hs.dz0), lx(hs.dz1), hs);
  }
  // --- 窓・ドア ---
  for (const wc of cfg.windows || []) {
    let y = wc.y, ww = wc.w, hh = wc.h;
    if (wc.eave) { // 軒下の小窓（2F壁天端の直下に合わせる）
      y = Math.min(y ?? 99, H - hh / 2 - 0.14);
    }
    if (ww < 0.5) ww = 0.5;
    addWindow(g, ctx, lx(wc.dz), { ...wc, y, w: ww, h: hh });
  }
  if (cfg.door) {
    const dc = cfg.door;
    addDoor(g, ctx, lx(dc.dz), dc);
    if (dc.light !== false) {
      const dw = dc.w || (dc.style === 'sliding' ? 1.66 : 0.94);
      const ls = dc.lampSide ?? -1;
      const lxp = lx(dc.dz) + ls * (dw / 2 + 0.3);
      if (dc.pointLight) addPointLight(g, lxp, 2.12, 0.24, dc.pointLight, dc.pointDist ?? 6.5);
    }
  }
  // --- 塀・門柱 ---
  for (const f of cfg.fronts || []) buildFront(g, ctx, cfg, f, lx);
  // --- 壁面の生活ディテール ---
  const ex = cfg.extras || {};
  if (ex.meter !== undefined) addMeter(g, ctx, lx(ex.meter), ex.meterY ?? 1.78);
  if (ex.intercom !== undefined) addIntercom(g, ctx, lx(ex.intercom), ex.intercomY ?? 1.4);
  if (ex.mail !== undefined && ex.mail !== null) addMailbox(g, ctx, lx(ex.mail), ex.mailY ?? 1.22, ex.mailMat || 'mailboxSilver');
  if (ex.gas !== undefined) addGas(g, ctx, lx(ex.gas));
  if (ex.heater !== undefined) addHeater(g, ctx, lx(ex.heater), ex.heaterY ?? 1.62);
  if (ex.vent !== undefined) {
    for (const v of (Array.isArray(ex.vent[0]) ? ex.vent : [ex.vent])) addVent(g, ctx, lx(v[0]), v[1] ?? 2.2, v[2] || 'metalGalvanized');
  }
  if (ex.acPipe !== undefined) addAcPipe(g, ctx, lx(ex.acPipe), ex.acPipeY0 ?? 0.55, ex.acPipeY1 ?? 3.25);
  if (ex.fg !== undefined) addFg(g, ctx, lx(ex.fg));
  if (ex.stand !== undefined) addStand(g, ctx, lx(ex.stand), ex.standKinds || [0, 1, 2]);
  if (ex.sleeve !== undefined) addSleeve(g, ctx, lx(ex.sleeve), ex.sleeveY ?? 0.55);
  if (ex.umbrella !== undefined) addUmbrellaStand(g, ctx, lx(ex.umbrella));
  if (ex.antenna) addAntenna(g, ctx, ex.antenna.x, ex.antenna.y, ex.antenna.z);
  if (ex.ventPipe) addVentPipe(g, ctx, ex.ventPipe.x, ex.ventPipe.y, ex.ventPipe.z);
  if (ex.light) addPointLight(g, lx(ex.light.dz), ex.light.y, ex.light.z, ex.light.intensity, ex.light.dist);
  // --- 壁・基礎の汚れデカール（自動） ---
  const dn = cfg.decals ?? 4;
  for (let i = 0; i < dn; i++) {
    const k = i % 5;
    if (k === 0 || k === 1) {
      // 軒下からの雨だれ（隅付近）
      const sx = (k === 0 ? -1 : 1) * (w / 2 - 0.45) + (ctx.rng() - 0.5) * 0.2;
      addDecal(g, ctx, sx, H - 1.0, 0.014, 0.36, 1.75, 0 + (ctx.rng() * 4 | 0));
    } else if (k === 2) {
      // 基礎際の湿気・苔
      const sx = (ctx.rng() - 0.5) * (w - 1.6);
      addDecal(g, ctx, sx, 0.52, 0.014, 1.0, 0.7, 4 + (ctx.rng() * 2 | 0));
    } else if (k === 3) {
      // 2F 壁面の色ムラ・筋
      const sx = (ctx.rng() - 0.5) * (w - 1.4);
      addDecal(g, ctx, sx, bandY + 1.0, 0.014, 0.5, 1.5, 0 + (ctx.rng() * 4 | 0));
    } else {
      // 1F 壁の汚れ
      const sx = (ctx.rng() - 0.5) * (w - 1.4);
      addDecal(g, ctx, sx, 0.95, 0.014, 0.7, 1.0, 4 + (ctx.rng() * 2 | 0));
    }
  }
  if (ex.drip) {
    for (const dzp of ex.drip) addDecal(g, ctx, lx(dzp), 1.4, 0.014, 0.4, 1.5, 6 + (ctx.rng() * 2 | 0));
  }
  // 配置してベイク
  placeOnSide(g, cfg.z, cfg.side, cfg.lat, 0);
  bakeGroup(g, ctx);
}

const tintCache = new Map();
function tintMat(ctx, key, mul) {
  const id = key + '|' + mul;
  if (tintCache.has(id)) return tintCache.get(id);
  const m = ctx.M[key].clone();
  if (m.color) m.color.multiplyScalar(mul);
  m.needsUpdate = true;
  tintCache.set(id, m);
  return m;
}

// ============================================================
// 庭付き区画（低い塀・門柱・奥の板塀・物置・土）
// ============================================================
function buildGarden(ctx, cfg) {
  const { M } = ctx;
  const g = new THREE.Group();
  const side = cfg.side;
  const lx = (dz) => dz * side;
  const w = cfg.w;
  // 土の面
  g.add(box(w - 0.04, 0.07, 1.72, M.soil, { x: 0, y: 0.02, z: -0.94, tile: 1 }));
  // 奥の板塀
  const bz = -1.8;
  g.add(box(w + 0.04, 1.66, 0.05, M.woodDark, { x: 0, y: 0.89, z: bz, tile: 1 }));
  for (const yy of [0.5, 1.35]) g.add(box(w, 0.07, 0.04, M.woodWeathered, { x: 0, y: yy, z: bz + 0.045, tile: 1 }));
  g.add(box(w + 0.08, 0.055, 0.13, M.woodDark, { x: 0, y: 1.75, z: bz, tile: 1 }));
  for (const px of [-w / 2 + 0.08, 0, w / 2 - 0.08]) g.add(box(0.1, 1.76, 0.11, M.woodDark, { x: px, y: 0.88, z: bz + 0.02, tile: 1 }));
  // 左右の境の板塀
  for (const s of [-1, 1]) {
    g.add(box(0.045, 1.55, 1.72, M.woodWeathered, { x: s * (w / 2 - 0.03), y: 0.8, z: -0.94, tile: 1 }));
    g.add(box(0.09, 1.58, 0.09, M.woodDark, { x: s * (w / 2 - 0.03), y: 0.8, z: -0.1, tile: 1 }));
  }
  // 前面の低い塀 + 門柱
  const fcb = { type: 'block', h: cfg.h ?? 1.12, mat: cfg.mat || 'blockWall', cap: 'concrete', lat: 2.36, span: cfg.span, gaps: cfg.gaps || [], gate: cfg.gate, pillars: cfg.pillars };
  buildFront(g, ctx, { lat: 2.36 }, frontBlock(fcb), lx);
  // 物置
  if (cfg.shed) {
    const sh = cfg.shed;
    const sx = lx(sh.dz), sz = -1.15;
    g.add(box(1.02, 1.3, 0.68, M.roofMetal, { x: sx, y: 0.68, z: sz, tile: 1 }));
    g.add(box(1.12, 0.055, 0.8, M.metalRust, { x: sx, y: 1.37, z: sz, rx: -0.1, tile: 1 }));
    g.add(box(0.05, 1.28, 0.04, M.woodDark, { x: sx - 0.5, y: 0.66, z: sz + 0.35, tile: 1 }));
    g.add(box(0.05, 1.28, 0.04, M.woodDark, { x: sx + 0.5, y: 0.66, z: sz + 0.35, tile: 1 }));
    g.add(box(0.44, 1.14, 0.03, M.woodWeathered, { x: sx - 0.24, y: 0.66, z: sz + 0.36, tile: 1 }));
    g.add(box(0.44, 1.14, 0.03, M.woodWeathered, { x: sx + 0.24, y: 0.66, z: sz + 0.36, tile: 1 }));
    g.add(box(0.05, 0.14, 0.03, M.metalDark, { x: sx + 0.02, y: 0.74, z: sz + 0.385, cast: false }));
    g.add(box(1.0, 0.12, 0.7, M.concreteDark, { x: sx, y: 0.06, z: sz, tile: 1 }));
  }
  // 飛び石
  if (cfg.steps) {
    for (const st of cfg.steps) {
      g.add(cyl(0.17, 0.19, 0.055, M.stone, { x: lx(st.dz), y: 0.1, z: st.z ?? -0.72, radialSegments: 8, tile: 1 }));
    }
  }
  placeOnSide(g, cfg.z, cfg.side, 2.36, 0);
  bakeGroup(g, ctx);
}
const HOUSES = [
  // ===================== 右側 (side = +1) =====================
  {
    id: 'R1', side: 1, z: 24.9, w: 9.0, d: 7.8, lat: 2.62, H: 5.15, bandY: 2.72,
    wall1: 'mortarWarm', wall2: 'plasterWhite', trim: 'woodDark',
    roof: { type: 'hip', mat: 'roofTileDark', pitch: 0.43, ovZ: 0.62, ovX: 0.42, downspout: -1, moss: 1 },
    hisashi: [{ dz0: -4.4, dz1: -0.3, mat: 'roofTileDark' }],
    door: { dz: 1.95, style: 'sliding', light: false, step: true, canopy: true, slitLit: 3, mat: 'woodBrown' },
    windows: [
      { dz: -2.7, y: 1.2, w: 2.0, h: 1.95, lit: 3, style: 'sweep', curtain: 'shoji', frame: 'wood' },
      { dz: 0.25, y: 1.45, w: 1.3, h: 1.05, lit: 2, lattice: true, frame: 'wood' },
      { dz: -2.5, y: 3.78, w: 1.7, h: 1.05, lit: 2, curtain: 'curtain' },
      { dz: 0.2, y: 3.78, w: 1.15, h: 1.0, lit: 0, glass: 'blue' },
      { dz: 2.2, y: 3.78, w: 1.25, h: 1.0, lit: 0, glass: 'blue' },
      { dz: 3.3, y: 4.86, w: 0.72, h: 0.4, lit: 0 },
    ],
    fronts: [frontBlock({
      type: 'block', h: 1.55, mat: 'blockWall', cap: 'concrete',
      span: [-4.48, 4.48], gaps: [[-1.75, -0.05]],
      gate: { dz: 1.95, w: 1.86, type: 'none', postH: 1.72, postMat: 'concrete', light: 'R', cell: 3, addr: 0, mail: 'mailboxSilver' },
    })],
    extras: {
      meter: 0.5, gas: 3.45, vent: [-3.6, 2.2], acPipe: 4.25, fg: 3.86, sleeve: 0.25,
      antenna: { x: -0.8, y: 7.0, z: -3.4 },
    },
    decals: 5,
  },
  {
    id: 'R2', side: 1, z: 17.1, w: 5.8, d: 7.2, lat: 2.52, H: 5.0, bandY: 2.72,
    wall1: 'mortarGray', wall2: 'mortarCream', trim: 'woodDark',
    roof: { type: 'gableFront', mat: 'roofTile', pitch: 0.46, ovX: 0.5, ovF: 0.62, ovB: 0.35, downspout: -1, moss: 1 },
    gableMat: 'mortarCream', gableVent: true,
    balcony: {
      dz: 0.0, w: 2.9, bd: 0.36, lit: 2, curtain: 'curtain',
      futons: [{ dx: 0.55, w: 0.7, h: 0.9 }],
      futonPole: { dx: -0.6 },
      cloths: [
        { dx: 0.2, w: 0.4, h: 0.58, mat: 'clothWhite' },
        { dx: 0.72, w: 0.42, h: 0.62, mat: 'clothBlue' },
        { dx: 1.12, w: 0.34, h: 0.5, mat: 'clothWhite' },
      ],
    },
    door: { dz: 2.0, style: 'wood', light: true, step: true, canopy: false, mat: 'woodBrown', slot: true, pointLight: 18, pointDist: 6.5 },
    windows: [
      { dz: -1.85, y: 1.52, w: 1.5, h: 1.15, lit: 3, lattice: true, frame: 'wood' },
      { dz: 2.2, y: 3.74, w: 0.95, h: 0.95, lit: 0, glass: 'blue' },
    ],
    fronts: [],
    extras: { meter: 0.82, intercom: 1.38, mail: 2.66, mailMat: 'mailboxSilver', vent: [-0.5, 2.2], fg: -0.9, stand: -2.55, standKinds: [0, 1, 2] },
    decals: 4,
  },
  {
    id: 'R3', side: 1, z: 7.8, w: 6.6, d: 7.4, lat: 2.62, H: 5.05, bandY: 2.70,
    wall1: 'woodDark', wall2: 'mortarWeathered', trim: 'woodDark', battens1: true,
    roof: { type: 'gableSide', mat: 'roofTileBrown', pitch: 0.44, ov: 0.66, ovB: 0.45, ovX: 0.34, downspout: 1, moss: 1 },
    gableMat: 'woodWeathered',
    hisashi: [{ dz0: 1.15, dz1: 3.25, mat: 'roofTileBrown' }],
    door: { dz: 2.3, style: 'wood', light: false, step: true, canopy: false, mat: 'woodBrown', noren: true },
    windows: [
      { dz: -2.45, y: 1.55, w: 1.4, h: 1.15, lit: 1, curtain: 'curtain', grille: true },
      { dz: -0.15, y: 1.55, w: 1.35, h: 1.0, lit: 2, lattice: true, frame: 'wood' },
      { dz: 1.05, y: 1.62, w: 0.8, h: 0.72, lit: 4, grille: true },
      { dz: -2.2, y: 3.72, w: 1.6, h: 1.05, lit: 0, glass: 'blue' },
      { dz: 0.0, y: 3.72, w: 1.15, h: 1.0, lit: 0, glass: 'dark' },
      { dz: 2.1, y: 3.72, w: 1.25, h: 1.0, lit: 0, glass: 'dark' },
    ],
    fronts: [frontBlock({
      type: 'block', h: 1.42, mat: 'blockWall', cap: 'concrete',
      span: [-3.28, 3.28], gaps: [[-1.6, 1.1]],
      gate: { dz: 2.35, w: 1.3, type: 'iron', postH: 1.66, postMat: 'mortarWarm', gateH: 1.22, light: 'R', cell: 5, addr: 1, mail: 'mailboxSilver' },
    })],
    extras: { meter: -1.35, intercom: 1.58, vent: [-0.5, 2.2], acPipe: 3.16 },
    decals: 5,
  },
  {
    id: 'R4', side: 1, z: 0.8, w: 6.8, d: 7.6, lat: 2.50, H: 5.2, bandY: 2.72,
    wall1: 'mortarCream', wall2: 'woodBrown', trim: 'woodDark', battens2: true,
    roof: { type: 'hip', mat: 'roofTile', pitch: 0.42, ovZ: 0.60, ovX: 0.40, downspout: 1, moss: 1 },
    hisashi: [{ dz0: -2.1, dz1: 3.35, mat: 'roofTile' }],
    door: { dz: -0.95, style: 'sliding', light: true, step: true, canopy: false, slitLit: 2, mat: 'woodBrown', lampSide: -1, pointLight: 0, pointDist: 5 },
    windows: [
      { dz: 1.5, y: 1.2, w: 2.0, h: 1.9, lit: 2, style: 'sweep', curtain: 'shoji', frame: 'wood' },
      { dz: 3.0, y: 1.55, w: 0.7, h: 0.95, lit: 0, glass: 'dark', lattice: true, frame: 'wood' },
      { dz: -1.8, y: 3.78, w: 1.5, h: 1.05, lit: 3, curtain: 'curtain' },
      { dz: 0.6, y: 3.78, w: 1.3, h: 1.0, lit: 0, glass: 'blue' },
      { dz: 2.4, y: 3.78, w: 1.15, h: 1.0, lit: 0, glass: 'dark' },
      { dz: -0.7, y: 4.8, w: 0.72, h: 0.4, lit: 0 },
    ],
    fronts: [frontBlock({
      type: 'block', h: 1.3, mat: 'blockWall', cap: 'concrete',
      span: [-3.4, -2.05], pillars: [-2.05],
    })],
    extras: { meter: 0.27, intercom: -0.02, vent: [-3.05, 2.2], sleeve: 3.2 },
    decals: 5,
  },
  {
    id: 'R5', side: 1, z: -6.25, w: 6.7, d: 7.8, lat: 2.50, H: 4.95, bandY: 2.70,
    wall1: 'mortarWeathered', wall2: 'mortarCream', trim: 'woodDark',
    roof: { type: 'gableFront', mat: 'roofTileDark', pitch: 0.45, ovX: 0.48, ovF: 0.6, ovB: 0.35, downspout: 1, moss: 1 },
    gableMat: 'mortarCream',
    balcony: {
      dz: -0.3, w: 2.4, bd: 0.36, lit: 1, curtain: 'curtain',
      futons: [{ dx: 0.55, w: 0.68, h: 0.9 }],
      cloths: [
        { dx: -0.55, w: 0.4, h: 0.58, mat: 'clothBlue' },
        { dx: -0.05, w: 0.38, h: 0.55, mat: 'clothWhite' },
        { dx: 0.85, w: 0.34, h: 0.5, mat: 'clothWhite' },
      ],
    },
    hisashi: [{ dz0: 1.35, dz1: 3.3, mat: 'roofMetal', depth: 0.6, pitch: 0.42 }],
    door: { dz: 2.15, style: 'iron', light: true, step: true, canopy: false, mat: 'metalDark', pointLight: 14, pointDist: 5.5 },
    windows: [
      { dz: -1.05, y: 1.62, w: 1.2, h: 0.95, lit: 2, lattice: true, frame: 'wood' },
      { dz: -2.7, y: 1.6, w: 1.0, h: 1.0, lit: 0, glass: 'blue', grille: true },
      { dz: 2.4, y: 3.72, w: 0.95, h: 0.95, lit: 0, glass: 'blue' },
    ],
    fronts: [],
    extras: { meter: 2.98, intercom: 2.76, mail: 2.76, mailY: 1.14, gas: 1.05, vent: [1.25, 2.25], acPipe: 3.2 },
    decals: 4,
  },
  {
    id: 'R6', side: 1, z: -13.5, w: 7.2, d: 8.0, lat: 2.58, H: 5.15, bandY: 2.72,
    wall1: 'woodDark', wall2: 'mortarWeathered', trim: 'woodDark', battens1: true,
    roof: { type: 'gableSide', mat: 'roofTileDark', pitch: 0.42, ov: 0.68, ovB: 0.45, ovX: 0.36, downspout: -1, moss: 1 },
    gableMat: 'woodWeathered',
    hisashi: [{ dz0: -3.5, dz1: -0.5, mat: 'roofTileDark' }],
    door: { dz: 2.3, style: 'sliding', light: false, step: true, canopy: false, slitLit: 3, mat: 'woodRed' },
    windows: [
      { dz: -2.3, y: 1.66, w: 1.5, h: 1.1, lit: 2, curtain: 'curtain', grille: true },
      { dz: 0.45, y: 1.55, w: 1.2, h: 1.0, lit: 3, lattice: true, frame: 'wood' },
      { dz: -2.3, y: 3.82, w: 1.6, h: 1.05, lit: 3, curtain: 'curtain' },
      { dz: -0.3, y: 3.82, w: 1.2, h: 1.0, lit: 0, glass: 'dark' },
      { dz: 2.0, y: 3.82, w: 1.35, h: 1.0, lit: 0, glass: 'blue' },
      { dz: 3.05, y: 4.74, w: 0.7, h: 0.4, lit: 0 },
    ],
    fronts: [
      frontBlock({ type: 'block', h: 1.78, mat: 'blockWallMoss', cap: 'concrete', span: [-3.6, -1.6], pillars: [-1.6] }),
      frontBlock({
        type: 'wood', h: 1.74, mat: 'woodWeathered', cap: 'woodDark', span: [-1.6, 3.6],
        gate: { dz: 2.3, w: 1.86, type: 'wood', postH: 1.66, postMat: 'woodDark', gateH: 1.25, light: 'L', cell: 6, addr: 2, mail: 'mailboxRed' },
      }),
    ],
    extras: {
      meter: -1.2, heater: -0.65, vent: [-3.3, 2.25], acPipe: -3.45,
      light: { dz: 1.25, y: 1.62, z: 0.32, intensity: 16, dist: 6.5 },
    },
    decals: 5,
  },
  {
    id: 'R7', side: 1, z: -21.1, w: 7.4, d: 8.2, lat: 2.60, H: 5.1, bandY: 2.72,
    wall1: 'mortarWarm', wall2: 'mortarCream', trim: 'woodDark',
    roof: { type: 'hip', mat: 'roofTileBrown', pitch: 0.42, ovZ: 0.62, ovX: 0.40, downspout: 1, moss: 1 },
    hisashi: [{ dz0: 0.0, dz1: 3.55, mat: 'roofTileBrown' }],
    door: { dz: -1.55, style: 'wood', light: false, step: true, canopy: false, mat: 'woodBrown' },
    windows: [
      { dz: 0.8, y: 1.55, w: 1.7, h: 1.15, lit: 2, curtain: 'curtain', grille: true },
      { dz: 2.65, y: 1.52, w: 1.1, h: 0.95, lit: 0, glass: 'dark' },
      { dz: -3.0, y: 1.58, w: 1.0, h: 0.95, lit: 0, glass: 'dark', lattice: true, frame: 'wood' },
      { dz: -2.4, y: 3.78, w: 1.55, h: 1.05, lit: 3, curtain: 'curtain' },
      { dz: -0.2, y: 3.78, w: 1.2, h: 1.0, lit: 0, glass: 'blue' },
      { dz: 2.1, y: 3.78, w: 1.55, h: 1.05, lit: 2, curtain: 'curtain' },
      { dz: 3.25, y: 4.72, w: 0.7, h: 0.4, lit: 0 },
    ],
    fronts: [frontBlock({
      type: 'block', h: 1.58, mat: 'blockWallMoss', cap: 'concrete',
      span: [-3.68, 3.68],
      gate: { dz: -1.6, w: 1.36, type: 'wood', postH: 1.68, postMat: 'mortarWarm', gateH: 1.3, light: 'R', cell: 8, addr: 0, mail: 'mailboxSilver' },
    })],
    extras: { meter: -0.42, gas: 1.85, heater: 3.44, vent: [-2.9, 2.25], acPipe: -3.55, sleeve: -2.7 },
    decals: 5,
  },
  {
    id: 'R8', side: 1, z: -28.9, w: 7.6, d: 8.0, lat: 2.62, H: 4.9, bandY: 2.72,
    wall1: 'roofMetal', wallMul1: 0.82, wall2: 'mortarWeathered', trim: 'woodDark',
    roof: { type: 'shed', mat: 'roofTileDark', pitch: 0.27, ov: 0.62, ovX: 0.36, downspout: 1, moss: 1 },
    hisashi: [],
    door: { dz: -1.55, style: 'iron', light: false, step: true, canopy: false, mat: 'metalDark' },
    windows: [
      { dz: 0.3, y: 1.55, w: 1.4, h: 1.05, lit: 2, lattice: true, frame: 'wood' },
      { dz: -3.1, y: 1.55, w: 1.1, h: 1.0, lit: 0, glass: 'blue', grille: true },
      { dz: -2.2, y: 3.68, w: 1.6, h: 1.0, lit: 0, glass: 'blue' },
      { dz: 0.0, y: 3.68, w: 1.25, h: 1.0, lit: 0, glass: 'dark' },
      { dz: 1.9, y: 3.68, w: 1.15, h: 1.0, lit: 0, glass: 'dark' },
      { dz: -0.9, y: 4.5, w: 0.7, h: 0.38, lit: 0 },
    ],
    fronts: [frontBlock({
      type: 'mortar', h: 1.45, mat: 'mortarGray', cap: 'concrete',
      span: [-3.8, 1.07],
      gate: { dz: -1.55, w: 1.3, type: 'iron', postH: 1.62, postMat: 'mortarWarm', gateH: 1.24, light: 'L', cell: 10, addr: 1, mail: 'mailboxRed' },
    })],
    extras: { meter: 1.6, vent: [1.75, 2.25], acPipe: -3.72, ventPipe: { x: 1.2, y: 5.5, z: -3.0 } },
    decals: 5,
  },
  {
    id: 'R9', side: 1, z: -36.9, w: 7.8, d: 8.2, lat: 2.56, H: 5.55, bandY: 2.74,
    wall1: 'woodWeathered', wall2: 'plasterWhite', trim: 'woodDark', battens1: true, timber2: true,
    roof: { type: 'flat', mat: 'concrete', downspout: 1, bulkhead: { x: 1.6, z: -5.0, w: 1.8, h: 1.25, d: 1.5 } },
    hisashi: [{ dz0: 1.0, dz1: 3.6, mat: 'roofTile' }],
    door: { dz: -0.35, style: 'wood', light: false, step: true, canopy: true, mat: 'woodRed' },
    windows: [
      { dz: 1.7, y: 1.55, w: 1.5, h: 1.1, lit: 3, curtain: 'curtain', grille: true },
      { dz: -2.7, y: 1.55, w: 1.1, h: 1.0, lit: 0, glass: 'blue' },
      { dz: -2.0, y: 3.82, w: 1.5, h: 1.05, lit: 0, glass: 'dark' },
      { dz: 0.2, y: 3.82, w: 1.25, h: 1.0, lit: 2, curtain: 'curtain' },
      { dz: 2.2, y: 3.82, w: 1.5, h: 1.05, lit: 0, glass: 'blue' },
      { dz: 3.35, y: 5.2, w: 0.7, h: 0.4, lit: 0 },
    ],
    fronts: [frontBlock({
      type: 'block', h: 1.5, mat: 'blockWall', cap: 'concrete',
      span: [-3.9, 3.9],
      gate: { dz: -0.35, w: 1.38, type: 'wood', postH: 1.7, postMat: 'concrete', gateH: 1.32, light: 'L', cell: 12, addr: 0, mail: 'mailboxSilver' },
    })],
    extras: { meter: -1.72, intercom: 0.76, heater: 3.2, vent: [-2.95, 2.25], acPipe: 3.78, antenna: { x: 1.6, y: 7.05, z: -5.0 } },
    decals: 5,
  },
  {
    id: 'R10', side: 1, z: -45.05, w: 8.0, d: 8.2, lat: 2.60, H: 5.05, bandY: 2.72,
    wall1: 'mortarGray', wall2: 'woodDark', trim: 'woodDark', battens2: true,
    roof: { type: 'hip', mat: 'roofTile', pitch: 0.43, ovZ: 0.6, ovX: 0.4, downspout: -1, moss: 1 },
    hisashi: [{ dz0: 0.1, dz1: 2.1, mat: 'roofMetal' }],
    door: { dz: -1.8, style: 'wood', light: false, step: true, canopy: false, mat: 'woodBrown' },
    windows: [
      { dz: 0.5, y: 1.55, w: 1.5, h: 1.1, lit: 2, curtain: 'curtain', grille: true },
      { dz: -3.25, y: 1.55, w: 0.85, h: 0.95, lit: 0, glass: 'dark', lattice: true, frame: 'wood' },
      { dz: -1.9, y: 3.78, w: 1.5, h: 1.0, lit: 0, glass: 'dark' },
      { dz: 0.3, y: 3.78, w: 1.25, h: 1.0, lit: 3, curtain: 'curtain' },
      { dz: 2.2, y: 3.78, w: 1.4, h: 1.0, lit: 0, glass: 'blue' },
      { dz: 3.3, y: 4.64, w: 0.7, h: 0.4, lit: 0 },
    ],
    fronts: [frontBlock({
      type: 'block', h: 1.5, mat: 'blockWallMoss', cap: 'concrete',
      span: [-4.0, 4.0], gaps: [[2.05, 4.0]],
      gate: { dz: -1.85, w: 1.36, type: 'iron', postH: 1.66, postMat: 'concrete', gateH: 1.24, light: 'L', cell: 14, addr: 1, mail: 'mailboxSilver' },
    })],
    extras: { meter: -0.72, vent: [1.55, 2.25], acPipe: -4.05 },
    decals: 5,
  },
  // ===================== 左側 (side = -1) =====================
  {
    id: 'L1', side: -1, z: 24.9, w: 9.0, d: 7.8, lat: 2.62, H: 5.2, bandY: 2.72,
    wall1: 'mortarWeathered', wall2: 'mortarCream', trim: 'woodDark',
    roof: { type: 'gableSide', mat: 'roofTile', pitch: 0.42, ov: 0.68, ovB: 0.45, ovX: 0.36, downspout: 1, moss: 1 },
    gableMat: 'woodWeathered',
    hisashi: [{ dz0: -4.4, dz1: -0.2, mat: 'roofTile' }],
    door: { dz: 2.0, style: 'wood', light: false, step: true, canopy: true, mat: 'woodBrown', noren: true },
    windows: [
      { dz: -2.8, y: 1.2, w: 1.8, h: 1.9, lit: 3, style: 'sweep', curtain: 'shoji', frame: 'wood' },
      { dz: 0.35, y: 1.5, w: 1.25, h: 1.05, lit: 2, lattice: true, frame: 'wood' },
      { dz: -2.5, y: 3.8, w: 1.6, h: 1.05, lit: 0, glass: 'blue' },
      { dz: 0.2, y: 3.8, w: 1.2, h: 1.0, lit: 0, glass: 'blue' },
      { dz: 2.0, y: 3.8, w: 1.3, h: 1.0, lit: 0, glass: 'dark' },
      { dz: 3.3, y: 4.84, w: 0.72, h: 0.4, lit: 0 },
    ],
    fronts: [frontBlock({
      type: 'block', h: 1.6, mat: 'blockWall', cap: 'concrete',
      span: [-4.48, 4.48], gaps: [[-1.75, -0.05]],
      gate: { dz: 2.0, w: 1.36, type: 'wood', postH: 1.7, postMat: 'mortarWarm', gateH: 1.32, light: 'R', cell: 1, addr: 0, mail: 'mailboxSilver' },
    })],
    extras: { meter: 0.72, gas: 3.45, heater: 3.9, vent: [0.7, 2.3], acPipe: -4.38 },
    decals: 5,
  },
  {
    id: 'L2', side: -1, z: 17.2, w: 5.6, d: 7.2, lat: 2.48, H: 5.0, bandY: 2.72,
    wall1: 'woodBrown', wall2: 'plasterWhite', trim: 'woodDark', battens1: true,
    roof: { type: 'gableFront', mat: 'roofTileBrown', pitch: 0.47, ovX: 0.5, ovF: 0.64, ovB: 0.35, downspout: 1, moss: 1 },
    gableMat: 'plasterWhite', gableTrim: true,
    door: { dz: -1.6, style: 'wood', light: true, step: true, canopy: true, mat: 'woodRed', slot: true, lampSide: -1, pointLight: 16, pointDist: 6 },
    windows: [
      { dz: 1.5, y: 1.2, w: 1.7, h: 1.85, lit: 2, style: 'sweep', curtain: 'lace', frame: 'wood' },
      { dz: -0.25, y: 1.62, w: 0.9, h: 0.75, lit: 4, grille: true },
      { dz: -1.5, y: 3.74, w: 1.3, h: 1.0, lit: 0, glass: 'dark' },
      { dz: 0.6, y: 3.74, w: 1.3, h: 1.0, lit: 0, glass: 'dark' },
    ],
    fronts: [],
    extras: { meter: 2.62, intercom: -0.9, mail: -0.9, mailY: 1.75, mailMat: 'mailboxRed', vent: [-0.9, 2.25], acPipe: 2.72 },
    decals: 4,
  },
  {
    id: 'L3', side: -1, z: 11.2, w: 5.8, d: 7.4, lat: 2.60, H: 5.05, bandY: 2.70,
    wall1: 'mortarCream', wall2: 'woodDark', trim: 'woodDark', battens2: true,
    roof: { type: 'hip', mat: 'roofTile', pitch: 0.44, ovZ: 0.6, ovX: 0.4, downspout: -1, moss: 1 },
    hisashi: [{ dz0: 0.75, dz1: 2.75, mat: 'roofMetal', depth: 0.6, pitch: 0.45 }],
    door: { dz: 1.75, style: 'sliding', light: false, step: true, canopy: false, slitLit: 2, mat: 'woodBrown' },
    windows: [
      { dz: -1.25, y: 1.55, w: 1.2, h: 1.1, lit: 2, curtain: 'curtain', grille: true },
      { dz: 0.0, y: 1.65, w: 0.7, h: 0.78, lit: 0, glass: 'blue', grille: true },
      { dz: -1.6, y: 3.76, w: 1.4, h: 1.05, lit: 3, curtain: 'curtain' },
      { dz: 0.5, y: 3.76, w: 1.3, h: 1.0, lit: 0, glass: 'dark' },
      { dz: 2.1, y: 3.76, w: 1.0, h: 1.0, lit: 0, glass: 'dark' },
      { dz: 1.3, y: 4.65, w: 0.68, h: 0.4, lit: 0 },
    ],
    fronts: [frontBlock({
      type: 'block', h: 1.3, mat: 'blockWall', cap: 'concrete',
      span: [-2.9, 2.9], gaps: [[-2.9, -2.35]],
      gate: { dz: 1.75, w: 1.86, type: 'iron', postH: 1.62, postMat: 'concrete', gateH: 1.22, light: 'R', cell: 5, addr: 1, mail: 'mailboxSilver' },
    })],
    extras: { meter: -2.2, vent: [-1.9, 2.25] },
    decals: 5,
  },
  {
    id: 'L4', side: -1, z: 5.2, w: 5.6, d: 7.4, lat: 2.50, H: 5.1, bandY: 2.72,
    wall1: 'mortarCream', wall2: 'mortarWarm', trim: 'woodDark',
    roof: { type: 'gableFront', mat: 'roofTileDark', pitch: 0.45, ovX: 0.5, ovF: 0.62, ovB: 0.35, downspout: -1, moss: 1 },
    gableMat: 'mortarWarm',
    balcony: {
      dz: -0.3, w: 2.4, bd: 0.36, lit: 2, curtain: 'curtain',
      futons: [{ dx: 0.55, w: 0.68, h: 0.9 }],
      cloths: [
        { dx: -0.55, w: 0.4, h: 0.58, mat: 'clothBlue' },
        { dx: -0.05, w: 0.38, h: 0.55, mat: 'clothWhite' },
        { dx: 0.85, w: 0.34, h: 0.5, mat: 'clothWhite' },
      ],
    },
    door: { dz: 1.35, style: 'wood', light: true, step: true, canopy: false, mat: 'woodBrown', lampSide: 1 },
    windows: [
      { dz: -1.75, y: 1.62, w: 1.25, h: 1.05, lit: 2, lattice: true, frame: 'wood', grille: true },
      { dz: 0.0, y: 1.62, w: 1.0, h: 0.95, lit: 0, glass: 'blue' },
      { dz: 1.9, y: 3.76, w: 0.95, h: 0.95, lit: 0, glass: 'dark' },
    ],
    fronts: [],
    extras: { meter: -2.55, intercom: 2.02, vent: [-2.55, 2.28], acPipe: 2.45, stand: -0.8, standKinds: [1, 2, 0] },
    decals: 4,
  },
  {
    id: 'L5', side: -1, z: -3.4, w: 6.0, d: 7.6, lat: 2.52, H: 5.1, bandY: 2.72,
    wall1: 'mortarGray', wall2: 'plasterWhite', trim: 'woodDark',
    roof: { type: 'hip', mat: 'roofTile', pitch: 0.43, ovZ: 0.62, ovX: 0.4, downspout: 1, moss: 1 },
    hisashi: [{ dz0: -2.9, dz1: -0.55, mat: 'roofTile' }],
    door: { dz: 0.75, style: 'sliding', light: true, step: true, canopy: true, slitLit: 2, mat: 'woodBrown', lampSide: -1, pointLight: 18, pointDist: 6.5 },
    windows: [
      { dz: -1.85, y: 1.55, w: 1.8, h: 1.15, lit: 3, curtain: 'curtain', grille: true },
      { dz: 2.3, y: 1.6, w: 0.95, h: 0.95, lit: 1, lattice: true, frame: 'wood' },
      { dz: -1.7, y: 3.78, w: 1.5, h: 1.05, lit: 2, curtain: 'curtain' },
      { dz: 0.2, y: 3.78, w: 1.2, h: 1.0, lit: 0, glass: 'blue' },
      { dz: 2.0, y: 3.78, w: 1.25, h: 1.0, lit: 0, glass: 'blue' },
      { dz: -0.8, y: 4.7, w: 0.66, h: 0.4, lit: 0 },
    ],
    fronts: [
      frontBlock({ type: 'wood', h: 1.66, mat: 'woodWeathered', cap: 'woodDark', span: [-3.0, -1.55] }),
      frontBlock({ type: 'block', h: 1.2, mat: 'blockWall', cap: 'concrete', span: [2.25, 3.0] }),
    ],
    extras: { meter: -0.75, intercom: -0.52, vent: [-0.75, 2.3], acPipe: 2.92, sleeve: 2.0 },
    decals: 5,
  },
  {
    id: 'L6', side: -1, z: -10.0, w: 6.6, d: 7.8, lat: 2.60, H: 5.1, bandY: 2.72,
    wall1: 'woodDark', wall2: 'mortarWarm', trim: 'woodDark', battens1: true,
    roof: { type: 'gableSide', mat: 'roofTileBrown', pitch: 0.44, ov: 0.66, ovB: 0.45, ovX: 0.36, downspout: -1, moss: 1 },
    gableMat: 'woodWeathered',
    hisashi: [{ dz0: -3.25, dz1: -0.35, mat: 'roofTileBrown' }],
    door: { dz: -1.8, style: 'wood', light: false, step: true, canopy: false, mat: 'woodBrown' },
    windows: [
      { dz: 0.95, y: 1.55, w: 1.5, h: 1.1, lit: 2, curtain: 'curtain', grille: true },
      { dz: 2.65, y: 1.55, w: 0.95, h: 1.0, lit: 0, glass: 'dark' },
      { dz: -2.2, y: 3.78, w: 1.5, h: 1.05, lit: 3, curtain: 'curtain' },
      { dz: 0.0, y: 3.78, w: 1.25, h: 1.0, lit: 0, glass: 'blue' },
      { dz: 2.2, y: 3.78, w: 1.4, h: 1.0, lit: 0, glass: 'blue' },
      { dz: 1.1, y: 4.68, w: 0.7, h: 0.4, lit: 0 },
    ],
    fronts: [frontBlock({
      type: 'block', h: 1.5, mat: 'blockWall', cap: 'concrete',
      span: [-3.3, 3.3], gaps: [[0.15, 1.85]],
      gate: { dz: -1.8, w: 1.36, type: 'iron', postH: 1.68, postMat: 'concrete', gateH: 1.24, light: 'L', cell: 7, addr: 0, mail: 'mailboxSilver' },
    })],
    extras: { meter: -0.55, gas: -2.95, vent: [-2.9, 2.25], acPipe: 3.22 },
    decals: 5,
  },
  {
    id: 'L7', side: -1, z: -16.9, w: 6.6, d: 8.0, lat: 2.56, H: 5.15, bandY: 2.72,
    wall1: 'mortarWarm', wall2: 'woodDark', trim: 'woodDark', battens2: true,
    roof: { type: 'gableFront', mat: 'roofTile', pitch: 0.46, ovX: 0.5, ovF: 0.62, ovB: 0.35, downspout: -1, moss: 1 },
    gableMat: 'mortarCream', gableTrim: true,
    hisashi: [{ dz0: 0.0, dz1: 2.95, mat: 'roofMetal', depth: 0.6, pitch: 0.45 }],
    door: { dz: 1.6, style: 'wood', light: false, step: true, canopy: false, mat: 'woodBrown' },
    windows: [
      { dz: -2.6, y: 1.55, w: 1.0, h: 1.1, lit: 2, curtain: 'curtain', grille: true },
      { dz: 0.05, y: 1.55, w: 1.15, h: 1.1, lit: 3, curtain: 'curtain', grille: true },
      { dz: -1.9, y: 3.8, w: 1.5, h: 1.05, lit: 0, glass: 'dark' },
      { dz: 0.2, y: 3.8, w: 1.2, h: 1.0, lit: 0, glass: 'dark' },
      { dz: 2.0, y: 3.8, w: 1.4, h: 1.0, lit: 0, glass: 'blue' },
    ],
    fronts: [frontBlock({
      type: 'block', h: 1.5, mat: 'blockWall', cap: 'concrete',
      span: [-3.3, 3.3], gaps: [[-1.8, -0.4]],
      gate: { dz: 1.6, w: 1.36, type: 'wood', postH: 1.66, postMat: 'mortarWarm', gateH: 1.28, light: 'L', cell: 9, addr: 1, mail: 'mailboxSilver' },
    })],
    extras: {
      meter: 2.95, vent: [-0.02, 2.3], acPipe: -3.25,
      light: { dz: 0.8, y: 1.6, z: 0.3, intensity: 16, dist: 6.5 },
    },
    decals: 5,
  },
  {
    id: 'L8', side: -1, z: -23.95, w: 6.9, d: 8.2, lat: 2.60, H: 5.1, bandY: 2.72,
    wall1: 'plasterWhite', wall2: 'woodBrown', trim: 'woodDark', battens2: true,
    roof: { type: 'hip', mat: 'roofTileDark', pitch: 0.42, ovZ: 0.64, ovX: 0.4, downspout: -1, moss: 1 },
    hisashi: [{ dz0: 2.0, dz1: 3.4, mat: 'roofTileDark' }],
    door: { dz: 0.6, style: 'iron', light: false, step: true, canopy: true, mat: 'metalDark' },
    windows: [
      { dz: -1.85, y: 1.55, w: 1.4, h: 1.1, lit: 3, curtain: 'curtain', grille: true },
      { dz: 2.35, y: 1.55, w: 1.5, h: 1.1, lit: 0, glass: 'blue', grille: true },
      { dz: -2.0, y: 3.78, w: 1.5, h: 1.05, lit: 0, glass: 'dark' },
      { dz: 0.2, y: 3.78, w: 1.2, h: 1.0, lit: 0, glass: 'dark' },
      { dz: 2.2, y: 3.78, w: 1.4, h: 1.0, lit: 2, curtain: 'curtain' },
      { dz: 1.0, y: 4.7, w: 0.7, h: 0.4, lit: 0 },
    ],
    fronts: [frontBlock({
      type: 'block', h: 1.52, mat: 'blockWallMoss', cap: 'concrete',
      span: [-3.45, 3.45], gaps: [[-2.9, -1.2]],
      gate: { dz: 0.6, w: 1.36, type: 'iron', postH: 1.68, postMat: 'concrete', gateH: 1.24, light: 'L', cell: 11, addr: 0, mail: 'mailboxRed' },
    })],
    extras: { meter: 3.28, vent: [-3.2, 2.25], acPipe: 3.38 },
    decals: 5,
  },
  {
    id: 'L9', side: -1, z: -31.25, w: 7.1, d: 8.2, lat: 2.54, H: 5.0, bandY: 2.72,
    wall1: 'woodWeathered', wall2: 'mortarCream', trim: 'woodDark', battens1: true,
    roof: { type: 'gableFront', mat: 'roofTileBrown', pitch: 0.45, ovX: 0.5, ovF: 0.64, ovB: 0.35, downspout: 1, moss: 1 },
    gableMat: 'mortarCream', gableTrim: true,
    hisashi: [{ dz0: 1.2, dz1: 3.5, mat: 'roofTileBrown' }],
    door: { dz: -1.78, style: 'wood', light: false, step: true, canopy: false, mat: 'woodBrown' },
    windows: [
      { dz: 0.5, y: 1.6, w: 1.5, h: 1.1, lit: 3, curtain: 'curtain', grille: true },
      { dz: 2.45, y: 1.6, w: 1.1, h: 0.95, lit: 0, glass: 'dark', lattice: true, frame: 'wood' },
      { dz: -2.0, y: 3.7, w: 1.4, h: 1.05, lit: 0, glass: 'blue' },
      { dz: 0.1, y: 3.7, w: 1.2, h: 1.0, lit: 2, curtain: 'curtain' },
      { dz: 2.1, y: 3.7, w: 1.4, h: 1.0, lit: 0, glass: 'dark' },
      { dz: 3.0, y: 4.6, w: 0.7, h: 0.4, lit: 0 },
    ],
    fronts: [frontBlock({
      type: 'wood', h: 1.78, mat: 'woodDark', cap: 'woodDark',
      span: [-3.55, 3.55],
      gate: { dz: -1.78, w: 1.36, type: 'wood', postH: 1.66, postMat: 'woodDark', cap: 'concreteDark', gateH: 1.3, light: 'L', cell: 13, addr: 1, mail: 'mailboxSilver' },
    })],
    extras: { meter: -0.68, heater: 1.58, vent: [-3.3, 2.25], acPipe: 3.42, sleeve: 0.5 },
    decals: 5,
  },
  {
    id: 'L10', side: -1, z: -38.75, w: 7.3, d: 8.0, lat: 2.62, H: 5.15, bandY: 2.72,
    wall1: 'mortarGray', wall2: 'plasterWhite', trim: 'woodDark', timber2: true,
    roof: { type: 'gableSide', mat: 'roofTile', pitch: 0.43, ov: 0.68, ovB: 0.45, ovX: 0.36, downspout: -1, moss: 1 },
    gableMat: 'woodWeathered',
    hisashi: [{ dz0: 0.9, dz1: 3.55, mat: 'roofTileDark' }],
    door: { dz: -0.33, style: 'wood', light: false, step: true, canopy: true, mat: 'woodBrown' },
    windows: [
      { dz: 1.5, y: 1.55, w: 1.6, h: 1.1, lit: 2, curtain: 'curtain', grille: true },
      { dz: -1.65, y: 1.62, w: 0.7, h: 0.9, lit: 0, glass: 'dark' },
      { dz: -1.7, y: 3.8, w: 1.4, h: 1.05, lit: 3, curtain: 'curtain' },
      { dz: 0.6, y: 3.8, w: 1.2, h: 1.0, lit: 0, glass: 'blue' },
      { dz: 2.3, y: 3.8, w: 1.4, h: 1.0, lit: 0, glass: 'blue' },
      { dz: 0.0, y: 4.72, w: 0.7, h: 0.4, lit: 0 },
    ],
    fronts: [frontBlock({
      type: 'block', h: 1.55, mat: 'blockWall', cap: 'concrete',
      span: [-3.65, 3.65], gaps: [[-3.65, -2.4]],
      gate: { dz: -0.33, w: 1.36, type: 'iron', postH: 1.68, postMat: 'concrete', gateH: 1.24, light: 'L', cell: 15, addr: 0, mail: 'mailboxSilver' },
    })],
    extras: { meter: 2.62, heater: 3.05, vent: [2.95, 2.35], acPipe: 3.55, antenna: { x: -1.5, y: 7.02, z: -3.6 } },
    decals: 5,
  },
  {
    id: 'L11', side: -1, z: -46.5, w: 7.6, d: 8.2, lat: 2.58, H: 5.05, bandY: 2.72,
    wall1: 'mortarWarm', wall2: 'mortarWeathered', trim: 'woodDark',
    roof: { type: 'hip', mat: 'roofTileBrown', pitch: 0.43, ovZ: 0.62, ovX: 0.4, downspout: 1, moss: 1 },
    hisashi: [{ dz0: 1.8, dz1: 3.6, mat: 'roofTileBrown' }],
    door: { dz: 0.55, style: 'sliding', light: false, step: true, canopy: false, slitLit: 2, mat: 'woodBrown' },
    windows: [
      { dz: -1.95, y: 1.55, w: 1.5, h: 1.1, lit: 2, curtain: 'curtain', grille: true },
      { dz: -3.3, y: 1.6, w: 0.8, h: 0.9, lit: 0, glass: 'dark', lattice: true, frame: 'wood' },
      { dz: -2.0, y: 3.78, w: 1.5, h: 1.05, lit: 0, glass: 'dark' },
      { dz: 0.2, y: 3.78, w: 1.2, h: 1.0, lit: 0, glass: 'dark' },
      { dz: 2.2, y: 3.78, w: 1.4, h: 1.0, lit: 0, glass: 'blue' },
    ],
    fronts: [frontBlock({
      type: 'block', h: 1.55, mat: 'blockWallMoss', cap: 'concrete',
      span: [-3.8, 3.6], gaps: [[3.15, 3.8]],
      gate: { dz: 0.55, w: 1.86, type: 'iron', postH: 1.66, postMat: 'concrete', gateH: 1.24, light: 'R', cell: 17, addr: 1, mail: 'mailboxSilver' },
    })],
    extras: { meter: -0.95, gas: 2.05, vent: [2.45, 2.25], acPipe: -3.7 },
    decals: 5,
  },
];

const GARDENS = [
  {
    // 右側: 松のある庭（z 11.4..13.9）。AC 室外機 z=13.5 用に前面を開ける
    z: 12.65, side: 1, w: 2.5, h: 1.12, mat: 'blockWall', cap: 'concrete',
    span: [-1.25, 0.30], pillars: [0.30],
    shed: { dz: 0.72 },
    steps: [{ dz: -0.55, z: -0.55 }, { dz: -0.1, z: -0.85 }],
  },
  {
    // 左側: 大木のある庭（z -0.1..2.4）
    z: 1.15, side: -1, w: 2.5, h: 1.15, mat: 'blockWall', cap: 'concrete',
    span: [-1.25, 1.25],
    gate: { dz: 0.0, w: 0.72, type: 'none', postH: 1.35, postMat: 'concrete', light: 'R', plate: 'none', addr: 2, mail: null, intercom: false },
    shed: { dz: -0.7 },
    steps: [{ dz: 0.0, z: -0.5 }, { dz: -0.25, z: -1.0 }],
  },
];

// ============================================================
// エントリポイント
// ============================================================
export function buildHouses(scene, M) {
  const group = new THREE.Group();
  group.name = 'houses';
  const ctx = {
    M,
    rng: makeRng(0x5eed1234),
    group,
    batch: new GeoBatch(),
    lights: [],
    sways: [],
    plateMat: new THREE.MeshStandardMaterial({ map: makePlateAtlas(), roughness: 0.55, metalness: 0.12 }),
    decalMat: new THREE.MeshStandardMaterial({
      map: makeDecalAtlas(), transparent: true, depthWrite: false, roughness: 1, metalness: 0,
      opacity: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }),
  };
  ctx.plateMat.name = 'housePlates';
  ctx.decalMat.name = 'houseDecals';

  for (const cfg of HOUSES) buildHouse(ctx, cfg);
  for (const cfg of GARDENS) buildGarden(ctx, cfg);

  ctx.batch.build(group);
  group.updateMatrixWorld(true);

  const update = (t) => {
    for (const s of ctx.sways) {
      const a = Math.sin(t * s.speed + s.phase) * s.amp + Math.sin(t * s.speed * 0.57 + s.phase * 1.3) * s.amp * 0.35;
      s.mesh.quaternion.copy(s.baseQ);
      s.mesh.rotateX(a);
    }
  };
  return { group, lights: ctx.lights, update };
}
