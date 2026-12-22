'use strict';
// Сцена: весь экран — картина темы, а кнопка подключения — её солнце. Состояние видно по всему окну:
// выключено — ночь, подключается — рассвет, включено — день, ошибка — тревожный цвет. Только картинка:
// кнопка остаётся прежней, со своим именем и клавишами, сцена лишь следит, где она стоит.
// Со своим фоном картины нет — видно фон человека, а раскладка та же.
(() => {
  const root = document.documentElement;
  const HORIZON = 300;   // высота горизонта внутри рисунка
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
    for (const e of scene.querySelectorAll('.land:not(.bands)')) for (const side of ['wing-l', 'wing-r']) {
      const copy = e.cloneNode(true); copy.classList.add('wing', side); e.after(copy);
    }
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
    const box = welcome ? { left: innerWidth / 2 - high, top: innerHeight * .18 - high, width: high * 2 } : anchor()?.getBoundingClientRect();
    if (!box || !box.width) return;
    const r = box.width / 2, k = r / 84;
    scene.classList.toggle('still', jump);
    scene.style.setProperty('--cx', (box.left + r).toFixed(1) + 'px');
    scene.style.setProperty('--cy', (box.top + r).toFixed(1) + 'px');
    scene.style.setProperty('--r', r.toFixed(1));
    // Картина растёт вместе с кнопкой: на главной с подключением она меньше — и пейзаж отъезжает.
    scene.style.setProperty('--k', k.toFixed(4));
    scene.style.setProperty('--land', (box.top + r * 1.82 - HORIZON * k).toFixed(1) + 'px');
    widen(Math.max(box.left + r, innerWidth - box.left - r) > WIDTH / 2 * k);
    if (jump) { void scene.offsetWidth; jump = false; requestAnimationFrame(() => scene?.classList.remove('still')); }
  }
  const ask = () => { raf ||= requestAnimationFrame(sync); };
  // При прокрутке и смене размера сцена стоит на месте вместе с кнопкой, без плавного догоняния.
  const follow = () => { jump = true; ask(); };

  function start() {
    const main = document.getElementById('main'), simple = document.getElementById('simple'), drawer = document.getElementById('drawer');
    new MutationObserver(ask).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-skin', 'data-atlas', 'data-custom', 'data-pereval', 'data-wall'] });
    new MutationObserver(ask).observe(document.body, { childList: true, attributes: true, attributeFilter: ['data-state', 'class'] });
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
