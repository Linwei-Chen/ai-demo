// 入口側（+Z の奥）を閉じる背景。ブロック塀と木の門、その奥に切妻屋根の家並みを置き、
// 振り返ったときの地平の空白を防ぐ。
import * as THREE from 'three';
import { box, sphere, glowSprite, setShadow, makeRng } from './lib.js';

export function buildBackdrop(M) {
  const g = new THREE.Group();
  g.name = 'backdrop';
  g.position.set(0.45, 0, 33.0);
  g.rotation.y = Math.PI; // ローカル +Z をカメラ側（-Z）へ

  const W = 15.6;
  const H = 5.9;
  const rng = makeRng(9917);

  // 路地終端の地面（道路端から塀の間を埋める）
  g.add(box(17, 0.12, 6.4, M.concreteDark, { x: 0, y: -0.08, z: 0.7, tile: 1.6, cast: false }));

  // ---------- 奥の家屋 ----------
  // 本体はファサード z=0 から奥（-Z）へ
  g.add(box(W, H + 0.2, 6.2, M.mortarWeathered, { x: 0, y: (H + 0.2) / 2 - 0.1, z: -3.3, tile: 1.7 }));
  g.add(box(W + 0.04, 2.35, 0.12, M.woodDark, { x: 0, y: 1.17, z: 0.03, tile: 1.4 }));
  g.add(box(W + 0.06, 0.16, 0.22, M.woodBrown, { x: 0, y: 2.4, z: 0.08, tile: 1.2 }));
  g.add(box(W + 0.04, 0.48, 0.16, M.concrete, { x: 0, y: 0.24, z: 0.04, tile: 1.2 }));

  // 切妻屋根
  const roofMat = M.roofTileDark;
  const ang = Math.atan2(1.35, 3.4);
  const slopeLen = Math.hypot(1.35, 3.4) + 0.2;
  const eaveOut = 0.7;
  const roofW = W + 0.9;
  const front = box(roofW, 0.16, slopeLen, roofMat, { x: 0, y: 5.36 + 0.02, z: -1.7 + eaveOut * 0.35, tile: 0.62 });
  front.rotation.x = ang;
  g.add(front);
  const back = box(roofW, 0.16, slopeLen, roofMat, { x: 0, y: 5.36 + 0.02, z: -5.1 - eaveOut * 0.35, tile: 0.62 });
  back.rotation.x = -ang;
  g.add(back);
  g.add(box(roofW + 0.1, 0.2, 0.34, M.ridgeTile, { x: 0, y: 6.75, z: -3.4, tile: 1.0 }));
  g.add(box(roofW, 0.1, 0.14, M.woodDark, { x: 0, y: 4.72, z: 0.62, tile: 1.0 }));

  // 1 階庇（瓦屋根の下屋）
  const hisashi = box(W - 1.2, 0.12, 1.25, M.roofTile, { x: 0, y: 2.92, z: 0.52, tile: 0.55 });
  hisashi.rotation.x = 0.24;
  g.add(hisashi);
  g.add(box(W - 1.2, 0.09, 0.1, M.woodDark, { x: 0, y: 2.7, z: 1.08, tile: 1.0 }));
  g.add(box(W - 1.3, 0.05, 0.05, M.metalDark, { x: 0, y: 2.63, z: 1.12, tile: 0, cast: false }));

  const winFrame = M.woodDark;
  function win(x, y, w, h, mat, opts = {}) {
    g.add(box(w + 0.14, h + 0.14, 0.08, winFrame, { x, y, z: 0.09, tile: 0.8 }));
    g.add(box(w, h, 0.05, mat, { x, y, z: 0.135, cast: false }));
    g.add(box(0.055, h, 0.05, winFrame, { x, y, z: 0.165, cast: false }));
    g.add(box(w, 0.05, 0.05, winFrame, { x, y, z: 0.165, cast: false }));
    if (opts.lattice) {
      const n = Math.max(3, Math.round(w / 0.16));
      for (let i = 1; i < n; i++) {
        g.add(box(0.028, h, 0.035, winFrame, { x: x - w / 2 + (w * i) / n, y, z: 0.175, cast: false, tile: 0 }));
      }
    }
    if (opts.sill !== false) g.add(box(w + 0.26, 0.075, 0.2, M.concrete, { x, y: y - h / 2 - 0.1, z: 0.13, tile: 1.0 }));
  }
  win(-5.0, 4.02, 1.45, 1.05, M.glassDark);
  win(-1.9, 4.02, 1.5, 1.05, M.windowLitDim, { lattice: false });
  win(1.6, 4.02, 1.8, 1.05, M.glassBlue);
  win(4.9, 4.02, 1.25, 1.0, M.glassDark);
  win(4.7, 1.62, 1.25, 1.0, M.windowLitWarm, { lattice: true, sill: false });
  win(-4.6, 1.62, 1.3, 1.0, M.glassDark, { lattice: true, sill: false });

  // 玄関（木の引き戸）とポーチライト
  const doorX = -1.5;
  g.add(box(1.45, 2.15, 0.1, M.woodDark, { x: doorX, y: 1.12, z: 0.11, tile: 1.1 }));
  g.add(box(0.62, 1.0, 0.04, M.windowLitAmber, { x: doorX - 0.32, y: 1.35, z: 0.17, cast: false }));
  g.add(box(0.62, 1.0, 0.04, M.woodBrown, { x: doorX + 0.32, y: 1.35, z: 0.17, cast: false }));
  g.add(box(1.62, 0.12, 0.22, M.woodBrown, { x: doorX, y: 2.26, z: 0.14, tile: 1.2 }));
  g.add(box(0.18, 0.26, 0.12, M.lampGlow, { x: doorX + 1.05, y: 2.05, z: 0.16, cast: false }));
  g.add(box(0.24, 0.06, 0.18, M.metalDark, { x: doorX + 1.05, y: 2.24, z: 0.16, cast: false }));
  const halo = glowSprite(0xffb15e, 1.0, 1.7, 0.85);
  halo.position.set(doorX + 1.05, 2.05, 0.32);
  g.add(halo);

  // ---------- 手前のブロック塀・門柱・木の門 ----------
  const gateW = 2.2;
  const wallH = 1.52;
  const wallZ = 2.35;
  for (const side of [-1, 1]) {
    const wallW = 6.2;
    const cx = side * (gateW / 2 + 0.44 + wallW / 2);
    g.add(box(wallW, wallH, 0.22, M.blockWallMoss, { x: cx, y: wallH / 2, z: wallZ, tile: 0.95 }));
    g.add(box(wallW + 0.12, 0.1, 0.32, M.concrete, { x: cx, y: wallH + 0.05, z: wallZ, tile: 1.0 }));
    // 端の柱
    g.add(box(0.36, wallH + 0.22, 0.36, M.concrete, { x: side * (W / 2 - 0.2), y: (wallH + 0.22) / 2, z: wallZ, tile: 1.1 }));
  }
  // 門柱
  for (const side of [-1, 1]) {
    const px = side * (gateW / 2 + 0.24);
    g.add(box(0.44, 1.95, 0.44, M.concrete, { x: px, y: 0.975, z: wallZ, tile: 1.1 }));
    g.add(box(0.56, 0.11, 0.56, M.concreteDark, { x: px, y: 2.0, z: wallZ, tile: 1.0 }));
    // 門柱の表札風プレート
    g.add(box(0.2, 0.3, 0.025, M.plasticWhite, { x: px, y: 1.42, z: wallZ + 0.235, cast: false }));
  }
  // 木の門扉（縦板＋押縁）
  const gateZ = wallZ + 0.02;
  for (const side of [-1, 1]) {
    const gx = side * (gateW / 4 + 0.02);
    const leafW = gateW / 2 - 0.07;
    g.add(box(leafW, 1.42, 0.06, M.woodDark, { x: gx, y: 0.86, z: gateZ, tile: 0.8 }));
    for (const yy of [0.32, 1.32]) {
      g.add(box(leafW + 0.03, 0.075, 0.04, M.woodBrown, { x: gx, y: yy, z: gateZ + 0.055, tile: 0.9 }));
    }
    for (let i = 0; i < 5; i++) {
      const bx = gx - leafW / 2 + (leafW * (i + 0.5)) / 5;
      g.add(box(0.03, 1.36, 0.03, M.woodWeathered, { x: bx, y: 0.86, z: gateZ + 0.06, cast: false, tile: 0 }));
    }
    // 門扉の笠木
    g.add(box(leafW + 0.06, 0.06, 0.12, M.metalDark, { x: gx, y: 1.6, z: gateZ, tile: 0 }));
  }
  // 門の上の小さな瓦屋根
  const gateRoof = box(3.0, 0.1, 0.62, M.roofTileDark, { x: 0, y: 2.28, z: wallZ, tile: 0.5 });
  gateRoof.rotation.x = 0.0;
  g.add(gateRoof);
  g.add(box(3.1, 0.09, 0.16, M.ridgeTile, { x: 0, y: 2.36, z: wallZ - 0.08, tile: 1.0 }));

  // ---------- 庭木・植栽シルエット ----------
  function tree(x, z, trunkH, crownR, seed) {
    const r = makeRng(seed);
    g.add(box(0.16, trunkH, 0.16, M.trunk, { x, y: trunkH / 2, z, tile: 0.6 }));
    const clumps = 6;
    for (let i = 0; i < clumps; i++) {
      const a = (i / clumps) * Math.PI * 2 + r.range(-0.3, 0.3);
      const rad = i === 0 ? 0 : crownR * r.range(0.35, 0.7);
      const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(crownR * r.range(0.42, 0.62), 1), M.hedge);
      leaf.position.set(x + Math.cos(a) * rad, trunkH + r.range(-0.1, crownR * 0.55), z + Math.sin(a) * rad * 0.7);
      leaf.scale.y = r.range(0.72, 0.95);
      g.add(leaf);
    }
  }
  tree(-4.6, 1.1, 4.6, 1.7, 21);
  tree(4.2, 0.7, 5.1, 1.9, 22);
  tree(6.4, 1.4, 3.3, 1.35, 23);
  // 塀の上の低木
  for (const [x, z, s] of [[-6.4, 1.9, 0.7], [-3.7, 2.0, 0.55], [2.9, 2.0, 0.6], [5.6, 1.8, 0.72]]) {
    const b = new THREE.Mesh(new THREE.IcosahedronGeometry(s, 1), M.hedge);
    b.position.set(x, wallH + 0.15 + s * 0.55, z);
    b.scale.set(1.25, 0.9, 1.0);
    g.add(b);
  }

  setShadow(g, true, true);
  g.traverse((o) => {
    if (o.isMesh && (o.material === M.windowLitDim || o.material === M.windowLitWarm || o.material === M.windowLitAmber || o.material === M.lampGlow)) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
    if (o.isSprite) o.castShadow = false;
  });
  return g;
}
