// Сцены всех тем (web/scene.js, scene-art.js, scene.css, scene-art.css) на настоящем запуске окна с локальной
// заглушкой API: рисунок стоит ровно на кнопке, кнопка остаётся кнопкой, картина не мешает, когда не нужна.
// Run: CHROMIUM_PATH=/path/to/chromium node tests/scene.browser.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..', 'web');

const base = {
  theme: 'pereval', perevalAccent: '', accent: '#B6E35A', lang: 'ru', nav: 'list', mode: 'proxy', routing: 'ru-direct',
  servers: [{ id: 'a1', name: 'Нидерланды', type: 'naive', host: 'nl.example.invalid', port: 443, username: 'u', password: 'p' }],
  rules: [], ruleLists: [], subscriptions: [], selected: 'auto', achievements: false, mascot: false,
  mixedPort: 2080, dnsRemote: '1.1.1.1', dnsDirect: 'https://common.dot.dns.yandex.net/dns-query',
  testUrl: 'https://example.com', testInterval: '3m', logLevel: 'info', experience: { effects: 'off' },
  extraOutbounds: '', extraRules: '', override: '', ownServer: true, wall: {}, zapret: { enabled: true, strategy: 'general' }, telegram: {}, wl: {},
  share: { enabled: false, auth: true, port: 2090, password: 'x' }, simple: { enabled: false, use: 'both' },
};
// У каждой темы своё окно и своя заглушка: проверки идут одновременно и не мешают друг другу.
function backend() {
  let settings = JSON.parse(JSON.stringify(base));
  const state = { running: false, starting: false, admin: true, os: 'windows', core: { present: true, version: '1.14', naive: true, cronet: true }, download: {}, dataDir: 'C:\\Naivka', mixedPort: 2080 };
  const addons = { zapret: { installed: '72.5', running: false, strategies: ['general'], targets: [], pick: {}, trial: {} }, telegram: {}, updates: { zapret: {}, telegram: {}, core: {}, naive: {}, mieru: {}, xray: {} } };
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      if (req.method === 'POST') calls.push([url.pathname, body]);
      if (url.pathname === '/api/settings' && req.method === 'POST') settings = body;
      if (url.pathname === '/api/select') settings.selected = body.id;
      if (url.pathname === '/api/connect') state.running = true;
      if (url.pathname === '/api/disconnect') state.running = false;
      // Первая проверка подозревает zapret, без него выясняется, что помогает маскировка.
      const diag = { id: body.id, ok: false, verdict: 'zapret?', title: 'Соединение обрывается в самом начале', advice: 'Проверьте без zapret.', action: body.withoutZapret ? 'fragment' : 'nozapret',
        steps: [{ name: 'Запрос через сервер', ok: false, text: 'нет ответа' }, { name: 'Адрес и порт', ok: true, text: 'отвечает, 40 мс' }, { name: 'Начало шифрования', ok: false, text: 'соединение оборвалось' }] };
      const result = { '/api/server/diagnose': diag, '/api/settings': settings, '/api/state': state, '/api/addons': addons, '/api/proxies': { running: state.running, selected: settings.selected === 'auto' ? 'auto' : 's-' + settings.selected, autoNow: 's-a1', delays: { 's-a1': 42, 's-b2': 95 } } }[url.pathname] || {};
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(result)); return;
    }
    const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp' })[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  return { server, state, calls, use: v => { settings = v; } };
}

// Рисунок, который стоит на кнопке: пока выключено и когда включено.
const ART = { pereval: ['.moon', '.sun'], blocks: ['.moon', '.sun'], gold: ['.gem', '.gem'], dark: ['.disc', '.disc'], atlas: ['.disc', '.disc'], custom: ['.disc', '.disc'] };
const SCENE = { pereval: 'pereval', dark: 'flow', atlas: 'atlas', gold: 'gold', blocks: 'blocks', custom: 'custom' };
const RIDER = { pereval: 'cabin-ride', dark: 'packet-run', atlas: 'walker-go', gold: 'city-lights', blocks: 'sun-blink', custom: 'halo-breathe' };

