// 雨上がりの路地 — 統合・カメラ・一人称歩行・HDR レンダリングループ
import * as THREE from 'three';
import { ALLEY, COLORS, SUN_DIR, alleyX, clamp } from './config.js';
import { alleyFrame, roadPoint } from './lib.js';
import { createMaterials } from './materials.js';
import { createSky } from './sky.js';
import { PlanarReflection } from './reflection.js';
import { buildRoad } from './road.js';
import { buildHouses } from './houses.js';
import { buildProps } from './props.js';
import { buildTrees } from './trees.js';
import { buildCar } from './car.js';
import { buildBackdrop } from './backdrop.js';
import { createPostPipeline } from './post.js';

const params = new URLSearchParams(location.search);
const clean = params.get('clean') === '1' || params.get('ui') === '0';
const noHud = params.get('hud') === '0';
const poseParam = params.get('pose');
const dprParam = parseFloat(params.get('dpr'));
const debugRefl = params.get('refl') !== '0';
const debugAutoExp = params.get('autoexp') !== '0';
const debugTime = params.has('t') ? parseFloat(params.get('t')) : null;

const $ = (sel) => document.querySelector(sel);
const el = {
  app: $('#app'),
  start: $('#start'),
  enter: $('#enter'),
  enterLabel: $('#enter-label'),
  hud: $('#hud'),
  hint: $('#hint'),
  clock: $('#hud-clock'),
  fatal: $('#fatal'),
  fatalMsg: $('#fatal-msg'),
};

if (clean) document.body.classList.add('clean');
if (noHud) document.body.classList.add('no-hud');

function showFatal(message) {
  if (el.fatal) {
    el.fatal.hidden = false;
    if (message && el.fatalMsg) el.fatalMsg.textContent = `詳細: ${message}`;
  }
  console.error('[RainAlley]', message);
}

// ---------- 初期ポーズ ----------
const targetAt = (z, lateral, y) => roadPoint(z, lateral, y);
function poseAt(z, lateral, target, eye = ALLEY.eyeHeight, extra = {}) {
  const f = alleyFrame(z);
  const x = alleyX(z) + lateral * f.rightX;
  const zz = z + lateral * f.rightZ;
  const dx = target.x - x;
  const dy = target.y - eye;
  const dz = target.z - zz;
  return {
    x, z: zz, eye,
    yaw: Math.atan2(-dx, -dz),
    pitch: Math.atan2(dy, Math.hypot(dx, dz)),
    ...extra,
  };
}

const POSES = {
  // 路地の入口から奥の車と空を見通すメイン構図
  start: poseAt(16.5, 0.05, targetAt(-15.0, 0.38, 2.75)),
  // 中盤、鉢植えと街灯のあたり
  mid: poseAt(9.3, -0.06, targetAt(-12.0, 0.3, 2.55)),
  // 濡れた水たまりを見下ろすローアングル
  puddle: poseAt(11.55, -0.22, targetAt(9.1, -0.72, 0.14), 1.28),
  // 車のヘッドライトを近くで見る
  car: poseAt(-6.0, 0.34, targetAt(-15.0, 0.28, 0.86), 1.58),
  // 空・入道雲・電線・樹冠を見上げる
  lookup: poseAt(10.4, -0.18, targetAt(-2.0, -1.7, 8.8), 1.62),
  // 振り返り（入口方向）
  back: poseAt(3.4, 0.0, targetAt(22.0, 0.4, 3.4)),
  // 夕暮れの空を広く見る
  dusk: poseAt(1.2, 0.26, targetAt(-15.0, 0.15, 2.5)),
  // しゃがみ気味のローアングル
  low: poseAt(14.8, -0.14, targetAt(-10.0, 0.32, 2.2), 0.96),
  // 左の自転車と板塀
  bike: poseAt(14.2, 0.35, targetAt(11.4, -1.85, 1.05), 1.5),
};

