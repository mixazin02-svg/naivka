// Ветви на главной можно двигать: за табличку, за саму ветвь и с клавиатуры. Положение сохраняется, ничего
// не выходит за картину, не ложится на заголовок и друг на друга; кнопка и двойной щелчок возвращают всё на место.
// Надписи изогнуты вместе с ветвью, окантовки у ветвей нет, но на картине темы их видно.
// THEME=blocks — только одна тема.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { chromium } = require('playwright'), root = path.resolve(__dirname, '..', 'web');
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost'), file = path.resolve(root, '.' + (u.pathname === '/' ? '/index.html' : u.pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  let c = fs.readFileSync(file); if (file.endsWith('app.js')) c = c.toString().replace(/\nboot\(\);\s*$/, '\n');
  res.setHeader('Content-Type', ({ '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2' })[path.extname(file)] || 'application/octet-stream'); res.end(c);
});
function mount(theme) {
  S = { theme, lang: 'ru', nav: 'list', mode: 'proxy', routing: 'ru-direct', accent: '#6E0000', custom: { bg: '#15181C', panel: '#1D2126', ink: '#ECEEF0', direct: '#5BB4EE', font: '' }, servers: [{ id: 'a', name: 'Test', type: 'vless', host: 'example.invalid' }], selected: 'a', rules: [], layout: {}, telegram: { enabled: true }, zapret: { enabled: true }, wl: {}, own: {}, ownHosts: [], ownKeys: [], ruleLists: [], experience: { home: 'compact', effects: 'balanced', labels: 'minimal', diagram: 'branches', density: 'compact' } };
  ST = { running: true, starting: false, startedAt: Date.now() / 1000 - 60, mixedPort: 2080, core: { present: true, naive: true }, download: {} }; PX = { selected: 's-a', autoNow: 's-a', delays: {} }; AD = { telegram: { running: true, conns: 1 }, zapret: { installed: 1, running: true }, share: { running: false } };
  SELF = null; APPUP = null; window.saves = []; window.pages = [];
  STATS = { health: 'ok', totals: [1000, 200], samples: Array.from({ length: 30 }, (_, i) => ({ t: Date.now() / 1000 - 30 + i, pd: 700000, pu: 30000, dd: 90000, du: 5000, zd: 0, zu: 0 })), top: ['youtube.com', 'discord.com', 'github.com', 'twitch.tv'].map((host, i) => ({ host, proc: 'chrome.exe', route: i === 2 ? 'direct' : 'proxy', speed: 200000, total: 900000 })) };
  api = async url => url === '/api/state' ? ST : url === '/api/stats' ? STATS : url === '/api/proxies' ? PX : url === '/api/addons' ? AD : url === '/api/settings' ? S : [];
  save = () => saves.push(JSON.stringify(S.experience.branches || {}));
  const jump = go; go = v => { pages.push(v); return jump(v); };
  view = 'overview'; main.replaceChildren(viewOverview()); applyTheme(); applySections(); updateStatusNow(); renderLive();
}
// Где всё стоит: таблички, метки, заголовок, а также крайние закрашенные точки холста.
function look() {
  const box = document.querySelector('#lanesBox').getBoundingClientRect(), r = e => { const q = e.getBoundingClientRect(); return { k: e.dataset.key || e.dataset.host || e.className, x: q.x - box.x, y: q.y - box.y, w: q.width, h: q.height }; };
  const cv = document.querySelector('.br-canvas'), px = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, k = cv.width / box.width; let top = Infinity, bottom = 0, left = Infinity, right = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i] > 40) { const n = (i - 3) / 4, x = n % cv.width, y = (n - x) / cv.width; top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); right = Math.max(right, x); }
  return { w: box.width, h: box.height, nodes: Object.fromEntries([...document.querySelectorAll('.br-node.route-node')].map(e => [e.dataset.key, r(e)])), net: r(document.querySelector('.br-node[data-key="net"]')), sun: r(document.querySelector('#homeConnect')),
    marks: [...document.querySelectorAll('.stage-status, .stage-controls > *')].filter(e => e.getBoundingClientRect().width).map(r), leaves: [...document.querySelectorAll('.br-leaf[data-hidden="false"]')].map(r), ink: { top: top / k, bottom: bottom / k, left: left / k, right: right / k },
    shape: S.experience.branches || {}, reset: !document.querySelector('#branchReset').hidden };
}
// Надписи вдоль ветвей: что нарисовано, что написано на самом деле и под каким углом стоят буквы.
function words() {
  return [...document.querySelectorAll('.br-leaf[data-hidden="false"] .br-leaf-body, .br-node.route-node')].map(e => {
    const lines = [...e.querySelectorAll('.bend text')].filter(t => t.getNumberOfChars()), m = e.querySelector('.bend')?.getScreenCTM(); if (!lines.length) return { id: e.textContent, bent: false };
    const a = lines[0].getStartPositionOfChar(0).matrixTransform(m), last = lines.at(-1), b = last.getEndPositionOfChar(last.getNumberOfChars() - 1).matrixTransform(m), own = e.getBoundingClientRect();
    return { id: e.dataset.key || e.closest('.br-leaf').dataset.host, lane: e.dataset.key || e.closest('.br-leaf').dataset.branch, leaf: !e.dataset.key, x: own.x + own.width / 2, bent: true, turn: Math.atan2(b.y - a.y, b.x - a.x),
      drawn: lines.map(t => t.textContent), plain: [...e.querySelectorAll('.h, .br-txt b, .br-txt small')].filter(t => t.offsetWidth).map(t => t.textContent), off: Math.hypot((a.x + b.x) / 2 - own.x - own.width / 2, (a.y + b.y) / 2 - own.y - own.height / 2) };
  });
}
// Ветви на картине: сколько точек холста цвета бывшей окантовки и на скольких столбцах ветвь плохо видно.
function road() {
  const cv = document.querySelector('.br-canvas'), box = cv.getBoundingClientRect(), k = cv.width / box.width, px = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, c = document.createElement('canvas').getContext('2d');
  const rgb = v => { c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); }, chip = rgb(document.documentElement.dataset.skin === 'blocks' ? '#302a22' : getComputedStyle(document.documentElement).getPropertyValue('--chip').trim()), hex = v => '#' + v.map(q => Math.round(q).toString(16).padStart(2, '0')).join('');
  let rim = 0; for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 200 && [0, 1, 2].every(n => Math.abs(px[i + n] - chip[n]) < 6)) rim++;
  const bad = []; let seen = 0;
  for (let x = 24; x < cv.width - 24; x += 24) {
    const runs = []; for (let y = 0; y < cv.height; y++) { const i = (y * cv.width + x) * 4; if (px[i + 3] < 235) continue; const at = BranchLook.backdrop(box.x + x / k, box.y + y / k), ok = at && contrast(hex([...px.slice(i, i + 3)]), hex(at)); if (runs.length && y - runs.at(-1).y < 26 * k) { runs.at(-1).y = y; runs.at(-1).v.push(ok); } else runs.push({ y, v: [ok] }); }
    for (const r of runs) { seen++; if (Math.max(...r.v) < 1.9) bad.push([Math.round(x / k), Math.round(r.y / k), +Math.max(...r.v).toFixed(2)]); }
  }
  return { rim, seen, bad };
}
const over = (a, b, gap = 0) => a.x < b.x + b.w - gap && b.x < a.x + a.w - gap && a.y < b.y + b.h - gap && b.y < a.y + a.h - gap;
const mid = r => [r.x + r.w / 2, r.y + r.h / 2];

