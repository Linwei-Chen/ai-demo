// src/main.js + three を 1 枚の dist/index.html にバンドルする（外部依存なし）。
const fs = require('fs');
const path = require('path');

// esbuild のネイティブバイナリを明示（arm64 / x64 混在環境対策）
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
    minify: true,
    format: 'iife',
    target: ['es2020'],
    legalComments: 'none',
    write: false,
    logLevel: 'warning',
  })
  .then((result) => {
    let code = result.outputFiles[0].text;
    code = code.replace(/<\/script/gi, '<\\/script');
    const template = fs.readFileSync(path.join(__dirname, 'src', 'index.template.html'), 'utf8');
    const html = template.replace('/*__APP_SCRIPT__*/', () => code);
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
