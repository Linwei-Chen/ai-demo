// buildings.js — 路地両側の日本家屋群（2階建・瓦屋根・窓・玄関・塀・植栽）
// 契約: export function buildBuildings(THREE, tex) -> { group, colliders, windows }
// tex: textures.js の戻り値（asphalt/concrete/mortar/wood/tile/brick/metal/dirt + retex）

import { L, centerAngle, frontX } from './layout.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildBuildings(THREE, tex) {
  const group = new THREE.Group();
  group.name = 'buildings';
  const colliders = [];
  const windows = [];
  const rng = mulberry32(20261217);
  const MAX_LIGHTS = 10;
  let lightCount = 0;

  // ---- 共通ジオメトリ使い回し ----
  const BOX = new THREE.BoxGeometry(1, 1, 1);
  const CYL = new THREE.CylinderGeometry(1, 1, 1, 8);
  const CONE = new THREE.CylinderGeometry(1, 0.72, 1, 10);
  const SPH = new THREE.SphereGeometry(1, 10, 8);
  { // 生け垣用に球を変位（1回だけ）
    const p = SPH.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const s = 0.82 + rng() * 0.36;
      p.setXYZ(i, p.getX(i) * s, p.getY(i) * (0.55 + rng() * 0.25), p.getZ(i) * s);
    }
    SPH.computeVertexNormals();
  }

  // ---- マテリアル ----
  const mkMat = (t, rx, ry, color, extra) => {
    const o = tex.retex(t, rx, ry);
    return new THREE.MeshStandardMaterial(Object.assign(
      { map: o.map, roughnessMap: o.rough, normalMap: o.normal, color }, extra || {}));
  };
  const MAT = {
    alu: new THREE.MeshStandardMaterial({ color: 0x5a5e63, roughness: 0.5, metalness: 0.4 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.75, metalness: 0.2 }),
    leaf: new THREE.MeshStandardMaterial({ color: 0x1a2c14, roughness: 0.92 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x1a2028, roughness: 0.05, metalness: 0 }),
    wood: mkMat(tex.wood, 1.2, 1.0, 0x6f6049),
    brick: mkMat(tex.brick, 1.0, 1.0, 0x8f8a80),
    concrete: mkMat(tex.concrete, 1.0, 1.0, 0x8d8a82),
    metal: mkMat(tex.metal, 1.0, 1.0, 0x9aa0a6),
    dirt: mkMat(tex.dirt, 0.5, 0.5, 0x6f5b43),
  };
  // 外壁のバリエーション（モルタル/板張/タイル風 × 色味）
  const WALLS = [
    mkMat(tex.mortar, 2, 1.6, 0x8a857c), mkMat(tex.mortar, 2, 1.6, 0x84878a),
    mkMat(tex.mortar, 2, 1.6, 0x877e6e), mkMat(tex.mortar, 2, 1.6, 0x7d796e),
    mkMat(tex.wood, 1.5, 1.2, 0x6b5a42), mkMat(tex.wood, 1.5, 1.2, 0x5c4c36),
    mkMat(tex.tile, 1.2, 1.2, 0x7e7a70), mkMat(tex.tile, 1.2, 1.2, 0x74787c),
  ];
  const ROOFS = [0x6b7683, 0x5d666f, 0x707a72, 0x61594f].map(
    (c) => mkMat(tex.tile, 1, 1, c, { side: THREE.DoubleSide }));

  // ---- 共有マテリアルは世界座標へマージ（draw call 削減） ----
  const buckets = new Map();
  let curM = null; // 現在の家のローカル→ワールド行列
  function push(key, mat, geom, localM) {
    const g = geom.clone();
    g.applyMatrix4(curM.clone().multiply(localM));
    let b = buckets.get(key);
    if (!b) { b = { mat, geos: [] }; buckets.set(key, b); }
    b.geos.push(g);
  }
  const tr = (x, y, z) => new THREE.Matrix4().setPosition(x, y, z);
  const boxG = (w, h, d) => { const g = BOX.clone(); g.scale(w, h, d); return g; };
  const pbox = (key, mat, w, h, d, x, y, z) => push(key, mat, boxG(w, h, d), tr(x, y, z));
  const pcyl = (key, mat, r, h, x, y, z) => {
    const g = CYL.clone(); g.scale(r, h, r); push(key, mat, g, tr(x, y, z));
  };

  // ---- 屋根（切妻/寄棟）BufferGeometry。軒の出は前後(x)のみ 0.4m、z は隣家と面一 ----
  function roofGeom(type, w, d, rh, eave, hy) {
    const pos = [], uv = [];
    const hw = w / 2, Lr = Math.max(hw - d * 0.45, 0.35);
    const slope = Math.hypot(d / 2 + eave, rh);
    const V = (x, y, z) => { pos.push(x, y, z); uv.push(z, ((hy + rh) - y) / rh * slope); };
    const tri = (a, b, c) => { V(a[0], a[1], a[2]); V(b[0], b[1], b[2]); V(c[0], c[1], c[2]); };
    const quad = (a, b, c, e) => { tri(a, b, c); tri(a, c, e); };
    const yE = hy, yR = hy + rh;
    if (type === 'gable') {
      quad([-eave, yE, -hw], [-eave, yE, hw], [d / 2, yR, hw], [d / 2, yR, -hw]);
      quad([d + eave, yE, hw], [d + eave, yE, -hw], [d / 2, yR, -hw], [d / 2, yR, hw]);
    } else {
      quad([-eave, yE, -hw], [-eave, yE, hw], [d / 2, yR, Lr], [d / 2, yR, -Lr]);
      quad([d + eave, yE, hw], [d + eave, yE, -hw], [d / 2, yR, -Lr], [d / 2, yR, Lr]);
      tri([-eave, yE, -hw], [d / 2, yR, -Lr], [d + eave, yE, -hw]);
      tri([d + eave, yE, hw], [d / 2, yR, Lr], [-eave, yE, hw]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return g;
  }
  // 切妻の妻三角（壁材にマージ）
  function gableTriGeom(w, d, rh, hy, zs) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(
      [0, hy, zs, d, hy, zs, d / 2, hy + rh, zs], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, d, 0, d / 2, rh], 2));
    g.setIndex([0, 1, 2]); // BoxGeometry は index 付きなので mergeGeometries 互換に
    g.computeVertexNormals();
    return g;
  }

  // ---- 窓（サッシ枠は alu へマージ、ガラスは発光 or 暗い） ----
  function addWindow(house, y, z, ww, hh) {
    const fw = 0.05, fd = 0.09, fx = -0.05;
    pbox('alu', MAT.alu, fd, fw, ww + 2 * fw, fx, y + hh / 2 + fw / 2, z);
    pbox('alu', MAT.alu, fd, fw, ww + 2 * fw, fx, y - hh / 2 - fw / 2, z);
    pbox('alu', MAT.alu, fd, hh, fw, fx, y, z - ww / 2 - fw / 2);
    pbox('alu', MAT.alu, fd, hh, fw, fx, y, z + ww / 2 + fw / 2);
    pbox('alu', MAT.alu, 0.05, 0.035, ww, -0.06, y + hh * 0.1, z);
    const gg = boxG(0.02, hh, ww);
    const lit = rng() < 0.32 && lightCount < MAX_LIGHTS;
    if (lit) {
      lightCount++;
      const col = rng() < 0.3 ? 0xffd9a0 : 0xffb070;
      const mesh = new THREE.Mesh(gg, new THREE.MeshStandardMaterial({
        color: 0x3a2a18, roughness: 0.3, emissive: 0xffa050, emissiveIntensity: 0.75 }));
      mesh.position.set(-0.03, y, z);
      house.add(mesh);
      const light = new THREE.PointLight(col, 6 + rng() * 8, 7, 2);
      light.position.set(0.6, y, z);
      house.add(light);
      windows.push({ mesh, light });
    } else {
      push('glass', MAT.glass, gg, tr(-0.03, y, z));
    }
  }

  // ---- 当たり判定（回転無視の外接矩形） ----
  function aabb(phi, px, pz, x0, x1, z0, z1) {
    const c = Math.cos(phi), s = Math.sin(phi);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const x of [x0, x1]) for (const z of [z0, z1]) {
      const wx = px + x * c + z * s, wz = pz - x * s + z * c;
      if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
      if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
    }
    colliders.push({ minX, maxX, minZ, maxZ });
  }

  // ---- 1棟 ----
  function buildHouse(side, zNear, w) {
    const zc = zNear - w / 2;
    const phi = centerAngle(zc) + (side < 0 ? Math.PI : 0);
    const px = frontX(zc, side);
    const house = new THREE.Group();
    house.position.set(px, 0, zc);
    house.rotation.y = phi;
    curM = new THREE.Matrix4().makeRotationY(phi).setPosition(px, 0, zc);

    const d = 5 + rng() * 2;               // 奥行き 5〜7m
    const h1 = 2.4 + rng() * 0.25;         // 1階
    const h2 = 2.0 + rng() * 0.35;         // 2階
    const rh = 0.7 + rng() * 0.6;          // 屋根
    const wallMat = WALLS[(rng() * WALLS.length) | 0];
    const roofMat = ROOFS[(rng() * ROOFS.length) | 0];
    const parts = [];                      // 家固有マテリアルのローカル部品
    const plocal = (g) => parts.push(g);

    // 1階・2階ボックス（2階は前面を 0.12m 引っ込める）
    plocal(boxG(d, h1, w).translate(d / 2, h1 / 2, 0));
    plocal(boxG(d - 0.12, h2, w).translate(0.12 + (d - 0.12) / 2, h1 + h2 / 2, 0));
    // 床見切り（薄帯）
    pbox('dark', MAT.dark, 0.06, 0.08, w, -0.005, h1, 0);

    // 屋根
    const type = rng() < 0.5 ? 'gable' : 'hip';
    const roofG = roofGeom(type, w, d, rh, 0.4, h1 + h2);
    const roofMesh = new THREE.Mesh(roofG, roofMat);
    roofMesh.castShadow = true; roofMesh.receiveShadow = true;
    house.add(roofMesh);
    if (type === 'gable') {
      plocal(gableTriGeom(w, d, rh, h1 + h2, w / 2));
      plocal(gableTriGeom(w, d, rh, h1 + h2, -w / 2));
    }

    const y2 = h1 + h2 * 0.55;             // 2階窓中心
    const y1 = 1.38;                       // 1階窓中心

    // 2階窓 2〜3個
    const n2 = rng() < 0.45 ? 3 : 2;
    for (let i = 0; i < n2; i++) {
      const zw = -w / 2 + 0.75 + (i + 0.5) * ((w - 1.5) / n2) + (rng() - 0.5) * 0.25;
      addWindow(house, y2, zw, 0.9 + rng() * 0.5, 1.0 + rng() * 0.3);
    }

    // 玄関（引き戸）位置
    const zDoor = (rng() - 0.5) * Math.max(w - 2.6, 0.6);
    // 1階窓 1〜2個（玄関と重ならない側へ）
    const n1 = rng() < 0.5 ? 2 : 1;
    for (let i = 0; i < n1; i++) {
      let zw = zDoor + (zDoor > 0 ? -1 : 1) * (1.5 + i * 1.4 + rng() * 0.3);
      zw = Math.min(Math.max(zw, -w / 2 + 0.75), w / 2 - 0.75);
      if (Math.abs(zw - zDoor) < 1.5) zw = zDoor + (zDoor > 0 ? -1.6 : 1.6);
      if (Math.abs(zw - zDoor) < 1.4 || Math.abs(zw) > w / 2 - 0.7) continue;
      addWindow(house, y1, zw, 0.9 + rng() * 0.4, 1.0 + rng() * 0.2);
    }

    // 玄関: 枠・引き戸・段・軒下・ポスト・インターホン
    pbox('wood', MAT.wood, 0.1, 2.2, 1.8, -0.03, 1.1, zDoor);            // 枠
    pbox('wood', MAT.wood, 0.05, 2.0, 1.55, -0.07, 1.0, zDoor);          // 戸
    pbox('dark', MAT.dark, 0.02, 2.0, 0.03, -0.1, 1.0, zDoor);           // 戸境
    pbox('concrete', MAT.concrete, 0.45, 0.18, 1.8, -0.2, 0.09, zDoor);  // 三和土段
    pbox('wood', MAT.wood, 0.55, 0.08, 2.0, -0.25, 2.28, zDoor);         // 玄関軒下
    pbox('metal', MAT.metal, 0.12, 0.26, 0.2, -0.28, 1.05, zDoor + 1.15); // ポスト
    pbox('dark', MAT.dark, 0.05, 0.16, 0.12, -0.08, 1.35, zDoor + 1.0);  // インターホン

    // 雨樋: 縦樋 + 半円樋（前面軒先）
    pcyl('metal', MAT.metal, 0.05, h1 + h2, -0.07, (h1 + h2) / 2, w / 2 - 0.2);
    pbox('metal', MAT.metal, 0.14, 0.1, w + 0.3, -0.42, h1 + h2 - 0.02, 0);

    // エアコン室外機（前面 or 側面）
    const acFront = rng() < 0.7;
    if (acFront) {
      const az = zDoor + (zDoor > 0 ? -2.1 : 2.1);
      const ay = rng() < 0.5 ? 1.05 : h1 + 0.9;
      pbox('metal', MAT.metal, 0.28, 0.55, 0.79, -0.17, ay, az);
      pbox('dark', MAT.dark, 0.02, 0.42, 0.6, -0.32, ay, az);
    } else {
      const ax = 0.4 + rng() * (d - 1.2);
      pbox('metal', MAT.metal, 0.79, 0.55, 0.28, ax, 1.05, w / 2 + 0.17);
      pbox('dark', MAT.dark, 0.6, 0.42, 0.02, ax, 1.05, w / 2 + 0.32);
    }

    // 2階バルコニー（数棟に）
    if (rng() < 0.28) {
      const bw = Math.min(1.6, w - 1.4), bz = zDoor;
      pbox('concrete', MAT.concrete, 1.15, 0.1, bw, -0.475, h1 + 0.05, bz);
      pbox('metal', MAT.metal, 0.04, 0.95, bw, -0.97, h1 + 0.55, bz);
      pbox('metal', MAT.metal, 1.15, 0.95, 0.04, -0.475, h1 + 0.55, bz - bw / 2);
      pbox('metal', MAT.metal, 1.15, 0.95, 0.04, -0.475, h1 + 0.55, bz + bw / 2);
    }

    // 敷地境界: 塀 + 門柱 + 番地プレート + 植木鉢・生け垣
    const fenceMat = rng() < 0.6 ? MAT.brick : MAT.wood;
    const fenceKey = rng() < 0.6 ? 'brick' : 'wood';
    const fh = 1.2 + rng() * 0.4;
    const gateW = 1.3;
    const g0 = zDoor - gateW / 2, g1 = zDoor + gateW / 2;
    if (g0 > -w / 2 + 0.1) pbox(fenceKey, fenceMat, 0.15, fh, g0 + w / 2, -0.16, fh / 2, (-w / 2 + g0) / 2);
    if (g1 < w / 2 - 0.1) pbox(fenceKey, fenceMat, 0.15, fh, w / 2 - g1, -0.16, fh / 2, (g1 + w / 2) / 2);
    // 門柱（門の片側）
    const gpZ = rng() < 0.5 ? g0 - 0.18 : g1 + 0.18;
    pbox('concrete', MAT.concrete, 0.32, fh + 0.3, 0.32, -0.16, (fh + 0.3) / 2, gpZ);
    pbox('dark', MAT.dark, 0.02, 0.12, 0.18, -0.34, fh * 0.75, gpZ); // 番地プレート
    // 植木鉢
    if (rng() < 0.7) {
      const pz = g1 + 0.5 + rng() * 0.4;
      const g = CONE.clone(); g.scale(0.24, 0.3, 0.24); push('concrete', MAT.concrete, g, tr(-0.16, 0.15, pz));
      const s = CYL.clone(); s.scale(0.2, 0.04, 0.2); push('dirt', MAT.dirt, s, tr(-0.16, 0.31, pz));
    }
    // 生け垣
    if (rng() < 0.5) {
      const hz = -w / 2 + 0.5 + rng() * Math.max(w - 1.2, 0.2);
      const g = SPH.clone(); g.scale(0.6, 0.5, 0.9);
      push('leaf', MAT.leaf, g, tr(-0.3, 0.24, hz));
    }

    // 家固有メッシュ（壁マージ + 屋根）
    const wallMesh = new THREE.Mesh(mergeGeometries(parts), wallMat);
    wallMesh.castShadow = true; wallMesh.receiveShadow = true;
    house.add(wallMesh);
    group.add(house);

    // 当たり判定: 建物・塀・門柱
    aabb(phi, px, zc, 0, d, -w / 2, w / 2);
    aabb(phi, px, zc, -0.24, -0.08, -w / 2, w / 2);
    aabb(phi, px, zc, -0.32, 0, gpZ - 0.16, gpZ + 0.16);
    curM = null;
  }

  // ---- 区画割り: z=4 → -76、3.6〜6m で隙間なく ----
  for (const side of [-1, 1]) {
    let z = L.zStart;
    while (z > L.zEnd + 0.01) {
      let w = 3.6 + rng() * 2.4;
      if (z - w < L.zEnd) w = z - L.zEnd;
      buildHouse(side, z, w);
      z -= w;
    }
  }

  // ---- 共有マテリアルのバケットをマージしてルートへ ----
  for (const [, b] of buckets) {
    const mesh = new THREE.Mesh(mergeGeometries(b.geos), b.mat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    group.add(mesh);
  }

  return { group, colliders, windows };
}
