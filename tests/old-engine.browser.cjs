// Окно в Chrome, Edge и Opera на движке 109 — последнем для Windows 7 и 8. Он не смешивает цвета (color-mix):
// Naivka подставляет обычный цвет, иначе у уведомлений нет подложки и текст сливается с картиной.
// Как эти уведомления читаются в каждой теме, смотрит hints.browser.cjs, ветви — branch-shape.browser.cjs.
// Настоящий движок 109 здесь не нужен: странице говорим, что color-mix не поддерживается.
// Run: CHROMIUM_PATH=/path/to/chromium node tests/old-engine.browser.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..', 'web');

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  let content = fs.readFileSync(file);
  if (file.endsWith('/app.js')) content = content.toString().replace(/\nboot\(\);\s*$/, '\n');
  res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2' })[path.extname(file)] || 'application/octet-stream');
  res.end(content);
});

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
  try {
    const p = await browser.newPage({ viewport: { width: 1180, height: 820 } }), errors = [];
    p.on('pageerror', e => errors.push(e.message)); p.setDefaultTimeout(15000);
    await p.addInitScript(() => { const real = CSS.supports; CSS.supports = (...a) => !a.join().includes('color-mix') && real.apply(CSS, a); });
    await p.goto(`http://127.0.0.1:${server.address().port}/`);

    const text = await p.evaluate(() => [
      'background: color-mix(in srgb, var(--surface) 80%, transparent);',
      'background: linear-gradient(90deg, color-mix(in srgb, var(--c) 12%, transparent), color-mix(in oklab, var(--a) 60%, color-mix(in srgb, red 30%, var(--b))));',
      'border: 1px solid color-mix(in srgb, var(--warn) 45%, var(--line));',
      'color: color-mix(in srgb, var(--ink) 40%, transparent); border-color: color-mix(in srgb, var(--ink) 40%, transparent);',
      'background: color-mix(in srgb, red, var(--b) 80%);',
    ].map(v => OldEngine.plain(v)));
    assert.deepEqual(text, [
      'background: var(--surface);',
      'background: linear-gradient(90deg, transparent, var(--a));',
      'border: 1px solid var(--line);',
      'color: var(--ink); border-color: transparent;', // надпись остаётся видимой
      'background: var(--b);',
    ]);
    assert(await p.evaluate(() => CATS.every(c => !c[2].includes('color-mix'))), 'цвета графиков тоже без смешивания');

    const left = await p.evaluate(() => {
      const out = [], walk = list => { for (const r of list) { if (r instanceof CSSSupportsRule) continue; if (r.style?.cssText.includes('color-mix(')) out.push(r.cssText.slice(0, 120)); if (r.cssRules) walk(r.cssRules); } };
      for (const s of document.styleSheets) walk(s.cssRules); return out;
    });
    assert.deepEqual(left, [], 'осталось смешивание цветов');

    assert.deepEqual(errors, []);
    console.log('Colours without color-mix (Windows 7 browsers): OK');
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