function parsePoseParam() {
  if (!poseParam) return null;
  if (POSES[poseParam]) return poseParam;
  // "x,z,yaw,pitch[,eye]" 形式も許可
  const nums = poseParam.split(',').map(Number);
  if (nums.length >= 4 && nums.every((n) => Number.isFinite(n))) {
    return { x: nums[0], z: nums[1], yaw: nums[2], pitch: nums[3], eye: nums[4] ?? ALLEY.eyeHeight };
  }
  return null;
}

async function init() {
  if (el.enterLabel) el.enterLabel.textContent = '路地を生成中…';
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: false,
      stencil: false,
      depth: true,
      powerPreference: 'high-performance',
    });
  } catch (err) {
    showFatal(err && err.message ? err.message : 'WebGL 初期化失敗');
    return;
  }

  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x06070c, 1);
  renderer.info.autoReset = false;

  const explicitDpr = Number.isFinite(dprParam) && dprParam > 0;
  const baseDpr = Math.min(window.devicePixelRatio || 1, 1.35);
  const scaleParam = parseFloat(params.get('scale'));
  const defaultScale = 0.88;
  const initialScale = Number.isFinite(scaleParam) ? clamp(scaleParam, 0.5, 1.5) : defaultScale;
  let qualityScale = initialScale;
  let pixelRatio = explicitDpr ? dprParam : baseDpr * qualityScale;
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.domElement.id = 'scene';
  renderer.domElement.setAttribute('tabindex', '0');
  el.app.appendChild(renderer.domElement);

  const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.06, 720);
  camera.rotation.order = 'YXZ';
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(ALLEY.fogColor, ALLEY.fogDensity);

  // ---------- マテリアル・空・環境光 ----------
  let materialLib;
  try {
    materialLib = createMaterials(renderer);
  } catch (err) {
    showFatal('マテリアル生成に失敗: ' + (err && err.message ? err.message : err));
    throw err;
  }
  const { M, textures } = materialLib;

  // 窓明かりの HDR 強度を少し抑え、カーテンや障子のディテールを残す
  for (const key of ['windowLitWarm', 'windowLitAmber', 'windowLitDim']) {
    if (M[key] && M[key].color) M[key].color.multiplyScalar(0.7);
  }
  if (M.windowLitCool && M.windowLitCool.color) M.windowLitCool.color.multiplyScalar(0.82);
  if (M.futon && M.futon.emissiveIntensity !== undefined) M.futon.emissiveIntensity *= 0.8;
  if (M.headlight && M.headlight.color) M.headlight.color.multiplyScalar(0.7);

  const sky = createSky(scene, renderer);
  scene.environment = sky.envMap;
  scene.environmentIntensity = 1.0;
  scene.add(sky.mesh);

  const sunDir = (sky.sunDir ? sky.sunDir.clone() : new THREE.Vector3(...SUN_DIR)).normalize();
  const sun = new THREE.DirectionalLight(sky.sunColor || COLORS.sun, 2.35);
  const sunTarget = new THREE.Object3D();
  sunTarget.position.copy(roadPoint(-3.0, 0.0, 2.4));
  scene.add(sunTarget);
  sun.target = sunTarget;
  sun.position.copy(sunTarget.position).addScaledVector(sunDir, 72);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -26;
  sun.shadow.camera.right = 26;
  sun.shadow.camera.top = 25;
  sun.shadow.camera.bottom = -23;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 160;
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.045;
  sun.shadow.radius = 2.4;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);

  // 冷たい空の回り込み（拡散の補助）と、反対側からの青いフィル
  const hemi = new THREE.HemisphereLight(0x7b96dd, 0x2a2320, 0.42);
  scene.add(hemi);
  const coolFill = new THREE.DirectionalLight(0x7088c8, 0.32);
  coolFill.position.set(9, 14, 16);
  scene.add(coolFill);

  // ---------- 平面反射・路面 ----------
  const planar = new PlanarReflection(renderer, scene, {
    height: 0.0,
    resolutionScale: 0.5,
    clipBias: 0.003,
    samples: 2,
  });
  planar.enabled = debugRefl;

  const road = buildRoad(scene, M, textures, planar, {});
  scene.add(road.group);

  // ---------- 家屋・小物・樹木・車 ----------
  const houses = buildHouses(scene, M);
  scene.add(houses.group);
  const props = buildProps(scene, M);
  scene.add(props.group);
  const trees = buildTrees(scene, M);
  scene.add(trees.group);
  const car = buildCar(scene, M);
  scene.add(car.group);
  scene.add(buildBackdrop(M));

  // ---------- 実用光源のバランス調整 ----------
  // 暖色の PointLight が壁一面を照らしすぎると青い夕暮れの空気が失われるため、
  // 街灯・窓漏れ・車のライトは「局所的な灯りの溜まり」に抑える。
  const lightScale = parseFloat(params.get('lightscale'));
  const ls = Number.isFinite(lightScale) ? lightScale : 1.0;
  if (Array.isArray(houses.lights)) {
    for (const l of houses.lights) l.intensity *= 0.26 * ls;
  }
  if (Array.isArray(props.lights)) {
    for (const l of props.lights) {
      l.intensity *= (l.intensity > 30 ? 0.28 : 0.42) * ls;
    }
  }
  // 車のライトは car.js 側で基準値を調整済み。ここではデバッグ用の倍率だけを一度だけ掛ける
  // （car.update() は前フレーム比で揺らぎを掛けるため、外部からのスケールを保持する）。
  if (Array.isArray(car.lights)) {
    for (const l of car.lights) l.intensity *= ls;
  }
  if (ls !== 1) {
    car.group.traverse((o) => {
      if (o.isSprite && o.material && o.material.color) o.material.color.multiplyScalar(ls);
    });
  }
  sun.intensity *= 0.86;

  // ---------- 路面バウンス（暖色の跳ね返り）+ 冷たい空の照り返し ----------
  const bounceLights = [];
  function addBounce(z, lateral, y, color, intensity, distance) {
    const l = new THREE.PointLight(color, intensity * ls, distance, 2);
    l.position.copy(roadPoint(z, lateral, y));
    l.castShadow = false;
    scene.add(l);
    bounceLights.push(l);
    return l;
  }
  addBounce(7.4, 0.55, 0.32, 0xff9550, 3.2, 6.0);   // 右街灯の路面バウンス
  addBounce(12.4, -0.55, 0.3, 0xffa05c, 1.7, 5.0);   // 手前の窓明かりのバウンス
  addBounce(-8.0, 0.2, 0.26, 0xff8e52, 2.2, 6.0);    // 奥の街灯・車まわりのバウンス
  addBounce(5.0, 0.0, 0.2, 0x6f8bd8, 1.8, 9.0);      // 空と水たまりの冷たい照り返し

  // ---------- ポストプロセス ----------
  const post = createPostPipeline(renderer, scene, camera, {
    key: 0.14,
    exposureBias: 0.37,
    minExposure: 0.5,
    maxExposure: 1.45,
    bloomStrength: 0.18,
    bloomRadius: 0.4,
    bloomThreshold: 1.75,
    halation: 0.04,
    grain: 0.03,
    vignette: 0.22,
    saturation: 1.07,
    contrast: 1.065,
    lift: [0.004, 0.008, 0.020],
    gain: [1.04, 1.005, 0.94],
  });
  post.setAutoExposure(debugAutoExp);
  const exposureOverride = parseFloat(params.get('exposure'));
  if (Number.isFinite(exposureOverride)) {
    post.setAutoExposure(false);
    const ae = post.autoExposurePass;
    if (ae) {
      ae._frozenExposure = exposureOverride;
      ae._frozenBias = ae.bias;
      ae.exposure = exposureOverride;
    }
    post.uniforms.uExposure.value = exposureOverride;
  }

  // ---------- サイズ ----------
  function applySize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(w, h, false);
    if (post.setPixelRatio) post.setPixelRatio(pixelRatio);
    post.setSize(w, h);
    const bw = Math.max(2, Math.floor(w * pixelRatio));
    const bh = Math.max(2, Math.floor(h * pixelRatio));
    planar.setSize(bw, bh);
  }
  applySize();

  // ---------- プレイヤー / カメラ ----------
  const player = {
    x: 0, z: ALLEY.cameraStartZ, eye: ALLEY.eyeHeight,
    yaw: 0, pitch: 0,
  };
  const vel = { x: 0, z: 0 };
  let time = debugTime ?? 0;
  let bobPhase = 0;
  let moveBlend = 0;
  let started = clean || !!poseParam;
  let pointerLocked = false;
  let dragging = false;
  let dragX = 0;
  let dragY = 0;
  const keys = new Set();

  if (started && el.start) el.start.classList.add('is-hidden');
  if (clean && el.start) el.start.style.display = 'none';

  function applyPose(poseOrName) {
    let pose = typeof poseOrName === 'string' ? POSES[poseOrName] : poseOrName;
    if (!pose) return false;
    if (pose.x === undefined) {
      const f = alleyFrame(pose.z);
      pose = { ...pose, x: alleyX(pose.z) + (pose.lateral || 0) * f.rightX, z: pose.z + (pose.lateral || 0) * f.rightZ };
    }
    player.x = pose.x;
    player.z = pose.z;
    player.eye = pose.eye ?? ALLEY.eyeHeight;
    player.yaw = pose.yaw ?? 0;
    player.pitch = pose.pitch ?? 0;
    vel.x = 0; vel.z = 0;
    moveBlend = 0;
    if (pose.fov) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
    }
    updateCamera(0);
    return true;
  }

  const initialPose = parsePoseParam();
  applyPose(initialPose || 'start');

  function updateCamera(dt) {
    const t = time;
    const bobY = Math.sin(bobPhase * 2.0) * 0.017 * moveBlend + Math.sin(t * 1.05) * 0.0022;
    const bobX = Math.cos(bobPhase) * 0.012 * moveBlend;
    const roll = Math.cos(bobPhase) * 0.0032 * moveBlend + Math.sin(t * 0.7) * 0.0008;
    const f = alleyFrame(player.z);
    camera.position.set(
      player.x + bobX * f.rightX,
      player.eye + bobY,
      player.z + bobX * f.rightZ
    );
    const swayYaw = Math.sin(t * 0.53) * 0.0014 + Math.sin(t * 1.31) * 0.0006;
    const swayPitch = Math.sin(t * 0.71 + 1.1) * 0.0012;
    camera.rotation.set(player.pitch + swayPitch, player.yaw + swayYaw, roll, 'YXZ');
    camera.updateMatrixWorld();
  }

  function look(dx, dy) {
    const sens = 0.00215 * (camera.fov / 68);
    player.yaw -= dx * sens;
    player.pitch -= dy * sens;
    player.pitch = clamp(player.pitch, -1.18, 1.18);
  }

  function updatePlayer(dt) {
    const fwd = ((keys.has('KeyW') || keys.has('ArrowUp')) ? 1 : 0) - ((keys.has('KeyS') || keys.has('ArrowDown')) ? 1 : 0);
    const str = ((keys.has('KeyD') || keys.has('ArrowRight')) ? 1 : 0) - ((keys.has('KeyA') || keys.has('ArrowLeft')) ? 1 : 0);
    const moving = started && (fwd !== 0 || str !== 0);
    const fast = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const speed = fast ? 2.55 : 1.5;
    const sy = Math.sin(player.yaw);
    const cy = Math.cos(player.yaw);
    let mx = -sy * fwd + cy * str;
    let mz = -cy * fwd - sy * str;
    const ml = Math.hypot(mx, mz);
    if (ml > 0.001) { mx /= ml; mz /= ml; }
    const tvx = moving ? mx * speed : 0;
    const tvz = moving ? mz * speed : 0;
    const k = 1 - Math.exp(-dt * (moving ? 8.5 : 11.0));
    vel.x += (tvx - vel.x) * k;
    vel.z += (tvz - vel.z) * k;
    player.x += vel.x * dt;
    player.z += vel.z * dt;

    // 路地の歩行可能範囲にクランプ
    player.z = clamp(player.z, ALLEY.walkMinZ, ALLEY.walkMaxZ);
    const f = alleyFrame(player.z);
    const cx = alleyX(player.z);
    // 中心線からの横ずれを右ベクトル基準で求める
    const lat = (player.x - cx) * f.rightX + (player.z - f.cz) * f.rightZ;
    const latClamped = clamp(lat, -ALLEY.walkHalfWidth, ALLEY.walkHalfWidth);
    if (lat !== latClamped) {
      player.x = cx + latClamped * f.rightX;
      player.z = clamp(f.cz + latClamped * f.rightZ, ALLEY.walkMinZ, ALLEY.walkMaxZ);
      vel.x *= 0.6;
      vel.z *= 0.6;
    }

    const speedNow = Math.hypot(vel.x, vel.z);
    const targetBlend = speedNow > 0.1 ? Math.min(1, speedNow / 1.5) : 0;
    moveBlend += (targetBlend - moveBlend) * (1 - Math.exp(-dt * 7.5));
    if (speedNow > 0.05) {
      bobPhase += dt * (4.55 + (fast ? 1.8 : 0)) * (0.5 + 0.5 * Math.min(1, speedNow / 1.5));
    } else if (moveBlend < 0.02) {
      moveBlend = 0;
    }
  }

  // ---------- 入力 ----------
  const MOVE_CODES = new Set([
    'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight',
  ]);

  function beginExperience() {
    if (started) return;
    started = true;
    if (el.start) el.start.classList.add('is-hidden');
    renderer.domElement.focus({ preventScroll: true });
    if (!clean) {
      const p = renderer.domElement.requestPointerLock?.();
      if (p && p.catch) p.catch(() => {});
    }
    if (!clean && el.hint) setTimeout(() => { if (!pointerLocked) el.hint.classList.add('is-on'); }, 900);
  }

  if (el.enter) {
    el.enter.addEventListener('click', (e) => {
      e.stopPropagation();
      beginExperience();
    });
  }

  window.addEventListener('keydown', (e) => {
    if (MOVE_CODES.has(e.code)) {
      keys.add(e.code);
      if (e.code.startsWith('Arrow')) e.preventDefault();
    }
    if (e.code === 'KeyH' && !e.repeat) {
      el.hud?.classList.toggle('is-off');
    }
    if (e.code === 'KeyR' && !e.repeat) {
      applyPose('start');
    }
    if ((e.code === 'Enter' || e.code === 'Space') && !started) {
      beginExperience();
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => { keys.clear(); dragging = false; });

  renderer.domElement.addEventListener('mousedown', (e) => {
    if (!started) return;
    dragging = true;
    dragX = e.clientX;
    dragY = e.clientY;
    if (document.pointerLockElement !== renderer.domElement && renderer.domElement.requestPointerLock) {
      try {
        const p = renderer.domElement.requestPointerLock();
        if (p && p.catch) p.catch(() => {});
      } catch (_) { /* 取れない環境ではドラッグ視点にフォールバック */ }
    }
  });
  window.addEventListener('mouseup', () => { dragging = false; });
  window.addEventListener('mousemove', (e) => {
    if (!started) return;
    if (document.pointerLockElement === renderer.domElement) {
      look(e.movementX || 0, e.movementY || 0);
    } else if (dragging) {
      look(e.clientX - dragX, e.clientY - dragY);
      dragX = e.clientX;
      dragY = e.clientY;
    }
  });
  document.addEventListener('pointerlockchange', () => {
    pointerLocked = document.pointerLockElement === renderer.domElement;
    if (el.hint) el.hint.classList.toggle('is-on', started && !pointerLocked && !clean);
  });

  window.addEventListener('resize', applySize);

  // ---------- HUD 時計 ----------
  let lastClock = '';
  const BASE_SECONDS = 18 * 3600 + 47 * 60 + 12;
  function updateClock(t) {
    if (!el.clock) return;
    const total = Math.floor(BASE_SECONDS + t);
    const h = Math.floor(total / 3600) % 24;
    const m = Math.floor(total / 60) % 60;
    const s = total % 60;
    const str = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    if (str !== lastClock) {
      el.clock.textContent = str;
      lastClock = str;
    }
  }

  // ---------- ループ ----------
  let lastTs = 0;
  let firstFrameDone = false;
  let fpsAcc = 0;
  let fpsFrames = 0;
  let measuredFps = 0;
  let frameCounter = 0;
  let lastAdaptFrame = -999;
  const adaptive = !clean && !explicitDpr && params.get('adaptive') !== '0';
  const dbgSize = new THREE.Vector2();

  function renderFrame(dt) {
    renderer.info.reset();
    updatePlayer(dt);
    updateCamera(dt);
    time += dt;

    sky.update(time, camera);
    houses.update?.(time);
    props.update?.(time);
    trees.update?.(time, camera);
    car.update?.(time);
    road.update(time);

    if (planar.enabled) planar.render(camera);
    post.render(dt);

    updateClock(time);

    if (!firstFrameDone) {
      firstFrameDone = true;
      if (window.__ALLEY__) window.__ALLEY__.ready = true;
      document.body.dataset.ready = '1';
    }
  }

  function animate(ts) {
    const now = ts * 0.001;
    let dt = lastTs ? now - lastTs : 1 / 60;
    lastTs = now;
    dt = Math.min(dt, 0.08);
    renderFrame(dt);

    fpsAcc += dt || 0.016;
    fpsFrames++;
    frameCounter++;
    if (fpsAcc >= 0.75) {
      measuredFps = fpsFrames / fpsAcc;
      fpsAcc = 0;
      fpsFrames = 0;
      if (adaptive && frameCounter > 140 && frameCounter - lastAdaptFrame > 40) {
        if (measuredFps < 26 && qualityScale > 0.68) {
          qualityScale = Math.max(0.68, qualityScale - 0.07);
          pixelRatio = baseDpr * qualityScale;
          applySize();
          lastAdaptFrame = frameCounter;
        } else if (measuredFps > 55 && qualityScale < initialScale) {
          qualityScale = Math.min(initialScale, qualityScale + 0.04);
          pixelRatio = baseDpr * qualityScale;
          applySize();
          lastAdaptFrame = frameCounter;
        }
      }
    }
  }

  // 最初の 1 フレームを描画してからスタートボタンを有効化
  renderFrame(0);
  if (el.enter) el.enter.disabled = false;
  if (el.enterLabel && !clean && !poseParam) el.enterLabel.textContent = 'クリックして歩き出す';

  if (initialPose) {
    started = true;
  }

  window.__ALLEY__ = {
    ready: firstFrameDone,
    version: '1.0',
    THREE, scene, camera, renderer, post, planar, road, sky, sun, sunDir,
    poses: POSES,
    alleyX,
    materials: M,
    textures,
    setPose(nameOrPose) {
      const ok = applyPose(nameOrPose);
      if (ok) { started = true; if (el.start) el.start.classList.add('is-hidden'); }
      return ok;
    },
    setPlayer(x, z, yaw, pitch, eye) {
      player.x = x; player.z = z;
      if (yaw !== undefined) player.yaw = yaw;
      if (pitch !== undefined) player.pitch = pitch;
      if (eye !== undefined) player.eye = eye;
      vel.x = 0; vel.z = 0;
      updateCamera(0);
    },
    getPlayer() {
      return { x: player.x, z: player.z, eye: player.eye, yaw: player.yaw, pitch: player.pitch, vx: vel.x, vz: vel.z };
    },
    setTime(t) {
      time = t;
    },
    enableInput() {
      started = true;
      if (el.start) el.start.classList.add('is-hidden');
    },
    get started() { return started; },
    stats() {
      const dbg = renderer.getDrawingBufferSize(dbgSize);
      let lights = 0;
      scene.traverse((o) => { if (o.isLight) lights++; });
      return {
        fps: Math.round(measuredFps * 10) / 10,
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        exposure: post.getExposure ? post.getExposure() : null,
        pixelRatio,
        buffer: [dbg.x, dbg.y],
        pos: [player.x, player.z],
        yaw: player.yaw,
        pitch: player.pitch,
        lights,
        frame: frameCounter,
      };
    },
  };

  renderer.setAnimationLoop(animate);
}

// オーバーレイを一度描画させてから重い生成処理を開始する
requestAnimationFrame(() => setTimeout(() => {
  init().catch((err) => {
    console.error(err);
    showFatal(err && err.message ? err.message : String(err));
  });
}, 30));
