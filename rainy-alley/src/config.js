// 路地全体の寸法・カーブ・配色。すべてメートル単位。

export const ALLEY = {
  zStart: 30,          // 手前側の始点（+Z）
  zEnd: -54,           // 奥側の終点（-Z）
  halfRoad: 1.8,       // アスファルト半幅（全幅 3.6m）
  gutterWidth: 0.34,   // 片側の U 字溝の幅
  halfPaved: 2.14,     // 路面 + 側溝の半幅
  wallOffset: 2.36,    // 塀・ファサードの標準位置
  eyeHeight: 1.62,     // 目線の高さ
  walkHalfWidth: 1.32, // 歩行可能な横方向の半幅
  cameraStartZ: 16.5,
  walkMinZ: -9.6,      // 車の手前で止まる
  walkMaxZ: 23.0,
  carZ: -15.0,
  carLateral: 0.18,
  fogColor: 0x4a4a6b,
  fogDensity: 0.0085,
};

// 夕日は前方やや左、低い位置。正規化前のベクトル。
export const SUN_DIR = [-0.38, 0.14, -1.0];

export const COLORS = {
  sun: 0xffb067,
  skyZenith: 0x14265c,
  skyMid: 0x4d3a78,
  horizon: 0xff8a55,
  horizonPink: 0xff6d82,
  fog: 0x54507a,
  coolFill: 0x6f8fd8,
  warmLamp: 0xffb15e,
  windowWarm: 0xffc27d,
  windowAmber: 0xff9d4d,
  carHead: 0xfff0d2,
  bounceWarm: 0xff8f4d,
};

export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// 路地に沿った距離 s（0 が zStart、増えるほど奥）。
export function alleyS(z) {
  return ALLEY.zStart - z;
}

// 中心線の X 座標。手前でわずかに左へ、奥で右へ大きくカーブする。
export function alleyX(z) {
  const s = alleyS(z);
  const bend = 2.1 * Math.pow(smoothstep(24, 62, s), 2);
  return -0.75 * Math.sin(s / 9.5) + 0.02 * s + bend;
}

// 奥行き方向の中心線勾配 dx/ds（数値微分）。
export function alleyDX(z) {
  const eps = 0.1;
  return (alleyX(z - eps) - alleyX(z + eps)) / (2 * eps);
}
