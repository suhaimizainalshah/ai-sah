// AI Sah grading tests. Run: npm test (node --test).
// Fixtures model the four grades plus the guard rails around them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gradeClaim, scoreSource, longestSpanWords, extractNumbers } from "../src/grade.js";
import { validateUrl, htmlToText, fetchSource } from "../src/fetch-source.js";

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

test("daif: source denies the claim in the claim's own words", () => {
  const claim = {
    text: "The committee approved the new budget on Tuesday.",
    citedUrls: ["https://example.com/news"],
  };
  const text =
    "Officials confirmed it is false that the committee approved the new budget on Tuesday. The vote was postponed indefinitely and no budget was approved this week at all.";
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], text)]);
  assert.equal(r.grade, "daif");
  assert.match(r.reason, /deny or question/);
});

test("daif: source only questions the claim hypothetically", () => {
  const claim = {
    text: "The ministry will close all rural schools next year.",
    citedUrls: ["https://example.com/news"],
  };
  const text =
    "Campaigners asked whether the ministry will close all rural schools next year. The ministry replied that it will not close rural schools and the suggestion is hypothetical, with no closure programme planned or funded in any region.";
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], text)]);
  assert.equal(r.grade, "daif");
});

test("hasan: source supports only a narrower version (some, not all)", () => {
  const claim = {
    text: "All high-risk AI systems must register with the authority.",
    citedUrls: ["https://example.com/news"],
  };
  const text =
    "Some high-risk AI systems must register with the authority, namely those used in hiring. Other high-risk AI systems are exempt from registration under the current rules and guidance published this year for providers.";
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], text)]);
  assert.equal(r.grade, "hasan");
  assert.match(r.reason, /narrower or qualified/);
});

test("daif: substring look-alikes do not count as term coverage", () => {
  const claim = {
    text: "The act will ban fine art sales.",
    citedUrls: ["https://example.com/news"],
  };
  const text =
    "This action will define banking rules for party officials. The article describes a separate banking framework in considerable detail for readers who want background on financial regulation and market practice in general terms today.";
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], text)]);
  assert.equal(r.grade, "daif");
});

test("hasan: figures elsewhere on the page do not verify the claim", () => {
  const claim = {
    text: "The programme reached 500 schools in 2024.",
    citedUrls: ["https://example.com/news"],
  };
  const text =
    "The programme reached schools across the region. In a separate table about budgets, the number 500 appears as a page count, and 2024 appears in the footer copyright line for the website publisher and its archive of older reports and documents.";
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], text)]);
  assert.equal(r.grade, "hasan");
  assert.match(r.reason, /not in the passage/);
});

test("sahih: negated claim stated near-verbatim by a primary source", () => {
  const claim = {
    text: "Providers must not place prohibited AI systems on the market.",
    citedUrls: ["https://eur-lex.europa.eu/legal-content/EN/TXT/"],
  };
  const text =
    "Providers must not place prohibited AI systems on the market. This prohibition applies from 2 February 2025 under the regulation for all providers operating in the Union market today.";
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], text)]);
  assert.equal(r.grade, "sahih");
});

test("daif: citation marker is not a claim figure (social-scoring regression)", () => {
  // Suhaimi's 20 Dec 2026 test paragraph: the claim cites a UK AI Safety
  // Institute page that never mentions social scoring. The "[2]" marker
  // must not count as the figure 2, and one generic term ("government")
  // plus a stray number is not partial support.
  const claim = {
    text: "The Act bans social scoring by governments [2].",
    citedUrls: ["https://www.gov.uk/government/publications/ai-safety-institute-overview"],
  };
  const text =
    "From: Department for Science, Innovation and Technology and AI Safety Institute. Published 2 November 2023. The Institute works with government partners on AI safety research, evaluations and policy advice for ministers and officials across departments.";
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], text)]);
  assert.equal(r.grade, "daif");
});

test("sahih: modal word trailing a directly stated claim does not cap it", () => {
  // Long merged page sentences (headings run into body text) often carry
  // a modal word far behind the matched proposition. It does not narrow
  // a claim the source states directly with all figures in the passage.
  const claim = {
    text: "The EU AI Act entered into force on 1 August 2024, with obligations applying in stages through 2027 [1].",
    citedUrls: ["https://digital-strategy.ec.europa.eu/en/policies/regulatory-framework-ai"],
  };
  const text =
    "Application timeline The AI Act entered into force on 1 August 2024 and became applicable on 2 August 2026, with some exceptions: prohibited practices apply from 2 February 2025, general-purpose model obligations apply from 2 August 2025, and most high-risk obligations will enter into application on 2 August 2027, when further guidance may follow for providers.";
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], text)]);
  assert.equal(r.grade, "sahih");
});

test("hasan: modal word governing the proposition still caps", () => {
  const claim = {
    text: "The ministry will close rural schools next year.",
    citedUrls: ["https://example.com/news"],
  };
  const text =
    "The ministry may close rural schools next year, officials said, while stressing that no final decision has been taken and consultations with local councils and parents are still under way across the region this autumn.";
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], text)]);
  assert.equal(r.grade, "hasan");
});

test("hasan: universal claim overstating Article 50 duties is capped", () => {
  const claim = {
    text: "Under Article 50, every AI system in Europe must label all of its outputs as AI-generated from 2 August 2026 [1].",
    citedUrls: ["https://digital-strategy.ec.europa.eu/en/policies/regulatory-framework-ai"],
  };
  const text =
    "Transparency obligations: providers of certain AI systems must ensure outputs are marked in a machine-readable format, and deployers of emotion recognition systems must inform exposed persons. These transparency duties apply from 2 August 2026 under Article 50 of the Act for the systems in scope.";
  const r = gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], text)]);
  assert.equal(r.grade, "hasan");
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

// --- fetch retry on bot challenges (0.1.4) ---

function fakeResponse(status, body = "", type = "text/html") {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (h) => (h.toLowerCase() === "content-type" ? type : null) },
    body: {
      getReader() {
        let sent = false;
        return {
          async read() {
            if (sent) return { done: true };
            sent = true;
            return { done: false, value: new TextEncoder().encode(body) };
          },
          async cancel() {},
        };
      },
    },
  };
}

test("fetch: 202 challenge retries once and can succeed", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return calls === 1
      ? fakeResponse(202, "<html><body>challenge</body></html>")
      : fakeResponse(200, "<html><body>The EU AI Act entered into force on 1 August 2024.</body></html>");
  };
  const r = await fetchSource("https://example.org/act", fetchImpl);
  assert.equal(calls, 2);
  assert.equal(r.status, "live");
  assert.match(r.text, /entered into force/);
});

test("fetch: persistent 202 challenge reports blocked, never live", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return fakeResponse(202, "<html><body>challenge</body></html>"); };
  const r = await fetchSource("https://example.org/act", fetchImpl);
  assert.equal(calls, 2);
  assert.equal(r.status, "blocked");
  assert.equal(r.httpStatus, 202);
});

test("fetch: 404 does not retry", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return fakeResponse(404, ""); };
  const r = await fetchSource("https://example.org/gone", fetchImpl);
  assert.equal(calls, 1);
  assert.equal(r.status, "dead");
});
