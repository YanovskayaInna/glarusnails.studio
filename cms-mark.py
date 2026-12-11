#!/usr/bin/env python3
"""Разметка index.html для админки (/admin).

Запуск:  python3 cms-mark.py index.html
Запускать ПОСЛЕ каждой пересборки index.html (mkflat.py делает это сам).

Что делает:
  * каждому тексту, который можно менять, ставит атрибут data-cms="ключ"
    (и data-cms-t="номер шаблона", если вокруг текста есть стрелки/иконки);
  * каждому фото ставит data-cms-img="имя файла";
  * пишет cms-schema.json — список полей по блокам для страницы /admin.
Сам текст и дизайн НЕ меняются. Повторный запуск безопасен.
Ключ поля = хеш(блок + текст + текст ближайших обёрток), поэтому одинаковые
копии (например, отзывы в бегущих колонках) меняются вместе, а одинаковые цены
в разных строках прайса — нет.
"""
import hashlib, html, json, re, sys
from html.parser import HTMLParser

SRC = sys.argv[1] if len(sys.argv) > 1 else 'index.html'
OUT_SCHEMA = re.sub(r'[^/]*$', '', SRC) + 'cms-schema.json'

VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
        'param', 'source', 'track', 'wbr'}
INLINE = {'b', 'strong', 'em', 'i', 'br', 'small', 'u', 'mark'}
SKIPTAG = {'script', 'style', 'svg', 'noscript', 'head', 'title', 'video', 'select', 'option',
           'lineargradient', 'filter', 'path', 'defs'}
SECTIONS = [  # id секции -> (номер, название в админке)
    ('hero', '1. Первый экран и меню'),
    ('vorteile', '2. «Was Sie mitnehmen»'),
    ('hygiene', '3. Гигиена'),
    ('arbeiten', '4. Работы (портфолио)'),
    ('preise', '5. Цены'),
    ('bewertungen', '6. Отзывы'),
    ('ueber-mich', '7. Обо мне'),
    ('kontakt', '8. Контакт и подвал'),
]
SEC_IDS = {s for s, _ in SECTIONS}
IMG_SKIP = re.compile(r'^(logo|um-seal|um-drip|peony|favicon|icon|apple-touch)', re.I)
DECOR_TEXT = {'CHF'}
ALNUM = re.compile(r'[0-9A-Za-zÀ-ÿĀ-ž]')


class Node:
    __slots__ = ('tag', 'attrs', 's', 'se', 'es', 'e', 'kids', 'parent')

    def __init__(s, tag, attrs, start, start_end, parent):
        s.tag, s.attrs, s.s, s.se, s.parent = tag, attrs, start, start_end, parent
        s.es = s.e = start_end
        s.kids = []  # Node или (start, end) текста


class P(HTMLParser):
    def __init__(s, src):
        super().__init__(convert_charrefs=False)
        s.src = src
        s.lines = [0]
        for m in re.finditer('\n', src):
            s.lines.append(m.end())
        s.root = Node('#root', {}, 0, 0, None)
        s.cur = s.root

    def off(s):
        l, c = s.getpos()
        return s.lines[l - 1] + c

    def handle_starttag(s, tag, attrs):
        o = s.off()
        n = Node(tag, dict(attrs), o, o + len(s.get_starttag_text()), s.cur)
        s.cur.kids.append(n)
        if tag not in VOID:
            s.cur = n

    def handle_startendtag(s, tag, attrs):
        o = s.off()
        s.cur.kids.append(Node(tag, dict(attrs), o, o + len(s.get_starttag_text()), s.cur))

    def handle_endtag(s, tag):
        o = s.off()
        n = s.cur
        while n is not s.root and n.tag != tag:
            n = n.parent
        if n is s.root:
            return
        m = s.cur
        while m is not n:  # незакрытые — закрываем здесь
            m.es = m.e = o
            m = m.parent
        n.es = o
        n.e = s.src.index('>', o) + 1
        s.cur = n.parent

    def _text(s, data):
        o = s.off()
        s.cur.kids.append((o, o + len(data)))

    handle_data = _text

    def handle_entityref(s, name):
        o = s.off()
        s.cur.kids.append((o, o + len(name) + 2))

    def handle_charref(s, name):
        o = s.off()
        s.cur.kids.append((o, o + len(name) + 3))


