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
  // A verbatim run only counts as direct support when it also covers at
  // least this share of the claim's words. A five-word run inside a long
  // claim is a phrase match, not the claim stated directly.
  directSpanShare: 0.5,
  // …and the claim's key terms must be broadly present (word-boundary
  // matching, not substrings) for the span path to count.
  spanMinCoverage: 0.6,
  // A long verbatim run (a full proposition stated directly) counts as
  // direct support with strong term coverage even when the claim adds a
  // trailing clause that dilutes the span share below directSpanShare.
  longSpanWords: 8,
  longSpanCoverage: 0.65,
  // Key-term coverage at or above this, with all claim numbers matched in
  // the supporting passage, counts as direct support even without a long
  // shared span.
  directCoverage: 0.75,
  // A regulatory claim may reach Verified on a secondary source only when
  // the source reproduces at least this share of the claim verbatim
  // (a near-full quotation of the rule), never on a short phrase match.
  verbatimSpanShare: 0.8,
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

// Citation markers ("[1]", "[12]") are pointers to the reference list,
// not claim content. Left in, "[2]" counts as the figure 2 and can
// manufacture figure matches. Grading always runs on marker-free text;
// the original claim text is kept for display by the caller.
export function stripCitationMarkers(text) {
  return String(text ?? "").replace(/\[\d+\]/g, " ").replace(/\s+/g, " ").trim();
}

