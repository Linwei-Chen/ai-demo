# ai-demo

用 AI 写的一些能直接玩的 Demo。每个 Demo 占一个子文件夹，自带中文说明、源码和打开即用的页面，并在显眼处标明制作模型。

第一组是**同题作文**：同一条日语提示词、同一个开发环境、同一台 Mac，由 Qwen3.8 Flash 和 DeepSeek V4.1 Flash 1214 各写了一条雨后的日本小巷，画风完全不同，都做成了单文件、离线可玩、在线可试。

| Demo | 制作模型 | 一句话 | 在线玩 | 说明 |
|---|---|---|---|---|
| [雨上がり路地 · 雨后日本小巷（Qwen 版）](./jp-alley/) | **Qwen3.8 Flash** | 约 2,000 行 JS、零贴图的实时 3D 雨后小巷，暖橙暮色，Three.js 单文件 1.4 MB | [打开](https://linwei-chen.github.io/ai-demo/jp-alley/) | [README](./jp-alley/README.md) |
| [雨上がりの路地 · 雨后日本小巷（DeepSeek 版）](./rainy-alley/) | **DeepSeek V4.1 Flash 1214** | 0 素材、纯代码的实时 3D 雨后日本小巷，电影感粉紫晚霞，Three.js 单文件 993 KB | [打开](https://linwei-chen.github.io/ai-demo/rainy-alley/) | [README](./rainy-alley/README.md) |

同题视频：Qwen 版 [BV1RxmZz4E8G](https://www.bilibili.com/video/BV1RxmZz4E8G/) · DeepSeek 版 [BV1SEUhz3E7E](https://www.bilibili.com/video/BV1SEUhz3E7E/)

## 目录约定

- `<demo-name>/index.html`：开箱即玩的入口（优先单文件、零外部依赖）
- `<demo-name>/README.md`：项目说明（是什么、怎么玩、怎么实现、怎么构建、由哪个模型制作）
- `<demo-name>/src/`：源码与构建脚本（需要重新构建时使用）
- `<demo-name>/screenshots/`：展示截图

根目录由 GitHub Pages 自动发布，新增 Demo 推到 `main` 分支后，访问 `https://linwei-chen.github.io/ai-demo/<demo-name>/` 即可。
