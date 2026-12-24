// Всё на своих местах: во всех темах, разделах и размерах окна текст не обрезан, не вылезает за свою плашку,
// ничто ни на что не ложится и не уходит за окно, а каждая линия выходит из своего начала и приходит в свой конец.
// Настоящее окно с локальной заглушкой API; у каждой темы своя страница, проверки идут одновременно.
// Run: CHROMIUM_PATH=/path/to/chromium node tests/fit.browser.cjs   (THEME=gold — только одна тема)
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
  res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp' })[path.extname(file)] || 'application/octet-stream');
  res.end(content);
});

function mount() {
  const now = Date.now() / 1000, srv = (id, name, type, host) => ({ id, name, type, host, port: 443, password: 'x' });
  window.NAIVKA_HOST = {};
  S = { theme: 'pereval', accent: '', lang: 'ru', nav: 'list', mode: 'proxy', routing: 'ru-direct', layout: {}, experience: { home: 'compact', effects: 'off', sound: 'off', atmosphere: 'off', diagram: 'branches' },
    servers: [srv('a', 'Нидерланды', 'vless', 'nl.example.invalid'), srv('a2', 'Нидерланды H2', 'hysteria2', 'nl.example.invalid'), srv('b', 'Германия', 'trojan', 'de.example.invalid'), srv('c', 'Финляндия', 'naive', 'fi.example.invalid')],
    selected: 'a', ruleLists: [], subscriptions: [], wl: { enabled: false }, zapret: { enabled: true, strategy: 'general' }, telegram: { enabled: true }, simple: {}, wall: {}, ownServer: true, mascot: true, achievements: false,
    custom: { bg: '#101216', panel: '#1B1F24', ink: '#F2F4F5', direct: '#5BB0F0', font: '' }, showIp: true, killSwitch: true, watchdog: true, smartDirect: true, mixedPort: 2080,
    extraRules: '', extraOutbounds: '', override: '', dnsRemote: '1.1.1.1', dnsDirect: 'https://dns.example/dns-query', testUrl: 'https://example.com', testInterval: '3m', logLevel: 'info',
    share: { enabled: false, auth: true, port: 2090, password: 'x' }, panels: [{ id: 'p', type: '3x-ui', host: 'nl.example.invalid', access: 'tunnel', port: 2053, path: 'x' }],
    ownHosts: [{ id: 'host', host: 'nl.example.invalid', name: 'Мой VPS', sshPort: 22, sshUser: 'root', added: 1790000000 }],
    rules: [{ kind: 'domain', value: 'youtube.com', action: 'proxy' }, { kind: 'domain', value: 'gosuslugi.ru', action: 'direct' }] };
  ST = { running: true, starting: false, mode: 'proxy', os: 'windows', admin: false, install: true, startedAt: now - 4000, mixedPort: 2080, core: { present: true, version: '1.14', naive: true, cronet: true }, download: {}, conflicts: [], dataDir: 'C:\\Naivka' };
  PX = { selected: 's-a', autoNow: 's-a', delays: { 's-a': 38, 's-a2': 52, 's-b': 64, 's-c': 112 } }; SELF = { version: 'v2.50.0' }; APPUP = null;
  AD = { updates: {}, zapret: { installed: '72.5', running: true, strategies: ['general'], targets: [], pick: {}, trial: {} }, telegram: { installed: '1.0', running: true, port: 1443 } };
  const top = [['youtube.com', 'chrome.exe', 'proxy'], ['discord.com', 'Discord.exe', 'proxy'], ['vk.com', 'chrome.exe', 'direct'], ['github.com', 'Code.exe', 'proxy'], ['yandex.ru', 'browser.exe', 'direct'], ['rutracker.org', 'chrome.exe', 'zapret'], ['telegram.org', 'Telegram.exe', 'tg'], ['twitch.tv', 'chrome.exe', 'proxy'], ['spotify.com', 'Spotify.exe', 'proxy'], ['instagram.com', 'chrome.exe', 'zapret']];
  STATS = { health: 'ok', session: now - 4000, totals: [1840000000, 210000000, 420000000, 60000000, 90000000, 0, 30000000, 0], userHits: { 'domain|youtube.com': 48 },
    samples: Array.from({ length: 60 }, (_, i) => ({ t: now - 60 + i, pd: 400000 + 1000 * i, pu: 30000, dd: 120000, du: 9000, zd: 60000, zu: 1000, td: 20000, tu: 500 })),
    top: top.map(([host, proc, route], i) => ({ host, proc, route, speed: 900000 - i * 80000, total: 90000000 - i * 8000000 })),
    delays: { a: Array.from({ length: 20 }, (_, i) => ({ t: i, ms: 30 + i })) } };
  ip.data = { running: true, proxy: { info: { country: 'Нидерланды', countryCode: 'NL', ip: '198.51.100.24' } }, direct: { info: { country: 'Россия', countryCode: 'RU', ip: '203.0.113.1' } } };
  FRIENDS.host = { list: [{ id: 1, name: 'Аня', links: [1], until: now + 86400 * 20 }, { id: 2, name: 'Ноутбук', links: [1], paused: true }] };
  save = () => {}; saveNow = async () => true; window.hostCmd = () => {};
  const conns = [['youtube.com', 'proxy'], ['yandex.ru', 'direct'], ['github.com', 'proxy']].map(([host, route], i) => ({ id: String(i), host, route, proc: 'chrome.exe', up: 100, down: 900, start: new Date().toISOString() }));
  api = async url => {
    if (url.startsWith('/api/stats')) return STATS; if (url === '/api/state') return ST; if (url === '/api/proxies') return PX; if (url.startsWith('/api/addons')) return AD;
    if (url === '/api/settings') return S; if (url.startsWith('/api/smart')) return { direct: 34, proxy: 12, recent: [] }; if (url === '/api/lists') return []; if (url.startsWith('/api/connections')) return { connections: conns };
    if (url === '/api/share') return { ips: [], port: 2090 }; if (url === '/api/routing/summary') return { quic: true, server: true, direct: false, final: 'proxy', mode: 'proxy', custom: false };
    return {};
  };
}

