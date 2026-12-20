// AI Sah site demo. Grades in the browser with the same grade.js the
// Worker runs. Demo mode grades against bundled fixture sources; if the
// visitor supplies source URLs, the demo still cannot fetch them (CORS),
// so those claims are graded against fixtures where a URL matches and
// marked Unverifiable otherwise. The extension does the live checking.
import { gradeClaim, scoreSource } from "./grade.js";

const DEMO = window.AISAH_DEMO;
const GRADE_LABELS = {
  sahih: "Verified · Sahih",
  hasan: "Supported · Hasan",
  daif: "Weak · Da'if",
  silent: "Unverifiable · Silent",
};

const answerEl = document.getElementById("answer");
const sourcesEl = document.getElementById("sources");
const resultsEl = document.getElementById("results");
const summaryEl = document.getElementById("summary");
const modeNote = document.getElementById("mode-note");

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function safeLink(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const a = document.createElement("a");
    a.href = u.toString();
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = u.hostname + (u.pathname === "/" ? "" : u.pathname);
    a.title = u.toString();
    return a;
  } catch {
    return null;
  }
}

function citationsFor(sentence, urlList) {
  const urls = [];
  const markers = sentence.match(/\[(\d+)\]/g) || [];
  markers.forEach((m) => {
    const n = Number(m.slice(1, -1));
    const url = urlList[n - 1] || DEMO.citationMap[n];
    if (url) urls.push(url);
  });
  return [...new Set(urls)];
}

function gradeAll() {
  const answer = answerEl.value.trim();
  const urlList = sourcesEl.value.split("\n").map((s) => s.trim()).filter(Boolean);
  const sentences = window.AISahClaims.splitSentences(answer);
  const claims = [];
  sentences.forEach((s) => {
    if (claims.length >= 12) return;
    if (!window.AISahClaims.looksLikeClaim(s.replace(/\[\d+\]/g, ""))) return;
    claims.push({ text: s.replace(/\s*\[\d+\]/g, "").trim(), citedUrls: citationsFor(s, urlList) });
  });

  resultsEl.replaceChildren();
  summaryEl.replaceChildren();
  if (claims.length === 0) {
    resultsEl.appendChild(el("p", "note", "No checkable claims found. Paste a fuller answer, ideally with numbered citations like [1]."));
    modeNote.textContent = "";
    return;
  }

  const counts = { sahih: 0, hasan: 0, daif: 0, silent: 0 };
  claims.forEach((claim) => {
    const scored = claim.citedUrls.map((url) => {
      const fixture = DEMO.sources[url];
      if (fixture) {
        const s = scoreSource(claim.text, { url, status: fixture.status, text: fixture.text });
        return { ...s, textLength: fixture.text.length };
      }
      // Unknown URL in demo mode: honest Unverifiable, never a fake fetch.
      return { url, status: "blocked", primary: false, coverage: 0, spanWords: 0, numbersMatched: 0, numbersTotal: 0, excerpt: null, textLength: 0, error: "demo mode: live fetching happens in the extension" };
    });
    const graded = gradeClaim(claim, scored);
    counts[graded.grade]++;

    const card = el("article", "claim");
    card.appendChild(el("span", "chip " + graded.grade, GRADE_LABELS[graded.grade]));
    card.appendChild(el("div", "text", claim.text));
    card.appendChild(el("div", "reason", graded.reason));
    if (scored.length) {
      const details = el("details", "chain");
      details.appendChild(el("summary", null, "Chain of evidence (" + scored.length + ")"));
      scored.forEach((s) => {
        const box = el("div", "source");
        const link = safeLink(s.url);
        if (link) box.appendChild(link); else box.appendChild(el("span", null, s.url));
        const meta = [
          "status: " + s.status,
          s.status === "live" ? "term coverage " + Math.round(s.coverage * 100) + "%" : null,
          s.status === "live" ? "longest match " + s.spanWords + " words" : null,
          s.numbersTotal ? "figures " + s.numbersMatched + "/" + s.numbersTotal : null,
          s.denial ? "denial markers found" : null,
          s.qualified ? "qualified support" : null,
          s.primary ? "primary source" : null,
          s.error || null,
        ].filter(Boolean).join(" · ");
        box.appendChild(el("div", "meta", meta));
        if (s.excerpt) box.appendChild(el("blockquote", null, s.excerpt));
        details.appendChild(box);
      });
      card.appendChild(details);
    } else {
      card.appendChild(el("div", "reason", "Chain: no sources cited."));
    }
    resultsEl.appendChild(card);
  });

  ["sahih", "hasan", "daif", "silent"].forEach((g) => {
    const c = el("div", "count");
    c.appendChild(el("b", null, String(counts[g])));
    c.appendChild(el("span", null, GRADE_LABELS[g].split(" · ")[0]));
    summaryEl.appendChild(c);
  });

  modeNote.textContent = "Demo mode: graded in your browser against bundled sample sources with the same code the Worker runs. Install the extension to grade live pages.";
}

function loadSample() {
  answerEl.value = DEMO.sampleAnswer;
  sourcesEl.value = "";
  gradeAll();
}

document.getElementById("grade-btn").addEventListener("click", gradeAll);
document.getElementById("sample-btn").addEventListener("click", loadSample);
loadSample();
