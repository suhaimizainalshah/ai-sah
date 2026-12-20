// AI Sah — claim extraction (shared by content script and site demo).
// Deterministic heuristics only. Splits text into sentences, keeps the
// ones that look like checkable factual claims, and pairs each with the
// citation links found near it. No model, no network.
(function (global) {
  "use strict";

  var MAX_CLAIMS = 12;

  function splitSentences(text) {
    var clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return [];
    // Protect common abbreviations and decimals from the splitter.
    var guarded = clean
      .replace(/(\d)\.(\d)/g, "$1<dot>$2")
      .replace(/\b(e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|St|U\.S|U\.K)\./gi, "$1<dot>");
    var parts = guarded.match(/[^.!?]+[.!?]+["')\]]*\s*/g) || [guarded];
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

  global.AISahClaims = {
    splitSentences: splitSentences,
    looksLikeClaim: looksLikeClaim,
    extractClaims: extractClaims,
    MAX_CLAIMS: MAX_CLAIMS,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
