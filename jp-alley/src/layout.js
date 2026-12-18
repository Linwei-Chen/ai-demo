// 路地（よこち）の全体レイアウト定義。全モジュールがこれを共有する。
// 座標系: プレイヤーは z=4 付近から -z 方向へ歩く。x は路地の左右。y は上。単位はメートル。

export const L = {
  roadHalf: 1.95,     // 路地半幅（アスファルトのみ。側溝+歩道分は別途）
  gutterHalf: 0.20,   // 側溝(U字溝)の幅
  walkHalf: 0.45,     // 側溝の外側の細い歩行者スペース
  zStart: 4,          // プレイヤー初期位置
  zEnd: -76,          // 路地の突き当たり（奥の壁）
  carZ: -60,          // 車の位置
  poleZs: [2, -10, -22, -34, -46, -58, -70],   // 電柱の z
  lampZs: [-6, -18, -30, -42, -54, -66],       // 街灯の z（左右交互）
  eyeHeight: 1.58,    // 目線の高さ
};

// 路地中心線の x（緩やかなカーブ）。z は負の方向へ進む。
export function centerX(z) {
  return Math.sin(z * 0.052) * 1.9 + Math.sin(z * 0.021 + 1.7) * 1.1;
}

// 中心線の傾き（ラジアン、建物の回転に使う）
export function centerAngle(z) {
  const d = 0.5;
  return Math.atan2(centerX(z + d) - centerX(z - d), 2 * d);
}

// 左側（-x）/右側（+x）の建物前面ライン
export function frontX(z, side) { // side: -1 左, +1 右
  return centerX(z) + side * (L.roadHalf + L.gutterHalf + L.walkHalf);
}
