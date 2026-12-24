// AI Sah — claim extraction (shared by content script and site demo).
// Deterministic heuristics only. Splits text into sentences, keeps the
// ones that look like checkable factual claims, and pairs each with the
// citation links found near it. No model, no network.
(function (global) {
  "use strict";

  var MAX_CLAIMS = 12;

  function splitSentences(text) {
    // Blank lines separate headings and paragraphs, so a sentence never
    // runs across one.
    return String(text || "").split(/\n\s*\n/).reduce(function (all, block) {
      return all.concat(splitBlock(block));
    }, []);
  }

  function splitBlock(text) {
    var clean = text
      // "Claim. [1]" cites the sentence before it, so move the marker
      // inside that sentence.
      .replace(/([.!?])[ \t\u00a0]*((?:\[\d+\][ \t\u00a0]*)+)/g, " $2$1 ")
      .replace(/\s+/g, " ").trim();
    if (!clean) return [];
    // Protect common abbreviations and decimals from the splitter.
    var guarded = clean
      .replace(/(\d)\.(\d)/g, "$1<dot>$2")
      .replace(/\b(e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|St|U\.S|U\.K)\./gi, "$1<dot>");
    var parts = guarded.match(/[^.!?]+(?:[.!?]+["')\]]*\s*|$)/g) || [guarded];
    return parts
      .map(function (p) { return p.replace(/<dot>/g, ".").trim(); })
      .filter(function (p) { return p.length >= 25; });
  }

  var ASSERTION_HINTS = [
    /\d/, // carries a figure, date or count
    /\b(according to|shows?|found|reported|announced|requires?|must|banned|approved|launched|rose|fell|increased|decreased)\b/i,
    /\b[A-Z][a-z]+(?: [A-Z][a-z]+)+\b/, // multi-word proper names
  ];

  function looksLikeClaim(sentence) {
    var words = sentence.split(/\s+/).length;
    if (words < 5 || words > 60) return false;
    if (/\?$/.test(sentence.trim())) return false; // questions are not claims
    return ASSERTION_HINTS.some(function (re) { return re.test(sentence); });
  }

  // Extract claims from plain text. citedUrlsBySentence optionally maps a
  // sentence index to the links found in its DOM neighbourhood.
  function extractClaims(text, citedUrlsBySentence) {
    var sentences = splitSentences(text);
    var claims = [];
    sentences.forEach(function (s, i) {
      if (claims.length >= MAX_CLAIMS) return;
      if (!looksLikeClaim(s)) return;
      var urls = (citedUrlsBySentence && citedUrlsBySentence[i]) || [];
      claims.push({ text: s, citedUrls: urls.slice(0, 4) });
    });
    return claims;
  }

  // Compare text by its letters and digits only: rendered text and DOM text
  // differ in spacing, line breaks and capitals.
  function compact(s) {
    return String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  }

  // Pair one sentence with the links that sit inside it, or directly after
  // it as a citation chip. blocks: [{ text, links: [{ before, label, url }] }]
  // where "before" is the block's text up to the link.
  function linksForSentence(sentence, blocks) {
    var key = compact(sentence);
    var urls = [];
    if (key.length < 12) return urls;
    blocks.forEach(function (block) {
      var body = compact(block.text);
      var start = body.indexOf(key);
      if (start < 0) return;
      var end = start + key.length;
      var chipEnd = end; // grows as consecutive chips follow the sentence
      block.links.forEach(function (link) {
        var from = compact(link.before).length;
        var to = from + compact(link.label).length;
        var after = block.text.slice(link.before.length + link.label.length).replace(/^[\s\])}.,;:]+/, "");
        // A chip follows a finished sentence and is not itself the start of
        // the next one ("Reuters reported" is, "Reuters" alone is not).
        var chip = /[.!?]["'”’)\]]*[\s\[(]*$/.test(link.before) || from === chipEnd && chipEnd > end;
        chip = chip && !/^\p{Ll}/u.test(after);
        var hit = chip ? from === chipEnd : from < end && to > start;
        if (!hit) return;
        if (chip) chipEnd = to;
        if (urls.indexOf(link.url) < 0) urls.push(link.url);
      });
    });
    return urls.slice(0, 4);
  }

  global.AISahClaims = {
    linksForSentence: linksForSentence,
    splitSentences: splitSentences,
    looksLikeClaim: looksLikeClaim,
    extractClaims: extractClaims,
    MAX_CLAIMS: MAX_CLAIMS,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
