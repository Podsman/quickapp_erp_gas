#!/usr/bin/env node
/**
 * Downloads external CDN libraries declared in index.html into desktop/vendor/
 * so the desktop build can load UI dependencies locally without external CDNs.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const VENDOR_DIR = path.join(ROOT_DIR, 'desktop', 'vendor');

const ASSETS = [
  { url: 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.3.0/exceljs.min.js', dest: 'exceljs.min.js' },
  { url: 'https://cdnjs.cloudflare.com/ajax/libs/FileSaver.js/2.0.5/FileSaver.min.js', dest: 'FileSaver.min.js' },
  { url: 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js', dest: 'xlsx.full.min.js' },
  { url: 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js', dest: 'html2pdf.bundle.min.js' },
  { url: 'https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js', dest: 'html5-qrcode.min.js' },
  { url: 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js', dest: 'qrcode.min.js' },
  { url: 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.7.2/css/all.min.css', dest: 'fontawesome/css/all.min.css' }
];

async function downloadTo(url, outPath) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${response.status}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buffer);
  return buffer;
}

async function run() {
  fs.mkdirSync(VENDOR_DIR, { recursive: true });
  for (const asset of ASSETS) {
    const outPath = path.join(VENDOR_DIR, asset.dest);
    console.log(`Downloading ${asset.url} -> desktop/vendor/${asset.dest}`);
    const buf = await downloadTo(asset.url, outPath);
    if (asset.dest === 'fontawesome/css/all.min.css') {
      const css = buf.toString('utf8');
      const fontRefs = [...css.matchAll(/url\(\s*['"]?\.\.\/webfonts\/([^)'"?#]+)(?:\?[^)'"]*)?['"]?\s*\)/g)]
        .map(m => m[1]);
      for (const fontFile of new Set(fontRefs)) {
        const fontUrl = `https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.7.2/webfonts/${fontFile}`;
        const fontDest = path.join(VENDOR_DIR, 'fontawesome', 'webfonts', fontFile);
        await downloadTo(fontUrl, fontDest);
      }
    }
  }
  console.log('Vendor assets downloaded into desktop/vendor/. Run `npm run build:desktop` to bundle them.');
}

run().catch(err => {
  console.error(err.message || err);
  process.exit(1);
});
