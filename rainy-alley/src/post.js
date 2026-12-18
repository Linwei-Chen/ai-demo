// 雨上がりの路地 — ポストプロセス（ボディカメラ風 HDR パイプライン）。
//
//   RenderPass → AutoExposurePass（縮小 RT の log2 ルーマ読み戻し）→ UnrealBloomPass
//   → 最終 ShaderPass（バレル歪み / 色収差 / ACES / スプリットトーン / ビネット /
//     フィルムグレイン / sRGB 出力 / ディザ）
//
// 前提: renderer.toneMapping = THREE.NoToneMapping, outputColorSpace = THREE.SRGBColorSpace。
// シーンはリニア HDR（HalfFloat）で描画され、最終パスが表示用 sRGB 値を直接書き出す。
// 依存: three と three/addons の postprocessing のみ。

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const clampNum = (v, a, b) => Math.min(Math.max(v, a), b);
const smoothstepNum = (a, b, x) => {
  const t = clampNum((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// 既定値。createPostPipeline(renderer, scene, camera, opts) の opts で上書き可能。
// opts.bloom = { strength, radius, threshold } でもブルームだけ上書きできる。
const DEFAULTS = {
  // --- オート露出 ---
  key: 0.19,              // 露出後の画面の対数平均輝度の目標（0.16〜0.22 目安）
  minExposure: 0.45,
  maxExposure: 2.4,
  exposureBias: 1.0,      // 露出の倍率バイアス（1.0 無補正 / 1.2 で +20%）
  initialExposure: 1.0,
  autoExposure: true,
  aeWidth: 32,            // ルーマ縮小 RT の幅
  aeHeight: 18,           // ルーマ縮小 RT の高さ
  sampleInterval: 0.12,   // 読み戻しの最短間隔 [秒]
  sampleFrames: 6,        // 読み戻しの最大フレーム間隔
  adaptFast: 2.6,         // 暗転（露出を上げる）ときの追従速度 [1/s] — 速い
  adaptSlow: 0.75,        // 明転（露出を下げる）ときの追従速度 [1/s] — ゆっくり
  logMin: -8.0,           // log2 ルーマのエンコード下限（2^-8）
  logMax: 8.0,            // log2 ルーマのエンコード上限（2^8）
  // --- ブルーム ---
  bloomStrength: 0.44,    // 0.35〜0.55
  bloomRadius: 0.62,      // 0.55〜0.75
  bloomThreshold: 1.0,    // 0.9〜1.1（露出前のリニア HDR 値に対する閾値）
  // --- 最終シェーダー ---
  grain: 0.034,           // 0.025〜0.045
  vignette: 0.24,         // 0.18〜0.3
  distortion: -0.045,     // バレル歪み k1（-0.03〜-0.06）
  distortZoom: 1.045,     // 歪み補正の UV 倍率（1.03〜1.06、黒縁防止）
  chromatic: 0.0018,      // 色収差（周辺での R/B のずれ、0.001〜0.003）
  saturation: 1.08,       // 1.05〜1.12
  contrast: 1.055,        // 1.03〜1.08
  lift: [0.004, 0.007, 0.018],   // 影の寒色リフト（青紫）
  gain: [1.05, 1.005, 0.92],     // ハイライトの暖色ゲイン（オレンジ寄り）
  halation: 0.07,         // 簡易ハレーションの強さ（0 で無効）
  // --- HDR バッファ ---
  samples: 4,             // MSAA サンプル数（0 で無効、マシン上限でクランプ）
};

const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// ---------- オート露出: 輝度ダウンサンプル（log2 ルーマを 0..1 にエンコード）----------
const AE_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uAeTexel;   // 縮小 RT 1px 分の UV 幅
uniform float uLogMin;
uniform float uLogMax;
varying vec2 vUv;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

void main() {
  // 1 セル内を 4x4 タップで平均し、log2 ルーマ（中央値寄りでハイライトに強い）を 0..1 に量子化
  float sum = 0.0;
  for (int y = 0; y < 4; y++) {
    for (int x = 0; x < 4; x++) {
      vec2 o = (vec2(float(x), float(y)) + 0.5) * 0.25 - 0.5;
      vec2 uv = clamp(vUv + o * uAeTexel, vec2(0.0005), vec2(0.9995));
      vec3 c = max(texture2D(tDiffuse, uv).rgb, vec3(0.0));
      sum += log2(max(dot(c, LUMA), 1e-5));
    }
  }
  float logL = sum * 0.0625;
  float e = clamp((logL - uLogMin) / (uLogMax - uLogMin), 0.0, 1.0);
  gl_FragColor = vec4(e, e, e, 1.0);
}
`;

// ---------- 最終シェーダー ----------
const FINAL_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uTime;
uniform float uExposure;
uniform vec2 uResolution;
uniform float uGrain;
uniform float uVignette;
uniform float uDistortion;
uniform float uDistortZoom;
uniform float uChromatic;
uniform float uSaturation;
uniform float uContrast;
uniform vec3 uLift;
uniform vec3 uGain;
uniform float uHalation;

varying vec2 vUv;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

// 画面外をサンプルしないよう、境界付近の座標を滑らかに [0, limit] へ圧縮する。
// （knee 以下は恒等、limit で飽和。黒縁や端の引き伸ばしを防ぐ）
float softClipCoord(float x, float knee, float limit) {
  float a = abs(x);
  if (a <= knee) return x;
  float span = limit - knee;
  return sign(x) * min(knee + span * tanh((a - knee) / span), limit);
}

vec3 linearToSRGB(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

// Stephen Hill の ACES フィット（three の ACESFilmicToneMapping と同じ 0.6 スケール）
vec3 acesFilmic(vec3 color) {
  const mat3 acesInput = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 acesOutput = mat3(
    vec3(1.60475, -0.10208, -0.00327),
    vec3(-0.53108, 1.10813, -0.07276),
    vec3(-0.07367, -0.00605, 1.07602)
  );
  color = acesInput * (color / 0.6);
  color = RRTAndODTFit(color);
  color = acesOutput * color;
  return clamp(color, 0.0, 1.0);
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 center = vUv - 0.5;

  // ===== 1. バレル歪み（広角アクションカム風） + 動径方向の色収差 =====
  // アスペクト補正した動径座標（画隅で r2 = 1）
  vec2 ca = vec2(center.x * aspect, center.y) * 2.0;
  float cornerR2 = aspect * aspect + 1.0;
  float r2 = dot(ca, ca) / cornerR2;

  float k1 = uDistortion;
  // k1 < 0 で樽型。周辺が黒く切れないよう zoom で補正し、境界は滑らかに内側へ収める
  float f = max(1.0 + k1 * r2, 0.3) * uDistortZoom;
  vec2 n = ca * f;
  n = vec2(
    softClipCoord(n.x / aspect, 0.94, 0.994),
    softClipCoord(n.y, 0.94, 0.994)
  );
  vec2 uvBase = clamp(0.5 + 0.5 * n, 0.0, 1.0);

  // 色収差: 周辺ほど大きく R を外側（画像は内側）・B を内側へずらす
  vec2 radial = uvBase - 0.5;
  vec2 caOff = radial * (uChromatic * 2.0 * (0.3 + 0.7 * r2));

  vec3 hdr;
  hdr.r = texture2D(tDiffuse, clamp(uvBase - caOff, 0.0, 1.0)).r;
  hdr.g = texture2D(tDiffuse, uvBase).g;
  hdr.b = texture2D(tDiffuse, clamp(uvBase + caOff, 0.0, 1.0)).b;
  hdr = max(hdr, 0.0) * uExposure;

  // ===== 簡易ハレーション: 明部が赤橙に滲む =====
  if (uHalation > 0.0001) {
    vec3 halo = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      float fi = float(i) + 0.5;
      float ang = fi * 2.39996323;              // 黄金角のボーゲル円盤
      float rad = sqrt(fi * 0.125) * 0.014;     // UV 高さ基準
      vec2 off = vec2(cos(ang), sin(ang)) * rad;
      vec2 huv = clamp(uvBase + vec2(off.x / aspect, off.y), 0.0, 1.0);
      vec3 hc = max(texture2D(tDiffuse, huv).rgb, 0.0) * uExposure;
      halo += hc * smoothstep(0.75, 1.6, dot(hc, LUMA));
    }
    hdr += halo * (uHalation * 0.125) * vec3(1.0, 0.42, 0.2);
  }

  // ===== 2. 露出乗算済み → ACES フィルミックトーンマップ =====
  vec3 col = acesFilmic(hdr);

  // ===== 3. 色グレード: 寒色の影 + 暖色のハイライト、コントラスト、彩度 =====
  float l = dot(col, LUMA);
  float shadowMask = 1.0 - smoothstep(0.0, 0.42, l);
  float highMask = smoothstep(0.28, 0.90, l);
  col += uLift * shadowMask;                      // 青紫リフト
  col *= mix(vec3(1.0), uGain, highMask);         // オレンジ寄りゲイン
  col = (col - 0.18) * uContrast + 0.18;          // リニア 0.18 基準のコントラスト
  col = max(col, 0.0);
  float l2 = dot(col, LUMA);
  col = mix(vec3(l2), col, uSaturation);
  col = clamp(col, 0.0, 1.0);

  // ===== 4. ビネット（楕円形・周辺減光） =====
  vec2 vc = center * 2.0;
  float vig = 1.0 - uVignette * smoothstep(0.5, 1.5, length(vc));
  col *= vig;

  // ===== 7. リニア → sRGB =====
  col = linearToSRGB(col);

  // ===== 5. フィルムグレイン（表示空間で付与） =====
  // ピクセル座標ベース。解像度が上がっても粒の見た目サイズが揃うよう 900p 基準でスケール
  float grainScale = max(uResolution.y / 900.0, 1.0);
  vec2 gp = floor(vUv * uResolution / grainScale);
  float gt = floor(uTime * 30.0);                 // 30Hz で粒を更新
  float gw = mix(1.25, 0.7, smoothstep(0.0, 0.75, dot(col, LUMA))); // 暗部にやや強く
  float gLum = hash13(vec3(gp, gt)) + hash13(vec3(gp + 19.19, gt + 7.0)) - 1.0;
  vec3 gCol = vec3(
    hash13(vec3(gp + 3.7, gt + 1.3)),
    hash13(vec3(gp + 11.3, gt + 4.7)),
    hash13(vec3(gp + 27.1, gt + 9.1))
  ) - 0.5;
  col += gLum * (uGrain * gw) + gCol * (uGrain * 0.3 * gw);

  // ===== 8. バンディング防止ディザ（±0.5/255） =====
  float dither = hash13(vec3(gl_FragCoord.xy, floor(uTime * 60.0) + 31.0)) - 0.5;
  col += dither / 255.0;

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

// ============================================================================
// AutoExposurePass: 縮小 RT に log2 ルーマを書き出し、低頻度で読み戻して露出を追従。
// needsSwap = false（readBuffer の HDR 画はそのまま次へ渡す）。
// ============================================================================
class AutoExposurePass extends Pass {
  constructor(p) {
    super();
    this.needsSwap = false;
    this.renderToScreen = false;
    this.enabled = true;

    this.width = p.width;
    this.height = p.height;

    this.exposureUniform = p.uniforms.uExposure;

    this.key = p.key;
    this.minExposure = p.minExposure;
    this.maxExposure = p.maxExposure;
    this.bias = p.bias;
    this.eps = 1e-4;
    this.sampleInterval = p.sampleInterval;
    this.sampleFrames = p.sampleFrames;
    this.adaptFast = p.adaptFast;
    this.adaptSlow = p.adaptSlow;
    this.autoExposure = p.autoExposure;

    this.exposure = clampNum(p.initialExposure, 0.05, 8.0);
    this.targetExposure = this.exposure;
    this.avgLum = 0.18;
    this.exposureUniform.value = this.exposure;

    this._sinceSample = Infinity;
    this._framesSinceSample = 0;
    this._hasSample = false;
    this._firstApply = true;
    this._frozenExposure = this.exposure;
    this._frozenBias = this.bias;

    // ルーマ縮小 RT（RGBA8・32x18 程度の固定小サイズ）
    this.renderTarget = new THREE.WebGLRenderTarget(this.width, this.height, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.renderTarget.texture.name = 'AutoExposure.luma';
    this.renderTarget.texture.generateMipmaps = false;

    this.uniforms = {
      tDiffuse: { value: null },
      uAeTexel: { value: new THREE.Vector2(1 / this.width, 1 / this.height) },
      uLogMin: { value: p.logMin },
      uLogMax: { value: p.logMax },
    };

    this.material = new THREE.ShaderMaterial({
      name: 'AutoExposureLumaShader',
      uniforms: this.uniforms,
      vertexShader: FS_VERT,
      fragmentShader: AE_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);

    this.buffer = new Uint8Array(this.width * this.height * 4);

    // 中央重点の重み（楕円、中心 1.0 → 隅 0.35、合計 1 に正規化）
    this.weights = new Float32Array(this.width * this.height);
    let wsum = 0;
    for (let j = 0; j < this.height; j++) {
      const dy = ((j + 0.5) / this.height) * 2 - 1;
      for (let i = 0; i < this.width; i++) {
        const dx = ((i + 0.5) / this.width) * 2 - 1;
        const r = Math.sqrt(dx * dx + dy * dy) / Math.SQRT2;
        const w = 1 - 0.65 * smoothstepNum(0.25, 1.0, r);
        this.weights[j * this.width + i] = w;
        wsum += w;
      }
    }
    for (let i = 0; i < this.weights.length; i++) this.weights[i] /= wsum;
  }

  setAutoExposure(enabled) {
    const next = !!enabled;
    if (next === this.autoExposure) return;
    if (!next) {
      // 手動へ: 現在の露出を凍結し、以後は bias の比だけ掛ける
      this._frozenExposure = this.exposure;
      this._frozenBias = this.bias;
    } else {
      // 自動へ戻す: 次フレームで即再測定
      this._sinceSample = this.sampleInterval;
      this._framesSinceSample = this.sampleFrames;
    }
    this.autoExposure = next;
  }

  setExposureBias(v) {
    if (Number.isFinite(v) && v > 0) this.bias = v;
  }

  getExposure() {
    return this.exposureUniform.value;
  }

  // 小 RT は固定サイズなのでリサイズ不要
  setSize() {}

  // ルーマ RT へ書き出して読み戻し、中央重点の対数平均から目標露出を求める
  _measure(renderer, readBuffer) {
    const prevTarget = renderer.getRenderTarget();
    this.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderTarget);
    this.fsQuad.render(renderer);
    renderer.readRenderTargetPixels(this.renderTarget, 0, 0, this.width, this.height, this.buffer);
    renderer.setRenderTarget(prevTarget);

    const logMin = this.uniforms.uLogMin.value;
    const span = this.uniforms.uLogMax.value - logMin;
    const buf = this.buffer;
    const weights = this.weights;
    const n = this.width * this.height;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const logL = logMin + (buf[i * 4] / 255) * span;
      sum += logL * weights[i];
    }
    const avgLum = Math.pow(2, sum);
    const target = clampNum(
      (this.key / Math.max(avgLum, this.eps)) * this.bias,
      this.minExposure,
      this.maxExposure
    );

    this.avgLum = avgLum;
    this.targetExposure = target;
    this._hasSample = true;

    // 初回は計測結果へ合わせ、初回フレームから破綻させない（真っ暗な初期フレームは無視）
    if (this._firstApply && avgLum > 0.004) {
      this.exposure = target;
      this._firstApply = false;
    }
  }

  render(renderer, writeBuffer, readBuffer, deltaTime) {
    const dt = clampNum(Number.isFinite(deltaTime) ? deltaTime : 1 / 60, 0, 0.1);

    if (this.autoExposure) {
      this._sinceSample += dt;
      this._framesSinceSample++;
      if (!this._hasSample || this._sinceSample >= this.sampleInterval || this._framesSinceSample >= this.sampleFrames) {
        this._sinceSample = 0;
        this._framesSinceSample = 0;
        this._measure(renderer, readBuffer);
      }

      if (this._hasSample) {
        const target = this.targetExposure;
        const cur = this.exposure;
        // 時間適応の指数補間: 暗転（露出を上げる）は速く、明転（下げる）はゆっくり
        const speed = target > cur ? this.adaptFast : this.adaptSlow;
        this.exposure = cur + (target - cur) * (1 - Math.exp(-dt * speed));
        this.exposure = clampNum(this.exposure, this.minExposure, this.maxExposure);
      }
    } else {
      // 手動露出: 凍結値に bias の変化分だけ掛ける
      this.exposure = clampNum(
        this._frozenExposure * (this.bias / Math.max(this._frozenBias, 1e-4)),
        0.05,
        8.0
      );
    }

    this.exposureUniform.value = this.exposure;
  }

  dispose() {
    this.renderTarget.dispose();
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

// ============================================================================
// createPostPipeline
// ============================================================================
export function createPostPipeline(renderer, scene, camera, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const bloomOpts = {
    strength: o.bloomStrength,
    radius: o.bloomRadius,
    threshold: o.bloomThreshold,
    ...(opts.bloom || {}),
  };

  const _bufSize = new THREE.Vector2();
  const _cssSize = new THREE.Vector2();

  renderer.getSize(_cssSize);
  let cssW = Math.max(1, Math.round(_cssSize.x));
  let cssH = Math.max(1, Math.round(_cssSize.y));
  let pixelRatio = clampNum(
    Number.isFinite(opts.pixelRatio) ? opts.pixelRatio : renderer.getPixelRatio(),
    0.25,
    3
  );

  // --- HDR バッファ（HalfFloat + MSAA 可能なら samples=4）---
  const maxSamples = renderer.capabilities?.maxSamples ?? 0;
  const samples = Math.max(0, Math.min(o.samples | 0, maxSamples));

  const hdrTarget = new THREE.WebGLRenderTarget(cssW, cssH, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    samples,
  });
  hdrTarget.texture.name = 'Post.hdr';
  hdrTarget.texture.generateMipmaps = false;

  const composer = new EffectComposer(renderer, hdrTarget);

  // --- 最終シェーダー（OutputPass は使わず、sRGB を直接書き出す）---
  const finalShader = {
    name: 'RainAlleyFinalShader',
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      uExposure: { value: o.initialExposure },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uGrain: { value: o.grain },
      uVignette: { value: o.vignette },
      uDistortion: { value: o.distortion },
      uDistortZoom: { value: o.distortZoom },
      uChromatic: { value: o.chromatic },
      uSaturation: { value: o.saturation },
      uContrast: { value: o.contrast },
      uLift: { value: new THREE.Vector3(o.lift[0], o.lift[1], o.lift[2]) },
      uGain: { value: new THREE.Vector3(o.gain[0], o.gain[1], o.gain[2]) },
      uHalation: { value: o.halation },
    },
    vertexShader: FS_VERT,
    fragmentShader: FINAL_FRAG,
  };

  const finalPass = new ShaderPass(finalShader);
  finalPass.renderToScreen = true;
  finalPass.material.depthTest = false;
  finalPass.material.depthWrite = false;
  const uniforms = finalPass.uniforms;

  // --- パス群 ---
  const renderPass = new RenderPass(scene, camera);
  renderPass.needsSwap = false;

  const autoExposurePass = new AutoExposurePass({
    uniforms,
    width: Math.max(4, o.aeWidth | 0),
    height: Math.max(4, o.aeHeight | 0),
    key: o.key,
    minExposure: o.minExposure,
    maxExposure: o.maxExposure,
    bias: o.exposureBias,
    autoExposure: o.autoExposure !== false,
    sampleInterval: Math.max(0.02, o.sampleInterval),
    sampleFrames: Math.max(1, o.sampleFrames | 0),
    adaptFast: Math.max(0.05, o.adaptFast),
    adaptSlow: Math.max(0.05, o.adaptSlow),
    initialExposure: o.initialExposure,
    logMin: o.logMin,
    logMax: o.logMax,
  });

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(1, cssW), Math.max(1, cssH)),
    bloomOpts.strength,
    bloomOpts.radius,
    bloomOpts.threshold
  );
  bloomPass.needsSwap = false;
  bloomPass.renderToScreen = false;

  // --- サイズ管理（composer の論理サイズは CSS px、実バッファは CSS × pixelRatio）---
  let bufW = cssW;
  let bufH = cssH;

  function applySize(width, height, pr) {
    cssW = Math.max(1, Math.round(width));
    cssH = Math.max(1, Math.round(height));
    pixelRatio = clampNum(Number.isFinite(pr) ? pr : 1, 0.25, 3);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(cssW, cssH);
    bufW = Math.max(1, Math.floor(cssW * pixelRatio));
    bufH = Math.max(1, Math.floor(cssH * pixelRatio));
    uniforms.uResolution.value.set(bufW, bufH);
  }

  applySize(cssW, cssH, pixelRatio);

  composer.addPass(renderPass);
  composer.addPass(autoExposurePass);
  composer.addPass(bloomPass);
  composer.addPass(finalPass);

  // renderer の drawingBuffer を記録（変化したら render() 内で自動追従）
  renderer.getDrawingBufferSize(_bufSize);
  let lastRendererW = _bufSize.x;
  let lastRendererH = _bufSize.y;

  function followRendererSize() {
    renderer.getDrawingBufferSize(_bufSize);
    const w = _bufSize.x;
    const h = _bufSize.y;
    if (w === lastRendererW && h === lastRendererH) return;
    // renderer 側の drawingBuffer が変わった（リサイズ / setPixelRatio）→ 追従
    renderer.getSize(_cssSize);
    applySize(_cssSize.x, _cssSize.y, renderer.getPixelRatio());
    lastRendererW = w;
    lastRendererH = h;
  }

  let elapsed = 0;

  function render(dt) {
    const d = Number.isFinite(dt) ? clampNum(dt, 0, 0.25) : 1 / 60;
    followRendererSize();
    elapsed += d;
    uniforms.uTime.value = elapsed;
    composer.render(d);
  }

  function setSize(width, height) {
    applySize(width, height, pixelRatio);
  }

  function setPixelRatio(pr) {
    if (!Number.isFinite(pr) || pr <= 0) return;
    applySize(cssW, cssH, pr);
  }

  function setBloom(partial = {}) {
    if (!partial || typeof partial !== 'object') return;
    if (Number.isFinite(partial.strength)) bloomPass.strength = Math.max(0, partial.strength);
    if (Number.isFinite(partial.radius)) bloomPass.radius = clampNum(partial.radius, 0, 1);
    if (Number.isFinite(partial.threshold)) bloomPass.threshold = Math.max(0, partial.threshold);
  }

  function setExposureBias(v) {
    autoExposurePass.setExposureBias(v);
  }

  function setAutoExposure(enabled) {
    autoExposurePass.setAutoExposure(enabled);
  }

  function getExposure() {
    return autoExposurePass.getExposure();
  }

  function dispose() {
    renderPass.dispose?.();
    autoExposurePass.dispose();
    bloomPass.dispose();
    finalPass.dispose();
    composer.dispose();
  }

  return {
    composer,
    render,
    setSize,
    setPixelRatio,
    setBloom,
    setExposureBias,
    setAutoExposure,
    getExposure,
    uniforms,
    bloomPass,
    finalPass,
    autoExposurePass,
    renderPass,
    dispose,
  };
}
