// src/sky.js
// 雨上がりのマジックアワー用 プロシージャル HDR 空・入道雲・高層雲・PMREM 環境マップ。
// 依存は three と ./config.js のみ。出力はトーンマップ前のリニア HDR（toneMapped:false / fog:false）。
//
// 構成:
//   1) skyBase      : 仰角×太陽方位のグラデーション
//                     太陽側: 地平の金橙→オレンジ→コーラルピンク→ローズ→紫→コバルト→深い藍（天頂）
//                     反対側: 地球影の青灰→ビーナスベルトのピンク→紫→コバルト→深い藍
//   2) sunGlow      : HDR 太陽ディスク（控えめ: 二十〜三十）＋大気コロナ＋地平グロー
//   3) cirrusLayer  : 高層（高度 9.2km 平面）の筋雲。透視で地平へ収束。太陽側はコーラル〜金、影は青紫
//   4) cumulusLayer : 前方〜左右の入道雲（塔を 3 本）＋周囲の積雲＋中景のちぎれ雲＋天頂付近の高積雲。
//                     3D 密度場をレイマーチ（楕円体の外形 × FBM 侵食 × ドメインワープ）、
//                     太陽方向の大局自己影（外形）＋細部自己影（密度 1 サンプル）、
//                     楕円体の疑似法線による向きシェーディング、前方散乱の位相関数、
//                     高さ・向き別の空放射（雲底=暖色、上部=青紫）、雲底の地平グロー、薄縁の金透過、大気パース
//   5) PMREM        : 一時シーン（空ドーム＋地面半球）から fromScene で環境マップ生成。
//                     環境用マテリアルは冷たい青紫の拡散光が強めに出るようクール寄りに調整。
//
// 色の校正: 色定数は ACES トーンマップ（露出 1.0）後に狙った sRGB になるよう逆算したリニア値。
//           例: 太陽側の地平 (1.95,0.46,0.16) → ACES 後 #ffd0a0 前後。
import * as THREE from 'three';
import { SUN_DIR } from './config.js';

// ---------------------------------------------------------------------------
// シェーダー
// ---------------------------------------------------------------------------

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  // カメラからドーム上の点への視線ベクトル（ドームがカメラ XZ に追従しても常に正しい向き）
  vDir = wp.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3  uSunDir;      // 正規化済み（前方やや左・低い）
uniform int   uCloudSteps;  // 積乱雲のレイマーチ段数
uniform int   uLightSteps;  // 太陽方向サンプル数（1 or 2）
uniform float uSunPower;    // 太陽ディスクの HDR 強度（控えめ）
uniform float uEnvMode;     // 0: 表示用 / 1: PMREM 用（クール寄り）

varying vec3 vDir;

// ---------- 雲の形状定数（km 単位） ----------
const float CLOUD_BASE   = 1.05;  // 雲底高度（LCL）
const float CLOUD_TOP    = 10.4;  // 雲頂の上限（入道雲の塔の頂上）
const float CLOUD_MAX_T  = 38.0;  // これより遠い雲は霞に溶かす
const float CLOUD_SIGMA  = 0.45;  // 密度 1 あたりの消衰係数 /km
const int   MAX_STEPS    = 28;

// ---------- ハッシュ & バリューノイズ ----------
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = mix(hash13(i),                        hash13(i + vec3(1.0, 0.0, 0.0)), u.x);
  float b = mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), u.x);
  float c = mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), u.x);
  float d = mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z);
}

float fbm2(vec3 p) {
  float s = 0.5 * vnoise(p);
  p = p.yzx * 2.03 + vec3(13.1, 7.7, 4.3);
  s += 0.25 * vnoise(p);
  return s / 0.75;
}

float fbm3(vec3 p) {
  // レイマーチの 1 ステップより細かい揺らぎは粒状ノイズになるため、
  // 密度は大きめの 2 octave（大枠はドメインワープが作る）に抑える
  float s = 0.70 * vnoise(p);
  p = p.yzx * 2.03 + vec3(13.1, 7.7, 4.3);
  s += 0.30 * vnoise(p);
  return s;
}

