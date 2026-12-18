// 奥に停まる国産コンパクトハッチバック（全長 3.85m 級）。
// 車体は側面プロファイル（Z-Y）を ExtrudeGeometry で押し出し、ベベルで丸みを付ける。
// ExtrudeGeometry のベベルは「中央平板部がシェイプより bevelSize 外へ膨らみ、両端キャップが
// 元のシェイプ輪郭になる」ので、実際の外シルエットを先に定義してから内側へ bevelSize 収縮した
// 輪郭をシェイプとして渡す（中央がルーフ中央の膨らみ、キャップがサイド面になる）。
// 座標: グループのローカル +Z が車のフロント（カメラ側）、+Y が上、接地は y=0。
import * as THREE from 'three';
import {
  ALLEY, lerp, smoothstep, glowSprite, contactShadow,
  roadPoint, yawTowardCamera,
} from './lib.js';

// ---------- 主要寸法 ----------
const HALF_W = 0.83;                 // ボディ最大半幅（サイド面）→ 全幅 1.66m
const BEVEL_T = 0.075;               // ベベルの厚み（車幅方向）
const BEVEL_S = 0.05;                // ベベルの輪郭インセット
const CORE_H = HALF_W - BEVEL_T;     // 中央平板部の半幅 0.755
const WHEEL_R = 0.31;                // タイヤ半径
const WHEEL_W = 0.185;               // タイヤ幅
const TRACK_X = 0.718;               // ホイール中心の |x|
const AXLE_F = 1.20;                 // フロントアクスル z
const AXLE_R = -1.30;                // リアアクスル z
const ARCH_MID_R = 0.33;             // タイヤハウス半径（中央平板部の実際の開口）
const ARCH_CAP_R = ARCH_MID_R + BEVEL_S; // サイド面（キャップ）の開口 0.39

// ヘッドライト位置（ローカル）
const HEAD_X = 0.555;
const HEAD_Y = 0.705;
const HEAD_Z = 1.888;

// ビーム（ローカル y=0 が路面）
const BEAM_LEN = 10.8;
const BEAM_END_Y = -0.38;

// ---------- 小ヘルパ ----------
function placed(geo, px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(px, py, pz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz)
  );
  geo.applyMatrix4(m);
  return geo;
}

function roundRectShape(w, h, r, cx = 0, cy = 0) {
  const shape = new THREE.Shape();
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  r = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4);
  shape.moveTo(x0 + r, y0);
  shape.lineTo(x1 - r, y0);
  shape.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(x1, y1 - r);
  shape.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  shape.lineTo(x0 + r, y1);
  shape.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(x0, y0 + r);
  shape.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  shape.closePath();
  return shape;
}

function roundRectGeo(w, h, r, cx = 0, cy = 0, seg = 4) {
  return new THREE.ShapeGeometry(roundRectShape(w, h, r, cx, cy), seg);
}

// 端に穴がある角丸リング（ベゼル用）
function roundRectRingGeo(w, h, r, holeW, holeH, holeR, cx = 0, cy = 0, seg = 4) {
  const shape = roundRectShape(w, h, r, cx, cy);
  shape.holes.push(roundRectShape(holeW, holeH, holeR, cx, cy));
  return new THREE.ShapeGeometry(shape, seg);
}

function trapezoidGeo(topW, botW, h, r = 0.03, seg = 3) {
  // 上辺 topW、下辺 botW、高さ h の台形（角丸め）
  const shape = new THREE.Shape();
  const ht = topW / 2, hb = botW / 2, y0 = -h / 2, y1 = h / 2;
  const k = r * 0.6;
  shape.moveTo(-hb + k, y0);
  shape.quadraticCurveTo(0, y0 - r * 0.4, hb - k, y0);
  shape.quadraticCurveTo(hb, y0, hb, y0 + k);
  shape.lineTo(ht, y1 - k);
  shape.quadraticCurveTo(ht, y1, ht - k, y1);
  shape.lineTo(-ht + k, y1);
  shape.quadraticCurveTo(-ht, y1, -ht, y1 - k);
  shape.lineTo(-hb, y0 + k);
  shape.quadraticCurveTo(-hb, y0, -hb + k, y0);
  shape.closePath();
  return new THREE.ShapeGeometry(shape, seg);
}

// 非インデックス・同属性のジオメトリを 1 つにまとめる（ドローコール削減）
function mergeGeos(geos) {
  let total = 0;
  const list = [];
  for (const g of geos) {
    if (!g) continue;
    const ng = g.index ? g.toNonIndexed() : g;
    const p = ng.attributes.position;
    const n = ng.attributes.normal;
    const u = ng.attributes.uv;
    list.push({ p, n, u, count: p.count });
    total += p.count;
  }
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let o = 0;
  for (const item of list) {
    const c = item.count;
    pos.set(item.p.array.subarray(0, c * 3), o * 3);
    if (item.n) nor.set(item.n.array.subarray(0, c * 3), o * 3);
    if (item.u) uv.set(item.u.array.subarray(0, c * 2), o * 2);
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

// 同位置の頂点の面法線を面積重みで平均し、滑らかな法線にする（ベベルの面をならす）
function smoothNormals(geo) {
  const pos = geo.attributes.position;
  let nor = geo.attributes.normal;
  if (!nor) {
    geo.computeVertexNormals();
    nor = geo.attributes.normal;
  }
  const n = pos.count;
  const acc = new Map();
  const keyOf = (x, y, z) => `${Math.round(x * 800)},${Math.round(y * 800)},${Math.round(z * 800)}`;
  const ax = new THREE.Vector3(), bx = new THREE.Vector3(), cx = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), fn = new THREE.Vector3();
  for (let i = 0; i + 2 < n; i += 3) {
    ax.fromBufferAttribute(pos, i);
    bx.fromBufferAttribute(pos, i + 1);
    cx.fromBufferAttribute(pos, i + 2);
    ab.subVectors(bx, ax);
    ac.subVectors(cx, ax);
    fn.crossVectors(ab, ac);
    if (fn.lengthSq() < 1e-14) continue;
    for (let k = 0; k < 3; k++) {
      const v = k === 0 ? ax : k === 1 ? bx : cx;
      const key = keyOf(v.x, v.y, v.z);
      let e = acc.get(key);
      if (!e) { e = [0, 0, 0]; acc.set(key, e); }
      e[0] += fn.x; e[1] += fn.y; e[2] += fn.z;
    }
  }
  const tmp = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    tmp.fromBufferAttribute(pos, i);
    const e = acc.get(keyOf(tmp.x, tmp.y, tmp.z));
    if (e) {
      tmp.set(e[0], e[1], e[2]).normalize();
      nor.setXYZ(i, tmp.x, tmp.y, tmp.z);
    }
  }
  nor.needsUpdate = true;
  return geo;
}

