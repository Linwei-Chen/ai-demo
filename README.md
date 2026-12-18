# ai-demo

用 AI 写的一些能直接玩的 Demo。每个 Demo 占一个子文件夹，自带中文说明、源码和打开即用的页面，并在显眼处标明制作模型。

| Demo | 制作模型 | 一句话 | 在线玩 | 说明 |
|---|---|---|---|---|
| [雨上がりの路地 · 雨后日本小巷](./rainy-alley/) | **DeepSeek V4.1 Flash 1214** | 0 素材、纯代码的实时 3D 雨后日本小巷，Three.js 单文件 993 KB，离线也能玩 | [打开](https://linwei-chen.github.io/ai-demo/rainy-alley/) | [README](./rainy-alley/README.md) |

## 目录约定

- `<demo-name>/index.html`：开箱即玩的入口（优先单文件、零外部依赖）
- `<demo-name>/README.md`：项目说明（是什么、怎么玩、怎么实现、怎么构建、由哪个模型制作）
- `<demo-name>/screenshots/`：展示截图

根目录由 GitHub Pages 自动发布，新增 Demo 推到 `main` 分支后，访问 `https://linwei-chen.github.io/ai-demo/<demo-name>/` 即可。
