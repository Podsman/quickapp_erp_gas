#!/usr/bin/env node
/**
 * Desktop Renderer Bundler (dist-desktop/renderer/)
 * Compiles Tailwind CSS, resolves server-side <?!= include(...) ?> partials,
 * injects desktop/cloud-bridge.js first, and copies lazy partials & optional vendor assets.
 */
const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');
const tailwindcss = require('tailwindcss');
const { minifyCss, optimizeGiantFlagPngs } = require('./build_gas.cjs');

const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'dist-desktop', 'renderer');
const PARTIALS_DIR = path.join(OUT_DIR, 'partials');
const ASSETS_SRC_DIR = path.join(ROOT_DIR, 'desktop', 'assets');
const ASSETS_OUT_DIR = path.join(OUT_DIR, 'assets');
const VENDOR_SRC_DIR = path.join(ROOT_DIR, 'desktop', 'vendor');
const VENDOR_OUT_DIR = path.join(OUT_DIR, 'vendor');

const LAZY_PARTIAL_FILES = [
  'i18n_vi.html',
  'i18n_en.html',
  'i18n_fr.html',
  'user_manual.html',
  'modal_lounge.html',
  'modal_sales.html',
  'modal_purchase.html',
  'modal_employee.html',
  'modal_settings.html',
  'modal_detention.html',
  'modal_accounting.html',
  'modal_reports.html',
  'modal_released_products.html',
  'modal_warehouse.html',
  'modal_promotions.html',
  'modal_activation_admin.html'
];

const VENDOR_REWRITES = [
  {
    cdn: 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.3.0/exceljs.min.js',
    local: 'vendor/exceljs.min.js'
  },
  {
    cdn: 'https://cdnjs.cloudflare.com/ajax/libs/FileSaver.js/2.0.5/FileSaver.min.js',
    local: 'vendor/FileSaver.min.js'
  },
  {
    cdn: 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
    local: 'vendor/xlsx.full.min.js'
  },
  {
    cdn: 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.7.2/css/all.min.css',
    local: 'vendor/fontawesome/css/all.min.css'
  },
  {
    cdn: 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js',
    local: 'vendor/html2pdf.bundle.min.js'
  },
  {
    cdn: 'https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js',
    local: 'vendor/html5-qrcode.min.js'
  },
  {
    cdn: 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js',
    local: 'vendor/qrcode.min.js'
  }
];

async function compileTailwindStyleTag() {
  const inputPath = path.join(ROOT_DIR, 'tailwind.css');
  const input = fs.readFileSync(inputPath, 'utf8');
  const config = require(path.join(ROOT_DIR, 'tailwind.config.cjs'));
  const result = await postcss([tailwindcss(config)]).process(input, { from: inputPath });
  const css = minifyCss(result.css);
  return `<style id="tailwind-compiled-css">${css}</style>`;
}

function copyDirectoryRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirectoryRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

async function buildDesktop() {
  const start = Date.now();
  const tailwindStyleTag = await compileTailwindStyleTag();

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(PARTIALS_DIR, { recursive: true });

  let indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');

  // Remove Apps Script top-frame directive so local navigation and modals work natively.
  indexHtml = indexHtml.replace(/<base\s+target=["']_top["']\s*>\s*/gi, '');

  // Inject cloud-bridge.js before any module script executes.
  indexHtml = indexHtml.replace(
    /<meta\s+charset=["']UTF-8["']\s*>/i,
    '<meta charset="UTF-8">\n    <script src="cloud-bridge.js"></script>'
  );

  // Resolve <?!= include('...'); ?>
  indexHtml = indexHtml.replace(/<\?!=\s*include\(\s*['"]([^'"]+)['"]\s*\)\s*;?\s*\?>/g, (_m, name) => {
    const clean = String(name || '').replace(/\.html$/i, '').trim();
    if (clean === 'css_tailwind') {
      return tailwindStyleTag;
    }
    const filePath = path.join(ROOT_DIR, `${clean}.html`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing included partial: ${clean}.html`);
    }
    let content = fs.readFileSync(filePath, 'utf8');
    content = optimizeGiantFlagPngs(content, `${clean}.html`);
    return content;
  });

  // Strip <?!= lazyInclude('...'); ?> — loaded on demand via cloud-bridge -> partials/
  indexHtml = indexHtml.replace(/<\?!=\s*lazyInclude\(\s*['"][^'"]+['"]\s*\)\s*;?\s*\?>\s*/g, '');

  // Rewrite CDN links to local vendor assets if desktop/vendor/ has been fetched.
  if (fs.existsSync(VENDOR_SRC_DIR)) {
    copyDirectoryRecursive(VENDOR_SRC_DIR, VENDOR_OUT_DIR);
    for (const item of VENDOR_REWRITES) {
      const localAbs = path.join(VENDOR_OUT_DIR, item.local.replace(/^vendor\//, ''));
      if (fs.existsSync(localAbs)) {
        indexHtml = indexHtml.split(item.cdn).join(item.local);
      }
    }
  }

  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), indexHtml, 'utf8');
  fs.copyFileSync(
    path.join(ROOT_DIR, 'desktop', 'cloud-bridge.js'),
    path.join(OUT_DIR, 'cloud-bridge.js')
  );
  if (fs.existsSync(ASSETS_SRC_DIR)) {
    copyDirectoryRecursive(ASSETS_SRC_DIR, ASSETS_OUT_DIR);
  }

  for (const partialFile of LAZY_PARTIAL_FILES) {
    const srcPath = path.join(ROOT_DIR, partialFile);
    if (fs.existsSync(srcPath)) {
      let content = fs.readFileSync(srcPath, 'utf8');
      content = optimizeGiantFlagPngs(content, partialFile);
      fs.writeFileSync(path.join(PARTIALS_DIR, partialFile), content, 'utf8');
    }
  }

  console.log(
    `Built desktop renderer into dist-desktop/renderer/ in ${Date.now() - start}ms ` +
    `(${(Buffer.byteLength(indexHtml, 'utf8') / 1024 / 1024).toFixed(2)} MB index.html + ${LAZY_PARTIAL_FILES.length} partials)`
  );
  return { outDir: OUT_DIR, partialsDir: PARTIALS_DIR, assetsDir: ASSETS_OUT_DIR };
}

if (require.main === module) {
  buildDesktop().catch(err => {
    console.error('Desktop renderer build failed:', err);
    process.exit(1);
  });
}

module.exports = { buildDesktop, LAZY_PARTIAL_FILES };
