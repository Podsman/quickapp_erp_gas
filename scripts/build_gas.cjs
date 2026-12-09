#!/usr/bin/env node
/**
 * Build & Minification Pipeline for Google Apps Script (dist-gas/).
 * Keeps root source files formatted for development/tests and emits a
 * size-optimized Apps Script bundle pushed by clasp via rootDir: "dist-gas".
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const zlib = require('node:zlib');
const acorn = require('acorn');
const postcss = require('postcss');
const { minify } = require('terser');
const tailwindcss = require('tailwindcss');

const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'dist-gas');

// Gzip-packed partials decoded server-side before inclusion or endpoint responses.
const GZIP_LAZY_FILES = new Set([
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
  'modal_activation_admin.html',
]);

// Lightweight crisp inline SVG flags (~250 bytes each) to replace 512x512 PNG base64 icons (~23 KB each).
// Uses %22 URL-encoded quotes so the URI safely embeds inside both '...' (JS) and "..." (HTML).
const SVG_FLAG_URIS = {
  vi: 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http://www.w3.org/2000/svg%22%20viewBox%3D%220%200%203%202%22%3E%3Crect%20width%3D%223%22%20height%3D%222%22%20fill%3D%22%23da251d%22/%3E%3Cpolygon%20points%3D%221.5,0.4%201.68,0.95%202.26,0.95%201.79,1.29%201.97,1.84%201.5,1.5%201.03,1.84%201.21,1.29%200.74,0.95%201.32,0.95%22%20fill%3D%22%23ff0%22/%3E%3C/svg%3E',
  en: 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http://www.w3.org/2000/svg%22%20viewBox%3D%220%200%2060%2030%22%3E%3Crect%20width%3D%2260%22%20height%3D%2230%22%20fill%3D%22%23012169%22/%3E%3Cpath%20d%3D%22M0,0L60,30M60,0L0,30%22%20stroke%3D%22%23fff%22%20stroke-width%3D%226%22/%3E%3Cpath%20d%3D%22M0,0L60,30M60,0L0,30%22%20stroke%3D%22%23C8102E%22%20stroke-width%3D%222%22/%3E%3Cpath%20d%3D%22M30,0V30M0,15H60%22%20stroke%3D%22%23fff%22%20stroke-width%3D%2210%22/%3E%3Cpath%20d%3D%22M30,0V30M0,15H60%22%20stroke%3D%22%23C8102E%22%20stroke-width%3D%226%22/%3E%3C/svg%3E',
  fr: 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http://www.w3.org/2000/svg%22%20viewBox%3D%220%200%203%202%22%3E%3Crect%20width%3D%221%22%20height%3D%222%22%20fill%3D%22%23002395%22/%3E%3Crect%20x%3D%221%22%20width%3D%221%22%20height%3D%222%22%20fill%3D%22%23fff%22/%3E%3Crect%20x%3D%222%22%20width%3D%221%22%20height%3D%222%22%20fill%3D%22%23ED2939%22/%3E%3C/svg%3E',
};

const PODSMAN_LOGO_SVG_DATA_URI =
  'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http://www.w3.org/2000/svg%22%20viewBox%3D%220%200%20256%20256%22%3E%3Crect%20width%3D%22256%22%20height%3D%22256%22%20rx%3D%2228%22%20fill%3D%22%23D6181F%22/%3E%3Cg%20transform%3D%22translate(128,128)%20scale(1.14)%20translate(-128,-128)%22%20fill%3D%22%23F3F2EE%22%3E%3Cpath%20d%3D%22M34,34%20H78%20V79%20L57,84%20V126%20H34%20Z%20M55,49%20V67%20H58.5%20V49%20Z%22%20fill-rule%3D%22evenodd%22/%3E%3Cpath%20d%3D%22M82,34%20H126%20V126%20H82%20Z%20M102.2,51%20V109%20H105.8%20V51%20Z%22%20fill-rule%3D%22evenodd%22/%3E%3Cpath%20d%3D%22M130,34%20H165%20L174,45%20V115%20L165,126%20H130%20Z%20M150.2,51%20V109%20H153.8%20V51%20Z%22%20fill-rule%3D%22evenodd%22/%3E%3Cpolygon%20points%3D%22178,34%20222,34%20222,55%20195,59%20222,63%20222,126%20178,126%20178,103%20205,99%20178,95%22/%3E%3Cpolygon%20points%3D%2234,130%2057,130%2064,159%2071,130%2094,130%2094,222%2077,222%2077,172%2073.5,172%2073.5,222%2054.5,222%2054.5,172%2051,172%2051,222%2034,222%22/%3E%3Cpath%20d%3D%22M98,130%20H158%20V222%20H129.8%20V190%20H126.2%20V222%20H98%20Z%20M126.2,149%20V173%20H129.8%20V149%20Z%22%20fill-rule%3D%22evenodd%22/%3E%3Cpolygon%20points%3D%22162,130%20180.5,130%20180.5,180%20184,180%20184,130%20222,130%20222,222%20203.5,222%20203.5,172%20200,172%20200,222%20162,222%22/%3E%3C/g%3E%3C/svg%3E';

function inlineGasStaticAssets(content, filename) {
  let out = content.replace(/assets\/podsman-logo\.svg/g, PODSMAN_LOGO_SVG_DATA_URI);
  if (filename === 'js_login_background.html') {
    // Apps Script HtmlService serves HTML partials, so embed the local image assets.
    out = out.replace(/assets\/login-background\/[1-9]\.webp/g, (asset) => {
      const image = fs.readFileSync(path.join(ROOT_DIR, 'desktop', asset));
      return 'data:image/webp;base64,' + image.toString('base64');
    });
  }
  return out;
}

function optimizeGiantFlagPngs(content, filename) {
  if (filename !== 'js_module_i18n.html' && filename !== 'view_auth.html') {
    return content;
  }
  const order = ['vi', 'en', 'fr'];
  let idx = 0;
  return content.replace(/data:image\/png;base64,[A-Za-z0-9+/=]{2000,}/g, (match) => {
    const lang = order[idx % order.length];
    idx += 1;
    return SVG_FLAG_URIS[lang] || match;
  });
}

function minifyCss(css) {
  const tokens = [];
  const protect = (m) => {
    const idx = tokens.length;
    tokens.push(m);
    return `\u0000CSS_${idx}\u0000`;
  };
  let out = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/url\((?:[^)"']|"[^"]*"|'[^']*')*\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gi, protect)
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,])\s*/g, (m, ch) => {
      // Preserve descendant combinator before pseudo-selectors like "div :hover"
      if (ch === ':' && /^\s+:/.test(m)) return ' :';
      return ch;
    })
    .replace(/;}/g, '}')
    .trim();
  return out.replace(/\u0000CSS_(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
}

function minifyHtmlFragment(html) {
  const tokens = [];
  const protectedHtml = html.replace(
    /<(pre|textarea|script|style)\b[^>]*>[\s\S]*?<\/\1>|<\?[\s\S]*?\?>/gi,
    (m) => {
      const idx = tokens.length;
      tokens.push(m);
      return `\u0000PROT_${idx}\u0000`;
    }
  );

  const structuralTags =
    'div|section|header|footer|nav|aside|main|table|thead|tbody|tfoot|tr|th|td|ul|ol|li|form|fieldset|select|option|optgroup|colgroup|col|style|script|head|body|html|meta|link|title|h[1-6]|p|hr|br|template|svg|g|path|circle|rect|line|polygon|polyline';

  let out = protectedHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/[ \t\r\n]+/g, ' ')
    .replace(new RegExp(`>\\s+<(\\/?(?:${structuralTags})\\b)`, 'gi'), '><$1')
    .replace(new RegExp(`<\\/(${structuralTags})>\\s+<`, 'gi'), '</$1><')
    .replace(/\s+>/g, '>')
    .trim();

  return out.replace(/\u0000PROT_(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
}

/**
 * Compact multi-line HTML markup inside JS template literals (`...`) while
 * keeping interpolation expressions and non-HTML text intact.
 */
function compactHtmlTemplateLiterals(jsCode) {
  let ast;
  try {
    ast = acorn.parse(jsCode, { ecmaVersion: 'latest', sourceType: 'script' });
  } catch (_) {
    return jsCode.replace(/>[ \t]*\r?\n[ \t]*</g, '><').replace(/\r?\n[ \t]+(<\/?[a-zA-Z])/g, '$1');
  }
  const edits = [];

  function walkNode(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walkNode(item);
      return;
    }
    if (node.type === 'TaggedTemplateExpression') {
      walkNode(node.tag);
      if (node.quasi && Array.isArray(node.quasi.expressions)) {
        walkNode(node.quasi.expressions);
      }
      return;
    }
    if (node.type === 'TemplateLiteral') {
      const fullRaw = node.quasis.map(q => q.value.raw).join('');
      const hasHtml = /<[a-zA-Z][^>]*>/.test(fullRaw) &&
        !/<(pre|textarea|style|script)\b|whitespace-pre|HSoThueDTu|\?xml/i.test(fullRaw);
      if (hasHtml) {
        for (const q of node.quasis) {
          const orig = jsCode.slice(q.start, q.end);
          if (/\\\r?\n/.test(orig)) continue;
          const compacted = orig
            .replace(/>[ \t]*\r?\n[ \t]*</g, '><')
            .replace(/\r?\n[ \t]+/g, ' ')
            .replace(/[ \t]{2,}/g, ' ');
          if (compacted !== orig) {
            edits.push({ start: q.start, end: q.end, text: compacted });
          }
        }
      }
      walkNode(node.expressions);
      return;
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'range') continue;
      walkNode(node[key]);
    }
  }

  walkNode(ast);
  if (edits.length === 0) return jsCode;
  edits.sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const edit of edits) {
    if (edit.start < cursor) continue;
    out += jsCode.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return out + jsCode.slice(cursor);
}