// ---------- 空のベースグラデーション ----------
vec3 skyBase(vec3 dir) {
  float hp = max(dir.y, 0.0);
  vec2 dxz = dir.xz;
  float dl = length(dxz);
  dxz = dl > 1e-5 ? dxz / dl : vec2(0.0, -1.0);
  vec2 sxz = normalize(uSunDir.xz);
  float az = dot(dxz, sxz); // 1: 太陽方位 / -1: 正反対

  // 太陽側ランプ（ACES 後: 金橙→オレンジ→コーラル→ローズ→紫→コバルト→深い藍）
  vec3 c = mix(vec3(1.95, 0.460, 0.160), vec3(1.60, 0.250, 0.080), smoothstep(0.000, 0.044, hp));
  c = mix(c, vec3(1.16, 0.130, 0.160), smoothstep(0.038, 0.100, hp));
  c = mix(c, vec3(0.500, 0.115, 0.235), smoothstep(0.090, 0.195, hp));
  c = mix(c, vec3(0.220, 0.088, 0.270), smoothstep(0.175, 0.300, hp));
  c = mix(c, vec3(0.085, 0.072, 0.240), smoothstep(0.280, 0.440, hp));
  c = mix(c, vec3(0.035, 0.048, 0.165), smoothstep(0.420, 0.620, hp));
  c = mix(c, vec3(0.020, 0.032, 0.114), smoothstep(0.600, 0.830, hp));
  c = mix(c, vec3(0.014, 0.025, 0.092), smoothstep(0.820, 1.000, hp));

  // 反対側ランプ（地球影の青灰→ビーナスベルト→紫→コバルト→深い藍）
  vec3 a = mix(vec3(0.040, 0.045, 0.100), vec3(0.60, 0.180, 0.255), smoothstep(0.000, 0.050, hp));
  a = mix(a, vec3(0.25, 0.110, 0.260), smoothstep(0.065, 0.170, hp));
  a = mix(a, vec3(0.085, 0.070, 0.235), smoothstep(0.160, 0.310, hp));
  a = mix(a, vec3(0.045, 0.055, 0.190), smoothstep(0.290, 0.460, hp));
  a = mix(a, vec3(0.028, 0.042, 0.150), smoothstep(0.440, 0.640, hp));
  a = mix(a, vec3(0.018, 0.030, 0.110), smoothstep(0.620, 0.840, hp));
  a = mix(a, vec3(0.014, 0.025, 0.092), smoothstep(0.820, 1.000, hp));

  float w = smoothstep(-0.82, 0.62, az);
  vec3 col = mix(a, c, w);

  // 地平に沿った広い暖色グロー（太陽側）
  float s = max(az, 0.0);
  col += vec3(0.24, 0.080, 0.020) * pow(s, 2.0) * exp(-hp * 11.0);
  // 太陽直下の強い金橙グロー
  col += vec3(0.85, 0.34, 0.07) * pow(s, 10.0) * exp(-hp * 26.0);
  // 反対側の地平はわずかに冷たい青み
  col += vec3(0.018, 0.026, 0.055) * pow(max(-az, 0.0), 2.0) * exp(-hp * 7.0);

  // 地平より下は暗い地面の照り返し色に落とす（PMREM の下半球・地面の隙間用）
  if (dir.y < 0.0) {
    float g = smoothstep(0.0, -0.075, dir.y);
    col = mix(col, vec3(0.030, 0.030, 0.046), g);
  }
  return col;
}

// ---------- 太陽ディスク＋コロナ（HDR・控えめ） ----------
vec3 sunGlow(vec3 dir) {
  float ang = acos(clamp(dot(dir, uSunDir), -1.0, 1.0));
  vec3 sc = vec3(1.0, 0.72, 0.40);
  // 大気コロナ（芯は強め、広い暈は弱く）
  float corona = exp(-ang * 30.0) * 0.90 + exp(-ang * 9.0) * 0.24 + exp(-ang * 2.6) * 0.06;
  float r = 0.0105; // 見かけの半径 (rad) ≈ 0.60°（実物よりやや大きめ）
  float disc = 1.0 - smoothstep(r * 0.78, r, ang);
  float limb = 0.70 + 0.30 * sqrt(max(1.0 - (ang / r) * (ang / r), 0.0));
  return sc * (disc * limb * uSunPower + corona);
}

