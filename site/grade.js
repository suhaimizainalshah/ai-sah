// AI Sah — deterministic claim grading.
//
// Pure functions only: no fetch, no storage, no randomness. The Worker
// (index.js) fetches sources through fetch-source.js and hands the extracted
// text to gradeClaim() here. The site demo imports the same file, so the
// grades a visitor sees in the demo are computed by the same code the
// extension uses.
//
// Grades (English first, Arabic method terms second):
//   sahih  — Verified:   live source directly supports the claim.
//   hasan  — Supported:  live source is relevant, support partial/indirect.
//   daif   — Weak:       no working source, or source does not support it.
//   silent — Unverifiable: cannot check; the tool says so instead of guessing.
//
// Thresholds are documented constants, tuned for v0.1 and covered by tests.

export const THRESHOLDS = {
  // Longest shared word-run (claim vs source) that counts as direct support.
  directSpanWords: 5,
  // Key-term coverage at or above this, with all claim numbers matched,
  // counts as direct support even without a long shared span.
  directCoverage: 0.75,
  // Coverage at or above this (but below direct) counts as partial support.
  partialCoverage: 0.4,
  // A fetched page shorter than this is treated as blocked/empty, not as
  // evidence against the claim.
  minSourceChars: 200,
};

const STOPWORDS = new Set(
  ("a an the and or but if then else of at by for with about into through after over " +
    "between out against during without before under around among is are was were be been " +
    "being have has had do does did will would shall should can could may might must " +
    "it its this that these those i you he she we they them his her their our your my me " +
    "him us as to from in on not no yes so than too very just also more most other some " +
    "such only own same s t don should now").split(" ")
);

// Words that mark a sentence as opinion or advice rather than a checkable
// factual claim. Conservative on purpose: when in doubt, the claim is graded.
const OPINION_MARKERS = [
  "i think", "i believe", "in my opinion", "you should", "we should",
  "best way", "great way", "consider ", "try to", "make sure", "remember to",
];

// Domains treated as primary/authoritative for regulatory and official
// claims. A Sahih grade on a regulatory claim needs one of these, or a
// direct span match on any live source.
const PRIMARY_SUFFIXES = [
  ".gov", ".gov.uk", ".gov.sg", ".gov.my", ".gov.id", ".gov.au", ".gov.nz",
  ".europa.eu", ".int", ".mil",
];
const PRIMARY_HOSTS = new Set([
  "eur-lex.europa.eu", "digital-strategy.ec.europa.eu", "www.imda.gov.sg",
  "www.pdpc.gov.sg", "www.mcmc.gov.my", "asean.org", "www.asean.org",
  "www.who.int", "www.un.org", "www.oecd.org", "www.worldbank.org",
]);

export function normaliseText(s) {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^a-z0-9%. ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function keyTerms(claimText) {
  const words = normaliseText(claimText).split(" ").filter(Boolean);
  const terms = [];
  for (const w of words) {
    const bare = w.replace(/%$/, "");
    if (bare.length < 3) continue;
    if (STOPWORDS.has(bare)) continue;
    if (/^\d+$/.test(bare)) continue; // numbers handled separately
    terms.push(bare);
  }
  return [...new Set(terms)];
}

export function extractNumbers(text) {
  const found = normaliseText(text).match(/\d[\d,]*(?:\.\d+)?%?/g) ?? [];
  return [...new Set(found.map((n) => n.replace(/,/g, "").replace(/%$/, "")))];
}

// Longest run of consecutive claim words that appears verbatim in the source.
export function longestSpanWords(claimText, sourceText) {
  const claim = normaliseText(claimText).split(" ").filter(Boolean);
  const source = " " + normaliseText(sourceText) + " ";
  let best = 0;
  for (let i = 0; i < claim.length; i++) {
    let run = "";
    for (let j = i; j < claim.length; j++) {
      run = run ? run + " " + claim[j] : claim[j];
      if (source.includes(" " + run + " ")) {
        if (j - i + 1 > best) best = j - i + 1;
      } else if (j - i + 1 > best + 2) {
        break; // longer runs from i cannot recover once well past best
      }
    }
  }
  return best;
}

export function isPrimarySource(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (PRIMARY_HOSTS.has(host)) return true;
    return PRIMARY_SUFFIXES.some((s) => host.endsWith(s));
  } catch {
    return false;
  }
}

export function looksCheckable(claimText) {
  const t = " " + normaliseText(claimText) + " ";
  if (OPINION_MARKERS.some((m) => t.includes(m))) return false;
  // A checkable claim usually carries a number, a date, or several
  // content words. Very short fragments are not graded as claims.
  return keyTerms(claimText).length >= 3;
}

export function isRegulatoryClaim(claimText) {
  const t = normaliseText(claimText);
  return /\b(act|law|regulation|directive|article \d+|must|required|prohibited|deadline|takes effect|in force|fine|penalty|compliance)\b/.test(t);
}

// Score one fetched source against one claim.
// source: { url, status: 'live'|'dead'|'blocked'|'error', text?: string }
export function scoreSource(claimText, source) {
  const base = {
    url: source.url,
    status: source.status,
    primary: isPrimarySource(source.url),
    coverage: 0,
    spanWords: 0,
    numbersMatched: 0,
    numbersTotal: 0,
    excerpt: null,
  };
  if (source.status !== "live" || !source.text) return base;
  const text = source.text;
  const terms = keyTerms(claimText);
  const normSource = normaliseText(text);
  const present = terms.filter((t) => normSource.includes(t));
  base.coverage = terms.length ? present.length / terms.length : 0;
  base.spanWords = longestSpanWords(claimText, text);
  const nums = extractNumbers(claimText);
  const srcNums = new Set(extractNumbers(text));
  base.numbersTotal = nums.length;
  base.numbersMatched = nums.filter((n) => srcNums.has(n)).length;
  base.excerpt = findExcerpt(claimText, text);
  return base;
}