// ---------- 車体のデフォルメ（押し出し後の絞り込み） ----------
// ルーフの内倒れ（tumblehome）とロッカー付近の絞り込み
function tumble(y) {
  let s = 1;
  if (y > 0.92) s -= 0.21 * Math.pow(smoothstep(0.92, 1.47, y), 1.25);
  if (y < 0.42) s *= 0.955 + 0.045 * smoothstep(0.16, 0.42, y);
  return s;
}
// フロント・リアの平面視テーパー
function taper(z) {
  let s = 1;
  if (z > 0.85) s -= 0.075 * Math.pow(smoothstep(0.85, 1.93, z), 1.7);
  if (z < -0.95) s -= 0.065 * Math.pow(smoothstep(0.95, 1.99, -z), 1.7);
  return s;
}
function deform(x, y, z) {
  return x * tumble(y) * taper(z);
}
// サイド面（キャップ）の |x|（最終座標）
function sideX(y, z) {
  return HALF_W * tumble(y) * taper(z);
}

// ---------- 実際の側面シルエット（Z-Y、中央平板部の外郭） ----------
// フロント下端 → ノーズ → ボンネット → フロントガラス → ルーフ → リアガラス → テール → リア下端
const TOP_PTS = [
  [1.845, 0.175],
  [1.90, 0.228],
  [1.922, 0.335],
  [1.928, 0.46],
  [1.916, 0.58],
  [1.89, 0.675],
  [1.852, 0.75],
  [1.79, 0.80],
  [1.60, 0.838],
  [1.32, 0.873],
  [1.04, 0.913],
  [0.87, 0.948],
  [0.78, 1.005],
  [0.64, 1.12],
  [0.47, 1.26],
  [0.32, 1.385],
  [0.21, 1.44],
  [0.06, 1.468],
  [-0.20, 1.479],
  [-0.58, 1.48],
  [-0.86, 1.468],
  [-1.02, 1.444],
  [-1.12, 1.434],
  [-1.22, 1.388],
  [-1.37, 1.278],
  [-1.53, 1.143],
  [-1.64, 1.035],
  [-1.71, 0.98],
  [-1.80, 0.927],
  [-1.875, 0.857],
  [-1.918, 0.757],
  [-1.936, 0.62],
  [-1.94, 0.46],
  [-1.925, 0.32],
  [-1.885, 0.20],
  [-1.825, 0.166],
];

function buildProfile() {
  // 上部は Catmull-Rom で滑らかに
  const curve = new THREE.CatmullRomCurve3(
    TOP_PTS.map((p) => new THREE.Vector3(p[0], p[1], 0)), false, 'centripetal', 0.5
  );
  const top = curve.getSpacedPoints(210).map((v) => [v.x, v.y]);
  const topCount = top.length;

  // 下部: リアバンパー → リアアーチ → ロッカー → フロントアーチ → フロントバンパー
  const bot = [];
  const push = (z, y) => bot.push([z, y]);
  const addArch = (cz, cy, r, a0, a1, n) => {
    for (let i = 0; i <= n; i++) {
      const a = lerp(a0, a1, i / n);
      push(cz + r * Math.cos(a), cy + r * Math.sin(a));
    }
  };
  push(-1.78, 0.165);
  push(-1.73, 0.180);
  push(-1.69, 0.198);
  addArch(AXLE_R, WHEEL_R, ARCH_MID_R, (199.5 * Math.PI) / 180, (-19.5 * Math.PI) / 180, 20);
  push(-0.55, 0.198);
  push(0.0, 0.192);
  push(0.5, 0.197);
  addArch(AXLE_F, WHEEL_R, ARCH_MID_R, (199.5 * Math.PI) / 180, (-19.5 * Math.PI) / 180, 20);
  push(1.60, 0.205);
  push(1.70, 0.19);
  push(1.78, 0.173);
  push(1.828, 0.164);

  const actual = top.concat(bot);
  const n = actual.length;
  const normals = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = actual[(i - 1 + n) % n];
    const b = actual[(i + 1) % n];
    const tx = b[0] - a[0], ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    normals[i] = [ty / l, -tx / l]; // 外側法線（反時計回り輪郭）
  }
  // 押し出しシェイプ = 実シルエットを内側へ BEVEL_S 収縮した輪郭（= サイド面の輪郭）
  const shapePts = actual.map((p, i) => [
    p[0] - normals[i][0] * BEVEL_S,
    p[1] - normals[i][1] * BEVEL_S,
  ]);
  return { actual, normals, shapePts, topCount };
}

// ---------- マテリアル補助 ----------
function scaleEmissive(mat, k) {
  if (mat.color) mat.color.multiplyScalar(k);
  if (mat.emissive) mat.emissive.multiplyScalar(k);
  if (typeof mat.emissiveIntensity === 'number') mat.emissiveIntensity *= k;
  return mat;
}

function makeBodyMaterial(src) {
  // M.carPaint はすでに濡れた塗装（クリアコート + テクスチャ）なので、その質感を活かして clone する
  let mat;
  if (src.isMeshPhysicalMaterial) {
    mat = src.clone();
    // 夕暮れの逆光でもフロントマスクが読めるよう、少し明るいシルバー寄りに寄せる
    if (mat.color) mat.color.lerp(new THREE.Color(0xd4dae0), 0.42);
    if ('clearcoat' in mat) mat.clearcoat = Math.max(mat.clearcoat ?? 0, 1.0);
    if ('clearcoatRoughness' in mat) mat.clearcoatRoughness = Math.min(mat.clearcoatRoughness ?? 0.06, 0.06);
    if ('envMapIntensity' in mat) mat.envMapIntensity = 1.55;
  } else {
    // MeshStandardMaterial しか無い場合もクリアコート付きの濡れた塗装に寄せる
    mat = new THREE.MeshPhysicalMaterial({
      color: src.color ? src.color.clone() : new THREE.Color(0xdfe2e6),
      map: src.map || null,
      metalness: src.metalness ?? 0.35,
      roughness: 0.28,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.3,
    });
  }
  mat.needsUpdate = true;
  return mat;
}