// ---------- 高層の巻雲／層雲の筋 ----------
vec4 cirrusLayer(vec3 dir) {
  float hp = dir.y;
  if (hp < 0.024) return vec4(0.0, 0.0, 0.0, 0.0);

  // 高度 9.2km の仮想平面へレイを交差（透視で地平へ収束する）
  vec2 p = dir.xz * (9.2 / hp); // km
  float dist = length(p);
  float farFade = 1.0 - smoothstep(46.0, 92.0, dist);
  if (farFade <= 0.001 || dist < 1.0) return vec4(0.0, 0.0, 0.0, 0.0);

  // 筋の向きへ回転してから、流れ方向に長く伸ばす
  const float CA = 0.82;
  const float SA = 0.57;
  vec2 q = vec2(CA * p.x - SA * p.y, SA * p.x + CA * p.y);
  vec2 uv = vec2(q.x / 15.0, q.y / 4.6);
  uv -= vec2(uTime * 0.0035, uTime * 0.0015);

  // ドメインワープでうねりと渦を作る（羽根状に広がる）
  float w1 = vnoise(vec3(uv * 0.55 + vec2(11.3, 4.1), 2.0));
  float w2 = vnoise(vec3(uv * 0.55 + vec2(3.7, 9.9), 7.0));
  vec2 wuv = uv + (vec2(w1, w2) - 0.5) * 1.15;

  // 流れ方向にやや長い FBM → 柔らかい筋雲
  vec2 fuv = vec2(wuv.x * 1.00, wuv.y * 1.85);
  float n = fbm2(vec3(fuv, 3.5 - uTime * 0.002));
  n = (n - 0.5) * 1.15 + 0.5;
  float d = smoothstep(0.42, 0.78, n);
  // 帯状の分布（一面に広がらず、筋の集まる帯と隙間を作る）
  float band = smoothstep(0.40, 0.72, vnoise(vec3(uv * 0.32 + vec2(2.3, 6.1), 5.0)));
  d *= band * (0.65 + 0.55 * n);

  float alpha = clamp(d * 0.75, 0.0, 0.46) * smoothstep(0.024, 0.075, hp) * farFade;
  // 天頂付近は薄く（深い青空を見せる）
  alpha *= 1.0 - smoothstep(0.60, 0.95, hp) * 0.50;

  // 色: 太陽側はローズ〜コーラル、反対側は青紫
  vec2 dxz = normalize(dir.xz);
  float az = dot(dxz, normalize(uSunDir.xz));
  float side = smoothstep(-0.90, 0.90, az);
  vec3 col = mix(vec3(0.070, 0.066, 0.180), vec3(0.66, 0.155, 0.215), side);
  // 高い所は紫紺に寄せる
  col = mix(col, vec3(0.055, 0.060, 0.185), smoothstep(0.18, 0.72, hp) * 0.75);
  // 太陽に近い薄雲は金〜黄橙に透ける
  float sd = max(dot(dir, uSunDir), 0.0);
  col += vec3(1.35, 0.62, 0.20) * pow(sd, 8.0) * 0.52;
  // 地平に近い巻雲は地平の霞色に溶かす
  vec3 hz = skyBase(normalize(vec3(dir.x, 0.045, dir.z)));
  col = mix(col, hz, smoothstep(0.20, 0.035, hp) * 0.50);

  return vec4(col, alpha);
}

