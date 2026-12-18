// 形状・UV・配置・光暈・接地影の共通ヘルパ。
import * as THREE from 'three';
import { ALLEY, alleyX, clamp, lerp, smoothstep } from './config.js';

export { clamp, lerp, smoothstep };
export const TAU = Math.PI * 2;

// ---------- 乱数 ----------
export function mulberry32(seed = 1) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeRng(seed = 1) {
  const f = mulberry32(seed);
  const r = () => f();
  r.range = (a, b) => a + (b - a) * f();
  r.int = (a, b) => Math.floor(a + (b - a + 1) * f());
  r.pick = (arr) => arr[Math.floor(f() * arr.length) % arr.length];
  r.chance = (p) => f() < p;
  return r;
}

// ---------- UV ----------
export function applyUV(geo, su = 1, sv = su, ou = 0, ov = 0) {
  const uv = geo.attributes.uv;
  if (!uv) return geo;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * su + ou, uv.getY(i) * sv + ov);
  }
  uv.needsUpdate = true;
  return geo;
}

// BoxGeometry の 6 面（各 4 頂点）を実寸 / tile でスケールする。
export function applyBoxUV(geo, w, h, d, tile = 1) {
  if (!tile) return geo;
  const uv = geo.attributes.uv;
  const faces = [
    [d, h], [d, h], // +X, -X
    [w, d], [w, d], // +Y, -Y
    [w, h], [w, h], // +Z, -Z
  ];
  for (let f = 0; f < 6; f++) {
    const [fw, fh] = faces[f];
    for (let i = 0; i < 4; i++) {
      const k = f * 4 + i;
      if (k >= uv.count) break;
      uv.setXY(k, uv.getX(k) * (fw / tile), uv.getY(k) * (fh / tile));
    }
  }
  uv.needsUpdate = true;
  return geo;
}

// ---------- メッシュ生成 ----------
export function mesh(geo, mat, opts = {}) {
  const m = new THREE.Mesh(geo, mat);
  const {
    x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0,
    cast = true, receive = true, name, renderOrder, scale, visible = true,
  } = opts;
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = cast;
  m.receiveShadow = receive;
  m.visible = visible;
  if (name) m.name = name;
  if (renderOrder !== undefined) m.renderOrder = renderOrder;
  if (scale !== undefined) {
    if (Array.isArray(scale)) m.scale.set(scale[0], scale[1], scale[2]);
    else m.scale.setScalar(scale);
  }
  return m;
}

export function box(w, h, d, mat, opts = {}) {
  const geo = new THREE.BoxGeometry(w, h, d);
  if (opts.tile !== 0) applyBoxUV(geo, w, h, d, opts.tile ?? 1);
  return mesh(geo, mat, opts);
}

export function plane(w, h, mat, opts = {}) {
  const geo = new THREE.PlaneGeometry(w, h, opts.segX || 1, opts.segY || 1);
  if (opts.tile) applyUV(geo, w / opts.tile, h / opts.tile);
  return mesh(geo, mat, opts);
}

export function cyl(rTop, rBottom, h, mat, opts = {}) {
  const geo = new THREE.CylinderGeometry(
    rTop, rBottom, h,
    opts.radialSegments || 16,
    opts.heightSegments || 1,
    opts.openEnded || false
  );
  if (opts.tile) {
    const avg = Math.PI * (rTop + rBottom);
    applyUV(geo, Math.max(1, Math.round(avg / opts.tile)), Math.max(1, h / opts.tile));
  }
  return mesh(geo, mat, opts);
}

export function sphere(r, mat, opts = {}) {
  const geo = new THREE.SphereGeometry(r, opts.widthSegments || 16, opts.heightSegments || 12);
  return mesh(geo, mat, opts);
}

export function setShadow(obj, cast = true, receive = true) {
  obj.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = cast;
      o.receiveShadow = receive;
    }
  });
  return obj;
}

