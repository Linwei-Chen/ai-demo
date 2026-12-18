// 濡れた路面のための平面反射（HDR）と、アスファルト／水たまり用シェーダー。
import * as THREE from 'three';

/**
 * y = height の水平面に映る鏡像を HalfFloat の RT に描画する。
 * textureMatrix は world 座標 → 反射テクスチャの射影座標（バイアス込み）。
 * 路面マテリアル側は `uReflMatrix * vec4(worldPos, 1.0)` をそのまま texture2DProj に渡す。
 */
export class PlanarReflection {
  constructor(renderer, scene, opts = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.height = opts.height ?? 0.0;
    this.clipBias = opts.clipBias ?? 0.003;
    this.resolutionScale = opts.resolutionScale ?? 0.58;
    this.enabled = true;
    this.hide = new Set();
    this.hiddenPrev = new Map();

    this.textureMatrix = new THREE.Matrix4();
    this.camera = new THREE.PerspectiveCamera();
    this.camera.matrixAutoUpdate = true;

    this.target = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      samples: opts.samples ?? 0,
    });
    this.target.texture.name = 'PlanarReflection';
    this.texture = this.target.texture;

    this._normal = new THREE.Vector3(0, 1, 0);
    this._planePoint = new THREE.Vector3(0, this.height, 0);
    this._plane = new THREE.Plane();
    this._clipPlane = new THREE.Vector4();
    this._q = new THREE.Vector4();
    this._view = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._lookAt = new THREE.Vector3();
    this._camPos = new THREE.Vector3();
    this._rot = new THREE.Matrix4();
    this._size = new THREE.Vector2(1, 1);
  }

  setSize(width, height) {
    const w = Math.max(4, Math.round(width * this.resolutionScale));
    const h = Math.max(4, Math.round(height * this.resolutionScale));
    if (w === this.target.width && h === this.target.height) return;
    this.target.setSize(w, h);
    this._size.set(w, h);
  }

  render(camera) {
    if (!this.enabled) return;
    const renderer = this.renderer;
    const scene = this.scene;
    const virtualCamera = this.camera;
    const normal = this._normal;
    const planePoint = this._planePoint;

    // カメラが鏡面の下にいる／裏向きなら描画しない
    camera.getWorldPosition(this._camPos);
    this._view.subVectors(planePoint, this._camPos);
    if (this._view.dot(normal) > 0) return;

    // 鏡面に映る仮想カメラ位置
    this._view.reflect(normal).negate().add(planePoint);

    this._rot.extractRotation(camera.matrixWorld);
    this._lookAt.set(0, 0, -1).applyMatrix4(this._rot).add(this._camPos);
    this._target.subVectors(planePoint, this._lookAt).reflect(normal).negate().add(planePoint);

    virtualCamera.position.copy(this._view);
    virtualCamera.up.set(0, 1, 0).applyMatrix4(this._rot).reflect(normal);
    virtualCamera.lookAt(this._target);
    virtualCamera.near = camera.near;
    virtualCamera.far = camera.far;
    virtualCamera.updateMatrixWorld(true);
    virtualCamera.projectionMatrix.copy(camera.projectionMatrix);

    // ワールド座標 → 反射 RT の射影座標
    this.textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    this.textureMatrix.multiply(virtualCamera.projectionMatrix);
    this.textureMatrix.multiply(virtualCamera.matrixWorldInverse);

    // 斜めクリップ面（鏡面より下を切り落とす）
    this._plane.setFromNormalAndCoplanarPoint(normal, planePoint);
    this._plane.applyMatrix4(virtualCamera.matrixWorldInverse);
    const clipPlane = this._clipPlane;
    clipPlane.set(this._plane.normal.x, this._plane.normal.y, this._plane.normal.z, this._plane.constant);

    const pm = virtualCamera.projectionMatrix;
    const q = this._q;
    q.x = (Math.sign(clipPlane.x) + pm.elements[8]) / pm.elements[0];
    q.y = (Math.sign(clipPlane.y) + pm.elements[9]) / pm.elements[5];
    q.z = -1.0;
    q.w = (1.0 + pm.elements[10]) / pm.elements[14];
    clipPlane.multiplyScalar(2.0 / clipPlane.dot(q));
    pm.elements[2] = clipPlane.x;
    pm.elements[6] = clipPlane.y;
    pm.elements[10] = clipPlane.z + 1.0 - this.clipBias;
    pm.elements[14] = clipPlane.w;

    // 路面自身と水たまりデカールは鏡像に映さない
    this.hiddenPrev.clear();
    for (const obj of this.hide) {
      this.hiddenPrev.set(obj, obj.visible);
      obj.visible = false;
    }

    const prevTarget = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;

    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.target);
    renderer.state.buffers.depth.setMask(true);
    if (renderer.autoClear === false) renderer.clear();
    renderer.render(scene, virtualCamera);
    renderer.setRenderTarget(prevTarget);
    renderer.xr.enabled = prevXr;
    renderer.shadowMap.autoUpdate = prevShadowAuto;

    for (const [obj, wasVisible] of this.hiddenPrev) obj.visible = wasVisible;
    this.hiddenPrev.clear();
  }

  dispose() {
    this.target.dispose();
  }
}

