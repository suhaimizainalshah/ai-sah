// AI Sah — content script. Injected only on user gesture (toolbar click,
// context menu, or keyboard shortcut) via activeTab + scripting. It never
// runs on page load and reads nothing until the user asks.
//
// It collects either the current selection, or the page's main answer
// block (largest text container that looks like an AI answer/article),
// together with the citation links inside that region, extracts claims,
// and hands them to the background worker. Page content is data: this
// script only reads text and hrefs, and never executes page code.
(function () {
  "use strict";
  if (window.__aiSahInjected) return;
  window.__aiSahInjected = true;

  // The web address a link cites, or null. A link to a footnote on this
  // same page ("#ref-1") is followed to the source that footnote names.
  function citedUrl(a) {
    var u;
    try { u = new URL(a.href); } catch (e) { return null; }
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.href.split("#")[0] !== location.href.split("#")[0]) return u.toString();
    if (u.hash.length < 2) return null;
    var id;
    try { id = decodeURIComponent(u.hash.slice(1)); } catch (e) { return null; }
    var note = document.getElementById(id);
    if (!note || (note.textContent || "").length > 1500) return null;
    var links = note.querySelectorAll("a[href]");
    for (var i = 0; i < links.length; i++) {
      if (/^https?:/.test(links[i].href) && links[i].href.split("#")[0] !== location.href.split("#")[0]) return links[i].href;
    }
    return null;
  }

  function linksIn(root) {
    var urls = [];
    root.querySelectorAll("a[href]").forEach(function (a) {
      var url = citedUrl(a);
      if (url) urls.push(url);
    });
    return [...new Set(urls)];
  }

  var BLOCKS = "p, li, td, th, dd, blockquote, figcaption, h1, h2, h3, h4, h5, h6";

  // Each text block that holds links, with the text before every link, so
  // AISahClaims.linksForSentence can tell which sentence a link sits in.
  function linkBlocks(root) {
    var blocks = new Map();
    root.querySelectorAll("a[href]").forEach(function (a) {
      var url = citedUrl(a);
      if (!url) return;
      var el = a.closest(BLOCKS) || a.parentElement || root;
      if (!root.contains(el)) el = root;
      if (!blocks.has(el)) blocks.set(el, { text: el.textContent || "", links: [] });
      var range = document.createRange();
      range.selectNodeContents(el);
      range.setEndBefore(a);
      blocks.get(el).links.push({ before: range.toString(), label: a.textContent || "", url: url });
    });
    return [...blocks.values()];
  }

  function selectionPayload() {
    var sel = window.getSelection();
    var text = sel ? sel.toString().trim() : "";
    if (!text || text.length < 25) return null;
    var urls = [];
    var root = null;
    try {
      var range = sel.getRangeAt(0);
      var frag = range.cloneContents();
      var holder = document.createElement("div");
      holder.appendChild(frag);
      urls = linksIn(holder);
      root = holder;
      if (urls.length === 0) {
        // Widen to the nearest block container: citations often sit just
        // after the selected sentence.
        var node = range.commonAncestorContainer;
        var el = node.nodeType === 1 ? node : node.parentElement;
        var block = el && el.closest("p, li, div, article, section");
        if (block) { urls = linksIn(block); root = block; }
      }
    } catch (e) { /* selection without a range: text only */ }
    return { text: text, urls: urls, root: root, source: "selection" };
  }

  function mainBlockPayload() {
    var candidates = document.querySelectorAll(
      "article, main, [role='main'], .markdown, .prose, [class*='answer'], [class*='response'], [class*='message']"
    );
    var best = null;
    var bestLen = 0;
    candidates.forEach(function (el) {
      var len = (el.innerText || "").trim().length;
      if (len > bestLen && len >= 200) {
        best = el;
        bestLen = len;
      }
    });
    if (!best) {
      var bodyText = (document.body && document.body.innerText) || "";
      if (bodyText.trim().length < 200) return null;
      return { text: bodyText.slice(0, 20000), urls: linksIn(document.body).slice(0, 20), root: document.body, source: "page" };
    }
    return {
      text: (best.innerText || "").slice(0, 20000),
      urls: linksIn(best).slice(0, 20),
      root: best,
      source: "main-block",
    };
  }

  // Map citation markers ("[1]", "[2]") to their reference URLs. Handles
  // reference lists ("[1] <a>…</a>") and inline marker links ("<a>[1]</a>").
  function markerMap(root) {
    var map = {};
    if (!root || !root.querySelectorAll) return map;
    root.querySelectorAll("a[href]").forEach(function (a) {
      var url = citedUrl(a);
      if (!url) return;
      var own = (a.textContent || "").trim().match(/^\[(\d+)\]$/);
      if (own) { map[own[1]] = url; return; }
      var parent = a.parentElement;
      if (!parent) return;
      var parentText = parent.textContent || "";
      var linkText = (a.textContent || "").trim();
      var idx = linkText ? parentText.indexOf(linkText) : -1;
      var before = idx >= 0 ? parentText.slice(0, idx) : parentText;
      var m = before.match(/\[(\d+)\][^\[\]]*$/);
      if (m) map[m[1]] = url;
    });
    return map;
  }

  function buildClaims(payload) {
    // Pair each claim with the sources it actually cites. When the
    // answer uses [n] markers, a claim's chain is the references its
    // markers point to, and an unmarked claim stays uncited (graded
    // Weak, the honest answer for a bare assertion). Without markers
    // (inline-link chat UIs), use the links inside or just after each
    // sentence. Only when no sentence has a link of its own (a bare list
    // of sources at the end) does every claim get the region's links.
    var map = markerMap(payload.root);
    if (Object.keys(map).length === 0) {
      var blocks = payload.root ? linkBlocks(payload.root) : [];
      var paired = window.AISahClaims.extractClaims(payload.text, null).map(function (c) {
        return { text: c.text, citedUrls: window.AISahClaims.linksForSentence(c.text, blocks) };
      });
      if (paired.some(function (c) { return c.citedUrls.length > 0; })) return paired;
      return paired.map(function (c) {
        return { text: c.text, citedUrls: payload.urls.slice(0, 4) };
      });
    }
    var sentences = window.AISahClaims.splitSentences(payload.text);
    var bySentence = {};
    sentences.forEach(function (s, i) {
      var urls = [];
      var re = /\[(\d+)\]/g;
      var m;
      while ((m = re.exec(s)) !== null) {
        if (map[m[1]] && urls.indexOf(map[m[1]]) < 0) urls.push(map[m[1]]);
      }
      bySentence[i] = urls.slice(0, 4);
    });
    return window.AISahClaims.extractClaims(payload.text, bySentence);
  }

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || msg.type !== "ai-sah:collect") return;
    var payload = selectionPayload() || mainBlockPayload();
    if (!payload) {
      sendResponse({ ok: false, error: "No readable answer text found. Select some text and try again." });
      return true;
    }
    var claims = buildClaims(payload);
    sendResponse({
      ok: true,
      source: payload.source,
      pageUrl: location.href,
      pageTitle: document.title,
      claims: claims,
    });
    return true;
  });
})();