/**
 * Escapes `//`, `<script`, and `</script` inside JS string literals and template
 * quasis without touching regex literals or comments/operators, avoiding Google
 * Apps Script HtmlService parser bugs (e.g. Issue 156139610).
 */
function sanitizeGasClientStrings(jsCode) {
  const ast = acorn.parse(jsCode, { ecmaVersion: 'latest', sourceType: 'script' });
  const edits = [];

  function scanRawSlice(start, end) {
    if (end <= start) return;
    const slice = jsCode.slice(start, end);
    const replaced = slice.replace(/\\(?:.|[\r\n])|(\/\/)|<(\/?script\b)/gi, (match, slashes, scriptTag) => {
      if (slashes) return '\\x2f\\x2f';
      if (scriptTag) return `\\x3c${scriptTag}`;
      return match;
    });
    if (replaced !== slice) {
      edits.push({ start, end, text: replaced });
    }
  }

  function walkNode(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walkNode(item);
      return;
    }
    if (node.type === 'Literal' && typeof node.value === 'string') {
      scanRawSlice(node.start + 1, node.end - 1);
      return;
    }
    if (node.type === 'TemplateElement') {
      scanRawSlice(node.start, node.end);
      return;
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'range') continue;
      walkNode(node[key]);
    }
  }

  walkNode(ast);
  if (edits.length === 0) return jsCode;
  edits.sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const edit of edits) {
    if (edit.start < cursor) continue;
    out += jsCode.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return out + jsCode.slice(cursor);
}