// 濡れたアスファルト用のシェーダー注入。
// baseMat（MeshStandardMaterial）を clone し、ワールド XZ の濡れマスクで
// ラフネスを落とし、平面反射をフレネル・リップル付きで加算する。
export function createWetAsphaltMaterial(baseMat, planar, puddleTex, opts = {}) {
  const mat = baseMat.clone();
  const uniforms = {
    tRefl: { value: planar ? planar.texture : null },
    uReflMatrix: { value: planar ? planar.textureMatrix : new THREE.Matrix4() },
    tPuddleMask: { value: puddleTex },
    uTime: { value: 0 },
    uWetScale: { value: opts.wetScale ?? 0.09 },
    uReflStrength: { value: opts.reflStrength ?? 1.0 },
    uPuddleThreshold: { value: opts.puddleThreshold ?? 0.58 },
    uPlanarOn: { value: 1.0 },
  };
  mat.userData.wetUniforms = uniforms;
  mat.userData.kind = 'wetAsphalt';

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform mat4 uReflMatrix;
        varying vec4 vReflUv;
        varying vec3 vWPos;
        varying vec3 vWNormal;`
      )
      .replace(
        '#include <fog_vertex>',
        `#include <fog_vertex>
        vec4 wPos4 = modelMatrix * vec4(position, 1.0);
        vReflUv = uReflMatrix * wPos4;
        vWPos = wPos4.xyz;
        vWNormal = normalize(mat3(modelMatrix) * normal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D tRefl;
        uniform sampler2D tPuddleMask;
        uniform float uTime;
        uniform float uWetScale;
        uniform float uReflStrength;
        uniform float uPuddleThreshold;
        uniform float uPlanarOn;
        varying vec4 vReflUv;
        varying vec3 vWPos;
        varying vec3 vWNormal;
        float gPuddle = 0.0;
        float gWet = 0.0;
        float gDamp = 0.0;
        vec2 gRipple = vec2(0.0);
        vec3 samplePlanar(vec4 p, vec2 off) {
          p.xy += off * p.w;
          return texture2DProj(tRefl, p).rgb;
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          // 大きな水たまり（R）、濡れ膜（G）、湿りムラ（B）を 2 スケールで合成
          vec2 wuv = vWPos.xz * uWetScale;
          vec3 wm1 = texture2D(tPuddleMask, wuv).rgb;
          vec3 wm2 = texture2D(tPuddleMask, vWPos.xz * (uWetScale * 1.73) + vec2(0.37, 0.21)).rgb;
          gDamp = clamp(wm1.b * 0.62 + wm2.b * 0.34, 0.0, 1.0);
          // 濡れ膜は強めず、乾きかけのマットな面を残す
          gWet = clamp(wm1.g * 0.64 + wm2.g * 0.24 + gDamp * 0.07, 0.0, 1.0);
          float pm = wm1.r * 0.78 + wm2.r * 0.22;
          gPuddle = smoothstep(uPuddleThreshold, uPuddleThreshold + 0.16, pm) * smoothstep(0.22, 0.5, gWet);
          // さざ波用の低周波ノイズ（時間でごくゆっくり流す）
          vec3 nA = texture2D(tPuddleMask, vWPos.xz * 0.37 + vec2(uTime * 0.0045, 0.0)).rgb;
          vec3 nB = texture2D(tPuddleMask, vWPos.xz * 0.83 - vec2(0.0, uTime * 0.0035)).rgb;
          gRipple = (nA.gb - 0.5) + (nB.rb - 0.5) * 0.5;
          // 水たまりは拡散反射を落として深い水色に
          diffuseColor.rgb *= mix(1.0, 0.26, gPuddle);
          diffuseColor.rgb *= mix(1.0, 0.82, gWet);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor * mix(1.0, 0.78, gWet), 0.04, 1.0);
        roughnessFactor = mix(roughnessFactor, 0.045, gPuddle);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        // 水たまりの表面は骨材の凹凸をならして滑らかな水面に
        normal = normalize(mix(normal, normalize(vNormal), clamp(gPuddle * 0.86 + gWet * 0.10, 0.0, 1.0)));`
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          if (uPlanarOn > 0.5) {
            vec3 V = normalize(cameraPosition - vWPos);
            float cosT = clamp(V.y, 0.0, 1.0);
            float fres = 0.025 + 0.975 * pow(1.0 - cosT, 5.0);
            // 画面空間のブラー幅（乾いた濡れ面は広く、水たまりはほぼ鏡）
            float blur = mix(0.0046, 0.00065, gPuddle) * (0.35 + 0.65 * gWet);
            vec2 dist = gRipple * mix(0.0060, 0.0013, gPuddle) * vec2(0.75, 1.0);
            vec4 uvP = vReflUv;
            uvP.xy += dist * uvP.w;
            vec3 rC = texture2DProj(tRefl, uvP).rgb;
            vec3 rL = samplePlanar(uvP, vec2(blur, 0.0));
            vec3 rR = samplePlanar(uvP, vec2(-blur, 0.0));
            vec3 rU = samplePlanar(uvP, vec2(0.0, blur * 1.9));
            vec3 rD = samplePlanar(uvP, vec2(0.0, -blur * 1.9));
            vec3 rSoft = (rC * 0.9 + rL + rR + rU + rD) / 4.9;
            vec3 refl = mix(rSoft, rC, gPuddle);
            refl *= vec3(0.95, 0.975, 1.0);

            float puddleAmt = gPuddle * mix(0.24, 1.0, smoothstep(0.06, 0.70, fres));
            float filmAmt = gWet * (0.05 + 0.20 * fres) * (1.0 - gPuddle);
            float amt = clamp(puddleAmt + filmAmt, 0.0, 1.0) * uReflStrength;
            outgoingLight *= 1.0 - 0.26 * gPuddle;
            outgoingLight += refl * amt;
          }
        }
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => 'rainAlleyWetAsphalt-v5';
  mat.needsUpdate = true;
  return mat;
}

// 不規則な形のヒーロー水たまり。平面反射を直接サンプリングして鏡面を作る。
export function createPuddleDecal(planar, noiseTex, opts = {}) {
  const w = opts.w ?? 1.4;
  const d = opts.d ?? 2.2;
  const seed = opts.seed ?? 1;
  const segments = 44;

  const positions = [];
  const edges = [];
  const indices = [];

  const radiusAt = (a) => {
    const r = 1.0
      + 0.11 * Math.sin(3 * a + seed * 1.7)
      + 0.065 * Math.sin(5 * a + seed * 2.9)
      + 0.04 * Math.sin(8 * a + seed * 4.1)
      + 0.02 * Math.sin(13 * a + seed);
    return r;
  };

  // 中心
  positions.push(0, 0, 0);
  edges.push(0);
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const r = radiusAt(a);
    positions.push(Math.cos(a) * r * w * 0.5, 0, Math.sin(a) * r * d * 0.5);
    edges.push(1);
  }
  for (let i = 0; i < segments; i++) {
    const a = 1 + i;
    const b = 1 + ((i + 1) % segments);
    indices.push(0, b, a);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aEdge', new THREE.Float32BufferAttribute(edges, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const uniforms = {
    tRefl: { value: planar ? planar.texture : null },
    uReflMatrix: { value: planar ? planar.textureMatrix : new THREE.Matrix4() },
    tNoise: { value: noiseTex },
    uTime: { value: 0 },
    uOpacity: { value: opts.opacity ?? 0.94 },
    uRipple: { value: opts.ripple ?? 1.0 },
    uTint: { value: new THREE.Color(opts.tint ?? 0x0a0e15) },
    uFresnelBias: { value: opts.fresnelBias ?? 0.20 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    fog: false,
    vertexShader: /* glsl */ `
      uniform mat4 uReflMatrix;
      attribute float aEdge;
      varying vec4 vReflUv;
      varying vec3 vWPos;
      varying float vR;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWPos = wp.xyz;
        vReflUv = uReflMatrix * wp;
        vR = aEdge;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tRefl;
      uniform sampler2D tNoise;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uRipple;
      uniform float uFresnelBias;
      uniform vec3 uTint;
      varying vec4 vReflUv;
      varying vec3 vWPos;
      varying float vR;

      void main() {
        // 縁をノイズで崩して自然な水際に
        vec3 nA = texture2D(tNoise, vWPos.xz * 0.42 + vec2(uTime * 0.004, 0.0)).rgb;
        vec3 nB = texture2D(tNoise, vWPos.xz * 1.31 - vec2(0.0, uTime * 0.003)).rgb;
        float rim = 1.0 - vR;
        float edgeNoise = (nA.r - 0.5) * 0.55 + (nB.b - 0.5) * 0.25;
        float alpha = smoothstep(0.0, 0.30, rim + edgeNoise * 0.85);
        alpha *= smoothstep(1.0, 0.94, vR);
        alpha = clamp(alpha * uOpacity, 0.0, 1.0);

        vec2 rip = (nA.gb - 0.5) + 0.55 * (nB.rb - 0.5);
        vec2 off = rip * 0.016 * uRipple * (0.45 + 0.9 * (1.0 - vR));
        vec4 ruv = vReflUv;
        ruv.xy += off * ruv.w;
        vec3 refl = texture2DProj(tRefl, ruv).rgb;
        vec4 ruvS = ruv;
        ruvS.xy += vec2(0.0022, 0.0014) * ruvS.w;
        refl = mix(refl, texture2DProj(tRefl, ruvS).rgb, 0.22);

        vec3 V = normalize(cameraPosition - vWPos);
        float cosT = clamp(V.y, 0.0, 1.0);
        float graze = pow(1.0 - cosT, 1.55);
        float strength = mix(uFresnelBias, 1.0, graze);
        vec3 col = uTint + refl * strength;

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.isPuddle = true;
  mesh.userData.uniforms = uniforms;
  return mesh;
}
