// マテリアルライブラリ（docs/CONTRACTS.md の全キーを網羅）
// 濡れた路地に映えるよう、PBR は Standard / Physical、発光系は HDR の Basic。
import * as THREE from 'three';
import { createTextures } from './textures.js';

// テクスチャセットを適用した MeshStandardMaterial を作る
function std(set, params = {}, normalScale = 1) {
  const m = new THREE.MeshStandardMaterial({
    roughness: 1,
    metalness: 0,
    envMapIntensity: 1.08,
    ...params,
  });
  if (set) {
    if (set.map) m.map = set.map;
    if (set.roughnessMap) m.roughnessMap = set.roughnessMap;
    if (set.normalMap) {
      m.normalMap = set.normalMap;
      m.normalScale.set(normalScale, normalScale);
    }
  }
  return m;
}

// テクスチャセットを適用した MeshPhysicalMaterial を作る
function phys(set, params = {}, normalScale = 1) {
  const m = new THREE.MeshPhysicalMaterial({
    roughness: 1,
    metalness: 0,
    envMapIntensity: 1.2,
    ...params,
  });
  if (set) {
    if (set.map) m.map = set.map;
    if (set.roughnessMap) m.roughnessMap = set.roughnessMap;
    if (set.normalMap) {
      m.normalMap = set.normalMap;
      m.normalScale.set(normalScale, normalScale);
    }
  }
  return m;
}

// HDR 発光の MeshBasicMaterial。色成分は 1 を超えてよい（Linear 作業空間）。
function hdr(r, g, b, opts = {}) {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color(r, g, b),
    toneMapped: false,
    fog: true,
    ...opts,
  });
}

