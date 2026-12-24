// AI Sah — result rendering shared by popup and side panel.
// Security rule: claim text, excerpts and URLs are untrusted. Everything
// is built with createElement/textContent; innerHTML is never used with
// graded content, and links are only rendered for http/https URLs.
"use strict";

const GRADE_ORDER = ["sahih", "hasan", "daif", "silent"];
const GRADE_LABELS = {
  sahih: "Verified · Sahih",
  hasan: "Supported · Hasan",
  daif: "Weak · Da'if",
  silent: "Unverifiable · Silent",
};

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

function sourceMeta(s) {
  const bits = [];
  bits.push("status: " + s.status + (s.httpStatus ? " (" + s.httpStatus + ")" : ""));
  if (s.status === "live") {
    bits.push("term coverage " + Math.round((s.coverage || 0) * 100) + "%");
    bits.push("longest match " + (s.spanWords || 0) + " words");
    if (s.numbersTotal) bits.push("figures " + s.numbersMatched + "/" + s.numbersTotal);
    if (s.opposite) bits.push(`says "${s.opposite.sourceWord}", claim says "${s.opposite.claimWord}"`);
    if (s.polarityMismatch) bits.push("claim is negative, passage is not");
    if (s.denial) bits.push("denial markers found");
    if (s.qualified) bits.push("qualified support");
  }
  if (s.primary) bits.push("primary source");
  if (s.error) bits.push(s.error);
  return bits.join(" · ");
}

function renderSource(s) {
  const box = el("div", "source");
  const link = safeLink(s.finalUrl || s.url);
  if (link) box.appendChild(link);
  else box.appendChild(el("span", null, String(s.url || "")));
  box.appendChild(el("div", "meta", sourceMeta(s)));
  if (s.excerpt) box.appendChild(el("blockquote", null, s.excerpt));
  return box;
}

function renderClaim(r) {
  const card = el("article", "claim");
  card.appendChild(el("span", "chip " + r.grade, GRADE_LABELS[r.grade] || r.grade));
  card.appendChild(el("div", "text", r.claim));
  card.appendChild(el("div", "reason", r.reason));
  if (Array.isArray(r.chain) && r.chain.length) {
    const details = el("details", "chain");
    details.appendChild(el("summary", null, "Chain of evidence (" + r.chain.length + ")"));
    r.chain.forEach((s) => details.appendChild(renderSource(s)));
    card.appendChild(details);
  } else {
    card.appendChild(el("div", "reason", "Chain: no sources cited."));
  }
  return card;
}

function renderSummary(results) {
  const counts = { sahih: 0, hasan: 0, daif: 0, silent: 0 };
  results.forEach((r) => { if (r.grade in counts) counts[r.grade]++; });
  const box = el("div", "summary");
  GRADE_ORDER.forEach((g) => {
    const c = el("div", "count");
    c.appendChild(el("b", null, String(counts[g])));
    c.appendChild(el("span", null, GRADE_LABELS[g].split(" · ")[0]));
    box.appendChild(c);
  });
  return box;
}

// Plain-text report for the clipboard. Kept free of page markup.
function reportText(result) {
  const lines = ["AI Sah report", "Page: " + (result.pageTitle || "") + (result.pageUrl ? " " + result.pageUrl : ""), "Copied: " + new Date().toISOString().slice(0, 10), ""];
  (result.results || []).forEach((r, i) => {
    lines.push(`${i + 1}. ${GRADE_LABELS[r.grade] || r.grade}: ${r.claim}`, "   Why: " + r.reason);
    (r.chain || []).forEach((s) => {
      lines.push(`   Source: ${s.finalUrl || s.url} (${sourceMeta(s)})`);
      if (s.excerpt) lines.push("   Passage: " + s.excerpt);
    });
    lines.push("");
  });
  lines.push("A grade describes the cited passage, checked by word and figure matching. It is not proof that a claim is true.");
  return lines.join("\n");
}

function copyButton(result) {
  const btn = el("button", "ghost", "Copy report");
  btn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(reportText(result));
      btn.textContent = "Copied";
    } catch {
      btn.textContent = "Copy failed";
    }
    setTimeout(() => { btn.textContent = "Copy report"; }, 2000);
  });
  return btn;
}

function renderResults(container, result, onRetry) {
  container.replaceChildren();
  if (!result) {
    container.appendChild(el("p", "status", "Select text on a page, or grade the page's main answer. Every claim needs a chain."));
    return;
  }
  if (result.status === "grading") {
    container.appendChild(el("p", "status", "Grading claims… checking each cited source."));
    return;
  }
  if (result.status === "error") {
    container.appendChild(el("div", "error", result.error || "Something went wrong."));
    if (result.serviceDown) {
      container.appendChild(el("p", "status", "Grading needs the AI Sah Worker. If this is a local build, deploy the Worker first (README: Deploy the Worker), then retry."));
    }
    if (typeof onRetry === "function") {
      const retry = el("button", "ghost", "Retry grading");
      retry.addEventListener("click", onRetry);
      container.appendChild(retry);
    }
    return;
  }
  if (result.pageTitle) {
    container.appendChild(el("p", "status", "From: " + result.pageTitle));
  }
  if (result.panelError) {
    container.appendChild(el("p", "status", result.panelError));
  }
  container.appendChild(renderSummary(result.results || []));
  (result.results || []).forEach((r) => container.appendChild(renderClaim(r)));
  if ((result.results || []).length) container.appendChild(copyButton(result));
}
