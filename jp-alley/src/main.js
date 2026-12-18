// メイン：HDR レンダリング基盤 / 環境光(GI) / 水たまり平面鏡 / ポストプロセス / 一人称歩行
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { L, centerX } from './layout.js';
import { createSkyMaterial, createSkyDome, makeSkyEnvironment, SUN_DIR } from './sky.js';
import { createTextures } from './textures.js';
import { buildRoad } from './road.js';
import { buildBuildings } from './buildings.js';
import { buildProps } from './props.js';

const canvas = document.getElementById('c');
const hud = document.getElementById('hud');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NoToneMapping; // トーンマップは最終 GradePass で実施
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x141a30, 0.012);

const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.05, 600);

// ---------- 空 → HDR 環境マップ（拡散間接光の源） ----------
const skyMat = createSkyMaterial();
const skyDome = createSkyDome(skyMat);
scene.add(skyDome);
scene.environment = makeSkyEnvironment(renderer, skyMat);
if ('environmentIntensity' in scene) scene.environmentIntensity = 0.72;

// ---------- 太陽（低角の夕日） ----------
const sun = new THREE.DirectionalLight(0xff8a4a, 0.9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 1; sun.shadow.camera.far = 110;
sun.shadow.camera.left = -16; sun.shadow.camera.right = 16;
sun.shadow.camera.top = 16; sun.shadow.camera.bottom = -16;
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

// ---------- テクスチャとシーン構築 ----------
const err = [];
let tex, road, buildings, props;
try { tex = createTextures(THREE); } catch (e) { err.push('textures: ' + e.message); }
try { road = buildRoad(THREE, tex); scene.add(road.group); } catch (e) { err.push('road: ' + e.message); }
try {
  buildings = buildBuildings(THREE, tex);
  scene.add(buildings.group);
  for (const w of buildings.windows || []) scene.add(w.light);
} catch (e) { err.push('buildings: ' + e.message); }
try {
  props = buildProps(THREE, tex);
  scene.add(props.group);
  for (const li of props.lights || []) scene.add(li);
  for (const sl of props.carHeadlights || []) { scene.add(sl); scene.add(sl.target); }
} catch (e) { err.push('props: ' + e.message); }
if (err.length) hud.textContent = 'ERR: ' + err.join(' | ');

// ---------- 水たまり用 平面鏡 RT ----------
const mirrorRT = new THREE.WebGLRenderTarget(innerWidth >> 1, innerHeight >> 1, {
  type: THREE.HalfFloatType, depthBuffer: true,
});
const mirrorCam = new THREE.PerspectiveCamera();
const clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.02);
const _dir = new THREE.Vector3(), _look = new THREE.Vector3();
function renderMirror() {
  if (!road) return;
  road.puddles.visible = false;
  camera.getWorldDirection(_dir);
  mirrorCam.position.set(camera.position.x, -camera.position.y, camera.position.z);
  _look.copy(camera.position).addScaledVector(_dir, 12);
  _look.y = -_look.y;
  mirrorCam.up.set(0, -1, 0);
  mirrorCam.near = camera.near; mirrorCam.far = camera.far;
  mirrorCam.fov = camera.fov; mirrorCam.aspect = camera.aspect;
  mirrorCam.updateProjectionMatrix();
  mirrorCam.lookAt(_look);
  mirrorCam.updateMatrixWorld();
  const oldTM = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.clippingPlanes = [clipPlane];
  skyDome.position.copy(mirrorCam.position);
  renderer.setRenderTarget(mirrorRT);
  renderer.render(scene, mirrorCam);
  renderer.setRenderTarget(null);
  renderer.clippingPlanes = [];
  renderer.toneMapping = oldTM;
  road.puddles.visible = true;
  road.puddleMat.uniforms.tMirror.value = mirrorRT.texture;
  road.puddleMat.uniforms.uRes.value.set(mirrorRT.width, mirrorRT.height);
}

// ---------- ポストプロセス ----------
const rtParams = { type: THREE.HalfFloatType, samples: 0 };
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth, innerHeight, rtParams));
composer.addPass(new RenderPass(scene, camera));

let gtao = null;
try {
  gtao = new GTAOPass(scene, camera, innerWidth, innerHeight);
  gtao.output = GTAOPass.OUTPUT.Default;
  gtao.updateGtaoMaterial({ radius: 0.4, distanceExponent: 1.0, thickness: 1.0, scale: 1.0, samples: 16, distanceFallOff: 1.0, screenSpaceRadius: false });
  gtao.updatePdL({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, radiusExponent: 1, rings: 2, samples: 16 });
  composer.addPass(gtao);
} catch (e) { console.warn('GTAO unavailable', e); }

const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.5, 0.75, 1.1);
composer.addPass(bloom);