// Где кнопка и где рисунок (середина и радиус), и что лежит сверху в середине кнопки.
const places = (p, art) => p.evaluate(art => {
  const simple = !document.getElementById('simple').hidden;
  const b = document.querySelector(simple ? '#simplePower' : '#homeConnect'), r = b.getBoundingClientRect();
  const mid = q => { const e = document.querySelector('.scene ' + q).getBoundingClientRect(); return [e.left + e.width / 2, e.top + e.height / 2, e.width / 2]; };
  const x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y);
  return { button: [x, y, r.width / 2], off: mid(art[0]), on: mid(art[1]), hit: !!top && (top === b || b.contains(top)), name: b.getAttribute('aria-label') || b.textContent,
    state: document.body.dataset.state, scene: document.documentElement.dataset.scene, drawn: document.querySelector('.scene').dataset.art };
}, art);
const same = (a, b, what) => a.forEach((v, i) => assert(Math.abs(v - b[i]) < 1.5, `${what}: ${a.map(Math.round)} и ${b.map(Math.round)}`));
const settled = p => p.waitForFunction(() => { const s = document.querySelector('.scene'); return s && !s.classList.contains('still') && !s.getAnimations({ subtree: true }).some(a => a instanceof CSSTransition); });
const running = p => p.evaluate(() => document.querySelector('.scene').getAnimations({ subtree: true }).filter(a => a.playState === 'running' && a instanceof CSSAnimation).map(a => a.animationName));
const errors = [];