// ---------- 路地のフレームと配置 ----------
export function alleyFrame(z) {
  const eps = 0.25;
  const dxds = (alleyX(z) - alleyX(z + eps)) / eps; // dx/ds
  const len = Math.hypot(dxds, 1);
  const tx = dxds / len;
  return {
    cx: alleyX(z),
    cz: z,
    tx,
    theta: Math.atan(tx),
    rightX: 1 / len,
    rightZ: tx / len,
    forwardX: tx,
    forwardZ: -1 / len,
  };
}

export function roadPoint(z, lateral = 0, y = 0, target = new THREE.Vector3()) {
  const f = alleyFrame(z);
  return target.set(f.cx + lateral * f.rightX, y, z + lateral * f.rightZ);
}

// side=+1 で進行方向 -Z の右側。オブジェクトのローカル +Z を路地中心へ向ける。
export function sideYaw(side, z) {
  const f = alleyFrame(z);
  return side > 0 ? -Math.PI / 2 - f.theta : Math.PI / 2 - f.theta;
}

export function placeOnSide(obj, z, side, lateral, y = 0) {
  roadPoint(z, side * lateral, y, obj.position);
  obj.rotation.y = sideYaw(side, z);
  return obj;
}

// カメラ側（+Z）へ向く車両・標識のヨー角。
export function yawTowardCamera(z) {
  const f = alleyFrame(z);
  return -Math.atan2(f.tx, 1);
}

// 道路に沿った接線方向（奥向き）のヨー角（ローカル +Z を奥へ向ける）。
export function yawDownAlley(z) {
  const f = alleyFrame(z);
  return Math.atan2(f.forwardX, f.forwardZ);
}

// ---------- ワイヤ・光暈・接地影 ----------
export function catenary(a, b, sag = 0.5, segments = 16) {
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const p = new THREE.Vector3().lerpVectors(a, b, t);
    p.y -= sag * 4 * t * (1 - t);
    pts.push(p);
  }
  return pts;
}

let _glowTex = null;
export function glowTexture() {
  if (_glowTex) return _glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0.0, 'rgba(255,255,255,1)');
  g.addColorStop(0.12, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.32, 'rgba(255,255,255,0.34)');
  g.addColorStop(0.62, 'rgba(255,255,255,0.07)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  _glowTex = new THREE.CanvasTexture(c);
  _glowTex.colorSpace = THREE.SRGBColorSpace;
  return _glowTex;
}

// 加算合成の光暈スプライト。intensity は HDR の強さ。
export function glowSprite(color, size = 1, intensity = 1, opacity = 1) {
  const mat = new THREE.SpriteMaterial({
    map: glowTexture(),
    color: new THREE.Color(color).multiplyScalar(intensity),
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    opacity,
    toneMapped: false,
    fog: false,
  });
  const s = new THREE.Sprite(mat);
  s.scale.set(size, size, 1);
  return s;
}

let _contactTex = null;
export function contactShadowTexture() {
  if (_contactTex) return _contactTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  g.addColorStop(0.0, 'rgba(0,0,0,0.95)');
  g.addColorStop(0.45, 'rgba(0,0,0,0.62)');
  g.addColorStop(0.78, 'rgba(0,0,0,0.18)');
  g.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  _contactTex = new THREE.CanvasTexture(c);
  return _contactTex;
}

// XZ 平面の柔らかい接地影。地面の 2cm 上に置く。
export function contactShadow(w = 1, d = 1, opacity = 0.45) {
  const mat = new THREE.MeshBasicMaterial({
    map: contactShadowTexture(),
    transparent: true,
    opacity,
    depthWrite: false,
    color: 0x05060a,
    toneMapped: false,
    fog: false,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 1;
  return m;
}

// 2 点間のチューブ（電線・パイプ等）。
export function tube(points, radius, mat, opts = {}) {
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = new THREE.TubeGeometry(curve, opts.segments || 24, radius, opts.radialSegments || 5, false);
  return mesh(geo, mat, { cast: opts.cast ?? false, receive: opts.receive ?? false, ...opts });
}

export { ALLEY, alleyX };
