/* Carles Alcaide i Blaya | Visor de documents compartits per enllaç
   L'adreça és visor/#<id del Gist secret>. Aquesta pàgina no conté cap dada:
   llegeix el Gist, en mostra el primer fitxer .md i hi incrusta les imatges
   que el Gist conté com a <nom de la imatge>.b64 (base64). */
(function () {
"use strict";

var OWNER = "calcide";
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

function gistId() {
  var id = (location.hash || "").replace(/^#/, "").split(/[\/?&]/)[0];
  return /^[0-9a-f]{20,40}$/i.test(id) ? id.toLowerCase() : null;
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

  // Enllaços: els externs s'obren a part; els locals no es poden seguir
  var localLinks = 0;
  Array.prototype.forEach.call(art.querySelectorAll("a[href]"), function (a) {
    var href = a.getAttribute("href");
    if (/^(https?:|mailto:)/i.test(href)) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    } else {
      var s = el("span", "local");
      s.title = "Fitxer local, no publicat: " + (function () { try { return decodeURI(href); } catch (e) { return href; } })();
      while (a.firstChild) s.appendChild(a.firstChild);
      a.replaceWith(s);
      localLinks++;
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
  loadUpdated(currentId).then(function (iso) {
    if (!iso) return;
    var fmt = new Intl.DateTimeFormat("ca-ES", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Madrid" });
    up.textContent = "Darrera actualització: " + fmt.format(new Date(iso)) + ".";
    foot.hidden = false;
  });

  return Promise.all(pending);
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

/* ---------- Inici ---------- */
var currentId = null;
function start(force) {
  var id = gistId();
  if (!id) {
    currentId = null;
    showState("Aquest visor mostra documents compartits amb un enllaç directe. L’adreça que has obert no n’inclou cap.");
    return;
  }
  if (id === currentId && !force) return;
  currentId = id;
  if (typeof marked === "undefined" || typeof DOMPurify === "undefined" || typeof katex === "undefined") {
    showState("No s’han pogut carregar els components del visor. Comprova la connexió i torna-ho a provar.", true, true);
    return;
  }
  showState("Carregant el document…");
  loadGist(id).then(render).catch(function (e) {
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