// ---------- 入道雲＋積雲のボリューム ----------
// 楕円体ブロブの和で雲の外形を作る。単位は km、原点はワールド（ワールド座標）。
// 前方 (−Z) の太陽方位 ±60° の範囲に、塔を 3 本（中央やや右/左/右）と周囲の積雲を配置。
const int NB = 23;
// (cx, cz, rx, rz)
const vec4 BXZ[23] = vec4[23](
  // --- 入道雲 A（主役の塔: 前方やや右、az 約 +5°、頂上は仰角 40° 超） ---
  vec4( 1.2, -10.6, 3.4, 3.0),  // 0 土台（広い）
  vec4(-1.2, -10.2, 2.4, 2.3),  // 1 左への張り出し
  vec4( 0.9, -11.2, 2.3, 2.1),  // 2 中段
  vec4( 1.5, -11.4, 2.1, 1.9),  // 3 上部（塔の頂上）
  vec4( 2.6, -11.0, 6.6, 4.0),  // 4 かなとこ雲（頂部で横に広がる）
  vec4(-2.8, -12.0, 3.2, 2.6),  // 5 かなとこの左側
  // --- 入道雲 B（左: 太陽の左上、az 約 −52°） ---
  vec4(-9.4,  -7.6, 2.9, 2.7),  // 6
  vec4(-10.2, -8.2, 2.2, 2.0),  // 7
  vec4(-11.2, -8.0, 3.4, 2.6),  // 8
  // --- 入道雲 C（右: az 約 +38°） ---
  vec4( 8.4, -11.2, 3.0, 2.8),  // 9
  vec4( 9.0, -11.8, 2.2, 2.0),  // 10
  vec4(10.0, -11.6, 3.4, 2.6),  // 11
  // --- 手前・周囲の積雲（塔の手前に重なり奥行きを作る） ---
  vec4(-3.4,  -7.2, 2.2, 1.9),  // 12 太陽の下（雲底のすぐ上）
  vec4( 4.9,  -6.8, 2.1, 1.8),  // 13 手前右
  vec4(-6.2,  -7.8, 2.0, 1.8),  // 14 手前左
  vec4( 5.6, -10.2, 2.4, 2.1),  // 15 A と C の間を埋める
  // --- 遠景の積雲（地平に溶ける帯） ---
  vec4(-18.0, -22.0, 5.5, 4.0), // 16
  vec4( -6.2, -26.0, 4.5, 3.5), // 17
  vec4( 21.0, -13.0, 4.5, 3.5), // 18
  // --- 見上げた空用の高積雲（仰角 40〜75°） ---
  vec4(-4.8,  -5.2, 2.4, 2.0),  // 19
  vec4(-1.0,  -2.6, 2.2, 2.0),  // 20
  // --- 振り返った側（反対側の空・PMREM 用） ---
  vec4( 4.0,  14.0, 5.0, 3.8),  // 21
  vec4(-8.0,  15.0, 4.8, 3.6)   // 22
);
// (cy, ry)  top ≈ cy + ry
const vec2 BY[23] = vec2[23](
  vec2(2.15, 2.40), vec2(2.70, 2.10), vec2(4.50, 2.70), vec2(7.30, 2.50), vec2(8.30, 1.20), vec2(8.60, 1.00),
  vec2(2.10, 2.10), vec2(4.60, 2.30), vec2(7.30, 1.05),
  vec2(2.20, 2.20), vec2(4.80, 2.50), vec2(7.30, 0.90),
  vec2(1.85, 1.35), vec2(2.15, 1.50), vec2(2.35, 1.60), vec2(3.00, 2.40),
  vec2(1.90, 1.50), vec2(1.70, 1.30), vec2(2.00, 1.60),
  vec2(6.60, 1.20), vec2(7.60, 0.90),
  vec2(2.30, 2.10), vec2(2.10, 1.90)
);

// 雲の外形（0..1）。nrm に楕円体外形の外向き疑似法線を返す（大局シェーディング用）。
// bv は雲底の高さを揺らす低周波ノイズ（呼び出し側で共有）。
float cloudEnvelopeN(vec3 p, float bv, out vec3 nrm) {
  if (p.y < 0.85 || p.y > 10.6) { nrm = vec3(0.0, 1.0, 0.0); return 0.0; }
  float env = -1.0;
  vec3 g = vec3(0.0, 1.0, 0.0);
  for (int i = 0; i < NB; i++) {
    vec4 a = BXZ[i];
    vec2 b = BY[i];
    vec3 d = vec3((p.x - a.x) / a.z, (p.y - b.x) / b.y, (p.z - a.y) / a.w);
    float f = 1.0 - dot(d, d);
    if (f > env) {
      env = f;
      g = vec3(d.x / a.z, d.y / b.y, d.z / a.w); // 外向き法線（q/r）
    }
  }
  // 雲底は平らに切る（LCL）。低周波ノイズで底の高さを少し揺らす
  env *= smoothstep(0.93 + bv * 0.28, 1.44 + bv * 0.28, p.y);
  nrm = normalize(g + vec3(0.0, 1e-4, 0.0));
  return clamp(env, 0.0, 1.0);
}

// 太陽方向 2 サンプルの外形値（1 ループでまとめて計算し、ループ回数を減らす）
void cloudEnvelopePair(vec3 p1, vec3 p2, float bv, out float e1, out float e2) {
  float a1 = -1.0;
  float a2 = -1.0;
  for (int i = 0; i < NB; i++) {
    vec4 a = BXZ[i];
    vec2 b = BY[i];
    vec3 d1 = vec3((p1.x - a.x) / a.z, (p1.y - b.x) / b.y, (p1.z - a.y) / a.w);
    a1 = max(a1, 1.0 - dot(d1, d1));
    vec3 d2 = vec3((p2.x - a.x) / a.z, (p2.y - b.x) / b.y, (p2.z - a.y) / a.w);
    a2 = max(a2, 1.0 - dot(d2, d2));
  }
  float lo = 0.93 + bv * 0.28;
  float hi = 1.44 + bv * 0.28;
  e1 = clamp(a1 * smoothstep(lo, hi, p1.y), 0.0, 1.0);
  e2 = clamp(a2 * smoothstep(lo, hi, p2.y), 0.0, 1.0);
}

