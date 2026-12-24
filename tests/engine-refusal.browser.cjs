// Новая версия движка, которая не подошла серверам: прежняя осталась, причина и выбор — в таблице версий.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../web'), asked = [];
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname.startsWith('/api/')) {
    let raw = ''; for await (const c of req) raw += c;
    if (req.method === 'POST') asked.push([u.pathname, JSON.parse(raw)]);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(u.pathname === '/api/addons' ? { updates: globalThis.updates, zapret: {}, telegram: {} } : {})); return;
  }
  const file = path.resolve(root, '.' + (u.pathname === '/' ? '/index.html' : u.pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  let content = fs.readFileSync(file);
  if (file.endsWith('/app.js')) content = content.toString().replace(/\nboot\(\);\s*$/, '\n');
  res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' })[path.extname(file)] || 'application/octet-stream');
  res.end(content);
});
const refused = { tag: 'v27.1.1', servers: ['🇳🇱 Амстердам', 'Берлин', 'Вена'], more: 2,
  why: 'новый Xray не пускает VLESS без шифрования — попросите у владельца сервера ссылку с TLS или Reality' };
globalThis.updates = {
  core: { installed: 'v1.14.11', latest: 'v1.15.0', refused: { tag: 'v1.15.0', why: 'новая версия не запускается на этом компьютере' } },
  zapret: {}, telegram: {}, naive: {},
  xray: { installed: 'v26.3.27', latest: 'v27.1.1', refused },
  // Отказ был про прошлую версию — новая предлагается как обычно.
  mieru: { installed: 'v3.40.0', latest: 'v3.41.0', refused: { tag: 'v3.40.1', why: 'новая версия не запускается на этом компьютере' } },
};
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } }); page.setDefaultTimeout(10000);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const show = () => page.evaluate(updates => {
      ST = { os: 'windows', running: false, core: { present: true, naive: true, cronet: true, version: '1.14.11' }, download: {}, dataDir: '' };
      AD = { updates, zapret: {}, telegram: {} };
      window.renderVersions = () => main.replaceChildren(versionsCard(AD.updates)); renderVersions();
    }, globalThis.updates);
    await show();
    const row = name => page.locator('tr', { hasText: name });
    const xray = row('Xray');
    assert.equal(await xray.locator('b').innerText(), 'v27.1.1 не подошла — оставлена прежняя');
    const text = await xray.innerText();
    assert(text.includes('Перестали бы работать: «Амстердам», «Берлин», «Вена» и ещё 2'), text);
    assert(text.toLowerCase().includes(refused.why.toLowerCase()), text);
    assert(await xray.locator('.refused .why').last().isVisible(), 'причина видна сразу, а не спрятана в «i»');
    assert.equal(await row('sing-box').getByText('Перестали бы работать:').count(), 0, 'без списка серверов — только причина');
    // Неподходящая версия не зовёт обновиться: ни точкой в меню, ни кнопкой «Обновить доступные».
    await page.getByRole('button', { name: 'Обновить доступные', exact: true }).click();
    await page.waitForFunction(() => pendingComponents.size === 0);
    assert.deepEqual(asked.map(a => a[0]), ['/api/mieru/install']);
    globalThis.updates.mieru = {}; await page.evaluate(async () => { await refreshAddons(); renderVersions(); });
    assert.equal(await page.evaluate(() => { const b = document.querySelector('#navBadge'); return !b || b.hidden; }), true);
    assert.equal(await page.getByRole('button', { name: 'Обновить доступные', exact: true }).count(), 0);
    // Проверить ещё раз — обычная установка с примеркой, «Всё равно» — без неё.
    asked.length = 0;
    await xray.getByRole('button', { name: 'Проверить ещё раз', exact: true }).click();
    await page.waitForFunction(() => pendingComponents.size === 0);
    await xray.getByRole('button', { name: 'Всё равно обновить', exact: true }).click();
    await page.waitForFunction(() => pendingComponents.size === 0);
    assert.deepEqual(asked, [['/api/xray/install', {}], ['/api/xray/install', { force: true }]]);
    // Ничего не вылезает за таблицу и при узком окне.
    for (const width of [1000, 420]) {
      await page.setViewportSize({ width, height: 700 });
      const wide = await page.evaluate(() => [...document.querySelectorAll('.refused, .refused *')].filter(e => { const r = e.getBoundingClientRect(), p = e.closest('td').getBoundingClientRect(); return r.right > p.right + 1 || r.left < p.left - 1; }).length);
      assert.equal(wide, 0, `ширина ${width}`);
    }
    assert.deepEqual(errors, []);
    if (process.env.SHOT) { await page.setViewportSize({ width: 1000, height: 620 }); await page.screenshot({ path: process.env.SHOT }); }
    console.log('Engine refusal: reason, servers, no nagging, re-check and forced update: OK');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => server.close());
