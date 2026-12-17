/* Nocta — логика приложения. Без фреймворков: работает в Android WebView с локальных файлов. */
(function () {
  "use strict";
  var D = window.NOCTA;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var view = $("#view");
  var DEMO = /[?&]demo=1/.test(location.search);

  /* ---------- хранилище ---------- */
  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem("nocta." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { if (DEMO) return; try { localStorage.setItem("nocta." + k, JSON.stringify(v)); } catch (e) {} }
  };
  var S = {
    favs: LS.get("favs", []),
    compare: LS.get("compare", []),
    bets: LS.get("bets", []),
    bank: LS.get("bank", 10000),
    news: LS.get("news", null),          // {ts, items, source}
    statsTab: "overview", betsFilter: "all",
    home: { q: "", sport: "all" },
    cat: { q: "", f: "all", sort: "rating" },
    feedTab: "all", newsState: "",
    acc: {}
  };

  /* ---------- утилиты ---------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  var NB = " ";
  function money(n, sign) {
    var v = Math.round(Number(n) || 0), s = Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return (v < 0 ? "−" : (sign && v > 0 ? "+" : "")) + s + NB + "₽";
  }
  function pct(n, d) { return (Number(n) || 0).toFixed(d == null ? 0 : d).replace(".", ",") + "%"; }
  function num(n, d) { return (Number(n) || 0).toFixed(d).replace(".", ","); }
  function parseNum(v) { v = String(v == null ? "" : v).replace(/\s|\u00A0|\u202F/g, "").replace(",", "."); return /^\d+(\.\d+)?$/.test(v) ? parseFloat(v) : NaN; }
  function today() { var t = new Date(); t.setMinutes(t.getMinutes() - t.getTimezoneOffset()); return t.toISOString().slice(0, 10); }
  function dateRu(iso) { var p = String(iso).split("-"); return p.length === 3 ? p[2] + "." + p[1] + "." + p[0] : iso; }
  function timeAgo(ts) {
    var m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return "только что"; if (m < 60) return m + " мин назад";
    var h = Math.round(m / 60); if (h < 24) return h + " ч назад";
    return new Date(ts).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
  }
  function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) { h = (h << 5) - h + s.charCodeAt(i); h |= 0; } return "n" + (h >>> 0).toString(36); }
  function isHttps(u) { return /^https:\/\/[^\s"'<>]+$/i.test(String(u || "")); }
  function bkById(id) { for (var i = 0; i < D.bookmakers.length; i++) if (D.bookmakers[i].id === id) return D.bookmakers[i]; return null; }
  function sportById(id) { for (var i = 0; i < D.sports.length; i++) if (D.sports[i].id === id) return D.sports[i]; return { id: id, name: "Другое", icon: "🏟️" }; }
  function accent(bk) { return bk.accent || (bk.color === "#0B0B0F" || bk.color === "#141414" || bk.color === "#121212" || bk.color === "#151515" ? bk.ink : bk.color); }

  var toastT;
  function toast(msg) { var t = $("#toast"); t.textContent = ""; setTimeout(function () { t.textContent = msg; }, 30); t.classList.add("is-on"); clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove("is-on"); }, 5000); }
  function announce(msg) { var s = $("#srStatus"); s.textContent = ""; setTimeout(function () { s.textContent = msg; }, 30); }

  /* ---------- сеть: в APK через нативный мост (без CORS), в браузере — fetch ---------- */
  var pending = {}, seq = 0;
  window.__noctaFetchDone = function (id, ok, text) { var p = pending[id]; if (!p) return; delete pending[id]; ok ? p.res(text) : p.rej(new Error(text || "network")); };
  function httpGet(url) {
    if (window.NoctaNative && NoctaNative.fetch) {
      return new Promise(function (res, rej) {
        var id = "f" + (++seq); pending[id] = { res: res, rej: rej };
        setTimeout(function () { if (pending[id]) { delete pending[id]; rej(new Error("timeout")); } }, 20000);
        NoctaNative.fetch(url, id);
      });
    }
    var ctl = window.AbortController ? new AbortController() : null;
    if (ctl) setTimeout(function () { ctl.abort(); }, 15000);
    return fetch(url, { cache: "no-store", signal: ctl && ctl.signal }).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); });
  }
  function openExternal(url) {
    if (!isHttps(url)) return;
    if (window.NoctaNative && NoctaNative.openUrl) NoctaNative.openUrl(url);
    else window.open(url, "_blank", "noopener");
  }

  /* ---------- удалённый конфиг (рефки без пересборки) ---------- */
  var HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
  function cleanBk(b) {
    if (!b || typeof b !== "object" || !/^[a-z0-9-]{1,40}$/.test(String(b.id || "")) || !b.name) return null;
    var o = {}, k, v, sp = D.sports.map(function (x) { return x.id; });
    for (k in b) if (Object.prototype.hasOwnProperty.call(b, k)) {
      v = b[k];
      if (typeof v === "string") o[k] = v.slice(0, 600);
      else if (typeof v === "boolean") o[k] = v;
      else if (typeof v === "number" && isFinite(v)) o[k] = v;
    }
    ["color", "ink", "accent", "tint"].forEach(function (c) { if (o[c] != null && !HEX.test(o[c]) && !(c === "tint" && o[c] === "")) delete o[c]; });
    if (!o.color) o.color = "#0E0E10"; if (!o.ink) o.ink = "#F5F5F7";
    ["rating", "margin", "minDeposit", "top"].forEach(function (c) { var n = Number(b[c]); o[c] = isFinite(n) && n >= 0 ? n : 0; });
    o.sports = Array.isArray(b.sports) ? b.sports.filter(function (x) { return sp.indexOf(x) >= 0; }) : [];
    o.features = Array.isArray(b.features) ? b.features.filter(function (x) { return typeof x === "string"; }).map(function (x) { return x.slice(0, 120); }).slice(0, 8) : [];
    if (!o.features.length) o.features = [""];
    if (o.logoImg && !/^img\/[\w\/.-]+$/.test(o.logoImg) && !isHttps(o.logoImg)) delete o.logoImg;
    o.url = isHttps(o.url) ? o.url : "";
    return o;
  }
  function cleanNews(x) {
    if (!x || typeof x !== "object" || !x.title || !isHttps(x.link)) return null;
    var t = function (v, n) { return v == null ? "" : String(v).slice(0, n); };
    return { id: hash(String(x.link)), title: t(x.title, 300), summary: t(x.summary, 600), link: String(x.link), img: isHttps(x.img) ? String(x.img) : "",
      tag: t(x.tag, 40) || "Спорт", source: t(x.source, 60), ts: Number(x.ts) || Date.parse(x.ts) || Date.now() };
  }
  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    if (Array.isArray(cfg.bookmakers) && cfg.bookmakers.length) { var bl = cfg.bookmakers.map(cleanBk).filter(Boolean); if (bl.length) D.bookmakers = bl; }
    if (cfg.links) D.bookmakers.forEach(function (b) { if (cfg.links[b.id] != null) b.url = isHttps(cfg.links[b.id]) ? cfg.links[b.id] : ""; });
    if (cfg.newsUrl && isHttps(cfg.newsUrl)) D.newsUrl = cfg.newsUrl;
  }
  function loadConfig() {
    applyConfig(LS.get("config", null));
    if (!isHttps(D.configUrl)) return Promise.resolve();
    return httpGet(D.configUrl).then(function (t) { var c = JSON.parse(t); applyConfig(c); LS.set("config", c); }).catch(function () {});
  }

  /* ---------- новости ---------- */
  function strip(html) {
    var d; try { d = new DOMParser().parseFromString(String(html || ""), "text/html"); } catch (e) { return ""; }
    $$("script,style,iframe,noscript,template", d).forEach(function (n) { n.parentNode.removeChild(n); });
    return ((d.body && d.body.textContent) || "").replace(/\s+/g, " ").trim();
  }
  function parseRss(xml, src) {
    var doc = new DOMParser().parseFromString(xml, "text/xml"), out = [];
    $$("item", doc).slice(0, 25).forEach(function (it) {
      function tx(sel) { var n = it.getElementsByTagName(sel)[0]; return n ? n.textContent.trim() : ""; }
      var link = tx("link") || tx("guid"); if (!isHttps(link)) return;
      var enc = it.getElementsByTagName("enclosure")[0], img = enc ? enc.getAttribute("url") : "";
      var cats = Array.prototype.slice.call(it.getElementsByTagName("category"));
      var cat = ""; cats.some(function (c) { var d = c.getAttribute("domain"); if (!d || d === "sections") { cat = c.textContent.trim(); return !d; } return false; });
      cat = cat.replace(/^Лента новостей$/, "Спорт").split(" - ")[0];
      var ts = Date.parse(tx("pubDate")) || Date.now();
      out.push({ id: hash(link), title: strip(tx("title")), summary: strip(tx("description")).slice(0, 600), link: link,
        img: isHttps(img) ? img : "", tag: cat || "Спорт", source: src, ts: ts });
    });
    return out;
  }
  function loadNews(force) {
    var fresh = S.news && (Date.now() - S.news.ts) < D.newsTtlHours * 3600e3;
    if (fresh && !force) return Promise.resolve(false);
    S.newsState = "loading"; refreshNewsUi();
    var job;
    if (isHttps(D.newsUrl)) {
      job = httpGet(D.newsUrl).then(function (t) { var j = JSON.parse(t); return (Array.isArray(j.items) ? j.items : []).map(cleanNews).filter(Boolean); });
    } else {
      job = Promise.all(D.feeds.map(function (f) { return httpGet(f.url).then(function (x) { return parseRss(x, f.name); }).catch(function () { return []; }); }))
        .then(function (lists) { return [].concat.apply([], lists); });
    }
    return job.then(function (items) {
      if (!items.length) throw new Error("empty");
      var seen = {}; items = items.filter(function (x) { var k = x.title.toLowerCase(); if (seen[k]) return false; seen[k] = 1; return true; });
      items.sort(function (a, b) { return b.ts - a.ts; });
      S.news = { ts: Date.now(), items: items.slice(0, 40) }; LS.set("news", S.news); S.newsState = "ok";
      refreshNewsUi(); return true;
    }).catch(function () { S.newsState = "error"; refreshNewsUi(); return false; });
  }
  function refreshNewsUi() { var r = route(); if (r.name === "feed" || r.name === "home") render(false); }
  function allNews() {
    var live = (S.news && S.news.items) || [];
    var g = D.guides.map(function (x) { return { id: x.id, title: x.title, summary: x.summary, tag: x.tag, art: x.art, guide: true, body: x.body }; });
    return { live: live, guides: g };
  }

  /* ---------- куски разметки ---------- */
  function ic(name, cls) { name = String(name == null ? "" : name).replace(/[^a-z0-9-]/gi, ""); return '<svg class="ic' + (cls ? " " + cls : "") + '" aria-hidden="true" focusable="false"><use href="#i-' + name + '"/></svg>'; }
  function hexRgb(h) { h = String(h || "#000").replace("#", ""); if (h.length === 3) h = h.replace(/./g, "$&$&"); var n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function rgbHex(c) { return "#" + c.map(function (v) { v = Math.max(0, Math.min(255, Math.round(v))); return (v < 16 ? "0" : "") + v.toString(16); }).join(""); }
  function mix(a, b, t) { a = hexRgb(a); b = hexRgb(b); return rgbHex([0, 1, 2].map(function (i) { return a[i] + (b[i] - a[i]) * t; })); }
  function lum(h) { var c = hexRgb(h), w = [0.2126, 0.7152, 0.0722], s = 0; for (var i = 0; i < 3; i++) { var v = c[i] / 255; s += w[i] * (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)); } return s; }
  function hue(bk) { return lum(bk.color) < 0.03 ? (bk.accent || bk.ink) : bk.color; }
  /* цвет, которым подкрашен шёлк оффера: tint из данных, иначе цвет бренда; "" — шёлк остаётся чёрно-белым */
  function tint(bk) { return (bk.tint != null ? bk.tint : hue(bk)) || "transparent"; }
  function brandVars(bk) {
    var h = hue(bk);
    return "--g:linear-gradient(150deg," + mix(h, "#FFFFFF", 0.16) + " 0%," + h + " 45%," + mix(h, "#05060E", 0.6) + " 100%);--glow:" + h + ";--accent:" + accent(bk) + ";--tint:" + tint(bk);
  }
  function logo(bk, size) {
    /* плашка-логотип: файл логотипа (logoImg) или название фирменным начертанием (word) */
    var word = String(bk.word || bk.name), len = word.length, cls = "logo" + (size ? " logo--" + size : "") + (len > 7 ? " logo--w8" : len > 5 ? " logo--w6" : "") + (bk.markStyle === "italic" ? " logo--italic" : "");
    if (bk.logoImg) cls += " logo--img";
    var inner = bk.logoImg ? '<img src="' + esc(bk.logoImg) + '" alt="">' : '<b class="logo__t">' + esc(word) + "</b>";
    return '<span class="' + cls + '" style="--lp:' + lp(bk.id) + ";--bc:" + esc(bk.color || "#0E0E10") + ";--bi:" + esc(bk.ink || "#F5F5F7") + ";--ba:" + esc(hue(bk)) + '" aria-hidden="true">' + inner + "</span>";
  }
  /* где в текстуре шёлка «стоит» плашка: у каждого БК/гайда свой кусок складок */
  function rankOf(bk) { var r = 1; D.bookmakers.forEach(function (o) { if (o.rating > bk.rating) r++; }); return (r < 10 ? "0" : "") + r; }
  function lp(id) { var h = 7; id = String(id || ""); for (var i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0; return (h % 81 + 8) + "% " + ((h >>> 8) % 81 + 8) + "%"; }
  function mark(bk, cls) { var m = String(bk.mark || bk.name.charAt(0)); return '<span class="' + cls + (m.length >= 3 ? " " + cls + "--long" : "") + '" aria-hidden="true">' + esc(m) + "</span>"; }
  function sportIcons(bk, max) {
    var list = bk.sports.slice(0, max || 3).map(sportById);
    return '<span class="sports" role="img" aria-label="Спорт: ' + esc(list.map(function (s) { return s.name; }).join(", ")) + '">' + list.map(function (s) { return ic(s.id); }).join("") + "</span>";
  }
  function rate(bk) { return '<span class="rate">' + ic("star") + '<span class="visually-hidden">Рейтинг </span>' + bk.rating + "%</span>"; }
  function cta(bk) {
    return bk.url ? '<button class="btn btn--primary" type="button" data-go="' + esc(bk.id) + '">Перейти на сайт' + ic("ext") + '<span class="visually-hidden"> ' + esc(bk.name) + " (откроется в браузере)</span></button>"
      : '<button class="btn btn--primary" type="button" aria-disabled="true" data-soon="' + esc(bk.id) + '">' + ic("clock") + 'Ссылка скоро<span class="visually-hidden"> — ' + esc(bk.name) + "</span></button>";
  }
  function isFav(id) { return S.favs.indexOf(id) >= 0; }
  function inCmp(id) { return S.compare.indexOf(id) >= 0; }
  function favBtn(bk) { return '<button class="fav" type="button" data-fav="' + esc(bk.id) + '" aria-pressed="' + isFav(bk.id) + '" aria-label="В избранное: ' + esc(bk.name) + '">' + ic(isFav(bk.id) ? "heart-f" : "heart") + "</button>"; }
  function cmpBtn(bk) { return '<button class="tool" type="button" data-cmp="' + esc(bk.id) + '" aria-pressed="' + inCmp(bk.id) + '">' + ic("compare") + ' Сравнить<span class="visually-hidden"> ' + esc(bk.name) + "</span></button>"; }
  function marginTxt(bk) { return num(bk.margin, bk.margin % 1 ? 1 : 0) + "%"; }
  function bkCard(bk, h) {
    h = h || "h2";
    return '<article class="bk card" data-vt="' + esc(bk.id) + '" style="--accent:' + esc(hue(bk)) + ";--tint:" + esc(tint(bk)) + '"><span class="liq" aria-hidden="true"></span>' +
      '<div class="bk__head">' + logo(bk) +
        '<div class="bk__title"><' + h + ' class="bk__name"><a href="#bk/' + esc(bk.id) + '">' + esc(bk.name) + "</a></" + h + ">" +
        '<p class="bk__margin">Маржа ' + marginTxt(bk) + " · выплаты " + esc(bk.payout) + "</p></div>" +
        '<div class="bk__side">' + rate(bk) + sportIcons(bk, 3) + "</div></div>" +
      /* обложка из шёлка: визуально сверху (order:-1), в DOM после названия — читалка сначала слышит имя */
      '<div class="bk__cover"><p class="bk__bonus">' + ic("gift") + esc(bk.bonus) + "</p>" + (bk.top ? '<span class="badge">' + ic("crown") + "ТОП " + bk.top + "</span>" : "") + '<span class="num-o" aria-hidden="true">' + rankOf(bk) + "</span></div>" +
      '<ul class="feat" aria-label="Преимущества">' + bk.features.map(function (f) { return "<li>" + esc(f) + "</li>"; }).join("") + "</ul>" +
      '<div class="bk__actions">' + cta(bk) + "</div>" +
      '<div class="bk__tools">' +
        '<a class="tool" href="#bk/' + esc(bk.id) + '">' + ic("info") + ' Подробнее<span class="visually-hidden"> о ' + esc(bk.name) + "</span></a>" +
        cmpBtn(bk) + favBtn(bk) + "</div></article>";
  }
  function row(bk) {
    return '<a class="row" href="#bk/' + esc(bk.id) + '" data-vt="' + esc(bk.id) + '">' + logo(bk, "sm") +
      '<span class="row__main"><span class="row__name">' + esc(bk.name) + '</span><span class="row__sub">' + esc(bk.features[0]) + " · маржа " + marginTxt(bk) + "</span></span>" +
      rate(bk) + '<span class="row__chev" aria-hidden="true">' + ic("chev-r") + "</span></a>";
  }
  var ART = { "g-margin": "percent", "g-diary": "notebook", "g-license": "shield", "g-roi": "gauge", "g-responsible": "heart" };
  function art(n) { return '<div class="news-card__art" style="--lp:' + lp(n.id) + '" aria-hidden="true"><span class="art-drop">' + ic(ART[n.id] || "news") + "</span></div>"; }
  function newsCard(n, small, lvl) {
    lvl = lvl || "h3";
    var img = n.img ? '<img src="' + esc(n.img) + '" alt="" loading="lazy" referrerpolicy="no-referrer" data-fallback="' + esc(ART[n.id] || "news") + '">' : art(n);
    return '<a class="news-card card' + (small ? " news-card--sm" : "") + '" href="#news/' + esc(n.id) + '" data-vt="' + esc(n.id) + '">' +
      '<div class="news-card__img">' + img + '<span class="pill pill--bl">' + esc(n.tag) + "</span>" + (n.source ? '<span class="pill pill--tr">' + esc(n.source) + "</span>" : "") + "</div>" +
      '<div class="news-card__body"><' + lvl + ' class="news-card__title">' + esc(n.title) + "</" + lvl + ">" +
      (n.summary ? '<p class="news-card__sum">' + esc(n.summary) + "</p>" : "") +
      (n.ts ? '<p class="news-card__meta">' + ic("clock") + esc(timeAgo(n.ts)) + "</p>" : '<p class="news-card__meta">' + ic("book") + "Читать гайд</p>") + "</div></a>";
  }
  function back(href, label) { return '<a class="back" href="' + href + '"><span class="back__ic lg" aria-hidden="true">' + ic("chev-l") + "</span>" + label + "</a>"; }
  function empty(icon, title, text, extra) { return '<div class="empty card"><div class="empty__ic" aria-hidden="true">' + ic(icon) + "</div><h2>" + title + "</h2><p>" + text + "</p>" + (extra || "") + "</div>"; }
  function secHead(id, title, icon, link, fire) {
    return '<div class="sec__head"><h2 class="sec__title" id="' + id + '">' + (icon ? '<span class="sec__ic' + (fire ? " sec__ic--fire" : "") + '" aria-hidden="true">' + ic(icon) + "</span>" : "") + title + "</h2>" + (link || "") + "</div>";
  }
  function acc(id, title, icon, body, open, lvl) {
    var hl = 'h' + (lvl || 3);
    var o = S.acc[id] != null ? S.acc[id] : !!open;
    return '<div class="acc card' + (o ? " is-open" : "") + '"><' + hl + ' class="acc__h"><button class="acc__btn" type="button" id="ab-' + id + '" aria-expanded="' + o + '" aria-controls="ap-' + id + '" data-acc="' + id + '">' +
      (icon ? '<span class="acc__lead" aria-hidden="true">' + ic(icon) + "</span>" : "") + '<span class="acc__t">' + esc(title) + '</span><span class="acc__chev" aria-hidden="true">' + ic("chev-d") + "</span></button></" + hl + ">" +
      '<div class="acc__panel" id="ap-' + id + '" role="region" aria-labelledby="ab-' + id + '"' + (o ? "" : " hidden") + '><div class="acc__inner">' + body + "</div></div></div>";
  }
  var DISCLAIMER = '<p class="disclaimer card"><b>18+</b><span>Участие в азартных играх связано с риском и может вызвать зависимость. Играйте ответственно. Информация только о лицензированных букмекерах.</span></p>';

  function filterBks(q, f) {
    q = (q || "").trim().toLowerCase();
    return D.bookmakers.filter(function (b) {
      if (q && b.name.toLowerCase().indexOf(q) < 0 && (b.about || "").toLowerCase().indexOf(q) < 0) return false;
      if (f === "all") return true;
      if (f === "top") return !!b.top;
      if (f === "live") return !!b.live;
      if (f === "fav") return isFav(b.id);
      return b.sports.indexOf(f) >= 0;
    });
  }
  /* горизонтальная лента со стрелками: стрелки видны, только когда есть куда листать.
     Для клавиатуры и скринридера они лишние (aria-hidden, вне Tab): сами чипы/карточки в порядке Tab и докручиваются фокусом. */
  function hs(inner, kind) {
    function btn(d, icn) { return '<button class="hs__btn hs__btn--' + d + '" type="button" tabindex="-1" aria-hidden="true" data-hs="' + (d === "prev" ? -1 : 1) + '">' + ic(icn) + "</button>"; }
    return '<div class="hs hs--' + kind + '">' + inner + btn("prev", "chev-l") + btn("next", "chev-r") + "</div>";
  }
  function hsState(w) {
    var box = w.firstElementChild; if (!box) return;
    var max = box.scrollWidth - box.clientWidth;
    w.classList.toggle("hs--l", max > 2 && box.scrollLeft > 4);
    w.classList.toggle("hs--r", max > 2 && box.scrollLeft < max - 4);
  }
  function hsAll() { $$(".hs").forEach(hsState); }
  /* выбранный чип плавно уезжает в центр — сразу видно соседние, в том числе те, что были за краем */
  function centerChip() {
    var c = view.querySelector('.chips [data-chip][aria-pressed="true"]'); if (!c) return;
    var bx = c.parentNode; if (bx.scrollWidth <= bx.clientWidth + 2) return;
    bx.scrollTo({ left: Math.max(0, c.offsetLeft - bx.clientWidth / 2 + c.offsetWidth / 2), behavior: RM() ? "auto" : "smooth" });
  }
  function hsGo(btn) {
    var box = btn.parentNode.firstElementChild, card = box.querySelector(".top-card");
    var step = card ? card.offsetWidth + 12 : box.clientWidth * 0.66;
    box.scrollBy({ left: Number(btn.getAttribute("data-hs")) * step, behavior: RM() ? "auto" : "smooth" });
  }
  document.addEventListener("scroll", function (e) {
    var t = e.target, w = t && t.parentNode;
    if (w && w.classList && w.classList.contains("hs") && w.firstElementChild === t) hsState(w);
  }, true);
  document.addEventListener("mousedown", function (e) { if (e.target.closest && e.target.closest("[data-hs]")) e.preventDefault(); });
  function sportChips(active, extra, key) {
    var items = [{ id: "all", name: "Все" }].concat(extra || [], D.sports);
    return hs('<div class="chips" role="group" aria-label="Фильтр" data-blob="' + esc(key) + '">' + items.map(function (s) {
      return '<button class="chip" type="button" data-chip="' + esc(s.id) + '" aria-pressed="' + (s.id === active) + '">' + (s.id !== "all" ? ic(s.ic || s.id) : "") + esc(s.name) + "</button>";
    }).join("") + "</div>", "chips");
  }
  function greet() { var h = new Date().getHours(); return h < 5 ? "Доброй ночи" : h < 12 ? "Доброе утро" : h < 18 ? "Добрый день" : h < 23 ? "Добрый вечер" : "Доброй ночи"; }

  /* ---------- экраны ---------- */
  var screens = {};

  screens.home = function () {
    var q = S.home.q, sp = S.home.sport;
    return '<p class="kicker">' + ic("moon", "ic--sm") + esc(greet()) + " · " + D.bookmakers.length + " легальных БК</p>" +
      '<h1 class="screen-title" style="margin-top:6px">Найди своего букмекера</h1>' +
      '<div class="search">' + ic("search") + '<label class="visually-hidden" for="homeQ">Поиск букмекера</label><input id="homeQ" type="search" placeholder="Поиск букмекера…" value="' + esc(q) + '" autocomplete="off" enterkeyhint="search"></div>' +
      sportChips(sp, null, "chips-home") + '<div id="homeBody">' + homeBody() + "</div>";
  };
  function topCard(b) {
    return '<a class="top-card" href="#bk/' + esc(b.id) + '" data-vt="' + esc(b.id) + '" style="' + brandVars(b) + '">' + mark(b, "top-card__mark") +
      '<span class="top-card__top">' + logo(b) + '<span class="badge">' + ic("crown") + "ТОП " + b.top + "</span></span>" + '<span class="num-o num-o--top" aria-hidden="true">0' + b.top + "</span>" +
      '<span class="top-card__panel"><span class="top-card__txt"><span class="top-card__name">' + esc(b.name) + '</span><span class="top-card__meta">Маржа ' + marginTxt(b) + " · " + esc(b.payout) + "</span></span>" + rate(b) + "</span></a>";
  }
  function homeBody() {
    var q = S.home.q, sp = S.home.sport, filtered = q || sp !== "all", html = "";
    if (filtered) {
      var res = filterBks(q, sp);
      html += '<section class="sec" aria-labelledby="resT">' + secHead("resT", "Найдено: " + res.length, "search") +
        (res.length ? '<div class="rows card">' + res.map(row).join("") + "</div>" : empty("search", "Ничего не нашли", "Попробуйте другое название или вид спорта.")) + "</section>";
    } else {
      var tops = D.bookmakers.filter(function (b) { return b.top; }).sort(function (a, b) { return a.top - b.top; });
      var rec = D.bookmakers.filter(function (b) { return b.recommended && !b.top; });
      var n = allNews(), latest = (n.live.length ? n.live : n.guides).slice(0, 2);
      html += '<section class="sec" aria-labelledby="topT">' + secHead("topT", "ТОП букмекеров", "flame", '<a class="link-btn" href="#bk" data-filter="top">Все топ' + ic("chev-r") + "</a>", true) +
        hs('<div class="top-grid">' + tops.map(topCard).join("") + "</div>", "cards") + "</section>" +
        '<section class="sec" aria-labelledby="recT">' + secHead("recT", "Рекомендуемые", "sparkles", '<a class="link-btn" href="#bk">Все ' + D.bookmakers.length + ic("chev-r") + "</a>") +
        '<div class="rows card">' + rec.map(row).join("") + "</div></section>" +
        '<section class="sec" aria-labelledby="newsT">' + secHead("newsT", "Лента событий", "news", '<a class="link-btn" href="#feed">Вся лента' + ic("chev-r") + "</a>") +
        '<div class="news">' + latest.map(function (x) { return newsCard(x, true); }).join("") + "</div></section>" +
        '<div class="sec">' + DISCLAIMER + "</div>";
    }
    return html;
  }

  screens.bk = function () {
    var c = S.cat;
    return '<p class="kicker">' + ic("shield", "ic--sm") + "Только с лицензией ФНС</p>" +
      '<h1 class="screen-title" tabindex="-1" style="margin-top:6px">Каталог букмекеров</h1>' +
      '<div class="search" style="margin-top:0">' + ic("search") + '<label class="visually-hidden" for="catQ">Поиск по каталогу</label><input id="catQ" type="search" placeholder="Поиск букмекера…" value="' + esc(c.q) + '" autocomplete="off" enterkeyhint="search"></div>' +
      sportChips(c.f, [{ id: "top", name: "Топ", ic: "crown" }, { id: "live", name: "Live", ic: "live" }, { id: "fav", name: "Избранное", ic: "heart" }], "chips-cat") +
      '<div class="field" style="margin:12px 0 14px"><label for="catSort">Сортировка</label><select id="catSort"><option value="rating"' + (c.sort === "rating" ? " selected" : "") + '>По рейтингу</option><option value="margin"' + (c.sort === "margin" ? " selected" : "") + '>По марже (ниже — лучше)</option><option value="name"' + (c.sort === "name" ? " selected" : "") + ">По названию</option></select></div>" +
      '<p class="status-line" id="catCount">Показано: ' + catList().length + " из " + D.bookmakers.length + "</p>" +
      '<div id="catBody">' + catBody() + "</div>";
  };
  function catList() {
    var c = S.cat, list = filterBks(c.q, c.f);
    list.sort(function (a, b) { return c.sort === "margin" ? a.margin - b.margin : c.sort === "name" ? a.name.localeCompare(b.name, "ru") : b.rating - a.rating; });
    return list;
  }
  function catBody() {
    var c = S.cat, list = catList();
    return list.length ? '<div class="bk-list">' + list.map(function (b) { return bkCard(b); }).join("") + "</div>"
      : (c.f === "fav" ? empty("heart", "В избранном пусто", "Нажмите на сердечко у букмекера, чтобы сохранить его.") : empty("search", "Ничего не нашли", "Измените запрос или фильтр."));
  }

  screens.bkDetail = function (id) {
    var b = bkById(id);
    if (!b) return back("#bk", "Каталог") + '<h1 class="screen-title" tabindex="-1">Не найдено</h1>' + empty("search", "Такого букмекера нет в каталоге", "Возможно, он убран из списка. Посмотрите других легальных букмекеров.", '<p style="margin-top:16px"><a class="btn btn--primary" href="#bk">Открыть каталог</a></p>');
    var C = 2 * Math.PI * 29, off = C * (1 - b.rating / 100);
    var faq = [
      ["Это легальный букмекер?", b.name + " работает в России по лицензии ФНС. Перед регистрацией можно проверить лицензию в реестре на сайте ФНС — подробности в гайде «Как проверить, что букмекер легальный»."],
      ["Какой минимальный депозит?", "От " + money(b.minDeposit) + ". Точные лимиты зависят от способа пополнения — смотрите на сайте букмекера."],
      ["Как быстро выводят выигрыш?", "Обычно " + b.payout + ". Первый вывод может занять больше времени из‑за проверки аккаунта."],
      ["Можно ли ставить по ходу матча?", b.live ? "Да, " + b.name + " принимает ставки в Live с обновлением коэффициентов в реальном времени." : "Нет, у " + b.name + " ставки принимаются только до начала события."],
      ["Как получить бонус?", b.bonus + ". Условия задаёт букмекер и может их менять — сверьтесь с правилами акции на его сайте."]
    ];
    return back("#bk", "Каталог") +
      '<div class="hero" data-hero="' + esc(b.id) + '" style="' + brandVars(b) + ';view-transition-name:bk-hero">' + mark(b, "hero__mark") +
        '<div class="hero__top">' + logo(b, "xl") +
          '<div class="ring" style="--c:' + C.toFixed(1) + ";--o:" + C.toFixed(1) + '" data-ring="' + off.toFixed(1) + '" role="img" aria-label="Рейтинг ' + b.rating + '%"><svg viewBox="0 0 66 66" aria-hidden="true"><circle class="ring__bg" cx="33" cy="33" r="29"/><circle class="ring__val" cx="33" cy="33" r="29"/></svg><b aria-hidden="true">' + b.rating + '</b></div></div>' +
        '<div class="hero__panel"><h1 tabindex="-1">' + esc(b.name) + "</h1>" +
          '<p class="hero__sub">' + (b.top ? "<span>" + ic("crown") + "ТОП " + b.top + "</span>" : "") + "<span>" + ic("shield") + "Лицензия ФНС</span>" + (b.live ? "<span>" + ic("live") + "Live</span>" : "") + "</p></div></div>" +
      '<dl class="kv"><div class="card"><dt>' + ic("percent") + 'Маржа</dt><dd>' + num(b.margin, 1) + '%</dd></div><div class="card"><dt>' + ic("clock") + 'Выплаты</dt><dd>' + esc(b.payout) + '</dd></div><div class="card"><dt>' + ic("wallet") + "Депозит</dt><dd>от " + money(b.minDeposit) + "</dd></div></dl>" +
      '<div class="bk__actions" style="margin-top:14px">' + cta(b) + "</div>" +
      '<div class="bk__tools">' + cmpBtn(b) + favBtn(b) + "</div>" +
      '<div class="bonus"><span class="bonus__ic" aria-hidden="true">' + ic("gift", "ic--lg") + '</span><div><p class="bonus__lb">Бонус / фрибет</p><p class="bonus__val">' + esc(b.bonus) + "</p></div></div>" +
      '<div class="accs">' +
        acc("about-" + b.id, "О букмекере", "info", "<p>" + esc(b.about) + "</p>", true, 2) +
        acc("feat-" + b.id, "Преимущества", "sparkles", '<ul class="dots">' + b.features.map(function (f) { return "<li>" + ic("check") + "<span>" + esc(f) + "</span></li>"; }).join("") + "</ul>", false, 2) +
        acc("sp-" + b.id, "Виды спорта · " + b.sports.length, "trophy", '<div class="feat" style="margin:0">' + b.sports.map(function (s) { s = sportById(s); return '<span class="tag">' + ic(s.id) + esc(s.name) + "</span>"; }).join("") + "</div>", false, 2) +
      "</div>" +
      '<section class="sec" aria-labelledby="faqT" style="margin-top:26px">' + secHead("faqT", "Частые вопросы", "info") +
        '<div class="accs" style="margin-top:0">' + faq.map(function (f, i) { return acc("faq-" + b.id + "-" + i, f[0], "", "<p>" + esc(f[1]) + "</p>"); }).join("") + "</div></section>" +
      '<p class="note">Условия бонусов задаёт букмекер и может их менять — проверяйте на его сайте. Приложение не принимает ставки. 18+</p>';
  };

  screens.compare = function () {
    var list = S.compare.map(bkById).filter(Boolean);
    if (list.length < 2) return back("#bk", "Каталог") + '<h1 class="screen-title" tabindex="-1">Сравнение</h1>' + empty("compare", "Выберите 2–3 букмекера", "В каталоге нажмите «Сравнить» на карточках.", '<p style="margin-top:16px"><a class="btn btn--primary" href="#bk">' + ic("trophy") + "В каталог</a></p>");
    var minM = Math.min.apply(null, list.map(function (b) { return b.margin; })), maxR = Math.max.apply(null, list.map(function (b) { return b.rating; }));
    var best = function (v) { return '<span class="best">' + v + " " + ic("check", "ic--sm") + '<span class="visually-hidden"> лучше</span></span>'; };
    function rowH(label, fn) { return '<tr><th scope="row">' + label + "</th>" + list.map(function (b) { return "<td>" + fn(b) + "</td>"; }).join("") + "</tr>"; }
    return back("#bk", "Каталог") + '<h1 class="screen-title" tabindex="-1">Сравнение</h1><div class="table-wrap card" tabindex="0" role="region" aria-label="Таблица сравнения"><table class="cmp"><caption>Лучшее значение выделено и отмечено «лучше»</caption>' +
      '<thead><tr><td></td>' + list.map(function (b) { return '<th scope="col">' + esc(b.name) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      rowH("Рейтинг", function (b) { return b.rating === maxR ? best(b.rating + "%") : b.rating + "%"; }) +
      rowH("Маржа", function (b) { return b.margin === minM ? best(num(b.margin, 1) + "%") : num(b.margin, 1) + "%"; }) +
      rowH("Выплаты", function (b) { return esc(b.payout); }) +
      rowH("Мин. депозит", function (b) { return money(b.minDeposit); }) +
      rowH("Live", function (b) { return b.live ? "Да" : "Нет"; }) +
      rowH("Киберспорт", function (b) { return b.sports.indexOf("esports") >= 0 ? "Да" : "Нет"; }) +
      rowH("Бонус", function (b) { return esc(b.bonus); }) +
      "</tbody></table></div>" +
      '<div style="display:flex;flex-direction:column;gap:10px;margin-top:14px">' + list.map(function (b) { return cta(b); }).join("") + "</div>" +
      '<button class="btn btn--ghost" type="button" id="cmpReset" style="margin-top:10px">' + ic("trash") + "Очистить сравнение</button>";
  };

  screens.feed = function () {
    var n = allNews(), tab = S.feedTab, items = tab === "guides" ? n.guides : tab === "news" ? n.live : n.live.concat(n.guides);
    var st = S.newsState === "loading" ? "Обновляем ленту…" : S.newsState === "error" ? "Нет соединения — показаны сохранённые материалы" : (S.news ? "Обновлено " + timeAgo(S.news.ts) : "");
    return '<p class="kicker">' + ic("bolt", "ic--sm") + "Новости спорта и гайды</p>" +
      '<div class="screen-title screen-title--row" style="margin-top:6px"><h1 tabindex="-1">Лента</h1>' +
      '<button class="lg" type="button" id="newsRefresh"' + (S.newsState === "loading" ? ' aria-disabled="true"' : "") + ">" + ic("refresh", "ic--sm") + "Обновить</button></div>" +
      (st ? '<p class="status-line">' + ic("clock") + esc(st) + "</p>" : "") +
      '<div class="seg seg--3" role="group" aria-label="Что показать" style="margin-bottom:16px" data-blob="seg-feed">' +
        [["all", "Всё"], ["news", "Новости"], ["guides", "Гайды"]].map(function (t) { return '<button type="button" data-feed="' + t[0] + '" aria-pressed="' + (tab === t[0]) + '">' + t[1] + "</button>"; }).join("") + "</div>" +
      (items.length ? '<div class="news">' + items.map(function (x) { return newsCard(x, false, "h2"); }).join("") + "</div>"
        : empty("news-off", "Новостей пока нет", "Проверьте интернет и нажмите «Обновить»."));
  };

  screens.article = function (id) {
    var n = allNews(), all = n.live.concat(n.guides), a = null;
    all.forEach(function (x) { if (x.id === id) a = x; });
    if (!a) return back("#feed", "Лента") + '<h1 class="screen-title" tabindex="-1">Материал не найден</h1>' + empty("news-off", "Новость уже недоступна", "Лента обновляется каждые несколько часов, старые материалы из неё уходят.", '<p style="margin-top:16px"><a class="btn btn--primary" href="#feed">Вернуться в ленту</a></p>');
    var img = a.img ? '<img src="' + esc(a.img) + '" alt="" referrerpolicy="no-referrer" data-fallback="' + esc(ART[a.id] || "news") + '">' : art(a);
    var body = a.guide ? a.body.map(function (p) { return "<p>" + esc(p) + "</p>"; }).join("") : "<p>" + esc(a.summary) + "</p>";
    return '<article class="article">' + back("#feed", "Лента") +
      '<div class="news-card__img" data-hero="' + esc(a.id) + '" style="view-transition-name:news-hero">' + img + '<span class="pill pill--bl">' + esc(a.tag) + "</span></div>" +
      '<h1 tabindex="-1">' + esc(a.title) + "</h1>" +
      (a.ts ? '<p class="news-card__meta">' + ic("clock") + esc(a.source || "") + " · " + esc(timeAgo(a.ts)) + "</p>" : "") + body +
      (a.link ? '<p style="margin-top:22px"><button class="btn btn--ghost" type="button" data-ext="' + esc(a.link) + '">Читать полностью — ' + esc(a.source || "источник") + ic("ext") + "</button></p>" : "") + "</article>";
  };

  /* ---------- аналитика ---------- */
  function calc(bets) {
    var settled = bets.filter(function (b) { return b.status !== "pending"; });
    var wins = 0, loses = 0, staked = 0, profit = 0, oddsSum = 0;
    settled.forEach(function (b) {
      staked += b.stake; oddsSum += b.odds;
      if (b.status === "win") { wins++; profit += b.stake * (b.odds - 1); }
      else if (b.status === "lose") { loses++; profit -= b.stake; }
    });
    var pend = bets.filter(function (b) { return b.status === "pending"; });
    return { total: bets.length, settled: settled.length, wins: wins, loses: loses, refunds: settled.length - wins - loses, staked: staked, profit: profit,
      roi: staked ? profit / staked * 100 : 0, winrate: (wins + loses) ? wins / (wins + loses) * 100 : 0,
      avgOdds: settled.length ? oddsSum / settled.length : 0, avgStake: bets.length ? bets.reduce(function (s, b) { return s + b.stake; }, 0) / bets.length : 0,
      inPlay: pend.reduce(function (s, b) { return s + b.stake; }, 0), pendingCount: pend.length };
  }
  function betProfit(b) { return b.status === "win" ? b.stake * (b.odds - 1) : b.status === "lose" ? -b.stake : 0; }
  function sortedBets() { return S.bets.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.created - b.created; }); }
  function chart() {
    var bets = sortedBets().filter(function (b) { return b.status !== "pending"; });
    if (!bets.length) return '<div class="chart card"><h2>Рост банка</h2><p class="chart__empty">График появится после первой рассчитанной ставки</p></div>';
    var pts = [S.bank]; bets.forEach(function (b) { pts.push(pts[pts.length - 1] + betProfit(b)); });
    var W = 320, H = 170, pad = 8, mn = Math.min.apply(null, pts), mx = Math.max.apply(null, pts); if (mx === mn) { mx += 1; mn -= 1; }
    var x = function (i) { return pad + i * (W - pad * 2) / (pts.length - 1 || 1); }, y = function (v) { return pad + (mx - v) * (H - pad * 2) / (mx - mn); };
    var line = pts.map(function (v, i) { return (i ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1); }).join(" ");
    var area = line + " L" + x(pts.length - 1).toFixed(1) + " " + H + " L" + x(0).toFixed(1) + " " + H + " Z";
    var last = pts[pts.length - 1], cs = getComputedStyle(document.documentElement), P = cs.getPropertyValue("--p").trim() || "#4D5BFF", PH = cs.getPropertyValue("--p-hi").trim() || "#9AA2FF", A = cs.getPropertyValue("--a").trim() || "#FF5A2C";
    return '<div class="chart card"><h2 id="chartT">Рост банка</h2>' +
      '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-labelledby="chartT chartD"><desc id="chartD">Банк изменился с ' + money(S.bank) + " до " + money(last) + " за " + bets.length + " рассчитанных ставок</desc>" +
      '<defs><linearGradient id="gf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + P + '" stop-opacity=".2"/><stop offset="1" stop-color="' + P + '" stop-opacity="0"/></linearGradient>' +
      '<linearGradient id="gl" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="' + PH + '"/><stop offset=".6" stop-color="#FFFFFF"/><stop offset="1" stop-color="' + A + '"/></linearGradient>' +
      '<filter id="glw" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4"/></filter></defs>' +
      '<path d="' + area + '" fill="url(#gf)"/>' +
      '<path class="chart__line" d="' + line + '" fill="none" stroke="' + PH + '" stroke-width="6" stroke-linejoin="round" stroke-linecap="round" opacity=".45" filter="url(#glw)"/>' +
      '<path class="chart__line" d="' + line + '" fill="none" stroke="url(#gl)" stroke-width="2.8" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<circle cx="' + x(pts.length - 1).toFixed(1) + '" cy="' + y(last).toFixed(1) + '" r="6" fill="#fff" stroke="' + A + '" stroke-width="3"/></svg>' +
      '<p class="news-card__meta" style="display:flex;justify-content:space-between"><span>Старт: ' + money(S.bank) + "</span><span>Сейчас: " + money(last) + "</span></p></div>";
  }
  function statusPill(s) { var m = { win: ["win", "Выигрыш"], lose: ["lose", "Проигрыш"], refund: ["refund", "Возврат"], pending: ["pending", "В игре"] }[s]; return '<span class="st st--' + m[0] + '">' + m[1] + "</span>"; }
  function betRow(b) {
    var bk = bkById(b.bk), sp = sportById(b.sport), p = betProfit(b);
    return '<li><button class="bet" type="button" data-bet="' + esc(b.id) + '"><span class="bet__sp" aria-hidden="true">' + ic(sp.id) + '</span><span class="bet__main"><span class="bet__ev">' + esc(b.event || sp.name) + "</span>" +
      '<span class="bet__sub">' + esc(bk ? bk.name : "Букмекер") + " · " + money(b.stake) + " × " + num(b.odds, 2) + " · " + dateRu(b.date) + "</span></span>" +
      '<span class="bet__right"><span class="bet__res ' + (p > 0 ? "pos" : p < 0 ? "neg" : "") + '">' + (b.status === "pending" ? money(b.stake * b.odds) : money(p, true)) + "</span><br>" + statusPill(b.status) + "</span></button></li>";
  }
  function streaks() {
    var best = 0, worst = 0, cw = 0, cl = 0, cur = "";
    sortedBets().forEach(function (b) {
      if (b.status === "win") { cw++; cl = 0; best = Math.max(best, cw); cur = "win"; }
      else if (b.status === "lose") { cl++; cw = 0; worst = Math.max(worst, cl); cur = "lose"; }
    });
    return { best: best, worst: worst, now: cur === "win" ? cw + " побед" : cur === "lose" ? cl + " поражений" : "—" };
  }
  function groupBy(key, name) {
    var g = {};
    S.bets.forEach(function (b) { if (b.status === "pending") return; var k = b[key]; g[k] = g[k] || { st: 0, pr: 0, n: 0 }; g[k].st += b.stake; g[k].pr += betProfit(b); g[k].n++; });
    return Object.keys(g).sort(function (a, b) { return g[b].pr - g[a].pr; }).map(function (k) {
      return '<div class="kvrow"><span>' + esc(name(k)) + ' <span class="muted">· ' + g[k].n + '</span></span><b class="' + (g[k].pr >= 0 ? "pos" : "neg") + '">' + money(g[k].pr, true) + " · ROI " + pct(g[k].st ? g[k].pr / g[k].st * 100 : 0, 1) + "</b></div>";
    }).join("");
  }
  function cnt(v, fmt, text) { return '<span data-count="' + v + '" data-fmt="' + fmt + '">' + text + "</span>"; }
  screens.stats = function () {
    var c = calc(S.bets), tab = S.statsTab;
    var head = '<p class="kicker">' + ic("notebook", "ic--sm") + "Дневник ставок</p>" +
      '<h1 class="screen-title" tabindex="-1" style="margin-top:6px">Моя аналитика</h1>' +
      '<div class="seg seg--3" role="group" aria-label="Вид аналитики" style="margin-bottom:14px" data-blob="seg-stats">' +
      [["overview", "Обзор"], ["bets", "Ставки"], ["breakdown", "Разбор"]].map(function (t) { return '<button type="button" data-stab="' + t[0] + '" aria-pressed="' + (tab === t[0]) + '">' + t[1] + "</button>"; }).join("") + "</div>";
    var add = '<button class="btn btn--primary btn--add" type="button" data-add>' + ic("plus") + "Добавить ставку</button>";
    if (tab === "overview") {
      return head + '<div class="stat-grid">' +
        '<div class="stat stat--hero"><p class="stat__lb">' + ic("wallet") + 'Профит</p><p class="stat__val">' + cnt(c.profit, "money", money(c.profit, true)) + "</p>" +
          '<p class="stat__chip">ROI ' + pct(c.roi, 1) + " · оборот " + money(c.staked) + "</p></div>" +
        '<div class="stat card"><p class="stat__lb">' + ic("gauge") + 'ROI</p><p class="stat__val lav">' + cnt(c.roi, "pct1", pct(c.roi, 1)) + "</p></div>" +
        '<div class="stat card"><p class="stat__lb">' + ic("target") + 'Винрейт</p><p class="stat__val">' + cnt(c.winrate, "pct", pct(c.winrate)) + "</p></div>" +
        '<div class="stat card"><p class="stat__lb">' + ic("notebook") + 'Ставок</p><p class="stat__val">' + cnt(c.total, "int", String(c.total)) + "</p></div>" +
        '<div class="stat card"><p class="stat__lb">' + ic("coin") + 'Ср. кэф</p><p class="stat__val">' + num(c.avgOdds, 2) + "</p></div></div>" +
        chart() + '<div style="margin-top:14px">' + add + "</div>" +
        '<div class="list-card card" style="margin-top:14px"><h2>Финансы</h2>' +
          '<div class="kvrow"><span>Оборот</span><b>' + money(c.staked) + '</b></div><div class="kvrow"><span>В игре</span><b>' + money(c.inPlay) + " · " + c.pendingCount + "</b></div></div>" +
        '<div class="list-card card" style="margin-top:12px"><h2>Эффективность</h2>' +
          '<div class="kvrow"><span>Средняя ставка</span><b>' + money(c.avgStake) + "</b></div>" +
          '<div class="kvrow"><span>Выигрыш / проигрыш / возврат</span><b><span class="pos">' + c.wins + "</span> / <span class=\"neg\">" + c.loses + "</span> / " + c.refunds + "</b></div></div>" +
        '<p class="note">Дневник — инструмент самоконтроля, а не призыв к игре. Данные хранятся только на вашем телефоне.</p>';
    }
    if (tab === "bets") {
      var f = S.betsFilter, list = S.bets.slice().sort(function (a, b) { return a.date > b.date ? -1 : a.date < b.date ? 1 : b.created - a.created; })
        .filter(function (b) { return f === "all" || (f === "pending" ? b.status === "pending" : b.status !== "pending"); });
      return head + add +
        hs('<div class="chips" role="group" aria-label="Фильтр ставок" style="padding-top:12px" data-blob="chips-bets">' + [["all", "Все"], ["pending", "В игре"], ["settled", "Рассчитанные"]].map(function (t) { return '<button class="chip" type="button" data-bf="' + t[0] + '" aria-pressed="' + (f === t[0]) + '">' + t[1] + "</button>"; }).join("") + "</div>", "chips") +
        (list.length ? '<ul class="rows card" style="list-style:none;margin:10px 0 0">' + list.map(betRow).join("") + "</ul>"
          : '<div style="margin-top:10px">' + empty("trophy", "Пока ставок нет", "Добавьте первую — статистика посчитается сама.") + "</div>");
    }
    var s = streaks();
    return head + '<div class="list-card card"><h2>Серии</h2><div class="kvrow"><span>Лучшая серия побед</span><b class="pos">' + s.best + '</b></div><div class="kvrow"><span>Худшая серия поражений</span><b class="neg">' + s.worst + '</b></div><div class="kvrow"><span>Текущая серия</span><b>' + s.now + "</b></div></div>" +
      '<div class="list-card card" style="margin-top:12px"><h2>По видам спорта</h2>' + (groupBy("sport", function (k) { return sportById(k).name; }) || '<p class="kvrow muted">Нет рассчитанных ставок</p>') + "</div>" +
      '<div class="list-card card" style="margin-top:12px"><h2>По букмекерам</h2>' + (groupBy("bk", function (k) { var b = bkById(k); return b ? b.name : k; }) || '<p class="kvrow muted">Нет рассчитанных ставок</p>') + "</div>";
  };

  function setRow(href, icon, title, sub, attrs) {
    return '<a class="set__row" href="' + href + '"' + (attrs || "") + '><span><span class="set__lead" aria-hidden="true">' + ic(icon) + "</span><span>" + title + (sub ? "<small>" + sub + "</small>" : "") + '</span></span><span class="row__chev" aria-hidden="true">' + ic("chev-r") + "</span></a>";
  }
  screens.settings = function () {
    return '<h1 class="screen-title" tabindex="-1">Настройки</h1>' +
      '<div class="set card"><form class="inline-form" id="bankForm" novalidate><div class="field"><label for="bankIn">Стартовый банк, ₽</label><input id="bankIn" type="text" inputmode="decimal" autocomplete="off" value="' + esc(String(S.bank).replace(".", ",")) + '" aria-describedby="bankErr"><p class="err" id="bankErr" hidden></p></div><button class="btn btn--primary" type="submit">Сохранить</button></form></div>' +
      '<div class="set card">' +
        setRow("#bk", "heart", "Избранные букмекеры", S.favs.length + " сохранено", ' data-filter="fav"') +
        setRow("#compare", "compare", "Сравнение", S.compare.length + " из 3 выбрано") +
        setRow("#news/g-responsible", "target", "Ответственная игра") +
        setRow("#privacy", "lock", "Политика конфиденциальности") + "</div>" +
      '<div class="set card"><div class="set__row"><span><span class="set__lead" aria-hidden="true">' + ic("moon") + "</span><span>О приложении<small>" + esc(D.appName) + " " + esc(D.version) + "</small></span></span></div>" +
        '<p class="note" style="padding-bottom:14px">' + esc(D.appName) + " — информационный сервис для сравнения лицензированных букмекеров России и личного учёта ставок. Не является букмекерской конторой, не принимает ставки и не проводит азартные игры. 18+" + (D.supportEmail ? "<br>Поддержка: " + esc(D.supportEmail) : "") + "</p>" + (D.credits ? '<p class="note" style="margin-top:0;padding-bottom:14px">' + esc(D.credits) + "</p>" : "") + "</div>" +
      '<button class="btn btn--ghost btn--danger" type="button" id="wipe" style="margin-top:14px">' + ic("trash") + "Удалить все мои данные</button>";
  };

  screens.privacy = function () {
    return back("#settings", "Настройки") + '<article class="article"><h1 tabindex="-1" style="margin-top:4px">Политика конфиденциальности</h1>' +
      "<p>" + esc(D.appName) + " не собирает и не передаёт персональные данные. Приложение не требует регистрации.</p>" +
      "<p>Дневник ставок, избранное и настройки хранятся только в памяти вашего устройства. Их можно удалить в «Настройках» или удалив приложение.</p>" +
      "<p>Для ленты новостей приложение загружает открытые RSS-ленты спортивных изданий. При переходе на сайт букмекера открывается внешний браузер — дальше действуют правила этого сайта.</p>" +
      (D.supportEmail ? "<p>Вопросы: " + esc(D.supportEmail) + "</p>" : "") + "</article>";
  };

  /* ---------- анимация: пружины, капли, переходы ---------- */
  var mqRM = window.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  function RM() { return mqRM.matches; }
  var SPRING = (function () {
    var v = getComputedStyle(document.documentElement).getPropertyValue("--spring").trim();
    try { document.documentElement.animate([{ opacity: 1 }, { opacity: 1 }], { duration: 1, easing: v }); return v; } catch (e) { return "cubic-bezier(.34,1.45,.5,1)"; }
  })();
  function canVT() { return !!document.startViewTransition && !RM(); }

  /* «жидкая капля» под выбранным чипом / сегментом / вкладкой: при смене тянется к новой цели и упруго садится */
  var blobPrev = {};
  function activeIn(box) {
    var kids = box.children;
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k.getAttribute("aria-pressed") === "true" || k.getAttribute("aria-current") === "page") return k;
      var r = k.querySelector && k.querySelector("input:checked"); if (r) return k;
    }
    return null;
  }
  function placeBlobs(root, animate) {
    $$("[data-blob]", root).forEach(function (box) {
      var key = box.getAttribute("data-blob"), blob = null;
      for (var i = 0; i < box.children.length; i++) if (box.children[i].classList.contains("blob")) blob = box.children[i];
      if (!blob) { blob = document.createElement("span"); blob.className = "blob"; blob.setAttribute("aria-hidden", "true"); box.insertBefore(blob, box.firstChild); }
      var act = activeIn(box);
      if (!act) { blob.style.opacity = "0"; delete blobPrev[key]; return; }
      var x = act.offsetLeft, y = act.offsetTop, w = act.offsetWidth, h = act.offsetHeight, p = blobPrev[key];
      blob.style.opacity = "1"; blob.style.width = w + "px"; blob.style.height = h + "px"; blob.style.transform = "translate(" + x + "px," + y + "px)";
      blobPrev[key] = { x: x, y: y, w: w, h: h };
      if (animate && p && (p.x !== x || p.w !== w) && !RM() && blob.animate) {
        var right = dxR(p, x, w);
        blob.animate([
          { transform: "translate(" + p.x + "px," + p.y + "px)", width: p.w + "px", height: p.h + "px" },
          { transform: "translate(" + right.l + "px," + (y + h * 0.07) + "px)", width: right.w + "px", height: (h * 0.86) + "px", offset: 0.38, easing: SPRING },
          { transform: "translate(" + x + "px," + y + "px)", width: w + "px", height: h + "px" }
        ], { duration: 760, easing: "cubic-bezier(.45,0,.4,1)" });
      }
      if (box.scrollWidth > box.clientWidth + 2 && animate) {
        var vis = act.offsetLeft - box.scrollLeft;
        if (vis < 20 || vis + w > box.clientWidth - 20) box.scrollTo({ left: Math.max(0, act.offsetLeft - box.clientWidth / 2 + w / 2), behavior: RM() ? "auto" : "smooth" });
      }
    });
  }
  function dxR(p, x, w) { // промежуточная «растянутая» капля между старой и новой позицией
    var l, r;
    if (x > p.x) { l = p.x + (x - p.x) * 0.22; r = p.x + p.w + (x + w - p.x - p.w) * 0.8; }
    else { l = p.x + (x - p.x) * 0.8; r = p.x + p.w + (x + w - p.x - p.w) * 0.22; }
    return { l: l, w: Math.max(w, r - l) };
  }

  /* «жидкий» аккордеон */
  function toggleAcc(btn) {
    var id = btn.getAttribute("data-acc"), box = btn.closest(".acc"), panel = document.getElementById("ap-" + id);
    if (!panel) return;
    var open = btn.getAttribute("aria-expanded") !== "true", inner = panel.firstElementChild;
    S.acc[id] = open; btn.setAttribute("aria-expanded", String(open)); box.classList.toggle("is-open", open);
    if (panel._a) { panel._a.cancel(); panel._a = null; }
    if (RM() || !panel.animate) { panel.hidden = !open; return; }
    if (open) {
      panel.hidden = false;
      var h = panel.scrollHeight;
      panel._a = panel.animate([{ height: "0px" }, { height: h + "px" }], { duration: 760, easing: SPRING });
      panel._a.onfinish = function () { panel._a = null; };
      inner.animate([{ opacity: 0, transform: "translateY(-12px) scale(.97)", filter: "blur(8px)" }, { opacity: 1, transform: "none", filter: "blur(0px)" }], { duration: 560, easing: "cubic-bezier(.2,.8,.2,1)" });
      box.animate([{ transform: "scale(1,1)" }, { transform: "scale(1.018,.985)", offset: 0.22 }, { transform: "scale(.995,1.008)", offset: 0.55 }, { transform: "scale(1,1)" }], { duration: 700, easing: "ease-out" });
    } else {
      var h2 = panel.offsetHeight;
      panel._a = panel.animate([{ height: h2 + "px" }, { height: "0px" }], { duration: 340, easing: "cubic-bezier(.55,0,.3,1)" });
      var fade = inner.animate([{ opacity: 1, filter: "blur(0px)" }, { opacity: 0, filter: "blur(6px)" }], { duration: 240, fill: "forwards" });
      panel._a.onfinish = function () { panel.hidden = true; panel._a = null; fade.cancel(); };
      box.animate([{ transform: "scale(1,1)" }, { transform: "scale(.985,1.01)", offset: 0.4 }, { transform: "scale(1,1)" }], { duration: 420, easing: "ease-out" });
    }
  }

  /* появление: цифры «докручиваются», кольцо рейтинга заполняется, график рисуется */
  function fmtCount(v, f) { return f === "money" ? money(v, true) : f === "pct1" ? pct(v, 1) : f === "pct" ? pct(v) : String(Math.round(v)); }
  function intro(root) {
    var lists = $$(".rows, .bk-list, .news, .stat-grid, .accs, .kv, .top-grid", root);
    if (!RM()) lists.forEach(function (l) { l.classList.add("enter"); Array.prototype.forEach.call(l.children, function (c, i) { c.style.setProperty("--i", Math.min(i, 8)); }); setTimeout(function () { l.classList.remove("enter"); }, 1400); });
    $$(".chart", root).forEach(function (c) { if (!RM()) c.classList.add("is-drawing"); });
    $$("[data-count]", root).forEach(function (el) {
      if (RM() || !window.requestAnimationFrame) return;
      var to = parseFloat(el.getAttribute("data-count")) || 0, f = el.getAttribute("data-fmt"), fin = el.textContent, t0 = 0, d = 950;
      el.setAttribute("aria-hidden", "true"); var sr = document.createElement("span"); sr.className = "visually-hidden"; sr.textContent = fin; el.parentNode.insertBefore(sr, el);
      function step(t) { if (!t0) t0 = t; var k = Math.min(1, (t - t0) / d), e = 1 - Math.pow(1 - k, 4); el.textContent = fmtCount(to * e, f); if (k < 1) requestAnimationFrame(step); else el.textContent = fin; }
      requestAnimationFrame(step); setTimeout(function () { el.textContent = fin; }, d + 400);
    });
  }
  function rings(root, animate) {
    $$("[data-ring]", root).forEach(function (r) {
      var o = r.getAttribute("data-ring");
      if (!animate || RM()) { r.style.setProperty("--o", o); return; }
      setTimeout(function () { r.style.setProperty("--o", o); }, 120);
    });
  }

  /* ---------- роутер ---------- */
  function route() {
    var h = (location.hash || "#home").slice(1).split("/");
    var n = h[0] || "home", arg = h[1] ? decodeURIComponent(h[1]) : "";
    if (n === "bk" && arg) return { name: "bkDetail", arg: arg, tab: "bk" };
    if (n === "news" && arg) return { name: "article", arg: arg, tab: "feed" };
    if (!screens[n]) n = "home";
    return { name: n, arg: arg, tab: { home: "home", bk: "bk", compare: "bk", feed: "feed", stats: "stats" }[n] || "" };
  }
  var lastRoute = "";
  function render(moveFocus) {
    var r = route(), key = r.name + "/" + r.arg;
    var keepScroll = !moveFocus && key === lastRoute ? window.scrollY : 0;
    var active = document.activeElement, activeId = active && active.id, fkey = focusKey(active);
    var FOC = "a[href],button,input,select", activeIdx = view.contains(active) ? $$(FOC, view).indexOf(active) : -1;
    var scrolls = {}; $$(".chips[data-blob]", view).forEach(function (c) { scrolls[c.getAttribute("data-blob")] = c.scrollLeft; });
    view.innerHTML = screens[r.name](r.arg);
    $$(".chips[data-blob]", view).forEach(function (c) { var k = c.getAttribute("data-blob"); if (scrolls[k] && !moveFocus) c.scrollLeft = scrolls[k]; });
    $$(".tab").forEach(function (t) { if (t.getAttribute("data-tab") === r.tab) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current"); });
    afterPaint();
    placeBlobs(document, true);
    rings(view, moveFocus);
    if (moveFocus) intro(view);
    reveal(view);
    if (moveFocus) {
      window.scrollTo(0, 0);
      var h1 = view.querySelector("h1"); if (h1) { if (!h1.hasAttribute("tabindex")) h1.setAttribute("tabindex", "-1"); h1.focus({ preventScroll: true }); }
    } else {
      window.scrollTo(0, keepScroll);
      var fk = fkey && view.parentNode.querySelector(fkey);
      if (fk) fk.focus({ preventScroll: true });
      else if (activeId && document.getElementById(activeId)) { var el = document.getElementById(activeId); el.focus({ preventScroll: true }); if (el.setSelectionRange && el.type === "search") { var L = el.value.length; try { el.setSelectionRange(L, L); } catch (e) {} } }
      if (activeIdx >= 0 && (!document.activeElement || document.activeElement === document.body)) {
        var els = $$(FOC, view); (els[Math.min(activeIdx, els.length - 1)] || view.querySelector("h1") || view).focus({ preventScroll: true });
      }
    }
    var h1c = view.querySelector("h1"); if (h1c) { var tt = h1c.cloneNode(true); $$("[aria-hidden]", tt).forEach(function (n) { n.remove(); }); tt = tt.textContent.replace(/\s+/g, " ").trim(); document.title = (tt && r.name !== "home" ? tt + " — " : "") + D.appName; }
    lastRoute = key; stuck();
  }
  /* переход между экранами: карточка «перетекает» в экран букмекера / новости (View Transitions) */
  var vtSource = null, navFrom = null;
  /* экран открывается «карточкой» из того, что нажали (как приложение из иконки); назад — сворачивается обратно в свою карточку */
  function insetOf(r, W, H, rad) {
    var px = function (v) { return Math.max(0, v).toFixed(1) + "px"; };
    return "inset(" + px(r.top) + " " + px(W - r.right) + " " + px(H - r.bottom) + " " + px(r.left) + " round " + rad.toFixed(1) + "px)";
  }
  function cardClip(from) {
    var W = window.innerWidth, H = window.innerHeight, r = from.r;
    /* назад: экран скругляется по углам и уменьшается в карточку, из которой пришли (сам масштаб — в CSS cardClose) */
    if (from.back) {
      if (r) { document.documentElement.style.setProperty("--vx", Math.round(r.left + r.width / 2) + "px"); document.documentElement.style.setProperty("--vy", Math.round(r.top + r.height / 2) + "px"); }
      try { return [document.documentElement.animate([{ clipPath: "inset(0px 0px 0px 0px round 0px)" }, { clipPath: "inset(0px 0px 0px 0px round 36px)" }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)", fill: "both", pseudoElement: "::view-transition-old(root)" })]; } catch (e) { return []; }
    }
    if (!r || r.width < 8 || r.bottom < 0 || r.top > H) r = { left: W * 0.08, right: W * 0.92, top: H * 0.18, bottom: H * 0.82, height: H * 0.64 };
    var card = insetOf(r, W, H, Math.min(28, r.height / 2)), full = "inset(0px 0px 0px 0px round 0px)";
    try {
      return [document.documentElement.animate([{ clipPath: card }, { clipPath: full }], { duration: 620, easing: "cubic-bezier(.2,.9,.22,1)", fill: "both", pseudoElement: "::view-transition-new(root)" })];
    } catch (e) { return []; }
  }
  function go() {
    if (!canVT()) { render(true); return; }
    var r = route(), src = vtSource; vtSource = null;
    var from = navFrom && Date.now() - navFrom.t < 2000 ? navFrom : null; navFrom = null;
    if (!from) from = { back: true };
    var de = document.documentElement; de.classList.add("vt-card"); de.classList.toggle("vt-back", !!from.back);
    if (from.r && !from.back) { de.style.setProperty("--vx", Math.round(from.r.left + from.r.width / 2) + "px"); de.style.setProperty("--vy", Math.round(from.r.top + from.r.height / 2) + "px"); }
    var prev = view.querySelector("[data-hero]"), prevId = prev && prev.getAttribute("data-hero"), prevName = prev && prev.style.viewTransitionName;
    if (src && document.contains(src) && (r.name === "bkDetail" || r.name === "article") && src.getAttribute("data-vt") === r.arg) {
      var tgt = r.name === "article" ? (src.querySelector(".news-card__img") || src) : src;
      tgt.style.viewTransitionName = r.name === "article" ? "news-hero" : "bk-hero";
    }
    var anims = [], backEl = null;
    var done = function () {
      de.classList.remove("vt-card", "vt-back"); de.style.removeProperty("--vx"); de.style.removeProperty("--vy");
      anims.forEach(function (a) { try { a.cancel(); } catch (e) {} }); anims = [];
    };
    try {
      var tr = document.startViewTransition(function () {
        render(true);
        if (prevId && !view.querySelector("[data-hero]")) {
          var m = view.querySelector('[data-vt="' + prevId.replace(/"/g, "") + '"]');
          if (m) { backEl = m; if (prevName === "news-hero") m = m.querySelector(".news-card__img") || m; m.style.viewTransitionName = prevName; }
        }
      });
      tr.ready.then(function () {
        if (from.back) { var bx = backEl && backEl.getBoundingClientRect(); from.r = bx && bx.bottom > 0 && bx.top < window.innerHeight ? bx : null; }
        anims = cardClip(from);
      }, done);
      tr.finished.then(done, done);
    } catch (e) { done(); render(true); }
  }
  /* блоки ниже экрана всплывают, когда до них доходит прокрутка */
  var rvIO = null;
  function reveal(root) {
    if (RM() || !("IntersectionObserver" in window)) return;
    if (!rvIO) rvIO = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        var el = e.target; rvIO.unobserve(el); el.classList.add("rv-in");
        var end = function () { el.classList.remove("rv", "rv-in"); }; el.addEventListener("animationend", end, { once: true }); setTimeout(end, 1400);
      });
    }, { rootMargin: "0px 0px -6% 0px" });
    var H = window.innerHeight;
    $$(".bk, .news-card, .rows, .stat, .chart, .acc, .set, .bonus, .list-card, .table-wrap, .disclaimer", root).forEach(function (el) {
      if (el.getBoundingClientRect().top > H) { el.classList.add("rv"); rvIO.observe(el); }
    });
  }
  window.addEventListener("hashchange", go);
  function afterPaint() {
    view.querySelectorAll("img[data-fallback]").forEach(function (im) {
      if (im.complete && im.naturalWidth === 0 && im.src) return swap(im);
      im.addEventListener("error", function () { swap(im); }, { once: true });
    });
    function swap(im) { var d = document.createElement("div"); d.className = "news-card__art"; d.setAttribute("aria-hidden", "true"); d.innerHTML = '<span class="art-drop">' + ic(im.getAttribute("data-fallback") || "news") + "</span>"; im.replaceWith(d); }
    updateCompareBar();
    hsAll();
  }
  var FKEYS = ["chip", "fav", "cmp", "stab", "feed", "bf", "bet", "add", "acc"];
  function focusKey(el) {
    if (!el || !el.dataset) return "";
    for (var i = 0; i < FKEYS.length; i++) if (el.dataset[FKEYS[i]] != null) return "[data-" + FKEYS[i] + '="' + el.dataset[FKEYS[i]].replace(/"/g, "") + '"]';
    if (el.id === "newsRefresh") return "#newsRefresh";
    return "";
  }
  /* стеклянная шапка появляется при прокрутке */
  var topbar = $("#topbar");
  function stuck() { if (topbar) topbar.classList.toggle("is-stuck", window.scrollY > 8); }
  window.addEventListener("scroll", stuck, { passive: true });
  window.addEventListener("resize", function () { placeBlobs(document, false); hsAll(); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(hsAll);

  function updateCompareBar() {
    var bar = $("#compareBar"), r = route();
    var show = S.compare.length > 0 && r.name !== "compare" && r.name !== "stats" && r.name !== "settings";
    bar.hidden = !show;
    $("#compareText").textContent = "Для сравнения: " + S.compare.length + " из 3";
  }

  /* ---------- действия ---------- */
  function toggleFav(id) {
    var i = S.favs.indexOf(id); if (i >= 0) S.favs.splice(i, 1); else S.favs.push(id); LS.set("favs", S.favs);
    var b = bkById(id); toast(i >= 0 ? b.name + " убран из избранного" : b.name + " в избранном");
  }
  function toggleCmp(id) {
    var i = S.compare.indexOf(id), b = bkById(id);
    if (i >= 0) { S.compare.splice(i, 1); toast(b.name + " убран из сравнения"); }
    else if (S.compare.length >= 3) { toast("Можно сравнить не больше трёх"); return; }
    else { S.compare.push(id); toast(b.name + " добавлен к сравнению"); }
    LS.set("compare", S.compare);
  }

  document.addEventListener("click", function (e) {
    var t = e.target.closest("button, a"); if (!t) return;
    if (t.hasAttribute("data-hs")) { hsGo(t); return; }
    if (t.tagName === "A") {
      vtSource = t.closest("[data-vt]");
      navFrom = { r: (t.closest("[data-vt],.bk,.top-card,.news-card,.row,.card,.tab") || t).getBoundingClientRect(), back: t.classList.contains("back"), t: Date.now() };
    }
    if (t.hasAttribute("data-acc")) { toggleAcc(t); return; }
    if (t.classList.contains("skip")) { e.preventDefault(); var hh = view.querySelector("h1") || view; if (!hh.hasAttribute("tabindex")) hh.setAttribute("tabindex", "-1"); hh.focus(); return; }
    var d = t.dataset;
    if (d.go) { var b = bkById(d.go); if (b && b.url) openExternal(b.url); return; }
    if (d.soon) { toast("Ссылка появится совсем скоро"); return; }
    if (d.ext) { openExternal(d.ext); return; }
    if (d.fav) { toggleFav(d.fav); render(false); return; }
    if (d.cmp) { toggleCmp(d.cmp); render(false); return; }
    if (d.chip) { var r = route(); if (r.name === "home") S.home.sport = d.chip; else S.cat.f = d.chip; render(false); announceCount(); centerChip(); return; }
    if (d.filter) { S.cat.f = d.filter; S.cat.q = ""; return; }
    if (d.feed) { S.feedTab = d.feed; render(false); return; }
    if (d.stab) { S.statsTab = d.stab; render(false); return; }
    if (d.bf) { S.betsFilter = d.bf; render(false); return; }
    if (d.add !== undefined && t.hasAttribute("data-add")) { openBet(null, t); return; }
    if (d.bet) { openBet(d.bet, t); return; }
    if (t.id === "newsRefresh") { if (S.newsState !== "loading") loadNews(true).then(function (ok) { toast(ok ? "Лента обновлена" : "Не удалось обновить ленту"); }); return; }
    if (t.id === "cmpReset" || t.id === "compareClear") { S.compare = []; LS.set("compare", S.compare); toast("Сравнение очищено"); render(false); if (t.id === "compareClear") view.focus(); return; }
    if (t.id === "wipe") { ask("Удалить дневник ставок, избранное и настройки? Это действие нельзя отменить.").then(function (ok) { if (!ok) return; ["favs", "compare", "bets", "bank", "news", "config"].forEach(function (k) { try { localStorage.removeItem("nocta." + k); } catch (er) {} }); S.favs = []; S.compare = []; S.bets = []; S.bank = 10000; S.news = null; render(false); toast("Данные удалены"); }); return; }
  });
  document.addEventListener("input", function (e) {
    if (e.target.id === "homeQ") { S.home.q = e.target.value; $("#homeBody").innerHTML = homeBody(); afterPaint(); announceCount(); }
    if (e.target.id === "catQ") { S.cat.q = e.target.value; $("#catBody").innerHTML = catBody(); $("#catCount").textContent = "Показано: " + catList().length + " из " + D.bookmakers.length; afterPaint(); announceCount(); }
  });
  document.addEventListener("change", function (e) { if (e.target.id === "catSort") { S.cat.sort = e.target.value; render(false); announce("Сортировка изменена"); } });
  var annT;
  function announceCount() {
    clearTimeout(annT);
    annT = setTimeout(function () {
      var r = route();
      if (r.name === "home") { var h = S.home; if (h.q || h.sport !== "all") announce("Найдено букмекеров: " + filterBks(h.q, h.sport).length); }
      else if (r.name === "bk") announce("Показано букмекеров: " + catList().length + " из " + D.bookmakers.length);
    }, 500);
  }
  document.addEventListener("submit", function (e) {
    if (e.target.id !== "bankForm") return; e.preventDefault();
    var inp = $("#bankIn"), v = parseNum(inp.value), err = $("#bankErr");
    if (!(v >= 0)) { inp.setAttribute("aria-invalid", "true"); err.textContent = "Введите сумму от 0 ₽"; err.hidden = false; inp.focus(); return; }
    inp.removeAttribute("aria-invalid"); err.textContent = ""; err.hidden = true; S.bank = v; LS.set("bank", v); toast("Стартовый банк: " + money(v));
  });

  /* ---------- диалоги ---------- */
  var lastFocus = null, lastKey = "";
  function openDlg(dlg, opener) { lastFocus = opener || document.activeElement; lastKey = focusKey(lastFocus); if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
  function closeDlg(dlg) {
    return new Promise(function (res) {
      if (!dlg.open && !dlg.hasAttribute("open")) { res(); return; }
      if (dlg.classList.contains("is-closing")) { setTimeout(res, 260); return; }
      if (RM() || !dlg.showModal) { if (dlg.close) dlg.close(); else dlg.removeAttribute("open"); res(); return; }
      dlg.classList.add("is-closing");
      setTimeout(function () { dlg.classList.remove("is-closing"); if (dlg.open) dlg.close(); res(); }, 250);
    });
  }
  $$("dialog").forEach(function (dlg) {
    dlg.addEventListener("close", function () {
      var t = lastFocus && document.contains(lastFocus) ? lastFocus : (lastKey && document.querySelector(lastKey)) || view.querySelector("h1") || view;
      if (t === view.querySelector("h1") && !t.hasAttribute("tabindex")) t.setAttribute("tabindex", "-1");
      t.focus({ preventScroll: true });
    });
    dlg.addEventListener("click", function (e) { if (e.target === dlg && dlg.id !== "ageDlg") closeDlg(dlg); });
    dlg.addEventListener("cancel", function (e) { e.preventDefault(); if (dlg.id !== "ageDlg") closeDlg(dlg); });
    $$("[data-close]", dlg).forEach(function (b) { b.addEventListener("click", function () { closeDlg(dlg); }); });
  });

  function ask(text) {
    var dlg = $("#confirmDlg"); $("#confirmText").textContent = text;
    return new Promise(function (res) {
      function on(e) { var a = e.target.closest("[data-answer]"); if (!a) return; dlg.removeEventListener("click", on); closeDlg(dlg); res(a.getAttribute("data-answer") === "yes"); }
      dlg.addEventListener("click", on); dlg.addEventListener("cancel", function c() { dlg.removeEventListener("cancel", c); dlg.removeEventListener("click", on); res(false); });
      openDlg(dlg); setTimeout(function () { $("[data-answer=no]", dlg).focus(); }, 30);
    });
  }

  // форма ставки
  var form = $("#betForm"), editing = null;
  $("#fBk").innerHTML = D.bookmakers.map(function (b) { return '<option value="' + esc(b.id) + '">' + esc(b.name) + "</option>"; }).join("");
  $("#fSport").innerHTML = D.sports.map(function (s) { return '<option value="' + s.id + '">' + esc(s.name) + "</option>"; }).join("");
  function setErr(field, msg) {
    var inp = form.elements[field], p = $("#e" + field.charAt(0).toUpperCase() + field.slice(1));
    if (msg) { inp.setAttribute("aria-invalid", "true"); p.textContent = msg; p.hidden = false; } else { inp.removeAttribute("aria-invalid"); p.textContent = ""; p.hidden = true; }
  }
  form.addEventListener("change", function (e) { if (e.target.name === "status") placeBlobs($("#fStatus").parentNode, true); });
  function openBet(id, opener) {
    editing = id ? S.bets.filter(function (b) { return b.id === id; })[0] : null;
    $("#betSheetTitle").textContent = editing ? "Ставка" : "Новая ставка";
    form.reset(); ["stake", "odds", "date"].forEach(function (f) { setErr(f, ""); });
    var b = editing || { event: "", stake: "", odds: "", status: "pending", bk: S.favs[0] || D.bookmakers[0].id, sport: "football", date: today() };
    form.elements.event.value = b.event || ""; form.elements.stake.value = b.stake === "" ? "" : String(b.stake).replace(".", ","); form.elements.odds.value = b.odds === "" ? "" : String(b.odds).replace(".", ",");
    form.elements.bk.value = bkById(b.bk) ? b.bk : D.bookmakers[0].id; form.elements.sport.value = b.sport; form.elements.date.value = b.date;
    $$("input[name=status]", form).forEach(function (r) { r.checked = r.value === b.status; });
    $("#betDelete").hidden = !editing;
    openDlg($("#betSheet"), opener);
    placeBlobs($("#fStatus").parentNode, false);
    setTimeout(function () { (editing ? $$("input[name=status]", form).filter(function (r) { return r.checked; })[0] : form.elements.stake).focus(); }, 40);
  }
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var stake = parseNum(form.elements.stake.value), odds = parseNum(form.elements.odds.value), date = form.elements.date.value;
    var bad = null;
    setErr("stake", stake > 0 ? "" : "Введите сумму больше 0 ₽"); if (!(stake > 0)) bad = bad || "stake";
    setErr("odds", odds >= 1.01 ? "" : "Коэффициент — от 1,01"); if (!(odds >= 1.01)) bad = bad || "odds";
    setErr("date", /^\d{4}-\d{2}-\d{2}$/.test(date) ? "" : "Укажите дату"); if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) bad = bad || "date";
    if (bad) { form.elements[bad].focus(); return; }
    var status = (form.querySelector("input[name=status]:checked") || {}).value || "pending";
    var rec = { event: form.elements.event.value.trim().slice(0, 80), stake: Math.round(stake * 100) / 100, odds: Math.round(odds * 100) / 100, status: status, bk: form.elements.bk.value, sport: form.elements.sport.value, date: date };
    if (editing) { Object.assign(editing, rec); } else { rec.id = "b" + Date.now().toString(36); rec.created = Date.now(); S.bets.push(rec); }
    LS.set("bets", S.bets); closeDlg($("#betSheet")); toast(editing ? "Ставка обновлена" : "Ставка добавлена"); render(false);
  });
  $("#betDelete").addEventListener("click", function () {
    if (!editing) return; var ed = editing; closeDlg($("#betSheet")).then(function () {
    ask("Удалить эту ставку из дневника?").then(function (ok) { if (!ok) return; S.bets = S.bets.filter(function (b) { return b !== ed; }); LS.set("bets", S.bets); render(false); toast("Ставка удалена"); view.focus(); });
    });
  });

  // 18+
  function ageGate() {
    if (DEMO || LS.get("age18", false)) return;
    var dlg = $("#ageDlg"), ok = false, exitT = 0;
    dlg.addEventListener("cancel", function (e) { e.preventDefault(); });
    dlg.addEventListener("close", function () { if (!ok) setTimeout(function () { if (!dlg.open) dlg.showModal(); }, 0); });
    dlg.addEventListener("click", function (e) {
      var a = e.target.closest("[data-age]"); if (!a) return;
      if (a.getAttribute("data-age") === "yes") { ok = true; clearTimeout(exitT); $("#ageNo").hidden = true; LS.set("age18", true); closeDlg(dlg); }
      else { $("#ageNo").hidden = false; clearTimeout(exitT); if (window.NoctaNative && NoctaNative.exit) exitT = setTimeout(function () { if (!ok) NoctaNative.exit(); }, 2500); }
    });
    openDlg(dlg, view); setTimeout(function () { $("[data-age=yes]", dlg).focus(); }, 30);
  }

  /* Кнопка «Назад» Android: сначала закрываем открытый диалог */
  window.__noctaBack = function () {
    var open = $$("dialog").filter(function (d) { return d.open; });
    if (!open.length) return false;
    var d = open[open.length - 1];
    if (d.id === "ageDlg") return false;   // без подтверждения 18+ — выход из приложения
    if (d.id === "confirmDlg") { var no = $("[data-answer=no]", d); if (no) no.click(); return true; }
    closeDlg(d); return true;
  };

  /* ---------- демо для скриншотов RuStore (?demo=1) ---------- */
  if (DEMO) {
    var ev = ["Спартак — ЦСКА", "Зенит — Краснодар", "СКА — ЦСКА", "NAVI — Spirit", "Реал — Барселона", "Медведев — Синнер", "ЦСКА — Локомотив", "Ак Барс — Металлург", "Team Spirit — G2", "Динамо — Ростов"];
    var sp = ["football", "football", "hockey", "esports", "football", "tennis", "basketball", "hockey", "esports", "football"];
    var bks = ["fonbet", "winline", "pari", "betboom", "fonbet", "liga", "marathon", "winline", "betboom", "pari"];
    var st = ["win", "lose", "win", "win", "lose", "win", "lose", "win", "refund", "win", "lose", "lose", "win", "win", "lose", "win", "lose", "win", "win", "lose", "lose", "win", "lose", "win", "lose", "win", "lose", "win", "lose", "pending", "pending"];
    var od = [1.85, 2.1, 1.72, 1.95, 2.4, 1.6, 2.05, 1.9, 1.8, 2.25, 1.75, 2.6, 1.88, 1.66, 2.15, 1.94, 1.7, 2.3, 1.82, 2.0, 1.78, 2.2, 1.9, 1.96, 2.35, 1.7, 2.05, 2.45, 1.85, 1.9, 2.1];
    S.bets = st.map(function (s, i) { var d = new Date(2026, 10, 2 + i); return { id: "d" + i, created: i, event: ev[i % 10], sport: sp[i % 10], bk: bks[i % 10], stake: [500, 700, 1000, 800, 600][i % 5], odds: od[i], status: s, date: d.toISOString().slice(0, 10) }; });
    S.bank = 10000; S.favs = ["fonbet", "pari"];
    D.bookmakers.forEach(function (b) { if (!b.url) b.url = "https://example.com/"; }); // только для скриншотов
    var m = location.search.match(/screen=([a-z]+)/); if (m) location.hash = "#" + m[1];
  }

  /* ---------- жидкое стекло: свет под пальцем, блик от наклона, линза таббара ---------- */
  (function liquid() {
    /* шёлк в карточках каталога течёт только у тех, что видны на экране */
    if ("IntersectionObserver" in window) {
      var vis = new IntersectionObserver(function (es) { es.forEach(function (e) { e.target.classList.toggle("is-vis", e.isIntersecting); }); }, { rootMargin: "80px 0px" });
      new MutationObserver(function () { document.querySelectorAll(".bk:not([data-io])").forEach(function (el) { el.setAttribute("data-io", ""); vis.observe(el); }); }).observe(document.body, { childList: true, subtree: true });
    }
    var LIT = ".card,.top-card,.hero,.stat--hero";
    document.addEventListener("pointerdown", function (e) {
      var el = e.target.closest && e.target.closest(LIT); if (!el) return;
      var r = el.getBoundingClientRect();
      el.style.setProperty("--mx", Math.round(e.clientX - r.left) + "px"); el.style.setProperty("--my", Math.round(e.clientY - r.top) + "px");
      el.style.setProperty("--px", ((e.clientX - r.left) / r.width * 2 - 1).toFixed(2)); el.style.setProperty("--py", ((e.clientY - r.top) / r.height * 2 - 1).toFixed(2));
      el.classList.add("is-lit");
      var off = function () {
        document.removeEventListener("pointerup", off, true); document.removeEventListener("pointercancel", off, true);
        setTimeout(function () { el.classList.remove("is-lit"); }, 160);
      };
      document.addEventListener("pointerup", off, true); document.addEventListener("pointercancel", off, true);
    }, { passive: true });

    // наклон телефона чуть сдвигает блик на картах — как свет на стекле; «ноль» медленно подстраивается под то, как держат телефон
    if (!RM() && window.DeviceOrientationEvent) {
      var base = null, last = "", raf = 0, tx = 0, ty = 0;
      window.addEventListener("deviceorientation", function (e) {
        if (e.gamma == null || e.beta == null) return;
        if (!base) base = { g: e.gamma, b: e.beta };
        base.g += (e.gamma - base.g) * 0.01; base.b += (e.beta - base.b) * 0.01;
        tx = Math.max(-30, Math.min(30, (e.gamma - base.g) * 2.2)); ty = Math.max(-24, Math.min(24, (e.beta - base.b) * 1.6));
        if (raf) return;
        raf = requestAnimationFrame(function () {
          raf = 0; var k = Math.round(tx / 2) * 2 + "," + Math.round(ty / 2) * 2; if (k === last) return; last = k;
          var st = document.documentElement.style; st.setProperty("--tx", Math.round(tx / 2) * 2 + "px"); st.setProperty("--ty", Math.round(ty / 2) * 2 + "px");
        });
      });
    }

    // карта смещений для линзы: красный — сдвиг по X у боковых краёв, зелёный — по Y у верхнего и нижнего
    function lens() {
      var bar = $(".tabbar"), f = document.getElementById("lgf"); if (!bar || !f) return;
      var w = bar.offsetWidth, h = bar.offsetHeight; if (!w || !h) return;
      var ex = Math.min(0.4, h * 0.55 / w), ey = 0.32;
      function map(vertical, ch, e) {
        var c = function (v) { return ch === "r" ? "rgb(" + v + ",0,0)" : "rgb(0," + v + ",0)"; };
        return "data:image/svg+xml," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='" + w + "' height='" + h + "'><linearGradient id='a' x2='" + (vertical ? 0 : 1) + "' y2='" + (vertical ? 1 : 0) + "'>" +
          "<stop offset='0' stop-color='" + c(255) + "'/><stop offset='" + e + "' stop-color='" + c(128) + "'/><stop offset='" + (1 - e) + "' stop-color='" + c(128) + "'/><stop offset='1' stop-color='" + c(0) + "'/></linearGradient>" +
          "<rect width='" + w + "' height='" + h + "' fill='url(#a)'/></svg>");
      }
      f.setAttribute("filterUnits", "userSpaceOnUse"); f.setAttribute("width", w); f.setAttribute("height", h);
      f.innerHTML = '<feImage href="' + map(false, "r", ex) + '" x="0" y="0" width="' + w + '" height="' + h + '" preserveAspectRatio="none" result="rx"/>' +
        '<feImage href="' + map(true, "g", ey) + '" x="0" y="0" width="' + w + '" height="' + h + '" preserveAspectRatio="none" result="gy"/>' +
        '<feComposite in="rx" in2="gy" operator="arithmetic" k2="1" k3="1" result="m"/>' +
        '<feDisplacementMap in="SourceGraphic" in2="m" scale="34" xChannelSelector="R" yChannelSelector="G"/>';
    }
    lens(); var lt = 0; window.addEventListener("resize", function () { clearTimeout(lt); lt = setTimeout(lens, 200); });
  })();

  /* ---------- старт ---------- */
  $$("[data-app-name]").forEach(function (n) { n.textContent = D.appName; });
  render(false);
  ageGate();
  loadConfig().then(function () { render(false); });
  loadNews(false);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) loadNews(false); });
})();