// Осмотр того, что сейчас на экране. Возвращает список замечаний.
function look() {
  const top = [...document.querySelectorAll('dialog[open]')].pop(), W = innerWidth, H = innerHeight, out = new Set();
  const name = e => (e.id ? '#' + e.id : e.tagName.toLowerCase()) + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).slice(0, 3).join('.') : '');
  const shown = e => !e.closest('script, style, option, noscript, .scene, .pet, [inert]') && (!top || top.contains(e)) && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const head = e => !!e.closest('.view > .title-row:first-child, .view > h1:first-child, .view > .settings-topbar:first-child, .drawer-close');
  const drawer = document.querySelector('#drawer.open'), band = drawer ? drawer.getBoundingClientRect().top + parseFloat(getComputedStyle(drawer).paddingTop) : 0;
  const under = (e, r) => band && e.closest('#drawerBody') && !head(e) && (r.top + r.bottom) / 2 < band; // прокручено под шапку
  const cross = (a, b) => [Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)];
  const solid = c => !/^rgba\(.*, 0\)$/.test(c.backgroundColor) || c.borderTopWidth !== '0px' && [c.borderTopStyle, c.borderBottomStyle, c.borderLeftStyle].every(v => v !== 'none');
  const texts = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); // air ниже — запас шрифта над и под буквами
  for (let n; n = walk.nextNode();) {
    const s = n.nodeValue.trim().slice(0, 40), e = n.parentElement; if (!s || !shown(e) || e.tagName === 'KBD') continue;
    const own = getComputedStyle(e), air = Math.max(4, parseFloat(own.fontSize) * .16); if (/inset\(50%\)/.test(own.clipPath) || own.position === 'absolute' && e.offsetWidth <= 1 || e.closest('.lbl')?.offsetWidth <= 1) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    let rects = [...range.getClientRects()].filter(r => r.width > 1 && r.height > 1 && !under(e, r)), clip = { left: -1e6, top: -1e6, right: 1e6, bottom: 1e6 }, scrolls = false;
    for (let a = e; a && a !== document.body; a = a.parentElement) {
      const c = getComputedStyle(a), r = a.getBoundingClientRect(), hard = v => /hidden|clip/.test(v);
      if (c.overflowX !== 'visible' || c.overflowY !== 'visible') {
        if (!scrolls && a.id !== 'drawer') for (const q of rects) {
          if (hard(c.overflowX) && c.textOverflow !== 'ellipsis' && c.display !== '-webkit-box' && (q.right > r.right + 1.5 || q.left < r.left - 1.5) && q.right > 0 && q.left < W) out.add(`обрезан: «${s}» ${name(e)} в ${name(a)}`);
          if (hard(c.overflowY) && c.webkitLineClamp === 'none' && !head(e) && (q.bottom > r.bottom + air || q.top < r.top - air) && q.bottom > 0 && q.top < H) out.add(`обрезан: «${s}» ${name(e)} в ${name(a)}`);
        }
        if (/auto|scroll/.test(c.overflowX + c.overflowY)) scrolls = true;
        if (c.overflowX !== 'visible') { clip.left = Math.max(clip.left, r.left); clip.right = Math.min(clip.right, r.right); }
        if (c.overflowY !== 'visible') { clip.top = Math.max(clip.top, r.top); clip.bottom = Math.min(clip.bottom, r.bottom); }
      }
      if (c.position === 'fixed') break;
    }
    rects = rects.map(r => ({ left: Math.max(r.left, clip.left), top: Math.max(r.top, clip.top), right: Math.min(r.right, clip.right), bottom: Math.min(r.bottom, clip.bottom) })).filter(r => r.right - r.left > 2 && r.bottom - r.top > 4 && r.bottom > 0 && r.top < H);
    for (const r of rects) {
      texts.push({ s, e, r });
      if (r.right > W + 1 || r.left < -1) out.add(`за окном: «${s}» ${name(e)}`);
      // Прозрачный график лежит поверх своей подписи (он ловит указатель) — это не помеха.
      const key = e.closest('button')?.getBoundingClientRect(); if (key && (r.left < key.left - .5 || r.right > key.right + .5)) out.add(`шире своей кнопки: «${s}» ${name(e)}`);
      const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2, t = x > 0 && x < W && y > 0 && y < H && document.elementFromPoint(x, y);
      if (t && !e.contains(t) && !t.contains(e) && !t.closest('label')?.contains(e) && !t.closest('.bent')?.contains(e) && !t.closest('.scene, .toast') && e.id !== 'chartMax') out.add(`закрыт: «${s}» ${name(e)} — сверху ${name(t)}`);
      for (let a = e; a && a !== document.body; a = a.parentElement) { // ближайшая плашка с фоном или рамкой
        const c = getComputedStyle(a); if (c.position === 'fixed' || /auto|scroll/.test(c.overflowX + c.overflowY)) break;
        if (!solid(c) || c.display === 'inline') continue;
        const b = a.getBoundingClientRect(); if (r.right > b.right + 1 || r.left < b.left - 1 || r.bottom > b.bottom + 3 || r.top < b.top - 3) out.add(`вылез: «${s}» ${name(e)} из ${name(a)}`);
        break;
      }
    }
  }
  texts.forEach((a, i) => { for (const b of texts.slice(i + 1)) if (a.e !== b.e) { const [dx, dy] = cross(a.r, b.r); if (dx > 2 && dy > 5) out.add(`наложение: «${a.s}» и «${b.s}» ${name(a.e)}, ${name(b.e)}`); } });
  // Плашка (всё, у чего свой фон или рамка) стоит внутри той карточки, в которой лежит.
  for (const e of document.querySelectorAll('#main *, #drawerBody *, dialog[open] *')) {
    if (e.closest('svg') || !shown(e)) continue; const c = getComputedStyle(e), r = e.getBoundingClientRect(); if (r.width < 8 || r.height < 8 || c.display === 'inline' || c.position === 'fixed' || !solid(c) || under(e, r)) continue;
    for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
      const q = getComputedStyle(a); if (q.position === 'fixed' || /auto|scroll|hidden|clip/.test(q.overflowX + q.overflowY)) break;
      if (!solid(q) || q.display === 'inline') continue;
      const b = a.getBoundingClientRect(); if (r.right > b.right + 2 || r.left < b.left - 2 || r.bottom > b.bottom + 2 || r.top < b.top - 2) out.add(`торчит: ${name(e)} из ${name(a)}`);
      break;
    }
  }
  const scroller = (e, axis) => { for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (/auto|scroll/.test(getComputedStyle(a)['overflow' + axis])) return true; return false; };
  const keys = [...document.querySelectorAll('button, input:not([type=file]), select, textarea, .btn, summary, a[href]')].filter(shown).map(e => ({ e, r: e.getBoundingClientRect() }))
    .filter(({ e, r }) => r.width > 2 && r.height > 2 && r.right > 1 && r.left < W - 1 && r.bottom > 1 && r.top < H - 1 && !under(e, r));
  for (const { e, r } of keys) if ((r.right > W + 1 || r.left < -1) && !scroller(e, 'X') || (r.bottom > H + 1 || r.top < -1) && !scroller(e, 'Y')) out.add(`за окном: ${name(e)} «${(e.title || e.textContent).trim().slice(0, 30)}»`);
  keys.forEach((a, i) => { for (const b of keys.slice(i + 1)) {
    if (head(a.e) !== head(b.e) || a.e.contains(b.e) || b.e.contains(a.e) || a.e.closest('label') && a.e.closest('label') === b.e.closest('label')) continue;
    const [dx, dy] = cross(a.r, b.r); if (dx <= 3 || dy <= 3) continue;
    const t = document.elementFromPoint(Math.max(a.r.left, b.r.left) + dx / 2, Math.max(a.r.top, b.r.top) + dy / 2);
    if (t && (a.e.contains(t) || b.e.contains(t))) out.add(`кнопки друг на друге: ${name(a.e)} и ${name(b.e)}`);
  } });
  if (document.documentElement.scrollWidth > W + 1) out.add('страница шире окна');
  return [...out];
}

