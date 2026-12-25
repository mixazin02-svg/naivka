// Живые ветви — главная схема: от компьютера к интернету растут ветки «через сервер», «напрямую»,
// «zapret» и «Telegram». Ветка — поток матовой плазмы (plasma.js): чем больше трафика, тем она шире и рванее,
// а светлые сгустки бегут в ту сторону, куда идут данные. На нитках у веток висят приложения и сайты; метку можно
// перенести на другой маршрут, а саму ветку или её табличку — потянуть и поставить, как удобно.
// Рисуется на canvas (ветки, капли) с HTML поверх (узлы, метки): так работают перетаскивание,
// подсказки и клавиатура. Анимация идёт только пока схема на экране.

const Branches = (() => {
  let box = null, cv = null, ctx = null, nodesEl = null, leavesEl = null, toastFn = null;
  let W = 0, H = 0, dpr = 1, raf = 0, ro = null;
  let frameRect = null, leavesVisible = false;
  let geometryKey = "";
  const geometries = new Map(), samples = new Map();
  let lastCurves = new Map();
  let data = null;             // последнее состояние из app.js
  let focusRoute = null;
  function highlight(key){focusRoute=key;if(box){if(key)box.dataset.highlight=key;else delete box.dataset.highlight;if(!raf)raf=requestAnimationFrame(frame);}}
  let dragOver = null;
  let dragging = false;        // что-то тащат (лист или программу с полки) — ветки показываются широкими дорожками
  const br = {};               // ветки: key → { grow, speed, color, active }
  const parts = {};            // частицы по веткам
  const leaves = new Map();    // host → { host, b, pref, side, t, pos, base, el, seen, pending, over }
  const LEAF_TTL = 45000;      // лист без трафика живёт 45 с
  const MAX_LEAVES = 12;
  // На картине меткам есть где разойтись: по обе стороны от таблички маршрута.
  const SPREAD = [.27, .73, .19, .81, .35, .65, .12, .88]; // метки по очереди слева и справа от таблички
  const place = b => { const busy = [...leaves.values()].filter(l => l.b === b).map(l => l.pref); return SPREAD.find(t => !busy.some(p => Math.abs(p - t) < .04)) ?? .5; };
  let untracked = {};
  const reduce = () => typeof REDUCE !== 'undefined' && REDUCE.matches;
  window.NaivkaExperience?.motion.addEventListener('change', () => {
    cancelAnimationFrame(raf); raf = 0;
    if (box && !document.hidden) raf = requestAnimationFrame(frame);
  });

  // ---------- геометрия ----------
  const narrow = () => W < 620;
  // Дорога держится за свои элементы: выходит из кнопки в сторону своей таблички, входит в левый торец
  // таблички, выходит из правого и приходит к «Интернету» со своей стороны. Поэтому у общих точек
  // дороги не ложатся друг на друга, а у таблички не выглядывают сбоку.
  // Панорама: схема лежит на картине темы и растёт прямо из кнопки подключения (sun), а не из узла «Компьютер».
  const cx0 = () => sun ? sun.x : Math.max(W * .095, narrow() ? 40 : 52);
  const netPoint = () => [narrow() ? W - 40 : W - (sun ? 118 : 155), sun ? sun.y : H * .5];
  const rootPoint = () => [cx0(), sun ? sun.y : H * .5];
  let sun = null;
  function findSun() {
    const b = box.closest('.panorama') && document.getElementById('homeConnect');
    if (!b) { sun = null; marks = []; return; }
    // Кнопка может ещё ехать на место — берём место без её сдвига.
    const r = b.getBoundingClientRect(), s = box.getBoundingClientRect(), m = new DOMMatrixReadOnly(getComputedStyle(b).transform);
    sun = { x: r.left + r.width / 2 - m.e - s.left, y: r.top + r.height / 2 - m.f - s.top, r: b.offsetWidth / 2, node: W * .5 };
    // Таблички маршрутов стоят посередине, а в маленьком окне — правее, чтобы не наехать на плашки под заголовком.
    const rects = q => [...box.closest('.panorama').querySelectorAll(q)].map(e => e.getBoundingClientRect()).filter(q => q.width);
    const row = rects('.stage-controls > *'), bar = row.length ? { width: 1, right: Math.max(...row.map(q => q.right)), bottom: Math.max(...row.map(q => q.bottom)) } : null;
    marks = [...row, ...rects('.stage-status')].map(q => ({ x: q.left - s.left - 4, y: q.top - s.top - 4, w: q.width + 8, h: q.height + 8 }));
    if (bar?.width && sun.y - H * .27 - 27 < bar.bottom - s.top) sun.node = Math.max(sun.node, Math.min(bar.right - s.left + 110, W - 300));
    // Места правее не хватило — верхние дороги прижимаются к солнцу, чтобы табличка прошла под плашками.
    sun.lift = bar?.width && sun.node - 96 < bar.right - s.left ? Math.max(0, sun.y - (bar.bottom - s.top + 30)) : Infinity;
  }
  // Ветви можно двигать: node — где стоит табличка (доля пути до «Интернета» и доля высоты от кнопки),
  // in и out — на сколько оттянута ветвь до таблички и после неё (сдвиги двух опорных точек в тех же долях).
  const LANES = ['tg', 'proxy', 'direct', 'zapret'];
  let shapes = {}, shapeRev = 0, held = null, grip = null, tween = null, marks = [];
  const copy = v => JSON.parse(JSON.stringify(v || {}));
  const moved = () => LANES.some(k => shapes[k]?.node);
  // Место, которое занимает табличка вместе с просветом вокруг.
  const plate = (key, [x, y]) => sun ? { x: x - (halves.get(key) || 0) - 17, y: y - 28, w: (halves.get(key) || 0) * 2 + 34, h: 56 } : { x: x - 80, y: y - 28, w: 160, h: H < 390 ? 60 : 78 };
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const clamp = (v, lo, hi) => lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
  function plain(key, c = rootPoint()) {
    const telegram = !!(br.tg?.active && br.tg.target > 0), three = !!br.zapret?.active;
    const up = v => -Math.min(H * v, sun.lift * v / (telegram ? .38 : .27));
    const y = sun ? c[1] + { proxy: up(telegram ? .17 : .27), direct: H * (three ? .03 : .2), zapret: H * .27, tg: up(.38) }[key]
      : { proxy: H * (telegram ? .32 : .24), direct: H * .54, zapret: H * .83, tg: H * .1 }[key];
    return [sun ? sun.node : W * .5, y];
  }
  // Где стоят таблички. Подвинутая — там, куда её поставили, но в рамке и не на заголовке, кнопке или соседке;
  // остальные — на своих обычных местах и уступают, только если место уже занято.
  let spots = new Map(), routes = new Map();
  function settle(c, end) {
    spots = new Map();
    if (!moved()) { for (const k in br) spots.set(k, plain(k, c)); return; }
    // Таблички не ложатся друг на друга и на чужие ветви, своя ветвь не проходит под чужой табличкой и не перекрещивается с соседней.
    const taken = [], on = (r, dots) => dots.some(([x, y]) => x > r.x + 4 && x < r.x + r.w - 4 && y > r.y + 4 && y < r.y + r.h - 4);
    const crossed = (k, q) => { const mine = plate(k, q), dots = trace(k, q, c, end).dots; return taken.some(o => o.active && (on(mine, o.dots) || br[k].active && (on(o.plate, dots) || tangled(dots, o.dots, c, end) || tangled(o.dots, dots, c, end)))); };
    const rank = k => held?.k === k ? 2 : shapes[k]?.node ? 0 : 1;
    for (const k of LANES.filter(k => br[k]).sort((a, b) => rank(a) - rank(b))) {
      const n = shapes[k]?.node, size = plate(k, [0, 0]);
      let at = n ? [c[0] + n[0] * (end[0] - c[0]), c[1] + n[1] * H] : plain(k, c);
      const near = q => taken.some(o => hit(plate(k, q), o.plate));
      if (n || near(at) || crossed(k, at)) {
        const gap = Math.min(40, W * .04), lo = [c[0] + (sun ? sun.r + gap : 48) - size.x, 4 - size.y], hi = [end[0] - 26 - gap - size.w - size.x, H - (sun ? 30 : 4) - size.h - size.y];
        // Чем ближе табличка к кнопке или к «Интернету», тем ближе она и к прямой между ними: иначе ветвь встала бы дыбом.
        const half = sun ? halves.get(k) || 0 : 0, home = plain(k, c), slope = q => Math.max(Math.abs(q[1] - c[1]) / Math.max(1, q[0] - half - c[0]), k === 'tg' ? 0 : Math.abs(q[1] - end[1]) / Math.max(1, end[0] - q[0] - half)), top = Math.max(.72, slope(home) * 1.05);
        const gentle = q => { if (slope(q) <= top) return q; let a = 0, b = 1; const on = u => [home[0] + (q[0] - home[0]) * u, home[1] + (q[1] - home[1]) * u]; for (let i = 0; i < 12; i++) { const u = (a + b) / 2; if (slope(on(u)) <= top) a = u; else b = u; } return on(a); };
        const free = q => q[0] >= Math.min(lo[0], hi[0]) && q[0] <= Math.max(lo[0], hi[0]) && q[1] >= lo[1] && q[1] <= hi[1] && slope(q) <= top + .001 && !near(q) && !marks.some(r => hit(plate(k, q), r));
        at = nearest(gentle([clamp(at[0], lo[0], hi[0]), clamp(at[1], lo[1], hi[1])]), free, q => !crossed(k, q));
      }
      spots.set(k, at); taken.push({ plate: plate(k, at), dots: trace(k, at, c, end).dots, active: br[k].active });
    }
  }
  // Ближайшее свободное место; если такого, чтобы и ветви не мешали, нет совсем, — хотя бы просто свободное.
  function nearest([x, y], free, clear) {
    let spare = null;
    for (let r = 0; r < Math.max(W, H); r += r < 120 ? 6 : 14) for (let i = 0, n = r ? 24 : 1; i < n; i++) {
      const a = i / n * Math.PI * 2, q = [x + Math.cos(a) * r, y + Math.sin(a) * r];
      if (free(q)) { if (clear(q)) return q; spare ||= q; }
    }
    return spare || [x, y];
  }
  // Обычный путь ветви до того, как её изогнули: две половины, от кнопки до таблички и от неё до «Интернета».
  function route(key, c, end) {
    if (!routes.has(key)) routes.set(key, trace(key, spots.get(key) || plain(key, c), c, end));
    return routes.get(key);
  }
  // Ветвь ведёт себя как упругая нить, продетая через кнопку, табличку и «Интернет»: изгиб распределён по всей длине,
  // а не собран в одном месте. EVEN — насколько он силён у концов по сравнению с серединой: 0 — концы прямые, 1 — дуга круга.
  const EVEN = .55;
  // Длина опорных отрезков — как у дуги круга: иначе на крутых участках вершина заостряется.
  function arced(q) {
    const [p0, p1, p2, p3] = q, dx = p3[0] - p0[0], dy = p3[1] - p0[1], C = Math.hypot(dx, dy) || 1;
    const fit = (from, to, sign) => { const x = (to[0] - from[0]) * sign, y = (to[1] - from[1]) * sign, l = Math.hypot(x, y) || 1, k = C * 2 / 3 / (1 + Math.max(.2, (x * dx + y * dy) / l / C)) / l; return [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k]; };
    return [p0, fit(p0, p1, 1), fit(p3, p2, -1), p3];
  }
  function trace(key, [x, y], c, end) {
    const half = sun ? halves.get(key) || 0 : 0, inX = x - half, outX = x + half, wa = Math.max(1, x - c[0]), wb = Math.max(1, end[0] - x), da = (y - c[1]) / wa, db = (end[1] - y) / wb;
    // Наклон нити в середине таблички и у её торцов: табличка — часть той же дуги.
    const last = key === 'tg', lie = clamp((da * wb + db * wa) / (wa + wb), -.32, .32), bow = 6 / (2 + EVEN) * (db - da) / (wa + wb), edge = w => bow * half * (1 - (1 - EVEN) * Math.min(1, half / w) / 2);
    const ma = last ? .35 * da : clamp(lie - edge(wa), -.6, .6), mb = last ? 0 : clamp(lie + edge(wb), -.6, .6), [l, m] = half ? tilt(ma, mb, half) : [0, 0];
    // Половина пути: наклон у дальнего конца такой, чтобы изгиб менялся по ней ровно; круче 45° — только если иначе не дойти.
    const arc = (from, to, slope) => {
      const w = Math.max(1, Math.abs(to[0] - from[0])), d = (to[1] - from[1]) / (to[0] - from[0] || 1), even = (6 * d * (1 + EVEN) - slope * (2 + 4 * EVEN)) / (4 + 2 * EVEN), least = (3 * d - slope) / 2;
      return [w / 3, clamp(even, -Math.max(1, Math.abs(least)), Math.max(1, Math.abs(least)))];
    };
    const a = [inX, y + l], b = [outX, y + m], [ra, sa] = arc(c, a, ma), [rb, sb] = arc(end, b, mb);
    const r = { node: [x, y], in: arced([c, [c[0] + ra, c[1] + sa * ra], [a[0] - ra, a[1] - ma * ra], a]), out: arced([b, [b[0] + rb, b[1] + mb * rb], [end[0] - rb, end[1] - sb * rb], end]) };
    r.line = [...r.in, ...(key === 'tg' ? [] : r.out)]; r.dots = [];
    for (let h = 0; h < r.line.length; h += 4) for (let i = h ? 1 : 0; i <= 14; i++) r.dots.push(cubic(r.line.slice(h, h + 4), i / 14));
    return r;
  }
  // Насколько опускаются левый и правый торцы таблички, если ветвь подходит к ним с наклонами ma и mb,
  // а середина остаётся на месте.
  const tilt = (ma, mb, half) => [-half * (3 * ma + mb) / 4, half * (ma + 3 * mb) / 4];
  const slope = (p, q) => (q[1] - p[1]) / Math.max(1, q[0] - p[0]);
  // Под кнопкой и у самого «Интернета» ветви сходятся в одну точку — там порядок не важен.
  const apart = ([x, y], c, end, by = 0) => Math.hypot(x - c[0], y - c[1]) > (sun ? sun.r + 4 : 30) + by && Math.hypot(x - end[0], y - end[1]) > 30 + by;
  function tangled(a, b, c, end) {
    let side = 0;
    for (const p of a) { const y = apart(p, c, end) ? heightAt(b, p[0]) : null, gap = y === null ? 0 : p[1] - y; if (y !== null && Math.abs(gap) < 8 && apart(p, c, end, 60)) return true; if (Math.abs(gap) > 2) { if (side * gap < 0) return true; side = gap; } }
    return false;
  }
  // Высота ветви над точкой x; null — ветви там нет.
  function heightAt(dots, x) {
    for (let i = 1; i < dots.length; i++) { const [a, b] = [dots[i - 1], dots[i]]; if (x >= a[0] && x <= b[0]) return a[1] + (b[1] - a[1]) * (x - a[0]) / ((b[0] - a[0]) || 1); }
    return null;
  }
  // Насколько ветвь можно изогнуть: каждая половина остаётся одной плавной дугой. Она идёт вперёд, не слишком круто,
  // без петель и узких поворотов, отходит от обычного пути не дальше трети своей длины, не выходит за картину,
  // не ложится на заголовок и чужие таблички и не перехлёстывает соседние ветви. Тянут дальше — ветвь стоит на пределе.
  const BEND = { away: .28, angle: 1.1, plate: .62, radius: .48 }, PARTS = 16, ECHO = .6;
  function stretch(key, part, bend, c, end, echo = 0) {
    const base = route(key, c, end)[part], done = (q, k) => { const r = [...q]; r.k = k; return r; };
    if (!bend) { if (!echo) return done(base, 1); bend = [0, 0, 0, 0]; }
    const sx = end[0] - c[0], span = Math.hypot(base[3][0] - base[0][0], base[3][1] - base[0][1]), at = i => i / PARTS;
    const angle = (q, t) => { const [x, y] = cubicTan(q, t); return Math.atan2(Math.abs(y), x); };
    const radius = (q, t) => {
      const [x, y] = cubicTan(q, t), u = 1 - t, [ax, ay] = [0, 1].map(n => 6 * u * (q[2][n] - 2 * q[1][n] + q[0][n]) + 6 * t * (q[3][n] - 2 * q[2][n] + q[1][n]));
      return Math.hypot(x, y) ** 3 / (Math.abs(x * ay - y * ax) || 1e-6);
    };
    const plates = [...marks, ...LANES.filter(k => k !== key && br[k]).map(k => plate(k, route(k, c, end).node))];
    const inside = (r, [x, y]) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;
    // Что обычный путь уже делает сам (в тесном окне он бывает и круче), изогнутому тоже можно — но не больше.
    const rows = [], box = [16, W - 16, 20, H - (sun ? 44 : 14)], path = Array.from({ length: PARTS + 1 }, (_, i) => cubic(base, at(i)));
    for (const [x, y] of path) { box[0] = Math.min(box[0], x); box[1] = Math.max(box[1], x); box[2] = Math.min(box[2], y); box[3] = Math.max(box[3], y); }
    const walls = plates.filter(r => !path.some(q => inside(r, q)));
    let tight = span * BEND.radius;
    path.forEach((p, i) => {
      const t = at(i), far = part === 'in' ? 1 - t : t;
      tight = Math.min(tight, radius(base, t) * .6);
      const seen = i > 0 && i < PARTS && apart(p, c, end);
      rows.push({ t, p, seen, angle: Math.max(angle(base, t), BEND.plate + (BEND.angle - BEND.plate) * Math.min(1, far * 3)) });
    });
    const near = [];
    for (const k of LANES) if (k !== key && br[k]?.active) {
      const dots = route(k, c, end).dots, gaps = rows.map(r => { const y = r.seen ? heightAt(dots, r.p[0]) : null; return y === null ? null : r.p[1] - y; }), side = Math.sign(gaps.find(v => v) || 0);
      if (side && gaps.every(v => v === null || v * side > 0)) near.push({ dots, gaps, side });
    }
    const half = sun ? halves.get(key) || 0 : 0, whole = route(key, c, end), ma = slope(whole.in[2], whole.in[3]), mb = key === 'tg' ? 0 : slope(whole.out[0], whole.out[1]);
    const by = part === 'in' ? [-.5, -1] : [1, .5], hand = Math.abs(base[3][0] - base[0][0]) / 3;
    const ok = (k, e = 0) => {
      let q = [base[0], [base[1][0] + bend[0] * sx * k, base[1][1] + bend[1] * H * k + e * by[0] * hand], [base[2][0] + bend[2] * sx * k, base[2][1] + bend[3] * H * k + e * by[1] * hand], base[3]];
      if (q[1][0] <= q[0][0] || q[2][0] >= q[3][0]) return null;
      q = arced(q);
      // Торец таблички поворачивается вместе с ветвью.
      if (half) { const at = part === 'in' ? 2 : 0, down = part === 'in' ? tilt(slope(q[2], q[3]), mb, half)[0] - tilt(ma, mb, half)[0] : tilt(ma, slope(q[0], q[1]), half)[1] - tilt(ma, mb, half)[1]; for (const i of [at, at + 1]) q[i] = [q[i][0], q[i][1] + down]; }
      for (let i = 0; i <= PARTS; i++) {
        const r = rows[i], p = cubic(q, r.t);
        if (Math.hypot(p[0] - r.p[0], p[1] - r.p[1]) > span * BEND.away || angle(q, r.t) > r.angle + 1e-6 || radius(q, r.t) < tight - 1e-6) return null;
        if (p[0] < box[0] || p[0] > box[1] || p[1] < box[2] || p[1] > box[3] || walls.some(w => inside(w, p))) return null;
        for (const n of near) if (n.gaps[i] !== null) { const y = heightAt(n.dots, p[0]); if (y !== null && (p[1] - y) * n.side < Math.min(12, Math.abs(n.gaps[i]) * .5)) return null; }
      }
      return q;
    };
    // Идём от обычного пути к тому, куда тянут, до первого препятствия, и уточняем место остановки.
    let lo = 0, hi = 1, best = base; const big = Math.max(...bend.map((v, i) => Math.abs(v) * (i % 2 ? H : sx))), step = Math.min(1, 14 / (big || 1));
    while (lo < 1) { const k = Math.min(1, lo + step), q = ok(k); if (!q) { hi = k; break; } lo = k; best = q; }
    if (lo < 1) for (let i = 0; i < 7; i++) { const k = (lo + hi) / 2, q = ok(k); if (q) { lo = k; best = q; } else hi = k; }
    for (const e of echo ? [1, .7, .4, .2] : []) { const q = ok(lo, echo * e); if (q) { best = q; break; } }
    return done(best, lo);
  }
  function geom(key) {
    const telegram = !!(br.tg?.active && br.tg.target > 0);
    const three = !!br.zapret?.active;
    const signature = [W, H, telegram, shapeRev, [...halves].join(), Object.keys(br).join(), sun && [Math.round(sun.x), Math.round(sun.y), Math.round(sun.node), Math.round(Math.min(sun.lift, 9999)), three]].join('|');
    const c = rootPoint(), end = netPoint();
    if (signature !== geometryKey) { geometryKey = signature; lastCurves = new Map([...lastCurves, ...geometries]); geometries.clear(); routes.clear(); settle(c, end); }
    if (geometries.has(key)) return geometries.get(key);
    let a = stretch(key, 'in', shapes[key]?.in, c, end), b = stretch(key, 'out', shapes[key]?.out, c, end);
    // Ветвь — одна нить: потянули половину до таблички — подаётся и та, что после неё.
    const plainly = route(key, c, end), { node } = plainly;
    if (key !== 'tg' && (shapes[key]?.in || shapes[key]?.out)) {
      const da = slope(a[2], a[3]) - slope(plainly.in[2], plainly.in[3]), db = slope(b[0], b[1]) - slope(plainly.out[0], plainly.out[1]);
      if (Math.abs(da) > .01) b = stretch(key, 'out', shapes[key].out, c, end, da * ECHO);
      if (Math.abs(db) > .01) a = stretch(key, 'in', shapes[key].in, c, end, db * ECHO);
    }
    const half = sun ? halves.get(key) || 0 : 0; let across = null;
    if (half) {
      const ma = slope(a[2], a[3]), mb = key === 'tg' ? 0 : slope(b[0], b[1]), [l, r] = tilt(ma, mb, half), run = half * 2 / 3;
      const by = node[1] + l - a[3][1], to = node[1] + r - b[0][1]; for (const i of [2, 3]) a[i] = [a[i][0], a[i][1] + by]; for (const i of [0, 1]) b[i] = [b[i][0], b[i][1] + to];
      across = [a[3], [a[3][0] + run, a[3][1] + run * ma], [b[0][0] - run, b[0][1] - run * mb], b[0]];
    }
    const curve = [...a, ...b];
    curve.terminal = key === 'tg'; curve.node = node; curve.across = across; curve.kept = [a.k, b.k];
    // Потянули одну ветвь — остальные, если не сдвинулись, заново не считаем.
    const was = lastCurves.get(key);
    if (was && was.terminal === curve.terminal && was.every((p, i) => Math.abs(p[0] - curve[i][0]) + Math.abs(p[1] - curve[i][1]) < .01)) { was.kept = curve.kept; geometries.set(key, was); return was; }
    samples.delete(key); geometries.set(key, curve); return curve;
  }
  const cubic = (p, t) => { const u = 1 - t; return [0, 1].map(i => u*u*u*p[0][i] + 3*u*u*t*p[1][i] + 3*u*t*t*p[2][i] + t*t*t*p[3][i]); };
  const cubicTan = (p, t) => { const u = 1 - t; return [0, 1].map(i => 3*u*u*(p[1][i]-p[0][i]) + 6*u*t*(p[2][i]-p[1][i]) + 3*t*t*(p[3][i]-p[2][i])); };
  const bez = (p, t) => p.terminal ? cubic(p.slice(0, 4), t) : t <= .5 ? cubic(p.slice(0, 4), t * 2) : cubic(p.slice(4), (t - .5) * 2);
  const tan = (p, t) => p.terminal ? cubicTan(p.slice(0, 4), t) : t <= .5 ? cubicTan(p.slice(0, 4), t * 2) : cubicTan(p.slice(4), (t - .5) * 2);
  const norm = (p, t) => { const d = tan(p, t), l = Math.hypot(d[0], d[1]) || 1; return [-d[1] / l, d[0] / l]; };

  // ---------- построение ----------
  function mount(container, opts) {
    if (box === container) return;
    unmount();
    box = container; toastFn = opts.toast;
    box.classList.add('branches');
    cv = document.createElement('canvas'); cv.className = 'br-canvas'; cv.setAttribute('aria-hidden', 'true');
    ctx = cv.getContext('2d');
    // Видеодрайвер перезапустился (сон, обновление, другая видеокарта) — холст возвращается пустым: рисуем заново.
    cv.addEventListener('contextrestored', redraw);
    nodesEl = document.createElement('div'); nodesEl.className = 'br-nodes';
    leavesEl = document.createElement('div'); leavesEl.className = 'br-leaves';
    box.prepend(cv); box.append(nodesEl, leavesEl);
    bindShape(box);
    // Экран собран заново (ушли в другой раздел и вернулись) — всё рисуем с нуля:
    // иначе узлы считались бы уже нарисованными и пропадали.
    leaves.clear(); nodesSig = ''; growKey = ''; data = null; lastPhase = ''; lastFrame = 0; pulses.length = 0;
    for (const k in parts) delete parts[k];
    for (const k in br) delete br[k];
    ro = new ResizeObserver(resize); ro.observe(box);
    resize();
    redraw();
  }
  function unmount() {
    if (!box) return;
    cancelAnimationFrame(raf); raf = 0;
    if (ro) ro.disconnect();
    cv.remove(); nodesEl.remove(); leavesEl.remove();
    box.querySelectorAll('.br-more').forEach(el => el.remove());
    box.classList.remove('branches');
    delete box.dataset.highlight;box = null; leaves.clear(); dragging = false; dragOver = null;focusRoute=null;
    held = grip = tween = null; shapes = {}; shapeRev++; bound?.abort(); bound = null;
    geometries.clear(); lastCurves.clear(); samples.clear(); halves.clear(); badges.clear(); geometryKey = '';
    for (const k in parts) delete parts[k];
  }
  function resize() {
    if (!box) return;
    const r = box.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return; // окно скрыто (в трее) — размер узнаем, когда покажется
    W = r.width; H = r.height; dpr = Math.min(2, devicePixelRatio || 1);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    box.classList.toggle('small', narrow());
    box.classList.toggle('tight', H < 390);
    findSun();
    // Кнопка подключения стоит на месте узла «Компьютер».
    box.style.setProperty('--pcx', cx0() + 'px'); box.style.setProperty('--pcy', H * 0.5 + 'px');
    placeNodes(); layout(); redraw();
  }
  // Новый размер холста стирает рисунок. Без анимации кадр сам не придёт — просим его, иначе от схемы
  // остались бы одни значки без дорог.
  function redraw() { if (box && !raf && !document.hidden) raf = requestAnimationFrame(frame); }

  // Узлы — HTML поверх canvas.
  let nodesSig = '', popNodes = false;
  function renderNodes() {
    const d = data, sig = JSON.stringify([d.phase, d.lanes.map(l => [l.key, l.node && [l.node.title, l.node.sub, l.node.cc], l.active]), d.endSub, d.compSub, d.controlLabel, narrow()]);
    // Узлы на месте и подпись та же — ничего не делаем. Пропали (окно пересобрали, сбой) — рисуем заново.
    if (sig === nodesSig && nodesEl.isConnected && nodesEl.querySelector('[data-key="comp"]')) return;
    const mk = (key, cls, iconPath, title, sub, extra, click) => {
      const el = document.createElement(click ? 'button' : 'div');
      if (click) { el.type = 'button'; el.addEventListener('click', click); el.title = key === 'proxy' ? 'Выбрать сервер' : 'Открыть «Обход»'; }
      el.className = 'br-node ' + cls; el.dataset.key = key;
      const disc = document.createElement('span'); disc.className = 'br-disc';
      if (extra) disc.append(extra);
      else if (iconPath) disc.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${iconPath}"/></svg>`;
      const txt = document.createElement('span'); txt.className = 'br-txt';
      const b = document.createElement('b'); b.textContent = title;
      txt.append(b);
      if (sub) { const s = document.createElement('small'); s.textContent = sub; txt.append(s); }
      // Табличку сервера нажимают, чтобы выбрать другой.
      if (key === 'proxy') { const v = document.createElement('i'); v.className = 'br-chev'; v.setAttribute('aria-hidden', 'true'); txt.append(v); }
      el.append(disc, txt); el.made = el.innerHTML;
      return el;
    };
    const out = [];
    for (const l of d.lanes) {
      const title = { proxy: 'Сервер', direct: 'Напрямую', zapret: 'zapret', tg: 'Telegram' }[l.key];
      const extra = l.node?.cc && d.flag ? d.flag(l.node.cc) : null;
      const el = mk(l.key, 'route-node', ICONS[l.node?.icon] || ICONS.route || ICONS.globe, l.node?.title || title, l.node?.sub || '', extra, () => d.onNode(l.key));
      el.title = l.node ? [l.node.title, l.node.sub].filter(Boolean).join(' · ') : title;
      el.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown ArrowLeft ArrowRight Home');
      if (!l.active) el.dataset.off = '';
      out.push(el);
    }
    if (d.lanes.some(l => l.key !== 'tg')) out.push(mk('net', narrow() ? 'end' : 'side', ICONS.globe, 'Интернет', d.endSub));
    const comp = document.createElement('div'); comp.className = 'br-node comp'; comp.dataset.key = 'comp';
    comp.innerHTML = '<span class="br-txt"><b></b><small></small></span>';
    comp.querySelector('b').textContent = d.controlLabel;
    comp.querySelector('small').textContent = d.compSub;
    out.push(comp);
    // Preserve button identity and focus while changing speed/latency labels.
    const previous = new Map([...nodesEl.children].map(el => [el.dataset.key, el]));
    for (let i = 0; i < out.length; i++) {
      const next = out[i], existing = previous.get(next.dataset.key);
      if (!existing) continue;
      existing.title = next.title;
      existing.className = next.className;
      if (next.hasAttribute('data-off')) existing.dataset.off = ''; else delete existing.dataset.off;
      if (existing.made !== next.made) { existing.made = next.made; existing.replaceChildren(...next.childNodes); existing.look = null; }
      if (existing.bend) existing.bend.q = null;
      out[i] = existing;
    }
    const keep = new Set(out);
    for (const el of [...nodesEl.children]) if (!keep.has(el)) el.remove();
    out.forEach((el, i) => { if (nodesEl.children[i] !== el) nodesEl.insertBefore(el, nodesEl.children[i] || null); });
    if (popNodes) {
      popNodes = false;
      for (const el of out) {
        const delay = (GROW_DELAY[el.dataset.key] ?? 0) + 380 + lag();
        if (el.dataset.key !== 'comp' && (el.dataset.key !== 'net' || sun)) { el.classList.add('pop-in'); el.style.animationDelay = delay + 'ms'; }
      }
    }
    nodesSig = sig; // только после успешной сборки: при сбое на следующем обновлении соберём снова
    placeNodes();
  }
  // Половины ширины табличек: по ним дороги находят торцы. Чуть меньше, чтобы линия заходила под табличку.
  const halves = new Map();
  const badges = new Map();    // нитки счётчиков «+N» на полной схеме
  function placeNodes() {
    if (!nodesEl) return;
    for (const el of nodesEl.children) if (el.classList.contains('route-node')) halves.set(el.dataset.key, Math.max(0, Math.round(el.offsetWidth / 2) - 9));
    for (const el of nodesEl.children) {
      const k = el.dataset.key;
      let p;
      if (k === 'comp') p = [cx0(), H * 0.5 + (narrow() ? 44 : 60)]; // подпись под кнопкой
      else if (k === 'net') p = netPoint();
      else p = geom(k).node;
      el.style.left = p[0] + 'px'; el.style.top = p[1] + 'px';
      if (br[k] && data) { el.style.setProperty('--on-c', tone(br[k].color, performance.now()).on); if (el.classList.contains('route-node')) bendPlate(el, k); }
    }
    if (!held?.moved || !sun) measureHoles();
  }

  // Ветки не проходят сквозь кружки: под каждым кружком (и кнопкой подключения) линия вырезается,
  // но без зазора — ветка входит в обводку кружка и выходит из неё с другой стороны (с прозрачным
  // фоном окна зазор был виден как разрыв). Места кружков меряем по самим элементам.
  const GAP = -1;
  let holes = [];
  function measureHoles() {
    if (!box || !nodesEl) return;
    const sr = box.getBoundingClientRect(), out = [];
    const add = (el, extra = 0) => {
      const r = el.getBoundingClientRect();
      if (r.width < 2) return false;
      out.push({ x: r.left - sr.left + r.width / 2, y: r.top - sr.top + r.height / 2, r: r.width / 2 + GAP + extra,
        square: el instanceof HTMLElement && getComputedStyle(el).borderRadius === '0px' });
      return true;
    };
    for (const d of nodesEl.querySelectorAll('.br-node:not(.bent) > .br-disc')) add(d);
    // Кнопка подключения: кольцо нарисовано внутри неё, меньше самого элемента, — меряем по кольцу
    // (его рамка без толщины линии, поэтому +2 — до середины обводки). В пиксельной теме кольца нет.
    if (sun) out.push({ x: sun.x, y: sun.y, r: sun.r - (document.documentElement.dataset.skin === 'blocks' ? 0 : 1), form: document.documentElement.dataset.skin });
    const pw = !sun && box.querySelector('.power');
    if (pw) {
      const ring = pw.querySelector('.pw-track.pw-c');
      if (!ring || !add(ring, 2)) add(pw);
    }
    holes = out;
  }
  // Кнопка на картине своей формы: круг, грани («Никогда не проси об этом») или ступеньки («Пиксели»).
  // Дорога обрезается ровно по этой форме — не залезает на кнопку и не отстаёт от неё.
  const STEPS = [3, 5, 6, 6, 7, 7, 7, 7, 7, 7, 6, 6, 5, 3];
  function cutSun(c) {
    if (c.form === 'gold') for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i - Math.PI / 2; ctx[i ? 'lineTo' : 'moveTo'](c.x + c.r * Math.cos(a), c.y + c.r * Math.sin(a)); }
    else { const cell = c.r / 7; STEPS.forEach((w, i) => ctx.rect(c.x - w * cell, c.y - c.r + i * cell - .5, w * cell * 2, cell + 3)); }
  }
  function cutHoles() {
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    for (const c of holes) {
      if (c.form) cutSun(c);
      else if (c.square) ctx.rect(c.x - c.r, c.y - c.r, c.r * 2, c.r * 2);
      else { ctx.moveTo(c.x + c.r, c.y); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); }
    }
    ctx.fill();
    ctx.restore();
  }

  // ---------- листья ----------
  const LEAF = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c4 4 4 12 0 16-4-4-4-12 0-16"/></svg>';
  const routeBranch = r => r === 'direct' ? 'direct' : r === 'zapret' ? 'zapret' : r === 'telegram' ? 'tg' : 'proxy';
  function syncLeaves() {
    const now = Date.now(), d = data;
    untracked = {};
    if (!['on', 'revive', 'blocked'].includes(d.phase)) { for (const lf of leaves.values()) lf.el.remove(); leaves.clear(); return; }
    // Переключили «Сервисы» и «Программы» — прежние значки уходят сразу, а не дожидаются, пока остынут.
    if (d.only) for (const lf of leaves.values()) if (lf.kind !== d.only && !lf.saving && !lf.el.classList.contains('drag')) { lf.el.remove(); leaves.delete(lf.host); }
    for (const t of d.top) {
      const host = t.key;
      const b = routeBranch(t.route);
      if (!b || !host || !br[b] || (!br[b].active && d.phase === 'on')) continue;
      let lf = leaves.get(host);
      if (!lf) {
        if (leaves.size >= MAX_LEAVES) {
          // вытесняем самый давний
          let old = null; for (const x of leaves.values()) if (!old || x.seen < old.seen) old = x;
          if (old && now - old.seen > 4000) { old.el.remove(); leaves.delete(old.host); } else { untracked[b] = (untracked[b] || 0) + 1; continue; }
        }
        lf = { host, label: t.label || host, icon: t.icon, kind: t.kind || 'site', exe: t.exe, b, pref: sun ? place(b) : .6 + Math.random() * .2, side: sun ? (leaves.size % 2 ? 1 : -1) : Math.random() < .5 ? -1 : 1, seen: now, fresh: true };
        makeLeaf(lf); leaves.set(host, lf);
      }
      if (t.speed > 0 || t.speed === undefined) lf.seen = now;
      lf.el.dataset.flow = String(t.speed > 50);
      // Пользователь перетащил лист — держим его на новой ветке, пока трафик не пойдёт так же (или 10 минут).
      if (lf.pending && (lf.pending.b === b || now - lf.pending.at > 600000)) lf.pending = null;
      const want = lf.pending ? lf.pending.b : b;
      if (!lf.saving && lf.b !== want) { if (sun) lf.pref = place(want); else lf.pref = .65 + Math.random() * .25; lf.b = want; }
      paintLeaf(lf);
    }
    for (const lf of [...leaves.values()]) {
      const age = d.phase === 'on' ? now - lf.seen : 0;
      lf.el.classList.toggle('quiet', age > 10000);
      lf.el.style.setProperty('--leaf-life', Math.max(0, 1 - Math.max(0, age - LEAF_TTL + 6000) / 6000));
      if (age > LEAF_TTL && !lf.saving && !lf.el.classList.contains('drag')) { lf.el.remove(); leaves.delete(lf.host); }
    }
  }
  function makeLeaf(lf) {
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'br-leaf';
    el.innerHTML = '<span class="br-leaf-body">' + (lf.icon ? `<span class="svc"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${lf.icon}"/></svg></span>` : LEAF) + '<span class="h"></span></span><span class="why"></span>';
    el.dataset.host = lf.host; el.dataset.kind = lf.kind; el.title = lf.label;
    el.dataset.hidden = 'true'; // пока нет места на схеме — не показываем
    el.querySelector('.h').textContent = lf.label;
    lf.el = el; leavesEl.append(el); bindDrag(lf);
  }
  const BRANCH_NAME = { proxy: 'через сервер', direct: 'напрямую', zapret: 'через zapret', tg: 'Telegram' };
  function paintLeaf(lf) {
    lf.el.style.setProperty('--c', br[lf.b] ? br[lf.b].color : 'var(--faint)');
    const t = tone(br[lf.b] ? br[lf.b].color : 'var(--faint)', performance.now());
    lf.el.style.setProperty('--on-c', t.on); lf.el.style.setProperty('--lit', t.main);
    const why = lf.saving ? 'Сохраняю правило…' : lf.pending ? `Ваше новое правило: ${BRANCH_NAME[lf.pending.b]}. Правило сохранено.` : data.why(lf.host, lf.b, { kind: lf.kind, exe: lf.exe });
    const w = lf.el.querySelector('.why');
    const parts = [...[why].flat(), 'Перетащите на другую ветку, чтобы изменить.'], sig = parts.join('|');
    if (w.dataset.t !== sig) {
      // Каждая часть — отдельным узлом: так их переводит английский интерфейс.
      w.replaceChildren(...parts.map(t => { const e = document.createElement('span'); e.textContent = t; return e; }));
      w.dataset.t = sig;
    }
    lf.el.dataset.branch = lf.b;
    lf.el.setAttribute('aria-label', `${lf.label}: ${BRANCH_NAME[lf.b]}. Enter — выбрать путь`);
  }

  // ---------- надписи изгибаются вместе с ветвью ----------
  // Ось ветви с длиной пути: половина до таблички, сама табличка и половина после неё — одна непрерывная линия.
  function spine(k) {
    const q = curveSamples(k); if (q.spine) return q.spine;
    const { across } = geom(k), pts = [], at = [], add = ([x, y]) => { const l = pts[pts.length - 1]; pts.push([x, y, l ? l[2] + Math.hypot(x - l[0], y - l[1]) : 0]); };
    q.points.forEach((o, i) => { if (across && i === 41) for (let j = 1; j < 12; j++) add(cubic(across, j / 12)); add(o.point); at.push(pts.length - 1); });
    if (across && geom(k).terminal) for (let j = 1; j <= 12; j++) add(cubic(across, j / 12));
    return q.spine = { pts, at };
  }
  const where = (k, t) => { const { pts, at } = spine(k), f = spotAt(k, t), i = Math.min(79, Math.floor(f)), a = pts[at[i]][2]; return a + (pts[at[i + 1]][2] - a) * (f - i); };
  // Точка оси на расстоянии s от начала; за концами линия продолжается прямо.
  function onSpine({ pts }, s) {
    let lo = 0, hi = pts.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m][2] <= s) lo = m; else hi = m; }
    while (lo > 0 && pts[hi][2] === pts[lo][2]) lo--;
    const a = pts[lo], b = pts[hi], u = (s - a[2]) / (b[2] - a[2] || 1); return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  }
  // Точка рядом с осью: d — отступ вбок (вниз — плюс), третье число — наклон.
  function beside(sp, s, d) {
    const a = onSpine(sp, s - 9), b = onSpine(sp, s + 9), [x, y] = onSpine(sp, s), turn = Math.atan2(b[1] - a[1], b[0] - a[0]);
    return [x - Math.sin(turn) * d, y + Math.cos(turn) * d, turn];
  }
  // Лента для надписи шириной w над местом s: at(l) — точка её середины на расстоянии l от центра.
  // В «Пикселях» надпись не наклоняется, поэтому l там отсчитывается по горизонтали.
  function ribbon(k, s, d, w) {
    const sp = spine(k), mid = beside(sp, s, d), rows = [[0, ...mid]], flat = pixels();
    for (const dir of [-1, 1]) {
      let last = rows[dir < 0 ? 0 : rows.length - 1], u = s;
      for (let i = 0; i < 120 && Math.abs(last[0]) < w / 2 + 3; i++) {
        u += dir * 4; const p = beside(sp, u, d), l = flat ? p[0] - mid[0] : last[0] + dir * Math.hypot(p[0] - last[1], p[1] - last[2]);
        if ((l - last[0]) * dir <= 0) continue;
        last = [l, ...p]; if (dir < 0) rows.unshift(last); else rows.push(last);
      }
    }
    const at = l => { let i = 1; while (i < rows.length - 1 && rows[i][0] < l) i++; const a = rows[i - 1], b = rows[i], u = (l - a[0]) / (b[0] - a[0] || 1); return [a[1] + (b[1] - a[1]) * u - mid[0], a[2] + (b[2] - a[2]) * u - mid[1], a[3] + (b[3] - a[3]) * u]; };
    return { mid, at };
  }
  // Место, которое надпись занимает: кружки вдоль неё. Слишком крутой поворот под надписью не годится — null.
  function footprint(k, s, d, w, h, gap = 3) {
    const sp = spine(k), r = h / 2 + gap, len = Math.max(0, w - h), a = beside(sp, s - len / 2, d), b = beside(sp, s + len / 2, d);
    if (len && Math.abs(a[2] - b[2]) > 1) return null;
    const real = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, stretch = len ? clamp(len / real, .7, 1.5) : 1, n = Math.max(1, Math.ceil(len / (h * .7))), out = [];
    for (let i = 0; i <= n; i++) { const p = beside(sp, s + (i / n - .5) * len * stretch, d); out.push([p[0], p[1], r]); }
    // С внутренней стороны крутого поворота буквы налезли бы друг на друга.
    if (len) for (let i = 0, p, q, u = w * stretch / 10; i <= 10; i++, p = q) { q = beside(sp, s + (i - 5) * u, d); if (p && (q[0] - p[0]) * Math.cos(p[2]) + (q[1] - p[1]) * Math.sin(p[2]) < u * .5) return null; }
    return out;
  }
  // Пересечение: прямоугольник {x, y, w, h} или ряд кружков [x, y, r] вдоль изогнутой надписи.
  const holds = (a, x, y, r) => Array.isArray(a) ? a.some(c => Math.hypot(c[0] - x, c[1] - y) < c[2] + r) : Math.hypot(Math.max(a.x - x, 0, x - a.x - a.w), Math.max(a.y - y, 0, y - a.y - a.h)) < (r || .01);
  const meet = (a, b) => Array.isArray(a) ? a.some(([x, y, r]) => holds(b, x, y, r)) : Array.isArray(b) ? meet(b, a) : hit(a, b);
  // Счётчик «+N» маленький, ему хватает наклона.
  const lean = (m, k) => { m.el.style.rotate = pixels() ? '' : Math.atan2(...tan(geom(k), m.t).reverse()).toFixed(3) + 'rad'; };
  const bendable = () => !!window.BranchLook;
  // Пока ветвь едет, размеры надписей не меняются — заново их не меряем.
  const moving = () => !!(held?.moved || tween);
  function seat(lf) {
    const side = lf.side * (lf.off + lf.h / 2); lf.base = bez(geom(lf.b), lf.t); lf.on = geom(lf.b);
    lf.rib = ribbon(lf.b, where(lf.b, lf.t), side, lf.w);
    lf.pos = [clamp(lf.rib.mid[0], lf.w / 2 + 4, W - lf.w / 2 - 4), clamp(lf.rib.mid[1], lf.h / 2 + 4, H - lf.h / 2 - 4)];
  }
  function bendLeaf(lf) {
    const body = lf.el.firstElementChild;
    if (!bendable()) { window.BranchLook?.undress(body); return; }
    if (lf.rib) BranchLook.dress(body, lf.rib.at, pixels() ? 0 : lf.rib.mid[2], moving());
  }
  const middle = k => { const { pts, at } = spine(k), p = geom(k); return p.terminal ? (pts[at[80]][2] + pts[pts.length - 1][2]) / 2 : (pts[at[40]][2] + pts[at[41]][2]) / 2; };
  function bendPlate(el, k) {
    if (!sun || !bendable() || !geom(k).across) { window.BranchLook?.undress(el); return; }
    const q = curveSamples(k); if (moving() && el.bend?.q === q) return;
    BranchLook.dress(el, ribbon(k, middle(k), 0, halves.get(k) * 2 + 20).at, 0, moving()); if (el.bend) el.bend.q = q;
  }

  // Раскладка: каждый лист — в ближайшее свободное место у своей ветки, без наложений
  // на соседей, узлы и чужие ветки. Совсем некуда — прячется в счётчик «ещё N».
  function layout() {
    if (!box || !data) return;
    if (sun) { findSun(); placeNodes(); redraw(); } else measureHoles(); // плашки под заголовком могли стать шире — таблички подвинутся
    const sr = box.getBoundingClientRect(), pad = 6, blocked = [], block = el => { const r = el.getBoundingClientRect(); if (r.width) blocked.push({ x: r.left - sr.left - pad, y: r.top - sr.top - pad, w: r.width + pad * 2, h: r.height + pad * 2 }); };
    for (const el of nodesEl.children) {
      const k = el.dataset.key;
      if (sun && br[k] && geom(k).across && bendable()) blocked.push(footprint(k, middle(k), 0, el.offsetWidth, el.offsetHeight, pad) || footprint(k, middle(k), 0, el.offsetHeight, el.offsetHeight, pad)); else block(el);
    }
    // На картине лежат и другие вещи: заголовок, выбор сервера, сама кнопка — метки их обходят.
    if (sun) box.closest('.panorama').querySelectorAll('.stage-status, .home-server, .home-connect, .stage-controls > *').forEach(block);
    const pw = !sun && box.querySelector('.power');
    if (pw) block(pw);
    const curves = {};
    for (const k in br) if (br[k].grow > .5) { const p = geom(k), pts = []; for (let i = 0; i <= 60; i++) pts.push(bez(p, i / 60)); curves[k] = pts; }
    const placed = [], stems = [], over = { ...untracked }, low = H - (sun ? 34 : 4);
    const within = r => Array.isArray(r) ? r.every(([x, y, d]) => x - d >= 1 && y - d >= 1 && x + d <= W - 1 && y + d <= low + 3) : r.x >= 4 && r.y >= 4 && r.x + r.w <= W - 4 && r.y + r.h <= low;
    const free = r => within(r) && !blocked.some(b => meet(r, b)) && !placed.some(b => meet(r, b));
    // room — просвет до чужой ветви: её плазме есть где двигаться.
    const crosses = (r, except, room = 0) => { for (const k in curves) if (k !== except && curves[k].some(([x, y]) => holds(r, x, y, room))) return true; return false; };
    // Места раздаём по очереди: сайт, программа, сайт… Иначе на тесной схеме одни вытеснили бы других.
    const list = [...leaves.values()].sort((a, b) => a.host.localeCompare(b.host)), turn = {}, order = new Map();
    for (const lf of list) order.set(lf, turn[lf.kind] = (turn[lf.kind] || 0) + 1);
    list.sort((a, b) => (b.drop ? 1 : 0) - (a.drop ? 1 : 0) || order.get(a) - order.get(b));
    for (const lf of list) {
      const w = lf.el.offsetWidth || 110, h = lf.el.offsetHeight || 24;
      if (!br[lf.b] || br[lf.b].grow < ready()) { lf.over = true; continue; }
      let best = null, bestScore = Infinity;
      const ts = []; for (let t = 0.14; t <= 0.88; t += 0.02) ts.push(+t.toFixed(2));
      ts.sort((a, b) => Math.abs(a - lf.pref) - Math.abs(b - lf.pref));
      // Метка стоит рядом со своей ветвью, а не на ней: плазме есть где двигаться.
      outer: for (const t of ts) for (const side of [lf.side, -lf.side]) for (const off of sun ? [21, 28, 38, 50, 66] : [6, 14, 24, 38, 52]) {
        const score = Math.abs(t - lf.pref) * 10 + (off - (sun ? 21 : 6)) * .06; if (score >= bestScore) continue;
        const s = where(lf.b, t), room = footprint(lf.b, s, side * (off + h / 2), w, h);
        if (!room || !free(room) || crosses(room, null, sun ? 7 : 0)) continue;
        // Нитка не проходит сквозь чужую метку и ветвь, и метка не ложится на чужую нитку.
        const stem = []; for (let d = 0; d < off; d += 5) stem.push([...beside(spine(lf.b), s, side * d).slice(0, 2), 4]);
        if (crosses(stem, lf.b) || placed.some(b => meet(stem, b)) || stems.some(b => meet(room, b))) continue;
        bestScore = score; best = { t, side, off, w, h, room, stem };
        if (score < 1.2) break outer;
      }
      lf.over = !best;
      if (best) {
        placed.push(best.room); stems.push(best.stem);
        Object.assign(lf, { t: best.t, side: best.side, off: best.off, w, h }); seat(lf); bendLeaf(lf);
      }
      delete lf.drop;
      if (lf.over) over[lf.b] = (over[lf.b] || 0) + 1;
    }
    for (const lf of leaves.values()) {
      if (lf.pos && !lf.el.classList.contains('drag')) {
        const tr = `translate(${lf.pos[0] - lf.w / 2}px, ${lf.pos[1] - lf.h / 2}px)`;
        if (lf.fresh) {
          // Новый лист появляется сразу на своём месте (а не вылетает из угла) и проявляется.
          lf.el.classList.add('born', 'sprouting'); lf.el.style.transform = tr; void lf.el.offsetWidth;
          requestAnimationFrame(() => lf.el.classList.remove('born'));
          setTimeout(() => lf.el.classList.remove('sprouting'), 750);
          lf.fresh = false;
        } else lf.el.style.transform = tr;
      }
      if (lf.pos) lf.el.style.setProperty('--tip-shift', (Math.max(115, Math.min(W - 115, lf.pos[0])) - lf.pos[0]) + 'px');
      lf.el.classList.toggle('up', !!lf.pos && lf.pos[1] > H * 0.6);
      lf.el.dataset.side = lf.side > 0 ? 'down' : 'up';
      lf.el.dataset.hidden = String(!!lf.over || !br[lf.b] || br[lf.b].grow < ready());
      lf.el.dataset.dead = String(!!data.offline || data.phase === 'revive' || data.phase === 'blocked');
    }
    overflow = over;
    for (const k in br) {
      let badge = box.querySelector(`.br-more[data-branch="${k}"]`);
      badges.delete(k);
      if (!over[k] || br[k].grow < .9) { if (badge) badge.remove(); continue; }
      if (!badge) {
        badge = document.createElement('button'); badge.className = 'br-more'; badge.type = 'button'; badge.dataset.branch = k;
        badge.title = 'Показать соединения'; badge.setAttribute('aria-label', 'Показать соединения');
        badge.addEventListener('click', () => { if (data.onMore) data.onMore(k); }); box.append(badge);
      }
      badge.style.color = br[k].color; badge.textContent = '+' + over[k];
      // Счётчик — такая же бусина на своей дороге. Рядом с ней встаёт, только если на самой дороге тесно.
      const w = badge.offsetWidth + 6, h = badge.offsetHeight + 6;
      let spot, fallback;
      const path = geom(k);
      // Последний сервис дороги уступает место счётчику вместе со своей ниткой.
      const takeLast = () => {
        const last = [...leaves.values()].filter(l => l.b === k && !l.over && l.pos && !l.el.classList.contains('drag')).sort((a, b) => b.t - a.t)[0];
        if (!last) return;
        last.over = true; last.el.dataset.hidden = 'true'; badge.textContent = '+' + ++over[k];
        spot = { x: last.pos[0] - w / 2, y: last.pos[1] - h / 2, w, h, t: last.t, away: true };
      };
      const onRoad = [.72, .62, .38, .82, .28, .18, .88, .56, .44, .67, .77, .33, .23];
      search: for (const distance of [0, 21, -21, 37, -37, 55, -55]) {
        // На тесной ветви счётчик занимает место последнего сервиса.
        if (sun && distance === 21) { takeLast(); if (spot) break search; }
        for (const t of distance || !sun ? onRoad : onRoad.concat(onRoad.map(v => v + .02), onRoad.map(v => v - .02))) {
          const [x, y] = bez(path, t), [nx, ny] = norm(path, t);
          const r = { x: x + nx * distance - w / 2, y: y + ny * distance - h / 2, w, h, t, away: !!distance };
          const lead = distance && !sun && { x: Math.min(x, x + nx * distance) - 3, y: Math.min(y, y + ny * distance), w: Math.abs(nx * distance) + 6, h: Math.abs(ny * distance) };
          if (!free(r) || !distance && crosses(r, k) || stems.some(b => meet(r, b)) || lead && placed.some(b => meet(lead, b))) continue;
          fallback ||= r;
          if (!crosses(r, distance ? undefined : k)) { spot = r; break search; }
        }
      }
      spot ||= fallback;
      if (!spot) takeLast();
      if (!spot) {
        // A very small viewport can leave no room beside the curve.
        for (let y = 4; y <= H - h - 4 && !spot; y += 8) {
          for (let x = 4; x <= W - w - 4; x += 8) {
            if (free({ x, y, w, h })) { spot = { x, y, w, h, t: .5, away: true }; break; }
          }
        }
      }
      if (!spot) { badge.remove(); continue; }
      placed.push(spot);
      // Рядом с дорогой счётчик держится за неё такой же ниткой, как метки.
      const base = bez(path, spot.t);
      badges.set(k, { el: badge, t: spot.t, away: spot.away, base, dx: spot.x + 3 - base[0], dy: spot.y + 3 - base[1], w: w - 6, h: h - 6 });
      badge.style.left = spot.x + 3 + 'px'; badge.style.top = spot.y + 3 + 'px'; lean(badges.get(k), k);
    }
  }
  let overflow = {};
  // Ветвь тянут — метки и счётчик едут вместе с ней, а по местам расходятся, когда её отпустят.
  function follow() {
    for (const lf of leaves.values()) {
      if (!lf.pos || !lf.base || lf.over || !br[lf.b] || lf.on === geom(lf.b) || lf.el.classList.contains('drag')) continue;
      seat(lf); bendLeaf(lf); lf.el.style.transform = `translate(${lf.pos[0] - lf.w / 2}px, ${lf.pos[1] - lf.h / 2}px)`;
    }
    for (const [k, m] of badges) if (m && br[k]) {
      m.base = bez(geom(k), m.t);
      m.el.style.left = clamp(m.base[0] + m.dx, 4, W - m.w - 4) + 'px'; m.el.style.top = clamp(m.base[1] + m.dy, 4, H - m.h - 4) + 'px'; lean(m, k);
    }
  }

  // ---------- ветви можно двигать ----------
  let drawnRev = 0, bound = null, keyTimer = 0;
  const round = v => Math.round(v * 1e4) / 1e4;
  const changed = k => { shapeRev++; if (k && br[k]) { br[k].shake = Math.min(1, br[k].shake + .12); trail(k); } redraw(); };
  // Нить отстаёт от руки и догоняет её с лёгким перелётом. sag — на сколько точек середина каждой половины сейчас в стороне.
  const SAG = 13, belly = k => { const p = geom(k); return [bez(p, .25)[1], bez(p, .75)[1]]; };
  const sink = (b, half) => b.droop + (b.sag ? b.sag[half] / 14 : 0);
  const poise = k => { if (br[k]) br[k].belly = belly(k); }; // откуда начинается движение
  function trail(k) {
    const b = br[k], now = belly(k), was = b.belly; b.belly = now; if (!was || still()) return;
    b.sag ||= [0, 0]; b.pace ||= [0, 0];
    for (const i of [0, 1]) if (held?.k !== k || held.part === 'node') b.sag[i] = clamp(b.sag[i] - (now[i] - was[i]) * .4, -SAG, SAG);
  }
  function spring(k, b) {
    if (!b.sag) return;
    if (still()) { b.sag = b.pace = null; return; }
    for (const i of [0, 1]) for (let n = 0; n < 3; n++) {
      const dt = frameDt / 3, to = held?.k === k && held.over && (held.part === 'in') === !i ? held.over : 0;
      b.pace[i] += ((to - b.sag[i]) * 190 - b.pace[i] * 8.5) * dt; b.sag[i] = clamp(b.sag[i] + b.pace[i] * dt, -SAG, SAG);
    }
    if (!held && Math.hypot(...b.sag) < .15 && Math.hypot(...b.pace) < 2) b.sag = b.pace = null;
  }
  // В настройки уходит то, что видно на экране: рамка могла не пустить ветвь дальше.
  // Остальные ветви не трогаем: в маленьком окне они могли потесниться, а в большом вернутся на свои места.
  function keep(k) {
    const v = shapes[k], p = geom(k), c = rootPoint(), end = netPoint();
    if (v?.node) v.node = [round((p.node[0] - c[0]) / (end[0] - c[0])), round((p.node[1] - c[1]) / H)];
    for (const [part, scale] of [['in', p.kept[0]], ['out', p.kept[1]]]) if (v?.[part]) { v[part] = v[part].map(q => round(q * scale)); if (v[part].every(q => Math.abs(q) < .004)) delete v[part]; }
    if (v && !Object.keys(v).length) delete shapes[k];
    shapeRev++;
    data.onShape?.(copy(shapes));
  }
  function lineAt(x, y) {
    if (!data || dragging) return null;
    let best = null, bd = 17;
    for (const k of LANES) {
      const b = br[k]; if (!b || !b.active || b.grow < .98) continue;
      for (const q of curveSamples(k).points) { const d = Math.hypot(q.point[0] - x, q.point[1] - y); if (d < bd && q.t > .03 && q.t < .97) { bd = d; best = { k, t: q.t, at: q.point }; } }
    }
    return best;
  }
  function bindShape(root) {
    bound = new AbortController();
    const on = (type, fn, opts) => root.addEventListener(type, fn, { signal: bound.signal, ...opts });
    const local = e => { const r = root.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const own = e => !e.target.closest('button, a, summary, .br-leaf, .power');
    const hover = v => { if (!!v !== !!grip || v && (v.k !== grip.k || v.t !== grip.t)) { grip = v; root.classList.toggle('grabbable', !!v); redraw(); } };
    on('pointermove', e => {
      if (held) { if (e.pointerId === held.id) pull(e, local(e)); return; }
      hover(e.buttons || !own(e) ? null : lineAt(...local(e)));
    });
    on('pointerleave', () => { if (!held) hover(null); });
    on('pointerdown', e => {
      if (e.button !== 0 || held || tween || !data) return;
      const node = e.target.closest('.route-node'), at = local(e), line = node ? null : own(e) && lineAt(...at), k = node ? node.dataset.key : line?.k;
      if (!k || !br[k]) return;
      const p = geom(k), u = !line ? 0 : p.terminal ? line.t : line.t < .5 ? line.t * 2 : line.t * 2 - 1, part = node ? 'node' : p.terminal || line.t < .5 ? 'in' : 'out';
      held = { k, id: e.pointerId, part, from: at, was: copy(shapes), node: [...p.node], at: node ? p.node : line.at, at0: line?.at, u, bend: (shapes[k]?.[part] || [0, 0, 0, 0]).map((v, i) => part === 'node' ? 0 : v * p.kept[part === 'in' ? 0 : 1]), line: part === 'node' ? null : p.slice(part === 'in' ? 0 : 4, part === 'in' ? 4 : 8), moved: false };
      poise(k); if (line) { grip = line; root.setPointerCapture(e.pointerId); }
    });
    const drop = e => {
      if (!held || e.pointerId !== held.id) return;
      const h = held; held = null; root.classList.remove('shaping'); hover(null);
      if (!h.moved) return;
      if (e.type === 'pointerup') { mute(); keep(h.k); } else { shapes = h.was; shapeRev++; }
      placeNodes(); layout(); redraw();
    };
    on('pointerup', drop); on('pointercancel', drop); on('lostpointercapture', drop);
    // Двойной щелчок по ветви возвращает её на обычное место.
    on('dblclick', e => { const line = own(e) && lineAt(...local(e)); if (line && shapes[line.k]) reset(line.k); });
    // С клавиатуры: стрелки двигают табличку, на которой стоит фокус, Home возвращает на место.
    on('keydown', e => {
      const node = e.target.closest?.('.route-node'), k = node?.dataset.key, step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!k || !br[k] || tween || held || e.altKey || e.ctrlKey || e.metaKey || !step && e.key !== 'Home') return;
      e.preventDefault();
      if (!step) { if (shapes[k]) reset(k); return; }
      const [x, y] = geom(k).node, by = e.shiftKey ? 40 : 12; poise(k); setNode(k, x + step[0] * by, y + step[1] * by); changed(k); keep(k);
      clearTimeout(keyTimer); keyTimer = setTimeout(layout, 250);
    });
  }
  // Табличку сервера нажимают, чтобы выбрать сервер: после перетаскивания это нажатие не нужно.
  function mute() {
    const stop = e => { e.stopPropagation(); e.preventDefault(); };
    window.addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => window.removeEventListener('click', stop, true), 60);
  }
  function setNode(k, x, y) { const c = rootPoint(), end = netPoint(); (shapes[k] ||= {}).node = [(x - c[0]) / (end[0] - c[0]), (y - c[1]) / H]; }
  function pull(e, [x, y]) {
    const h = held, dx = x - h.from[0], dy = y - h.from[1];
    if (!h.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      h.moved = true; box.classList.add('shaping'); try { box.setPointerCapture(h.id); } catch (_) { /* указатель уже отпущен */ }
    }
    if (h.part === 'node') { setNode(h.k, h.node[0] + dx, h.node[1] + dy); changed(h.k); h.at = geom(h.k).node; return; }
    // Ветвь поднимается и опускается за указателем, и вся половина выгибается одной дугой: едут обе опорные точки,
    // ближняя к указателю — чуть сильнее. Движение вдоль ветви её не растягивает.
    const q = h.line, under = x => { let lo = .16, hi = .84; for (let i = 0; i < 12; i++) { const u = (lo + hi) / 2; if (cubic(q, u)[0] < x) lo = u; else hi = u; } return (lo + hi) / 2; };
    const u = h.u = under(h.at0[0] + dx), wa = 3 * (1 - u) ** 2 * u, wb = 3 * (1 - u) * u * u, a = (wa + .5) * (h.part === 'in' ? 1.15 : .75), b = (wb + .5) * (h.part === 'in' ? .75 : 1.15);
    // Торец таблички тоже поворачивается — учитываем и его, чтобы ветвь оставалась ровно под указателем.
    const near = h.part === 'in' ? 1 : 0, turn = .75 * (sun ? halves.get(h.k) || 0 : 0) / Math.max(1, near ? q[3][0] - q[2][0] : q[1][0] - q[0][0]);
    const reach = near ? wa * a + wb * b * (1 + turn) + u ** 3 * turn * b : (1 - u) ** 3 * turn * a + wa * a * (1 + turn) + wb * b;
    const goal = h.at0[1] + dy, x0 = cubic(q, u)[0], cut = h.part === 'in' ? [0, 4] : [4, 8]; let by = (goal - cubic(q, u)[1]) / reach / H, p;
    for (let n = 0; n < 4; n++) {
      (shapes[h.k] ||= {})[h.part] = h.bend.map((v, i) => i % 2 ? v + by * (i < 2 ? a : b) : v); shapeRev++; p = geom(h.k);
      const now = p.slice(...cut); let lo = .02, hi = .98; for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (cubic(now, m)[0] < x0) lo = m; else hi = m; }
      h.at = cubic(now, h.u = lo); const miss = goal - h.at[1];
      if (Math.abs(miss) < .7 || p.kept[cut[0] / 4] < 1) break; by += miss / reach / H;
    }
    changed(h.k);
    // Дальше предела ветвь не изгибается, но чуть подаётся за рукой, а отпущенная — отскакивает.
    const over = y - h.at[1]; h.over = still() || Math.abs(over) < 4 ? 0 : Math.sign(over) * SAG * (1 - Math.exp(-Math.abs(over) / 90)); if (h.over) { br[h.k].sag ||= [0, 0]; br[h.k].pace ||= [0, 0]; }
  }
  // Возврат на место — как отпущенная резинка: чуть дальше цели и обратно.
  function reset(only) {
    if (!box || !data || held || tween) return;
    const keys = Object.keys(shapes).filter(k => !only || k === only); if (!keys.length) return;
    keys.forEach(poise); tween = { at: performance.now(), from: copy(shapes), keys }; const rest = copy(shapes); for (const k of keys) delete rest[k];
    data.onShape?.(rest); box.classList.add('shaping'); if (reduce()) tween.at = -1e4; redraw();
  }
  function settleBack() {
    const u = Math.min(1, (performance.now() - tween.at) / 620), left = u >= 1 ? 0 : (1 - u) ** 2 * (1 - 2.6 * u), c = rootPoint(), end = netPoint();
    for (const k of tween.keys) {
      if (!left || !br[k]) { if (u >= 1) delete shapes[k]; continue; }
      const from = tween.from[k], home = plain(k, c), at = [(home[0] - c[0]) / (end[0] - c[0]), (home[1] - c[1]) / H], next = {};
      if (from.node) next.node = from.node.map((v, i) => at[i] + (v - at[i]) * left);
      for (const part of ['in', 'out']) if (from[part]) next[part] = from[part].map(v => v * left);
      shapes[k] = next;
    }
    shapeRev++; for (const k of tween.keys) if (br[k]) trail(k);
    if (u >= 1) { tween = null; box.classList.remove('shaping'); placeNodes(); layout(); }
  }

  // ---------- перетаскивание ----------
  function nearestBranch(x, y) {
    let best = null, bd = Infinity, bt = .5;
    for (const k of ['proxy', 'direct', 'zapret']) {
      if (!br[k] || br[k].grow < .6 || !br[k].active || br[k].wilt || data.offline || data.phase !== 'on') continue;
      const p = geom(k);
      for (let i = 4; i <= 56; i++) { const t = i / 60, q = bez(p, t), d = Math.hypot(q[0] - x, q[1] - y); if (d < bd) { bd = d; best = k; bt = t; } }
    }
    return bd < 110 ? { k: best, t: bt } : null;
  }
  function bindDrag(lf) {
    let sx, sy, ox, oy, moved = false, id = null;
    const el = lf.el;
    el.addEventListener('pointerenter',()=>highlight(lf.b));el.addEventListener('pointerleave',()=>highlight(null));el.addEventListener('focus',()=>highlight(lf.b));el.addEventListener('blur',()=>highlight(null));
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !lf.pos || lf.saving) return;
      id = e.pointerId; el.setPointerCapture(id); moved = false;
      const sr = box.getBoundingClientRect(); sx = e.clientX; sy = e.clientY;
      ox = e.clientX - sr.left - lf.pos[0]; oy = e.clientY - sr.top - lf.pos[1];
    });
    el.addEventListener('pointermove', e => {
      if (e.pointerId !== id) return;
      if (!moved && Math.hypot(e.clientX - sx, e.clientY - sy) < 5) return;
      if (!moved) window.BranchLook?.undress(el.firstElementChild);
      moved = true; el.classList.add('drag'); dragging = true;
      const sr = box.getBoundingClientRect(), x = e.clientX - sr.left - ox, y = e.clientY - sr.top - oy;
      el.style.transform = `translate(${x - el.offsetWidth / 2}px, ${y - el.offsetHeight / 2}px)`;
      const nb = nearestBranch(x, y); dragOver = nb && nb.k;if(!raf)raf=requestAnimationFrame(frame);
    });
    const end = e => {
      if (e.pointerId !== id) return;
      id = null;
      // Просто нажали — меню с выбором пути (тянуть не обязательно).
      if (e.type === 'pointercancel') { el.classList.remove('drag'); dragging = false; dragOver = null; layout(); return; }
      if (!moved) { if (data.onPick) data.onPick({ kind: lf.kind, exe: lf.exe, key: lf.host, label: lf.label, icon: lf.icon, current: lf.pending ? lf.pending.b : lf.b }, el); return; }
      el.classList.remove('drag'); dragging = false;
      const sr = box.getBoundingClientRect(), x = e.clientX - sr.left - ox, y = e.clientY - sr.top - oy;
      const nb = nearestBranch(x, y); dragOver = null;
      if (nb) moveTo(lf, nb.k, nb.t, y); else layout();
    };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    // Захват мыши потерян без «отпустили» (окно ушло в фон и т. п.) — лист возвращается на место, а не висит.
    el.addEventListener('lostpointercapture', () => {
      if (id === null) return;
      id = null;
      if (moved) { el.classList.remove('drag'); dragging = false; dragOver = null; layout(); }
    });
    el.addEventListener('keydown', e => {
      if (lf.saving || e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      if (data.onPick) data.onPick({ kind: lf.kind, exe: lf.exe, key: lf.host, label: lf.label, icon: lf.icon, current: lf.pending ? lf.pending.b : lf.b }, el);
    });
  }
  async function moveTo(lf, k, t, y) {
    if (lf.saving || !br[k] || !br[k].active) { layout(); return; }
    if (k === lf.b) { lf.pref = t; lf.drop = true; layout(); return; }
    const before = { b: lf.b, pref: lf.pref, side: lf.side, pending: lf.pending };
    lf.b = k; lf.pref = t; lf.drop = true; lf.pending = { b: k, at: Date.now() };
    const base = bez(geom(k), t); lf.side = y !== undefined && y < base[1] ? -1 : 1;
    lf.saving = true; lf.el.setAttribute('aria-busy', 'true'); paintLeaf(lf); layout();
    let saved = false;
    try { saved = await data.onDrop(lf.host, k, { kind: lf.kind, exe: lf.exe }); } catch (_) { /* возвращаем лист */ }
    lf.saving = false; lf.el.removeAttribute('aria-busy');
    if (leaves.get(lf.host) !== lf) return;
    if (!saved) Object.assign(lf, before);
    else pulse(k, t);
    paintLeaf(lf); layout();
  }

  // ---------- рисование ----------
  const cssCache = {}; let cssAt = 0;
  function css(v, time) {
    if (time - cssAt > 700) { for (const k in cssCache) delete cssCache[k]; cssAt = time; }
    const name = v.startsWith('var(') ? v.slice(4, -1) : v;
    return cssCache[name] ??= getComputedStyle(box).getPropertyValue(name).trim() || '#888';
  }
  // Цвет ветви берётся из темы, а тему можно собрать любую: тёмно-красный на чёрном почти не виден.
  // Поэтому оттенки подбираются по контрасту с тем, на чём они лежат, а не берутся как есть.
  const parsed = new Map();
  let probe = null;
  function rgb(v) {
    if (parsed.has(v)) return parsed.get(v);
    probe ||= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    probe.clearRect(0, 0, 1, 1); probe.fillStyle = '#888'; probe.fillStyle = v; probe.fillRect(0, 0, 1, 1);
    const c = [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3);
    if (parsed.size > 200) parsed.clear();
    parsed.set(v, c); return c;
  }
  const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  const light = c => { const [r, g, b] = c.map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
  const contrast = (a, b) => { const x = light(a), y = light(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  // Сначала цвет становится ярче (или темнее) сам по себе — красный остаётся красным, — и только потом разбавляется.
  // Темнея, он густеет: слабые составляющие уходят первыми, поэтому оранжевый становится жжёным, а не бурым.
  function lift(c, from, ink, ratio) {
    const up = light(ink) > light(from), top = Math.max(1, ...c); let q = c;
    for (let i = 1; i <= 20 && contrast(q, from) < ratio; i++) q = c.map(v => up ? v * (1 + (Math.min(255, Math.max(top, 235)) / top - 1) * i / 20) : v * (1 - Math.min(1, i / 26 * (1.75 - v / top))));
    const pure = q; for (let i = 1; i <= 10 && contrast(q, from) < ratio; i++) q = mix(pure, ink, i / 10);
    return q;
  }
  // Капля светлее своей ветви — огонёк, бегущий внутри неё.
  const spark = c => hex(mix(lift(c, c, [255, 255, 255], 1.6), [255, 255, 255], .62));
  // Во сколько раз цвет светлее картины (up) или темнее её: меньше единицы — он по другую сторону.
  const signed = (c, from, up) => (up ? light(c) + .05 : light(from) + .05) / (up ? light(from) + .05 : light(c) + .05);
  // Оттенок маршрута светлее или темнее картины. Цвет узнаётся: белой или чёрной ветвь не становится.
  function shade(c, from, up) {
    const top = Math.max(1, ...c); let q = c;
    for (let i = 1; i <= 20 && signed(q, from, up) < SEEN; i++) { const n = up ? c.map(v => v * (1 + (Math.max(top, 235) / top - 1) * i / 20)) : c.map(v => v * (1 - Math.min(1, i / 26 * (1.75 - v / top)))); if (!up && Math.max(...n) < 104) break; q = n; }
    if (up) { const pure = q; for (let i = 1; i <= 7 && signed(q, from, up) < SEEN; i++) q = mix(pure, [255, 255, 255], i / 10); }
    return q;
  }
  const tones = new Map();
  function tone(color, time) {
    const col = css(color, time), under = css(sun ? 'var(--chip)' : 'var(--bg)', time), top = css(sun ? 'var(--chip-ink)' : 'var(--ink)', time), id = [col, under, top].join();
    if (tones.has(id)) return tones.get(id);
    if (tones.size > 60) tones.clear();
    const c = rgb(col), back = rgb(under), main = lift(c, back, rgb(top), 2.6);
    const t = { main: hex(main), mid: hex(mix(main, back, .28)), deep: hex(mix(main, back, .52)), glow: spark(main), on: contrast(rgb(col), [255, 255, 255]) > contrast(rgb(col), [16, 18, 20]) ? '#ffffff' : '#101214' };
    tones.set(id, t); return t;
  }
  // Оттенки вдоль ветви: на каждом участке цвет маршрута темнеет или светлеет ровно настолько, чтобы его было
  // видно на картине под ним. Переходы между участками плавные; если цвет виден и так, он не меняется.
  const SEEN = 2.5, STOPS = 40;
  function paint(k, time, dead) {
    const curve = geom(k), q = curveSamples(k), look = sun && window.BranchLook, shot = look ? look.scenery(time) : 0, flat = tone(dead ? 'var(--faint)' : br[k].color, time);
    if (!shot) return { ...flat, at: () => flat };
    const raw = rgb(css(dead ? 'var(--faint)' : br[k].color, time)), key = [raw, shot, Math.round(frameRect.left), Math.round(frameRect.top)].join();
    if (q.paint?.key === key) return q.paint;
    const under = i => look.backdrop(frameRect.left + q.points[i].point[0], frameRect.top + q.points[i].point[1]);
    const back = Array.from({ length: STOPS + 1 }, (_, i) => { const all = [-1, 0, 1].map(d => under(clamp(i * 80 / STOPS + d, 0, 80))); return [0, 1, 2].map(n => (all[0][n] + all[1][n] + all[2][n]) / 3); });
    // У каждого участка два оттенка: светлее картины и темнее её. Ветвь идёт одним из них и меняет его, только если иначе её
    // не видно: смена стоит дорого, под табличкой — ничего.
    const ways = [true, false].map(up => back.map(b => shade(raw, b, up))), plate = curve.terminal ? -1 : STOPS / 2;
    const cost = (w, i) => { const c = ways[w][i]; return Math.max(0, SEEN - signed(c, back[i], !w)) ** 2 + Math.hypot(...c.map((v, n) => v - raw[n])) / 9000; };
    const sum = [[cost(0, 0), cost(1, 0)]], from = []; for (let i = 1; i <= STOPS; i++) { const swap = i === plate + 1 ? 0 : pixels() ? .45 : 1.8; sum[i] = [0, 1].map(w => { const keep = sum[i - 1][w], other = sum[i - 1][1 - w] + swap; (from[i] ??= [])[w] = other < keep ? 1 - w : w; return Math.min(keep, other) + cost(w, i); }); }
    const way = []; way[STOPS] = sum[STOPS][0] <= sum[STOPS][1] ? 0 : 1; for (let i = STOPS; i > 0; i--) way[i - 1] = from[i][way[i]];
    const main = way.map((w, i) => ways[w][i]), soft = main.map((c, i) => [i - 1, i + 1].filter(j => way[j] === way[i]).reduce((a, j) => mix(a, main[j], .3), c));
    const list = soft.map((c, i) => ({ main: hex(c), mid: hex(mix(c, back[i], .26)), deep: hex(mix(c, back[i], .5)), glow: pixels() && way[i] ? hex(mix(c, [0, 0, 0], .38)) : spark(c) })); // в клетках капля занимает всю ширину: светлая на светлом небе выглядела бы дыркой
    const x0 = q.points[0].point[0], x1 = q.points[80].point[0], out = { key, at: t => list[Math.round(clamp(t, 0, 1) * STOPS)] };
    // Где светлый оттенок сменяется тёмным, переход короткий: его середина теряется на картине. Стоит он ровно там, где меняется картина.
    const marks = list.map((c, i) => [q.points[i * 80 / STOPS].point[0], c]), blur = pixels() ? 1 : 7;
    for (let i = STOPS - 1; i >= 0; i--) if (way[i] !== way[i + 1]) {
      const a = q.points[i * 80 / STOPS].t, b = q.points[(i + 1) * 80 / STOPS].t, N = 14, spots = Array.from({ length: N + 1 }, (_, n) => { const at = bez(curve, a + (b - a) * n / N), on = look.backdrop(frameRect.left + at[0], frameRect.top + at[1]); return { x: at[0], v: [i, i + 1].map(j => Math.min(SEEN, contrast(main[j], on))) }; });
      let best = 0, top = -1; for (let n = 0; n <= N + 1; n++) { const v = spots.reduce((sum, s, m) => sum + s.v[m < n ? 0 : 1], 0); if (v > top) { top = v; best = n; } }
      const x = best === 0 ? spots[0].x : best > N ? spots[N].x : (spots[best - 1].x + spots[best].x) / 2;
      marks.splice(i + 1, 0, [x - blur, list[i]], [x + blur, list[i + 1]]);
    }
    for (const name of ['main', 'mid', 'deep']) { const g = out[name] = ctx.createLinearGradient(x0, 0, x1, 0); let last = 0; for (const [x, c] of marks) g.addColorStop(last = Math.max(last, clamp((x - x0) / (x1 - x0 || 1), 0, 1)), c[name]); }
    return q.paint = out;
  }
  // Centreline, normals and droop wave depend only on size/route geometry.
  // Keep the same 81 samples and reuse outline buffers between animation frames.
  function curveSamples(k) {
    const p = geom(k);
    if (!samples.has(k)) {
      const points = [];
      // Табличка разрывает ветвь: сорок первая точка — её правый торец, а не середина между торцами.
      for (let i = 0; i <= 80; i++) {
        const t = p.terminal || i <= 40 ? i / 80 : i === 41 ? .500001 : .5 + (i - 41) / 78;
        points.push({ t, point: bez(p, t), normal: norm(p, t), droop: Math.sin(Math.PI * t * 2) ** 2 * 14 });
      }
      let len = 0; points.forEach((q, i) => { if (i) len += Math.hypot(q.point[0] - points[i - 1].point[0], q.point[1] - points[i - 1].point[1]); q.s = len; q.env = 0; });
      // Размах плазмы: ноль у кнопки, таблички и «Интернета» — там ветвь выходит из элемента и входит в него.
      const [cx, cy] = rootPoint(), [ex, ey] = netPoint(), [nx, ny] = p.node, off = (q, x, y, r) => Math.hypot(q.point[0] - x, q.point[1] - y) > r;
      const mid = p.terminal ? points.length - 1 : 40, a = Math.max(0, points.findIndex(q => off(q, cx, cy, sun ? sun.r : 40)) - 1);
      let b = mid, c = Math.min(mid + 1, points.length - 1), e = points.length - 1;
      if (!sun) { while (b > a + 2 && !off(points[b], nx, ny, 22)) b--; while (c < e - 2 && !off(points[c], nx, ny, 22)) c++; }
      while (e > c + 2 && !off(points[e], ex, ey, sun ? 14 : 22)) e--;
      const small = clamp(len / 620, .55, 1), swell = u => u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u) ** .75 * small; // короткой ветви — размах поменьше
      // Плазма лежит на отрезках между элементами, своей сеткой: шаги мельче, чем у самой линии.
      const beds = (p.terminal ? [[a, b]] : [[a, b], [c, e]]).filter(([i, j]) => j > i).map(([i, j], half) => {
        const px = (points[j].s - points[i].s), n = Math.max(4, Math.ceil(px / Plasma.STEP) + 1), t0 = points[i].t, t1 = points[j].t;
        for (let v = i; v <= j; v++) { points[v].half = half; points[v].f = (v - i) / (j - i) * (n - 1); points[v].env = swell((v - i) / (j - i)); }
        return Plasma.bed(Array.from({ length: n }, (_, v) => { const u = v / (n - 1), t = t0 + (t1 - t0) * u; return { t, point: bez(p, t), normal: norm(p, t), env: swell(u), droop: Math.sin(Math.PI * t * 2) ** 2 * 14 }; }));
      });
      samples.set(k, { points, beds, L: [], R: [], w0: 0, ropes: [0, 1, 2].map(() => ({ L: [], R: [], off: [] })) });
    }
    return samples.get(k);
  }
  // Номер точки ветви (с долями) для места t на ней — обратное к разбивке в curveSamples.
  const spotAt = (k, t) => k === 'tg' || t <= .5 ? t * 80 : Math.min(80, 41 + (t - .5) * 78);
  function shape(k) {
    const b = br[k], sampled = curveSamples(k), steps = 80, until = Math.max(2, Math.floor(steps * b.grow));
    const live = vigour(b);
    const w0 = b.thin || !b.active ? 1.8 : 2.4 + 1.4 * live, w1 = Math.max(1.2, w0 * .7);
    const { L, R, points } = sampled;
    for (let i = 0; i <= until; i++) {
      const { t, point: pt, normal: n, droop: wave, env, s, f, half } = points[i];
      const off = env && b.bloom ? Plasma.between(sampled.beds[half].mid, f) : 0, rag = env && b.bloom ? 1 + env * b.bloom * .75 * Plasma.noise(s / 23 - b.run * 9, clock * .8) : 1;
      const droop = sink(b, half || 0) * wave, w = (w0 + (w1 - w0) * t) / 2 * rag, l = off + w, r = off - w;
      const left = L[i] || (L[i] = [0, 0]), right = R[i] || (R[i] = [0, 0]);
      left[0] = pt[0] + n[0] * l; left[1] = pt[1] + n[1] * l + droop;
      right[0] = pt[0] + n[0] * r; right[1] = pt[1] + n[1] * r + droop;
    }
    L.length = R.length = until + 1; sampled.w0 = w0;
    return sampled;
  }
  // Сколько жизни в ветви: 0 — тишина, 1 — около мегабайта в секунду.
  const vigour = b => Math.min(1, Math.log2(Math.max(0, b.speed) / 1024 + 1) / 10);
  const still = () => reduce() || !(window.NaivkaExperience?.scale ?? 1);
  let clock = 0;
  const FLOW = 300, seedOf = k => k.length * 1.7 + k.charCodeAt(0) % 7;
  // Плазма ветви на этот кадр. В «Пикселях» она меняется шагами — десять раз в секунду, ветви по очереди.
  const beat = k => pixels() ? Math.floor(clock * 10 + LANES.indexOf(k) / 4) : clock;
  function plasma(k) {
    const b = br[k], q = curveSamples(k), now = beat(k);
    const low = sink(b, 0) + sink(b, 1) * 7;
    if (q.stirred === now && q.bloom === b.bloom && q.droop === low) return q;
    q.stirred = now; q.bloom = b.bloom; q.droop = low;
    const list = parts[k] || [], m = { time: clock, flow: b.run * FLOW, life: vigour(b), bloom: b.bloom || 0, seed: seedOf(k), lean: b.lean || 0, shake: b.shake, droop: b.droop, clumps: [] };
    // Под указателем плазма стягивается в линию — как к пальцу на стекле.
    if (b.hush > .01) m.calm = t => 1 - b.hush * Math.exp(-(((t - b.hushAt) / .05) ** 2));
    for (const bed of q.beds) {
      m.clumps = []; for (const d of list) { const f = Plasma.column(bed, d.t); if (f >= 0) m.clumps.push([Plasma.between(bed.s, f), d.size]); }
      m.droop = sink(b, bed === q.beds[0] ? 0 : 1); Plasma.stir(bed, m);
    }
    return q;
  }
  // Место t на живой ветви — вместе с тем, куда её сейчас увело.
  function core(k, t) { for (const bed of plasma(k).beds) { const f = Plasma.column(bed, t); if (f >= 0) return Plasma.spot(bed, f, Plasma.between(bed.mid, f)); } return null; }
  // Жилка j в точке пути: [сдвиг от линии, половина толщины]. Тонкая, отходит от плазмы, гуляет сама по себе и местами рвётся.
  function strand(b, k, j, { s, env }, mid) {
    const live = vigour(b), seed = seedOf(k) + j * 17.3, run = b.run * FLOW, z = clock;
    const off = mid + env * b.bloom * (7 + 9 * live) * (Plasma.noise((s - run * (.5 + j * .2)) / 112 + seed, z * .42 + j * 31) * 1.3 + Plasma.noise((s - run) / 58 + seed * 2, z * .8 + j * 13) * .22);
    return [clamp(off, -17, 17) * (env ? 1 : 0), env ? Math.sqrt(env) * b.bloom * clamp(Plasma.noise((s - run) / 47 + seed * 3, z * .5 + j * 7) * 1.7 + .45, 0, 1.15) : 0];
  }
  function weave(k) {
    const b = br[k], q = plasma(k);
    if (q.woven === clock && q.wovenBloom === b.bloom) return q.ropes;
    q.woven = clock; q.wovenBloom = b.bloom;
    q.ropes.forEach((rope, j) => {
      q.points.forEach((v, i) => {
        const { point: p, normal: n, droop } = v, [off, w] = strand(b, k, j, v, v.env ? Plasma.between(q.beds[v.half].mid, v.f) : 0), y = p[1] + sink(b, v.half || 0) * droop, l = rope.L[i] ||= [0, 0], r = rope.R[i] ||= [0, 0];
        l[0] = p[0] + n[0] * (off + w); l[1] = y + n[1] * (off + w); r[0] = p[0] + n[0] * (off - w); r[1] = y + n[1] * (off - w); rope.off[i] = off;
      });
    });
    return q.ropes;
  }
  // Плавная линия через точки: без граней там, где ветвь или волокно круто гуляет.
  function run(list, from, to, dir) {
    for (let i = from + dir; (to - i) * dir > 0; i += dir) { const [x, y] = list[i], next = list[i + dir]; ctx.quadraticCurveTo(x, y, (x + next[0]) / 2, (y + next[1]) / 2); }
    ctx.lineTo(list[to][0], list[to][1]);
  }
  // Под изогнутой табличкой ветвь не рисуем: прямая между её торцами выглянула бы наружу.
  function outline({ L, R }, gap) {
    ctx.beginPath();
    for (const [a, b] of gap && L.length > 41 ? [[0, 40], [41, L.length - 1]] : [[0, L.length - 1]]) {
      ctx.moveTo(L[a][0], L[a][1]); run(L, a, b, 1); ctx.lineTo(R[b][0], R[b][1]); run(R, b, a, -1); ctx.closePath();
    }
  }
  const pixels = () => !!sun && document.documentElement.dataset.skin === 'blocks';
  // «Никогда не проси об этом»: поверх веток — сеть взлома (hack-net.js).
  const hacked = () => !!sun && document.documentElement.dataset.skin === 'gold' && window.HackNet;
  const CELL = 4;
  // Срезы плазмы: от рваного края к середине. Чем сильнее поток, тем дальше они друг от друга — иначе середина слилась бы в пятно.
  const TONES = ['deep', 'mid', 'main'], levels = b => [0, 2.2 + 1.8 * vigour(b), 4.6 + 4.6 * vigour(b)];
  // «Пиксели»: та же плазма, но клетками, и двигается шагами, как в старых играх.
  function cells(k) {
    const b = br[k], q = curveSamples(k), until = Math.max(2, Math.floor(320 * b.grow)), key = [beat(k), until, Math.round(sink(b, 0) * 14), Math.round(sink(b, 1) * 14), Math.round(b.bloom * 9), Math.round((b.hush || 0) * 6)].join();
    if (q.cells?.key === key) return q.cells;
    const p = geom(k), seen = new Map(), id = (x, y) => (x + 512) * 8192 + y + 512, put = (x, y, rank) => { const cx = Math.round(x / CELL), cy = Math.round(y / CELL), key = id(cx, cy), was = seen.get(key); if (!was || was[2] < rank) seen.set(key, [cx, cy, rank]); };
    const { beds } = plasma(k), cut = levels(b);
    if (b.bloom > .01) for (const bed of beds) for (let f = 0; f <= bed.n - 1.001; f += .5) for (let o = -18; o <= 18; o += CELL * .6) {
      const v = Plasma.at(bed, f, o); if (v > cut[0]) put(...Plasma.spot(bed, f, o), v > cut[2] ? 2 : v > cut[1] ? 1 : 0);
    }
    for (let i = 0; i <= until; i++) { const t = i / 320, a = b.bloom > .01 && core(k, t) || bez(p, t); put(a[0], a[1] + (b.bloom > .01 ? 0 : sink(b, t <= .5 ? 0 : 1) * 14 * Math.sin(Math.PI * t * 2) ** 2), 2); }
    // Клетка-просвет между двумя закрашенными — рябь, а не рисунок.
    for (const [x, y] of [...seen.values()]) for (const [dx, dy] of [[1, 0], [0, 1]]) if (!seen.has(id(x + dx, y + dy)) && seen.has(id(x + 2 * dx, y + 2 * dy))) seen.set(id(x + dx, y + dy), [x + dx, y + dy, 0]);
    const out = q.cells = { key, deep: new Path2D(), mid: new Path2D(), main: new Path2D() };
    for (const [x, y, rank] of seen.values()) { out[TONES[rank]].rect(x * CELL - CELL / 2, y * CELL - CELL / 2, CELL, CELL); }
    return out;
  }
  const veil = (k, rest) => held ? 1 : focusRoute && focusRoute !== k || dragOver && dragOver !== k ? rest : 1;
  // Нитка от метки к своей ветви: выходит из ветви, входит в край метки. По ней бежит капля, пока сервис что-то качает.
  function thread(from, to, t, flow) {
    const mid = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], line = () => { ctx.beginPath(); ctx.moveTo(from[0], from[1]); ctx.quadraticCurveTo(mid[0], mid[1], to[0], to[1]); ctx.stroke(); };
    ctx.strokeStyle = t.main; ctx.lineWidth = 1.8; line();
    if (!flow || still()) return;
    const u = 1 - (clock * .9 + from[0] * .013) % 1, v = 1 - u, x = v * v * from[0] + 2 * v * u * mid[0] + u * u * to[0], y = v * v * from[1] + 2 * v * u * mid[1] + u * u * to[1];
    ctx.fillStyle = t.glow; if (pixels()) ctx.fillRect(x - 2, y - 2, 4, 4); else { ctx.beginPath(); ctx.arc(x, y, 2.2, 0, Math.PI * 2); ctx.fill(); }
  }
  function drawThreads(k, time) {
    const b = br[k];
    // Hidden labels have no screen position. Do not draw stems towards the
    // zero rectangle returned by getBoundingClientRect() in compact mode.
    if (!b || b.grow <= ready() || !leavesVisible) return;
    const dead = data.offline || !b.active || b.wilt, t = paint(k, time, dead);
    ctx.save(); ctx.globalAlpha = veil(k, .3) * (dead ? .55 : 1);
    for (const lf of leaves.values()) if (lf.b === k && lf.base && !lf.over && lf.pos && !lf.el.classList.contains('drag') && lf.el.getClientRects().length) {
      // Метка едет на новое место плавно — нитка тянется за ней.
      const base = b.bloom > .01 && core(k, lf.t) || [lf.base[0], lf.base[1] + sink(b, lf.t <= .5 ? 0 : 1) * Math.sin(Math.PI * lf.t * 2) ** 2 * 14], r = lf.el.getBoundingClientRect(), a = lf.rib?.mid[2] || 0, in_ = lf.side * (lf.h / 2 - 1);
      lf.pin = base; thread(base, [r.left - frameRect.left + r.width / 2 + Math.sin(a) * in_, r.top - frameRect.top + r.height / 2 - Math.cos(a) * in_], t.at(lf.t), !dead && lf.el.dataset.flow === 'true');
    }
    const more = badges.get(k); if (more?.away) thread(b.bloom > .01 && core(k, more.t) || more.base, [more.base[0] + more.dx + more.w / 2, more.base[1] + more.dy + more.h / 2], t.at(more.t));
    ctx.restore();
  }
  function drawBranch(k, time) {
    const b = br[k];
    if (!b || b.grow < 0.01) return;
    const dead = data.offline || !b.active || b.wilt, t = paint(k, time, dead), gap = !!geom(k).across && !geom(k).terminal;
    ctx.save();
    // «Всё через сервер»: прямая ветка остаётся целой, но тонкой и бледной — по ней идёт только локальная сеть и ваши правила.
    ctx.globalAlpha = dead ? .55 : b.thin ? .45 : veil(k, .25);
    if (pixels()) { const c = cells(k); for (const shade of ['deep', 'mid', 'main']) { ctx.fillStyle = t[shade]; ctx.fill(c[shade]); } }
    else {
      if (b.bloom > .01) {
        const { beds } = plasma(k);
        if (hacked()) HackNet.rail(ctx, beds, t.main, b.bloom);
        levels(b).forEach((level, i) => {
          if (i === 2) { ctx.fillStyle = t.main; for (const rope of weave(k)) { outline(rope, gap); ctx.fill(); } } // волокна: внутри плазмы и рядом с ней
          ctx.fillStyle = t[TONES[i]]; for (const bed of beds) { Plasma.trace(bed, level, ctx); ctx.fill('evenodd'); }
        });
      }
      outline(shape(k), gap); ctx.fillStyle = t.main; ctx.fill();
    }
    ctx.restore();
    if (parts[k]?.length) drawDrops(k, t);
  }
  // Узел захвачен, когда ветвь до него дошла: скобки сходятся один раз.
  const taken = {};
  function drawFrames(time) {
    const hold = (id, k, wait) => { if (br[k].grow < ready()) { delete taken[id]; return 0; } taken[id] ??= time + wait; return still() ? 1 : clamp((time - taken[id]) / 620, 0, 1); };
    let net = 0, far = null;
    for (const k in br) {
      if (geom(k).terminal) continue;
      const v = hold(k, k, 0); if (!v) continue;
      const dead = data.offline || !br[k].active || br[k].wilt, t = paint(k, time, dead), el = nodesEl.querySelector(`.route-node[data-key="${k}"]`); if (!el?.offsetWidth) continue;
      ctx.save(); ctx.globalAlpha = dead ? .5 : veil(k, .3);
      const q = curveSamples(k); if (geom(k).across && q.plateWidth !== el.offsetWidth) { q.plateWidth = el.offsetWidth; q.plate = ribbon(k, middle(k), 0, el.offsetWidth); }
      if (q.plate) HackNet.brackets(ctx, q.plate, el.offsetWidth, el.offsetHeight, t.at(.5).main, v);
      ctx.restore();
      if (v > net && !dead) { net = v; far = t.at(1).main; }
    }
    if (leavesVisible) for (const lf of leaves.values()) if (lf.pin && lf.base && !lf.over && br[lf.b]?.grow > ready() && !lf.el.classList.contains('drag')) { ctx.save(); ctx.globalAlpha = veil(lf.b, .3); const t = paint(lf.b, time, data.offline).at(lf.t); HackNet.clamp(ctx, lf.pin, t.main, t.glow); ctx.restore(); }
    const end = nodesEl.querySelector('.br-node[data-key="net"]');
    if (end?.offsetWidth && far) { const [x, y] = netPoint(); HackNet.corners(ctx, x, y, end.offsetHeight / 2, far, hold('net', Object.keys(br).find(k => br[k].grow >= ready() && !geom(k).terminal), 420)); }
  }
  // Сгустки бегут по плазме: загрузка — к компьютеру (t уменьшается), отдача — к интернету. Размер и ход у каждого свои.
  function feed(k) {
    const b = br[k], list = parts[k] || (parts[k] = []);
    if (data.offline || !b.active || b.wilt || still() || b.grow < .98) { list.length = 0; return; }
    for (const direction of [-1, 1]) {
      const speed = direction < 0 ? b.down : b.up;
      const want = speed < 50 ? 0 : Math.ceil(Math.min(14, Math.ceil(Math.log2(speed / 1024 + 1) * 1.4)) * (window.NaivkaExperience?.scale ?? 1));
      const stream = list.filter(q => q.direction === direction);
      while (stream.length < want) { const q = { t: Math.random(), direction, j: Math.floor(Math.random() * 3), size: .7 + Math.random() * .7, pace: .75 + Math.random() * .5, seed: Math.random() * 200 }; list.push(q); stream.push(q); }
      for (const q of stream.slice(want)) list.splice(list.indexOf(q), 1);
      const pace = .1 + Math.min(.16, Math.log10(speed / 1024 + 1) * .035);
      for (const q of stream.slice(0, want)) q.t = (q.t + direction * pace * q.pace * frameDt + 1) % 1;
    }
  }
  // Сгусток — светлая капля с рваным хвостом: хвост отстаёт, поэтому видно, куда она идёт.
  const DROP = [[.9, 0], [.8, .6], [.45, 1], [0, .9], [-.7, .55], [-1.6, .3], [-2.8, .12], [-3.8, 0]];
  function drawDrops(k, t) {
    const b = br[k], { beds } = plasma(k), live = vigour(b);
    ctx.save();
    for (const q of parts[k]) for (const bed of beds) {
      const f = Plasma.column(bed, q.t); if (f < 0) continue;
      const step = bed.s[bed.n - 1] / (bed.n - 1), env = Plasma.between(bed.env, f), lane = (q.j - 1) * env * b.bloom * (.9 + 1.5 * live);
      ctx.globalAlpha = veil(k, .2) * Math.min(1, Math.sin(Math.PI * q.t) * 3); ctx.fillStyle = t.at(q.t).glow;
      const slim = clamp(env * 1.8, .4, 1); // у элементов ветвь тонкая, и капля не шире неё
      if (pixels() && slim < .6) continue;
      if (pixels()) { const [x, y] = Plasma.spot(bed, f, Plasma.between(bed.mid, f) + lane); ctx.fillRect(Math.round(x / CELL) * CELL - CELL / 2, Math.round(y / CELL) * CELL - CELL / 2, CELL, CELL); continue; }
      const edge = side => DROP.map(([along, wide], i) => { const at = clamp(f + q.direction * along * 4.2 * q.size / step, 0, bed.n - 1.001), r = wide * 1.55 * slim * q.size * (1 + .6 * Plasma.noise(q.seed + i * .8 + side * 9, clock * 2.6)); return Plasma.spot(bed, at, Plasma.between(bed.mid, at) + lane * (Plasma.between(bed.env, at) / (env || 1)) + side * r); });
      const ring = [...edge(1), ...edge(-1).reverse()]; ctx.beginPath();
      ring.forEach((a, i) => { const c = ring[(i + 1) % ring.length], x = (a[0] + c[0]) / 2, y = (a[1] + c[1]) / 2; if (!i) { const z = ring[ring.length - 1]; ctx.moveTo((z[0] + a[0]) / 2, (z[1] + a[1]) / 2); } ctx.quadraticCurveTo(a[0], a[1], x, y); });
      ctx.fill();
    }
    ctx.restore();
  }
  // Ручка под указателем: за это место ветвь можно потянуть.
  function drawGrip(time) {
    if (!grip || !br[grip.k]) return;
    const [x, y] = held ? held.at : grip.at, t = paint(grip.k, time).at(grip.t), r = held ? 9 : 7;
    ctx.save(); ctx.fillStyle = t.main; ctx.strokeStyle = t.glow; ctx.lineWidth = 2.4;
    ctx.beginPath(); if (pixels()) ctx.rect(x - r, y - r, r * 2, r * 2); else ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke(); ctx.restore();
  }
  const pulses = [];
  function pulse(k, t = 0) {
    if (reduce()) return;
    pulses.push({ k, t, at: performance.now() });
    if (pulses.length > 8) pulses.shift();
  }
  function drawPulses(time) {
    for (let i = pulses.length - 1; i >= 0; i--) {
      const q = pulses[i], progress = Math.max(0, time - q.at) / 1300; // после подвисания кадр бывает старше события
      if (progress >= 1 || reduce()) { pulses.splice(i, 1); continue; }
      const b = br[q.k]; if (!b || b.grow < .9) continue;
      const t = q.t + (1 - q.t) * progress, pos = bez(geom(q.k), t);
      ctx.save(); ctx.strokeStyle = paint(q.k, time).at(t).main; ctx.globalAlpha = (1 - progress) * .7; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(pos[0], pos[1], 3 + progress * 7, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
  }
  // Пока что-то тащат, ветки — широкие подписанные дорожки: в них легко попасть.
  const BAND_NAME = { proxy: 'ЧЕРЕЗ СЕРВЕР', direct: 'НАПРЯМУЮ', zapret: 'ЧЕРЕЗ ZAPRET' };
  function drawBands(time) {
    for (const k of ['proxy', 'direct', 'zapret']) {
      const b = br[k];
      if (!b || b.grow < .6 || !b.active || b.wilt || data.offline || data.phase!=='on') continue;
      const p = geom(k), col = css(b.color, time);
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) { const q = bez(p, i / 40); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }
      ctx.strokeStyle = col; ctx.lineWidth = 64; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.globalAlpha = dragOver === k ? .28 : .1; ctx.stroke();
      const q = bez(p, .8);
      ctx.globalAlpha = dragOver === k ? 1 : .75; ctx.fillStyle = col;
      ctx.font = '600 11px ' + (getComputedStyle(box).fontFamily || 'sans-serif');
      ctx.textAlign = 'center'; ctx.fillText(BAND_NAME[k], q[0], q[1] + (k === 'proxy' ? 26 : k === 'zapret' ? -20 : 24));
      ctx.restore();
    }
  }

  const ready = () => sun ? .93 : .6; // с какого роста ветки на ней видны метки: на картине — когда дорога уже дошла
  let growKey = '';
  // Подключение — одно движение: ветки вырастают из кнопки по очереди, узлы раскрываются следом.
  const GROW_DELAY = { proxy: 250, tg: 450, zapret: 650, direct: 0 };
  const lag = () => sun ? 620 : 0; // на картине сначала доезжает солнце, потом из него растут дороги
  let onAt = 0, lastPhase = '', lastFrame = 0, frameDt = 1 / 60;
  function frame(time) {
    raf = 0;
    if (!box || !box.isConnected || document.hidden || box.closest('[inert]') || !data) { lastFrame = 0; return; }
    if (!reduce()) raf = requestAnimationFrame(frame);
    frameDt = lastFrame ? Math.min(.05, (time - lastFrame) / 1000) : 1 / 60; lastFrame = time;
    if (!still()) clock += frameDt;
    if (tween) settleBack();
    if (drawnRev !== shapeRev) { drawnRev = shapeRev; placeNodes(); follow(); }
    leavesVisible = leavesEl.getClientRects().length > 0;
    frameRect = box.getBoundingClientRect();
    // Масштаб задаём в каждом кадре: после сбоя видеодрайвера холст его забывает, и ветви рисовались бы мельче и в стороне от табличек.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const since = performance.now() - onAt;
    for (const k in br) {
      const b = br[k];
      const target = b.target > 0 && since < (GROW_DELAY[k] || 0) + lag() && !reduce() ? 0 : b.target;
      b.grow += (target - b.grow) * (reduce() ? 1 : 1 - Math.exp(-frameDt * 7));
      if (Math.abs(target - b.grow) < .002) b.grow = target;
      const ease = reduce() ? 1 : 1 - Math.exp(-frameDt * 6);
      b.speed += (b.want - b.speed) * ease;
      b.down += (b.wantDown - b.down) * ease; b.up += (b.wantUp - b.up) * ease;
      b.droop += ((data.offline || data.phase === 'revive' || data.phase === 'blocked' ? 1 : 0) - b.droop) * ease;
      // Ветвь распускается в плазму, когда выросла, и собирается в одну линию, когда по ней ничего не может идти.
      const alive = b.grow >= .98 && b.active && !b.wilt && !b.thin && !data.offline && data.phase === 'on';
      b.bloom += ((alive ? 1 : 0) - b.bloom) * (reduce() ? 1 : 1 - Math.exp(-frameDt * 4)); if (b.bloom < .004) b.bloom = 0;
      b.run += (b.up > b.down ? 1 : -1) * (.1 + .55 * vigour(b)) * (still() ? 0 : frameDt);
      b.lean = (b.lean || 0) + ((b.up > b.down ? 1 : -1) - (b.lean || 0)) * ease;
      b.shake = reduce() ? 0 : b.shake * Math.exp(-frameDt * 3.4); if (b.shake < .01) b.shake = 0; spring(k, b);
      const touch = grip?.k === k; if (touch) b.hushAt = !held || held.k !== k ? grip.t : held.part === 'node' ? .5 : geom(k).terminal ? held.u : held.part === 'in' ? held.u / 2 : .5 + held.u / 2;
      b.hush = (b.hush || 0) + ((touch ? 1 : 0) - (b.hush || 0)) * (reduce() ? 1 : 1 - Math.exp(-frameDt * 12)); if (b.hush < .01) b.hush = 0;
      feed(k);
    }
    const key = Object.keys(br).map(k => k + (br[k].grow > ready() ? 1 : 0)).join('');
    if (key !== growKey) { growKey = key; layout(); }
    if (dragging) drawBands(time);
    const order = ['tg', 'zapret', 'proxy', 'direct'];
    for (const k of order) drawThreads(k, time);
    for (const k of order) drawBranch(k, time);
    if (hacked()) drawFrames(time);
    drawPulses(time);
    cutHoles();
    drawGrip(time);
  }

  // ---------- вход из app.js раз в секунду ----------
  function update(container, d) {
    mount(container, d);
    if (d.phase === 'on' && lastPhase !== 'on') { if (!['revive', 'blocked'].includes(lastPhase)) onAt = performance.now(); popNodes = true; pulse('proxy'); }
    else if (d.phase === 'on' && data && (data.offline && !d.offline || data.lanes.find(l => l.key === 'proxy')?.node?.title !== d.lanes.find(l => l.key === 'proxy')?.node?.title)) pulse('proxy', .4);
    box.dataset.phase = d.phase;
    lastPhase = d.phase;
    data = d;
    if (!held && !tween && JSON.stringify(d.shape || {}) !== JSON.stringify(shapes)) { shapes = copy(d.shape); shapeRev++; }
    // Размер схемы сверяем каждую секунду, а не только по ResizeObserver: после сворачивания в трей
    // и разворачивания WebView не всегда сообщает о новом размере — ветки и узлы съезжали. Масштаб меняется, когда окно
    // переносят на другой экран: сам размер при этом прежний.
    const r = box.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && (Math.min(2, devicePixelRatio || 1) !== dpr || Math.abs(r.width - W) > 1 || Math.abs(r.height - H) > 1 || !!sun !== !!box.closest('.panorama'))) resize();
    const keys = new Set(d.lanes.map(l => l.key));
    for (const l of d.lanes) {
      const b = br[l.key] || (br[l.key] = { grow: 0, speed: 0, down: 0, up: 0, droop: 0, bloom: 0, run: 0, shake: 0 });
      Object.assign(b, { color: l.color, active: l.active, want: l.active ? l.speed : 0, wilt: l.wilt,
        wantDown: l.active ? Math.max(0, l.down ?? l.speed) : 0, wantUp: l.active ? Math.max(0, l.up || 0) : 0,
        thin: !!l.thin, target: l.active ? 1 : 0 });
    }
    for (const k in br) if (!keys.has(k)) { delete br[k]; delete parts[k]; }
    try { renderNodes(); } catch (e) { nodesSig = ''; console.error('branches: nodes', e); }
    placeNodes();
    syncLeaves();
    if (!held && !tween) layout(); // пока ветвь тянут, метки едут с ней (follow), а не ищут новые места
    if (!raf && !document.hidden) raf = requestAnimationFrame(frame);
    return overflow;
  }

  // Перетаскивание программы с полки (она вне схемы): app.js сообщает, где указатель.
  function hoverAt(cx, cy) {
    if (!box) return null;
    const r = box.getBoundingClientRect();
    dragging = true;
    const nb = nearestBranch(cx - r.left, cy - r.top);
    dragOver = nb && nb.k;if(!raf)raf=requestAnimationFrame(frame);
    return dragOver;
  }
  function endHover() { dragging = false; const k = dragOver; dragOver = null;if(box&&!raf)raf=requestAnimationFrame(frame); return k; }
  // Путь выбран в меню — лист переезжает на новую ветку (правило уже сохранено в app.js).
  function moveLeaf(host, k) {
    const lf = leaves.get(host);
    if (!lf || !br[k]) return;
    lf.b = k; lf.pref = .65 + Math.random() * .25; lf.drop = true; lf.pending = { b: k, at: Date.now() };
    pulse(k, lf.pref); paintLeaf(lf); layout();
  }

  function clearLeaf(host) {
    const lf = leaves.get(host); if (lf) lf.pending = null;
  }
  return { update, unmount, hoverAt, endHover, moveLeaf, clearLeaf, reset: () => reset() };
})();