export function createMaterials(renderer) {
  const T = createTextures(renderer);
  const M = {};
  const DS = THREE.DoubleSide;

  // =========================================================================
  // 壁・屋根・コンクリート
  // =========================================================================
  M.mortarCream = std(T.mortarCream, { envMapIntensity: 1.05 }, 1.0);
  M.mortarWarm = std(T.mortarWarm, { envMapIntensity: 1.05 }, 1.0);
  M.mortarGray = std(T.mortarGray, { envMapIntensity: 1.05 }, 1.0);
  M.mortarWeathered = std(T.mortarWeathered, { envMapIntensity: 1.05 }, 1.05);

  M.plasterWhite = std(T.plasterWhite, { envMapIntensity: 1.05 }, 1.0);

  M.concrete = std(T.concrete, { envMapIntensity: 1.1 }, 1.0);
  M.concreteDark = std(T.concrete, { color: 0xa9a9ab, envMapIntensity: 1.1 }, 1.0);
  M.concreteWet = std(T.concrete, { color: 0x8f9194, roughness: 0.74, envMapIntensity: 1.2 }, 1.0);

  M.blockWall = std(T.blockWall, { envMapIntensity: 1.05 }, 1.1);
  M.blockWallMoss = std(T.blockWallMoss, { envMapIntensity: 1.05 }, 1.1);
  M.stone = std(T.stone, { envMapIntensity: 1.05 }, 1.05);

  M.roofTile = std(T.roofTile, { envMapIntensity: 1.25 }, 1.05);
  M.roofTileDark = std(T.roofTileDark, { envMapIntensity: 1.25 }, 1.05);
  M.roofTileBrown = std(T.roofTileBrown, { envMapIntensity: 1.2 }, 1.05);
  M.roofMetal = std(T.roofMetal, { metalness: 0.6, envMapIntensity: 1.3 }, 1.1);
  M.ridgeTile = std(T.roofTileDark, { color: 0xdfe2e6, envMapIntensity: 1.3 }, 1.1);

  // =========================================================================
  // 木
  // =========================================================================
  M.woodDark = std(T.woodDark, { envMapIntensity: 1.05 }, 1.0);
  M.woodBrown = std(T.woodBrown, { envMapIntensity: 1.05 }, 1.0);
  M.woodWeathered = std(T.woodWeathered, { envMapIntensity: 1.0 }, 1.0);
  M.woodRed = std(T.woodRed, { envMapIntensity: 1.05 }, 1.0);
  M.plywood = std(T.plywood, { envMapIntensity: 1.05 }, 1.0);

  // =========================================================================
  // 金属
  // =========================================================================
  M.metalGalvanized = std(T.galvanized, { metalness: 0.85, envMapIntensity: 1.3 }, 1.0);
  M.metalDark = std(T.metalDark, { metalness: 0.7, envMapIntensity: 1.25 }, 1.0);
  M.metalRust = std(T.rust, { metalness: 0.15, envMapIntensity: 1.0 }, 1.05);

  M.chrome = new THREE.MeshStandardMaterial({
    color: 0xd9dde2,
    metalness: 1.0,
    roughness: 0.08,
    envMapIntensity: 1.4,
  });
  M.aluminum = new THREE.MeshStandardMaterial({
    color: 0xbfc4c9,
    metalness: 0.92,
    roughness: 0.32,
    envMapIntensity: 1.35,
    normalMap: T.galvanized.normalMap,
  });
  M.aluminum.normalScale.set(0.22, 0.22);

  // =========================================================================
  // ガラス・発光（HDR 基本色 > 1 を含む）
  // =========================================================================
  M.glassDark = new THREE.MeshPhysicalMaterial({
    color: 0x0a1017,
    roughness: 0.06,
    metalness: 0.0,
    ior: 1.5,
    specularIntensity: 1.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.35,
  });
  M.glassBlue = new THREE.MeshPhysicalMaterial({
    color: 0x1b3348,
    roughness: 0.07,
    metalness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.3,
  });

  // 窓明かり: windowGlow（カーテンのひだ・室内の影）を HDR 色で乗算
  const winOpts = { map: T.windowGlow.map };
  M.windowLitWarm = hdr(4.8, 2.9, 1.45, winOpts); // 平均輝度 ~1.8、ピーク ~3.2
  M.windowLitAmber = hdr(5.3, 2.5, 0.9, winOpts);
  M.windowLitDim = hdr(3.8, 2.55, 1.45, winOpts);
  M.windowLitCool = hdr(2.9, 3.3, 3.7, winOpts);

  // 布団・カーテン: 織り目テクスチャ + ほんのり暖かい発光
  M.futon = std(
    T.cloth,
    {
      color: 0xece2d2,
      roughness: 0.92,
      side: DS,
      emissive: new THREE.Color(0xffb377),
      emissiveIntensity: 0.35,
      emissiveMap: T.cloth.map,
      envMapIntensity: 1.0,
    },
    0.8
  );
  M.curtain = std(
    T.cloth,
    {
      color: 0xf3e4c8,
      roughness: 0.92,
      side: DS,
      emissive: new THREE.Color(0xffbf7a),
      emissiveIntensity: 0.55,
      emissiveMap: T.cloth.map,
      envMapIntensity: 1.0,
    },
    0.8
  );

  // ランプ・ヘッドライト・テールライト: レンズ光芒テクスチャ付き HDR
  const lens = { map: T.glowLens.map };
  M.lampGlow = hdr(6.5, 4.0, 1.7, lens); // 中心 ~4.4、平均 ~2.1
  M.headlight = hdr(6.2, 5.8, 5.1, lens); // 中心 ~5.8、平均 ~2.7
  M.taillight = hdr(6.5, 0.55, 0.28, lens); // 赤の HDR
  M.emissiveWarm = hdr(3.6, 2.15, 1.05);
  M.emissiveRed = hdr(5.4, 0.52, 0.34);
  M.emissiveWhite = hdr(3.2, 3.3, 3.5);

  // =========================================================================
  // 車
  // =========================================================================
  M.carPaint = phys(
    T.carPaint,
    {
      color: 0x3b5674,
      metalness: 0.72,
      roughness: 1.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.055,
      envMapIntensity: 1.35,
    },
    0.35
  );
  M.carPaintDark = phys(
    T.carPaint,
    {
      color: 0x161b23,
      metalness: 0.72,
      roughness: 1.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.055,
      envMapIntensity: 1.35,
    },
    0.35
  );
  M.carGlass = new THREE.MeshPhysicalMaterial({
    color: 0x070c12,
    roughness: 0.05,
    metalness: 0.0,
    ior: 1.5,
    specularIntensity: 1.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.4,
  });
  M.rubber = std(
    null,
    { color: 0x2c2c2e, roughness: 0.9, metalness: 0.0, envMapIntensity: 1.0 },
    0.4
  );
  M.rubber.map = T.plastic.map;
  M.rubber.normalMap = T.plastic.normalMap;
  M.rubber.normalScale.set(0.4, 0.4);

  M.licensePlate = std(T.licensePlate, { metalness: 0.15, envMapIntensity: 1.2 });

  // =========================================================================
  // 植物・土
  // =========================================================================
  const leafParams = { side: DS, roughness: 1.0, envMapIntensity: 1.05 };
  M.leafDark = std(T.foliage, { ...leafParams, color: 0x3f5e33 }, 0.9);
  M.leafMid = std(T.foliage, { ...leafParams, color: 0x577a3c }, 0.9);
  M.leafLight = std(T.foliage, { ...leafParams, color: 0x7a9a4c }, 0.9);
  M.pine = std(T.foliage, { ...leafParams, color: 0x33493a }, 0.9);
  M.hedge = std(T.foliage, { ...leafParams, color: 0x4a6a38 }, 0.9);

  M.trunk = std(T.bark, { envMapIntensity: 1.0 }, 1.0);
  M.bark = std(T.bark, { color: 0xaca69c, envMapIntensity: 1.0 }, 1.0);
  M.soil = std(T.soil, { envMapIntensity: 1.0 }, 1.0);
  M.moss = std(T.moss, { envMapIntensity: 1.0 }, 1.0);

  // =========================================================================
  // 鉢・小物・建材
  // =========================================================================
  M.terracotta = std(T.terracotta, { envMapIntensity: 1.05 }, 1.0);

  M.potCeramic = phys(
    T.ceramic,
    { color: 0x8c6044, clearcoat: 0.7, clearcoatRoughness: 0.12, envMapIntensity: 1.25 },
    0.8
  );
  M.potBlue = phys(
    T.ceramic,
    { color: 0x2c4f86, clearcoat: 0.8, clearcoatRoughness: 0.1, envMapIntensity: 1.3 },
    0.8
  );
  M.potWhite = phys(
    T.ceramic,
    { color: 0xe6e4dc, clearcoat: 0.6, clearcoatRoughness: 0.14, envMapIntensity: 1.2 },
    0.8
  );
  M.porcelain = phys(
    T.porcelain,
    { color: 0xffffff, clearcoat: 1.0, clearcoatRoughness: 0.05, envMapIntensity: 1.3 },
    0.6
  );

  M.plasticWhite = std(T.plastic, { color: 0xe2e2de, envMapIntensity: 1.1 }, 0.7);
  M.plasticGray = std(T.plastic, { color: 0x8c8f92, envMapIntensity: 1.1 }, 0.7);
  M.plasticBeige = std(T.plastic, { color: 0xd0c3aa, envMapIntensity: 1.1 }, 0.7);

  M.mailboxRed = std(
    T.plastic,
    { color: 0xb62d22, metalness: 0.25, roughness: 0.85, envMapIntensity: 1.15 },
    0.7
  );
  M.mailboxSilver = std(
    T.galvanized,
    { color: 0xd6d8da, metalness: 0.85, envMapIntensity: 1.3 },
    0.8
  );

  M.drainGrate = std(T.drainGrate, { metalness: 0.7, envMapIntensity: 1.2 }, 1.0);
  M.roadCurb = std(T.concrete, { color: 0xb9b9b6, roughness: 0.95, envMapIntensity: 1.0 }, 1.0);

  M.signYellow = std(
    T.plastic,
    { color: 0xe6b41f, metalness: 0.25, roughness: 0.85, envMapIntensity: 1.15 },
    0.6
  );
  M.signBlue = std(
    T.plastic,
    { color: 0x1c4f9b, metalness: 0.25, roughness: 0.85, envMapIntensity: 1.15 },
    0.6
  );

  M.tarpBlue = std(T.tarp, { color: 0x2d5f9e, side: DS, envMapIntensity: 1.15 }, 1.0);
  M.clothBlue = std(T.cloth, { color: 0x4e6d95, side: DS, envMapIntensity: 1.0 }, 0.8);
  M.clothWhite = std(T.cloth, { color: 0xdcd8d0, side: DS, envMapIntensity: 1.0 }, 0.8);

  M.bicycleFrame = std(
    T.plastic,
    { color: 0x2f4759, metalness: 0.6, roughness: 0.75, envMapIntensity: 1.25 },
    0.5
  );
  M.bicycleBlack = std(
    T.plastic,
    { color: 0x111213, metalness: 0.45, roughness: 0.85, envMapIntensity: 1.2 },
    0.5
  );

  const flower = (color) =>
    std(T.plastic, { color, roughness: 0.62, side: DS, envMapIntensity: 1.0 }, 0.35);
  M.flowerPink = flower(0xdc82a8);
  M.flowerYellow = flower(0xe3c247);
  M.flowerWhite = flower(0xe8e4dc);
  M.flowerRed = flower(0xc4383a);

  return { M, textures: T };
}

export default createMaterials;