// Дороги главного экрана: по закрашенным точкам холста от торцов каждой таблички (кружка) можно дойти до кнопки
// и до «Интернета». Метки и счётчики стоят на самой дороге — через них путь тоже идёт.
function roads() {
  const cv = document.querySelector('#lanesBox .br-canvas'), box = cv.getBoundingClientRect(), k = cv.width / box.width, W = cv.width, H = cv.height, out = [];
  const px = cv.getContext('2d').getImageData(0, 0, W, H).data, ink = new Uint8Array(W * H); for (let i = 0; i < ink.length; i++) ink[i] = px[i * 4 + 3] > 40 ? 1 : 0;
  const rel = r => ({ l: (r.left - box.left) * k, t: (r.top - box.top) * k, r: (r.right - box.left) * k, b: (r.bottom - box.top) * k });
  const disc = r => ({ x: (r.l + r.r) / 2, y: (r.t + r.b) / 2, r: (r.r - r.l) / 2 });
  const pano = !!cv.closest('.panorama'), rect = e => rel(e.getBoundingClientRect());
  const start = disc(rect(document.querySelector(pano ? '#homeConnect' : '#connectBtn'))), end = disc(rect(document.querySelector('.br-node[data-key="net"] .br-disc')));
  const inside = [];
  if (pano && !['gold', 'blocks'].includes(document.documentElement.dataset.skin)) for (let a = 0; a < 6.28; a += .02) for (const q of [.3, .6, .9]) { const x = Math.round(start.x + Math.cos(a) * start.r * q), y = Math.round(start.y + Math.sin(a) * start.r * q); if (x >= 0 && y >= 0 && x < W && y < H && ink[y * W + x]) inside.push(q); }
  if (inside.length) out.push(`дорога заходит на кнопку (${inside.length})`);
  for (const e of document.querySelectorAll('.br-leaf[data-hidden="false"], .br-more')) { const r = rect(e); for (let y = Math.max(0, r.t | 0); y < Math.min(H, r.b); y++) for (let x = Math.max(0, r.l | 0); x < Math.min(W, r.r); x++) ink[y * W + x] = 1; }
  const near = (x, y, d) => Math.hypot(x - d.x, y - d.y) <= d.r + 5 * k;
  const reach = (x0, y0, goal) => {
    const seen = new Uint8Array(W * H), todo = [], R = Math.ceil(5 * k);
    for (let y = Math.max(0, Math.round(y0) - R); y <= Math.min(H - 1, y0 + R); y++) for (let x = Math.max(0, Math.round(x0) - R); x <= Math.min(W - 1, x0 + R); x++) if (ink[y * W + x]) { seen[y * W + x] = 1; todo.push(x, y); }
    if (!todo.length) return 'у торца нет дороги';
    while (todo.length) {
      const y = todo.pop(), x = todo.pop(); if (near(x, y, goal)) return '';
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const X = x + dx, Y = y + dy, i = Y * W + X; if (X >= 0 && Y >= 0 && X < W && Y < H && ink[i] && !seen[i]) { seen[i] = 1; todo.push(X, Y); } }
    }
    return 'дорога оборвана';
  };
  const nodes = [...document.querySelectorAll('.br-node.route-node')];
  for (const e of nodes) {
    // Табличка на картине изогнута: её торцы — концы линии, по которой идёт надпись.
    const r = rect(pano ? e : e.querySelector('.br-disc')), y = (r.t + r.b) / 2, line = e.querySelector('.bend > path:not(.bend-back)[d]'), m = line?.getScreenCTM();
    const [a, b] = line ? [0, line.getTotalLength()].map(l => { const p = line.getPointAtLength(l).matrixTransform(m); return [(p.x - box.left) * k, (p.y - box.top) * k]; }) : [[r.l, y], [r.r, y]];
    const from = reach(a[0] - 2 * k, a[1], start); if (from) out.push(`${e.dataset.key} ↔ кнопка: ${from}`);
    if (e.dataset.key === 'tg') continue;
    const to = reach(b[0] + 2 * k, b[1], end); if (to) out.push(`${e.dataset.key} ↔ Интернет: ${to}`);
  }
  if (nodes.length < 3) out.push('на схеме мало дорог: ' + nodes.map(e => e.dataset.key));
  return out;
}