async function check(browser, theme) {
  const { server, state, calls, use } = backend(), art = ART[theme];
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const open = async (viewport, extra = {}, media = {}) => {
    use({ ...JSON.parse(JSON.stringify(base)), theme, custom: theme === 'custom' ? { bg: '#101216', panel: '#1B1F24', ink: '#F2F4F5', direct: '#5BB0F0', font: '' } : undefined, ...extra }); state.running = false; calls.length = 0;
    const p = await browser.newPage({ viewport, ...media }); p.setDefaultTimeout(20000);
    p.on('pageerror', e => errors.push(theme + ': ' + e.stack));
    await p.addInitScript(() => { try { localStorage.setItem('naivka-guide', '1'); } catch (_) {} });
    await p.goto(origin); await p.waitForSelector('#homeConnect', { state: 'attached' });
    return p;
  };
  const connect = async p => { await p.locator('#homeConnect').click(); await p.waitForFunction(() => document.body.dataset.state === 'on'); await p.waitForTimeout(300); };
  try {
    for (const [width, height] of [[1280, 800], [1000, 640], [640, 900], [420, 720]]) {
      const p = await open({ width, height }), at = `${theme}, ${width}×${height}`;
      await p.waitForSelector(':root[data-scene] .scene[aria-hidden="true"]', { state: 'attached' }); await settled(p);
      let s = await places(p, art);
      assert.deepEqual([s.scene, s.drawn, s.state, s.name], [SCENE[theme], SCENE[theme], 'off', 'Подключить']);
      assert(s.hit, `${at}: кнопку ничего не перекрывает`); same(s.off, s.button, `${at}: рисунок стоит на кнопке`);
      if (art[1] === '.sun') assert(s.on[1] - s.button[1] > s.button[2] * 2, `${at}: пока выключено, солнце за горизонтом`);

      await connect(p); await settled(p); s = await places(p, art);
      assert(calls.some(c => c[0] === '/api/connect')); assert.equal(s.name, 'Отключить'); assert(s.hit, `${at}: подключённую кнопку ничего не перекрывает`);
      same(s.on, s.button, `${at}: рисунок стоит на включённой кнопке`);

      // Заголовок, сервер и кнопка не налезают друг на друга и не выходят за окно.
      const boxes = await p.evaluate(() => ['#homeConnect', '#statusTitle', '#statusSub', '#homeServerSelect', '#sysLine'].map(q => {
        const e = document.querySelector(q), r = document.createRange(); r.selectNodeContents(e);
        const own = e.getBoundingClientRect(), b = e.matches('#statusTitle, #statusSub') ? r.getBoundingClientRect() : own;
        return [q, b.left, b.top, Math.min(b.right, own.right), b.bottom]; }).filter(b => b[3] - b[1] > 1));
      for (const a of boxes) {
        assert(a[1] >= 0 && a[3] <= width + 1, `${at}: ${a[0]} за краем окна`);
        for (const b of boxes) if (a !== b) assert(a[3] <= b[1] + 1 || b[3] <= a[1] + 1 || a[4] <= b[2] + 1 || b[4] <= a[2] + 1, `${at}: ${a[0]} налезает на ${b[0]}`);
      }

      // Раздел: главная под ним скрыта и не ловит фокус; быстрый возврат её показывает.
      const covered = () => p.evaluate(() => [getComputedStyle(document.querySelector('#main')).visibility, document.querySelector('.scene').classList.contains('away')]);
      await p.evaluate(() => go('servers')); await p.waitForSelector('#drawer.open'); await p.waitForTimeout(300);
      assert.deepEqual(await covered(), ['hidden', true]);
      await p.evaluate(() => go('overview')); await p.waitForTimeout(400);
      await p.evaluate(() => { go('servers'); go('overview'); }); await p.waitForTimeout(450);
      assert.deepEqual(await covered(), ['visible', false], `${at}: быстрый возврат оставляет главную`);
      await settled(p); s = await places(p, art); same(s.on, s.button, `${at}: после раздела`);

      // Размер окна и прокрутка: картина держится за кнопку.
      await p.setViewportSize({ width: width + 60, height }); await p.waitForTimeout(150); await settled(p);
      s = await places(p, art); same(s.on, s.button, `${at}: после смены размера`);
      await p.evaluate(() => { document.querySelector('#main').scrollTop = 40; }); await p.waitForTimeout(150); await settled(p);
      s = await places(p, art); same(s.on, s.button, `${at}: после прокрутки`);

      // Свой фон убирает картину, но не цвета темы; без него картина возвращается.
      await p.evaluate(() => { document.documentElement.dataset.wall = 'image'; }); await p.waitForFunction(() => !document.querySelector('.scene') && document.documentElement.hasAttribute('data-bare'));
      assert.equal(await p.evaluate(() => document.documentElement.dataset.scene), SCENE[theme]);
      await p.evaluate(() => { delete document.documentElement.dataset.wall; }); await p.waitForSelector('.scene', { state: 'attached' });
      await p.close();
    }

    // Сверхширокий экран: пейзаж доходит до обоих краёв, а в обычном окне лишних копий нет.
    const wide = await open({ width: 3440, height: 1000 }); await connect(wide); await settled(wide);
    const reach = () => wide.evaluate(() => {
      const kids = [...document.querySelectorAll('.scene .land, .scene .scene-ground')].map(e => e.getBoundingClientRect());
      const lands = [...document.querySelectorAll('.scene .land, .scene .land > *')].map(e => e.getBoundingClientRect()).filter(r => r.width);
      return { left: Math.min(...lands.map(r => r.left)), right: Math.max(...lands.map(r => r.right)), ground: kids.some(r => r.left <= 0 && r.right >= innerWidth && r.bottom >= innerHeight),
        gap: Math.max(...[...document.querySelectorAll('.scene .land:has(> .wing)')].map(e => e.getBoundingClientRect().left - Math.max(...[...e.querySelectorAll('.wing-l')].map(l => l.getBoundingClientRect().right)))), wings: document.querySelectorAll('.scene .wing').length };
    });
    let far = await reach(); assert(far.left <= 0 && far.right >= 3440 && far.ground && far.gap < .1 && far.wings, `${theme}, 3440 px: картина не доходит до края: ${JSON.stringify(far)}`);
    await wide.setViewportSize({ width: 1280, height: 800 }); await wide.waitForFunction(() => !document.querySelector('.scene .wing')); far = await reach();
    assert(far.left <= 0 && far.right >= 1280 && far.ground, `${theme}: после сужения окна картина на месте`);
    await wide.close();

    // Простой режим и первый запуск: та же картина, кнопка простого режима — на своём месте.
    let p = await open({ width: 900, height: 700 }, { simple: { enabled: true, use: 'both' } });
    await p.waitForSelector('#simple:not([hidden]) #simplePower'); await p.waitForTimeout(150); await settled(p);
    let s = await places(p, art); assert(s.hit); same(s.off, s.button, `${theme}: простой режим`); await p.close();
    p = await open({ width: 600, height: 480 }); await p.evaluate(() => openOnboarding()); await p.waitForSelector(':root[data-welcome] .onb'); await settled(p);
    assert(await p.evaluate(q => {
      const a = document.querySelector('.scene ' + q).getBoundingClientRect(), b = document.querySelector('.onb-in').getBoundingClientRect();
      return a.bottom <= b.top && getComputedStyle(document.querySelector('.shell')).visibility === 'hidden';
    }, art[0]), `${theme}: приветствие ниже рисунка, окно под ним скрыто`);
    await p.getByRole('button', { name: 'Пропустить' }).click(); await p.waitForFunction(() => !document.documentElement.hasAttribute('data-welcome') && !document.querySelector('.onb')); await p.close();

    // Движение: полные эффекты — по картине кто-то едет; «без эффектов» и просьба системы — ничего не движется.
    p = await open({ width: 1280, height: 800 }, { experience: { effects: 'full' } }); await connect(p);
    // На главной Naivka Flow по дорогам и так идёт поток, отдельных штрихов там нет — они живут в разделах (проверка ниже).
    if (theme !== 'dark') assert((await running(p)).includes(RIDER[theme]), `${theme}: ${RIDER[theme]}`);
    // Раздел: картина не пропадает — стоит полосой сверху, солнце и название в ней, список начинается под горизонтом.
    for (const [width, height, name] of [[1280, 800, 'servers'], [1000, 560, 'settings'], [420, 720, 'servers'], [600, 480, 'settings'], [420, 720, 'bypass']]) {
      await p.setViewportSize({ width, height }); await p.evaluate(v => go(v), name); await p.waitForSelector('.scene.away', { state: 'attached' }); await p.waitForTimeout(150);
      await p.waitForFunction(() => !document.querySelector('.scene').getAnimations({ subtree: true }).some(a => a instanceof CSSTransition));
      const band = await p.evaluate(q => {
        const rect = e => { if (e.tagName !== 'H1') return e.getBoundingClientRect(); const t = document.createRange(); t.selectNodeContents(e.firstChild); return t.getBoundingClientRect(); }, body = rect(document.querySelector('#drawerBody')), sun = rect(document.querySelector('.scene ' + q)), h1 = rect(document.querySelector('#drawerBody h1')), x = rect(document.querySelector('#drawerClose'));
        const [first, ...rest] = document.querySelector('#drawerBody .view').children, next = rest.map(rect).find(r => r.height), head = [document.querySelector('#drawerBody h1'), ...first.querySelectorAll('button:not(.lean-info), input')].map(rect).filter(r => r.width);
        return { edge: body.top, next: next.top, sun: [sun.top, sun.bottom], under: sun.left < h1.right && h1.left < sun.right, head: Math.max(...head.map(r => r.bottom)), top: Math.min(h1.top, x.top), clash: head.some(r => r.left < x.right && x.left < r.right && r.top < x.bottom && x.top < r.bottom) };
      }, art[1]);
      const at = `${theme}, ${name}, ${width}×${height}: ${JSON.stringify(band)}`;
      assert(band.edge >= 60 && band.sun[0] >= -1 && band.sun[1] <= band.edge && band.head <= band.edge && band.top >= 0 && band.next >= band.edge && !band.clash && !band.under, at);
      if (width >= 1000) assert((await running(p)).includes(RIDER[theme]), `${theme}, ${width}×${height}: в полосе раздела картина живая (${await p.evaluate(() => document.documentElement.dataset.effects)}): ${await running(p)}`);
    }
    await p.close();
    for (const [effects, media] of [['off', {}], ['full', { reducedMotion: 'reduce' }]]) {
      p = await open({ width: 1280, height: 800 }, { experience: { effects } }, media); await connect(p);
      assert.deepEqual(await running(p), [], `${theme}, ${effects}, ${media.reducedMotion || 'обычно'}: сцена неподвижна`); await p.close();
    }

    // «Никогда не проси об этом»: пока ищем сервер, кнопка разобрана; подключились — собрана, осколков и луча сканера не осталось.
    if (theme === 'gold') for (const effects of ['full', 'off']) {
      p = await open({ width: 1280, height: 800 }, { experience: { effects } });
      const parts = () => p.evaluate(() => {
        const seen = q => [...document.querySelectorAll('.scene ' + q)].filter(e => +getComputedStyle(e).opacity > .01).length;
        return { apart: [...document.querySelectorAll('.scene .gem path')].filter(e => { const m = new DOMMatrix(getComputedStyle(e).transform); return Math.hypot(m.e, m.f) > 1; }).length, gem: document.querySelectorAll('.scene .gem path').length, shards: seen('.shard'), scan: seen('.scan'), probe: seen('.hud-probe') };
      });
      const calm = { apart: 0, gem: 12, shards: 0, scan: 0, probe: 0 };
      assert.deepEqual(await parts(), calm, `${effects}: до подключения кнопка целая`);
      state.starting = true; await p.evaluate(() => { ST.starting = true; updateStatusNow(); }); await p.waitForSelector('.scene[data-mood="wait"]', { state: 'attached' }); await p.waitForTimeout(700);
      assert.deepEqual(await parts(), { ...calm, apart: 12, probe: effects === 'full' ? 1 : 0 }, `${effects}: во время поиска`);
      state.starting = false; state.running = true; await p.evaluate(() => { ST.starting = false; ST.running = true; updateStatusNow(); }); await p.waitForSelector('.scene.risen[data-mood="on"]', { state: 'attached' });
      await p.waitForFunction(() => !document.querySelector('.scene').getAnimations({ subtree: true }).some(a => a instanceof CSSTransition || /shard-in|scan-by|net-take/.test(a.animationName)));
      assert.deepEqual(await parts(), calm, `${effects}: подключились — всё на месте`); await p.close();
    }

    // Смена темы на ходу: цвета и картина меняются вместе.
    p = await open({ width: 1000, height: 640 });
    for (const other of Object.keys(SCENE)) {
      assert.equal(await p.evaluate(t => { S.theme = t; if (t === 'custom') S.custom ||= CUSTOM_DEFAULT; applyTheme(); return document.documentElement.dataset.scene; }, other), SCENE[other], 'цвета — сразу');
      await p.waitForFunction(a => document.querySelector('.scene')?.dataset.art === a && document.querySelectorAll('.scene').length === 1, SCENE[other]);
    }
    await p.close();
  } finally { server.close(); }
}

(async () => {
  const executablePath = process.env.CHROMIUM_PATH || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] });
  try {
    const only = process.env.THEME ? [process.env.THEME] : Object.keys(ART);
    // По три темы сразу: на двух ядрах сборки шесть окон тормозили бы друг друга.
    for (let i = 0; i < only.length; i += 3) await Promise.all(only.slice(i, i + 3).map(t => check(browser, t)));
    assert.deepEqual(errors, []);
    console.log('scene: рисунок на кнопке, кнопка доступна, разделы, свой фон, простой режим, первый запуск и движение — в порядке во всех темах');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
