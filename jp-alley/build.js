// 把 src/main.js + three 打包成单个 index.html（离线双击可用，无 CDN / 外部资源）。
const fs = require('fs');
const path = require('path');

// esbuild 原生二进制路径（arm64 / x64 混装环境兜底）
(function locateEsbuildBinary() {
  const candidates = [
    `@esbuild/${process.platform}-${process.arch}`,
    '@esbuild/darwin-arm64',
    '@esbuild/darwin-x64',
  ];
  for (const c of candidates) {
    const p = path.join(__dirname, 'node_modules', c, 'bin', 'esbuild');
    if (fs.existsSync(p)) {
      process.env.ESBUILD_BINARY_PATH = p;
      break;
    }
  }
})();

const esbuild = require('esbuild');

esbuild
  .build({
    entryPoints: [path.join(__dirname, 'src', 'main.js')],
    bundle: true,
    format: 'iife',
    target: ['es2020'],
    write: false,
    logLevel: 'warning',
    legalComments: 'inline',
  })
  .then((result) => {
    let code = result.outputFiles[0].text;
    code = code.replace(/<\/script/gi, '<\\/script');

    const srcHtml = fs.readFileSync(path.join(__dirname, 'src', 'index.html'), 'utf8');
    let html = srcHtml.replace(/\n?<script type="importmap">[\s\S]*?<\/script>/, '');
    html = html.replace(
      /<script type="module" src="\.\/main\.js"><\/script>/,
      () => `<script>\n${code}\n</script>`
    );
    if (/importmap|src="\.\/main\.js"|cdn\.jsdelivr\.net/.test(html)) {
      throw new Error('单文件产物中仍残留外部依赖引用');
    }

    fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(__dirname, 'dist', 'index.html'), html);
    // 同时写出根目录 index.html，供 GitHub Pages 直接访问
    fs.writeFileSync(path.join(__dirname, 'index.html'), html);
    console.log('✓ 已生成 dist/index.html 与 index.html: ' + (html.length / 1024).toFixed(0) + ' KB');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
