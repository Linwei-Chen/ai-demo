// props.js — 電柱・電線・街灯・車・植木・生活感プロップ
// 契约: export function buildProps(THREE, tex) -> { group, lights, carHeadlights }
// tex 项为 {map, rough, normal}，retex(texObj, rx, ry) 为 textures.js 提供的 helper。
import { L, centerX, centerAngle, frontX } from './layout.js';

export function buildProps(THREE, tex) {
  const group = new THREE.Group();
  group.name = 'props';
  const lights = [];        // 场景 PointLight（≤8）
  const carHeadlights = []; // 車の SpotLight ×2

  // ---------- 小工具 ----------
  let seed = 20240617;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  const std = (t, extra) => new THREE.MeshStandardMaterial(
    Object.assign({ map: t.map, roughnessMap: t.rough, normalMap: t.normal }, extra || {}));

  // 共用几何（scale で使い回す）
  const G = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
    plane: new THREE.PlaneGeometry(1, 1),
    wheel: new THREE.TorusGeometry(0.33, 0.028, 8, 22),
    band: new THREE.TorusGeometry(0.152, 0.012, 6, 16),
  };

  function mesh(geo, mat, sx, sy, sz, x, y, z, parent, cast = true, recv = true) {
    const m = new THREE.Mesh(geo, mat);
    m.scale.set(sx, sy, sz);
    m.position.set(x, y, z);
    m.castShadow = cast; m.receiveShadow = recv;
    (parent || group).add(m);
    return m;
  }

  // 葉：連続変位した blob（頂点ごとに不連続だと割れるので方向の連続関数で押す）
  function blobGeo(r, s) {
    const g = new THREE.IcosahedronGeometry(1, 1);
    const pos = g.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const d = 1 + 0.22 * Math.sin(v.x * 5.3 + s) * Math.cos(v.y * 4.7 - s * 1.3) * Math.sin(v.z * 6.1 + s * 0.7);
      pos.setXYZ(i, v.x * r * d, v.y * r * d, v.z * r * d);
    }
    g.computeVertexNormals();
    return g;
  }

  // たるみのある電線（中間点 sag だけ下げる放物線風）
  function sagTube(a, b, sag, r, mat) {
    const m = a.clone().lerp(b, 0.5); m.y -= sag;
    const curve = new THREE.CatmullRomCurve3([a, m, b]);
    const t = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, r, 5, false), mat);
    t.castShadow = true;
    group.add(t);
    return t;
  }

  // 枝葉が路地側へ出すぎる上限（frontX ±0.2）
  const limitX = (z, side) => side < 0 ? frontX(z, -1) + 0.2 : frontX(z, 1) - 0.2;
  // 半径 r の葉クラスタ中心が路地側へ越えない x
  const clampLeafX = (z, side, cx, r) => side < 0 ? Math.min(cx, limitX(z, side) - r) : Math.max(cx, limitX(z, side) + r);

  // ---------- マテリアル ----------
  const mConcrete = std(tex.retex(tex.concrete, 0.55, 2.2), { color: 0xb9b6ae });
  const mMetal = std(tex.retex(tex.metal, 1, 1), { color: 0x9aa0a6, metalness: 0.65, roughness: 0.55 });
  const mDarkMetal = new THREE.MeshStandardMaterial({ color: 0x24272c, metalness: 0.8, roughness: 0.5 });
  const mWire = new THREE.MeshStandardMaterial({ color: 0x0d1013, metalness: 0.35, roughness: 0.6 });
  const mWood = std(tex.retex(tex.wood, 0.6, 1.6), { color: 0x8a7458 });
  const mTrunk = std(tex.retex(tex.wood, 0.35, 2.0), { color: 0x5d4c3a });
  const mLeaf = new THREE.MeshStandardMaterial({ color: 0x2a3d22, roughness: 0.95, flatShading: true });
  const mLeafDark = new THREE.MeshStandardMaterial({ color: 0x1f2e1a, roughness: 0.95, flatShading: true });
  const mBody = new THREE.MeshStandardMaterial({ color: 0x14161a, metalness: 0.9, roughness: 0.12 });
  const mGlass = new THREE.MeshStandardMaterial({ color: 0x1a2028, metalness: 0, roughness: 0.05 });
  const mTire = new THREE.MeshStandardMaterial({ color: 0x0a0b0d, roughness: 0.9 });
  const mHeadGlow = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xfff2d0, emissiveIntensity: 2.5 });
  const mTailGlow = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xff2208, emissiveIntensity: 4 });
  const mLampGlow = new THREE.MeshStandardMaterial({ color: 0x1a1208, emissive: 0xffc27a, emissiveIntensity: 3 });
  const mVendPanel = new THREE.MeshStandardMaterial({ color: 0x0a1226, emissive: 0x2244aa, emissiveIntensity: 0.8 });

  // =========================================================
  // 電柱（utility poles）
  // =========================================================
  const poles = L.poleZs.map((z, i) => {
    const side = (i % 2 === 0) ? -1 : 1;
    const x = centerX(z) + side * (L.roadHalf + 0.55);
    const a = centerAngle(z);
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    group.add(g);

    // 主柱 r0.14 h8（専用 geometry、scale 適用不可）
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 8, 12), mConcrete);
    shaft.position.set(0, 4, 0);
    shaft.castShadow = shaft.receiveShadow = true;
    g.add(shaft);
    // 金具（リング）
    for (const y of [1.1, 3.2, 5.4]) {
      const b = new THREE.Mesh(G.band, mDarkMetal);
      b.rotation.x = Math.PI / 2;
      b.position.y = y; b.castShadow = true;
      g.add(b);
    }
    // 腕金（高圧3本を横並び 0.35m）— 路地に垂直な方向へ
    const arm = mesh(G.box, mDarkMetal, 1.35, 0.07, 0.07, 0, 7.42, 0, g);
    arm.rotation.y = a;
    const arm2 = mesh(G.box, mDarkMetal, 0.7, 0.06, 0.06, 0, 6.72, 0, g);
    arm2.rotation.y = a;
    // 絶碍子
    for (const k of [-0.35, 0, 0.35]) {
      const px = Math.cos(a) * k, pz = -Math.sin(a) * k;
      mesh(G.cyl, mConcrete, 0.09, 0.22, 0.09, px, 7.56, pz, g);
    }
    // 変圧器（1本おき）
    if (i % 2 === 1) {
      const tf = mesh(G.cyl, mDarkMetal, 0.56, 0.62, 0.56, 0.22 * Math.cos(a), 6.95, -0.22 * Math.sin(a), g);
      tf.rotation.z = Math.PI / 2;
      tf.rotation.y = a;
      mesh(G.cyl, mDarkMetal, 0.06, 0.18, 0.06, 0.22 * Math.cos(a), 7.35, -0.22 * Math.sin(a), g);
    }
    // 柱名札（路地側を向ける）
    const tag = mesh(G.plane, new THREE.MeshStandardMaterial({ color: 0xcfd3d6, roughness: 0.6 }),
      0.2, 0.13, 1, -side * 0.15, 2.3, 0, g, false, false);
    tag.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
    // 電柱取付の街灯（半分）＋注意看板
    if (i % 3 === 0) {
      mesh(G.box, mDarkMetal, 0.16, 0.1, 0.24, -side * 0.2, 4.6, 0.3, g);
      const glow = mesh(G.plane, mLampGlow, 0.12, 0.07, 1, -side * 0.28, 4.56, 0.3, g, false, false);
      glow.rotation.x = Math.PI / 2; // 下向き
    }
    if (i % 3 === 1) {
      const sign = mesh(G.plane, new THREE.MeshStandardMaterial({ color: 0xd8b02a, roughness: 0.7 }),
        0.34, 0.24, 1, -side * 0.15, 2.8, 0, g, false, false);
      sign.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    return { x, z, side };
  });

  // =========================================================
  // 電線：隣接電柱間（高圧3本 + 低压1本）と引き込み線
  // =========================================================
  for (let i = 0; i < poles.length - 1; i++) {
    const A = poles[i], B = poles[i + 1];
    const dx = B.x - A.x, dz = B.z - A.z;
    const len = Math.hypot(dx, dz);
    const perp = new THREE.Vector3(-dz / len, 0, dx / len); // 電線に垂直（水平）
    for (const k of [-0.35, 0, 0.35]) {
      const a0 = new THREE.Vector3(A.x + perp.x * k, 7.56, A.z + perp.z * k);
      const b0 = new THREE.Vector3(B.x + perp.x * k, 7.56, B.z + perp.z * k);
      sagTube(a0, b0, 0.8, 0.018, mWire);
    }
    // 低压1本（やや低め、路地側へ寄せる）
    const lo = new THREE.Vector3(perp.x * 0.15, 0, perp.z * 0.15);
    sagTube(
      new THREE.Vector3(A.x + lo.x, 6.78, A.z + lo.z),
      new THREE.Vector3(B.x + lo.x, 6.78, B.z + lo.z), 0.8, 0.018, mWire);
  }
  // 引き込み線：各電柱から nearby 建物前面へ（2〜3本、垂れ 0.3）
  poles.forEach((p, i) => {
    const zs = i % 2 === 0 ? [-1.7, 1.6, 3.4] : [-1.5, 1.8];
    for (const dz of zs) {
      const tz = p.z + dz;
      sagTube(
        new THREE.Vector3(p.x, 6.55, p.z),
        new THREE.Vector3(frontX(tz, p.side) + p.side * 0.05, 4.75, tz),
        0.3, 0.012, mWire);
    }
  });

  // =========================================================
  // 街灯（L.lampZs 左右交互、壁付け or 独立 pole、ヘッドは路地側へ）
  // =========================================================
  L.lampZs.forEach((z, i) => {
    const side = (i % 2 === 0) ? 1 : -1; // 電柱と逆側から始める
    const wallX = frontX(z, side);
    const a = centerAngle(z);
    const wallMounted = (i % 2 === 0);
    let hx, hy;
    if (wallMounted) {
      hx = wallX - side * 0.85; hy = 3.75;
      // 壁金具アーム
      const armM = mesh(G.box, mDarkMetal, 0.95, 0.07, 0.07, wallX - side * 0.45, hy + 0.12, z);
      armM.rotation.z = side * 0.18;
    } else {
      const px = wallX - side * 0.28;
      mesh(G.cyl, mDarkMetal, 0.1, 4.1, 0.1, px, 2.05, z);
      const armM = mesh(G.box, mDarkMetal, 0.85, 0.06, 0.06, px - side * 0.42, 4.05, z);
      armM.rotation.z = side * 0.25;
      hx = px - side * 0.8; hy = 3.95;
    }
    // 角型ヘッド
    const head = mesh(G.box, mDarkMetal, 0.34, 0.2, 0.56, hx, hy, z);
    head.rotation.y = a;
    // 下面の発光面
    const glow = mesh(G.plane, mLampGlow, 0.26, 0.46, 1, hx, hy - 0.105, z, group, false, false);
    glow.rotation.x = Math.PI / 2; // 下向きに発光面
    glow.rotation.z = -a;
    // 灯り
    const pl = new THREE.PointLight(0xffb46b, 22, 12, 2);
    pl.position.set(hx, hy - 0.18, z);
    group.add(pl);
    lights.push(pl);
  });

  // =========================================================
  // 車（L.carZ、路地中央、+z 向き＝ヘッドライトがプレイヤー側）
  // =========================================================
  {
    const cz = L.carZ, cx = centerX(cz);
    const car = new THREE.Group();
    car.position.set(cx, 0, cz);
    car.rotation.y = centerAngle(cz); // 路地の向きに沿って +z 向き
    group.add(car);

    // ボディ（軽自動車風 silhouette）
    mesh(G.box, mBody, 1.48, 0.78, 3.35, 0, 0.68, 0, car);          // 下半分
    mesh(G.box, mBody, 1.34, 0.6, 1.95, 0, 1.32, -0.12, car);        // キャビン
    mesh(G.box, mBody, 1.28, 0.08, 1.8, 0, 1.64, -0.12, car);        // 屋根
    mesh(G.box, mGlass, 1.37, 0.4, 1.97, 0, 1.36, -0.12, car);       // 窓帯ガラス
    mesh(G.box, mBody, 1.52, 0.26, 0.3, 0, 0.42, 1.6, car);          // フロントバンパー
    mesh(G.box, mBody, 1.52, 0.26, 0.3, 0, 0.42, -1.6, car);         // リアバンパー
    mesh(G.box, mDarkMetal, 1.1, 0.12, 3.36, 0, 0.3, 0, car);        // 側面アンダールミ
    // ホイール
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const w = mesh(G.cyl, mTire, 0.6, 0.16, 0.6, sx * 0.74, 0.3, sz * 1.08, car);
      w.rotation.z = Math.PI / 2;
      const hub = mesh(G.cyl, mDarkMetal, 0.34, 0.17, 0.34, sx * 0.76, 0.3, sz * 1.08, car);
      hub.rotation.z = Math.PI / 2;
    }
    // ヘッドライト（+z 面）+ SpotLight
    for (const sx of [-1, 1]) {
      mesh(G.plane, mHeadGlow, 0.36, 0.16, 1, sx * 0.5, 0.85, 1.76, car, false, false);
      const sl = new THREE.SpotLight(0xfff0d8, 30, 25, 0.5, 0.4, 1.5);
      sl.position.set(sx * 0.5, 0.82, 1.78);
      sl.castShadow = false;
      const tgt = new THREE.Object3D();
      tgt.position.set(sx * 1.4, -0.6, 13); // 路地手前（+z）の地面へ
      car.add(tgt);
      sl.target = tgt;
      car.add(sl);
      carHeadlights.push(sl);
    }
    // テール（-z 面）
    for (const sx of [-1, 1]) {
      const tl = mesh(G.plane, mTailGlow, 0.3, 0.14, 1, sx * 0.52, 0.88, -1.76, car, false, false);
      tl.rotation.y = Math.PI;
    }
    // ルームミラー的な黒帯・ドアライン
    mesh(G.box, mDarkMetal, 0.02, 0.5, 1.5, 0.745, 0.85, -0.2, car, false, false);
    mesh(G.box, mDarkMetal, 0.02, 0.5, 1.5, -0.745, 0.85, -0.2, car, false, false);
  }

  // =========================================================
  // 植木：大木（z=-30, -48 前後 左右）＋中木・低木
  // =========================================================
  function pine(z, side, h, s) {
    const baseX = frontX(z, side) + side * 1.7;
    const g = new THREE.Group();
    group.add(g);
    // 幹（路地側へ軽く曲がる 2 分割）
    const lean = -side * 0.35;
    const t1 = mesh(G.cyl, mTrunk, 0.34, h * 0.55, 0.34, baseX, h * 0.27, z, g);
    t1.rotation.z = -lean * 0.3;
    const topX = baseX + lean;
    const t2 = mesh(G.cyl, mTrunk, 0.22, h * 0.5, 0.22, baseX + lean * 0.55, h * 0.72, z, g);
    t2.rotation.z = -lean * 0.55;
    // 層状に潰した円盤葉（松）
    const layers = [[0.34, 2.3], [0.55, 1.85], [0.74, 1.35], [0.9, 0.85]];
    layers.forEach(([t, r], li) => {
      const y = h * (0.45 + t * 0.62);
      const cxLeaf = clampLeafX(z + li * 0.4 - 0.6, side, topX - side * r * 0.3, r);
      const b = mesh(new THREE.IcosahedronGeometry(1, 1), li % 2 ? mLeaf : mLeafDark,
        r, r * 0.34, r * 0.92, cxLeaf, y, z + li * 0.4 - 0.6, g);
      b.rotation.y = s + li;
    });
  }

  function tree(z, side, h, nBlobs, s) {
    const baseX = frontX(z, side) + side * 1.5;
    // 幹
    const t = mesh(G.cyl, mTrunk, 0.3, h * 0.75, 0.3, baseX, h * 0.37, z);
    t.rotation.z = -side * 0.12;
    // 変位球クラスタ
    for (let i = 0; i < nBlobs; i++) {
      const r = h * (0.34 + rnd() * 0.16);
      const bx = baseX - side * (0.2 + rnd() * 1.1) - side * r * 0.4;
      const bz = z + (rnd() - 0.5) * 2.4;
      const by = h * (0.62 + rnd() * 0.34);
      const cxLeaf = clampLeafX(bz, side, bx, r);
      mesh(blobGeo(r, s + i * 7.3), i % 2 ? mLeaf : mLeafDark,
        1, 0.88, 1, cxLeaf, by, bz);
      // 枝
      const br = mesh(G.cyl, mTrunk, 0.07, r * 1.4, 0.07, (baseX + cxLeaf) / 2, by - r * 0.5, (z + bz) / 2);
      br.rotation.z = side * (0.7 + rnd() * 0.4);
      br.rotation.x = (rnd() - 0.5) * 0.8;
    }
  }

  function shrub(z, side, r, s) {
    const x = frontX(z, side) + side * (r * 0.55);
    mesh(blobGeo(r, s), mLeaf, 1, 0.75, 1, clampLeafX(z, side, x, r), r * 0.62, z);
  }

  // 大木 4 本（z=-30, -48 前後、左右）
  pine(-29, -1, 6.2, 1.1);
  tree(-31.5, 1, 5.4, 4, 2.2);
  tree(-47, -1, 5.8, 5, 3.4);
  pine(-48.5, 1, 6.6, 4.9);
  // 中木
  tree(-14, 1, 3.6, 3, 5.5);
  pine(-40, 1, 4.2, 6.1);
  tree(-64, -1, 3.8, 3, 7.2);
  // 低木（塀際）
  shrub(-8, -1, 0.55, 8.1);
  shrub(-20, 1, 0.6, 9.3);
  shrub(-36, -1, 0.5, 10.7);
  shrub(-52, 1, 0.65, 11.9);
  shrub(-68, -1, 0.55, 12.4);

  // =========================================================
  // 生活感プロップ
  // =========================================================
  // --- 自転車 ×2（2 torus + frame box） ---
  function bike(z, side, ry) {
    const x = frontX(z, side) + side * 0.42;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    g.rotation.z = side * 0.08; // 壁にもたれ気味
    group.add(g);
    for (const sz of [-0.55, 0.55]) {
      const w = new THREE.Mesh(G.wheel, mTire);
      w.position.set(0, 0.33, sz); w.castShadow = true;
      g.add(w);
      mesh(G.cyl, mDarkMetal, 0.04, 0.06, 0.04, 0, 0.33, sz, g);
    }
    const fr1 = mesh(G.box, mDarkMetal, 0.05, 0.05, 0.95, 0, 0.62, 0, g);
    fr1.rotation.x = 0.12;
    mesh(G.box, mDarkMetal, 0.05, 0.5, 0.05, 0, 0.5, 0.42, g).rotation.x = -0.5;
    mesh(G.box, mDarkMetal, 0.05, 0.42, 0.05, 0, 0.5, -0.4, g).rotation.x = 0.45;
    mesh(G.box, mDarkMetal, 0.44, 0.04, 0.04, 0, 0.86, 0.52, g); // ハンドル
    mesh(G.box, mTire, 0.12, 0.05, 0.24, 0, 0.88, -0.34, g);     // サドル
    mesh(G.box, mDarkMetal, 0.02, 0.3, 0.34, side * 0.02, 0.5, 0.05, g); // キャリア風
  }
  bike(-14.5, 1, 0.15);
  bike(-38.5, -1, -0.2);

  // --- 自販機（路地奥の角・箱 + 薄い発光面板） ---
  {
    const z = -70.5, side = 1;
    const x = frontX(z, side) + side * 0.42;
    mesh(G.box, new THREE.MeshStandardMaterial({ color: 0x2a3f77, metalness: 0.4, roughness: 0.45 }),
      0.78, 1.85, 1.12, x, 0.93, z).rotation.y = centerAngle(z);
    const panel = mesh(G.plane, mVendPanel, 1.0, 1.45, 1, x - side * 0.4, 1.05, z, group, false, false);
    panel.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
    mesh(G.box, mDarkMetal, 0.1, 0.3, 0.06, x - side * 0.4, 0.55, z + 0.5); // コイン/商品受け
    const vl = new THREE.PointLight(0x4466cc, 3, 4, 2);
    vl.position.set(x - side * 0.7, 1.1, z);
    group.add(vl); lights.push(vl); // 予備①
  }

  // --- ゴミ集積：ネット + 袋（電柱 z=-22 際） ---
  {
    const z = -22.6, side = -1;
    const x = frontX(z, side) + side * 0.62;
    mesh(G.box, new THREE.MeshStandardMaterial({ color: 0x1d3a24, roughness: 0.9, transparent: true, opacity: 0.9 }),
      1.0, 0.55, 1.3, x, 0.42, z); // 覆いネット
    const bagCols = [0xdfe3e6, 0x274b8f, 0x2f7d4f];
    for (let i = 0; i < 3; i++) {
      const b = mesh(G.box, new THREE.MeshStandardMaterial({ color: bagCols[i], roughness: 0.85 }),
        0.36, 0.3, 0.52, x + (rnd() - 0.5) * 0.3, 0.16, z - 0.75 + i * 0.62);
      b.rotation.y = rnd() * 0.6;
    }
  }

  // --- 洗濯物干し（竿 + 布 plane 数枚） ---
  {
    const z = -8.5, side = 1;
    const x0 = frontX(z, side) + side * 0.15;
    mesh(G.cyl, mWood, 0.07, 1.7, 0.07, x0, 0.85, z - 0.9);
    mesh(G.cyl, mWood, 0.07, 1.7, 0.07, x0, 0.85, z + 1.5);
    const bar = mesh(G.box, mWood, 0.05, 0.05, 2.6, x0, 1.66, z + 0.3);
    bar.rotation.z = -0.02;
    const clothCols = [0xc9d6e3, 0xe3b8a8, 0x8fa88f, 0xd8d3c2];
    for (let i = 0; i < 4; i++) {
      const c = mesh(G.plane, new THREE.MeshStandardMaterial({
        color: clothCols[i], roughness: 0.9, side: THREE.DoubleSide }),
        0.6, 0.85, 1, x0 - 0.05, 1.2, z - 0.55 + i * 0.72, group, false, true);
      c.rotation.y = Math.PI / 2 + (rnd() - 0.5) * 0.25;
      c.rotation.x = (rnd() - 0.5) * 0.15;
    }
  }

  // --- トタン屋根の車庫風（z=-52 左） ---
  {
    const z = -52, side = -1;
    const x = frontX(z, side) + side * 1.5;
    const mZinc = std(tex.retex(tex.metal, 1.4, 1.2), { color: 0x8f959b, metalness: 0.7, roughness: 0.5 });
    for (const sx of [-1.1, 1.1]) for (const sz of [-1.6, 1.6]) {
      mesh(G.cyl, mDarkMetal, 0.09, 2.3, 0.09, x + sx, 1.15, z + sz);
    }
    const roof = mesh(G.box, mZinc, 2.9, 0.06, 3.9, x, 2.5, z);
    roof.rotation.z = -side * 0.14;
    mesh(G.box, mZinc, 2.9, 0.35, 0.06, x, 2.32, z + 1.95); // 破風
  }

  // --- 壁付け換気口 ---
  for (const [z, side] of [[-26, -1], [-44, 1], [-58, -1]]) {
    const x = frontX(z, side) + side * 0.07;
    mesh(G.box, mMetal, 0.14, 0.42, 0.42, x, 2.6, z);
    mesh(G.box, mDarkMetal, 0.05, 0.3, 0.3, x - side * 0.05, 2.6, z);
  }

  // --- 玄関灯（奥側・予備②）：最終 PointLight、合計 8 ---
  {
    const z = -36, side = -1;
    const x = frontX(z, side) + side * 0.25;
    mesh(G.box, mDarkMetal, 0.14, 0.2, 0.14, x, 2.5, z);
    const el = new THREE.PointLight(0xffb070, 5, 6, 2);
    el.position.set(x - side * 0.25, 2.4, z);
    group.add(el); lights.push(el);
  }

  return { group, lights, carHeadlights };
}