export function keyTerms(claimText) {
  const words = normaliseText(claimText).split(" ").filter(Boolean);
  const terms = [];
  for (const w of words) {
    const bare = w.replace(/%$/, "").replace(/\.$/, "");
    // Two-letter terms count ("ai", "eu", "uk"): they carry topic signal
    // that coverage would otherwise miss. Single letters do not.
    if (bare.length < 2) continue;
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

// --- Word-boundary term matching -------------------------------------------
// Coverage must count whole words, never substrings: "act" inside "action"
// or "ban" inside "banking" is not evidence. A light stem (trailing "s"
// stripped, long shared prefixes allowed) keeps plurals and derivations
// like "school/schools" and "register/registration" matching.
function stemLite(w) {
  return w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w;
}

function commonPrefixLen(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

export function termMatchesToken(term, token) {
  const t = stemLite(term);
  const k = stemLite(token);
  if (t === k) return true;
  return commonPrefixLen(t, k) >= 6;
}

export function tokenSet(text) {
  return new Set(
    normaliseText(text)
      .split(" ")
      .filter(Boolean)
      .map((w) => w.replace(/\.$/, ""))
  );
}

export function termPresent(term, tokens) {
  for (const k of tokens) if (termMatchesToken(term, k)) return true;
  return false;
}

// --- Sentence-level contradiction guards -----------------------------------
// A source can contain the claim's exact words while denying, questioning
// or narrowing it ("it is false that…", "asked whether…", "some, not
// all"). Word overlap alone would grade those Verified, which is the one
// failure this tool must not have. The guards below inspect the sentence
// that best matches the claim: strong denial markers cap the grade at
// Weak with the denial named; qualification markers cap it at Supported.
// They are deliberately conservative and lexical — they can under-score a
// paraphrased support, never upgrade a denial.
const DENIAL_PHRASES = [
  "false", "denies", "denied", "deny", "debunked", "refuted", "myth",
  "not true", "will not", "would not", "does not", "do not", "is not",
  "are not", "was not", "were not", "cannot", "never", "no longer",
  "postponed", "hypothetical", "asked whether", "no evidence",
  "not planned", "no plans", "incorrect", "no ban", "nothing takes effect",
];
const PARTIAL_MARKERS = [
  "some", "only", "most", "many", "certain", "exempt", "except",
  "unless", "limited", "partly", "in part", "few",
];
const MODAL_MARKERS = [
  "may", "might", "could", "proposed", "proposal", "whether",
  "plans to", "planned", "expected to", "likely",
];

function hasPhrase(paddedNorm, phrase) {
  return paddedNorm.includes(" " + phrase + " ") || paddedNorm.includes(" " + phrase + ".");
}

export function splitSentences(text) {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function sentenceFlags(sentence) {
  const padded = " " + normaliseText(sentence) + " ";
  const denialPhrase = DENIAL_PHRASES.find((p) => hasPhrase(padded, p)) ?? null;
  return {
    denial: denialPhrase !== null,
    denialPhrase,
    partial: PARTIAL_MARKERS.some((p) => hasPhrase(padded, p)),
    modal: MODAL_MARKERS.some((p) => hasPhrase(padded, p)),
  };
}

export function claimFlags(claimText) {
  const t = normaliseText(claimText);
  const padded = " " + t + " ";
  return {
    universal: /\b(all|every|always|never|none)\b/.test(t),
    negated: /\b(not|no|never|cannot|ban|bans|banned|prohibit|prohibits|prohibited|forbidden)\b/.test(t),
    assertive: !MODAL_MARKERS.some((p) => hasPhrase(padded, p)),
  };
}

// Longest verbatim run of claim words inside one sentence, with its word
// range in that sentence. The modal guard uses the range: a modal word
// ("may", "proposed") only qualifies the claim when it governs the
// matched proposition — inside or before the matched run. A distant
// "may" later in a long merged sentence does not narrow a directly
// stated claim.
export function spanInfoInSentence(claimText, sentence) {
  const claim = normaliseText(claimText).split(" ").filter(Boolean);
  const words = normaliseText(sentence).split(" ").filter(Boolean);
  let best = { spanWords: 0, start: -1, end: -1 };
  for (let i = 0; i < claim.length; i++) {
    const run = [];
    for (let j = i; j < claim.length; j++) {
      run.push(claim[j]);
      let found = false;
      for (let k = 0; k + run.length <= words.length; k++) {
        let ok = true;
        for (let m = 0; m < run.length; m++) {
          if (words[k + m] !== run[m]) { ok = false; break; }
        }
        if (ok) {
          found = true;
          if (run.length > best.spanWords) best = { spanWords: run.length, start: k, end: k + run.length - 1 };
          break;
        }
      }
      if (!found && run.length > best.spanWords + 2) break;
    }
  }
  return best;
}

export function modalIndexInSentence(sentence) {
  const words = normaliseText(sentence).split(" ").filter(Boolean);
  let idx = -1;
  for (const p of MODAL_MARKERS) {
    const pw = p.split(" ");
    for (let k = 0; k + pw.length <= words.length; k++) {
      if (pw.every((w, m) => words[k + m] === w)) {
        if (idx < 0 || k < idx) idx = k;
        break;
      }
    }
  }
  return idx;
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
    termsMatched: 0,
    spanWords: 0,
    spanShare: 0,
    numbersMatched: 0,
    numbersTotal: 0,
    sentenceNumbersMatched: 0,
    denial: false,
    denialPhrase: null,
    qualified: false,
    excerpt: null,
  };
  if (source.status !== "live" || !source.text) return base;
  const text = source.text;
  const gradingText = stripCitationMarkers(claimText);
  const terms = keyTerms(gradingText);
  const tokens = tokenSet(text);
  const present = terms.filter((t) => termPresent(t, tokens));
  base.termsMatched = present.length;
  base.coverage = terms.length ? present.length / terms.length : 0;
  base.spanWords = longestSpanWords(gradingText, text);
  const claimWords = normaliseText(gradingText).split(" ").filter(Boolean).length;
  base.spanShare = claimWords ? base.spanWords / claimWords : 0;
  const nums = extractNumbers(gradingText);
  const srcNums = new Set(extractNumbers(text));
  base.numbersTotal = nums.length;
  base.numbersMatched = nums.filter((n) => srcNums.has(n)).length;

  // Sentence-level evidence: the sentence that best matches the claim's
  // terms (then its figures, then its verbatim run) is the supporting
  // passage. Figures must appear in that passage to count toward
  // Verified — a matching number in a footer or an unrelated table is
  // not support. Denial/qualification markers are read from the best
  // sentence and from the sentence carrying the longest verbatim run.
  const cf = claimFlags(gradingText);
  let best = null;
  let spanBest = null;
  for (const sentence of splitSentences(text)) {
    const sTokens = tokenSet(sentence);
    const matched = terms.filter((t) => termPresent(t, sTokens)).length;
    const sNums = new Set(extractNumbers(sentence));
    const numsIn = nums.filter((n) => sNums.has(n)).length;
    const spanIn = longestSpanWords(gradingText, sentence);
    const cand = { sentence, matched, numsIn, spanIn };
    if (
      !best ||
      cand.matched > best.matched ||
      (cand.matched === best.matched && cand.numsIn > best.numsIn) ||
      (cand.matched === best.matched && cand.numsIn === best.numsIn && cand.spanIn > best.spanIn)
    ) {
      best = cand;
    }
    if (!spanBest || cand.spanIn > spanBest.spanIn) spanBest = cand;
  }
  if (best) {
    base.sentenceNumbersMatched = best.numsIn;
    const flagsBest = sentenceFlags(best.sentence);
    const flagsSpan = spanBest ? sentenceFlags(spanBest.sentence) : flagsBest;
    base.denial = flagsBest.denial || flagsSpan.denial;
    base.denialPhrase = flagsBest.denialPhrase ?? flagsSpan.denialPhrase;
    // Modal words cap only when they govern the matched proposition:
    // inside or before the verbatim run in the supporting sentence, or
    // when there is no direct run for them to sit outside of. A modal
    // word trailing far behind a directly stated claim (common in long
    // merged page sentences) does not narrow it.
    const spanInfo = spanInfoInSentence(gradingText, best.sentence);
    const modalIdx = modalIndexInSentence(best.sentence);
    const modalCaps =
      flagsBest.modal &&
      (spanInfo.spanWords < THRESHOLDS.directSpanWords ||
        (modalIdx >= 0 && modalIdx <= spanInfo.end));
    base.qualified =
      (cf.universal && flagsBest.partial) || (cf.assertive && modalCaps);
    if (best.matched > 0) {
      const s = best.sentence.replace(/\s+/g, " ").trim();
      base.excerpt = s.length > 220 ? s.slice(0, 220).trim() + "…" : s;
    }
  }
  if (!base.excerpt) base.excerpt = findExcerpt(claimText, text);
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
  const text = stripCitationMarkers(String(claim?.text ?? ""));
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
  const cf = claimFlags(text);
  // Figures count toward Verified only when they appear in the supporting
  // passage itself, not merely somewhere on the page.
  const numbersOk = (s) =>
    s.numbersTotal === 0 || (s.sentenceNumbersMatched ?? 0) === s.numbersTotal;
  // A denial marker does not cap a claim that is itself negated when the
  // source states that same negation near-verbatim ("must not" claims).
  const denialCaps = (s) => s.denial && !(cf.negated && s.spanShare >= 0.6);

  const direct = usable.filter(
    (s) =>
      numbersOk(s) &&
      !denialCaps(s) &&
      !s.qualified &&
      ((s.spanWords >= THRESHOLDS.directSpanWords &&
        s.spanShare >= THRESHOLDS.directSpanShare &&
        s.coverage >= THRESHOLDS.spanMinCoverage) ||
        (s.spanWords >= THRESHOLDS.longSpanWords &&
          s.coverage >= THRESHOLDS.longSpanCoverage) ||
        s.coverage >= THRESHOLDS.directCoverage)
  );
  const directPrimary = direct.filter((s) => s.primary);

  if (
    direct.length > 0 &&
    (!regulatory ||
      directPrimary.length > 0 ||
      direct.some((s) => s.spanShare >= THRESHOLDS.verbatimSpanShare))
  ) {
    const s = directPrimary[0] ?? direct[0];
    return {
      grade: "sahih",
      label: "Verified",
      reason: s.spanWords >= THRESHOLDS.directSpanWords
        ? `Source states this directly (${s.spanWords}-word match)${s.primary ? " and is a primary source" : ""}.`
        : `Source covers ${(s.coverage * 100).toFixed(0)}% of the claim's key terms with all figures matched in the supporting passage${s.primary ? ", from a primary source" : ""}.`,
      chain,
    };
  }

  // Partial support needs real term overlap. A matched figure plus one
  // generic term is not support; the figure path requires at least two
  // matched terms and a fifth of the claim's terms present.
  const partial = usable.filter(
    (s) =>
      s.coverage >= THRESHOLDS.partialCoverage ||
      (s.numbersMatched > 0 && s.coverage >= 0.2 && (s.termsMatched ?? 0) >= 2)
  );

  // Denial guard: a source that engages the claim's words in order to
  // deny or question it is evidence against the claim, never for it.
  // (If another cited source genuinely supports the claim, the mixed
  // chain falls through to Supported and both excerpts are shown.)
  const denying = usable.filter(
    (s) => denialCaps(s) && (s.coverage >= THRESHOLDS.partialCoverage || s.spanWords >= THRESHOLDS.directSpanWords)
  );
  if (denying.length > 0 && direct.length === 0 && !partial.some((s) => !denialCaps(s))) {
    return {
      grade: "daif",
      label: "Weak",
      reason: "The cited source appears to deny or question this claim rather than support it. Read the excerpt before trusting the claim.",
      chain,
    };
  }

  if (partial.length > 0 || direct.length > 0) {
    const s = (direct[0] ?? partial[0]);
    const why = regulatory && direct.length > 0 && directPrimary.length === 0
      ? "Support found, but a regulatory claim needs a primary source for Verified."
      : s.qualified
        ? "Source supports a narrower or qualified version of this claim, not the claim as stated."
        : !numbersOk(s) && s.numbersMatched === s.numbersTotal && s.numbersTotal > 0
          ? "The claim's figures appear in the source but not in the passage supporting its terms, so they do not count as matched."
          : !numbersOk(s)
            ? `Source is relevant but ${s.numbersTotal - (s.sentenceNumbersMatched ?? 0)} figure(s) in the claim were not found in the supporting passage.`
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
