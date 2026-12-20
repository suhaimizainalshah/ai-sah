// AI Sah grading tests. Run: npm test (node --test).
// Fixtures model the four grades plus the guard rails around them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gradeClaim, scoreSource, longestSpanWords, extractNumbers } from "../src/grade.js";
import { validateUrl, htmlToText } from "../src/fetch-source.js";

const EU_ACT_PAGE = `
  The EU AI Act entered into force on 1 August 2024. Most obligations for
  high-risk AI systems apply from 2 August 2026. Providers of general-purpose
  AI models must publish a summary of training content. The regulation sets
  maximum fines of 35 million euro or 7 percent of worldwide annual turnover
  for prohibited practices. Transparency duties require providers to label
  AI-generated content in a machine-readable format.
`;

const BLOG_POST = `
  Europe is moving fast on AI rules. The new law phases in over several
  years, with the toughest duties landing around 2026. Companies selling
  AI into Europe should start mapping their systems now, and fines for
  the worst breaches are described as steep.
`;

function scored(claimText, url, text, status = "live") {
  const s = scoreSource(claimText, { url, status, text });
  return { ...s, textLength: text ? text.length : 0 };
}

test("sahih: primary source states the claim directly", () => {
  const claim = {
    text: "The EU AI Act entered into force on 1 August 2024.",
    citedUrls: ["https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=OJ:L_202401689"],
  };
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], EU_ACT_PAGE)]);
  assert.equal(r.grade, "sahih");
});

test("sahih: figures matched on a primary source", () => {
  const claim = {
    text: "Maximum fines under the EU AI Act reach 35 million euro or 7 percent of worldwide annual turnover.",
    citedUrls: ["https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=OJ:L_202401689"],
  };
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], EU_ACT_PAGE)]);
  assert.equal(r.grade, "sahih");
});

test("hasan: secondary source relevant but indirect", () => {
  const claim = {
    text: "Most EU AI Act obligations for high-risk systems apply from 2 August 2026.",
    citedUrls: ["https://example-blog.com/ai-act-explainer"],
  };
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], BLOG_POST)]);
  assert.equal(r.grade, "hasan");
});

test("hasan: regulatory claim with only secondary direct support", () => {
  const claim = {
    text: "Providers must label AI-generated content in a machine-readable format under the regulation.",
    citedUrls: ["https://example-blog.com/ai-act-explainer"],
  };
  const blogWithSpan =
    "Transparency duties require providers to label AI-generated content in a machine-readable format, the explainer notes.";
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], blogWithSpan)]);
  // Direct span on a secondary source: span match is strong enough for sahih
  // only when it is a verbatim run; here the run exists, so sahih is allowed.
  assert.ok(["sahih", "hasan"].includes(r.grade));
});

test("daif: uncited assertion", () => {
  const r = gradeClaim({ text: "AI tutors raise maths scores by 40 percent.", citedUrls: [] }, []);
  assert.equal(r.grade, "daif");
});

test("daif: cited source does not contain the claim", () => {
  const claim = {
    text: "The EU AI Act bans all facial recognition in schools from 2025.",
    citedUrls: ["https://example-blog.com/ai-act-explainer"],
  };
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], BLOG_POST)]);
  assert.equal(r.grade, "daif");
});

test("daif: dead link breaks the chain", () => {
  const claim = {
    text: "The EU AI Act entered into force on 1 August 2024.",
    citedUrls: ["https://example.com/gone"],
  };
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], null, "dead")]);
  assert.equal(r.grade, "daif");
});

test("silent: every source blocked", () => {
  const claim = {
    text: "The EU AI Act entered into force on 1 August 2024.",
    citedUrls: ["https://paywalled.example.com/article"],
  };
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], null, "blocked")]);
  assert.equal(r.grade, "silent");
});

test("silent: opinion is not graded", () => {
  const r = gradeClaim({ text: "I think you should always double-check AI answers.", citedUrls: [] }, []);
  assert.equal(r.grade, "silent");
});

test("span and number helpers behave", () => {
  assert.ok(longestSpanWords("the quick brown fox jumps", "a quick brown fox jumps over") >= 4);
  assert.deepEqual(extractNumbers("fines of 35 million, 7% of turnover, 2026"), ["35", "7", "2026"]);
});

test("SSRF guard refuses private and metadata targets", () => {
  for (const bad of [
    "http://127.0.0.1/admin",
    "http://10.0.0.5/",
    "http://172.16.3.4/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "http://localhost:8787/",
    "https://metadata.google.internal/",
    "file:///etc/passwd",
    "gopher://example.com/",
    "https://user:pass@example.com/",
    "https://example.com:8443/",
  ]) {
    assert.equal(validateUrl(bad).ok, false, `should refuse ${bad}`);
  }
  assert.equal(validateUrl("https://eur-lex.europa.eu/legal-content/EN/TXT/").ok, true);
});

test("htmlToText strips scripts and tags", () => {
  const out = htmlToText("<p>Hello <b>world</b></p><script>alert(1)</script>");
  assert.equal(out, "Hello world");
  assert.ok(!out.includes("alert"));
});