// Орбита, дерево и дорога «Обхода» нарисованы линиями SVG: концы линии лежат на краю своих элементов.
function lines() {
  const out = [], on = (p, r, what, gap = 5) => { const d = Math.hypot(Math.max(r.left - p.x, 0, p.x - r.right), Math.max(r.top - p.y, 0, p.y - r.bottom)); if (d > gap) out.push(`${what}: ${Math.round(d)} px мимо`); };
  const ends = l => { const m = l.getScreenCTM(); return [l.getPointAtLength(0), l.getPointAtLength(l.getTotalLength())].map(p => p.matrixTransform(m)); };
  for (const l of document.querySelectorAll('.route-lines [data-direction="base"]')) {
    const [a, b] = ends(l), card = document.querySelector(`.route-group[data-route="${l.dataset.route}"]`);
    on(a, document.querySelector('#connectBtn').getBoundingClientRect(), `${l.dataset.route}: начало у кнопки`); on(b, card.getBoundingClientRect(), `${l.dataset.route}: конец у карточки`);
  }
  for (const road of document.querySelectorAll('.road')) {
    if (!road.checkVisibility()) continue;
    const marks = [...road.querySelectorAll('.rd-mark')].map(e => e.getBoundingClientRect()), pc = road.querySelector('.rd-pc').getBoundingClientRect(), into = road.querySelector('.rd-in').getBoundingClientRect(), gate = road.querySelector('.rd-gate').getBoundingClientRect();
    on({ x: into.left, y: into.top + into.height / 2 }, pc, 'дорога от компьютера'); on({ x: into.right, y: into.top + into.height / 2 }, gate, 'дорога к шлагбауму');
    road.querySelectorAll('.rd-fork .rd-line').forEach((l, i) => { const [a, b] = ends(l); on(a, gate, `ветка ${i}: начало у шлагбаума`); on(b, marks[i], `ветка ${i}: конец у таблички`); });
    road.querySelectorAll('.rd-over .rd-line').forEach(l => { const [a, b] = ends(l); on(a, pc, 'объезд: начало у компьютера', 14); on(b, marks[0], 'объезд: конец у таблички', 14); });
  }
  return out;
}

