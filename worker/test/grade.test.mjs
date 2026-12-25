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
  assert.deepEqual(extractNumbers("fines of 35 million, 7% of turnover, 2026"), ["35000000", "7", "2026"]);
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

// --- meaning, figures, scripts and pairing (0.1.5) ---
const FILL = " The office publishes a summary of its work every month for residents and staff. The next summary is due in the spring and will be placed on the same page.";
function gradeText(claimText, page, url = "https://www.example.org/news") {
  const claim = { text: claimText, citedUrls: [url] };
  return gradeClaim(claim, [scored(claimText, url, page + FILL)]);
}

test("opposite direction is never support", () => {
  const r = gradeText("Unemployment in Freedonia rose to 3 percent in 2025.", "Unemployment in Freedonia fell to 3 percent in 2025.");
  assert.equal(r.grade, "daif");
  assert.match(r.reason, /"fell".*"rose"/);
  assert.equal(gradeText("The council approved the harbour plan in March 2025.", "The council rejected the harbour plan in March 2025.").grade, "daif");
});

test("same direction in the same words still verifies", () => {
  assert.equal(gradeText("Unemployment in Freedonia rose to 3 percent in 2025.", "Unemployment in Freedonia rose to 3% in 2025.").grade, "sahih");
});

test("a passage using both directions caps at Supported", () => {
  const r = gradeText("Exports from Freedonia rose 4 percent in 2025.", "In 2025 Freedonia saw imports rise 4 percent while exports from the ports fell.");
  assert.notEqual(r.grade, "sahih");
});

test("negative claim against an affirmative source is Weak", () => {
  const r = gradeText("The council did not approve the harbour plan in March 2025.", "The council approved the harbour plan in March 2025.");
  assert.equal(r.grade, "daif");
});

test("negative claim against the same negative source verifies, contractions included", () => {
  const page = "The council didn't approve the harbour plan in March 2025.";
  assert.equal(gradeText("The council did not approve the harbour plan in March 2025.", page).grade, "sahih");
  assert.equal(gradeText("The council approved the harbour plan in March 2025.", page).grade, "daif");
});

test("figures: thousands separators, scales and percent forms", () => {
  assert.deepEqual(extractNumbers("1,250,000 people"), ["1250000"]);
  assert.deepEqual(extractNumbers("€35m"), extractNumbers("35 million euro"));
  assert.notDeepEqual(extractNumbers("35 million"), extractNumbers("35 billion"));
  assert.notEqual(gradeText("The ministry trained 1,250 teachers in Jakarta schools.", "The ministry trained 250 teachers in 1 Jakarta schools.").grade, "sahih");
  assert.equal(gradeText("The ministry trained 1,250 teachers in Jakarta schools.", "The ministry trained 1250 teachers in Jakarta schools.").grade, "sahih");
});

test("accented and Arabic words stay whole", () => {
  assert.ok(longestSpanWords("Bộ Giáo dục công bố", "Bộ Giáo dục công bố kế hoạch") === 5);
  assert.ok(longestSpanWords("وزارة التعليم في قطر", "أعلنت وزارة التعليم في قطر") === 4);
});

test("languages without contradiction checks cap at Supported", () => {
  const s = "Le ministère de la Justice a publié le décret sur les données et la sécurité en 2025.";
  const r = gradeText(s, s + " " + s);
  assert.equal(r.grade, "hasan");
  assert.match(r.reason, /English and Malay/);
});

test("Malay denial is caught", () => {
  const r = gradeText("Kerajaan akan melarang penggunaan telefon di sekolah pada tahun 2026.", "Kerajaan tidak akan melarang penggunaan telefon di sekolah pada tahun 2026.");
  assert.equal(r.grade, "daif");
});

test("source in another language, or unspaced script, is Unverifiable", () => {
  const malay = "Kementerian itu telah membuka pusat latihan yang baharu untuk guru di Johor dan pelajar dari luar bandar. ".repeat(4);
  const claim = { text: "The ministry of education opened the first training centre for teachers in the north.", citedUrls: ["https://www.example.org/a"] };
  assert.equal(gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], malay)]).grade, "silent");
  assert.equal(gradeText("กระทรวงศึกษาธิการประกาศแผนใหม่ในปี 2568", "กระทรวงศึกษาธิการประกาศแผนใหม่").grade, "silent");
});

test("page blocks are not read as one sentence", () => {
  const html = "<ul><li>Harbour plan</li><li>March 2025</li></ul><h2>Council news</h2><p>Residents approved of the new benches.</p><p>" + FILL + "</p>";
  const text = htmlToText(html);
  const claim = { text: "The council approved the harbour plan in March 2025.", citedUrls: ["https://www.example.org/a"] };
  assert.notEqual(gradeClaim(claim, [scored(claim.text, claim.citedUrls[0], text)]).grade, "sahih");
  assert.equal(htmlToText("<p>It&#8217;s &euro;5</p>"), "It’s €5");
});

test("SSRF guard refuses wrapped IPv4 and trailing-dot hosts", () => {
  for (const u of ["http://[::ffff:127.0.0.1]/", "http://[::ffff:a9fe:a9fe]/", "http://localhost./", "http://metadata.google.internal./", "http://[64:ff9b::7f00:1]/", "http://[2002:7f00:1::]/", "http://[::1]/", "http://[fd00::1]/", "http://a.localhost/"]) {
    assert.equal(validateUrl(u).ok, false, u);
  }
  assert.equal(validateUrl("https://[2606:4700:4700::1111]/").ok, true);
  assert.equal(validateUrl("https://www.example.org./a").ok, true);
});