async function minifyJs(code, { isGas }) {
  let sourceCode = code;
  if (!isGas) {
    try {
      const compactedSource = compactHtmlTemplateLiterals(sourceCode);
      new vm.Script(compactedSource);
      sourceCode = compactedSource;
    } catch (_) {
      // Fallback to original source if pre-Terser compaction fails syntax verification
    }
  }
  const res = await minify(sourceCode, {
    ecma: 2020,
    compress: {
      dead_code: true,
      unused: false,
      drop_debugger: true,
      collapse_vars: true,
      reduce_vars: true,
      join_vars: true,
      sequences: true,
      passes: 2,
    },
    mangle: { toplevel: false },
    format: {
      comments: false,
      ascii_only: !isGas,
      inline_script: !isGas,
      max_line_len: 1200,
      semicolons: true,
    },
  });
  let finalCode = res.code;
  if (!isGas) {
    finalCode = sanitizeGasClientStrings(finalCode);
  }
  new vm.Script(finalCode);
  return finalCode;
}

async function processHtmlFile(src, filename) {
  const cleaned = inlineGasStaticAssets(optimizeGiantFlagPngs(src, filename), filename);
  let out = '';
  const blockRegex = /<(script|style)(\b[^>]*)>([\s\S]*?)<\/\1>/gi;
  let lastIdx = 0;
  let match;
  while ((match = blockRegex.exec(cleaned)) !== null) {
    out += cleaned.slice(lastIdx, match.index);
    const tag = match[1].toLowerCase();
    const attrs = match[2] || '';
    const body = match[3] || '';
    if (tag === 'style') {
      out += `<style${attrs}>${minifyCss(body)}</style>`;
    } else if (/src\s*=/i.test(attrs)) {
      out += match[0];
    } else if (/application\/(?:ld\+)?json/i.test(attrs)) {
      out += `<script${attrs}>${body.trim() ? JSON.stringify(JSON.parse(body)) : ''}</script>`;
    } else if (body.trim()) {
      const minJs = await minifyJs(body, { isGas: false });
      out += `<script${attrs}>${minJs}</script>`;
    } else {
      out += match[0];
    }
    lastIdx = blockRegex.lastIndex;
  }
  out += cleaned.slice(lastIdx);
  return minifyHtmlFragment(out);
}