// Short excerpt around the best-matching claim term, for display only.
// Callers MUST escape this before rendering (see SECURITY.md).
export function findExcerpt(claimText, sourceText, windowChars = 220) {
  const terms = keyTerms(claimText);
  const lower = sourceText.toLowerCase();
  let bestIdx = -1;
  for (const t of terms) {
    const i = lower.indexOf(t);
    if (i >= 0 && (bestIdx < 0 || i < bestIdx)) bestIdx = i;
  }
  if (bestIdx < 0) return null;
  const start = Math.max(0, bestIdx - 60);
  const slice = sourceText.slice(start, start + windowChars).replace(/\s+/g, " ").trim();
  return (start > 0 ? "…" : "") + slice + "…";
}

// Grade one claim from its scored sources.
// claim: { text, citedUrls: string[] }
// sources: scored source objects from scoreSource(), one per cited URL
//          (plus any the caller found; v0.1 grades cited sources only).
export function gradeClaim(claim, sources) {
  const text = String(claim?.text ?? "");
  const chain = sources.map((s) => ({ ...s }));

  if (!looksCheckable(text)) {
    return {
      grade: "silent",
      label: "Unverifiable",
      reason: "Not checkable as stated: this reads as opinion or advice, not a factual claim.",
      chain,
    };
  }

  const cited = Array.isArray(claim?.citedUrls) ? claim.citedUrls : [];
  if (cited.length === 0) {
    return {
      grade: "daif",
      label: "Weak",
      reason: "No source cited. An uncited assertion has no chain to check.",
      chain,
    };
  }

  const live = chain.filter((s) => s.status === "live");
  const blocked = chain.filter((s) => s.status === "blocked");
  const dead = chain.filter((s) => s.status === "dead");

  if (live.length === 0) {
    if (blocked.length > 0 && dead.length === 0) {
      return {
        grade: "silent",
        label: "Unverifiable",
        reason: "Every cited source blocked the check (paywall or bot protection). AI Sah does not guess.",
        chain,
      };
    }
    return {
      grade: "daif",
      label: "Weak",
      reason: "No cited source could be opened: the chain is broken at the first link.",
      chain,
    };
  }

  const usable = live.filter((s) => (s.textLength ?? 0) >= THRESHOLDS.minSourceChars || s.coverage > 0);
  if (usable.length === 0) {
    return {
      grade: "silent",
      label: "Unverifiable",
      reason: "Cited sources opened but returned too little readable text to check against.",
      chain,
    };
  }

  const regulatory = isRegulatoryClaim(text);
  const numbersOk = (s) => s.numbersTotal === 0 || s.numbersMatched === s.numbersTotal;

  const direct = usable.filter(
    (s) =>
      numbersOk(s) &&
      (s.spanWords >= THRESHOLDS.directSpanWords ||
        s.coverage >= THRESHOLDS.directCoverage)
  );
  const directPrimary = direct.filter((s) => s.primary);

  if (direct.length > 0 && (!regulatory || directPrimary.length > 0 || direct.some((s) => s.spanWords >= THRESHOLDS.directSpanWords))) {
    const s = directPrimary[0] ?? direct[0];
    return {
      grade: "sahih",
      label: "Verified",
      reason: s.spanWords >= THRESHOLDS.directSpanWords
        ? `Source states this directly (${s.spanWords}-word match)${s.primary ? " and is a primary source" : ""}.`
        : `Source covers ${(s.coverage * 100).toFixed(0)}% of the claim's key terms with all figures matched${s.primary ? ", from a primary source" : ""}.`,
      chain,
    };
  }

  const partial = usable.filter(
    (s) => s.coverage >= THRESHOLDS.partialCoverage || (s.numbersTotal > 0 && s.numbersMatched > 0 && s.coverage >= 0.25)
  );
  if (partial.length > 0 || direct.length > 0) {
    const s = (direct[0] ?? partial[0]);
    const why = regulatory && direct.length > 0 && directPrimary.length === 0
      ? "Support found, but a regulatory claim needs a primary source for Verified."
      : !numbersOk(s)
        ? `Source is relevant but ${s.numbersTotal - s.numbersMatched} figure(s) in the claim were not found in it.`
        : `Source is relevant (${(s.coverage * 100).toFixed(0)}% term coverage) but does not state the claim directly.`;
    return { grade: "hasan", label: "Supported", reason: why, chain };
  }

  return {
    grade: "daif",
    label: "Weak",
    reason: "Cited source opened but does not contain this claim.",
    chain,
  };
}

export const GRADE_META = {
  sahih: { label: "Verified", arabic: "Sahih", blurb: "Live source directly supports the claim." },
  hasan: { label: "Supported", arabic: "Hasan", blurb: "Relevant source, partial or indirect support." },
  daif: { label: "Weak", arabic: "Da'if", blurb: "No working source, or the source does not support it." },
  silent: { label: "Unverifiable", arabic: "Silent", blurb: "Cannot check. AI Sah says so rather than guessing." },
};
