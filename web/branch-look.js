'use strict';
// Вид ветвей на картине: надписи, которые изгибаются вместе с ветвью, и цвет картины под ветвью —
// по нему ветвь берёт такой оттенок, чтобы не сливаться с фоном. Где что стоит, решает branches.js.
window.BranchLook = (() => {
  const NS = 'http://www.w3.org/2000/svg', CELL = 4;
  const root = document.documentElement;
  const pixels = () => root.dataset.skin === 'blocks';
  let ids = 0, pen = null;
  // Движок 109 (последний для Windows 7) понимает в isPointInFill только SVGPoint: с DOMPoint ветви не рисовались совсем.
  const dot = document.createElementNS(NS, 'svg').createSVGPoint();

  // ---------- изогнутая надпись ----------
  // Что лежит на надписи и на каком расстоянии от её середины. Меряем обычную, прямую вёрстку: она остаётся
  // на месте (её читают вслух и переводят на английский), а изогнутая рисуется поверх.
  function measure(host, same) {
    if (same && host.look) return host.look;
    const w = host.offsetWidth, h = host.offsetHeight;
    const words = [...host.querySelectorAll('.h, .br-txt b, .br-txt small')].filter(e => e.offsetWidth && e.textContent);
    const key = [w, h, root.dataset.scene, root.dataset.skin, root.dataset.density, ...words.map(e => e.textContent + e.offsetWidth)].join('|');
    if (host.look?.key === key) return host.look;
    pen ||= document.createElement('canvas').getContext('2d');
    const own = getComputedStyle(host), from = (e, half = 0) => { let x = e.offsetWidth * half - w / 2; for (; e && e !== host; e = e.offsetParent) x += e.offsetLeft; return x; };
    const texts = words.map(e => {
      const c = getComputedStyle(e), font = `${c.fontStyle} ${c.fontWeight} ${c.fontSize} ${c.fontFamily}`, gap = parseFloat(c.letterSpacing) || 0;
      const text = c.textTransform === 'uppercase' ? e.textContent.toUpperCase() : e.textContent;
      pen.font = font;
      const wide = s => pen.measureText(s).width + gap * s.length;
      let shown = text;
      // Не поместилось целиком — с многоточием, как в обычной вёрстке.
      if (wide(text) > e.clientWidth + 1.5) { let n = text.length; while (n > 1 && wide(text.slice(0, n) + '…') > e.clientWidth) n--; shown = text.slice(0, n).trimEnd() + '…'; }
      const box = pen.measureText('Мg');
      return { text: shown, x: from(e), font, gap, faint: +c.opacity, drop: (box.fontBoundingBoxAscent - box.fontBoundingBoxDescent) / 2, steps: [...shown].map((_, i, all) => wide(all.slice(0, i).join(''))) };
    });
    const boxes = [...host.querySelectorAll('.svc, .br-disc, .br-chev')].filter(e => e.offsetWidth).map(e => ({ el: e, x: from(e, .5) }));
    const cut = root.dataset.skin === 'gold' ? host.classList.contains('br-node') ? 9 : 7 : 0; // в теме «Никогда не проси об этом» все углы срезаны
    return host.look = { key, w, h, texts, boxes, cut, round: Math.min(h / 2, parseFloat(own.borderTopLeftRadius) || 0) };
  }
  const n1 = v => Math.round(v * 10) / 10;
  // at(l) — точка середины надписи на расстоянии l от её центра: [x, y, наклон]; turn — наклон самого элемента.
  // same — надпись та же, что была: ветвь просто едет.
  function dress(host, at, turn = 0, same = false) {
    const m = measure(host, same), step = pixels(), E = m.w / 2, H = m.h / 2, cos = Math.cos(turn), sin = Math.sin(turn);
    if (!m.texts.length) { undress(host); return; }
    let b = host.bend;
    if (!b || b.svg.parentNode !== host || b.words.length !== m.texts.length) {
      b?.svg.remove();
      const make = (tag, cls) => { const e = document.createElementNS(NS, tag); if (cls) e.setAttribute('class', cls); return e; };
      b = host.bend = { svg: make('svg', 'bend'), back: make('path', 'bend-back'), line: make('path'), words: m.texts.map(() => ({ text: make('text'), path: make('textPath') })) };
      b.svg.setAttribute('aria-hidden', 'true'); b.line.id = 'bend' + ++ids;
      for (const v of b.words) v.path.setAttribute('href', '#' + b.line.id);
      b.svg.append(b.back, b.line, ...b.words.map(v => v.text)); host.prepend(b.svg);
    }
    host.classList.add('bent'); host.style.rotate = turn ? turn.toFixed(4) + 'rad' : '';
    const spot = (l, v) => { const [x0, y0, a] = at(l), x = x0 - Math.sin(a) * v, y = y0 + Math.cos(a) * v; return [x * cos + y * sin, y * cos - x * sin]; };
    const snap = l => Math.round(at(l)[1] / CELL) * CELL;
    b.back.setAttribute('d', step ? stairs(m, snap) : outline(m, spot));
    b.line.setAttribute('d', 'M' + run(spot, -E, E, 0).slice(1));
    m.texts.forEach((v, i) => {
      const { text, path } = b.words[i], put = (e, k, val) => { if (e.getAttribute(k) !== val) e.setAttribute(k, val); };
      if (text.style.font !== v.font && text.fontWas !== v.font) { text.style.font = text.fontWas = v.font; text.style.letterSpacing = v.gap + 'px'; text.style.opacity = v.faint; }
      if (step) {
        // «Пиксели»: буквы стоят прямо и поднимаются ступеньками.
        if (text.firstChild === path) text.replaceChildren();
        if (text.textContent !== v.text) text.textContent = v.text;
        put(text, 'dy', '0'); put(text, 'x', v.steps.map(x => n1(v.x + x)).join(' ')); put(text, 'y', v.steps.map((x, j) => n1(Math.round(at(v.x + (x + (v.steps[j + 1] ?? x + 7)) / 2)[1]) + v.drop)).join(' '));
      } else {
        if (text.firstChild !== path) { text.replaceChildren(path); text.removeAttribute('x'); text.removeAttribute('y'); }
        if (path.textContent !== v.text) path.textContent = v.text;
        put(path, 'startOffset', String(n1(v.x + E))); put(text, 'dy', String(n1(m.texts[0].drop)));
      }
    });
    for (const { el, x } of m.boxes) {
      if (step) el.style.transform = `translate(0px, ${snap(x)}px)`;
      else { const [px, py] = spot(x, 0); el.style.transform = `translate(${n1(px - x)}px, ${n1(py)}px) rotate(${(at(x)[2] - turn).toFixed(4)}rad)`; }
    }
  }
  function undress(host) {
    if (!host.bend && !host.classList.contains('bent')) return;
    host.bend?.svg.remove(); host.bend = null; host.classList.remove('bent'); host.style.rotate = '';
    for (const e of host.querySelectorAll('.svc, .br-disc, .br-chev')) e.style.transform = '';
  }
  const pair = p => n1(p[0]) + ' ' + n1(p[1]);
  function run(spot, a, b, v) { const n = Math.max(1, Math.round(Math.abs(b - a) / 8)); let s = ''; for (let i = 0; i <= n; i++) s += 'L' + pair(spot(a + (b - a) * i / n, v)); return s; }
  // Подложка: та же таблетка (или срезанные углы золотой темы), но по изогнутой оси.
  function outline({ w, h, round: r, cut: c }, spot) {
    const E = w / 2, H = h / 2;
    if (c) return 'M' + (run(spot, -E + c, E, -H) + 'L' + pair(spot(E, H - c)) + run(spot, E - c, -E, H) + 'L' + pair(spot(-E, -H + c))).slice(1) + 'Z';
    const arc = (l, v) => `A${r} ${r} 0 0 1 ${pair(spot(l, v))}`;
    return 'M' + (run(spot, -E + r, E - r, -H) + arc(E, -H + r) + 'L' + pair(spot(E, H - r)) + arc(E - r, H) + run(spot, E - r, -E + r, H) + arc(-E, H - r) + 'L' + pair(spot(-E, -H + r)) + arc(-E + r, -H)).slice(1) + 'Z';
  }
  function stairs({ w, h }, snap) {
    const n = Math.max(2, Math.round(w / CELL)), x = i => n1(-w / 2 + w * i / n), H = h / 2, inset = i => i === 0 || i === n - 1 ? CELL : 0;
    let top = '', low = '';
    for (let i = 0; i < n; i++) { const y = snap(-w / 2 + w * (i + .5) / n), k = inset(i); top += `V${n1(y - H + k)}H${x(i + 1)}`; low = `V${n1(y + H - k)}H${x(i)}` + low; }
    return `M${x(0)} 0${top}${low}Z`;
  }
  // Подпись прямо на холсте вдоль той же линии.
  function write(ctx, text, at) {
    const all = ctx.measureText(text).width; let x = -all / 2;
    for (const ch of text) { const w = ctx.measureText(ch).width, [px, py, a] = at(x + w / 2); ctx.save(); ctx.translate(px, py); if (!pixels()) ctx.rotate(a); ctx.fillText(ch, 0, 0); ctx.restore(); x += w; }
  }

  // ---------- цвет картины под точкой ----------
  // Картина собрана из простых фигур, поэтому снимок экрана не нужен: спрашиваем, какие фигуры лежат под точкой.
  let layers = null, stamp = 0, due = 0, born = 0, mood = '', cells = new Map();
  const shades = new Map();
  function shade(v) {
    if (shades.has(v)) return shades.get(v);
    if (shades.size > 300) shades.clear();
    const c = shade.at ||= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    c.clearRect(0, 0, 1, 1); c.fillStyle = 'transparent'; c.fillStyle = v; c.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data, out = [r, g, b, a / 255]; shades.set(v, out); return out;
  }
  // Сверху вниз: «linear-gradient(цвет 30px, цвет 250px)» → остановки в точках экрана.
  function stops(image, height) {
    const body = /^linear-gradient\((?:180deg,\s*)?(.*)\)$/.exec(image)?.[1]; if (!body || /^(to |-?\d+(\.\d+)?deg)/.test(body)) return null;
    const parts = []; let depth = 0, from = 0;
    for (let i = 0; i <= body.length; i++) { const ch = body[i]; if (ch === '(') depth++; else if (ch === ')') depth--; else if (i === body.length || ch === ',' && !depth) { parts.push(body.slice(from, i).trim()); from = i + 1; } }
    const out = parts.map(p => { const m = /\s(-?[\d.]+)(px|%)$/.exec(p); return { c: shade(m ? p.slice(0, m.index) : p), y: m ? m[2] === '%' ? m[1] / 100 * height : +m[1] : null }; });
    if (out.length < 2) return null;
    out[0].y ??= 0; out.at(-1).y ??= height;
    for (let i = 1; i < out.length; i++) if (out[i].y === null) { let j = i; while (out[j].y === null) j++; for (let q = i; q < j; q++) out[q].y = out[i - 1].y + (out[j].y - out[i - 1].y) * (q - i + 1) / (j - i + 1); }
    return out;
  }
  function graded(list, y) {
    if (y <= list[0].y) return list[0].c;
    for (let i = 1; i < list.length; i++) if (y <= list[i].y) { const a = list[i - 1], b = list[i], k = (y - a.y) / (b.y - a.y || 1); return a.c.map((v, n) => v + (b.c[n] - v) * k); }
    return list.at(-1).c;
  }
  function collect(scene) {
    const out = [], seen = (e, fade) => {
      const c = getComputedStyle(e); fade *= +c.opacity;
      if (c.display === 'none' || c.visibility === 'hidden' || fade < .04) return;
      if (e instanceof SVGGeometryElement) {
        const fill = c.fill === 'none' ? null : shade(c.fill), m = fill && fill[3] * fade * +c.fillOpacity > .04 && e.getScreenCTM();
        if (m) out.push({ e, back: m.inverse(), c: fill, a: fill[3] * fade * +c.fillOpacity });
        return;
      }
      if (e instanceof HTMLElement) paint(c, e.getBoundingClientRect(), fade);
      for (const k of e.children) seen(k, fade);
    };
    const paint = (c, r, fade) => {
      const flat = shade(c.backgroundColor), fall = stops(c.backgroundImage, r.height), round = c.borderTopLeftRadius === '50%';
      if (r.width && flat[3] > .04) out.push({ r, round, c: flat, a: flat[3] * fade });
      if (r.width && fall) out.push({ r, round, fall, a: fade });
    };
    seen(scene, 1);
    const over = getComputedStyle(scene, '::after'); if (over.content !== 'none') paint(over, scene.getBoundingClientRect(), +over.opacity);
    return out.reverse();
  }
  // Вместо картины — своё фото или видео: уменьшенная копия и затемнение над ней.
  function photo(wall) {
    const el = wall.querySelector('.wall-media > :is(canvas, video, img)'), r = wall.getBoundingClientRect(); if (!el || !r.width || !r.height) return [];
    const w = 48, h = Math.max(4, Math.round(w * r.height / r.width)), nw = el.videoWidth || el.naturalWidth || el.width, nh = el.videoHeight || el.naturalHeight || el.height; if (!nw || !nh) return [];
    const c = photo.at ||= document.createElement('canvas').getContext('2d', { willReadFrequently: true }), fit = el.tagName === 'CANVAS' ? 'fill' : wall.dataset.fit, zoom = +wall.style.getPropertyValue('--wall-scale') || 1;
    c.canvas.width = w; c.canvas.height = h;
    const lay = (kx, ky) => c.drawImage(el, (w - nw * kx) / 2, (h - nh * ky) / 2, nw * kx, nh * ky), cover = Math.max(w / nw, h / nh), part = Math.min(w / nw, h / nh);
    // Фото «целиком» лежит на своей же затемнённой копии.
    if (fit === 'contain' || zoom < 1) { lay(cover, cover); c.fillStyle = 'rgba(0, 0, 0, .45)'; c.fillRect(0, 0, w, h); }
    if (fit === 'fill') lay(w / nw * zoom, h / nh * zoom); else { const k = (fit === 'contain' ? part : cover) * zoom; lay(k, k); }
    const px = c.getImageData(0, 0, w, h).data, tint = shade(getComputedStyle(wall.querySelector('.wall-tint')).backgroundColor);
    return [{ r, c: tint, a: tint[3] }, { r, px, w, h, a: 1 }];
  }
  // Номер снимка: пока он прежний, цвета под ветвями те же. Картина меняется при подключении и смене темы —
  // тогда смотрим чаще, потом изредка. Нет ни картины, ни фото — ноль.
  function scenery(time) {
    if (scenery.at === time) return layers ? stamp : 0;
    scenery.at = time;
    const scene = document.querySelector('.scene'), wall = !scene && document.querySelector('.wall.shown');
    if (!scene && !wall) { layers = null; mood = ''; return 0; }
    const now = [scene ? scene.dataset.art : wall.dataset.fit + wall.style.cssText, scene?.dataset.mood, innerWidth, innerHeight, root.style.getPropertyValue('--tunnel')].join();
    if (now !== mood) { mood = now; born = time; due = 0; }
    if (time >= due) {
      const next = scene ? collect(scene) : photo(wall), sig = next.map(l => [...l.c || [], ...l.px ? l.px.map(v => v >> 4) : [], l.a.toFixed(2), l.back ? [l.back.e | 0, l.back.f | 0] : [l.r.x | 0, l.r.y | 0, l.r.width | 0, l.r.height | 0]].join()).join(';');
      if (sig !== scenery.sig) { scenery.sig = sig; layers = next; stamp++; cells = new Map(); }
      due = time + (time - born < 5000 ? 500 : 4000);
    }
    return stamp;
  }
  function backdrop(x, y) {
    if (!layers) return null;
    const id = Math.round(x / 8) * 4096 + Math.round(y / 8); if (cells.has(id)) return cells.get(id);
    let out = [0, 0, 0], left = 1;
    for (const l of layers) {
      let c = l.c;
      if (l.e) { const p = new DOMPoint(x, y).matrixTransform(l.back); dot.x = p.x; dot.y = p.y; if (!l.e.isPointInFill(dot)) continue; }
      else {
        const { r } = l; if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
        if (l.round && Math.hypot((x - r.left) / r.width - .5, (y - r.top) / r.height - .5) > .5) continue;
        if (l.fall) c = graded(l.fall, y - r.top);
        if (l.px) { const at = (Math.min(l.h - 1, Math.floor((y - r.top) / r.height * l.h)) * l.w + Math.min(l.w - 1, Math.floor((x - r.left) / r.width * l.w))) * 4; c = l.px.subarray(at, at + 3); }
      }
      const a = left * Math.min(1, l.fall ? l.a * c[3] : l.a); out = out.map((v, i) => v + c[i] * a); left -= a;
      if (left < .03) break;
    }
    if (left >= .03) { const under = shade(getComputedStyle(root).getPropertyValue('--bg').trim() || '#16181b'); out = out.map((v, i) => v + under[i] * left); }
    cells.set(id, out); return out;
  }
  return { measure, dress, undress, write, scenery, backdrop };
})();