async function buildTailwindPartial() {
  const inputPath = path.join(ROOT_DIR, 'tailwind.css');
  const input = fs.readFileSync(inputPath, 'utf8');
  const config = require(path.join(ROOT_DIR, 'tailwind.config.cjs'));
  const result = await postcss([tailwindcss(config)]).process(input, { from: inputPath });
  const gzipCss = zlib.gzipSync(Buffer.from(minifyCss(result.css), 'utf8'), { level: 9 }).toString('base64');
  return `<script type="application/json" id="tailwind-css-data">${JSON.stringify({ gz1: gzipCss })}</script>
<script>
(async function () {
  const payload = document.getElementById('tailwind-css-data');
  if (!payload || typeof DecompressionStream !== 'function') {
    throw new Error('Compiled Tailwind CSS requires browser gzip decompression support.');
  }
  const compressed = Uint8Array.from(atob(JSON.parse(payload.textContent).gz1), function (char) {
    return char.charCodeAt(0);
  });
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
  const css = await new Response(stream).text();
  const style = document.createElement('style');
  style.id = 'tailwind-compiled-css';
  style.textContent = css;
  document.head.appendChild(style);
})().catch(function (error) {
  console.error('Unable to load compiled Tailwind CSS:', error);
});
</script>`;
}

function getDeployableRootFiles() {
  return fs
    .readdirSync(ROOT_DIR)
    .filter((f) => {
      if (f === 'appsscript.json') return true;
      if (f.endsWith('.gs')) return true;
      if (f.endsWith('.html')) {
        if (/^test_/i.test(f) || /preview/i.test(f)) return false;
        return true;
      }
      return false;
    })
    .sort();
}

async function build() {
  const start = Date.now();
  const tailwindPartial = await buildTailwindPartial();
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const files = getDeployableRootFiles().concat('css_tailwind.html').sort();
  const sigHash = crypto.createHash('sha256');
  for (const lf of files) {
    if (GZIP_LAZY_FILES.has(lf)) {
      sigHash.update(lf);
      sigHash.update(fs.readFileSync(path.join(ROOT_DIR, lf)));
    }
  }
  const lazySig = sigHash.digest('hex').slice(0, 12);

  let origTotal = 0;
  let minTotal = 0;
  const stats = [];

  for (const f of files) {
    let src = f === 'css_tailwind.html'
      ? tailwindPartial
      : fs.readFileSync(path.join(ROOT_DIR, f), 'utf8');
    if (f === 'index.html') {
      src = src.replace(
        '<meta charset="UTF-8">',
        `<meta charset="UTF-8"><meta name="quickapp-build-sig" content="${lazySig}">`
      );
    }
    const origBytes = Buffer.byteLength(src, 'utf8');
    origTotal += origBytes;

    let outContent;
    if (f === 'appsscript.json') {
      outContent = JSON.stringify(JSON.parse(src));
    } else if (f.endsWith('.gs')) {
      outContent = await minifyJs(src, { isGas: true });
    } else {
      outContent = await processHtmlFile(src, f);
    }

    if (GZIP_LAZY_FILES.has(f)) {
      const b64 = zlib.gzipSync(Buffer.from(outContent, 'utf8'), { level: 9 }).toString('base64');
      // Wrap GZ1 payload in <script type="application/json"> (not <!--...-->) so GAS HtmlService preserves it.
      const gzPayload = `<script type="application/json">{"gz1":"${b64}"}</script>`;
      if (Buffer.byteLength(gzPayload, 'utf8') < Buffer.byteLength(outContent, 'utf8')) {
        outContent = gzPayload;
      }
    }

    const minBytes = Buffer.byteLength(outContent, 'utf8');
    minTotal += minBytes;
    fs.writeFileSync(path.join(OUT_DIR, f), outContent, 'utf8');
    stats.push({ file: f, origBytes, minBytes });
  }

  const savedPct = ((1 - minTotal / origTotal) * 100).toFixed(1);
  console.log(
    `Built ${files.length} files into dist-gas/ in ${Date.now() - start}ms: ` +
      `${(origTotal / 1024 / 1024).toFixed(2)} MB -> ${(minTotal / 1024 / 1024).toFixed(2)} MB (-${savedPct}%)`
  );
  return { files, origTotal, minTotal, stats, lazySig };
}

if (require.main === module) {
  build().catch((err) => {
    console.error('Build failed:', err);
    process.exit(1);
  });
}

module.exports = {
  build,
  minifyCss,
  minifyHtmlFragment,
  compactHtmlTemplateLiterals,
  optimizeGiantFlagPngs,
};
