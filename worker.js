// Cloudflare Worker сайта glarus.nails.tatiana
// Обычные файлы (картинки, impressum…) отдаёт Cloudflare напрямую.
// Этот код запускается только для: главной страницы "/", /api/cms/* (админка) и /media/* (загруженные фото).
// Правки Татьяны хранятся в KV (binding CMS). Если что-то пошло не так — отдаём сайт как есть.

const COOKIE = 'cms_s';
const SESSION_DAYS = 30;
const MAX_UPLOAD = 8 * 1024 * 1024;
const HISTORY_KEEP = 30;
const RICH_TAGS = /^(b|strong|em|i|br|small|u)$/i;
const fails = new Map(); // ip -> {n, until}
let schemaCache = null;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/cms/')) return await api(request, env, ctx, url);
      if (url.pathname.startsWith('/media/')) return await media(request, env, url);
      if (url.pathname === '/' || url.pathname === '/index.html') return await home(request, env, ctx, url);
    } catch (e) {
      console.error('cms error', e && e.stack || e);
      if (url.pathname.startsWith('/api/cms/')) return json({ error: 'Ошибка сервера: ' + (e && e.message || e) }, 500);
    }
    return env.ASSETS.fetch(request);
  },
};

// ---------- главная страница ----------
async function home(request, env, ctx, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return env.ASSETS.fetch(request);
  const edit = url.searchParams.has('cms-edit') && await session(request, env);
  if (!env.CMS) return env.ASSETS.fetch(request);
  const asset = await env.ASSETS.fetch(new Request(new URL('/', url), { method: 'GET' }));
  if (asset.status !== 200) return asset;
  const etag = asset.headers.get('etag') || '';
  const page = await env.CMS.getWithMetadata('page', edit ? undefined : { cacheTtl: 60 });
  let html;
  if (page.value && page.metadata && etag && page.metadata.etag === etag) {
    if (asset.body) asset.body.cancel();
    html = page.value;
  } else {
    const content = await env.CMS.get('content', 'json');
    if (!content) {
      if (!edit) return asset;
      html = await asset.text();
    } else {
      html = await render(asset, content, env, url);
      if (etag) ctx.waitUntil(env.CMS.put('page', html, { metadata: { etag, ts: content.ts || 0 } }));
    }
  }
  if (edit) html = html.replace(/<\/body>/i, '<script src="/cms-bridge.js?v=' + Date.now() + '"></script></body>');
  const h = new Headers(asset.headers);
  h.delete('etag'); h.delete('content-length'); h.delete('content-encoding');
  h.set('content-type', 'text/html; charset=utf-8');
  h.set('cache-control', edit ? 'no-store' : 'public, max-age=0, must-revalidate');
  return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers: h });
}

async function loadSchema(env, url) {
  if (schemaCache && schemaCache.at > Date.now() - 60000) return schemaCache.s;
  const r = await env.ASSETS.fetch(new Request(new URL('/cms-schema.json', url)));
  const s = r.ok ? await r.json() : { templates: [], sections: [] };
  const kinds = {};
  for (const sec of s.sections || []) for (const f of sec.fields) kinds[f.k] = f.kind;
  s.kinds = kinds;
  schemaCache = { at: Date.now(), s };
  return s;
}

async function render(asset, content, env, url) {
  const schema = await loadSchema(env, url);
  const t = content.t || {}, img = content.img || {}, cap = content.cap || {}, href = content.href || {};
  const rw = new HTMLRewriter()
    .on('[data-cms]', {
      element(el) {
        const k = el.getAttribute('data-cms');
        if (!(k in t)) return;
        const kind = schema.kinds[k] || 'text';
        const ti = el.getAttribute('data-cms-t');
        const tpl = (ti !== null && schema.templates[+ti]) || {};
        el.setInnerContent((tpl.pre || '') + valueHtml(kind, t[k], tpl) + (tpl.post || ''), { html: true });
      },
    })
    .on('[data-cms-aria]', {
      element(el) {
        const k = el.getAttribute('data-cms-aria');
        if (k in t) el.setAttribute('aria-label', String(t[k]).replace(/\s+/g, ' '));
      },
    })
    .on('[data-cms-img]', {
      element(el) {
        const s = el.getAttribute('data-cms-img');
        if (img[s]) { el.setAttribute('src', img[s]); el.removeAttribute('srcset'); }
        if (cap[s] && el.hasAttribute('data-cap')) el.setAttribute('data-cap', cap[s]);
      },
    })
    .on('[data-cms-cap]', {
      element(el) {
        const s = el.getAttribute('data-cms-cap');
        if (cap[s]) el.setInnerContent(esc(cap[s]), { html: true });
      },
    })
    .on('a[href]', {
      element(el) {
        const h = el.getAttribute('href');
        if (href[h]) el.setAttribute('href', href[h]);
      },
    });
  return rw.transform(asset).text();
}

