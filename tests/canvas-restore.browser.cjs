// Видеодрайвер перезапустился (сон, обновление, другая видеокарта): браузер возвращает холст пустым и без масштаба.
// Ветви, глобус, график и карта серверов должны нарисоваться заново — на том же месте и того же размера.
// Run: CHROMIUM_PATH=/path/to/chromium node tests/canvas-restore.browser.cjs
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
  res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' })[path.extname(file)] || 'application/octet-stream');
  res.end(content);
});

function mount() {
  const now = Date.now() / 1000, srv = (id, name, type, host) => ({ id, name, type, host, port: 443, password: 'x' });
  S = { theme: 'pereval', accent: '', lang: 'ru', nav: 'list', mode: 'proxy', routing: 'ru-direct', layout: {}, experience: { home: 'compact', effects: 'off', sound: 'off', atmosphere: 'off' },
    servers: [srv('a', 'Нидерланды', 'vless', 'vps.example.invalid'), srv('a2', 'Нидерланды H2', 'hysteria2', 'vps.example.invalid'), srv('b', 'Очень длинное название сервера '.repeat(4), 'trojan', 'b.example.invalid')],
    selected: 'a', ruleLists: [], subscriptions: [], wl: { enabled: false }, zapret: { enabled: true, strategy: 'general' }, telegram: { enabled: true }, simple: {}, custom: null, wall: {}, ownServer: true, extraRules: '', extraOutbounds: '', override: '', dnsRemote: '1.1.1.1', dnsDirect: '', testUrl: '', testInterval: '3m', logLevel: 'info',
    share: { enabled: false, auth: true, port: 2090, password: 'x' }, panels: [{ id: 'p', type: '3x-ui', host: 'vps.example.invalid', access: 'tunnel', port: 2053, path: 'x' }],
    ownHosts: [{ id: 'host', host: 'vps.example.invalid', name: 'Мой VPS', sshPort: 22, sshUser: 'root', added: 1790000000 }],
    rules: [{ kind: 'domain', value: 'youtube.com', action: 'proxy' }, { kind: 'domain', value: 'example.ru', action: 'direct' }, { kind: 'process', value: 'chrome.exe', action: 'proxy' }] };
  ST = { running: true, starting: false, mode: 'proxy', os: 'windows', admin: false, install: true, startedAt: now - 4000, mixedPort: 2080, core: { present: true, version: '1.14', naive: true, cronet: true }, download: {}, conflicts: [], dataDir: 'C:\\Naivka' };
  PX = { selected: 's-a', autoNow: 's-a', delays: { 's-a': 38, 's-a2': 0, 's-b': 64 } }; SELF = { version: 'v2.48.0' }; APPUP = null;
  AD = { updates: {}, zapret: { installed: '72.5', running: true, strategies: ['general'], targets: [], pick: {}, trial: {} }, telegram: { installed: '1.0', running: true, port: 1443 } };
  STATS = { health: 'ok', geoReady: true, session: now - 4000, totals: [1840000000, 210000000, 420000000, 60000000, 90000000, 0, 30000000, 0], userHits: { 'domain|youtube.com': 48 },
    samples: Array.from({ length: 60 }, (_, i) => ({ t: now - 60 + i, pd: 400000 + 1000 * i, pu: 30000, dd: 120000, du: 9000, zd: 60000, zu: 1000, td: 20000, tu: 500 })),
    top: [{ host: 'youtube.com', proc: 'chrome.exe', route: 'proxy', speed: 900000, total: 90000000, cc: 'US' }, { host: 'example.ru', proc: 'chrome.exe', route: 'direct', speed: 300000, total: 9000000, cc: 'RU' }],
    delays: { a: Array.from({ length: 20 }, (_, i) => ({ t: i, ms: 30 + i })) } };
  ip.data = { running: true, proxy: { info: { countryCode: 'NL', ip: '198.51.100.24' } }, direct: { info: { countryCode: 'RU', ip: '203.0.113.1' } } };
  srvGeo.a = { info: { countryCode: 'NL', city: 'Амстердам' } };
  FRIENDS.host = { list: [{ id: 1, name: 'Аня', links: [1], until: now + 86400 * 20 }, { id: 2, name: 'Ноутбук', links: [1], paused: true }] };
  save = () => {}; saveNow = async () => true; window.calls = [];
  const conns = [['youtube.com', 'proxy'], ['example.ru', 'direct'], ['example.org', 'proxy']].map(([host, route], i) => ({ id: String(i), host, route, proc: 'chrome.exe', up: 100, down: 900, start: new Date().toISOString() }));
  api = async (url, body) => {
    calls.push({ url, body });
    if (url.startsWith('/api/stats')) return STATS; if (url === '/api/state') return ST; if (url === '/api/proxies') return PX; if (url.startsWith('/api/addons')) return AD;
    if (url === '/api/settings') return S; if (url.startsWith('/api/smart')) return { direct: 0, proxy: 0, recent: [] }; if (url === '/api/lists') return []; if (url.startsWith('/api/connections')) return { connections: conns };
    if (url === '/api/share') return { ips: [], port: 2090 }; if (url === '/api/routing/summary') return { quic: true, server: true, direct: false, final: 'proxy', mode: 'proxy', custom: false };
    return {};
  };
  view = 'overview'; main.replaceChildren(viewOverview()); applyTheme(); applySections(); updateStatusNow();
}

