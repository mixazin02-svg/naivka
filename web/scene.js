'use strict';
// Сцена: весь экран — картина темы, а кнопка подключения — её солнце. Состояние видно по всему окну:
// выключено — ночь, подключается — рассвет, включено — день, ошибка — тревожный цвет. Только картинка:
// кнопка остаётся прежней, со своим именем и клавишами, сцена лишь следит, где она стоит.
// Со своим фоном картины нет — видно фон человека, а раскладка та же.
(() => {
  const root = document.documentElement;
  const HORIZON = 300;   // высота горизонта внутри рисунка
  const GROUND = 356;    // здесь в рисунке начинается земля
  const PEAK = -130;     // а здесь кончаются самые высокие вершины
  const RAYS = 160;      // столько от кнопки до нижнего края у слоёв, которые от неё расходятся
  const WIDTH = 3800;    // ширина рисунка, кнопка — посередине
  const MOOD = { on: 'on', wait: 'wait', revive: 'wait', err: 'err', blocked: 'err' };
  let scene = null, art = '', raf = 0, jump = true, was = '';

  // Кнопка, за которой следит сцена: в простом режиме — своя, иначе — на главной.
  function anchor() {
    const simple = document.getElementById('simple');
    if (simple && !simple.hidden) return simple.querySelector('.simple-power .power');
    return document.getElementById('homeConnect');
  }

  // Чья это сцена. Пустая строка — настройки ещё не загружены или это маленькое окно у часов.
  function kind() {
    if (typeof S === 'undefined' || !S || (typeof MINI !== 'undefined' && MINI)) return '';
    if (root.hasAttribute('data-pereval')) return 'pereval';
    if (root.hasAttribute('data-atlas')) return 'atlas';
    return root.dataset.skin || (root.hasAttribute('data-custom') ? 'custom' : 'flow');
  }

  // Имя сцены включает и её цвета, поэтому ставится сразу со сменой темы (applyTheme), до любой отрисовки.
  function name() {
    const need = kind();
    if ((root.dataset.scene || '') !== need) { if (need) root.dataset.scene = need; else delete root.dataset.scene; jump = true; }
    return need;
  }

  // Рисунок шириной 3800 на сверхшироком экране кончается раньше окна: тогда он продолжается зеркально в обе стороны.
  function widen(need) {
    if (!!scene.querySelector('.wing') === need) return;
    if (!need) { scene.querySelectorAll('.wing').forEach(e => e.remove()); return; }
    // Каждый слой продолжается сразу за собой, одним цветом и внахлёст: у отдельной зеркальной картинки
    // на стыке просвечивали бы нижние слои.
    for (const e of [...scene.querySelectorAll('.land:not(.bands) > *')]) for (const [side, x] of [['wing-l', 8], ['wing-r', 7592]]) {
      const copy = document.createElementNS(e.namespaceURI, 'g'); copy.classList.add('wing', side);
      copy.setAttribute('transform', `translate(${x} 0) scale(-1 1)`); copy.append(e.cloneNode(true)); e.after(copy);
    }
  }

  // Место кнопки без её собственного сдвига: пока она едет, картина уже знает, где она остановится.
  function rest(el) {
    const r = el.getBoundingClientRect(), m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    const w = el.offsetWidth || r.width, h = el.offsetHeight || r.height;
    return { left: r.left + r.width / 2 - m.e - w / 2, top: r.top + r.height / 2 - m.f - h / 2, width: w };
  }
  // Кнопка едет на новое место вместе со своим солнцем, а не перескакивает раньше него.
  let place = null;
  function ride(button, box) {
    const now = button && { button: button.id, x: box.left + box.width / 2, y: box.top + box.width / 2 }, old = place;
    place = now;
    if (!now || !old || jump || old.button !== now.button || Math.hypot(old.x - now.x, old.y - now.y) < 6) return;
    if (root.dataset.effects === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    button.animate([{ transform: `translate(${old.x - now.x}px, ${old.y - now.y}px)` }, { transform: 'none' }], { duration: 1100, easing: getComputedStyle(root).getPropertyValue('--glide').trim() || 'ease' });
  }

  function sync() {
    raf = 0;
    const need = name(), simpleBox = document.getElementById('simple');
    // Свой фон лежит в главной области; в простом режиме его нет — там остаётся картина темы.
    const bare = root.hasAttribute('data-wall') && !(simpleBox && !simpleBox.hidden) && !document.querySelector('.onb');
    root.toggleAttribute('data-bare', !!need && bare);
    const paint = !bare && window.SCENE_ART?.[need];
    if (!paint) { scene?.remove(); scene = null; art = ''; root.removeAttribute('data-welcome'); return; }
    if (art !== need) {
      scene?.remove();
      scene = document.createElement('div'); scene.className = 'scene'; scene.dataset.art = art = need; scene.setAttribute('aria-hidden', 'true');
      scene.append(...paint()); document.body.prepend(scene); jump = true; was = '';
    }
    const drawer = document.getElementById('drawer'), simple = document.getElementById('simple');
    const simpleOn = !!simple && !simple.hidden, mood = MOOD[document.body.dataset.state] || 'off';
    scene.classList.toggle('away', !!drawer && !drawer.hidden && drawer.classList.contains('open') && !simpleOn);
    scene.classList.toggle('simple-on', simpleOn);
    if (mood === 'on' && was === 'wait') { scene.classList.remove('risen'); void scene.offsetWidth; scene.classList.add('risen'); }
    was = scene.dataset.mood = mood;
    // При первом запуске кнопки не видно: луна встаёт над приветствием.
    const welcome = document.querySelector('.onb'), high = Math.max(36, Math.min(74, innerHeight * .1));
    root.toggleAttribute('data-welcome', !!welcome);
    const pano = !welcome && !simpleOn && document.querySelector('.stage-inner.panorama'), deck = pano && document.getElementById('homePulse');
    scene.toggleAttribute('data-pano', !!pano);
    const button = welcome ? null : anchor();
    // Открыт раздел: «камера» отходит — картина становится полосой над содержимым, солнце стоит в ней же.
    const open = scene.classList.contains('away') && drawer.parentElement.getBoundingClientRect(), band = open && parseFloat(getComputedStyle(drawer).paddingTop);
    // В разделе солнце — это и есть кнопка возврата: оно стоит за крестиком, а нажатие ведёт его обратно на главную.
    // Место крестика берём по раскладке, а не по экрану: пока раздел въезжает, на экране крестик ещё ниже своего места.
    const back = open && document.getElementById('drawerClose'), small = open && back.offsetWidth * .68;
    const box = open ? { left: open.left + back.offsetLeft + back.offsetWidth / 2 - small, top: open.top + back.offsetTop - small, width: small * 2 } : welcome ? { left: innerWidth / 2 - high, top: innerHeight * .18 - high, width: high * 2 } : button && rest(button);
    if (!box || !box.width) return;
    const r = box.width / 2;
    let k = r / 84, land = box.top + r * 1.82 - HORIZON * k, rays = k, lx = box.left + r;
    if (open) {
      // Пейзаж в полосе целиком, с вершинами, и стоит правее названия, а не едет за солнцем в угол.
      // У двухъярусного города верхний ярус остаётся за краем: целиком он был бы слишком мелким.
      k = (band - 10) / (GROUND - PEAK) * (scene.dataset.art === 'gold' ? 1.7 : 1.12); land = open.top + band - 3 - (scene.dataset.art === 'gold' ? 336 : GROUND) * k; lx = open.left + open.width * .74;
      rays = Math.max(k, (open.top + band - box.top - r) / RAYS);
    }
    else if (deck) {
      // Панорама: «камера» отъехала вправо вместе с кнопкой. Земля начинается прямо над карточками, вершины достают до верха,
      // а то, что расходится от кнопки (грани света, ленты, карта), растёт так, чтобы дойти до земли.
      const edge = deck.getBoundingClientRect().top - 22;
      k = Math.max(.5, Math.min(1.3, (edge - 34) / (GROUND - PEAK)));
      land = edge - GROUND * k; rays = Math.max(k, (edge + 6 - box.top - r) / RAYS);
    }
    scene.classList.toggle('still', jump);
    scene.style.setProperty('--cx', (box.left + r).toFixed(1) + 'px');
    scene.style.setProperty('--lx', lx.toFixed(1) + 'px');
    scene.style.setProperty('--cy', (box.top + r).toFixed(1) + 'px');
    scene.style.setProperty('--r', r.toFixed(1));
    scene.style.setProperty('--k', k.toFixed(4));
    scene.style.setProperty('--rk', rays.toFixed(4));
    scene.style.setProperty('--land', land.toFixed(1) + 'px');
    widen(Math.max(lx, innerWidth - lx) > WIDTH / 2 * k);
    if (!open) ride(button, box);
    else if (button) place = { button: button.id, x: box.left + r, y: box.top + r }; // вернётся на главную тоже вместе с солнцем
    if (jump) { void scene.offsetWidth; jump = false; requestAnimationFrame(() => scene?.classList.remove('still')); }
  }
  const ask = () => { raf ||= requestAnimationFrame(sync); };
  // При прокрутке и смене размера сцена стоит на месте вместе с кнопкой, без плавного догоняния.
  const follow = () => { jump = true; ask(); };

  function start() {
    const main = document.getElementById('main'), simple = document.getElementById('simple'), drawer = document.getElementById('drawer');
    new MutationObserver(ask).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-skin', 'data-atlas', 'data-custom', 'data-pereval', 'data-wall'] });
    new MutationObserver(ask).observe(document.body, { childList: true, attributes: true, attributeFilter: ['data-state', 'class'] });
    const body = document.getElementById('drawerBody'); if (body) new MutationObserver(ask).observe(body, { childList: true });
    if (drawer) new MutationObserver(ask).observe(drawer, { attributes: true, attributeFilter: ['class', 'hidden'] });
    if (main) {
      new MutationObserver(ask).observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
      main.addEventListener('scroll', follow, { passive: true });
    }
    if (simple) {
      new MutationObserver(ask).observe(simple, { childList: true, attributes: true, attributeFilter: ['hidden'] });
      simple.addEventListener('scroll', follow, { passive: true });
    }
    addEventListener('resize', follow, { passive: true });
    ask();
  }
  window.Scene = { name };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