function valueHtml(kind, v, tpl) {
  v = String(v ?? '');
  if (kind === 'rich') return sanitize(v);
  if (kind === 'letters') {
    let i = tpl.letters || 0, out = '';
    for (const ch of v) {
      if (ch === '\n') { out += '<br>'; continue; }
      out += '<span style="--i:' + (i++) + '">' + (ch === ' ' ? '&nbsp;' : esc(ch)) + '</span>';
    }
    return out;
  }
  return esc(v);
}

function sanitize(v) {
  return String(v).split(/(<\/?[a-zA-Z]+\s*\/?>)/).map((part) => {
    const m = part.match(/^<(\/?)([a-zA-Z]+)\s*\/?>$/);
    if (m && RICH_TAGS.test(m[2])) return m[2].toLowerCase() === 'br' ? '<br>' : '<' + m[1] + m[2].toLowerCase() + '>';
    return part.replace(/&(?!#?\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }).join('');
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ---------- фото ----------
async function media(request, env, url) {
  if (!env.CMS) return new Response('Not found', { status: 404 });
  const id = url.pathname.slice(7).replace(/\.[a-z]+$/, '');
  if (!/^[a-z0-9-]{8,64}$/.test(id)) return new Response('Not found', { status: 404 });
  const r = await env.CMS.getWithMetadata('m:' + id, { type: 'arrayBuffer', cacheTtl: 86400 });
  if (!r.value) return new Response('Not found', { status: 404 });
  return new Response(r.value, {
    headers: {
      'content-type': (r.metadata && r.metadata.type) || 'image/webp',
      'cache-control': 'public, max-age=31536000, immutable',
    },
  });
}

// ---------- API админки ----------
async function api(request, env, ctx, url) {
  const p = url.pathname.slice(9);
  const ip = request.headers.get('cf-connecting-ip') || 'x';
  if (request.method === 'POST' && request.headers.get('x-cms') !== '1') return json({ error: 'bad request' }, 400);

  if (p === 'login' && request.method === 'POST') {
    if (!env.ADMIN_PASSWORD) return json({ error: 'Пароль ещё не задан в настройках Cloudflare (секрет ADMIN_PASSWORD).' }, 503);
    const f = fails.get(ip);
    if (f && f.until > Date.now()) return json({ error: 'Слишком много попыток. Подождите 10 минут.' }, 429);
    const body = await request.json().catch(() => ({}));
    const ok = await safeEqual(String(body.password || ''), env.ADMIN_PASSWORD);
    if (!ok) {
      const n = (f && f.until <= Date.now() && f.n >= 5 ? 0 : (f ? f.n : 0)) + 1;
      fails.set(ip, { n, until: n >= 5 ? Date.now() + 600000 : 0 });
      await new Promise((r) => setTimeout(r, 1200));
      return json({ error: 'Неверный пароль' }, 401);
    }
    fails.delete(ip);
    const exp = Date.now() + SESSION_DAYS * 86400000;
    const tok = exp + '.' + await sign(String(exp), env);
    return json({ ok: true }, 200, {
      'set-cookie': `${COOKIE}=${tok}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`,
    });
  }
  if (p === 'logout') {
    return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` });
  }
  if (!(await session(request, env))) return json({ error: 'Нужно войти', login: true }, 401);
  if (!env.CMS) return json({ error: 'Хранилище KV (CMS) не подключено к Worker.' }, 503);

  if (p === 'me') return json({ ok: true });
  if (p === 'content' && request.method === 'GET') {
    return json((await env.CMS.get('content', 'json')) || { t: {}, img: {}, cap: {}, href: {} });
  }
  if (p === 'save' && request.method === 'POST') {
    const raw = await request.text();
    if (raw.length > 1_000_000) return json({ error: 'Слишком много данных' }, 413);
    const c = clean(JSON.parse(raw));
    const prev = (await env.CMS.get('content')) || '{"t":{},"img":{},"cap":{},"href":{},"ts":0}';
    await env.CMS.put('h:' + String(Date.now()).padStart(15, '0'), prev, { expirationTtl: 86400 * 365 });
    await publish(c, env, url);
    ctx.waitUntil(trimHistory(env));
    return json({ ok: true, ts: c.ts });
  }
  if (p === 'history' && request.method === 'GET') {
    const l = await env.CMS.list({ prefix: 'h:' });
    return json({ items: l.keys.map((k) => +k.name.slice(2)).sort((a, b) => b - a) });
  }
  if (p === 'restore' && request.method === 'POST') {
    const { ts } = await request.json();
    const key = 'h:' + String(+ts).padStart(15, '0');
    const old = await env.CMS.get(key, 'json');
    if (!old) return json({ error: 'Версия не найдена' }, 404);
    const cur = await env.CMS.get('content');
    if (cur) await env.CMS.put('h:' + String(Date.now()).padStart(15, '0'), cur, { expirationTtl: 86400 * 365 });
    const c = clean(old);
    await publish(c, env, url);
    return json({ ok: true, content: c });
  }
  if (p === 'upload' && request.method === 'POST') {
    const type = (request.headers.get('content-type') || '').split(';')[0];
    if (!/^image\/(webp|jpeg|png|gif|avif)$/.test(type)) return json({ error: 'Это не картинка' }, 415);
    const buf = await request.arrayBuffer();
    if (buf.byteLength > MAX_UPLOAD) return json({ error: 'Фото слишком большое (больше 8 МБ)' }, 413);
    const id = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
    await env.CMS.put('m:' + id, buf, { metadata: { type, size: buf.byteLength, at: Date.now() } });
    return json({ ok: true, url: '/media/' + id + '.' + type.split('/')[1].replace('jpeg', 'jpg') });
  }
  return json({ error: 'not found' }, 404);
}

async function publish(c, env, url) {
  c.ts = Date.now();
  await env.CMS.put('content', JSON.stringify(c));
  const asset = await env.ASSETS.fetch(new Request(new URL('/', url)));
  const etag = asset.headers.get('etag') || '';
  const html = await render(asset, c, env, url);
  await env.CMS.put('page', html, { metadata: { etag, ts: c.ts } });
}

async function trimHistory(env) {
  const l = await env.CMS.list({ prefix: 'h:' });
  const old = l.keys.map((k) => k.name).sort().reverse().slice(HISTORY_KEEP);
  await Promise.all(old.map((k) => env.CMS.delete(k)));
}

function clean(c) {
  const out = { t: {}, img: {}, cap: {}, href: {} };
  const str = (v, max) => String(v ?? '').slice(0, max);
  for (const [k, v] of Object.entries(c.t || {})) if (/^[a-z0-9-]{3,40}$/.test(k)) out.t[k] = str(v, 6000);
  for (const [k, v] of Object.entries(c.img || {})) {
    if (/^[\w.-]{1,80}$/.test(k) && /^\/media\/[a-z0-9]{8,64}\.(webp|jpg|png|gif|avif)$/.test(v)) out.img[k] = v;
  }
  for (const [k, v] of Object.entries(c.cap || {})) if (/^[\w.-]{1,80}$/.test(k)) out.cap[k] = str(v, 200);
  for (const [k, v] of Object.entries(c.href || {})) {
    if (/^(https:\/\/|tel:|mailto:)/i.test(v) && k.length < 400) out.href[k] = str(v, 400);
  }
  return out;
}

// ---------- вход ----------
async function key(env) {
  const raw = new TextEncoder().encode('cms:' + env.ADMIN_PASSWORD + ':' + (env.SESSION_SECRET || ''));
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function sign(data, env) {
  const s = await crypto.subtle.sign('HMAC', await key(env), new TextEncoder().encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function session(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const m = (request.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || +exp < Date.now()) return false;
  return safeEqual(sig, await sign(exp, env));
}
async function safeEqual(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}
