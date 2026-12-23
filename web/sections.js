'use strict';
// Рисунки разделов: дорога со шлагбаумом («Обход»), пути режимов («Правила») и другие картинки, которые
// показывают состояние вместо строчки текста. Только вид: действия и данные остаются в app.js.
window.Sections = (() => {
  const ico = d => s('svg', { viewBox: '0 0 24 24', class: 'ico', 'aria-hidden': 'true' }, s('path', { d }));
  const line = (d, cls) => s('path', { d, class: cls, 'vector-effect': 'non-scaling-stroke' });

  // Точка, которая едет по дороге: по горизонтали и по вертикали двигают два вложенных слоя — это делает
  // видеокарта, без перерисовки. Кривая cubic-bezier(.5, 0, .5, 1) в стилях — та же, что у линии дороги.
  function rider(cls, y, delay) {
    const dot = h('span', { class: 'rd-dot ' + cls, 'aria-hidden': 'true' }, h('span', null, h('i')));
    dot.style.setProperty('--y', y + '%'); dot.style.setProperty('--d', delay + 's');
    return dot;
  }

  // Шлагбаум: стрела поднимается, когда дорога открыта.
  const barrier = () => s('svg', { viewBox: '0 0 96 96', class: 'rd-gate', 'aria-hidden': 'true' },
    s('g', { class: 'arm' }, s('rect', { x: 20, y: 40, width: 72, height: 10, rx: 3, class: 'a' }),
      ...[34, 54, 74].map(x => s('path', { d: `M${x} 40h9l-5 10h-9z`, class: 'b' }))),
    s('rect', { x: 14, y: 32, width: 16, height: 58, rx: 4, class: 'post' }), s('circle', { cx: 22, cy: 45, r: 5, class: 'eye' }));

  const MARK = { ok: 'открыт', server: 'через сервер', bad: 'не открывается', off: 'закрыт', wait: 'проверяю' };

  // state: on — проехать можно, wait — подбираю, bad — не справляется, off — закрыто.
  // detour — объезд поверх шлагбаума (Telegram), иначе дорога идёт прямо через него (zapret).
  function road(state, marks, detour) {
    const n = marks.length, y = i => (i + .5) / n * 100;
    const el = h('div', { class: 'road' + (detour ? ' detour' : ''), 'data-state': state, role: 'img',
      'aria-label': marks.map(m => m.label + ': ' + (m.note || MARK[m.state])).join(', ') },
      h('span', { class: 'rd-pc', 'aria-hidden': 'true' }, svgIcon('pc')),
      h('span', { class: 'rd-in' }, h('i')), barrier(),
      h('span', { class: 'rd-fork' }, s('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
        ...marks.map((m, i) => { const p = line(`M0 50C50 50 50 ${y(i)} 100 ${y(i)}`, 'rd-line'); p.dataset.state = m.state; return p; })),
        ...marks.map((m, i) => m.state === 'ok' && rider('fork', y(i) - 50, i * .55))),
      detour && h('span', { class: 'rd-over' }, s('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
        line('M0 100C25 100 25 6 50 6S75 100 100 100', 'rd-line')), state === 'on' && rider('over', -94, 0), state === 'on' && rider('over', -94, 1.3)),
      h('span', { class: 'rd-marks' }, marks.map(m => h('span', { class: 'rd-mark', 'data-state': m.state }, h('i', null, ico(m.icon)),
        h('span', null, h('b', null, m.label), h('small', null, m.note || MARK[m.state]))))));
    if (!detour && state === 'on') el.querySelector('.rd-in').append(rider('in', 0, 0), rider('in', 0, 1.1));
    return el;
  }

  // Крупное состояние: одно слово и строчка подробностей под ним.
  const state = (kind, title, note, ...rest) => h('div', { class: 'st-line', 'data-kind': kind, role: 'status' },
    h('b', null, title), note && h('span', null, note), ...rest);

  // Рельеф: история замеров как холмы своей темы. Пиксели — ступеньками, «Никогда не проси» — гранями.
  // Замеры без ответа (0) в линию не входят и отмечены трещинами.
  const W = 600, H = 100;
  function curve(pts) {
    const kind = document.documentElement.dataset.scene;
    if (kind === 'blocks') return pts.map(([x, y], i) => i ? `H${((pts[i - 1][0] + x) / 2).toFixed(1)}V${y.toFixed(1)}` : `M${x.toFixed(1)} ${y.toFixed(1)}`).join('') + `H${pts[pts.length - 1][0].toFixed(1)}`;
    if (kind === 'gold') return pts.map(([x, y], i) => (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)).join('');
    return pts.map(([x, y], i) => { if (!i) return `M${x.toFixed(1)} ${y.toFixed(1)}`; const [a, b] = pts[i - 1], m = ((a + x) / 2).toFixed(1); return `C${m} ${b.toFixed(1)} ${m} ${y.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`; }).join('');
  }
  function ridge(points, top = 4, floor = 58) { // floor — уровень земли: под ним лежат кнопки
    if (!points || points.length < 2) return null;
    const max = Math.max(...points.map(p => p.ms || 0), 100) * 1.05, x = i => i / (points.length - 1) * W;
    const pts = points.map((p, i) => p.ms > 0 ? [x(i), floor - p.ms / max * (floor - top)] : null).filter(Boolean);
    if (pts.length < 2) return null;
    pts[0][0] = 0; pts[pts.length - 1][0] = W;
    const d = curve(pts);
    return s('svg', { class: 'ridge', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      s('path', { d: `${d}V${H}H0z`, class: 'fill' }), line(d, 'top'),
      ...points.map((p, i) => p.ms > 0 ? null : s('path', { d: `M${x(i).toFixed(1)} ${top}V${floor}`, class: 'gap', 'vector-effect': 'non-scaling-stroke' })));
  }

  // Режим маршрутов картинкой: российские сайты мимо сервера или всё через него.
  function modeArt(mode) {
    const all = mode === 'global', disc = (x, y, d, cls) => s('g', { class: 'ma-disc ' + (cls || ''), transform: `translate(${x} ${y})` }, s('circle', { r: 17 }), s('path', { d, transform: 'translate(-10 -10) scale(.833)' }));
    return s('svg', { viewBox: '0 0 300 104', class: 'mode-art', 'aria-hidden': 'true' },
      s('path', { class: 'ma-road via', d: 'M30 52C80 52 90 28 150 28H262' }),
      s('path', { class: 'ma-road ' + (all ? 'via' : 'past'), d: all ? 'M150 28C205 28 205 78 262 78' : 'M30 52C80 52 90 78 150 78H262' }),
      disc(30, 52, ICONS.pc, 'pc'), disc(150, 28, ICONS.server, 'srv'), disc(268, 28, ICONS.globe),
      s('g', { transform: 'translate(251 66)' }, s('rect', { width: 34, height: 24, rx: 4, fill: '#fff' }), s('rect', { y: 8, width: 34, height: 8, fill: '#2f55a4' }), s('path', { d: 'M0 16h34v4a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4z', fill: '#c8322f' })));
  }

  // График-пейзаж: трафик по дорогам — холмы, стоящие друг на друге. layers — [ключ, цвет] снизу вверх.
  // Последний замер лежит за правым краем: картинка въезжает на один шаг за секунду, до следующего замера.
  function hills(rows, layers, n, max, up) {
    const step = 1000 / (n - 2), x = i => (i + n - rows.length) * step, y = v => 100 - v / max * 100, end = `V101H${x(0).toFixed(1)}z`;
    const base = rows.map(() => 0), used = layers.filter(([k]) => rows.some(r => r[k] > 0)).map(([k, color]) => {
      rows.forEach((r, i) => { base[i] += r[k]; });
      return [curve(base.map((v, i) => [x(i), y(v)])), color];
    });
    const el = s('svg', { class: 'crest', viewBox: '0 0 1000 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      ...used.reverse().flatMap(([d, color]) => { const top = line(d, 'rim'), fill = s('path', { d: d + end, class: 'hill' }); for (const e of [fill, top]) e.style.setProperty('--h', color); return [fill, top]; }),
      rows.some(r => up(r) > 0) ? line(curve(rows.map((r, i) => [x(i), y(up(r))])), 'up') : null);
    el.style.setProperty('--step', (-100 / (n - 2)).toFixed(3) + '%');
    return el;
  }

  // Три дороги к одному сайту: какая открыта, какая перекрыта и по какой он идёт сейчас.
  // roads — [{ key, icon, label, note, state, now, tip }], state: ok | bad | off | wait.
  function ways(roads, site) {
    const y = i => (i + .5) / roads.length * 100;
    return h('div', { class: 'ways', role: 'img', 'aria-label': roads.map(r => r.label + ': ' + r.note).join(', ') },
      h('span', { class: 'rd-pc', 'aria-hidden': 'true' }, svgIcon('pc')),
      h('div', { class: 'wy-roads' }, s('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
        ...roads.map((r, i) => { const p = line(`M0 50C14 50 10 ${y(i)} 26 ${y(i)}H74C90 ${y(i)} 86 50 100 50`, 'wy-line'); p.dataset.state = r.state; p.dataset.key = r.key; return p; })),
        ...roads.map(r => h('span', { class: 'rd-mark wy-mark', 'data-state': r.state, 'data-key': r.key, title: r.tip || '' }, h('i', null, svgIcon(r.icon)),
          h('span', null, h('b', null, r.label), h('small', null, r.note)), r.now ? h('em', null, 'сейчас') : null))),
      h('span', { class: 'rd-mark wy-site' }, h('i', null, ico(site.icon)), h('span', null, h('b', null, site.label))));
  }

  // Значок параметра: на цветной плашке, которая загорается вместе с переключателем.
  const pic = name => h('i', { class: 'set-pic', 'aria-hidden': 'true' }, svgIcon(name));

  // Рисунки вариантов в «Настройках», поле 120×68. Буква класса — роль цвета: t — акцент, d — напрямую,
  // k — текст, f — фон деталей, l — линия; заглавная — обводка вместо заливки.
  const R = (x, y, w, hh, c, rx = 3) => s('rect', { x, y, width: w, height: hh, rx, class: 'a-' + c });
  const P = (d, c) => s('path', { d, class: 'a-' + c });
  const O = (cx, cy, r, c) => s('circle', { cx, cy, r, class: 'a-' + c });
  const rows = (n, hh, gap, y0) => Array.from({ length: n }, (_, i) => [R(12, y0 + i * (hh + gap), 96, hh, 'f'), O(12 + hh / 2 + 2, y0 + i * (hh + gap) + hh / 2, hh / 4, i ? 'l' : 't')]).flat();
  const wave = (n, y) => P(`M8 ${y}` + Array.from({ length: 4 }, (_, i) => `q6.500 ${-6 - n * 3} 13 0t13 0`).join(''), n > 1 ? 'T' : 'L');
  const sky = (bg, ground, ...rest) => [s('rect', { x: 0, y: 0, width: 120, height: 68, fill: bg }), ...rest, s('path', { d: 'M0 50L18 34 34 48 56 26 80 50 98 38 120 52V68H0z', fill: ground })];
  const disc = (cx, cy, r, fill) => s('circle', { cx, cy, r, fill });
  // Линии выходят из программ и заходят в сервер (или в точку «напрямую»).
  const apps = (all, y0) => [16.5, 34.5, 52.5].map((y, i) => i < 2 || all ? P(`M22 ${y}C55 ${y} 55 ${y0} 90 ${y0}`, 'T') : P(`M22 ${y}H100`, 'D')).concat([10, 28, 46].map(y => R(10, y, 13, 13, 'k', 3)), all ? [] : O(100, 52.5, 5, 'd'));
  const srv = (x, y) => [0, 1, 2].flatMap(i => [R(x, y + i * 10, 24, 8, 'k', 2), O(x + 5, y + 4 + i * 10, 1.6, 't')]);
  const sheet = (x, y) => [P(`M${x} ${y}h20l9 9v29h-29z`, 'k'), P(`M${x + 7} ${y + 17}h15M${x + 7} ${y + 25}h15`, 'B')];
  const SHOTS = {
    proxy: () => [...apps(false, 24), ...srv(88, 10)], tun: () => [...apps(true, 34), ...srv(88, 20)],
    list: () => [R(8, 8, 22, 52, 'f', 5), ...[17, 28, 39, 50].map((y, i) => O(19, y, 3.4, i ? 'l' : 't')), R(36, 8, 76, 52, 'f', 5)],
    wheel: () => [R(36, 8, 76, 52, 'f', 5), O(8, 34, 23, 'L'), O(8, 34, 9, 'k'), ...[-60, -20, 20, 60].map((a, i) => O(8 + 23 * Math.cos(a * Math.PI / 180), 34 + 23 * Math.sin(a * Math.PI / 180), 4.4, i === 1 ? 't' : 'l'))],
    home1: () => [R(8, 8, 104, 52, 'f', 5), O(60, 26, 9, 't'), P('M8 48C40 48 40 40 60 40S84 30 112 30M60 40C84 40 84 52 112 52', 'L')],
    home2: () => [R(8, 8, 66, 28, 'f', 4), O(41, 22, 7, 't'), R(78, 8, 34, 28, 'f', 4), R(8, 40, 32, 20, 'f', 4), R(44, 40, 30, 20, 'f', 4), R(78, 40, 34, 20, 'f', 4), P('M82 30l7-8 6 5 10-12', 'T'), P('M12 53h20M48 53h14M82 53h20', 'L')],
    branches: () => [P('M18 34C52 34 48 14 100 14', 'T'), P('M18 34H100', 'D'), P('M18 34C52 34 48 54 100 54', 'L'), O(18, 34, 7, 'k'), O(100, 14, 5, 't'), O(100, 34, 5, 'd'), O(100, 54, 5, 'l')],
    orbit: () => [O(60, 34, 15, 'L'), O(60, 34, 27, 'L'), O(60, 34, 6, 'k'), O(75, 34, 5, 't'), O(41, 15, 5, 'd'), O(66, 60.300, 5, 'l')],
    tree: () => [P('M60 16V32M24 50V32H96V50M60 32V50', 'L'), O(60, 13, 7, 'k'), O(24, 53, 6, 't'), O(60, 53, 6, 'd'), O(96, 53, 6, 'l')],
    label1: () => [16, 50, 84].map((x, i) => R(x, 24, 20, 20, i ? 'l' : 't', 5)),
    label2: () => [16, 50, 84].flatMap((x, i) => [R(x, 13, 20, 20, i ? 'l' : 't', 5), R(x - 3, 40, 26, 5, 'k', 2), R(x + 1, 49, 18, 4, 'l', 2)]),
    dense1: () => rows(2, 17, 7, 13), dense2: () => rows(4, 8, 4, 12),
    ...Object.fromEntries([80, 90, 100, 110, 120].map(n => ['size' + n, () => { const k = (n / 100) ** 2.2; return [R(8, 8, 104, 52, 'f', 5), O(34, 34, 11 * k, 't'), R(54, 34 - 9 * k, 34 * k, 6 * k, 'k', 3 * k), R(54, 34 + 3 * k, 24 * k, 5 * k, 'l', 2.5 * k)]; }])),
    fx0: () => [O(60, 26, 10, 'l'), P('M8 50H112', 'L')], fx1: () => [O(60, 25, 10, 't'), wave(1, 50)],
    fx2: () => [O(60, 22, 10, 't'), wave(2, 44), wave(1, 56)], fx3: () => [O(60, 18, 14, 'S'), O(60, 18, 9, 't'), wave(3, 40), wave(2, 50), wave(1, 60)],
    snd0: () => [P('M14 34H106', 'L')], snd1: () => [P('M14 34q7.700-12 15.300 0t15.300 0 15.300 0 15.300 0 15.300 0 15.300 0', 'T')],
    snd2: () => [22, 40, 30, 48, 24, 36, 16].map((v, i) => R(16 + i * 13, 34 - v / 2, 7, v, 't', 3)), snd3: () => [P('M12 44h12V22h14v22h14V22h14v22h14V22h14v22h14', 'T')],
    sky0: () => [R(0, 0, 120, 68, 'f', 0), P('M44 18L76 50M76 18L44 50', 'L')],
    sky1: () => [...sky('#8fc4dd', '#4d7c74', disc(34, 18, 9, '#ffe8a8')), s('path', { d: 'M60 0H120V68H60z', fill: '#252b45' }), disc(90, 18, 8, '#e9e6d2'), s('path', { d: 'M60 30L80 50 98 38 120 52V68H60z', fill: '#171c30' })],
    sky2: () => sky('#f2c3a2', '#7d5a63', disc(56, 32, 11, '#fff0cf')), sky3: () => sky('#8fc4dd', '#4d7c74', disc(84, 16, 10, '#ffe8a8')),
    sky4: () => sky('#cf7059', '#54304a', disc(30, 38, 12, '#ffc982')), sky5: () => sky('#252b45', '#171c30', disc(86, 17, 9, '#e9e6d2'), ...[[18, 14], [40, 9], [60, 18], [108, 30], [28, 26]].map(([x, y]) => disc(x, y, 1.300, '#cdd2ea'))),
    simple: () => [R(26, 4, 68, 60, 'f', 7), O(60, 27, 13, 't'), P('M60 20v7M55.500 23.500a6.500 6.500 0 1 0 9 0', 'B'), R(36, 48, 48, 9, 'l', 4)],
    share: () => [R(6, 14, 40, 26, 'k', 3), R(20, 42, 12, 4, 'k', 1), P('M52 22q5 5 0 10M58 18q8 9 0 18M64 14q11 13 0 26', 'T'), R(74, 8, 40, 24, 'l', 3), R(80, 40, 28, 18, 'l', 5), P('M88 46v6M85 49h6', 'B')],
    core: () => [R(38, 12, 44, 44, 'k', 6), R(49, 23, 22, 22, 't', 3), P('M48 12V4M60 12V4M72 12V4M48 64V56M60 64V56M72 64V56M38 24H28M38 34H28M38 44H28M92 24H82M92 34H82M92 44H82', 'L')],
    save: () => [...sheet(18, 15), P('M54 34h24M70 26l8 8-8 8', 'T'), R(86, 14, 26, 40, 'l', 3), P('M92 24h14M92 34h14M92 44h14', 'B')],
    restore: () => [R(8, 14, 26, 40, 'l', 3), P('M14 24h14M14 34h14M14 44h14', 'B'), P('M42 34h24M58 26l8 8-8 8', 'T'), ...sheet(74, 15)],
    ru: () => [s('text', { x: 60, y: 47, 'text-anchor': 'middle', class: 'a-k a-text' }, 'Я')], en: () => [s('text', { x: 60, y: 47, 'text-anchor': 'middle', class: 'a-k a-text' }, 'A')],
  };
  const shot = name => s('svg', { viewBox: '0 0 120 68', class: 'set-shot', 'data-shot': name, 'aria-hidden': 'true', preserveAspectRatio: 'xMidYMid slice' }, ...SHOTS[name]());

  return { road, state, ridge, modeArt, hills, ways, curve, ico, line, pic, shot };
})();
