'use strict';
// Chrome и Edge 109 — последние для Windows 7 и 8 — не умеют смешивать цвета (color-mix): такое объявление целиком
// пропадает, и у плашек исчезала подложка. Для них берём тот из двух цветов, которого в смеси больше.
window.OldEngine = (() => {
  const split = s => {
    const out = []; let depth = 0, from = 0;
    for (let i = 0; i <= s.length; i++) { if (s[i] === '(') depth++; else if (s[i] === ')') depth--; else if (i === s.length || s[i] === ',' && !depth) { out.push(s.slice(from, i).trim()); from = i + 1; } }
    return out;
  };
  const part = s => { const m = /^(.*?)\s+([\d.]+)%$/.exec(s); return m ? [m[1], +m[2]] : [s, null]; };
  // solid — цвет надписи или значка: прозрачным он быть не может, иначе пропадёт сам текст.
  function pick(args, solid) {
    const [a, p] = part(args[1]), [b, q] = part(args[2]), share = p ?? (q === null ? 50 : 100 - q);
    if (solid) { if (b === 'transparent') return a; if (a === 'transparent') return b; }
    return share >= 50 ? a : b;
  }
  function plain(text, solid) {
    for (;;) {
      const at = text.lastIndexOf('color-mix('); if (at < 0) return text; // с конца — чтобы вложенные разобрать первыми
      let end = at + 10; for (let depth = 1; end < text.length && depth; end++) depth += text[end] === '(' ? 1 : text[end] === ')' ? -1 : 0;
      const args = split(text.slice(at + 10, end - 1)), own = solid ?? /(?:^|[;{])\s*(?:color|fill|stroke|caret-color)\s*:[^;]*$/.test(text.slice(0, at));
      text = text.slice(0, at) + (args.length === 3 ? pick(args, own) : 'transparent') + text.slice(end);
    }
  }
  function rules(list) {
    for (const r of list) {
      if (r.style?.cssText.includes('color-mix(')) r.style.cssText = plain(r.style.cssText);
      if (r.cssRules?.length) rules(r.cssRules);
    }
  }
  const mixes = CSS.supports('color', 'color-mix(in srgb, red, blue)');
  if (!mixes) for (const sheet of document.styleSheets) rules(sheet.cssRules);
  return { plain, color: v => mixes ? v : plain(v, true) };
})();
