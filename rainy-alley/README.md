# 雨上がりの路地 · 雨后日本小巷

> **制作模型：DeepSeek V4.1 Flash 1214** · 由模型从零编写，0 素材、纯代码生成，场景内（开始画面与 HUD）同样带有该标注。

> 零素材、纯代码的实时 3D 雨后日本小巷：Three.js + WebGL2，HDR 光照、云层、积水反射、镜头后期全部在浏览器里现场生成。

[▶ 在线试玩](https://linwei-chen.github.io/ai-demo/rainy-alley/) · [📺 B 站实测视频](https://www.bilibili.com/video/BV1SEUhz3E7E/) · [⬇ 单文件离线版](./index.html)（993 KB）

![雨后日本小巷](screenshots/final-start.jpg)

## 这是什么

傍晚雨停后的东京郊外住宅区小巷。你戴着一台随身摄像头，从巷口慢慢往里走：两侧是住了很多年的两层老房子——瓦屋顶、灰泥墙、木格栅、门柱和门牌，墙边挤着盆栽、空调外机、自行车和啤酒箱；头顶是层层叠叠的电线和被夕阳染红的积雨云；脚下是还没干透的柏油路，水洼像镜子一样倒映着天空、屋檐和一盏盏暖色路灯，巷子尽头停着一辆亮着大灯的小车。

整个场景就是一个 993 KB 的 HTML 文件。没有任何外部模型、贴图、字体或 CDN 请求——形状、材质纹理、天空、云、水洼反射、曝光与胶片颗粒都是代码算出来的。双击打开就能玩，断网也可以。

本场景由 **DeepSeek V4.1 Flash 1214** 制作，也是「实测 DeepSeek V4.1 Flash 1214 前端 3D 能力」的实测项目；制作过程、翻车与修复都记录在视频里：[B 站 · 实测 DeepSeek V4.1 Flash 1214](https://www.bilibili.com/video/BV1SEUhz3E7E/)。

## 立即体验

**在线**：<https://linwei-chen.github.io/ai-demo/rainy-alley/>

**离线**：下载 [`index.html`](./index.html)（993 KB），双击用桌面浏览器打开。

> 建议电脑端 Chrome / Edge / Safari / Firefox（需要 WebGL2）。加载 2–4 秒后点击「クリックして歩き出す」进入。手机端暂时没有触屏行走控制。

| 操作 | 作用 |
|---|---|
| 点击开始画面 | 锁定鼠标并开始行走（按 Esc 释放，再点画面恢复） |
| W A S D / 方向键 | 按视线方向前后左右走 |
| 鼠标 | 转动视角；没锁定鼠标时按住拖动也可以 |
| Shift | 快走 |
| H | 显示 / 隐藏随身摄像头 HUD（REC、时间、曝光条） |
| R | 回到起点 |

可行走范围沿巷道中心线展开，走到尽头的小车前会被限制，不能穿墙。

## 画面里有什么

- **时间与天空**：雨后的“魔术时刻”。太阳在前方偏左的低空，地平线从橙、珊瑚红过渡到粉、紫，再到头顶的钴蓝。云是着色器里实时做体积步进渲染的积雨云，边缘被夕阳镶上金边，另外还有高空卷云和被天空染色的环境光。
- **冷暖对撞**：冷色天空环境光 + 青色补光，对上 2700–3000K 的街灯、门灯、窗内漏出光、车灯；湿沥青把灯光拉成长长的暖色倒影。
- **生活密度**：21 栋住宅、5 根电线杆、53 条电线/入户线、3 盏路灯、5 台空调外机、32 个花盆、自行车、信箱、燃气罐、啤酒箱、弯道反光镜、限速 30 标志、排水沟盖板、井盖、裂缝、落叶。
- **湿路面**：1024px 程序化沥青（骨料、裂缝、修补痕、轮胎磨痕、积水遮罩）。水洼是真正的平面反射（镜像相机 + 斜裁剪面），带 Fresnel、微波纹扰动和清晰度差异；半干的地方哑光，积水处像镜子。
- **随身摄像头质感**：眼高 1.62m、68° 垂直视场角、走路时头部起伏、空间 + 时间自动曝光、ACES 色调映射、Bloom、轻微光晕、桶形畸变、边缘色散、暗角、胶片颗粒和抖动去色带。
- **尽头的小车**：纯代码拼出的两厢小车，带车灯、进气格栅、轮毂、牌照和加色体积光束。

## 截图

| | |
|---|---|
| ![水洼倒影](screenshots/final-puddle.jpg) 水洼倒影 | ![尽头的小车](screenshots/final-car.jpg) 尽头的小车 |
| ![抬头看云](screenshots/final-lookup.jpg) 抬头看云 | ![自行车与盆栽](screenshots/final-bike.jpg) 自行车与盆栽 |
| ![傍晚的巷子](screenshots/final-dusk.jpg) 傍晚的巷子 | ![开始画面](screenshots/start-screen.jpg) 开始画面 |

## 技术实现

- **渲染**：Three.js 0.180 / WebGL2；HalfFloat 渲染目标 + MSAA 4× EffectComposer。
- **光照**：HDR 天空经 PMREM 生成环境贴图（`scene.environment`）作为 IBL；方向光夕阳 + 2048 阴影；半球光 + 冷色补光；16 个实用光源 + 模拟路面反弹的低强度 PointLight。没有光线追踪，是实时近似 GI。
- **平面反射**：`src/reflection.js` 自己实现镜像相机 + 斜裁剪面，每帧随相机更新；通过 `onBeforeCompile` 把积水（R 通道）、湿润薄膜（G）、潮气（B）三张程序化遮罩注入 `MeshStandardMaterial`，水洼粗糙度最低 0.045，积水里的法线被抹平，再用 `texture2DProj` 把倒影贴上去。
- **程序化材质**：`src/textures.js` 用 Canvas 2D + 数值噪声生成全部贴图，并用 Sobel 从高度图推导法线；沥青、砂浆、砖、木纹、瓦、金属、玻璃等全在里面。
- **云**：`src/sky.js` 的全屏 HDR 天穹里对 23 块云体做体积光线步进（默认 14 步，可按画质在 6–18 步间调整），带 Beer–Lambert 自阴影、太阳透射和大气透视。
- **自动曝光**：32×18 亮度 RT + 对数平均，亮→暗 2.6/s、暗→亮 0.75/s 指数适应，限制在 0.5–1.45 EV。
- **其他**：InstancedMesh 叶片卡片（2061 片）、悬链线电线、自适应分辨率、指针锁定 + 拖拽兜底、固定随机种子复现布局。

### 源码结构

| 文件 | 内容 |
|---|---|
| `src/config.js` | 巷道尺寸、S 形中心线 `alleyX(z)`、太阳方向、配色 |
| `src/lib.js` | 随机数、UV 工具、几何辅助、悬链线、光晕、接触阴影 |
| `src/textures.js` | 全部程序化贴图（反照率 / 法线 / 粗糙度） |
| `src/materials.js` | 77 个材质组成的材质库 |
| `src/sky.js` | HDR 天空、云步进、PMREM |
| `src/houses.js` | 21 栋住宅 + 院墙、门柱、门牌、窗、阳台等 |
| `src/props.js` | 电线杆、电线、路灯、空调、花盆、自行车、标志牌等 |
| `src/trees.js` | 黑松、阔叶树、背景树冠、绿篱（InstancedMesh 叶片） |
| `src/car.js` | 尽头的两厢小车与车灯光束 |
| `src/road.js` | 弯曲路面、U 形排水沟、井盖、裂缝、落叶、主水洼 |
| `src/reflection.js` | 平面反射 + 湿沥青着色器注入 |
| `src/backdrop.js` | 巷口背后的围墙与房屋封口 |
| `src/post.js` | 自动曝光、Bloom、最终镜头 Shader |
| `src/main.js` | 组装、相机/行走/边界、HUD、自适应分辨率、调试 API |
| `src/index.template.html` | 开始画面、HUD、样式 |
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

### 调试参数

`index.html` 支持 URL 查询参数，方便截图和对比：`?pose=start|mid|puddle|car|lookup|back|dusk|low|bike`、`?clean=1`（隐藏 HUD）、`?hud=0`、`?dpr=1`、`?scale=0.85`、`?adaptive=0`、`?exposure=1.0`、`?refl=0`、`?t=10`、`?lightscale=0.8`。控制台里还可以用 `window.__ALLEY__` 调 `stats()`、`setPose()`、`setPlayer()` 等。

### 实测性能

| 环境 | 设置 | 结果 |
|---|---|---|
| Apple M1 Pro（Chrome for Testing，ANGLE Metal） | 1600×900 / DPR 1，9 个固定机位 | 39.6–52.2 fps，平均 45.1 fps |
| Apple M1 Pro | 默认交互模式（内部 1408×792，1600×900 显示） | 54.7 fps |
| Apple M5 Ultra | 1080p | 约 60 fps |

每帧约 45–48 万三角形、786–995 次 draw call（含平面反射和后期）；启动就绪 2.7–3.3 秒；交互测试（点击开始、移动、边界、HUD、重置、自动曝光）0 报错。

## 说明与限制

- 需要支持 WebGL2 和浮点颜色缓冲（`EXT_color_buffer_float`）的桌面浏览器；没有声音。
- 所谓 GI 是 HDR 环境贴图 + 反弹光源 + 平面反射的实时近似，不是光线追踪。
- 门牌、标牌上的文字由系统字体绘制，没有对应字体的系统会退回其他字体。
- 手机端可加载和观看，但暂未实现触屏行走与视角控制。
- 氛围参考了 ayumi kubo 与 Mario Scheibl 的两张 Unsplash 照片，仅作观察，没有打包进项目。
- 本项目用于学习与演示，欢迎交流。