// Где на холсте есть краска (в пикселях холста) и какой у него масштаб.
const ink = (p, selector) => p.evaluate(selector => {
  const cv = document.querySelector(selector), ctx = cv.getContext('2d'), d = ctx.getImageData(0, 0, cv.width, cv.height).data;
  let l = Infinity, t = Infinity, r = -1, b = -1;
  for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) if (d[(y * cv.width + x) * 4 + 3] > 40) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
  return { box: r < 0 ? null : [l, t, r, b], w: cv.width, h: cv.height, css: [cv.clientWidth, cv.clientHeight], scale: ctx.getTransform().a };
}, selector);
const wait = (p, ms = 350) => p.waitForTimeout(ms);
// То же, что делает браузер после сбоя: холст стёрт, настройки сброшены, пришло событие.
const crash = (p, selector) => p.evaluate(selector => {
  const cv = document.querySelector(selector); cv.dispatchEvent(new Event('contextlost', { cancelable: true }));
  cv.getContext('2d').reset(); cv.dispatchEvent(new Event('contextrestored'));
}, selector);

async function survives(p, name, selector, scaled) {
  await p.waitForSelector(selector); await wait(p);
  const before = await ink(p, selector); assert(before.box, `${name}: nothing is drawn before the failure`);
  if (scaled) assert.equal(before.scale, 1.25, `${name}: the canvas must follow the 125 % screen`);
  await crash(p, selector); await wait(p);
  const after = await ink(p, selector); assert(after.box, `${name}: stays empty after the driver restarts`);
  if (scaled) assert.equal(after.scale, 1.25, `${name}: forgets its scale after the driver restarts`);
  const off = Math.max(...before.box.map((v, i) => Math.abs(v - after.box[i])));
  assert(off <= .03 * before.w, `${name}: moved by ${off} px after the driver restarts (${before.box} -> ${after.box})`);
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
  try {
    // «reduce» — кадры рисуются только по требованию: без события холст так и остался бы пустым.
    await Promise.all(['reduce', 'no-preference'].map(async reducedMotion => {
      const p = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.25, reducedMotion }), errors = [];
      p.on('pageerror', e => errors.push(e.stack));
      await p.goto(`http://127.0.0.1:${server.address().port}`); await p.evaluate(mount); await p.evaluate(motion => { if (motion !== 'reduce') { S.experience.effects = 'full'; applyTheme(); } }, reducedMotion);
      const say = name => `${name} (${reducedMotion})`;
      await wait(p, 1500); // ветви вырастают при подключении
      await survives(p, say('branches'), '.br-canvas', true);
      await survives(p, say('chart'), '.ins-chart', true);
      // Окно перенесли на экран с другим масштабом: ветви остаются чёткими и на своих местах.
      const cdp = await p.context().newCDPSession(p);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1.5, mobile: false });
      await p.evaluate(() => updateStatusNow()); await wait(p, 600);
      assert.equal(await p.evaluate(() => devicePixelRatio), 1.5);
      const moved = await ink(p, '.br-canvas'); assert.equal(moved.scale, 1.5, say('branches') + ': must follow another screen'); assert(Math.abs(moved.w - moved.css[0] * 1.5) <= 2);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1.25, mobile: false });
      await p.evaluate(() => go('diag'));
      await p.evaluate(() => { const b = document.querySelector('#globeBox'); for (let e = b; e; e = e.parentElement) if (e.tagName === 'DETAILS') e.open = true; b.scrollIntoView(); });
      await survives(p, say('globe'), '#globeBox canvas', true);
      await p.evaluate(() => Companion.map());
      await survives(p, say('server map'), '.fleet-map canvas', false);
      assert.deepEqual(errors, []); await p.close();
    }));
    console.log('Canvases come back after a video driver restart, at the same place and scale: OK');
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