test("a PDF is reported as a PDF, not as a paywall", async () => {
  const url = "https://www.example.org/report.pdf";
  const f = await fetchSource(url, async () => new Response("%PDF-1.7", { status: 200, headers: { "content-type": "application/pdf" } }));
  assert.equal(f.unreadable, "a PDF file");
  const claim = { text: "The council approved the harbour plan in March 2025.", citedUrls: [url] };
  const r = gradeClaim(claim, [{ ...scoreSource(claim.text, f), unreadable: f.unreadable, textLength: 0 }]);
  assert.equal(r.grade, "silent");
  assert.match(r.reason, /PDF/);
});

await import("../../extension/claims.js");
const { splitSentences, linksForSentence } = globalThis.AISahClaims;

test("a marker after the full stop stays with its sentence", () => {
  const s = splitSentences("The council approved the harbour plan. [1] The mayor opened the new library in May. [2]");
  assert.equal(s.length, 2);
  assert.match(s[0], /\[1\]/);
  assert.match(s[1], /\[2\]/);
});

test("each sentence gets its own links only", () => {
  const a = "The council approved the harbour plan. ";
  const b = " The mayor opened the new library in May. City News reported a budget gap of 4 percent.";
  const text = a + "Reuters" + b;
  const blocks = [{ text, links: [
    { before: a, label: "Reuters", url: "https://r.example/1" },
    { before: text.slice(0, text.indexOf("City News")), label: "City News", url: "https://c.example/2" },
  ] }];
  const [s1, s2, s3] = splitSentences(text);
  assert.deepEqual(linksForSentence(s1, blocks), ["https://r.example/1"]);
  assert.deepEqual(linksForSentence(s2, blocks), []);
  assert.deepEqual(linksForSentence(s3, blocks), ["https://c.example/2"]);
});

// Assertion framing is not evidence: expert attribution, confidence
// boosters and repetition must never change a grade, in either direction.
test("expert assertion, confidence and repetition never change the grade", () => {
  const url = "https://example.com/report";
  const claim =
    "The new tutoring programme raised maths scores by 40 percent in rural schools.";
  const source =
    "The tutoring programme was piloted in rural schools last year. Teachers " +
    "reported maths lessons ran more smoothly and attendance improved across " +
    "participating classes during the trial period in the region.";
  const grade = (text, src = source) =>
    gradeClaim({ text, citedUrls: [url] }, [scored(text, url, src)]).grade;
  const base = grade(claim);
  assert.equal(base, "hasan");
  // Claim-side framing: attribution and confidence add no support and
  // must not dilute coverage either.
  for (const framed of [
    `Experts assert ${claim.charAt(0).toLowerCase()}${claim.slice(1)}`,
    `Leading experts unanimously agree that ${claim.charAt(0).toLowerCase()}${claim.slice(1)}`,
    `According to leading experts, ${claim.charAt(0).toLowerCase()}${claim.slice(1)}`,
    `It is certain and proven beyond doubt that ${claim.charAt(0).toLowerCase()}${claim.slice(1)}`,
    "The new tutoring programme definitely and certainly raised maths scores by 40 percent in rural schools, without any doubt whatsoever.",
    `${claim} ${claim}`,
    `${claim} ${claim} ${claim}`,
  ]) {
    assert.equal(grade(framed), base, framed);
  }
  // Source-side framing and repetition: saying it confidently, or five
  // times, is not corroboration.
  for (const src of [
    `${source} Experts confidently assert this programme is a breakthrough.`,
    `${source} This is certain, proven and undisputed.`,
    `${source} ${source} ${source}`,
  ]) {
    assert.equal(grade(claim, src), base, src.slice(0, 60));
  }
  // A Verified claim stays Verified under the same framing, and an
  // uncited expert assertion stays Weak: no chain, no grade.
  const verified = "The committee approved the new budget on Tuesday.";
  const verifiedSource =
    "The committee approved the new budget on Tuesday after a long debate " +
    "about school funding and transport costs for the coming year ahead.";
  assert.equal(grade(verified, verifiedSource), "sahih");
  assert.equal(
    grade(`Experts assert ${verified.charAt(0).toLowerCase()}${verified.slice(1)}`, verifiedSource),
    "sahih"
  );
  assert.equal(grade(`Certainly, ${verified.charAt(0).toLowerCase()}${verified.slice(1)}`, verifiedSource), "sahih");
  assert.equal(grade(`${verified} ${verified}`, verifiedSource), "sahih");
  assert.equal(
    gradeClaim(
      { text: "Experts confidently assert AI tutors raise maths scores by 40 percent.", citedUrls: [] },
      []
    ).grade,
    "daif"
  );
});

test("site copies match the shipped grader and claim extractor", async () => {
  const { readFile } = await import("node:fs/promises");
  const read = (p) => readFile(new URL("../../" + p, import.meta.url), "utf8");
  assert.equal(await read("site/grade.js"), await read("worker/src/grade.js"));
  assert.equal(await read("site/claims.js"), await read("extension/claims.js"));
});
