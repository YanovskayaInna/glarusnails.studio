/* Подключается только в предпросмотре админки (/?cms-edit=1, после входа).
   Показывает правки сразу, подсвечивает элементы и сообщает админке, на что нажали. */
(function () {
  if (window.parent === window) return;
  var P = window.parent;
  var st = document.createElement('style');
  st.textContent =
    '[data-cms],[data-cms-img]{cursor:pointer!important}' +
    '[data-cms]:hover,[data-cms-img]:hover{outline:2px dashed rgba(214,170,110,.95)!important;outline-offset:3px}' +
    '.cms-flash{outline:3px solid #e7a7b5!important;outline-offset:4px;transition:outline-color .3s}';
  document.head.appendChild(st);

  var S = { kinds: {}, templates: [] };

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function sanitize(v) {
    return String(v).split(/(<\/?[a-zA-Z]+\s*\/?>)/).map(function (p) {
      var m = p.match(/^<(\/?)([a-zA-Z]+)\s*\/?>$/);
      if (m && /^(b|strong|em|i|br|small|u)$/i.test(m[2])) return m[2].toLowerCase() === 'br' ? '<br>' : '<' + m[1] + m[2].toLowerCase() + '>';
      return p.replace(/&(?!#?\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }).join('');
  }
  function valueHtml(kind, v, tpl) {
    v = String(v == null ? '' : v);
    if (kind === 'rich') return sanitize(v);
    if (kind === 'letters') {
      var i = tpl.letters || 0, out = '';
      Array.from(v).forEach(function (ch) {
        if (ch === '\n') { out += '<br>'; return; }
        out += '<span style="--i:' + (i++) + '">' + (ch === ' ' ? '&nbsp;' : esc(ch)) + '</span>';
      });
      return out;
    }
    return esc(v);
  }
  function roots() {
    var r = [document];
    document.querySelectorAll('template').forEach(function (t) { r.push(t.content); });
    return r;
  }
  function all(sel) {
    var out = [];
    roots().forEach(function (r) { r.querySelectorAll(sel).forEach(function (e) { out.push(e); }); });
    return out;
  }
  function setText(k, v) {
    all('[data-cms="' + k + '"]').forEach(function (el) {
      var ti = el.getAttribute('data-cms-t'), tpl = (ti !== null && S.templates[+ti]) || {};
      el.innerHTML = (tpl.pre || '') + valueHtml(S.kinds[k] || 'text', v, tpl) + (tpl.post || '');
    });
    all('[data-cms-aria="' + k + '"]').forEach(function (el) { el.setAttribute('aria-label', String(v).replace(/\s+/g, ' ')); });
  }
  function setImg(src, url) {
    all('[data-cms-img="' + src + '"]').forEach(function (el) { el.removeAttribute('srcset'); el.src = url; });
  }
  function setCap(src, cap) {
    all('[data-cms-img="' + src + '"][data-cap]').forEach(function (el) { el.setAttribute('data-cap', cap); });
    all('[data-cms-cap="' + src + '"]').forEach(function (el) { el.textContent = cap; });
  }
  function visible(el) {
    if (!el.getClientRects().length) return false;
    var cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }
  function show(sel) {
    var els = Array.prototype.slice.call(document.querySelectorAll(sel));
    var el = els.filter(visible)[0] || els[0];
    if (!el) return false;
    try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { el.scrollIntoView(); }
    el.classList.add('cms-flash');
    setTimeout(function () { el.classList.remove('cms-flash'); }, 1800);
    return true;
  }

  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin) return;
    var d = e.data || {};
    if (d.type === 'schema') { S.kinds = d.kinds || {}; S.templates = d.templates || []; }
    if (d.type === 'text') setText(d.k, d.v);
    if (d.type === 'img') setImg(d.src, d.url);
    if (d.type === 'cap') setCap(d.src, d.v);
    if (d.type === 'show') {
      var ok = d.k.indexOf('img:') === 0 ? show('[data-cms-img="' + d.k.slice(4) + '"]') : show('[data-cms="' + d.k + '"]');
      P.postMessage({ type: 'shown', k: d.k, ok: ok }, location.origin);
    }
  });

  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-cms],[data-cms-img]');
    var a = e.target.closest && e.target.closest('a[href]');
    if (a) e.preventDefault();               // в предпросмотре ссылки не открываем
    if (!t) return;
    var k = t.hasAttribute('data-cms') ? t.getAttribute('data-cms') : 'img:' + t.getAttribute('data-cms-img');
    P.postMessage({ type: 'pick', k: k }, location.origin);
    if (!t.closest('button')) { e.preventDefault(); e.stopPropagation(); }
  }, true);

  P.postMessage({ type: 'ready' }, location.origin);
})();