def main():
    src = open(SRC, encoding='utf-8').read()
    # убрать старую разметку (повторный запуск)
    src = re.sub(r' data-cms(?:-t|-img|-cap|-aria|-href)?="[^"]*"', '', src)
    p = P(src)
    p.feed(src)
    p.close()

    def text_of(n):
        if isinstance(n, tuple):
            return src[n[0]:n[1]]
        if n.tag in SKIPTAG:
            return ''
        return ''.join(text_of(k) if isinstance(k, tuple) else ' ' + text_of(k) + ' ' for k in n.kids)

    def plain(n):
        return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', text_of(n)))).strip()

    def cls(n):
        return set(n.attrs.get('class', '') or ''.split())

    def classes(n):
        return set((n.attrs.get('class') or '').split())

    inserts = []  # (offset, text)
    fields = {}   # key -> field
    order = []
    templates = []
    tpl_idx = {}
    links = {}

    def section_of(n):
        while n is not None:
            if isinstance(n, Node) and n.attrs.get('id') in SEC_IDS:
                return n.attrs['id']
            n = n.parent
        return 'hero'

    def ctx_of(n):
        parts = []
        a = n.parent
        lvl = 0
        while a is not None and a.tag != '#root' and lvl < 3:
            t = plain(a)
            if len(t) <= 400:
                parts.append(t)
            a = a.parent
            lvl += 1
        return parts

    GRP_CLS = {'pr-g', 'ar-card', 'bw-card', 'stats', 'menu', 'kt-list', 'pr-tabs'}

    def grp_of(n):
        a = n.parent
        while a is not None and a.tag != '#root':
            if classes(a) & GRP_CLS or a.tag in ('article', 'li', 'nav', 'figure', 'blockquote', 'h2', 'ol', 'ul'):
                return a.s
            a = a.parent
        return 0

    def add_tpl(t):
        k = json.dumps(t, ensure_ascii=False, sort_keys=True)
        if k not in tpl_idx:
            tpl_idx[k] = len(templates)
            templates.append(t)
        return tpl_idx[k]

    def label_of(n, kind):
        c = classes(n)
        anc = []
        a = n
        while a is not None and a.tag != '#root':
            anc.append(a.tag)
            a = a.parent
        if kind == 'letters':
            return 'Фраза (появляется по буквам)'
        if 'p' in c and 'span' == n.tag:
            return 'Цена, CHF'
        if 'n' in c and n.tag == 'span':
            return 'Услуга'
        if 't' in c:
            return 'Группа услуг'
        if 'ab' in c:
            return 'Цена «от»'
        if 'nm' in c:
            return 'Имя'
        if 'sv' in c:
            return 'Услуга в отзыве'
        if n.tag == 'blockquote':
            return 'Текст отзыва'
        if 'lg' in c or 'sh' in c:
            return 'Вкладка (' + ('длинно' if 'lg' in c else 'коротко, телефон') + ')'
        if n.tag == 'figcaption':
            return 'Подпись к фото'
        if 'nav' in anc or ('a' == n.tag and n.parent and n.parent.tag in ('nav', 'li')):
            return 'Пункт меню'
        if n.tag in ('a', 'button'):
            return 'Кнопка / ссылка'
        if n.tag in ('h1', 'h2') or 'h2' in anc or 'h1' in anc:
            return 'Заголовок'
        if n.tag in ('h3', 'h4') or 'h3' in anc:
            return 'Подзаголовок'
        if n.parent and n.parent.tag == 'div' and 'ar-tags' in classes(n.parent):
            return 'Ярлычок'
        if n.tag in ('small',):
            return 'Подпись'
        if 'kicker' in c or any(x.endswith('-kick') for x in c):
            return 'Надзаголовок'
        return 'Текст'

    def add_field(n, kind, value, tpl, tag=None, extra_attr=''):
        sec = section_of(n)
        ctx = ctx_of(n)
        if label_of(n, kind) in ('Кнопка / ссылка', 'Пункт меню'):
            ctx = []
        key = sec[:3] + '-' + hashlib.sha1(
            json.dumps([sec, kind, value, ctx], ensure_ascii=False).encode()).hexdigest()[:8]
        attr = f' data-cms="{key}"'
        if tpl is not None:
            attr += f' data-cms-t="{add_tpl(tpl)}"'
        attr += extra_attr
        inserts.append((n.se - 1 - (1 if src[n.se - 2] == '/' else 0), attr))
        if key not in fields:
            hint = ''
            for t in ctx:
                if t != value and len(t) > len(plain(n)) + 2:
                    hint = t[:140]
                    break
            fields[key] = {'k': key, 'sec': sec, 'kind': kind, 'v': value,
                           'label': label_of(n, kind), 'hint': hint, 'n': 1, 'grp': grp_of(n)}
            if tag:
                fields[key]['tag'] = tag
            order.append(key)
        else:
            fields[key]['n'] += 1
        return key

    def is_decor(k):
        if isinstance(k, tuple):
            return not ALNUM.search(html.unescape(src[k[0]:k[1]]))
        if k.tag in ('svg', 'img', 'canvas', 'picture', 'video'):
            return True
        if html.unescape(text_of(k)).strip() in DECOR_TEXT:
            return True
        return not ALNUM.search(html.unescape(text_of(k)))

    def is_inline(k):
        if isinstance(k, tuple) or k.tag not in INLINE or k.attrs:
            return False
        if k.tag != 'br' and is_decor(k):
            return False
        return all(isinstance(x, tuple) or (x.tag == 'br') for x in k.kids)

    def skip_text(n, t):
        sec = section_of(n)
        if 'data-to' in n.attrs or 'data-v' in n.attrs:
            return True
        if t in ('CHF', '0.0'):
            return True
        if sec != 'preise' and re.fullmatch(r'[\d.,/\s+]*', t):
            return True
        if len(t) < 2 and sec != 'preise':
            return True
        return False

    def walk(n):
        if isinstance(n, tuple):
            return
        if n.tag in SKIPTAG:
            return
        if n.tag == 'img':
            s = n.attrs.get('src') or ''
            if s and not s.startswith('data:') and not IMG_SKIP.match(s.split('/')[-1]):
                inserts.append((n.se - 1 - (1 if src[n.se - 2] == '/' else 0), f' data-cms-img="{s}"'))
                k = 'img:' + s
                if k not in fields:
                    fields[k] = {'k': k, 'sec': section_of(n), 'kind': 'img', 'v': s,
                                 'label': 'Фото', 'hint': n.attrs.get('alt') or '', 'n': 1, 'grp': grp_of(n)}
                    if 'data-cap' in n.attrs:
                        fields[k]['cap'] = html.unescape(n.attrs['data-cap'])
                    order.append(k)
            return
        if n.tag == 'a':
            h = n.attrs.get('href') or ''
            if re.match(r'(https?:|tel:|mailto:)', h):
                hh = html.unescape(h)
                links.setdefault(hh, [])
                t = plain(n)
                if t and t not in links[hh] and len(links[hh]) < 3:
                    links[hh].append(t[:40])
        if n.tag == 'figcaption' and n.parent is not None:
            # подпись слайд-шоу гигиены берётся из data-cap первого фото
            imgs = [k for k in iter_nodes(n.parent) if isinstance(k, Node) and k.tag == 'img' and 'data-cap' in k.attrs]
            if imgs:
                inserts.append((n.se - 1, f' data-cms-cap="{imgs[0].attrs["src"]}"'))
                return
        kids = n.kids
        els = [k for k in kids if isinstance(k, Node)]
        txt = plain(n)
        if n.tag != '#root' and txt and ALNUM.search(txt):
            # 1) по буквам
            lets = [k for k in els if k.tag == 'br' or (k.tag == 'span' and len(html.unescape(text_of(k))) == 1)]
            rest = [k for k in els if k not in lets]
            if sum(k.tag == 'span' for k in lets) >= 3 and els[:len(lets)] == lets and all(is_decor(k) for k in rest) \
                    and not any(ALNUM.search(src[k[0]:k[1]]) for k in kids if isinstance(k, tuple)):
                st = lets[0].attrs.get('style') or ''
                m = re.match(r'--i:(\d+)', st)
                value = html.unescape(''.join('\n' if k.tag == 'br' else text_of(k) for k in lets)).replace('\u00a0', ' ')
                key = add_field(n, 'letters', value, {'letters': int(m.group(1)) if m else 1,
                                                      'post': src[lets[-1].e:n.es]})
                if n.parent is not None and n.parent.attrs.get('aria-label'):
                    inserts.append((n.parent.se - 1, f' data-cms-aria="{key}"'))
                return
            direct = any(isinstance(k, tuple) and ALNUM.search(html.unescape(src[k[0]:k[1]])) for k in kids)
            if direct and all(isinstance(k, tuple) or is_decor(k) or is_inline(k) for k in kids):
                if not skip_text(n, txt):
                    # отрезаем декор по краям
                    i, j = 0, len(kids)
                    while i < j and is_decor(kids[i]) and (not isinstance(kids[i], tuple) or not src[kids[i][0]:kids[i][1]].strip() == ''):
                        i += 1
                    while j > i and is_decor(kids[j - 1]) and (not isinstance(kids[j - 1], tuple) or not src[kids[j - 1][0]:kids[j - 1][1]].strip() == ''):
                        j -= 1
                    mid = kids[i:j]
                    if any(isinstance(k, Node) and is_decor(k) and not is_inline(k) for k in mid):
                        pass  # декор посередине — пропускаем, ищем глубже
                    else:
                        a = mid[0][0] if isinstance(mid[0], tuple) else mid[0].s
                        b = mid[-1][1] if isinstance(mid[-1], tuple) else mid[-1].e
                        inner = src[a:b]
                        lead = re.match(r'\s*', inner).group(0)
                        trail = re.search(r'\s*$', inner).group(0)
                        core = inner[len(lead):len(inner) - len(trail)]
                        pre = src[n.se:a] + lead
                        post = trail + src[b:n.es]
                        inl = [k for k in mid if isinstance(k, Node)]
                        if inl:
                            tag = next((k.tag for k in inl if k.tag != 'br'), None)
                            value = core
                            kind = 'rich'
                        else:
                            tag = None
                            value = html.unescape(core)
                            kind = 'text'
                        tpl = None
                        if pre.strip() or post.strip() or pre or post:
                            tpl = {'pre': pre, 'post': post}
                        add_field(n, kind, value, tpl, tag=tag)
                        return
        for k in els:
            walk(k)

    def iter_nodes(n):
        for k in n.kids:
            if isinstance(k, Node):
                yield k
                yield from iter_nodes(k)

    def fields_last():
        return order[-1]

    body = next((k for k in iter_nodes(p.root) if k.tag == 'body'), p.root)
    walk(body)

    out = []
    last = 0
    for o, t in sorted(inserts, key=lambda x: x[0]):
        out.append(src[last:o])
        out.append(t)
        last = o
    out.append(src[last:])
    res = ''.join(out)
    open(SRC, 'w', encoding='utf-8').write(res)

    secs = []
    for sid, title in SECTIONS:
        secs.append({'id': sid, 'title': title, 'fields': [fields[k] for k in order if fields[k]['sec'] == sid]})
    schema = {'version': hashlib.sha1(res.encode()).hexdigest()[:10], 'templates': templates,
              'sections': secs,
              'links': [{'href': h, 'texts': t} for h, t in links.items()]}
    open(OUT_SCHEMA, 'w', encoding='utf-8').write(json.dumps(schema, ensure_ascii=False, indent=1))
    n = sum(len(s['fields']) for s in secs)
    print(f'cms-mark: {n} полей, {len(templates)} шаблонов, {len(links)} ссылок -> {OUT_SCHEMA}')


main()
