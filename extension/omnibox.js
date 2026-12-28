// AI Sah — address-bar claim parsing. Pure helpers, no grading logic.
(function (global) {
  "use strict";
  function parseOmniboxInput(input) {
    var raw = String(input || "").trim();
    var urls = [];
    var claim = raw.replace(/https?:\/\/[^\s<>"']+/gi, function (url) {
      var clean = url.replace(/[),.;]+$/, "");
      if (urls.indexOf(clean) < 0 && urls.length < 4) urls.push(clean);
      return " ";
    }).replace(/\s+/g, " ").replace(/\s+([.!?])/g, "$1").trim();
    if (claim && !/[.!?]$/.test(claim)) claim += ".";
    return { text: claim, citedUrls: urls };
  }
  function escapeSuggestion(text) {
    return String(text || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  global.AISahOmnibox = { parseOmniboxInput: parseOmniboxInput, escapeSuggestion: escapeSuggestion };
})(typeof globalThis !== "undefined" ? globalThis : this);