const SIZES = [[1180, 820], [760, 560], [633, 467]]; // обычное окно, самое маленькое и самое маленькое при размере 120 %
const VIEWS = ['overview', 'servers', 'bypass', 'rules', 'diag', 'settings', 'own'];
const DIALOGS = { add: () => { go('servers'); addConnectionDialog(); }, edit: () => { go('servers'); editServer(S.servers[0]); }, links: () => { go('servers'); importLinksDialog(); } };

async function check(browser, theme) {
  const p = await browser.newPage({ viewport: { width: 1180, height: 820 } }), found = [], errors = [], fonts = new Set(); p.setDefaultTimeout(20000);
  p.on('pageerror', e => errors.push(theme + ': ' + e.stack));
  await p.goto(`http://127.0.0.1:${server.address().port}`);
  for (const f of [mount, look, roads, lines]) await p.addScriptTag({ content: f.toString() });
  await p.evaluate(() => mount()); let seen = 0;
  // Ждём, пока страница нарисует три кадра. Chromium без экрана изредка перестаёт присылать кадры одной из страниц —
  // тогда будим её снимком и ждём ещё раз.
  const frames = async () => {
    for (let i = 0; i < 5; i++) {
      if (await p.evaluate(() => Promise.race([new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))), new Promise(r => setTimeout(r, 2000, false))]))) return;
      await p.screenshot();
    }
    throw new Error(theme + ': страница не рисует кадры');
  };
  // Раздел осматриваем целиком: пролистываем сверху вниз.
  const inspect = async at => {
    const [full, visible] = await p.evaluate(() => { const b = window.scroller = document.querySelector('dialog[open]') || document.querySelector('#drawer.open #drawerBody') || document.querySelector('#main'); return [b.scrollHeight, b.clientHeight]; });
    for (let y = 0; y < full; y += Math.max(200, visible - 120)) { await p.evaluate(y => { scroller.scrollTop = y; }, y); await frames(); seen++; found.push(...(await p.evaluate(() => look())).map(m => `${at}: ${m}`)); if (full <= visible + 2) break; }
  };
  const home = async (diagram = 'branches', mode = 'compact') => {
    await p.evaluate(([diagram, mode]) => { Object.assign(S.experience, { diagram, home: mode }); view = 'overview'; document.querySelector('#drawer').hidden = true; main.removeAttribute('inert'); main.replaceChildren(viewOverview()); applyTheme(); applySections(); updateStatusNow(); renderLive(); renderLanes(); }, [diagram, mode]);
    await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(150); await frames();
  };
  for (const density of ['compact', 'roomy']) for (const [width, height] of SIZES) {
    const at = `${theme}, ${density}, ${width}×${height}`;
    await p.setViewportSize({ width, height }); await p.evaluate(([theme, density]) => { S.theme = theme; S.experience.density = density; applyTheme(); }, [theme, density]);
    await home();
    assert.equal(await p.evaluate(() => document.documentElement.dataset.density), density);
    fonts.add(await p.evaluate(() => getComputedStyle(document.querySelector('#statusTitle')).fontFamily));
    await p.waitForFunction(() => roads().length === 0, null, { timeout: 4000 }).catch(() => {}); // дороги вырастают за долю секунды
    found.push(...(await p.evaluate(() => roads())).map(m => `${at}, дороги: ${m}`));
    for (const v of VIEWS) {
      if (v !== 'overview') { await p.evaluate(v => go(v), v); await p.waitForSelector('#drawer.open #drawerBody .view'); await p.waitForTimeout(120); }
      await inspect(`${at}, ${v}`);
      if (v === 'bypass') found.push(...(await p.evaluate(() => lines())).map(m => `${at}, обход: ${m}`));
    }
    if (width < 800) for (const [d, open] of Object.entries(DIALOGS)) { await p.evaluate(open); await p.waitForSelector('dialog[open]'); await p.waitForTimeout(250); await inspect(`${at}, окно ${d}`); await p.evaluate(() => document.querySelector('dialog[open]').close()); }
    if (density === 'compact') for (const diagram of ['branches', 'orbit', 'tree']) {
      if (theme === 'blocks' && diagram === 'branches' || width < 700) continue; // в «Пикселях» полная схема — сетка из клеток
      await home(diagram, 'full');
      const bad = () => p.evaluate(d => d === 'branches' ? roads() : lines(), diagram);
      for (let i = 0; i < 20 && (await bad()).length; i++) await p.waitForTimeout(100);
      found.push(...(await bad()).map(m => `${at}, полная схема ${diagram}: ${m}`));
    }
  }
  assert.equal(fonts.size, 1, `${theme}: у заголовка один и тот же шрифт в обоих видах: ${[...fonts]}`);
  await p.close(); return { found, errors, seen };
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const all = await Promise.all((process.env.THEME ? [process.env.THEME] : ['pereval', 'dark', 'atlas', 'gold', 'blocks', 'custom']).map(t => check(browser, t)));
    assert.deepEqual(all.flatMap(a => a.errors), []);
    const found = all.flatMap(a => a.found); assert.deepEqual([...new Set(found)], [], 'всё на своих местах');
    console.log(`fit: ${all.reduce((n, a) => n + a.seen, 0)} экранов — ничего не обрезано, не перекрыто и не вышло за рамки; все дороги начинаются и кончаются на своих местах`);
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