// --- Auto Exposure（対数平均輝度、GPU 適応、1x1 RT に log2 露出を保存） ---
class AutoExposurePass extends Pass {
  constructor() {
    super();
    this.needsSwap = false; // 不写 composer 的 writeBuffer，只写自己的 1x1 RT
    const opt = { type: THREE.HalfFloatType, depthBuffer: false };
    this.rtA = new THREE.WebGLRenderTarget(1, 1, opt);
    this.rtB = new THREE.WebGLRenderTarget(1, 1, opt);
    this.prev = this.rtA; this.next = this.rtB;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { tHDR: { value: null }, tPrev: { value: null }, uAdapt: { value: 0.035 }, uTarget: { value: 0.08 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */`
        uniform sampler2D tHDR; uniform sampler2D tPrev; uniform float uAdapt; uniform float uTarget;
        varying vec2 vUv;
        float lum(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
        void main(){
          float s = 0.0;
          for (int i = 0; i < 4; i++)
            for (int j = 0; j < 4; j++) {
              vec2 uv = vec2(float(i), float(j)) / 4.0 + 0.125 / 4.0;
              vec3 c = texture2D(tHDR, uv).rgb;
              s += log(lum(c) + 0.0008);
            }
          float avg = exp(s / 16.0);
          float prev = texture2D(tPrev, vec2(0.5)).r;
          float target = clamp(log2(uTarget / (avg + 0.0006)), -7.0, 6.0);
          float e = mix(prev, target, uAdapt);
          gl_FragColor = vec4(e, 0.0, 0.0, 1.0);
        }`,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.qScene = new THREE.Scene(); this.qScene.add(this.quad);
    this.qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    // 初期露出 0 (log2=0)
    renderer.setRenderTarget(this.rtA); renderer.render(this.qScene, this.qCam);
    renderer.setRenderTarget(this.rtB); renderer.render(this.qScene, this.qCam);
    renderer.setRenderTarget(null);
  }
  get exposureTexture() { return this.prev.texture; }
  render(renderer, writeBuffer, readBuffer) {
    this.mat.uniforms.tHDR.value = readBuffer.texture;
    this.mat.uniforms.tPrev.value = this.prev.texture;
    renderer.setRenderTarget(this.next);
    renderer.render(this.qScene, this.qCam);
    const t = this.prev; this.prev = this.next; this.next = t;
  }
}
const autoExp = new AutoExposurePass();
composer.addPass(autoExp);

// --- Grade：歪み + 収差 + ACES + 露出 + ヴィネット + フィルムグレイン ---
const grade = new ShaderPass({
  uniforms: {
    tDiffuse: { value: null }, tExp: { value: null },
    uTime: { value: 0 }, uRes: { value: new THREE.Vector2(innerWidth, innerHeight) },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform sampler2D tExp; uniform float uTime; uniform vec2 uRes;
    varying vec2 vUv;
    vec3 aces(vec3 x){
      const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }
    void main(){
      vec2 cc = vUv - 0.5;
      float r2 = dot(cc, cc);
      vec2 duv = 0.5 + cc * (1.0 + 0.06 * r2);            // 広角の樽型歪み
      if (duv.x < 0.0 || duv.x > 1.0 || duv.y < 0.0 || duv.y > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
      vec3 col = texture2D(tDiffuse, duv).rgb;
      float ca = 0.0022 * r2;                              // 倍率色収差
      col.r = texture2D(tDiffuse, duv + cc * ca).r;
      col.b = texture2D(tDiffuse, duv - cc * ca).b;
      col *= exp2(texture2D(tExp, vec2(0.5)).r);           // Auto Exposure
      col = aces(col);
      col *= 1.0 - 0.42 * smoothstep(0.22, 0.95, r2 * 2.0); // ヴィネット
      float gr = fract(sin(dot(duv * uRes + uTime * 57.0, vec2(12.9898, 78.233))) * 43758.5453);
      col += (gr - 0.5) * 0.030;                            // フィルムグレイン
      col = max(col, vec3(0.0035, 0.004, 0.006));           // 黒をわずかにリフト
      col = pow(col, vec3(1.0 / 2.2));                      // sRGB
      gl_FragColor = vec4(col, 1.0);
    }`,
});
composer.addPass(grade);

// ---------- 一人称歩行 ----------
const player = {
  x: centerX(3), z: 3, yaw: 0, pitch: -0.02,
  bobT: 0, speed: 0,
};
const keys = {};
addEventListener('keydown', e => { keys[e.code] = true; });
addEventListener('keyup', e => { keys[e.code] = false; });
const startEl = document.getElementById('start');
startEl.addEventListener('click', () => {
  startEl.style.display = 'none';
  canvas.requestPointerLock();
});
canvas.addEventListener('click', () => {
  if (document.pointerLockElement !== canvas) canvas.requestPointerLock();
});
addEventListener('mousemove', e => {
  if (document.pointerLockElement !== canvas) return;
  player.yaw -= e.movementX * 0.0022;
  player.pitch = Math.max(-1.35, Math.min(1.35, player.pitch - e.movementY * 0.0022));
});

const colliders = (buildings && buildings.colliders) || [];
function collide(px, pz) {
  const R = 0.35;
  for (let it = 0; it < 2; it++) {
    for (const c of colliders) {
      const qx = Math.max(c.minX, Math.min(px, c.maxX));
      const qz = Math.max(c.minZ, Math.min(pz, c.maxZ));
      let dx = px - qx, dz = pz - qz;
      let d2 = dx * dx + dz * dz;
      if (d2 < R * R) {
        if (d2 < 1e-8) { px = c.minX - R; continue; }
        const d = Math.sqrt(d2);
        px = qx + dx / d * R; pz = qz + dz / d * R;
      }
    }
  }
  // 路地の範囲制限
  const maxOff = L.roadHalf + L.gutterHalf + L.walkHalf - 0.12;
  const cx = centerX(pz);
  px = Math.max(cx - maxOff, Math.min(cx + maxOff, px));
  pz = Math.max(L.zEnd + 1.1, Math.min(L.zStart + 5, pz));
  return [px, pz];
}

// ---------- リサイズ ----------
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  composer.setSize(w, h);
  mirrorRT.setSize(w >> 1, h >> 1);
  grade.uniforms.uRes.value.set(w, h);
}
addEventListener('resize', resize);

// ---------- 計測用フック（スクリーンショット等） ----------
window.__setCam = (x, z, yawDeg, pitchDeg) => {
  player.x = x; player.z = z;
  player.yaw = yawDeg * Math.PI / 180; player.pitch = (pitchDeg || 0) * Math.PI / 180;
};
window.__player = player;
window.__dbg = { renderer, scene, camera, composer, grade, autoExp, bloom, gtao: () => gtao, mirrorRT, sun };

// ---------- ループ ----------
const clock = new THREE.Clock();
let fpsT = 0, fpsN = 0, fps = 0;
function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, clock.getDelta());
  const t = clock.elapsedTime;

  // 移動
  let fx = 0, fz = 0;
  // 移動ベクトルは fx*right + fz*forward（forward = (-sin yaw, -cos yaw)）。
  // 前方 = W なので fz は正方向でなければならない（旧実装は符号が反転し後退歩行になっていた）。
  if (keys['KeyW'] || keys['ArrowUp']) fz += 1;
  if (keys['KeyS'] || keys['ArrowDown']) fz -= 1;
  if (keys['KeyA'] || keys['ArrowLeft']) fx -= 1;
  if (keys['KeyD'] || keys['ArrowRight']) fx += 1;
  const run = keys['ShiftLeft'] || keys['ShiftRight'];
  const maxSpeed = run ? 2.7 : 1.45;
  const len = Math.hypot(fx, fz);
  const targetSpeed = len > 0 ? maxSpeed : 0;
  player.speed += (targetSpeed - player.speed) * Math.min(1, dt * 10);
  if (len > 0) {
    const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
    const mx = (fx * cos - fz * sin), mz = (-fx * sin - fz * cos);
    const [nx, nz] = collide(player.x + mx / len * player.speed * dt, player.z + mz / len * player.speed * dt);
    player.x = nx; player.z = nz;
  }

  // ヘッドボブ（歩行の微細揺れ）
  player.bobT += dt * (2.0 + player.speed * 2.4);
  const bob = Math.min(1, player.speed / 1.45);
  const bobY = Math.sin(player.bobT * 2.0) * 0.026 * bob + Math.sin(t * 0.9) * 0.004;
  const bobX = Math.sin(player.bobT) * 0.020 * bob;
  const roll = Math.sin(player.bobT) * 0.0055 * bob;

  camera.position.set(player.x + bobX * Math.cos(player.yaw), L.eyeHeight + bobY, player.z + bobX * Math.sin(player.yaw));
  camera.rotation.set(player.pitch, player.yaw, roll, 'YXZ');
  skyDome.position.copy(camera.position);

  // 太陽シャドウをプレイヤー追従
  sun.position.set(camera.position.x + SUN_DIR.x * 55, SUN_DIR.y * 55 + 6, camera.position.z + SUN_DIR.z * 55);
  sun.target.position.set(camera.position.x, 0, camera.position.z);

  skyMat.uniforms.uTime.value = t;
  if (road) road.puddleMat.uniforms.uTime.value = t;
  grade.uniforms.uTime.value = t;
  grade.uniforms.tExp.value = autoExp.exposureTexture;

  renderMirror();
  composer.render();

  fpsN++; fpsT += dt;
  if (fpsT > 0.5) { fps = Math.round(fpsN / fpsT); fpsN = 0; fpsT = 0;
    hud.textContent = (err.length ? 'ERR: ' + err.join(' | ') + '  ' : '') + fps + ' fps · Made with Qwen3.8 Flash'; }
  window.__ready = true;
}
tick();
