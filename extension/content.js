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

  function linksIn(root) {
    var urls = [];
    root.querySelectorAll("a[href]").forEach(function (a) {
      try {
        var u = new URL(a.href);
        if (u.protocol === "http:" || u.protocol === "https:") urls.push(u.toString());
      } catch (e) { /* ignore malformed hrefs */ }
    });
    return [...new Set(urls)];
  }

  function selectionPayload() {
    var sel = window.getSelection();
    var text = sel ? sel.toString().trim() : "";
    if (!text || text.length < 25) return null;
    var urls = [];
    try {
      var range = sel.getRangeAt(0);
      var frag = range.cloneContents();
      var holder = document.createElement("div");
      holder.appendChild(frag);
      urls = linksIn(holder);
      if (urls.length === 0) {
        // Widen to the nearest block container: citations often sit just
        // after the selected sentence.
        var node = range.commonAncestorContainer;
        var el = node.nodeType === 1 ? node : node.parentElement;
        var block = el && el.closest("p, li, div, article, section");
        if (block) urls = linksIn(block);
      }
    } catch (e) { /* selection without a range: text only */ }
    return { text: text, urls: urls, source: "selection" };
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
      return { text: bodyText.slice(0, 20000), urls: linksIn(document.body).slice(0, 20), source: "page" };
    }
    return {
      text: (best.innerText || "").slice(0, 20000),
      urls: linksIn(best).slice(0, 20),
      source: "main-block",
    };
  }

  function buildClaims(payload) {
    // Pair every extracted claim with the region's citation links. The
    // Worker checks each claim against its cited sources; uncited claims
    // are graded Weak, which is the honest answer for a bare assertion.
    var claims = window.AISahClaims.extractClaims(payload.text, null);
    return claims.map(function (c) {
      return { text: c.text, citedUrls: payload.urls.slice(0, 4) };
    });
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
