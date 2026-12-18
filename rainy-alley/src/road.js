// カーブしたアスファルト路面、U 字溝、蓋・グレーチング、マンホール、ひび、水たまり。
import * as THREE from 'three';
import { ALLEY } from './config.js';
import { alleyFrame, roadPoint, yawTowardCamera, makeRng, clamp } from './lib.js';
import { createWetAsphaltMaterial, createPuddleDecal } from './reflection.js';

// カーブに沿ったリボン（横方向 cols 分割）。UV は実寸 / tile で生成。
function ribbonGeometry(zStart, zEnd, step, cols, pointAt, uvAt) {
  const rows = Math.max(1, Math.ceil((zStart - zEnd) / step));
  const pos = [];
  const uvs = [];
  const idx = [];
  for (let i = 0; i <= rows; i++) {
    const z = zStart - (zStart - zEnd) * (i / rows);
    for (let j = 0; j <= cols; j++) {
      const p = pointAt(z, j / cols);
      pos.push(p.x, p.y, p.z);
      const u = uvAt(z, j / cols);
      uvs.push(u[0], u[1]);
    }
  }
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const a = i * (cols + 1) + j;
      const b = a + 1;
      const c = a + (cols + 1);
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function lateralRibbon(zStart, zEnd, step, latA, latB, y, tileU, tileV, cols = 1) {
  return ribbonGeometry(
    zStart, zEnd, step, cols,
    (z, t) => roadPoint(z, latA + (latB - latA) * t, y),
    (z, t) => [t * tileU, (zStart - z) / tileV]
  );
}

// U 字溝の断面（右側、lateral 昇順）。visible な面の法線が正しく出る順序。
const GUTTER_RIGHT = [
  [1.8, 0.0], [1.8, 0.022], [1.865, 0.022], [1.865, -0.085],
  [2.075, -0.085], [2.075, 0.022], [2.14, 0.022], [2.14, -0.06],
];

function gutterProfile(side) {
  const pts = GUTTER_RIGHT.map(([lat, y]) => [lat * side, y]);
  if (side < 0) pts.reverse();
  return pts;
}

// 断面プロファイルをカーブに沿って押し出す（面ごとに独立頂点でフラットな角）。
function extrudeProfile(zStart, zEnd, step, profile, tile = 0.9) {
  const rows = Math.ceil((zStart - zEnd) / step);
  const pos = [];
  const uvs = [];
  const idx = [];
  let cursor = 0;
  const arc = [0];
  for (let k = 1; k < profile.length; k++) {
    cursor += Math.hypot(profile[k][0] - profile[k - 1][0], profile[k][1] - profile[k - 1][1]);
    arc.push(cursor);
  }
  for (let k = 0; k < profile.length - 1; k++) {
    const p0 = profile[k];
    const p1 = profile[k + 1];
    const base = pos.length / 3;
    for (let i = 0; i <= rows; i++) {
      const z = zStart - (zStart - zEnd) * (i / rows);
      const a = roadPoint(z, p0[0], p0[1]);
      const b = roadPoint(z, p1[0], p1[1]);
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      const v = (zStart - z) / tile;
      uvs.push(arc[k] / tile, v, arc[k + 1] / tile, v);
    }
    for (let i = 0; i < rows; i++) {
      const a = base + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------- 手続き型の小テクスチャ ----------
function makeCrackTexture(seed) {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  const rng = makeRng(seed);
  ctx.clearRect(0, 0, 512, 512);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const drawCrack = (x, y, ang, len, width, depth) => {
    ctx.beginPath();
    ctx.moveTo(x, y);
    const steps = Math.max(6, Math.floor(len / 12));
    let a = ang;
    let px = x;
    let py = y;
    for (let i = 0; i < steps; i++) {
      a += rng.range(-0.42, 0.42);
      const d = len / steps;
      px += Math.cos(a) * d;
      py += Math.sin(a) * d;
      ctx.lineTo(px, py);
    }
    // ひびの縁にわずかな明るい摩耗
    ctx.strokeStyle = `rgba(160,160,158,${0.10 + 0.06 * rng()})`;
    ctx.lineWidth = width + 2.2;
    ctx.stroke();
    ctx.strokeStyle = `rgba(0,0,0,${0.72 + 0.2 * rng()})`;
    ctx.lineWidth = width;
    ctx.stroke();
    if (depth > 0) {
      const branches = rng.int(1, 2);
      for (let b = 0; b < branches; b++) {
        const t = rng.range(0.25, 0.85);
        const bx = x + Math.cos(ang) * len * t + rng.range(-10, 10);
        const by = y + Math.sin(ang) * len * t + rng.range(-10, 10);
        drawCrack(bx, by, ang + rng.range(-1.2, 1.2), len * rng.range(0.28, 0.55), width * 0.65, depth - 1);
      }
    }
  };

  const n = rng.int(2, 3);
  for (let i = 0; i < n; i++) {
    drawCrack(rng.range(40, 470), rng.range(30, 480), rng.range(0, Math.PI * 2), rng.range(180, 320), rng.range(1.4, 2.8), 2);
  }
  // 細かい亀裂
  for (let i = 0; i < 7; i++) {
    drawCrack(rng.range(30, 480), rng.range(30, 480), rng.range(0, Math.PI * 2), rng.range(30, 80), 0.8, 0);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeManholeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(256, 256, 20, 256, 256, 256);
  grad.addColorStop(0, '#3a3c3e');
  grad.addColorStop(0.7, '#2c2e30');
  grad.addColorStop(1, '#1d1f21');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // 外周リング
  ctx.strokeStyle = '#141516';
  ctx.lineWidth = 10;
  for (const r of [238, 226, 176, 168]) {
    ctx.beginPath();
    ctx.arc(256, 256, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(190,195,198,0.26)';
  ctx.lineWidth = 3;
  for (const r of [246, 231, 171]) {
    ctx.beginPath();
    ctx.arc(256, 256, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 中央の市松模様
  ctx.save();
  ctx.beginPath();
  ctx.arc(256, 256, 158, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(256, 256);
  ctx.rotate(Math.PI / 4);
  const cell = 26;
  for (let i = -8; i < 8; i++) {
    for (let j = -8; j < 8; j++) {
      if ((i + j) % 2 === 0) {
        ctx.fillStyle = '#191b1d';
        ctx.fillRect(i * cell, j * cell, cell - 4, cell - 4);
      } else {
        ctx.fillStyle = '#4a4d50';
        ctx.fillRect(i * cell + 2, j * cell + 2, cell - 8, cell - 8);
      }
    }
  }
  ctx.restore();
  // 模様の刻印風テキスト
  ctx.fillStyle = 'rgba(210,214,218,0.36)';
  ctx.font = 'bold 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('下水', 256, 150);
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('雨水', 256, 372);
  // 汚れ
  const rng = makeRng(77);
  for (let i = 0; i < 180; i++) {
    ctx.fillStyle = rng.chance(0.5) ? 'rgba(70,55,35,0.16)' : 'rgba(0,0,0,0.22)';
    const r = rng.range(4, 26);
    ctx.beginPath();
    ctx.arc(rng.range(20, 492), rng.range(20, 492), r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// ---------- 本体 ----------
export function buildRoad(scene, M, textures, planar, opts = {}) {
  const group = new THREE.Group();
  group.name = 'RoadAndGutters';
  const zStart = ALLEY.zStart;
  const zEnd = ALLEY.zEnd;
  const rng = makeRng(4242);
  const puddles = [];

  const asphaltTextures = (textures && textures.asphalt) || {};
  const puddleMask = asphaltTextures.puddleMap || (textures && textures.puddleMap) || null;

  // ---- アスファルト本体（濡れシェーダー注入） ----
  const roadTile = asphaltTextures.tileMeters || 3.2;
  const roadGeo = lateralRibbon(
    zStart, zEnd, 0.5,
    -ALLEY.halfRoad, ALLEY.halfRoad, 0.0,
    (ALLEY.halfRoad * 2) / roadTile, roadTile, 4
  );
  const baseAsphalt = new THREE.MeshStandardMaterial({
    map: asphaltTextures.map || null,
    normalMap: asphaltTextures.normalMap || null,
    roughnessMap: asphaltTextures.roughnessMap || null,
    color: 0xffffff,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 1.1,
  });
  if (baseAsphalt.normalMap) baseAsphalt.normalScale.set(0.65, 0.65);
  const wetMat = createWetAsphaltMaterial(baseAsphalt, planar, puddleMask, {
    wetScale: opts.wetScale ?? 0.09,
    reflStrength: opts.reflStrength ?? 1.0,
    puddleThreshold: opts.puddleThreshold ?? 0.58,
  });
  // ベースのマップ変換が残っているとタイルがずれるので、アスファルト系テクスチャは等倍に揃える
  for (const key of ['map', 'normalMap', 'roughnessMap', 'aoMap']) {
    const t = wetMat[key];
    if (t && t.repeat && (t.repeat.x !== 1 || t.repeat.y !== 1)) {
      const c = t.clone();
      c.repeat.set(1, 1);
      c.offset.set(0, 0);
      c.needsUpdate = true;
      wetMat[key] = c;
    }
  }
  wetMat.color.set(0xffffff);
  wetMat.roughness = 0.9;
  wetMat.envMapIntensity = 1.15;
  wetMat.needsUpdate = true;

  const roadMesh = new THREE.Mesh(roadGeo, wetMat);
  roadMesh.name = 'WetAsphalt';
  roadMesh.receiveShadow = true;
  roadMesh.castShadow = false;
  group.add(roadMesh);
  if (planar) planar.hide.add(roadMesh);

  // ---- 路肩のコンクリート帯（建物の下まで） ----
  const apronMat = (M.concreteWet || M.concrete || new THREE.MeshStandardMaterial({ color: 0x55565a, roughness: 0.82 })).clone();
  apronMat.color.multiplyScalar(0.82);
  apronMat.roughness = Math.max(0.55, apronMat.roughness);
  for (const side of [-1, 1]) {
    const a = side > 0 ? ALLEY.halfPaved : -3.9;
    const b = side > 0 ? 3.9 : -ALLEY.halfPaved;
    const geo = lateralRibbon(zStart, zEnd, 0.75, a, b, -0.004, (b - a) / 1.6, 1.6, 2);
    const m = new THREE.Mesh(geo, apronMat);
    m.receiveShadow = true;
    m.castShadow = false;
    m.name = 'Apron';
    group.add(m);
  }

  // ---- U 字溝 ----
  const gutterMat = (M.concreteWet || M.concrete || new THREE.MeshStandardMaterial({ color: 0x6b6c6e, roughness: 0.78 })).clone();
  gutterMat.color.multiplyScalar(0.92);
  gutterMat.roughness = 0.62;
  gutterMat.envMapIntensity = 1.0;
  for (const side of [-1, 1]) {
    const prof = gutterProfile(side);
    const geo = extrudeProfile(zStart, zEnd, 0.55, prof, 0.8);
    const m = new THREE.Mesh(geo, gutterMat);
    m.receiveShadow = true;
    m.castShadow = false;
    m.name = side > 0 ? 'GutterRight' : 'GutterLeft';
    group.add(m);

    // 溝の底の水
    const latA = side > 0 ? 1.868 : -2.072;
    const latB = side > 0 ? 2.072 : -1.868;
    const waterGeo = lateralRibbon(zStart, zEnd, 0.75, latA, latB, -0.077, 0.2, 0.8, 1);
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x070b10,
      roughness: 0.045,
      metalness: 0.0,
      envMapIntensity: 1.35,
    });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.receiveShadow = true;
    water.castShadow = false;
    group.add(water);
  }

  // ---- 側溝の蓋（インスタンス）とグレーチング ----
  const grateSpots = [
    { z: 24.6, side: -1 }, { z: 11.6, side: 1 }, { z: -0.6, side: -1 },
    { z: -12.2, side: 1 }, { z: -23.8, side: -1 }, { z: -35.4, side: 1 },
    { z: -46.8, side: -1 },
  ];
  const lidList = [];
  const lidLen = 0.61;
  const lidPitch = 0.655;
  for (const side of [-1, 1]) {
    for (let s = 1.0; s < (zStart - zEnd) - 1.0; s += lidPitch) {
      const z = zStart - s;
      const nearGrate = grateSpots.some((g) => g.side === side && Math.abs(g.z - z) < 0.72);
      if (nearGrate) continue;
      lidList.push({ z, side });
    }
  }
  const lidMat = (M.concreteWet || M.concrete || new THREE.MeshStandardMaterial({ color: 0x8b8c8e, roughness: 0.7 })).clone();
  lidMat.color.set(0xffffff);
  lidMat.roughness = 0.52;
  lidMat.envMapIntensity = 1.0;

  const lidGeo = new THREE.BoxGeometry(0.325, 0.028, lidLen);
  const lids = new THREE.InstancedMesh(lidGeo, lidMat, lidList.length);
  lids.name = 'GutterLids';
  lids.receiveShadow = true;
  lids.castShadow = false;
  lids.frustumCulled = false;

  const slotMat = (M.metalDark || new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.8 })).clone();
  slotMat.color.set(0x060708);
  const slotGeo = new THREE.BoxGeometry(0.085, 0.006, 0.022);
  const slots = new THREE.InstancedMesh(slotGeo, slotMat, lidList.length * 2);
  slots.name = 'GutterLidSlots';
  slots.castShadow = false;
  slots.receiveShadow = false;
  slots.frustumCulled = false;

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  let li = 0;
  let si = 0;
  for (const item of lidList) {
    const yaw = yawTowardCamera(item.z);
    const lat = item.side * 1.97;
    const p = roadPoint(item.z, lat, 0.0135);
    const tilt = rng.range(-0.006, 0.006);
    dummy.position.copy(p);
    dummy.rotation.set(0, yaw, tilt);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    lids.setMatrixAt(li, dummy.matrix);
    const shade = rng.range(0.62, 0.98);
    col.setRGB(shade * 0.95, shade * 0.94, shade * 0.92);
    lids.setColorAt(li, col);
    li++;

    // 蓋の持ち手スリット 2 本
    for (const zOff of [-0.17, 0.17]) {
      const f = alleyFrame(item.z);
      const offX = -f.forwardX * zOff;
      const offZ = -f.forwardZ * zOff;
      dummy.position.set(p.x + offX, 0.0295, p.z + offZ);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      slots.setMatrixAt(si++, dummy.matrix);
    }
  }
  lids.count = li;
  slots.count = si;
  lids.instanceMatrix.needsUpdate = true;
  if (lids.instanceColor) lids.instanceColor.needsUpdate = true;
  slots.instanceMatrix.needsUpdate = true;
  group.add(lids, slots);

  // グレーチング
  const grateMat = (M.drainGrate || M.metalDark || new THREE.MeshStandardMaterial({ color: 0x1d2023, roughness: 0.5, metalness: 0.7 })).clone();
  grateMat.color.set(0x8e9498);
  grateMat.metalness = 0.75;
  grateMat.roughness = 0.42;
  grateMat.envMapIntensity = 1.15;
  const frameMat = grateMat.clone();
  frameMat.color.set(0x666b6f);
  for (const g of grateSpots) {
    const grp = new THREE.Group();
    grp.position.copy(roadPoint(g.z, g.side * 1.97, 0.0));
    grp.rotation.y = yawTowardCamera(g.z);
    // 外枠
    grp.add(new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.03, 0.05), frameMat).translateY(0.014));
    grp.add(new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.03, 0.05), frameMat).translateY(0.014).translateZ(0.31));
    grp.add(new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.03, 0.05), frameMat).translateY(0.014).translateZ(-0.31));
    grp.add(new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.03, 0.62), frameMat).translateX(0.148).translateY(0.014));
    grp.add(new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.03, 0.62), frameMat).translateX(-0.148).translateY(0.014));
    // 横桟
    for (let i = 0; i < 8; i++) {
      const z = -0.27 + i * 0.077;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.255, 0.02, 0.032), grateMat);
      bar.position.set(0, 0.013, z);
      grp.add(bar);
    }
    // 溝の暗がり
    const dark = new THREE.Mesh(
      new THREE.PlaneGeometry(0.27, 0.6),
      new THREE.MeshBasicMaterial({ color: 0x030405, toneMapped: false })
    );
    dark.rotation.x = -Math.PI / 2;
    dark.position.y = 0.002;
    grp.add(dark);
    grp.traverse((o) => { if (o.isMesh && o.material !== dark.material) { o.castShadow = false; o.receiveShadow = true; } });
    group.add(grp);
  }

  // ---- マンホール ----
  const manholeTex = makeManholeTexture();
  const manholeMat = new THREE.MeshStandardMaterial({
    map: manholeTex,
    roughness: 0.42,
    metalness: 0.42,
    envMapIntensity: 1.35,
    color: 0xdde0e4,
  });
  const manholeGeo = new THREE.CylinderGeometry(0.335, 0.34, 0.018, 44, 1);
  const manholes = [
    { z: 10.2, lat: -0.55, rot: 0.3 },
    { z: -4.6, lat: 0.48, rot: 1.1 },
    { z: -18.6, lat: 0.62, rot: 0.6 },
  ];
  for (const m of manholes) {
    const mesh = new THREE.Mesh(manholeGeo, manholeMat);
    mesh.position.copy(roadPoint(m.z, m.lat, 0.007));
    mesh.rotation.y = yawTowardCamera(m.z) + m.rot;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    group.add(mesh);
  }

  // ---- ひび割れデカール ----
  const crackTextures = [makeCrackTexture(11), makeCrackTexture(29), makeCrackTexture(53)];
  const crackSpecs = [
    [13.8, -0.7, 2.6, 4.0, 0.2], [8.8, 0.75, 2.2, 3.4, -0.45], [4.2, -0.5, 2.8, 4.2, 0.1],
    [0.5, 0.7, 2.3, 3.6, 0.55], [-3.8, -0.55, 2.6, 4.4, -0.2], [-8.2, 0.3, 2.4, 3.8, 0.3],
    [-12.2, -0.4, 2.5, 4.0, -0.1], [19.5, 0.4, 2.4, 3.6, 0.25], [-20.5, 1.2, 2.6, 4.2, 0.4],
  ];
  const crackMats = crackTextures.map((tex) => new THREE.MeshBasicMaterial({
    map: tex, transparent: true, opacity: 0.82, depthWrite: false,
    color: 0x050506, toneMapped: false, fog: true,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  crackSpecs.forEach(([z, lat, w, d, rot], i) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), crackMats[i % crackMats.length]);
    m.position.copy(roadPoint(z, lat, 0.0065));
    m.rotation.set(-Math.PI / 2, 0, yawTowardCamera(z) + rot);
    m.renderOrder = 1;
    group.add(m);
  });

  // ---- 落ち葉（濡れた小片） ----
  const leafGeo = new THREE.CircleGeometry(1, 6);
  leafGeo.rotateX(-Math.PI / 2);
  leafGeo.scale(1, 1, 0.55);
  const leafMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.34, metalness: 0.0,
    side: THREE.DoubleSide, envMapIntensity: 1.0,
  });
  const LEAF_N = 110;
  const leaves = new THREE.InstancedMesh(leafGeo, leafMat, LEAF_N);
  leaves.name = 'FallenLeaves';
  leaves.castShadow = false;
  leaves.receiveShadow = true;
  leaves.frustumCulled = false;
  const leafColors = [0x5c3c1d, 0x6d5224, 0x40381c, 0x7b4a22, 0x32391d, 0x8a5a26, 0x29311c];
  for (let i = 0; i < LEAF_N; i++) {
    const z = rng.range(zEnd + 6, zStart - 2);
    // 側溝際と水たまりの縁に偏らせる
    const edge = rng.chance(0.72);
    const lat = edge
      ? (rng.chance(0.5) ? 1 : -1) * rng.range(1.28, 1.78)
      : rng.range(-1.45, 1.45);
    const p = roadPoint(z, lat, 0.011);
    dummy.position.copy(p);
    dummy.rotation.set(0, rng.range(0, Math.PI * 2), rng.range(-0.08, 0.08));
    const sc = rng.range(0.028, 0.062);
    dummy.scale.set(sc * rng.range(0.8, 1.3), 1, sc * rng.range(0.8, 1.4));
    dummy.updateMatrix();
    leaves.setMatrixAt(i, dummy.matrix);
    col.setHex(leafColors[Math.floor(rng() * leafColors.length)]);
    col.multiplyScalar(rng.range(0.7, 1.15));
    leaves.setColorAt(i, col);
  }
  leaves.instanceMatrix.needsUpdate = true;
  if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
  group.add(leaves);

  // ---- ヒーロー水たまり（平面反射を直接サンプリング） ----
  const puddleSpecs = [
    { z: 16.6, lat: 0.42, w: 1.05, d: 1.7, seed: 10.5, opacity: 0.9 },
    { z: 13.3, lat: -0.5, w: 1.5, d: 2.45, seed: 1.3, opacity: 0.94 },
    { z: 11.9, lat: 0.86, w: 0.82, d: 1.35, seed: 4.1, opacity: 0.88 },
    { z: 9.1, lat: -0.86, w: 0.95, d: 1.55, seed: 2.2, opacity: 0.9 },
    { z: 6.3, lat: 0.3, w: 1.08, d: 1.95, seed: 5.7, opacity: 0.92 },
    { z: 3.0, lat: -0.62, w: 1.22, d: 2.05, seed: 3.4, opacity: 0.92 },
    { z: -0.6, lat: 0.68, w: 0.98, d: 1.6, seed: 6.3, opacity: 0.9 },
    { z: -4.1, lat: -0.5, w: 1.3, d: 2.15, seed: 7.8, opacity: 0.93 },
    { z: -8.3, lat: 0.38, w: 1.48, d: 2.3, seed: 8.6, opacity: 0.94 },
    { z: -11.2, lat: 0.42, w: 1.55, d: 2.45, seed: 8.9, opacity: 0.94 },
    { z: -13.2, lat: 0.25, w: 1.2, d: 1.85, seed: 9.2, opacity: 0.93 },
    // 側溝際の小さな水たまり
    { z: 14.6, lat: -1.55, w: 0.55, d: 1.2, seed: 12.1, opacity: 0.86 },
    { z: 7.8, lat: 1.56, w: 0.5, d: 1.05, seed: 13.4, opacity: 0.86 },
    { z: 1.2, lat: -1.58, w: 0.52, d: 1.1, seed: 14.7, opacity: 0.86 },
    { z: -6.4, lat: 1.58, w: 0.48, d: 1.0, seed: 15.2, opacity: 0.86 },
    { z: -12.6, lat: -1.5, w: 0.56, d: 1.25, seed: 16.8, opacity: 0.86 },
    { z: -22.0, lat: 0.75, w: 1.3, d: 2.2, seed: 17.3, opacity: 0.92 },
  ];
  puddleSpecs.forEach((spec, i) => {
    if (!puddleMask) return;
    const mesh = createPuddleDecal(planar, puddleMask, {
      ...spec,
      ripple: 1.0,
      tint: 0x090d13,
      fresnelBias: 0.22,
    });
    mesh.position.copy(roadPoint(spec.z, spec.lat, 0.009 + (i % 7) * 0.0005));
    mesh.rotation.y = yawTowardCamera(spec.z) + (i % 3 - 1) * 0.05;
    mesh.name = 'HeroPuddle';
    group.add(mesh);
    puddles.push(mesh);
    if (planar) planar.hide.add(mesh);
  });

  function update(t) {
    if (wetMat.userData.wetUniforms) wetMat.userData.wetUniforms.uTime.value = t;
    for (const p of puddles) p.userData.uniforms.uTime.value = t;
  }

  return {
    group,
    update,
    wetMaterial: wetMat,
    puddles,
    roadMesh,
    puddleMaskPresent: !!puddleMask,
  };
}