async function check(browser, theme) {
  const p = await browser.newPage({ viewport: { width: 1180, height: 820 } }), errors = []; p.on('pageerror', e => errors.push(theme + ': ' + e.stack)); p.setDefaultTimeout(20000);
  // Движок 109 (Windows 7) принимает здесь только SVGPoint, а новые — что угодно: проверяем по строгому.
  await p.addInitScript(() => { const real = SVGGeometryElement.prototype.isPointInFill; SVGGeometryElement.prototype.isPointInFill = function (at) { if (!(at instanceof SVGPoint)) throw new TypeError('нужен SVGPoint'); return real.call(this, at); }; });
  await p.goto(`http://127.0.0.1:${server.address().port}`); for (const f of [mount, look, words, road]) await p.addScriptTag({ content: f.toString() });
  await p.evaluate(t => mount(t), theme); await p.waitForFunction(() => document.querySelectorAll('.br-leaf[data-hidden="false"]').length > 1);
  // Таблички появляются с анимацией — ждём, пока всё встанет.
  await p.waitForFunction(() => { const e = [...document.querySelectorAll('.br-node')], at = JSON.stringify(e.map(n => { const r = n.getBoundingClientRect(); return [r.x, r.y, r.width]; })), same = at === window.lastAt && !e.some(n => n.getAnimations().some(a => a.playState === 'running')); window.lastAt = at; return same; }, null, { polling: 150 });
  const see = () => p.evaluate(() => look()), box = await p.locator('#lanesBox').boundingBox(), to = (x, y) => [box.x + x, box.y + y];
  const drag = async (from, by, steps = 10) => { await p.mouse.move(...to(...from)); await p.mouse.down(); await p.mouse.move(...to(from[0] + by[0], from[1] + by[1]), { steps }); };
  const tidy = async at => {
    const s = await see(), all = Object.values(s.nodes);
    for (const n of all) {
      assert(n.x >= 0 && n.y >= 0 && n.x + n.w <= s.w && n.y + n.h <= s.h, `${theme}, ${at}: табличка ${n.k} вышла за картину`);
      for (const m of [...s.marks, s.sun, s.net]) assert(!over(n, m), `${theme}, ${at}: табличка ${n.k} легла на ${m.k}`);
      for (const m of all) assert(m === n || !over(n, m), `${theme}, ${at}: таблички ${n.k} и ${m.k} друг на друге`);
    }
    assert(s.ink.top >= 2 && s.ink.bottom <= s.h - 2 && s.ink.left >= 2 && s.ink.right <= s.w - 2, `${theme}, ${at}: ветвь вышла за картину: ${JSON.stringify(s.ink)}`);
    return s;
  };
  const home = await tidy('начало'); assert.equal(home.reset, false, 'пока ничего не двигали, возвращать нечего');

  // Акцент здесь почти чёрный (#6E0000), но ветвь, значки меток и списка под ней видно.
  const seen = await p.evaluate(() => {
    const css = (e, k) => getComputedStyle(e).getPropertyValue(k).trim(), hex = v => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = v; return c.fillStyle; }, root = document.documentElement;
    const leaf = document.querySelector('.br-leaf[data-branch="proxy"]'), row = document.querySelector('.live-row .svc');
    return { lit: contrast(hex(css(leaf, '--lit')), hex(css(root, '--chip'))), icon: contrast(hex(css(leaf, '--on-c')), hex(getComputedStyle(leaf.querySelector('.svc')).backgroundColor)), row: contrast(hex(getComputedStyle(row.querySelector('svg')).stroke), hex(getComputedStyle(row).backgroundColor)) };
  });
  for (const k in seen) assert(seen[k] >= 2.4, `${theme}: ${k} плохо видно: ${JSON.stringify(seen)}`);

  // Надписи: то же, что в обычной вёрстке, и по наклону ветви — слева от таблички вверх, справа вниз; внизу наоборот.
  const read = () => p.evaluate(() => words()), said = async at => {
    const w = await read(); assert(w.length > 5 && w.every(q => q.bent), `${theme}, ${at}: надпись не изогнута: ${JSON.stringify(w.filter(q => !q.bent))}`);
    for (const q of w) { assert.equal(q.drawn.length, q.plain.length); q.plain.forEach((t, i) => assert(q.drawn[i] === t || q.drawn[i].endsWith('…') && t.startsWith(q.drawn[i].slice(0, -1).trimEnd()), `${theme}, ${at}: ${t} → ${q.drawn[i]}`)); assert(q.off < 34, `${theme}, ${at}: надпись ${q.id} не на своём месте: ${q.off}`); }
    return w;
  };
  let w = await said('начало'); const net = mid(home.nodes.proxy)[0] + box.x, tilt = w.filter(q => q.leaf && q.lane === 'proxy');
  assert(tilt.length > 1 && tilt.every(q => q.x < net ? q.turn < -.06 : q.turn > .06), `${theme}: метки наклонены по ветви: ${JSON.stringify(tilt)}`);
  // Окантовки нет, а ветвь видно на любом участке картины. Цвет картины под ветвью берётся из её фигур — сверяем со снимком.
  const r = await p.evaluate(() => road()); assert(r.rim < 40, `${theme}: у ветвей осталась окантовка: ${r.rim}`); assert(r.seen > 60 && r.bad.length <= r.seen * .06, `${theme}: ветвь сливается с картиной (${r.bad.length} из ${r.seen}): ${JSON.stringify(r.bad.slice(0, 12))}`);
  const bare = await p.addStyleTag({ content: '.stage-inner, .stage-inner * { visibility: hidden !important; }' }), shot = (await p.screenshot()).toString('base64'); await bare.evaluate(e => e.remove());
  const wrong = await p.evaluate(async ([png, b]) => {
    const im = new Image(); im.src = 'data:image/png;base64,' + png; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0); let far = 0, n = 0;
    for (let i = 0; i < 24; i++) for (let j = 0; j < 14; j++) { const at = [b.x + b.width * (i + .5) / 24, b.y + b.height * (j + .5) / 14].map(Math.round), a = x.getImageData(...at, 1, 1).data, q = BranchLook.backdrop(...at); n++; if (Math.max(...[0, 1, 2].map(v => Math.abs(a[v] - q[v]))) > 22) far++; }
    return far / n;
  }, [shot, box]); assert(wrong < .12, `${theme}: цвет картины под ветвью угадан неверно: ${wrong}`);

  // Табличка: едет за мышью, метки едут с ней, положение сохраняется, а раздел не открывается.
  const names = await p.locator('.br-leaf[data-hidden="false"] .h').allTextContents(); assert(names.length > 1 && names.every(Boolean), 'сервисы на ветвях подписаны');
  await p.evaluate(() => { saves.length = 0; }); // достижения сохраняются сами по себе
  await drag(mid(home.nodes.direct), [120, 45]); await p.waitForTimeout(80);
  let s = await see(); assert(Math.hypot(mid(s.nodes.direct)[0] - mid(home.nodes.direct)[0] - 120, mid(s.nodes.direct)[1] - mid(home.nodes.direct)[1] - 45) < 3, 'табличка идёт точно за мышью');
  await p.mouse.up(); await p.waitForTimeout(400); s = await tidy('табличка');
  assert(s.shape.direct?.node, 'новое место сохранено'); assert(s.reset, 'появилась кнопка возврата'); assert.deepEqual(await p.evaluate(() => pages), [], 'перетаскивание — не нажатие');
  assert.equal(await p.evaluate(() => saves.filter(v => v !== '{}').length), 1, 'сохраняется один раз, когда отпустили');

  // Пока ветвь тянут, надписи изгибаются вместе с ней.
  const calmly = (await said('до рывка')).find(q => q.leaf && q.lane === 'proxy' && q.x < net); s = await see(); await drag(mid(s.nodes.proxy), [-20, -70]); await p.waitForTimeout(80);
  const pulled = (await said('тянут')).find(q => q.id === calmly.id && q.leaf); assert(Math.abs(pulled.turn - calmly.turn) > .04, `${theme}: надпись не поворачивается за ветвью: ${calmly.turn} → ${pulled.turn}`); await p.mouse.up(); await p.waitForTimeout(350); await said('отпустили');

  // Табличку сервера тоже можно двигать, а нажать на неё — выбрать сервер.
  await p.locator('.br-node[data-key="proxy"]').click(); await p.waitForSelector('.server-pop'); await p.keyboard.press('Escape'); await p.waitForSelector('.server-pop', { state: 'detached' });
  // В угол, на заголовок, на кнопку и на соседку не поставить.
  for (const [name, by] of [['за край', [3000, -3000]], ['на заголовок', [-900, -400]], ['на кнопку', [-900, 0]], ['вниз', [0, 3000]]]) {
    s = await see(); await drag(mid(s.nodes.proxy), by, 14); await p.waitForTimeout(60); await tidy(name + ' (держу)'); await p.mouse.up(); await p.waitForTimeout(350); await tidy(name);
  }
  s = await see(); const z = mid(s.nodes.zapret), q = mid(s.nodes.proxy); await drag(q, [z[0] - q[0], z[1] - q[1]], 14); await p.mouse.up(); await p.waitForTimeout(350); await tidy('на соседку');
  await p.locator('#branchReset').click(); await p.waitForFunction(() => !document.querySelector('.branches.shaping')); await p.waitForTimeout(350);
  s = await tidy('возврат'); assert.deepEqual(s.shape, {}); assert.equal(s.reset, false);
  for (const k in home.nodes) { const [a, b] = [mid(s.nodes[k]), mid(home.nodes[k])]; assert(Math.hypot(a[0] - b[0], a[1] - b[1]) < 2, `${k} вернулась на место: ${b} → ${a}`); }

  // Сама ветвь: берём между кнопкой и табличкой zapret и тянем вниз; точка, за которую взялись, идёт за мышью.
  const find = async (x, y0, y1) => { for (let y = y0; y < y1; y += 4) { await p.mouse.move(...to(x, y)); if (await p.evaluate(() => document.querySelector('.branches').classList.contains('grabbable'))) return [x, y + 10]; } return null; };
  const x = (s.sun.x + s.sun.w + s.nodes.zapret.x) / 2, at = await find(x, mid(s.nodes.direct)[1] + 40, s.h - 40); assert(at, 'ветвь находится под мышью');
  const before = s.ink.bottom; await drag(at, [-30, 70]); await p.waitForTimeout(80); s = await see();
  const grown = await p.evaluate(([x, y]) => { const cv = document.querySelector('.br-canvas'), k = cv.width / cv.getBoundingClientRect().width, d = cv.getContext('2d').getImageData((x - 9) * k, (y - 9) * k, 18 * k, 18 * k).data; let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] > 40; return n; }, [at[0] - 30, at[1] + 70]);
  assert(grown > 20, `${theme}: ветвь под мышью (${before} → ${s.ink.bottom})`);
  await p.mouse.up(); await p.waitForTimeout(400); s = await tidy('ветвь'); assert.equal(s.shape.zapret?.in?.length, 4, 'изгиб сохранён');
  // Как бы сильно ни тянули, изгиб остаётся умеренным: не дальше трети длины этой половины ветви.
  const calm = async at => { const b = await p.evaluate(() => { const o = [], w = document.querySelector('#lanesBox').offsetWidth, h = document.querySelector('#lanesBox').offsetHeight; for (const v of Object.values(S.experience.branches || {})) for (const q of [v.in, v.out]) if (q) for (const i of [0, 2]) o.push(Math.hypot(q[i] * w, q[i + 1] * h)); return o; }); assert(b.every(v => v < 190), `${theme}, ${at}: изгиб слишком сильный: ${b}`); };
  await calm('ветвь');
  // Далеко за край ветвь не уходит; отмена возвращает всё, как было до нажатия.
  await drag([at[0] - 30, at[1] + 70], [0, 900], 12); await p.waitForTimeout(80); await tidy('ветвь за край'); const kept = JSON.stringify((await see()).shape);
  await p.evaluate(() => document.querySelector('#lanesBox').dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }))); await p.mouse.up(); await p.waitForTimeout(300); assert.equal(JSON.stringify((await see()).shape), kept, 'отменённое не сохраняется');
  // Окно стало меньше и снова больше: доли те же, всё в рамках.
  await p.setViewportSize({ width: 760, height: 560 }); await p.waitForTimeout(500); await tidy('маленькое окно'); await p.setViewportSize({ width: 1180, height: 820 }); await p.waitForTimeout(500); await tidy('снова большое');
  assert.equal(JSON.stringify((await see()).shape), kept, 'размер окна не меняет сохранённое');
  // Двойной щелчок по ветви.
  await p.mouse.dblclick(...to(at[0] - 30, at[1] + 70)); await p.waitForTimeout(800); assert.deepEqual((await see()).shape, {}, 'двойной щелчок вернул ветвь');
  for (const by of [[120, 900], [-300, -900]]) {
    await p.mouse.move(5, 5); await drag(at, by, 12); await p.mouse.up(); await p.waitForTimeout(350); s = await tidy('сильный рывок ' + by); assert(s.shape.zapret?.in, 'ветвь выгнулась до предела'); await calm('сильный рывок');
    await p.locator('#branchReset').click(); await p.waitForFunction(() => !document.querySelector('.branches.shaping')); await p.waitForTimeout(200);
  }
  // Клавиатура.
  await p.locator('.br-node[data-key="direct"]').focus(); for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight'); await p.waitForTimeout(400); s = await tidy('стрелки');
  assert(s.nodes.direct.x - home.nodes.direct.x > 30, 'стрелка двигает табличку'); await p.keyboard.press('Home'); await p.waitForTimeout(800); assert.deepEqual((await see()).shape, {});
  assert.deepEqual(await p.evaluate(() => pages), []); await p.close(); return errors;
}
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const themes = process.env.THEME ? [process.env.THEME] : ['pereval', 'dark', 'atlas', 'gold', 'blocks', 'custom'], errors = [];
    for (let i = 0; i < themes.length; i += 3) errors.push(...(await Promise.all(themes.slice(i, i + 3).map(t => check(browser, t)))).flat());
    assert.deepEqual(errors, []); console.log(`branch-shape: ${themes.length} тем — ветви двигаются мышью и с клавиатуры, сохраняются, не выходят за картину и возвращаются на место`);
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