// 密度場: 外形（envelope）を FBM で侵食して積雲らしい塊を作る。
// detail=true で 3 octave、false（太陽方向サンプル）で 2 octave の軽量版。
float cloudDensityFromEnv(vec3 p, float env, bool detail) {
  vec3 q = p * 0.56 + vec3(uTime * 0.012, 0.0, uTime * 0.005);
  float n;
  if (detail) {
    // 低周波のドメインワープ（雲のうねり・渦）
    vec3 wq = q * 0.46;
    vec3 w = vec3(
      vnoise(wq + vec3(1.7, 9.2, 3.1)),
      vnoise(wq + vec3(8.3, 2.8, 5.4)),
      vnoise(wq + vec3(4.1, 6.6, 7.9))
    ) - 0.5;
    q += w * 1.15;
    n = fbm3(q);
  } else {
    // 影サンプル用の軽量版（ワープ省略・2 octave）
    n = fbm2(q);
  }
  // コントラストを上げて閾値処理しやすく
  n = clamp((n - 0.5) * 1.90 + 0.5, 0.0, 1.0);

  // 外形の縁（env 小）ほど大きいノイズの山だけが残る → ちぎれた縁
  float thr = (1.0 - env) * 0.88;
  return smoothstep(thr, thr + 0.32, n);
}

// 前方散乱（太陽を背にした雲の縁が明るく透ける）を含む位相関数
float cloudPhase(float c) {
  float f = clamp(c, 0.0, 1.0);
  return 0.62 + 1.00 * pow(f, 4.0) + 0.85 * pow(f, 16.0);
}

// レイと球の交差区間 [tn, tf]（交差しなければ false）
bool sphereRange(vec3 dir, vec3 c, float r, out float tn, out float tf) {
  float b = dot(c, dir);
  float d2 = dot(c, c) - b * b;
  float h2 = r * r - d2;
  if (h2 < 0.0) return false;
  float h = sqrt(h2);
  tn = b - h;
  tf = b + h;
  return tf > 0.0;
}

