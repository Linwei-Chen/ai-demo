// 空と雲：マジックアワーの手書きシェーダースカイ。
// 可視ドーム用と PMREM 環境マップ（＝シーン全体の環境光＝間接光）の両方に同じマテリアルを使う。
import * as THREE from 'three';

export const SUN_DIR = new THREE.Vector3(-0.35, 0.10, -1).normalize();

const frag = /* glsl */`
uniform vec3 uSunDir;
uniform float uTime;
varying vec3 vDir;

float hash(vec3 p){
  p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i+vec3(0,0,0)), hash(i+vec3(1,0,0)), f.x),
                 mix(hash(i+vec3(0,1,0)), hash(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i+vec3(0,0,1)), hash(i+vec3(1,0,1)), f.x),
                 mix(hash(i+vec3(0,1,1)), hash(i+vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++){ s += a * noise(p); p = p * 2.03 + vec3(11.3, 7.7, 3.1); a *= 0.5; }
  return s;
}
float hash2f(vec2 p){
  vec2 q = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(q.x) * 43758.5453) * 0.5 + fract(sin(q.y) * 24634.6345) * 0.5;
}
vec2 hash2(vec2 p){
  return vec2(hash2f(p), hash2f(p + 17.31));
}

void main(){
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -0.05, 1.0);
  float sd = max(dot(d, uSunDir), 0.0);

  // 天頂→中間→地平のグラデーション（夕暮れの橙→紫→深い青）
  vec3 zenith  = vec3(0.016, 0.032, 0.090);
  vec3 mid     = vec3(0.085, 0.058, 0.160);
  vec3 horizon = vec3(0.200, 0.100, 0.120);
  vec3 sky = mix(horizon, mid, smoothstep(0.0, 0.28, h));
  sky = mix(sky, zenith, smoothstep(0.16, 0.72, h));

  // 太陽側の暖かいブルームとグロー（狭く強く、路地を白飛びさせない）
  sky += vec3(0.80, 0.30, 0.09) * pow(sd, 6.0) * 0.12;
  sky += vec3(2.00, 1.05, 0.42) * pow(sd, 140.0) * 0.3;
  float disk = smoothstep(0.9993, 0.9997, sd);
  sky += vec3(2.2, 1.3, 0.7) * disk;

  // 反対側の冷たい空
  sky = mix(sky, vec3(0.05, 0.08, 0.20), smoothstep(0.2, 1.0, -dot(d, vec3(uSunDir.x, 0.0, uSunDir.z))) * 0.35 * smoothstep(0.0, 0.3, h));

  // ---- 積雲（高度一定の雲平面をレイで交差：歪みのないモクモク積雲）----
  float tC = 70.0 / max(d.y, 0.05);             // 雲平面までの距離（低めの雲）
  vec2 pp = d.xz * tC * 0.006 + vec2(uTime * 0.004, uTime * 0.0013);
  float q  = fbm(vec3(pp, uTime * 0.02));
  float q2 = fbm(vec3(pp * 2.7 + q * 0.8, 5.0));
  float dens = smoothstep(0.36, 0.60, q * 0.72 + q2 * 0.52);
  float dist = tC * length(d.xz);
  dens *= 1.0 - smoothstep(180.0, 620.0, dist); // 遠方は大気で減退
  dens *= smoothstep(0.02, 0.10, d.y);

  // 太陽方向に縁が光る（散乱の偽装）+ 内部の明暗
  float lit  = fbm(vec3(pp + uSunDir.xz * 0.55, uTime * 0.02));
  float edge = smoothstep(0.40, 0.80, lit);
  vec3 cloudDark = vec3(0.085, 0.080, 0.165) + sky * 0.10;
  vec3 cloudLit  = mix(vec3(1.4, 0.60, 0.34), vec3(2.2, 1.30, 0.82), edge)
                 * (0.28 + 0.72 * pow(sd, 1.4));
  vec3 cloudCol  = mix(cloudDark, cloudLit, edge * 0.8 + 0.2);
  sky = mix(sky, cloudCol, dens * 0.95);

  // 青いHourの星
  float st = step(0.9986, hash(floor(d * 420.0))) * smoothstep(0.30, 0.65, d.y) * (1.0 - dens);
  sky += st * 0.5;

  // 地平線の下は路地の暗さに溶かす（露出で持ち上げられないようほぼ黒）
  sky = mix(vec3(0.0015, 0.002, 0.0035), sky, smoothstep(-0.02, 0.05, d.y));

  gl_FragColor = vec4(max(sky, 0.0), 1.0);
}
`;

const vert = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export function createSkyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: SUN_DIR.clone() },
      uTime: { value: 0 },
    },
    vertexShader: vert,
    fragmentShader: frag,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
}

// 可視ドームメッシュ（毎フレームカメラ位置に追従させること）
export function createSkyDome(mat) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(400, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

// 空を PMREM 環境マップ化 → scene.environment（＝HDR 環境光＝拡散間接光）
export function makeSkyEnvironment(renderer, mat) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const tmp = new THREE.Scene();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), mat);
  tmp.add(dome);
  const rt = pmrem.fromScene(tmp, 0, 0.1, 100);
  pmrem.dispose();
  return rt.texture;
}
