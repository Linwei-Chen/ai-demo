# 雨上がり路地 — Magic Hour · 雨后日本小巷（Qwen3.8 Flash）

> **制作模型：Qwen3.8 Flash** · 同一道题的另一种答案：约 2,000 行 JS（7 个模块 + 1 个 HTML 壳），0 素材、0 外部贴图/模型，纯代码的 Three.js 实时 3D 小巷。

[▶ 在线试玩](https://linwei-chen.github.io/ai-demo/jp-alley/) · [📺 B 站视频](https://www.bilibili.com/video/BV1RxmZz4E8G/) · [⬇ 单文件离线版](./index.html)（1.4 MB） · [🔀 DeepSeek V4.1 Flash 1214 同题版](../rainy-alley/)

![雨上がり路地](screenshots/walk.jpg)

## 这是什么

傍晚雨停后的日本住宅区小巷，第一人称步行：两侧是紧挨着的两层小楼、木板墙与砂浆墙、瓦屋顶、门柱、盆栽和空调外机，头顶是电线杆和交错的电线，脚下的湿沥青里一洼一洼地倒映着路灯和渐暗的天空，巷子尽头停着一辆亮着大灯的小车。

这是「同一条日语提示词、同一个 ZCode + 并行子代理环境、同一台 Mac」下，**Qwen3.8 Flash** 交出的答卷，和 [DeepSeek V4.1 Flash 1214 版](../rainy-alley/) 是同题作文。两份作品的风格很不一样：Qwen 版走克制的暖橙暮色，雾紫天空带星点，巷子尽头有很强的夕阳眩光；DeepSeek 版则是高饱和粉紫晚霞和更高的细节密度。

整个场景约 2,000 行 JavaScript（7 个模块 + 1 个 HTML 壳），没有任何 3D 模型、贴图、字体或外部资源：8 套 512px 的 PBR 纹理（沥青、混凝土、砂浆、木板、瓦、砖、金属、泥土）全部用 Canvas 现场绘制，高度图转法线。打包成单个 HTML 后约 1.4 MB，断网双击就能走。

本场景由 **Qwen3.8 Flash** 生成；本仓库版本只做了单文件打包、归属标注、中文操作提示、画布点击重新锁定鼠标，以及文档整理。

## 立即体验

**在线**：<https://linwei-chen.github.io/ai-demo/jp-alley/>

**离线**：下载 [`index.html`](./index.html)（约 1.4 MB），双击用桌面浏览器打开。

> 需要支持 WebGL2 的桌面浏览器（Chrome / Edge / Safari / Firefox）。加载约 1.5–4.5 秒后，点击「クリックして路地へ出る」进入。手机端暂时没有触屏行走控制。

| 操作 | 作用 |
|---|---|
| 点击开始画面 | 进入小巷并锁定鼠标 |
| W A S D / 方向键 | 按视线方向前后左右走（约 1.45 m/s） |
| Shift | 小跑（约 2.7 m/s） |
| 鼠标 | 转动视角（点击画面锁定后生效；按 Esc 释放，再点画面重新锁定） |

原版 UI 很简洁：右上角实时显示 fps 与制作模型标注，左下角是操作提示；没有 HUD 开关和重置键。

## 画面里有什么

- **天空与光照**：手写的 HDR 天空着色器，雾紫到暖橙的黄昏渐变、云层和星点；天空经 PMREM 生成 HDR 环境贴图作为 IBL，加上低角度夕阳方向光（2048 阴影）和暖色窗灯/路灯，冷色天光与暖色灯光对撞。
- **水洼镜面反射**：半分辨率 HDR 平面反射（镜像相机 + 裁剪面），水面着色器带涟漪扰动、距离模糊和菲涅尔混合，把电线杆、屋檐、天空和路灯倒映在路面上。
- **场景密度**：两侧 89 个合并后的建筑网格 + 272 个道具网格（电线杆、电线、汽车、街灯、自行车、自动贩卖机、门牌、盆栽等）。
- **零贴图**：8 套程序化 PBR 纹理全部 512px Canvas 绘制（固定随机种子），由高度图生成法线贴图；没有任何外部图片。
- **随身摄像头感**：72° 广角 FOV、三轴头部摆动、自动曝光、桶形畸变、边缘色散、ACES、暗角、胶片颗粒。

## 截图

| | |
|---|---|
| ![主视角](screenshots/walk.jpg) 步行主视角 | ![水洼倒影](screenshots/puddle.jpg) 水洼倒影 |
| ![仰望天空](screenshots/sky.jpg) 仰望天空 | ![尽头车灯](screenshots/car.jpg) 尽头车灯 |
| ![开始画面](screenshots/start-screen.jpg) 开始画面（带制作模型标注） | ![HUD 标注](screenshots/walking.jpg) 右上角 HUD 标注 |

## 技术实现

- **渲染**：Three.js r170 / WebGL2，HalfFloat HDR 后处理链：RenderPass → GTAO（r170 下自动跳过）→ UnrealBloomPass → AutoExposurePass（GPU 对数平均亮度，1×1 RT 存 log2 曝光）→ 自定义 GradePass。
- **后处理**：桶形畸变、倍率色散、ACES 色调映射、自动曝光、暗角、胶片颗粒、黑位微抬。
- **环境光**：手写天空着色器 → PMREMGenerator 生成 HDR 环境贴图 → `scene.environment` 提供漫反射间接光；暖色窗光点光源打出墙面与地面反弹光。
- **平面反射**：`src/road.js` 里用镜像相机 + 全局裁剪面渲染半分辨率 HDR 反射贴图，水面着色器内做涟漪扰动和菲涅尔混合。
- **步行**：玩家圆 vs 建筑 AABB 碰撞迭代求解 + 巷道边界钳制，头部三轴摆动，Shift 切换小跑。

### 源码结构

| 文件 | 内容 |
|---|---|
| `src/index.html` | 页面壳（开发时用 importmap 从 CDN 引 three，打包时替换为内联 bundle） |
| `src/main.js` | 渲染器、HDR 后处理、自动曝光、步行、碰撞、调试钩子 |
| `src/sky.js` | 手写 HDR 天空着色器 + PMREM 环境光 |
| `src/road.js` | 弯曲路面、U 形侧沟、水洼平面反射着色器 |
| `src/buildings.js` | 两侧住宅（合并网格、窗灯、碰撞盒） |
| `src/props.js` | 电线杆、电线、汽车、街灯、自行车、售货机等 |
| `src/textures.js` | 8 套 512px 程序化 PBR 纹理（map / rough / normal） |
| `src/layout.js` | 巷道曲线与关键坐标 |
| `build.js` | 用 esbuild 把 `src/main.js` + three 打成单个 HTML |

### 本地运行与构建

直接双击 `index.html` 即可；想走本地服务器：

```bash
python3 -m http.server 4173
# 打开 http://localhost:4173/
```

改源码后重新构建（需要 Node.js）：

```bash
npm install
npm run build        # 重新生成 dist/index.html 与 index.html
```

> `src/index.html` 是开发入口，会从 jsdelivr 加载 three；根目录的 `index.html` 是已经打包好的单文件，不含任何外部请求。

### 调试钩子

- `window.__setCam(x, z, yawDeg, pitchDeg)`：设置机位
- `window.__player`：玩家状态（`x / z / yaw / pitch`）
- `window.__dbg`：`renderer / scene / camera / composer / grade / autoExp / bloom / mirrorRT / sun`
- `window.__ready`：首帧渲染完成变为 `true`

### 实测性能

| 环境 | 设置 | 结果 |
|---|---|---|
| Chrome for Testing（无头，ANGLE Metal / Apple M1 Pro） | 1440×900，单文件离线版 | 55–60 fps，就绪 1.5–4.5 秒，0 报错 |
| 制作视频的录屏环境 | 页内 HUD 角标 | 60 fps 封顶 |
| 本地 M 系 Mac（制作时截图） | 1280×800 | HUD 显示 120 fps（随刷新率与负载变化） |

代码量约 2,000 行 JS（原始版本 2,027 行、7 个 JS 模块 + 1 个 HTML 壳），单文件约 1.4 MB。

## 说明与限制

- 需要支持 WebGL2 的桌面浏览器；没有声音。
- 所谓 GI 是 HDR 环境贴图 + 反弹光源 + 平面反射的实时近似，不是光线追踪。
- 没有触屏控制；手机端可以打开但无法行走。
- 制作过程中曾出现路面绕序写反（路面“消失”）、W/S 方向写反（倒着走）等 bug，均已在源码中修复，过程见 B 站视频。
- 本项目用于学习与演示，欢迎交流。