vec4 cumulusLayer(vec3 dir, vec3 hazeCol) {
  if (dir.y < 0.008) return vec4(0.0, 0.0, 0.0, 1.0);
  // 雲域のバウンディング球（前方の塔クラスタ＋反対側）で早期リジェクトし、
  // レイの進む区間 [t0, t1] を球の交差区間へ絞る（空の無駄なステップを削る）
  float nA, fA, nB, fB;
  bool hitA = sphereRange(dir, vec3(1.0, 5.5, -10.5), 27.0, nA, fA);
  bool hitB = sphereRange(dir, vec3(3.0, 2.5, 12.5), 13.0, nB, fB);
  if (!hitA && !hitB) return vec4(0.0, 0.0, 0.0, 1.0);
  float t0 = CLOUD_BASE / dir.y;
  float t1 = min(CLOUD_TOP / dir.y, CLOUD_MAX_T);
  if (hitA && hitB) { t0 = max(t0, min(nA, nB)); t1 = min(t1, max(fA, fB)); }
  else if (hitA)    { t0 = max(t0, nA); t1 = min(t1, fA); }
  else              { t0 = max(t0, nB); t1 = min(t1, fB); }
  if (t0 >= t1) return vec4(0.0, 0.0, 0.0, 1.0);

  int steps = uCloudSteps;
  float dt = (t1 - t0) / float(steps);
  // ピクセルごとのホワイトノイズで少しだけずらす（バンディング防止・粒状感を抑えるため振幅は控えめ）
  float dither = hash12(gl_FragCoord.xy);
  float t = t0 + dt * (0.5 + (dither - 0.5) * 0.65);

  vec3 sunDir = uSunDir;
  float cosSun = dot(dir, sunDir);
  float sunF = clamp(cosSun, 0.0, 1.0);
  float phase = cloudPhase(cosSun);

  // 雲の配色（ACES 後に狙う色から逆算したリニア HDR）
  // 直接光: 太陽側は黄金寄りのオレンジ、離れるとコーラル〜サーモンピンク
  vec3 sunCol  = mix(vec3(1.85, 0.235, 0.080), vec3(2.55, 0.36, 0.045), sunF * sunF);
  vec3 ambLow  = vec3(0.100, 0.038, 0.170); // 低高度の空放射: 紫マゼンタ（雲底）
  vec3 ambHigh = vec3(0.028, 0.030, 0.125); // 高高度: 青紫（影側）
  vec3 horizonLight = vec3(1.0, 0.36, 0.12); // 地平グロー（雲底・太陽側の暖色）

  vec3 acc = vec3(0.0);
  float trans = 1.0;

  for (int i = 0; i < MAX_STEPS; i++) {
    if (i >= steps) break;
    vec3 p = dir * t;
    // 雲底の高さ揺らぎ用の低周波ノイズ（本体と影サンプルで共有）
    float bv = vnoise(vec3(p.x * 0.33, 2.7, p.z * 0.33));
    vec3 nrm;
    float env0 = cloudEnvelopeN(p, bv, nrm);
    float dens = env0 > 0.015 ? cloudDensityFromEnv(p, env0, true) : 0.0;

    if (dens > 0.008) {
      // 太陽方向の自己影:
      //   macro  = 外形（楕円体）レベル → 大きな立体感
      //   detail = 1 サンプルの密度（軽量 2 octave）→ 細かい凸凹の影
      float e1, e2;
      cloudEnvelopePair(p + sunDir * 0.45, p + sunDir * 1.70, bv, e1, e2);
      float d1 = 0.0;
      if (uLightSteps > 1 && e1 > 0.015) d1 = cloudDensityFromEnv(p + sunDir * 0.45, e1, false);
      float macroTau = smoothstep(0.04, 0.72, e1) * 0.50 + smoothstep(0.04, 0.72, e2) * 0.92;
      float tau = macroTau * 1.15 + d1 * 0.12;
      // 疑似法線: 太陽側の面（左〜上）を明るく、カメラ側の逆光面を落とす
      float ndl = dot(nrm, sunDir);
      float litShape = smoothstep(0.00, 0.62, ndl);
      float sunT = clamp(exp(-tau * 1.75) * (0.22 + 1.85 * litShape), 0.0, 1.0);
      // 多重散乱ぶんの柔らかい持ち上げ（控えめ）
      float sunSoft = 0.040 * exp(-tau * 0.90) * (0.50 + 0.50 * litShape);

      float alt = clamp((p.y - CLOUD_BASE) / (CLOUD_TOP - CLOUD_BASE), 0.0, 1.0);
      float low = 1.0 - smoothstep(0.0, 0.50, alt);
      // 空放射: 雲底・下向き面は紫マゼンタ、上向き面は青紫（影側）
      float down = clamp(0.5 - 0.5 * nrm.y, 0.0, 1.0);
      vec3 amb = mix(ambHigh, ambLow, clamp(low * 0.85 + down * 0.40, 0.0, 1.0));
      amb *= (0.60 + 0.40 * dens) * (0.75 + 0.25 * smoothstep(-0.3, 0.5, ndl)) * (1.0 - 0.62 * sunT);

      // 地平グローによる雲底の暖色（下向き面・太陽側ほど強い）
      float nH = max(length(nrm.xz), 1e-4);
      float azDot = dot(nrm.xz / nH, normalize(sunDir.xz));
      float underL = clamp(0.65 - 0.60 * nrm.y, 0.0, 1.0) * clamp(0.45 + 0.55 * smoothstep(-0.6, 0.8, azDot), 0.0, 1.0);
      // 薄い縁を太陽光が透過して金色に光る
      float thin = 1.0 - smoothstep(0.03, 0.35, dens);
      // シルエットの縁（疑似法線が視線に直交）を太陽側だけ金〜オレンジに光らせる
      float rim = pow(clamp(1.0 - abs(dot(nrm, dir)), 0.0, 1.0), 4.5) * exp(-tau * 1.15);
      float rimSide = 0.28 + 0.72 * clamp(ndl * 0.85 + 0.38, 0.0, 1.0);

      vec3 col = sunCol * phase * (sunT + sunSoft) + amb
               + horizonLight * underL * low * 0.14 * exp(-tau * 0.5)
               + sunCol * pow(sunF, 2.0) * 0.24 * thin * exp(-tau * 0.4)
               + sunCol * phase * rim * rimSide * 1.45 * exp(-tau * 0.35);
      // powder: 薄い縁を少し落として立体感を出す
      col *= 0.86 + 0.14 * smoothstep(0.0, 0.55, dens);

      // 大気パース: 遠い雲は地平の霞色に溶ける
      float hz = 1.0 - exp(-t * 0.020);
      col = mix(col, hazeCol, hz * 0.30);

      float sigma = dens * CLOUD_SIGMA;
      float a = 1.0 - exp(-sigma * dt);
      acc += trans * a * col;
      trans *= 1.0 - a;
      if (trans < 0.02) break;
    }
    t += dt;
  }
  return vec4(acc, trans);
}