// ナンバープレート（白地に緑文字）の CanvasTexture
function makePlateTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const ctx = c.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, 0, 256);
  bg.addColorStop(0, '#ecebe4');
  bg.addColorStop(1, '#d9d7ce');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 256);
  ctx.strokeStyle = '#b3b1a8';
  ctx.lineWidth = 10;
  ctx.strokeRect(9, 9, 494, 238);
  const green = '#17633c';
  ctx.fillStyle = green;
  ctx.textBaseline = 'middle';
  const fontJp = '"Hiragino Kaku Gothic ProN", "Hiragino Sans", "Yu Gothic", "Noto Sans JP", sans-serif';
  ctx.font = `bold 62px ${fontJp}`;
  ctx.textAlign = 'left';
  ctx.fillText('品川', 46, 74);
  ctx.textAlign = 'right';
  ctx.fillText('580', 466, 74);
  ctx.textAlign = 'left';
  ctx.font = `bold 84px ${fontJp}`;
  ctx.fillText('さ', 44, 182);
  ctx.textAlign = 'right';
  ctx.font = `bold 116px ${fontJp}`;
  ctx.fillText('12-34', 470, 180);
  // 雨だれ・汚れ
  const rng = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  ctx.globalAlpha = 0.10;
  for (let i = 0; i < 26; i++) {
    ctx.fillStyle = i % 3 === 0 ? '#6b6257' : '#8c8878';
    const x = rng() * 512, w = 2 + rng() * 6, h = 30 + rng() * 150;
    ctx.fillRect(x, 256 - h, w, h);
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// グリル用の暗いメッシュ風テクスチャ
function makeGrilleTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0a0b0e';
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#20232b';
  for (let y = 0; y < 64; y += 8) {
    const ox = ((y / 8) % 2) * 4;
    for (let x = 0; x < 64; x += 8) {
      ctx.beginPath();
      ctx.arc(x + ox + 2, y + 4, 1.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(5, 1.2);
  return tex;
}

// 横方向の曲面パネル（フロントガラス・リアガラス）。rows は実シルエット上の点。
function topGlassGeo(rows, wA, wB, out, uSegs = 8) {
  const n = rows.length;
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i < n; i++) {
    const r = rows[i];
    const s = i / (n - 1);
    const w = lerp(wA, wB, s);
    const y0 = r.y + r.ny * out;
    const z0 = r.z + r.nz * out;
    for (let j = 0; j <= uSegs; j++) {
      const u = (j / uSegs) * 2 - 1;
      const x1 = deform(u * w, y0, z0);
      positions.push(x1, y0, z0);
      uvs.push(j / uSegs, s);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < uSegs; j++) {
      const a = i * (uSegs + 1) + j;
      const b = a + 1;
      const c = a + uSegs + 1;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// サイド面（X = ±sideX(y,z) + offset）に貼るポリゴン。pts は [z, y] の配列
function sidePolyGeo(pts, side, offset) {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getX(i), y = pos.getY(i);
    pos.setXYZ(i, side * (sideX(y, z) + offset), y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function expandPoly(pts, d) {
  let cz = 0, cy = 0;
  for (const p of pts) { cz += p[0]; cy += p[1]; }
  cz /= pts.length; cy /= pts.length;
  let avg = 0;
  for (const p of pts) avg += Math.hypot(p[0] - cz, p[1] - cy);
  avg /= pts.length;
  const k = 1 + d / Math.max(avg, 0.05);
  return pts.map((p) => [cz + (p[0] - cz) * k, cy + (p[1] - cy) * k]);
}

// ---------- ビーム用シェーダ ----------
function makeBeamMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xffe9c6) },
      uOpacity: { value: 0.06 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorld;
      float hash21(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
                   mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        // 補間誤差で 0..1 をわずかに外に出ても pow(負値)=NaN にならないよう厳密にクランプ
        float across = clamp(vUv.x * 2.0 - 1.0, -1.0, 1.0);  // -1..1（ビームの幅方向）
        float t = clamp(vUv.y, 0.0, 1.0);                    // 0: ランプ側 → 1: 先端
        float widen = mix(0.09, 1.35, pow(t + 1e-5, 0.82));
        float d = abs(across) * widen;
        float core = exp(-(d * d) / (0.10 + widen * widen * 0.30));
        float along = smoothstep(0.0, 0.05, t) * pow(max(1.0 - t, 0.0) + 1e-4, 1.65);
        float n = vnoise(vec2(across * 2.2 + t * 3.0, t * 6.5 - uTime * 0.35)) * 0.62
                + vnoise(vec2(across * 4.8, t * 13.0 + uTime * 0.22)) * 0.38;
        // カメラがビームに近づきすぎたら薄くする（画面が白むのを防ぐ）
        float camFade = smoothstep(1.0, 4.2, distance(cameraPosition, vWorld));
        float a = core * along * (0.76 + 0.24 * n) * uOpacity * camFade;
        // NaN / Inf / 過大値を確実に排除（ブルームへ伝播させない）
        if (!(a > 0.0)) a = 0.0;
        a = min(a, 0.2);
        gl_FragColor = vec4(uColor * a, 1.0);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
  });
}

// =====================================================================
export function buildCar(scene, M) {
  const group = new THREE.Group();
  group.name = 'car';
  roadPoint(ALLEY.carZ, ALLEY.carLateral, 0, group.position);
  group.rotation.y = yawTowardCamera(ALLEY.carZ);

  // ---------- マテリアル ----------
  const bodyMat = makeBodyMaterial(M.carPaint);

  const glassMat = M.carGlass.clone();
  glassMat.roughness = 0.06;
  if ('metalness' in glassMat) glassMat.metalness = Math.min(glassMat.metalness ?? 0, 0.2);
  if ('envMapIntensity' in glassMat) glassMat.envMapIntensity = 1.5;
  if ('clearcoat' in glassMat) { glassMat.clearcoat = 0.8; glassMat.clearcoatRoughness = 0.05; }
  glassMat.side = THREE.DoubleSide;

  const chromeMat = M.chrome.clone();
  chromeMat.roughness = 0.14;
  if ('envMapIntensity' in chromeMat) chromeMat.envMapIntensity = 1.35;
  chromeMat.side = THREE.DoubleSide;

  const trimMat = M.rubber.clone();
  trimMat.color = new THREE.Color(0x0b0c0f);
  trimMat.roughness = 0.62;
  if ('metalness' in trimMat) trimMat.metalness = 0.0;
  trimMat.side = THREE.DoubleSide;

  const tireMat = M.rubber.clone();
  tireMat.roughness = 0.66;
  if ('envMapIntensity' in tireMat) tireMat.envMapIntensity = 0.7;
  tireMat.side = THREE.DoubleSide;

  const rimDarkMat = M.metalDark.clone();
  rimDarkMat.roughness = 0.5;
  rimDarkMat.side = THREE.DoubleSide;

  const rimSilverMat = M.aluminum.clone();
  rimSilverMat.color = new THREE.Color(0xb9bcc2);
  rimSilverMat.roughness = 0.28;
  if ('metalness' in rimSilverMat) rimSilverMat.metalness = 0.9;
  if ('envMapIntensity' in rimSilverMat) rimSilverMat.envMapIntensity = 1.25;

  const wellMat = M.rubber.clone();
  wellMat.color = new THREE.Color(0x07080a);
  wellMat.roughness = 0.92;
  wellMat.side = THREE.DoubleSide;

  const interiorMat = M.rubber.clone();
  interiorMat.color = new THREE.Color(0x101114);
  interiorMat.roughness = 0.85;
  interiorMat.side = THREE.DoubleSide;

  // レンズの HDR 発光は白飛びしすぎないよう控えめに（芯とベゼルが見える程度）
  const headMat = scaleEmissive(M.headlight.clone(), 0.6);
  const fogMat = scaleEmissive(M.headlight.clone(), 0.2);
  const tailMat = scaleEmissive(M.taillight.clone(), 0.85);

  const grilleTex = makeGrilleTexture();
  const grilleMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: grilleTex,
    roughness: 0.58,
    metalness: 0.25,
    side: THREE.DoubleSide,
  });

  const plateTex = makePlateTexture();
  const plateMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: plateTex,
    roughness: 0.42,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  // ---------- ジオメトリのバッグ（マテリアル別にまとめる） ----------
  const bag = {
    body: [], glass: [], chrome: [], trim: [], grille: [], interior: [],
    lens: [], fog: [], tail: [], plate: [], tire: [], rimDark: [], rimSilver: [], well: [],
  };

  // ---------- 1. ボディ（押し出し） ----------
  const { actual, normals, shapePts, topCount } = buildProfile();
  {
    const shape = new THREE.Shape();
    shape.moveTo(shapePts[0][0], shapePts[0][1]);
    for (let i = 1; i < shapePts.length; i++) shape.lineTo(shapePts[i][0], shapePts[i][1]);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: CORE_H * 2,
      steps: 1,
      bevelEnabled: true,
      bevelThickness: BEVEL_T,
      bevelSize: BEVEL_S,
      bevelSegments: 4,
      curveSegments: 1,
    });
    geo.translate(0, 0, -CORE_H);
    geo.rotateY(-Math.PI / 2); // shape の x → 車の z、押し出し軸 → 車の x
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      pos.setX(i, deform(x, y, z));
    }
    pos.needsUpdate = true;
    smoothNormals(geo);
    geo.computeBoundingSphere();
    bag.body.push(geo);
  }

  // ---------- 2. ガラス ----------
  // フロントガラス（実シルエットのフロントガラス区間を横に張る）
  {
    const rows = [];
    for (let i = 0; i < topCount; i++) {
      const [z, y] = actual[i];
      if (z > 0.21 && y >= 1.015 && y <= 1.386) {
        rows.push({ z, y, nz: normals[i][0], ny: normals[i][1] });
      }
    }
    const sub = rows.filter((_, i) => i % 2 === 0 || i === rows.length - 1);
    bag.glass.push(topGlassGeo(sub, 0.735, 0.70, 0.012, 8));
  }
  // リアガラス
  {
    const rows = [];
    for (let i = 0; i < topCount; i++) {
      const [z, y] = actual[i];
      if (z < -1.2 && y >= 1.065 && y <= 1.36) {
        rows.push({ z, y, nz: normals[i][0], ny: normals[i][1] });
      }
    }
    const sub = rows.filter((_, i) => i % 2 === 0 || i === rows.length - 1);
    bag.glass.push(topGlassGeo(sub, 0.66, 0.71, 0.012, 8));
  }

  // サイドウィンドウ（[z, y] ポリゴン、サイド面 = キャップ面の座標）
  const FRONT_WIN = [
    [0.60, 0.985], [0.50, 1.11], [0.41, 1.21], [0.34, 1.295], [0.27, 1.35],
    [0.12, 1.383], [-0.04, 1.393], [-0.105, 1.394], [-0.115, 1.30], [-0.105, 1.10],
    [-0.10, 0.985], [0.25, 0.982],
  ];
  const REAR_WIN = [
    [-0.175, 0.988], [-0.185, 1.12], [-0.195, 1.30], [-0.195, 1.392], [-0.32, 1.394],
    [-0.55, 1.392], [-0.78, 1.374], [-0.88, 1.35], [-0.96, 1.28], [-1.04, 1.15],
    [-1.085, 1.03], [-0.60, 0.99], [-0.35, 0.99],
  ];
  for (const side of [-1, 1]) {
    for (const poly of [FRONT_WIN, REAR_WIN]) {
      bag.trim.push(sidePolyGeo(expandPoly(poly, 0.014), side, 0.004)); // ゴムモール
      bag.glass.push(sidePolyGeo(poly, side, 0.011));
    }
  }

  // ---------- 3. ドアのパネルライン・ハンドル・給油口 ----------
  const seams = [
    { z: 0.748, bow: 0.022 },   // フロントドア前
    { z: -0.148, bow: 0.008 },  // ドア間
    { z: -0.888, bow: -0.016 }, // リアドア後
  ];
  for (const side of [-1, 1]) {
    for (const s of seams) {
      const y0 = 0.262, y1 = 0.958, hw = 0.006;
      const poly = [
        [s.z - hw, y0], [s.z + hw, y0],
        [s.z + hw + s.bow, y1], [s.z - hw + s.bow, y1],
      ];
      bag.trim.push(sidePolyGeo(poly, side, 0.0028));
    }
    // ドアハンドル（クロームの細い棒）
    for (const hz of [-0.035, -0.775]) {
      const hx = side * (sideX(0.858, hz) + 0.014);
      bag.chrome.push(placed(new THREE.BoxGeometry(0.026, 0.03, 0.115), hx, 0.858, hz));
      // ハンドル裏の暗い凹み
      bag.trim.push(placed(new THREE.BoxGeometry(0.012, 0.044, 0.14), side * (sideX(0.858, hz) + 0.002), 0.856, hz));
    }
    // サイドスカート（ロッカーの黒い樹脂）
    {
      const zc = -0.05, len = 1.56;
      bag.trim.push(placed(new THREE.BoxGeometry(0.03, 0.06, len), side * (sideX(0.236, zc) - 0.002), 0.232, zc));
    }
    // ウィンドウ下のベルトライン・モール（細いクローム）
    bag.chrome.push(placed(new THREE.BoxGeometry(0.012, 0.012, 1.64), side * (sideX(0.973, -0.14) + 0.007), 0.973, -0.14));
  }
  // 給油口（左サイド +X、リアフェンダー）
  {
    const fz = -1.34, fy = 0.845, fr = 0.068;
    const disc = new THREE.CircleGeometry(fr, 20);
    disc.rotateY(Math.PI / 2);
    placed(disc, sideX(fy, fz) + 0.004, fy, fz);
    bag.body.push(disc);
    const ring = new THREE.RingGeometry(fr - 0.008, fr, 22);
    ring.rotateY(Math.PI / 2);
    placed(ring, sideX(fy, fz) + 0.005, fy, fz);
    bag.trim.push(ring);
  }

  // ---------- 4. サイドミラー ----------
  for (const side of [-1, 1]) {
    // アーム（黒）
    bag.trim.push(placed(new THREE.BoxGeometry(0.11, 0.036, 0.05), side * 0.845, 0.992, 0.60, 0, side * -0.25, 0));
    // ハウジング（ボディ同色の丸いポッド）
    const pod = new THREE.SphereGeometry(1, 14, 10);
    placed(pod, side * 0.905, 1.025, 0.595, 0, 0, 0, 0.088, 0.062, 0.058);
    bag.body.push(pod);
    // ミラー面（後ろ向き）
    const mg = roundRectGeo(0.11, 0.085, 0.03, 0, 0, 3);
    placed(mg, side * 0.905, 1.025, 0.54, 0, Math.PI, 0);
    bag.glass.push(mg);
  }

  // ---------- 5. フロントマスク ----------
  // ヘッドライト（左右）: 平面ユニットをノーズ面の傾きに合わせる
  const headTilt = -0.37;
  const headYaw = 0.08;
  for (const side of [-1, 1]) {
    const gx = side * HEAD_X, gy = HEAD_Y, gz = HEAD_Z;
    // ハウジング（暗い箱、ボディに埋まる）
    bag.trim.push(placed(new THREE.BoxGeometry(0.30, 0.125, 0.12), gx, gy - 0.012, gz - 0.062, headTilt, side * headYaw, 0));
    // レンズ（HDR 発光）
    bag.lens.push(placed(roundRectGeo(0.268, 0.102, 0.034, 0, 0, 4), gx, gy, gz, headTilt, side * headYaw, 0));
    // ベゼル（クロームの縁取り）
    bag.chrome.push(placed(roundRectRingGeo(0.312, 0.146, 0.05, 0.268, 0.102, 0.034, 0, 0, 4), gx, gy, gz + 0.012, headTilt, side * headYaw, 0));
    // レンズ内の横バー（クローム）
    bag.chrome.push(placed(new THREE.BoxGeometry(0.22, 0.011, 0.01), gx, gy - 0.008, gz + 0.017, headTilt, side * headYaw, 0));
    // プロジェクターのリング（外側寄り）
    const proj = new THREE.TorusGeometry(0.037, 0.0085, 6, 18);
    placed(proj, gx + side * 0.068, gy + 0.004, gz + 0.023, headTilt, side * headYaw, 0);
    bag.chrome.push(proj);
    // 内側の小さなリフレクター（クロームの丸皿）
    const refl = new THREE.SphereGeometry(0.024, 10, 6);
    placed(refl, gx - side * 0.085, gy + 0.006, gz + 0.014, 0, 0, 0, 1, 1, 0.45);
    bag.chrome.push(refl);
  }

  // アッパーグリル（ヘッドライトの間）
  {
    const gy = 0.72, gz = 1.884, tilt = -0.38;
    // 暗いメッシュ面（台形）
    bag.grille.push(placed(trapezoidGeo(0.70, 0.64, 0.068, 0.022, 3), 0, gy, gz, tilt, 0, 0));
    // クロームの横バー
    bag.chrome.push(placed(new THREE.BoxGeometry(0.69, 0.014, 0.016), 0, gy - 0.006, gz + 0.012, tilt, 0, 0));
    // エンブレム（クロームのリング + 中央の十字）
    const ring = new THREE.TorusGeometry(0.032, 0.0075, 6, 20);
    placed(ring, 0, gy + 0.002, gz + 0.03, tilt, 0, 0);
    bag.chrome.push(ring);
    bag.chrome.push(placed(new THREE.BoxGeometry(0.056, 0.012, 0.012), 0, gy + 0.002, gz + 0.028, tilt, 0, 0));
    bag.chrome.push(placed(new THREE.BoxGeometry(0.022, 0.036, 0.010), 0, gy + 0.002, gz + 0.028, tilt, 0, 0));
  }

  // ロアインテーク
  {
    const gy = 0.39, gz = 1.936;
    bag.grille.push(placed(trapezoidGeo(1.00, 0.84, 0.145, 0.035, 3), 0, gy, gz, -0.08, 0, 0));
    // 横スラット
    bag.trim.push(placed(new THREE.BoxGeometry(0.88, 0.018, 0.035), 0, gy + 0.022, gz + 0.008, -0.08, 0, 0));
    bag.trim.push(placed(new THREE.BoxGeometry(0.80, 0.018, 0.035), 0, gy - 0.032, gz + 0.008, -0.08, 0, 0));
    // バンパー下端の黒いリップ
    bag.trim.push(placed(new THREE.BoxGeometry(1.16, 0.046, 0.075), 0, 0.192, 1.866));
  }

  // フォグランプ
  for (const side of [-1, 1]) {
    const fx = side * 0.60, fy = 0.385, fz = 1.928, ry = side * 0.08;
    const hb = new THREE.CylinderGeometry(0.052, 0.056, 0.06, 18);
    hb.rotateX(Math.PI / 2);
    placed(hb, fx, fy, fz - 0.03, -0.08, ry, 0);
    bag.trim.push(hb);
    const ring = new THREE.TorusGeometry(0.045, 0.008, 6, 18);
    placed(ring, fx, fy, fz + 0.006, -0.08, ry, 0);
    bag.chrome.push(ring);
    const lens = new THREE.CircleGeometry(0.038, 18);
    placed(lens, fx, fy, fz + 0.001, -0.08, ry, 0);
    bag.fog.push(lens);
  }

  // フロントナンバープレート
  {
    const py = 0.575, pz = 1.922, tilt = -0.2;
    bag.plate.push(placed(new THREE.PlaneGeometry(0.33, 0.165), 0, py, pz + 0.014, tilt, 0, 0));
    bag.trim.push(placed(new THREE.BoxGeometry(0.355, 0.19, 0.018), 0, py, pz, tilt, 0, 0));
    bag.chrome.push(placed(new THREE.CylinderGeometry(0.008, 0.008, 0.012, 8), -0.13, py + 0.06, pz + 0.022, Math.PI / 2 + tilt, 0, 0));
    bag.chrome.push(placed(new THREE.CylinderGeometry(0.008, 0.008, 0.012, 8), 0.13, py + 0.06, pz + 0.022, Math.PI / 2 + tilt, 0, 0));
  }

  // ワイパー（フロントガラス下部）
  {
    const wy = 1.045, wz = 0.738;
    const rx = -Math.atan2(0.772, 0.635);
    for (const [cx, rz, len] of [[0.24, 0.12, 0.46], [-0.26, 0.1, 0.44]]) {
      bag.trim.push(placed(new THREE.BoxGeometry(len, 0.016, 0.014), cx, wy + 0.01, wz - 0.006, rx, 0, rz));
      bag.trim.push(placed(new THREE.BoxGeometry(0.30, 0.018, 0.018), cx + 0.04, wy - 0.002, wz + 0.012, rx + 0.05, 0, rz));
    }
    // カウル（ガラス下端の黒い樹脂）
    bag.trim.push(placed(new THREE.BoxGeometry(1.10, 0.03, 0.085), 0, 0.978, 0.808, -0.62, 0, 0));
  }

  // ---------- 6. ルーフ・アンテナ・スポイラー ----------
  {
    // リアルーフスポイラー（ボディ同色）
    bag.body.push(placed(new THREE.BoxGeometry(1.08, 0.034, 0.15), 0, 1.462, -1.085, 0.14, 0, 0));
    // アンテナ（リアルーフ左寄り）
    const base = new THREE.CylinderGeometry(0.014, 0.018, 0.035, 8);
    placed(base, 0.30, 1.468, -0.90, -0.5, 0, 0);
    bag.trim.push(base);
    const rod = new THREE.CylinderGeometry(0.0035, 0.006, 0.44, 5);
    placed(rod, 0.30, 1.65, -1.016, -0.52, 0, 0);
    bag.trim.push(rod);
  }

  // ---------- 7. リア（テールランプ・プレート・バンパー） ----------
  for (const side of [-1, 1]) {
    const tx = side * 0.63, ty = 0.855, tz = -1.862;
    const rx = 0.44, ry = Math.PI - side * 0.2;
    bag.trim.push(placed(roundRectGeo(0.225, 0.255, 0.06, 0, 0, 4), tx, ty, tz - 0.012, rx, ry, 0));
    bag.tail.push(placed(roundRectGeo(0.195, 0.22, 0.05, 0, 0, 4), tx, ty, tz + 0.002, rx, ry, 0));
    bag.chrome.push(placed(new THREE.BoxGeometry(0.15, 0.012, 0.012), tx, ty - 0.045, tz + 0.008, rx, ry, 0));
  }
  {
    // リアバンパー下部の黒い樹脂
    bag.trim.push(placed(new THREE.BoxGeometry(1.42, 0.12, 0.07), 0, 0.255, -1.875));
    // リアプレート
    bag.plate.push(placed(new THREE.PlaneGeometry(0.33, 0.165), 0, 0.60, -1.932, 0.12, Math.PI, 0));
    bag.trim.push(placed(new THREE.BoxGeometry(0.355, 0.19, 0.016), 0, 0.60, -1.922, 0.12, Math.PI, 0));
    // ハッチのクロームガーニッシュ
    bag.chrome.push(placed(new THREE.BoxGeometry(0.62, 0.03, 0.016), 0, 0.745, -1.927, 0.34, Math.PI, 0));
    // リアワイパー
    bag.trim.push(placed(new THREE.BoxGeometry(0.36, 0.016, 0.014), 0.06, 1.12, -1.59, 0.72, 0, 0.12));
    // マフラー
    const ex = new THREE.CylinderGeometry(0.028, 0.032, 0.13, 12);
    ex.rotateX(Math.PI / 2);
    placed(ex, -0.46, 0.215, -1.895);
    bag.rimDark.push(ex);
  }

  // ---------- 8. ホイール ----------
  const wheelM = (side, axZ) => {
    const m = new THREE.Matrix4().makeTranslation(side * TRACK_X, WHEEL_R, axZ);
    if (side < 0) m.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
    return m;
  };
  // タイヤ（LatheGeometry: 回転軸 Y → X に倒す）
  const tireBase = (() => {
    const ax = WHEEL_W / 2;
    const pts = [
      [0.19, -ax * 0.9], [0.245, -ax], [0.282, -ax * 0.95], [0.297, -ax * 0.7],
      [0.30, 0], [0.297, ax * 0.7], [0.282, ax * 0.95], [0.245, ax], [0.19, ax * 0.9],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    return new THREE.LatheGeometry(pts, 26).rotateZ(-Math.PI / 2);
  })();
  // ホイールキャップ（+X 外向きで作って左右反転）
  const rimParts = () => {
    const out = { silver: [], dark: [] };
    // 外周リップ
    const lip = new THREE.TorusGeometry(0.186, 0.012, 6, 24).rotateY(Math.PI / 2);
    lip.translate(0.072, 0, 0);
    out.silver.push(lip);
    // 5 本スポーク
    for (let k = 0; k < 5; k++) {
      const sp = new THREE.BoxGeometry(0.02, 0.118, 0.06);
      sp.translate(0, 0.118, 0);
      sp.rotateX((k * Math.PI * 2) / 5);
      sp.translate(0.063, 0, 0);
      out.silver.push(sp);
    }
    // ハブ
    const hub = new THREE.CylinderGeometry(0.05, 0.058, 0.032, 16).rotateZ(-Math.PI / 2);
    hub.translate(0.072, 0, 0);
    out.silver.push(hub);
    // センターの暗いキャップ
    const cap = new THREE.CircleGeometry(0.024, 14).rotateY(Math.PI / 2);
    cap.translate(0.0895, 0, 0);
    out.dark.push(cap);
    // ブレーキの暗い裏板
    const back = new THREE.CircleGeometry(0.185, 22).rotateY(Math.PI / 2);
    back.translate(0.052, 0, 0);
    out.dark.push(back);
    return out;
  };
  for (const side of [-1, 1]) {
    for (const axZ of [AXLE_F, AXLE_R]) {
      const m = wheelM(side, axZ);
      bag.tire.push(tireBase.clone().applyMatrix4(m));
      const parts = rimParts();
      for (const g of parts.silver) bag.rimSilver.push(g.applyMatrix4(m));
      for (const g of parts.dark) bag.rimDark.push(g.applyMatrix4(m));
      // タイヤハウスの暗いライナー（上半分の円筒、キャップ面の開口のすぐ内側）
      const liner = new THREE.CylinderGeometry(0.376, 0.376, 0.25, 18, 1, true, -0.2, 3.6);
      liner.rotateZ(Math.PI / 2); // 軸 Y → X、周方向は (y,z) 面
      placed(liner, side * 0.70, WHEEL_R, axZ);
      bag.well.push(liner);
      // アーチ開口の奥を暗く塞ぐ平らなリング（タイヤと縁の隙間を黒いホイールハウスに見せる）
      {
        const rIn = 0.265, rOut = ARCH_CAP_R + 0.008;
        const a0 = 0.1, a1 = Math.PI - 0.1, nSeg = 18;
        const ringShape = new THREE.Shape();
        ringShape.moveTo(axZ + rIn * Math.cos(a0), WHEEL_R + rIn * Math.sin(a0));
        for (let i = 1; i <= nSeg; i++) {
          const a = lerp(a0, a1, i / nSeg);
          ringShape.lineTo(axZ + rIn * Math.cos(a), WHEEL_R + rIn * Math.sin(a));
        }
        for (let i = nSeg; i >= 0; i--) {
          const a = lerp(a0, a1, i / nSeg);
          ringShape.lineTo(axZ + rOut * Math.cos(a), WHEEL_R + rOut * Math.sin(a));
        }
        ringShape.closePath();
        const rg = new THREE.ShapeGeometry(ringShape);
        const rp = rg.attributes.position;
        for (let i = 0; i < rp.count; i++) {
          const z = rp.getX(i), y = rp.getY(i);
          rp.setXYZ(i, side * (sideX(y, z) + 0.0012), y, z);
        }
        rp.needsUpdate = true;
        rg.computeVertexNormals();
        bag.well.push(rg);
      }
      // アーチの黒い縁取り（サイド面に沿った細いリング）
      {
        const r0 = ARCH_CAP_R + 0.004, r1 = ARCH_CAP_R + 0.03;
        const a0 = 0.16, a1 = Math.PI - 0.16;
        const shape = new THREE.Shape();
        const n = 18;
        shape.moveTo(axZ + r0 * Math.cos(a0), WHEEL_R + r0 * Math.sin(a0));
        for (let i = 1; i <= n; i++) {
          const a = lerp(a0, a1, i / n);
          shape.lineTo(axZ + r0 * Math.cos(a), WHEEL_R + r0 * Math.sin(a));
        }
        for (let i = n; i >= 0; i--) {
          const a = lerp(a0, a1, i / n);
          shape.lineTo(axZ + r1 * Math.cos(a), WHEEL_R + r1 * Math.sin(a));
        }
        shape.closePath();
        const sg = new THREE.ShapeGeometry(shape);
        const sp = sg.attributes.position;
        for (let i = 0; i < sp.count; i++) {
          const z = sp.getX(i), y = sp.getY(i);
          sp.setXYZ(i, side * (sideX(y, z) + 0.0045), y, z);
        }
        sp.needsUpdate = true;
        sg.computeVertexNormals();
        bag.trim.push(sg);
      }
    }
  }

  // ---------- 9. 内装のシルエット（ガラス越しに見える暗い影） ----------
  {
    bag.interior.push(placed(new THREE.BoxGeometry(1.34, 0.10, 0.34), 0, 0.99, 0.56, -0.12, 0, 0));
    for (const sx of [-0.34, 0.34]) {
      bag.interior.push(placed(new THREE.BoxGeometry(0.44, 0.44, 0.12), sx, 1.10, -0.24, -0.18, 0, 0));
      bag.interior.push(placed(new THREE.BoxGeometry(0.22, 0.16, 0.10), sx, 1.30, -0.30, -0.12, 0, 0));
    }
    bag.interior.push(placed(new THREE.BoxGeometry(1.10, 0.42, 0.13), 0, 1.10, -0.82, -0.2, 0, 0));
    bag.interior.push(placed(new THREE.BoxGeometry(1.06, 0.11, 0.42), 0, 0.94, -0.62, 0, 0, 0));
    // ステアリング（右ハンドル: 車の右 = -X）
    const sw = new THREE.TorusGeometry(0.16, 0.018, 6, 18);
    placed(sw, -0.34, 1.07, 0.40, -0.42, 0, 0);
    bag.interior.push(sw);
    bag.interior.push(placed(new THREE.BoxGeometry(0.05, 0.30, 0.05), -0.34, 1.04, 0.45, -0.9, 0, 0));
  }

  // ---------- 10. メッシュ化してグループへ ----------
  const addBag = (list, mat, opts = {}) => {
    if (!list.length) return null;
    const geo = mergeGeos(list);
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = opts.cast ?? false;
    m.receiveShadow = opts.receive ?? false;
    if (opts.name) m.name = opts.name;
    group.add(m);
    return m;
  };
  addBag(bag.body, bodyMat, { cast: true, receive: true, name: 'car-body' });
  addBag(bag.glass, glassMat, { cast: false, receive: false, name: 'car-glass' });
  addBag(bag.chrome, chromeMat, { cast: false, receive: true, name: 'car-chrome' });
  addBag(bag.trim, trimMat, { cast: false, receive: true, name: 'car-trim' });
  addBag(bag.grille, grilleMat, { cast: false, receive: true, name: 'car-grille' });
  addBag(bag.interior, interiorMat, { cast: false, receive: false, name: 'car-interior' });
  addBag(bag.lens, headMat, { cast: false, receive: false, name: 'car-headlens' });
  addBag(bag.fog, fogMat, { cast: false, receive: false, name: 'car-foglens' });
  addBag(bag.tail, tailMat, { cast: false, receive: false, name: 'car-taillens' });
  addBag(bag.plate, plateMat, { cast: false, receive: false, name: 'car-plate' });
  addBag(bag.tire, tireMat, { cast: true, receive: true, name: 'car-tires' });
  addBag(bag.rimDark, rimDarkMat, { cast: false, receive: false, name: 'car-rimdark' });
  addBag(bag.rimSilver, rimSilverMat, { cast: false, receive: true, name: 'car-rims' });
  addBag(bag.well, wellMat, { cast: false, receive: false, name: 'car-wells' });

  // ---------- 11. 接地影 ----------
  {
    const cs = contactShadow(1.56, 4.3, 0.66);
    cs.position.set(0, 0.021, 0.02);
    cs.renderOrder = 1;
    group.add(cs);
    for (const side of [-1, 1]) {
      for (const axZ of [AXLE_F, AXLE_R]) {
        const ws = contactShadow(0.62, 0.92, 0.8);
        ws.position.set(side * TRACK_X, 0.023, axZ);
        ws.renderOrder = 2;
        group.add(ws);
      }
    }
  }

  // ---------- 12. ヘッドライトの光暈スプライト ----------
  const sprHead = [];
  for (const side of [-1, 1]) {
    // メインの暖白光暈（控えめに。ブルームと合わせて灯りの芯を作る）
    const halo = glowSprite(0xfff0d2, 0.6, 1.8);
    halo.position.set(side * HEAD_X, HEAD_Y + 0.012, HEAD_Z + 0.07);
    group.add(halo);
    sprHead.push({ spr: halo, phase: side > 0 ? 0 : 1.7, k: 1 });
    // ごく小さな強い芯
    const core = glowSprite(0xfff6e4, 0.16, 1.8);
    core.position.set(side * HEAD_X, HEAD_Y + 0.004, HEAD_Z + 0.09);
    group.add(core);
    sprHead.push({ spr: core, phase: side > 0 ? 0.4 : 2.1, k: 0.8 });
  }
  // フォグの控えめな光暈
  for (const side of [-1, 1]) {
    const fg = glowSprite(0xffe6bc, 0.16, 0.55);
    fg.position.set(side * 0.60, 0.388, 1.97);
    group.add(fg);
    sprHead.push({ spr: fg, phase: side > 0 ? 0.9 : 2.6, k: 0.35 });
  }
  // テールランプの赤い光暈
  for (const side of [-1, 1]) {
    const tg = glowSprite(0xff2d1a, 0.16, 0.6);
    tg.position.set(side * 0.63, 0.87, -1.93);
    group.add(tg);
  }

  // ---------- 13. ヘッドライトのビーム（加算シェーダの十字フィン） ----------
  const beamMat = makeBeamMaterial();
  {
    const pos = [], uvs = [];
    const fins = [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4];
    const w0 = 0.085, w1 = 1.42;
    const dy = BEAM_END_Y - HEAD_Y;
    const ang = Math.atan2(-dy, BEAM_LEN); // +Z が下向きに傾く回転角
    const ca = Math.cos(ang), sa = Math.sin(ang);
    for (const side of [-1, 1]) {
      const ox = side * HEAD_X, oy = HEAD_Y, oz = HEAD_Z + 0.03;
      for (const phi of fins) {
        const cp = Math.cos(phi), sp = Math.sin(phi);
        const pt = (a, z) => {
          const x0 = a * cp, y0 = a * sp;
          return [ox + x0, oy + y0 * ca - z * sa, oz + y0 * sa + z * ca];
        };
        const A = pt(-w0, 0), B = pt(w0, 0), C = pt(w1, BEAM_LEN), D = pt(-w1, BEAM_LEN);
        for (const [p, uv] of [[A, [0, 0]], [B, [1, 0]], [C, [1, 1]], [A, [0, 0]], [C, [1, 1]], [D, [0, 1]]]) {
          pos.push(p[0], p[1], p[2]);
          uvs.push(uv[0], uv[1]);
        }
      }
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    bg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    const beam = new THREE.Mesh(bg, beamMat);
    beam.name = 'car-beams';
    beam.frustumCulled = false;
    beam.renderOrder = 6;
    beam.castShadow = false;
    beam.receiveShadow = false;
    group.add(beam);
  }

  // ---------- 14. 実ライト（SpotLight ×2 + 路面の暖色 PointLight） ----------
  const lights = [];
  const spots = [];
  for (const side of [-1, 1]) {
    const sp = new THREE.SpotLight(0xffe8c8, 80, 40, 0.42, 0.7, 2);
    sp.position.set(side * HEAD_X, HEAD_Y + 0.02, HEAD_Z);
    sp.castShadow = false;
    const target = new THREE.Object3D();
    target.name = 'car-spot-target';
    target.position.set(side * 0.32, -0.2, 13.0);
    group.add(target);
    sp.target = target;
    group.add(sp);
    spots.push({ light: sp, phase: side > 0 ? 0.5 : 1.9 });
    lights.push(sp);
  }
  const spill = new THREE.PointLight(0xffc890, 6, 9, 2);
  spill.position.set(0, 0.95, 3.3);
  spill.castShadow = false;
  spill.name = 'car-spill';
  group.add(spill);
  lights.push(spill);

  // ---------- 15. 更新（ヘッドライトの微妙な揺らぎ 1〜2%） ----------
  // メイン側が buildCar の後に light.intensity・スプライト色・ビーム不透明度を調整する
  // （1 回だけの場合も、毎フレーム倍率を掛け直すラッパーの場合もある）。
  // どちらでも外部調整を打ち消さず安定するよう、以下を行う:
  //  - 外部の単発変更を検出したら、その値を新しい基準として取り込む
  //  - 同じ倍率が 2 フレーム続けて掛かったら「毎フレーム倍率ラッパー」とみなし、
  //    ビルド時の基準値に戻して書き（外部の倍率と相殺）、実効値を一定に保つ
  //  - ラッパーが外れたら、その時点の値を新しい基準として取り込む
  const mkTracker = (buildBase) => ({
    buildBase, base: buildBase, last: buildBase, pending: 0, wrapper: false, f: 1,
  });
  const trackScalar = (st, cur, k) => {
    const r = st.last > 1e-9 ? cur / st.last : 1;
    if (Math.abs(r - 1) > 0.02) {
      if (st.wrapper) {
        if (Math.abs(r - st.f) / st.f > 0.12) {
          st.wrapper = false; st.f = 1; st.pending = 0; st.base = cur / k;
        }
      } else if (st.pending && Math.abs(r - st.pending) / Math.abs(st.pending) < 0.12) {
        st.wrapper = true; st.f = r; st.pending = 0; st.base = st.buildBase;
      } else {
        st.pending = r; st.base = cur / k;
      }
    } else {
      st.pending = 0;
      if (st.wrapper) { st.wrapper = false; st.f = 1; st.base = cur / k; }
    }
    const out = st.base * k;
    st.last = out;
    return out;
  };
  const mkColorTracker = (baseColor) => ({
    buildBase: baseColor.clone(), base: baseColor.clone(), lastR: baseColor.r, pending: 0, wrapper: false, f: 1,
  });
  const trackColor = (st, col, k) => {
    const r = st.lastR > 1e-9 ? col.r / st.lastR : 1;
    const inv = 1 / Math.max(k, 1e-3);
    if (Math.abs(r - 1) > 0.02) {
      if (st.wrapper) {
        if (Math.abs(r - st.f) / st.f > 0.12) {
          st.wrapper = false; st.f = 1; st.pending = 0; st.base.copy(col).multiplyScalar(inv);
        }
      } else if (st.pending && Math.abs(r - st.pending) / Math.abs(st.pending) < 0.12) {
        st.wrapper = true; st.f = r; st.pending = 0; st.base.copy(st.buildBase);
      } else {
        st.pending = r; st.base.copy(col).multiplyScalar(inv);
      }
    } else {
      st.pending = 0;
      if (st.wrapper) { st.wrapper = false; st.f = 1; st.base.copy(col).multiplyScalar(inv); }
    }
    col.copy(st.base).multiplyScalar(k);
    st.lastR = col.r;
  };

  const spotTrack = spots.map((s) => mkTracker(s.light.intensity));
  const spillTrack = mkTracker(spill.intensity);
  const beamTrack = mkTracker(beamMat.uniforms.uOpacity.value);
  const sprTrack = sprHead.map((s) => mkColorTracker(s.spr.material.color));
  // レンズ: Basic の HDR 色なら color、Standard の emissive なら emissive/emissiveIntensity
  const lensMode = headMat.emissive && !headMat.isMeshBasicMaterial
    ? (typeof headMat.emissiveIntensity === 'number' && headMat.emissiveIntensity > 0 ? 'ei' : 'emissive')
    : 'color';
  const lensColorTrack = lensMode === 'color' && headMat.color ? mkColorTracker(headMat.color) : null;
  const lensEmissiveTrack = lensMode === 'emissive' ? mkColorTracker(headMat.emissive) : null;
  const lensEITrack = lensMode === 'ei' ? mkTracker(headMat.emissiveIntensity) : null;

  function update(t = 0) {
    // ゆっくりした脈動 + ごく小さな高周波の揺らぎ（合計 1〜2% 程度）
    const wob = 0.011 * Math.sin(t * 6.3) + 0.005 * Math.sin(t * 19.7 + 1.1) + 0.004 * Math.sin(t * 0.9 + 0.4);
    // スポットライト
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      const k = 1 + wob + 0.004 * Math.sin(t * 3.1 + s.phase);
      s.light.intensity = trackScalar(spotTrack[i], s.light.intensity, k);
    }
    // 路面の暖色スピル
    spill.intensity = trackScalar(spillTrack, spill.intensity, 1 + wob * 0.8);
    // レンズ発光
    if (lensMode === 'ei') {
      headMat.emissiveIntensity = trackScalar(lensEITrack, headMat.emissiveIntensity, 1 + wob);
    } else if (lensMode === 'emissive') {
      trackColor(lensEmissiveTrack, headMat.emissive, 1 + wob);
    } else if (lensColorTrack) {
      trackColor(lensColorTrack, headMat.color, 1 + wob);
    }
    // 光暈スプライト
    for (let i = 0; i < sprHead.length; i++) {
      const s = sprHead[i];
      const k = (1 + wob * s.k) * (1 + 0.003 * Math.sin(t * 2.3 + s.phase));
      trackColor(sprTrack[i], s.spr.material.color, k);
    }
    // ビーム
    beamMat.uniforms.uOpacity.value = trackScalar(beamTrack, beamMat.uniforms.uOpacity.value, 1 + wob * 0.9);
    beamMat.uniforms.uTime.value = t;
  }

  return { group, lights, update };
}
