/* Carles Alcaide i Blaya | Visor de documents compartits per enllaç
   L'adreça és visor/#<id del Gist secret> o visor/<nom> (vegeu enllacos.json).
   Aquesta pàgina no conté cap dada:
   llegeix el Gist, en mostra el primer fitxer .md i hi incrusta les imatges
   que el Gist conté com a <nom de la imatge>.b64 (base64). */
(function () {
"use strict";

var OWNER = "calcide";
var SCRIPT_URL = (document.currentScript && document.currentScript.src) || location.href;
var LINKS_URL = new URL("enllacos.json", SCRIPT_URL).href;
var MENU_URL = new URL("documents.json", SCRIPT_URL).href;
var VISOR_DIR = new URL(".", SCRIPT_URL).href;
var main = document.getElementById("doc");
var MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };

function el(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function fail(kind) { var e = new Error(kind); e.kind = kind; return e; }

function showState(msg, isError, retry) {
  main.innerHTML = "";
  var p = el("p", "state" + (isError ? " error" : ""), msg);
  main.appendChild(p);
  if (retry) {
    var b = el("button", "retry", "Torna-ho a provar");
    b.type = "button";
    b.addEventListener("click", function () { start(true); });
    main.appendChild(b);
  }
  document.getElementById("toc-nav").hidden = true;
  document.querySelector(".layout").classList.add("no-toc");
}

/* L'adreça pot portar l'identificador del Gist (visor/#b82a…) o un nom
   (visor/dikta, que 404.html converteix en visor/#dikta). */
function target() {
  var h = (location.hash || "").replace(/^#/, "");
  if (!h) {
    var m = location.pathname.match(/\/visor\/([^\/]+)\/?$/);
    if (m) h = m[1];
  }
  try { h = decodeURIComponent(h); } catch (e) { /* es fa servir tal com és */ }
  h = h.split(/[?&]/)[0].replace(/\/+$/, "");
  if (/^[0-9a-f]{20,40}$/i.test(h)) return { id: h.toLowerCase() };
  var name = h.normalize("NFC").trim().toLowerCase();
  if (/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}$/u.test(name)) return { name: name };
  return null;
}

/* ---------- Noms dels enllaços ----------
   enllacos.json guarda cada identificador xifrat (AES-GCM) amb una clau que surt
   del nom (PBKDF2). Sense el nom, la taula no revela ni els noms ni els Gists. */
function b64bytes(s) {
  var bin = atob(s), out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function resolveName(name) {
  return fetch(LINKS_URL, { cache: "no-cache" }).then(function (r) {
    if (!r.ok) throw fail("notfound");
    return r.json();
  }).then(function (t) {
    var entries = t.enllacos || [];
    if (!entries.length || !t.salt) throw fail("notfound");
    return crypto.subtle.importKey("raw", new TextEncoder().encode(name), "PBKDF2", false, ["deriveKey"])
      .then(function (base) {
        return crypto.subtle.deriveKey(
          { name: "PBKDF2", salt: b64bytes(t.salt), iterations: t.iteracions || 210000, hash: "SHA-256" },
          base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
      }).then(function (key) {
        var i = 0;
        function next() {
          if (i >= entries.length) throw fail("notfound");
          var e = entries[i++];
          return crypto.subtle.decrypt({ name: "AES-GCM", iv: b64bytes(e.iv) }, key, b64bytes(e.dades))
            .then(function (buf) {
              var id = new TextDecoder().decode(buf);
              return /^[0-9a-f]{20,40}$/i.test(id) ? id.toLowerCase() : next();
            }, function () { return next(); });
        }
        return next();
      });
  });
}

/* ---------- Lectura del Gist ----------
   El contingut es llegeix "en brut" (gist.githubusercontent.com), que no té límit
   de consultes. /raw/ sense nom de fitxer retorna el primer fitxer del Gist per ordre
   alfabètic, que ha de ser el .md. L'API només es fa servir per a la data, i si no
   respon (té un límit de 60 consultes per hora i adreça IP) la data no surt. */
function rawBase(id) { return "https://gist.githubusercontent.com/" + OWNER + "/" + id + "/raw/"; }
function loadGist(id) {
  var base = rawBase(id);
  return fetch(base, { cache: "no-cache", referrerPolicy: "no-referrer" }).then(function (r) {
    if (r.status === 404) throw fail("notfound");
    if (!r.ok) throw fail("raw");
    return r.text();
  }).then(function (md) {
    if (/^[A-Za-z0-9+\/=\s]+$/.test(md.slice(0, 2000)) && !/\s/.test(md.trim().slice(0, 200))) throw fail("nomd");
    return { files: { "document.md": md }, updated: null, rawBase: base };
  });
}
function loadUpdated(id) {
  return fetch("https://api.github.com/gists/" + id, {
    headers: { Accept: "application/vnd.github+json" }, referrerPolicy: "no-referrer"
  }).then(function (r) { return r.ok ? r.json() : null; })
    .then(function (g) { return g && g.updated_at ? g.updated_at : null; })
    .catch(function () { return null; });
}

/* ---------- Markdown ---------- */
function buildParser(maths) {
  var md = new marked.Marked({ gfm: true, breaks: false });
  md.use({
    extensions: [{
      name: "math",
      level: "inline",
      start: function (src) { var i = src.indexOf("$"); return i < 0 ? undefined : i; },
      tokenizer: function (src) {
        var m = /^\$\$([\s\S]+?)\$\$/.exec(src);
        if (m) return { type: "math", raw: m[0], text: m[1], display: true };
        m = /^\$(?![\s$])((?:\\.|[^\\\n$])+?)\$(?!\d)/.exec(src);
        if (m && !/\s$/.test(m[1])) return { type: "math", raw: m[0], text: m[1], display: false };
      },
      renderer: function (t) {
        maths.push({ tex: t.text, display: t.display });
        return '<span class="math-slot" data-math="' + (maths.length - 1) + '"></span>';
      }
    }],
    renderer: {
      image: function (href, title, text) {
        var alt = String(text || "").replace(/"/g, "&quot;");
        return '<img data-src="' + String(href || "").replace(/"/g, "&quot;") + '" alt="' + alt + '">';
      }
    }
  });
  return md;
}

function imageSource(href, doc) {
  if (/^https?:\/\//i.test(href)) return Promise.resolve(href);
  if (/^data:image\//i.test(href)) return Promise.resolve(href);
  var name;
  try { name = decodeURIComponent(href.split(/[?#]/)[0]).split("/").pop(); } catch (e) { name = href.split("/").pop(); }
  var ext = (name.split(".").pop() || "").toLowerCase();
  var mime = MIME[ext];
  if (!mime) return Promise.resolve(null);
  function asData(text) {
    if (text == null) return null;
    text = String(text).trim();
    if (/^data:image\//.test(text)) return text;
    if (ext === "svg" && /^\s*</.test(text)) return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(text);
    return "data:" + mime + ";base64," + text.replace(/\s+/g, "");
  }
  if (doc.files[name + ".b64"] != null) return Promise.resolve(asData(doc.files[name + ".b64"]));
  if (ext === "svg" && doc.files[name] != null) return Promise.resolve(asData(doc.files[name]));
  if (doc.rawBase) {
    return fetch(doc.rawBase + encodeURIComponent(name + ".b64"), { referrerPolicy: "no-referrer" })
      .then(function (r) { return r.ok ? r.text() : null; }).then(asData).catch(function () { return null; });
  }
  return Promise.resolve(null);
}

function render(doc) {
  var names = Object.keys(doc.files);
  var mdName = names.filter(function (n) { return /\.(md|markdown)$/i.test(n); }).sort()[0];
  if (!mdName) { showState("Aquest enllaç no conté cap document en Markdown.", true); return; }

  var maths = [];
  var html = buildParser(maths).parse(doc.files[mdName]);
  html = DOMPurify.sanitize(html, {
    ADD_ATTR: ["target"],
    FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "iframe", "object", "embed"]
  });

  var art = el("article", "md");
  art.innerHTML = html;

  // Fórmules
  Array.prototype.forEach.call(art.querySelectorAll(".math-slot"), function (slot) {
    var m = maths[+slot.getAttribute("data-math")];
    if (!m) return;
    var holder = el(m.display ? "div" : "span", m.display ? "math-display" : "math-inline");
    try {
      katex.render(m.tex, holder, { displayMode: m.display, throwOnError: false, strict: "ignore", output: "htmlAndMathml", trust: false });
    } catch (e) { holder.textContent = (m.display ? "$$" : "$") + m.tex + (m.display ? "$$" : "$"); }
    slot.replaceWith(holder);
  });
  // Una fórmula sola dins d'un paràgraf no necessita el paràgraf
  Array.prototype.forEach.call(art.querySelectorAll("p > .math-display:only-child"), function (d) {
    var p = d.parentNode;
    if (p.textContent.trim() === d.textContent.trim()) p.replaceWith(d);
  });

  // Enllaços: els externs s'obren a part. Els locals no es poden seguir, tret que
  // el Gist contingui un fitxer amb el mateix nom: llavors s'obre en un visor de text.
  var localLinks = 0, attached = {};
  Array.prototype.forEach.call(art.querySelectorAll("a[href]"), function (a) {
    var href = a.getAttribute("href");
    if (/^(https?:|mailto:)/i.test(href)) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    } else if (/^#/.test(href)) {
      /* àncora dins del document: es deixa tal com és */
    } else {
      var s = el("span", "local");
      s.title = "Fitxer local, no publicat: " + (function () { try { return decodeURI(href); } catch (e) { return href; } })();
      while (a.firstChild) s.appendChild(a.firstChild);
      a.replaceWith(s);
      localLinks++;
      var name = fileName(href);
      if (name && !/\.(md|markdown)$/i.test(name)) {
        s.setAttribute("data-href", href);
        s.setAttribute("data-path", (function () { try { return decodeURIComponent(href.split(/[?#]/)[0]); } catch (e) { return href; } })().replace(/^(\.{1,2}\/)+/, ""));
        (attached[name] = attached[name] || []).push(s);
      }
    }
  });

  // Taules amb desplaçament horitzontal
  Array.prototype.forEach.call(art.querySelectorAll("table"), function (t) {
    var w = el("div", "table-wrap");
    w.tabIndex = 0;
    w.setAttribute("role", "region");
    w.setAttribute("aria-label", "Taula");
    t.parentNode.insertBefore(w, t);
    w.appendChild(t);
  });

  // Imatges, dins d'una figura amb el text alternatiu com a peu
  var pending = Array.prototype.map.call(art.querySelectorAll("img[data-src]"), function (img) {
    var href = img.getAttribute("data-src");
    var alt = img.getAttribute("alt") || "";
    var fig = el("figure");
    var host = img.parentNode;
    if (host && host.tagName === "P" && host.textContent.trim() === "" && host.querySelectorAll("img").length === 1) host.replaceWith(fig);
    else img.replaceWith(fig);
    return imageSource(href, doc).then(function (src) {
      if (src) {
        var im = el("img");
        im.alt = alt;
        im.decoding = "async";
        im.src = src;
        fig.appendChild(im);
        if (alt) fig.appendChild(el("figcaption", null, alt));
      } else {
        fig.appendChild(el("div", "img-missing", "Imatge no disponible: " + (alt || href)));
      }
    });
  });

  main.innerHTML = "";
  main.appendChild(art);

  var h1 = art.querySelector("h1");
  if (h1) document.title = h1.textContent.trim() + " | Carles Alcaide i Blaya";

  buildToc(art);

  var foot = document.getElementById("foot");
  var up = document.getElementById("updated");
  up.textContent = "";
  document.getElementById("local-note").hidden = localLinks === 0;
  foot.hidden = localLinks === 0;
  attachFiles(attached, doc, function (n) {
    localLinks -= n;
    document.getElementById("local-note").hidden = localLinks === 0;
  });
  loadUpdated(currentId).then(function (iso) {
    if (!iso) return;
    var fmt = new Intl.DateTimeFormat("ca-ES", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Madrid" });
    up.textContent = "Darrera actualització: " + fmt.format(new Date(iso)) + ".";
    foot.hidden = false;
  });

  return Promise.all(pending);
}

/* ---------- Fitxers adjunts (scripts, inputs, outputs…) ----------
   Un enllaç local com [`eines/fes_inputs.py`](eines/fes_inputs.py) s'obre si el Gist
   té un fitxer amb la ruta aplanada: eines__fes_inputs.py (les "/" passen a "__" i es
   treuen els "./" i "../" del davant). Ho fa així eines/publica_gist.py en publicar.
   L'índex 01_fitxers.json diu quins fitxers hi ha i quins són comprimits (nom + ".gz");
   així els fitxers només es baixen quan s'obren. Un enllaç acabat en #L120 o #L120-L135
   obre el fitxer i en marca aquestes línies. */
var INDEX_NAME = "01_fitxers.json";
function fileName(href) {
  var path = String(href).split(/[?#]/)[0];
  try { path = decodeURIComponent(path); } catch (e) { /* tal com és */ }
  if (!path || /\/$/.test(path)) return "";
  while (/^\.{1,2}\//.test(path)) path = path.replace(/^\.{1,2}\//, "");
  var flat = path.replace(/\//g, "__");
  return /^[\p{L}\p{N}_.,()+=-]{1,150}$/u.test(flat) ? flat : "";
}
function lineRange(href) {
  var m = /#L(\d+)(?:-L?(\d+))?$/.exec(String(href));
  if (!m) return null;
  var a = +m[1], b = m[2] ? +m[2] : a;
  return a > 0 && b >= a ? [a, b] : null;
}
function humanSize(n) {
  return n >= 1048576 ? (n / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
}
var fileCache = {};
function fetchFile(doc, name, meta) {
  if (fileCache[name]) return fileCache[name];
  var url = doc.rawBase + encodeURIComponent(meta && meta.gz ? name + ".gz" : name);
  var p = fetch(url, { cache: "no-cache", referrerPolicy: "no-referrer" }).then(function (r) {
    if (!r.ok) throw fail("http");
    if (!(meta && meta.gz)) return r.text();
    if (typeof DecompressionStream === "undefined") throw fail("gz");
    return new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).text();
  });
  fileCache[name] = p;
  p.catch(function () { delete fileCache[name]; });
  return p;
}
function makeButton(s, name, title, onClick) {
  var b = el("button", "file-link");
  b.type = "button";
  b.title = title;
  while (s.firstChild) b.appendChild(s.firstChild);
  b.addEventListener("click", onClick);
  s.replaceWith(b);
}
function attachFiles(attached, doc, onFound) {
  if (!doc.rawBase) return;
  fetch(doc.rawBase + INDEX_NAME, { cache: "no-cache", referrerPolicy: "no-referrer" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .catch(function () { return null; })
    .then(function (index) {
      if (index && index.fitxers) {
        // Amb índex: els botons surten de seguida i el fitxer es baixa en obrir-lo.
        Object.keys(attached).forEach(function (name) {
          var meta = index.fitxers[name];
          if (!meta) return;
          attached[name].forEach(function (s) {
            var shown = s.getAttribute("data-path") || name;
            var range = lineRange(s.getAttribute("data-href"));
            var tip = "Mostra el fitxer " + name + " (" + humanSize(meta.mida || 0) + ")" +
              (range ? ", línia " + range[0] + (range[1] > range[0] ? "–" + range[1] : "") : "");
            makeButton(s, name, tip, function () { openFile(shown, fetchFile(doc, name, meta), range); });
          });
          onFound(attached[name].length);
        });
        return;
      }
      // Sense índex (Gists antics): es comprova cada fitxer baixant-lo.
      Object.keys(attached).forEach(function (name) {
        fetchFile(doc, name, null).then(function (text) {
          attached[name].forEach(function (s) {
            var shown = s.getAttribute("data-path") || name;
            var range = lineRange(s.getAttribute("data-href"));
            makeButton(s, name, "Mostra el fitxer " + name, function () { openFile(shown, Promise.resolve(text), range); });
          });
          onFound(attached[name].length);
        }).catch(function () { /* es queda com a fitxer local */ });
      });
    });
}
var viewer = null;
function openFile(path, textPromise, range) {
  var name = path.split("/").pop();
  if (!viewer) {
    viewer = el("dialog", "file-viewer");
    viewer.setAttribute("aria-label", "Fitxer");
    var head = el("div", "fv-head");
    var title = el("strong", "fv-name");
    var info = el("span", "fv-info");
    var copy = el("button", "fv-btn", "Copia");
    copy.type = "button";
    var dl = el("a", "fv-btn", "Descarrega");
    var close = el("button", "fv-btn", "Tanca");
    close.type = "button";
    head.appendChild(title); head.appendChild(info);
    head.appendChild(copy); head.appendChild(dl); head.appendChild(close);
    var pre = el("pre", "fv-body");
    var code = el("code");
    pre.appendChild(code);
    viewer.appendChild(head); viewer.appendChild(pre);
    document.body.appendChild(viewer);
    close.addEventListener("click", function () { viewer.close(); });
    viewer.addEventListener("click", function (e) { if (e.target === viewer) viewer.close(); });
    copy.addEventListener("click", function () {
      if (!navigator.clipboard || viewer._text == null) return;
      navigator.clipboard.writeText(viewer._text).then(function () {
        copy.textContent = "Copiat";
        setTimeout(function () { copy.textContent = "Copia"; }, 1500);
      });
    });
    viewer.addEventListener("close", function () {
      viewer._token = null;
      if (viewer._url) { URL.revokeObjectURL(viewer._url); viewer._url = null; }
    });
    viewer._parts = { title: title, info: info, code: code, dl: dl, pre: pre };
  }
  var p = viewer._parts;
  var token = {};
  viewer._token = token;
  viewer._text = null;
  p.title.textContent = path;
  p.info.textContent = "Carregant…";
  p.code.textContent = "";
  p.dl.removeAttribute("href");
  if (viewer._url) { URL.revokeObjectURL(viewer._url); viewer._url = null; }
  if (!viewer.open) viewer.showModal();
  p.pre.scrollTop = 0;
  textPromise.then(function (text) {
    if (viewer._token !== token) return;
    viewer._text = text;
    var lines = text.replace(/\n$/, "").split("\n").length;
    var where = range ? " · línia " + range[0] + (range[1] > range[0] ? "–" + range[1] : "") : "";
    p.info.textContent = lines.toLocaleString("ca-ES") + (lines === 1 ? " línia" : " línies") + where;
    if (range) {
      // Posicions de l'inici de la línia range[0] i del final de la línia range[1].
      var start = 0, i;
      for (i = 1; i < range[0]; i++) {
        var n = text.indexOf("\n", start);
        if (n === -1) { start = text.length; break; }
        start = n + 1;
      }
      var end = start;
      for (i = range[0]; i <= range[1]; i++) {
        var nl = text.indexOf("\n", end);
        if (nl === -1) { end = text.length; break; }
        end = nl + 1;
      }
      if (end > start && text.charAt(end - 1) === "\n") end--;   // el salt de línia queda fora de la marca
      var mark = el("mark", "fv-mark");
      mark.textContent = text.slice(start, end);
      p.code.appendChild(document.createTextNode(text.slice(0, start)));
      p.code.appendChild(mark);
      p.code.appendChild(document.createTextNode(text.slice(end)));
      requestAnimationFrame(function () {
        p.pre.scrollTop = Math.max(0, mark.offsetTop - p.pre.clientHeight / 3);
      });
    } else {
      p.code.textContent = text;
    }
    viewer._url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    p.dl.href = viewer._url;
    p.dl.download = name;
  }, function () {
    if (viewer._token !== token) return;
    p.info.textContent = "No s'ha pogut carregar el fitxer.";
  });
}

/* ---------- Índex ---------- */
var onScroll = null;
function buildToc(art) {
  var nav = document.getElementById("toc-nav");
  var list = document.getElementById("toc");
  var heads = Array.prototype.slice.call(art.querySelectorAll("h2, h3"));
  list.innerHTML = "";
  if (heads.length < 3) { nav.hidden = true; document.querySelector(".layout").classList.add("no-toc"); return; }
  document.querySelector(".layout").classList.remove("no-toc");
  nav.hidden = false;
  var box = document.getElementById("toc-box");
  var narrow = window.matchMedia("(max-width: 960px)");
  box.open = !narrow.matches;

  var buttons = heads.map(function (h) {
    var li = el("li", h.tagName === "H3" ? "lvl3" : "lvl2");
    var b = el("button", null, h.textContent.trim());
    b.type = "button";
    b.addEventListener("click", function () {
      h.setAttribute("tabindex", "-1");
      h.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      h.focus({ preventScroll: true });
      if (narrow.matches) box.open = false;
    });
    li.appendChild(b);
    list.appendChild(li);
    return b;
  });

  var ticking = false;
  function mark() {
    ticking = false;
    var limit = (document.querySelector(".bar").getBoundingClientRect().bottom || 0) + 80;
    var current = null;
    for (var i = 0; i < heads.length; i++) {
      if (heads[i].getBoundingClientRect().top <= limit) current = i; else break;
    }
    buttons.forEach(function (bt, i) {
      if (i === current) bt.setAttribute("aria-current", "true"); else bt.removeAttribute("aria-current");
    });
  }
  if (onScroll) window.removeEventListener("scroll", onScroll);
  onScroll = function () { if (!ticking) { ticking = true; requestAnimationFrame(mark); } };
  window.addEventListener("scroll", onScroll, { passive: true });
  mark();
}

/* ---------- Menú de documents (visor/) ----------
   La llista és a documents.json. Cada entrada: titol, descripcio, enllac (un nom,
   com "dikta", o una adreça https completa), i opcionalment estat i data. */
function parseDate(raw) {
  var m = String(raw == null ? "" : raw).trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return { ok: false };
  return { ok: true, date: new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) };
}
function formatDate(p) {
  return new Intl.DateTimeFormat("ca-ES", { dateStyle: "long", timeZone: "UTC" }).format(p.date);
}
function barLink(show) { var l = document.getElementById("bar-docs"); if (l) l.hidden = !show; }
function renderMenu() {
  barLink(false);
  document.getElementById("foot").hidden = true;
  showState("Carregant…");
  fetch(MENU_URL, { cache: "no-cache" }).then(function (r) {
    if (!r.ok) throw fail("menu");
    return r.json();
  }).then(function (m) {
    if (currentKey !== "menu") return;
    var wrap = el("section", "menu");
    wrap.appendChild(el("h1", null, m.titol || "Documents"));
    if (m.descripcio) wrap.appendChild(el("p", "menu-lede", m.descripcio));
    var list = el("ul", "menu-list");
    (m.documents || []).forEach(function (d) {
      if (!d || !d.titol || !d.enllac) return;
      var href = String(d.enllac).trim(), extern = false;
      if (/^https:\/\//i.test(href)) {
        extern = new URL(href).origin !== location.origin;
      } else if (/^[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}$/u.test(href)) {
        href = VISOR_DIR + encodeURIComponent(href.normalize("NFC").toLowerCase());
      } else {
        return;
      }
      var li = el("li", "menu-item");
      var h = el("h2", "menu-title");
      var a = el("a", null, d.titol);
      a.href = href;
      if (extern) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
      h.appendChild(a);
      li.appendChild(h);
      if (d.descripcio) li.appendChild(el("p", "menu-desc", d.descripcio));
      var meta = el("p", "menu-meta");
      if (d.estat) meta.appendChild(el("span", "estat", d.estat));
      if (d.data) {
        var dt = parseDate(d.data);
        if (dt.ok) meta.appendChild(el("span", null, "Actualitzat: " + formatDate(dt)));
      }
      if (meta.childNodes.length) li.appendChild(meta);
      list.appendChild(li);
    });
    if (!list.childNodes.length) wrap.appendChild(el("p", "state", "Encara no hi ha cap document a la llista."));
    else wrap.appendChild(list);
    main.innerHTML = "";
    main.appendChild(wrap);
    document.getElementById("toc-nav").hidden = true;
    document.querySelector(".layout").classList.add("no-toc");
    document.title = (m.titol || "Documents") + " | Carles Alcaide i Blaya";
  }).catch(function () {
    if (currentKey !== "menu") return;
    showState("Aquest visor mostra documents compartits amb un enllaç directe. L’adreça que has obert no n’inclou cap.");
  });
}

/* ---------- Inici ---------- */
var currentId = null, currentKey = null;
function start(force) {
  var t = target();
  if (!t) {
    if (currentKey === "menu" && !force) return;
    currentKey = "menu";
    renderMenu();
    return;
  }
  barLink(true);
  var key = t.id ? "id:" + t.id : "nom:" + t.name;
  if (key === currentKey && !force) return;
  currentKey = key;
  if (typeof marked === "undefined" || typeof DOMPurify === "undefined" || typeof katex === "undefined") {
    showState("No s’han pogut carregar els components del visor. Comprova la connexió i torna-ho a provar.", true, true);
    return;
  }
  showState("Carregant el document…");
  (t.id ? Promise.resolve(t.id) : resolveName(t.name)).then(function (id) {
    currentId = id;
    return loadGist(id);
  }).then(function (doc) {
    if (key !== currentKey) return;
    // Amb un nom, l'adreça queda neta: visor/dikta
    if (t.name && window.history && history.replaceState) {
      try { history.replaceState(null, "", VISOR_DIR + encodeURIComponent(t.name)); } catch (e) { /* es queda amb #nom */ }
    }
    return render(doc);
  }).catch(function (e) {
    if (e && e.kind === "nomd") {
      showState("Aquest enllaç no conté cap document en Markdown.", true);
    } else if (e && e.kind === "notfound") {
      showState("No s’ha trobat el document. Comprova que l’enllaç sigui complet; si continua sense funcionar, demana’n un de nou a qui te l’ha enviat.", true);
    } else {
      showState("No s’ha pogut carregar el document. Comprova la connexió i torna-ho a provar.", true, true);
    }
  });
}
window.addEventListener("hashchange", function () { start(false); });
start(false);
})();