// ---------- メイン ----------
void main() {
  vec3 dir = normalize(vDir);

  // 1) 空のベース
  vec3 col = skyBase(dir);
  // 2) 太陽ディスク＋コロナ（HDR・控えめ）
  col += sunGlow(dir);
  // 3) 高層の巻雲（太陽ディスクの手前を薄く覆う）
  vec4 cir = cirrusLayer(dir);
  col = mix(col, cir.rgb, cir.a);
  // 4) 入道雲・積雲（ボリューム。背後を trans で減衰）
  vec3 hz = skyBase(normalize(vec3(dir.x, 0.05, dir.z))) * 0.80;
  vec4 cum = cumulusLayer(dir, hz);
  col = cum.rgb + cum.a * col;

  // 5) PMREM 用: 冷たい青紫の拡散光が強めに出るようクール寄りに
  if (uEnvMode > 0.5) {
    // 冷たい青紫の拡散光を強めに出す（PBR の拡散照明・鏡面反射用）
    col = col * vec3(1.18, 1.52, 2.00) + vec3(0.020, 0.040, 0.110);
  }

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

// PMREM 用の地面半球（濡れたアスファルトの照り返しを模した暗い下半球）
const GROUND_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vDir = wp.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const GROUND_FRAG = /* glsl */ `
uniform vec3 uSunDir;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float az = max(dot(normalize(d.xz), normalize(uSunDir.xz)), 0.0);
  float azBack = max(-dot(normalize(d.xz), normalize(uSunDir.xz)), 0.0);
  // 真下は暗いアスファルト、地平付近は空の照り返しで少し明るい
  vec3 base = vec3(0.026, 0.027, 0.044);
  float edge = exp(min(d.y, 0.0) * 5.0);
  vec3 col = base * (0.72 + 0.55 * edge);
  // 太陽側の地平に暖色の濡れ照り返し（控えめ）
  col += vec3(0.15, 0.065, 0.032) * pow(az, 2.5) * edge;
  // 反対側は冷たい青み
  col += vec3(0.035, 0.040, 0.080) * pow(azBack, 1.5) * edge;
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

// ---------------------------------------------------------------------------
// 公開 API
// ---------------------------------------------------------------------------

/**
 * プロシージャル HDR 空ドームと PMREM 環境マップを作る。
 * @param {THREE.Scene} scene 参照用（この中には add しない）
 * @param {THREE.WebGLRenderer} renderer
 * @param {object} [opts]
 * @param {number} [opts.quality=1] 0.3〜1.6。雲のレイマーチ段数に影響（1.0 → 14 段）
 * @param {number} [opts.cloudSteps] レイマーチ段数の明示指定（既定: round(14 * quality), 6〜18）
 * @param {number} [opts.lightSteps] 太陽方向サンプル数（既定 1。2 にすると細部の影が増えるがやや重い）
 * @param {number} [opts.radius=450] ドーム半径
 * @param {number} [opts.envSize=256] PMREM のキューブ解像度
 * @param {number} [opts.envSteps=6] PMREM 用の軽量シェーダーのレイマーチ段数
 * @param {number} [opts.sunPower=24] 太陽ディスクの HDR 強度（ブルームで白飛びしない程度）
 * @returns {{ mesh: THREE.Mesh, material: THREE.ShaderMaterial, sunDir: THREE.Vector3,
 *             envMap: THREE.Texture, sunColor: THREE.Color, update: Function, dispose: Function }}
 */
export function createSky(scene, renderer, opts = {}) {
  const quality = THREE.MathUtils.clamp(opts.quality ?? 1.0, 0.3, 1.6);
  const radius = opts.radius ?? 450;
  const envSize = opts.envSize ?? 256;
  const cloudSteps = opts.cloudSteps ?? Math.max(6, Math.min(18, Math.round(14 * quality)));
  const lightSteps = opts.lightSteps ?? 1;
  const envSteps = opts.envSteps ?? 6;
  const sunPower = opts.sunPower ?? 24;

  // 太陽方向（config の SUN_DIR を正規化）
  const sunDir = new THREE.Vector3(SUN_DIR[0], SUN_DIR[1], SUN_DIR[2]).normalize();

  // 太陽色: リニア作業空間の暖色（DirectionalLight.color にそのまま使える想定）
  // 推奨: intensity 2.5〜5.0（物理単位・露出はメインのオート露出に任せる）
  const sunColor = new THREE.Color().setRGB(1.0, 0.50, 0.24, THREE.LinearSRGBColorSpace);

  // メイン用と PMREM 軽量版でユニフォーム実体は別に持つ
  const makeUniforms = (steps, lSteps, envMode, sunPow) => ({
    uTime: { value: 0 },
    uSunDir: { value: sunDir },
    uCloudSteps: { value: steps },
    uLightSteps: { value: lSteps },
    uSunPower: { value: sunPow },
    uEnvMode: { value: envMode },
  });

  const material = new THREE.ShaderMaterial({
    name: 'SkyDomeHDR',
    uniforms: makeUniforms(cloudSteps, lightSteps, 0, sunPower),
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    transparent: false,
    fog: false,
    toneMapped: false,
  });

  // 低品質・クール寄り版（PMREM 生成専用）
  const envMaterial = new THREE.ShaderMaterial({
    name: 'SkyDomeHDR:Env',
    uniforms: makeUniforms(envSteps, 1, 1, sunPower * 0.8),
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    transparent: false,
    fog: false,
    toneMapped: false,
  });

  const geometry = new THREE.SphereGeometry(radius, 64, 40);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'skyDome';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.matrixAutoUpdate = true;

  // ---------- PMREM 環境マップ ----------
  const groundGeo = new THREE.SphereGeometry(radius * 0.98, 32, 24);
  const groundMat = new THREE.ShaderMaterial({
    name: 'SkyEnvGround',
    uniforms: { uSunDir: { value: sunDir } },
    vertexShader: GROUND_VERT,
    fragmentShader: GROUND_FRAG,
    side: THREE.BackSide,
    depthWrite: true,
    depthTest: true,
    transparent: false,
    fog: false,
    toneMapped: false,
  });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.frustumCulled = false;
  groundMesh.renderOrder = 0;

  const envSkyMesh = new THREE.Mesh(geometry, envMaterial);
  envSkyMesh.frustumCulled = false;
  envSkyMesh.renderOrder = -1000;

  const envScene = new THREE.Scene();
  envScene.add(envSkyMesh);
  envScene.add(groundMesh);

  let envTarget = null;
  let envMap = null;
  const prevToneMapping = renderer.toneMapping;
  const prevTarget = renderer.getRenderTarget();
  const pmrem = new THREE.PMREMGenerator(renderer);
  try {
    // 契約上 renderer.toneMapping は NoToneMapping 前提だが、念のため退避して統一
    renderer.toneMapping = THREE.NoToneMapping;
    envTarget = pmrem.fromScene(envScene, 0, 0.1, radius * 2.5, { size: envSize });
    envMap = envTarget.texture;
    envMap.name = 'SkyPMREM';
  } finally {
    renderer.toneMapping = prevToneMapping;
    renderer.setRenderTarget(prevTarget);
    pmrem.dispose();
  }

  // 一時シーンのリソースは PMREM 後に解放（geometry は本体と共有）
  envScene.remove(envSkyMesh);
  envScene.remove(groundMesh);
  envMaterial.dispose();
  groundMat.dispose();
  groundGeo.dispose();

  // ---------- 更新・解放 ----------
  let disposed = false;

  function update(time = 0, camera = null) {
    // 雲は uTime でゆっくり流れる（time は秒）
    material.uniforms.uTime.value = time;
    // ドームはカメラの XZ に追従（Y は 0 付近固定）。雲は方向ベースなので距離感は保たれる
    if (camera) {
      mesh.position.x = camera.position.x;
      mesh.position.z = camera.position.z;
      mesh.position.y = 0;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    geometry.dispose();
    material.dispose();
    if (envTarget) envTarget.dispose();
    envMap = null;
    envTarget = null;
  }

  return { mesh, material, sunDir, envMap, sunColor, update, dispose };
}

export default createSky;
