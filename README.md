# glarus.nails.tatiana: сайт

Это готовый статический сайт. Ему не нужны сборка, Node.js и база данных.

## Что внутри

| Файл | Что это |
|---|---|
| `index.html` | Весь сайт одной страницей: первый экран, Ihr Besuch, Hygiene, Arbeiten, Preise, Bewertungen, Über mich, Kontakt и подвал |
| `impressum.html`, `datenschutz.html` | Юридические страницы |
| `assets/` | Фото, логотип, иконка сайта, видео-кисть, картинка для соцсетей (`og.jpg`) |
| `vercel.json` | Настройки Vercel: адреса без `.html` и долгий кеш картинок |
| `robots.txt`, `sitemap.xml` | Подсказки для Google |

## Шаг 1. Загрузить на GitHub

1. Зайдите на github.com и нажмите **New repository**.
2. Назовите его, например, `glarus-nails-tatiana`, выберите **Private** или **Public** и нажмите **Create repository**.
3. На странице нового репозитория нажмите **uploading an existing file**.
4. Распакуйте архив и перетащите в окно **всё содержимое папки**: файлы и папку `assets`. Саму папку перетаскивать не нужно.
5. Внизу нажмите **Commit changes**.

## Шаг 2. Подключить Vercel

1. Зайдите на vercel.com и войдите через GitHub.
2. Нажмите **Add New… → Project** и выберите репозиторий `glarus-nails-tatiana`.
3. Ничего не меняйте: Framework Preset **Other**, Build Command пустой, Output Directory пустой.
4. Нажмите **Deploy**. Примерно через минуту сайт будет доступен по адресу вида `glarus-nails-tatiana.vercel.app`.

После этого каждое изменение на GitHub будет автоматически появляться на сайте.

## Шаг 3. Свой домен (по желанию)

В Vercel откройте **Project → Settings → Domains**, добавьте домен (например, `glarus-nails.ch`) и пропишите у регистратора DNS-записи, которые покажет Vercel.

Если адрес сайта будет другим, замените `https://glarus-nails-tatiana.vercel.app` на новый адрес в двух местах: в `sitemap.xml` и `robots.txt`, а также внутри `index.html` (блок `application/ld+json`).

## Перед запуском

- В `impressum.html` и `datenschutz.html` розовым выделены два пустых места: номер UID (если его нет, удалите этот пункт) и название хостинга. Если сайт будет на Vercel, напишите: «Vercel Inc., USA».
- Юридические тексты стоит проверить у юриста или в генераторе.
- Сверьте цены и названия услуг в Treatwell с прайсом на сайте.
