// 路面：カーブするアスファルト帯 + 両側の側溝(U字溝) + 狭い歩道 + 水たまり（平面鏡反射）。
import { L, centerX } from './layout.js';

let T = null;

function mkGeo(pos, uv, idx) {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// カーマブの帯メッシュ。offL/offR は centerX(z) からの横方向オフセット（水平面）。
function ribbon(z0, z1, offL, offR, y, uScale, vScale) {
  const n = Math.max(2, Math.round((z0 - z1) / 0.8));
  const pos = [], uv = [], idx = [];
  let v = 0, zPrev = z0;
  for (let i = 0; i <= n; i++) {
    const z = z0 + (z1 - z0) * (i / n);
    const cx = centerX(z);
    pos.push(cx + offL, y, z, cx + offR, y, z);
    v += Math.abs(z - zPrev) * vScale; zPrev = z;
    uv.push(0, v, (offR - offL) * uScale, v);
    if (i < n) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  return mkGeo(pos, uv, idx);
}

// 垂直リボン（側溝の壁面）。
function ribbonV(z0, z1, offX, yTop, yBot, uScale, vScale) {
  const n = Math.max(2, Math.round((z0 - z1) / 0.8));
  const pos = [], uv = [], idx = [];
  let v = 0, zPrev = z0;
  for (let i = 0; i <= n; i++) {
    const z = z0 + (z1 - z0) * (i / n);
    const cx = centerX(z);
    pos.push(cx + offX, yTop, z, cx + offX, yBot, z);
    v += Math.abs(z - zPrev) * vScale; zPrev = z;
    uv.push(0, v, (yTop - yBot) * uScale, v);
    if (i < n) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  return mkGeo(pos, uv, idx);
}

// 水たまりのブロブ形状（中心 + 輪郭ノイズ）
function blobGeometry(seed) {
  const seg = 26, pos = [0, 0, 0], uv = [0.5, 0.5, 0], idx = [];
  let s = Math.abs(seed) * 137 + 11;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const r = 0.55 + 0.45 * (0.6 * Math.abs(Math.sin(a * 2.3 + seed)) + 0.4 * rnd());
    pos.push(Math.cos(a) * r, 0, Math.sin(a) * r);
    uv.push(0.5 + Math.cos(a) * r * 0.5, 0.5 + Math.sin(a) * r * 0.5, 0);
    idx.push(0, 1 + ((i + 1) % seg), 1 + i);
  }
  return mkGeo(pos, uv, idx);
}

const puddleVert = /* glsl */`
varying vec2 vScreen; varying vec3 vW; varying vec3 vViewDir; varying vec2 vLocal;
void main(){
  vLocal = position.xz;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vec4 mv = viewMatrix * wp;
  vViewDir = -mv.xyz;
  vec4 clip = projectionMatrix * mv;
  vScreen = clip.xy / clip.w * 0.5 + 0.5;
  gl_Position = clip;
}`;

const puddleFrag = /* glsl */`
uniform sampler2D tMirror;
uniform float uTime;
uniform vec2 uRes;
varying vec2 vScreen; varying vec3 vW; varying vec3 vViewDir; varying vec2 vLocal;
void main(){
  // さざ波の法線
  float w1 = sin(vW.x * 9.0 + uTime * 1.4) * cos(vW.z * 7.0 - uTime * 1.1);
  float w2 = sin(vW.x * 23.0 - uTime * 2.3) * sin(vW.z * 19.0 + uTime * 1.7);
  vec3 N = normalize(vec3(w1 * 0.012 + w2 * 0.005, 1.0, w1 * 0.009 - w2 * 0.006));
  vec3 V = normalize(vViewDir);
  vec3 R = reflect(-V, N);
  // 鏡面 RT は画面 UV 空間で撮られているので、スクリーン UV を歪ませて引く
  vec2 uv = vScreen + R.xz * 0.05 + vec2(w1, w2) * 0.0018;
  vec3 refl = texture2D(tMirror, clamp(uv, 0.003, 0.997)).rgb;
  // 遠方の反射をぼかす（ラフネスの代わり）
  vec2 px = 1.0 / uRes;
  float dist = length(vViewDir);
  float blur = clamp(dist * 0.0022, 0.0, 1.0);
  vec2 o = px * 5.0 * blur;
  refl += texture2D(tMirror, clamp(uv + vec2(o.x, 0.0), 0.003, 0.997)).rgb;
  refl += texture2D(tMirror, clamp(uv - vec2(o.x, 0.0), 0.003, 0.997)).rgb;
  refl += texture2D(tMirror, clamp(uv + vec2(0.0, o.y), 0.003, 0.997)).rgb;
  refl += texture2D(tMirror, clamp(uv - vec2(0.0, o.y), 0.003, 0.997)).rgb;
  refl *= 0.2;
  refl *= 0.92; // 水による吸収（わずかに減光）
  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  float edge = 1.0 - smoothstep(0.72, 1.0, length(vLocal));
  float alpha = clamp(0.60 + 0.5 * fres, 0.0, 1.0) * edge;
  gl_FragColor = vec4(refl, alpha);
}`;

export function buildRoad(THREE, tex) {
  T = THREE;
  const group = new THREE.Group();
  const z0 = L.zStart + 6, z1 = L.zEnd - 1;
  const g = L.gutterHalf, wk = L.walkHalf;

  // --- アスファルト本体（濡れかけ：ラフネス差はテクスチャ由来） ---
  const asph = tex.retex(tex.asphalt, 0.9, 0.9);
  const roadMat = new THREE.MeshStandardMaterial({
    map: asph.map, roughnessMap: asph.rough, normalMap: asph.normal,
    normalScale: new THREE.Vector2(0.8, 0.8), color: 0x25282d, roughness: 1.0, metalness: 0.0,
    envMapIntensity: 0.5,
  });
  const road = new THREE.Mesh(ribbon(z0, z1, -L.roadHalf, L.roadHalf, 0, 0.9, 0.9), roadMat);
  road.receiveShadow = true;
  group.add(road);

  // --- 側溝（U字溝）と歩道 ---
  const conc = tex.retex(tex.concrete, 1.2, 1.2);
  const concMat = new THREE.MeshStandardMaterial({
    map: conc.map, roughnessMap: conc.rough, normalMap: conc.normal,
    color: 0x9a9a94, roughness: 1.0, metalness: 0, envMapIntensity: 0.3,
  });
  const ditchMat = new THREE.MeshStandardMaterial({
    map: conc.map, roughnessMap: conc.rough, color: 0x55565a, roughness: 0.9, metalness: 0,
    envMapIntensity: 0.12, side: THREE.DoubleSide,
  });
  for (const s of [-1, 1]) {
    const a = s * L.roadHalf, b = s * (L.roadHalf + g), c = s * (L.roadHalf + g + wk);
    const bottom = new THREE.Mesh(ribbon(z0, z1, Math.min(a, b), Math.max(a, b), -0.14, 1.2, 1.2), ditchMat);
    const wallIn = new THREE.Mesh(ribbonV(z0, z1, a, 0.0, -0.14, 1.2, 1.2), ditchMat);
    const wallOut = new THREE.Mesh(ribbonV(z0, z1, b, 0.05, -0.14, 1.2, 1.2), ditchMat);
    const walk = new THREE.Mesh(ribbon(z0, z1, Math.min(b, c), Math.max(b, c), 0.05, 1.2, 1.2), concMat);
    bottom.receiveShadow = walk.receiveShadow = true;
    group.add(bottom, wallIn, wallOut, walk);
  }

  // --- 水たまり（路面の鏡） ---
  const puddleMat = new THREE.ShaderMaterial({
    uniforms: {
      tMirror: { value: null },
      uTime: { value: 0 },
      uRes: { value: new THREE.Vector2(1024, 576) },
    },
    vertexShader: puddleVert,
    fragmentShader: puddleFrag,
    transparent: true,
    depthWrite: false,
  });
  const puddles = new THREE.Group();
  let seed = 12345;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let pi = 0;
  for (let z = 2; z > L.zEnd + 3; z -= 1.7) {
    if (rnd() > 0.46) continue;
    const w = 0.5 + rnd() * 1.5, d = 0.6 + rnd() * 1.8;
    const m = new THREE.Mesh(blobGeometry(3 + pi * 7), puddleMat);
    m.position.set(centerX(z) + (rnd() - 0.5) * (L.roadHalf * 1.4), 0.012, z + rnd());
    m.scale.set(w, 1, d);
    m.renderOrder = 2;
    puddles.add(m);
    pi++;
  }
  group.add(puddles);

  // --- 突き当たりの壁（路地を閉じる） ---
  const endWall = new THREE.Mesh(
    new THREE.BoxGeometry(16, 6.5, 0.5),
    new THREE.MeshStandardMaterial({ map: conc.map, roughnessMap: conc.rough, normalMap: conc.normal, color: 0x8f8f88, roughness: 1 })
  );
  endWall.position.set(centerX(L.zEnd), 3.2, L.zEnd - 0.4);
  endWall.receiveShadow = true; endWall.castShadow = true;
  group.add(endWall);

  return { group, puddles, puddleMat };
}
