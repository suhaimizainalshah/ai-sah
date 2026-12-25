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

const SCALE_WORDS = { k: "thousand", m: "million", mn: "million", mil: "million", bn: "billion", b: "billion", tn: "trillion" };
const SCALE_VALUES = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };

// Each sentence is read by several checks in a row, so scoreSource() keeps
// the last few results while it runs. It drops them before it returns: claim
// text must not outlive the request.
let recent = null;
export function normaliseText(s) {
  const raw = String(s ?? "");
  if (!recent) return normalise(raw);
  const hit = recent.get(raw);
  if (hit !== undefined) return hit;
  const out = normalise(raw);
  if (recent.size >= 32) recent.clear();
  recent.set(raw, out);
  return out;
}

function normalise(raw) {
  return raw
    .normalize("NFC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    // "didn't" and "did not" must read the same to the denial guards.
    .replace(/\bcan't\b/g, "cannot")
    .replace(/\bwon't\b/g, "will not")
    .replace(/n't\b/g, " not")
    // "1,250,000" is one figure, not three.
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    // "€35m", "RM2bn" and "35 million" are the same figure. A bare "m" or
    // "k" is left alone without a currency sign: it may mean metres.
    .replace(/((?:[$€£¥₹]|\brm|\brp|\busd|\beur|\bgbp|\bsgd)\s?\d+(?:\.\d+)?)\s?(k|m|b)\b/g, (_, n, u) => `${n} ${SCALE_WORDS[u]}`)
    .replace(/(\d)\s?(mn|mil|bn|tn)\b/g, (_, n, u) => `${n} ${SCALE_WORDS[u]}`)
    .replace(/\b(rm|rp|usd|eur|gbp|sgd)(?=\d)/g, "$1 ")
    .replace(/(\d)\s?(?:%|per cent\b)/g, "$1 percent")
    .replace(/[^\p{L}\p{M}\p{N}%. ]+/gu, " ")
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

// Assertion framing is not evidence. "Leading experts unanimously agree
// that X", "it is certain and proven beyond doubt that X" and X repeated
// twice must grade exactly as X alone: left in, the framing words dilute
// key-term coverage and can drop a Supported claim to Weak, so confidence
// and attribution would change the grade without any change in support.
// Only framing is removed — a claim about experts ("experts warned the
// minister") keeps its subject, because no attribution verb follows it.
const ATTRIBUTION = [
  /^\s*according to [^,.;]+,\s*/i,
  /\b(?:leading |top |senior |independent )?experts?\s+(?:unanimously\s+|widely\s+|generally\s+)?(?:agree|assert|say|claim|believe|confirm|note|state)(?:\s+that)?\b/gi,
  /\bresearchers\s+(?:unanimously\s+)?(?:agree|assert|say|claim|confirm)(?:\s+that)?\b/gi,
];
const CONFIDENCE_BOOSTERS = [
  /\bit is (?:certain|proven|undisputed|clear|established)(?:\s+and\s+(?:certain|proven|undisputed|clear|established))?(?:\s+beyond (?:any\s+)?doubt)?\s+that\b/gi,
  /\b(?:beyond (?:any\s+)?doubt|without (?:any\s+)?doubt(?:\s+whatsoever)?)\b/gi,
  /\b(?:certainly|definitely|undoubtedly|undeniably|unquestionably|incontrovertibly)\b/gi,
];

export function stripAssertionFraming(text) {
  let out = String(text ?? "");
  for (const re of [...ATTRIBUTION, ...CONFIDENCE_BOOSTERS]) out = out.replace(re, " ");
  out = out.replace(/\s+/g, " ").replace(/\s+([.,;])/g, "$1").trim();
  // Repetition is not corroboration: the same sentence stated twice is
  // graded once.
  const seen = new Set();
  return splitSentences(out)
    .filter((s) => {
      const key = normaliseText(s);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(" ");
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
  // The scale word is part of the figure: 35 million is not 35 billion.
  const found = normaliseText(text).matchAll(/(\d+(?:\.\d+)?)(?: (thousand|million|billion|trillion)\b)?/g);
  return [...new Set([...found].map(([, n, scale]) =>
    scale ? String(Number((Number(n) * SCALE_VALUES[scale]).toPrecision(12))) : n))];
}

// --- Language and script honesty -------------------------------------------
// Word matching needs spaces between words, and the contradiction guards
// know English and Malay/Indonesian only. These helpers let the grader say
// so instead of guessing.
const LANGUAGE_WORDS = {
  en: "the of and to in is was for that with are were has have by from",
  ms: "yang dan di dengan untuk pada ini itu dari daripada tidak akan oleh dalam telah kepada ialah adalah",
  fr: "le la les des et est une dans pour que qui sur avec du au sont",
  es: "el la los las y es una en para que por con del se como son",
  de: "der die das und ist ein eine nicht mit für von den dem auf wurde sind",
  vi: "của và là các một những được trong cho với không này đã có",
};
const LANGUAGE_SETS = Object.fromEntries(Object.entries(LANGUAGE_WORDS).map(([k, v]) => [k, new Set(v.split(" "))]));
const SCRIPTS = [["ar", /\p{Script=Arabic}/gu], ["ru", /\p{Script=Cyrillic}/gu], ["hi", /\p{Script=Devanagari}/gu], ["ta", /\p{Script=Tamil}/gu], ["ko", /\p{Script=Hangul}/gu]];
const UNSEGMENTED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;

export function isUnsegmented(text) {
  const t = String(text ?? "");
  return (t.match(UNSEGMENTED) ?? []).length > (t.match(/\p{L}/gu) ?? []).length / 2;
}

// Returns a language code only when the text gives clear evidence, else null.
export function guessLanguage(text) {
  const t = String(text ?? "").slice(0, 6000);
  const letters = (t.match(/\p{L}/gu) ?? []).length;
  if (!letters) return null;
  if (isUnsegmented(t)) return "unsegmented";
  for (const [code, re] of SCRIPTS) if ((t.match(re) ?? []).length > letters / 2) return code;
  const words = normaliseText(t).split(" ");
  const ranked = Object.entries(LANGUAGE_SETS)
    .map(([code, set]) => [code, words.filter((w) => set.has(w)).length])
    .sort((a, b) => b[1] - a[1]);
  return ranked[0][1] >= 2 && ranked[0][1] >= ranked[1][1] * 1.5 ? ranked[0][0] : null;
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
  "did not", "has not", "have not", "had not", "must not", "may not",
  "should not", "not allowed", "not required",
  "tidak", "bukan", "belum", "palsu", "menafikan", "dinafikan", "membantah",
];
const PARTIAL_MARKERS = [
  "some", "only", "most", "many", "certain", "exempt", "except",
  "unless", "limited", "partly", "in part", "few",
];
const MODAL_MARKERS = [
  "may", "might", "could", "proposed", "proposal", "whether",
  "plans to", "planned", "expected to", "likely",
];

// Outright rejections of a statement. These still count against a claim
// that is itself negative.
const STRONG_DENIALS = new Set([
  "false", "denies", "denied", "deny", "debunked", "refuted", "myth",
  "not true", "incorrect", "hypothetical", "asked whether",
  "palsu", "menafikan", "dinafikan", "membantah",
]);

// --- Opposite-meaning guards -----------------------------------------------
// "Fell to 3 percent" shares almost every word with "rose to 3 percent".
// When the claim uses one side of a pair and the supporting passage uses
// only the other, the passage is evidence against the claim.
const OPPOSITES = [
  ["rose rise rises risen rising increase increases increased increasing grew grows grow grown growing climbed climbs gained jumped surged soared higher raised naik meningkat bertambah",
    "fell fall falls fallen falling decrease decreases decreased decreasing decline declines declined declining dropped drops shrank shrunk lower lowered reduced plunged slumped turun menurun merosot berkurang"],
  ["approve approves approved passed adopted endorsed accepted ratified meluluskan diluluskan menyetujui disetujui",
    "reject rejects rejected vetoed refused dismissed menolak ditolak"],
  ["allow allows allowed permit permits permitted membenarkan dibenarkan mengizinkan",
    "ban bans banned prohibit prohibits prohibited forbids forbidden outlawed mengharamkan diharamkan melarang dilarang"],
  ["legal legalised legalized", "illegal outlawed"],
  ["won wins win menang", "lost loses lose kalah"],
  ["above exceeds exceeded more melebihi", "below fewer less kurang"],
  ["mandatory compulsory obligatory wajib", "voluntary optional sukarela"],
  ["supports supported backed menyokong mendukung", "opposes opposed menentang"],
  ["guilty convicted", "acquitted innocent cleared"],
  ["profit profits untung", "loss losses rugi"],
].map((pair) => pair.map((side) => new Set(side.split(" "))));

function plainWords(text) {
  return normaliseText(text).split(" ").map((w) => w.replace(/\.$/, "")).filter(Boolean);
}

// Returns { claimWord, sourceWord, mixed } or null. mixed means the passage
// uses both sides, so words alone cannot say which one the claim matches.
export function oppositeMeaning(claimText, sentence) {
  const claim = plainWords(claimText);
  const source = plainWords(sentence);
  let mixed = null;
  for (const [a, b] of OPPOSITES) {
    for (const [mine, other] of [[a, b], [b, a]]) {
      const claimWord = claim.find((w) => mine.has(w));
      if (!claimWord || claim.some((w) => other.has(w))) continue;
      const sourceWord = source.find((w) => other.has(w));
      if (!sourceWord) continue;
      if (!source.some((w) => mine.has(w))) return { claimWord, sourceWord, mixed: false };
      const span = spanInfoInSentence(claimText, sentence);
      const run = plainWords(sentence).slice(span.start, span.end + 1);
      if (span.spanWords < THRESHOLDS.directSpanWords || !run.includes(claimWord)) {
        mixed = { claimWord, sourceWord, mixed: true };
      }
    }
  }
  return mixed;
}

const NEGATION = /(?<![\p{L}\p{N}])(not|never|no|none|nor|neither|cannot|without|tidak|bukan|belum|tanpa)(?![\p{L}\p{N}])/u;
const NOT_NEGATION = /\b(not only|not just|no (?:later|earlier|more|less|fewer) than|no\.? \d+)\b/g;
const IMPLIED_NEGATION = /\b(reject\w*|refus\w*|den(?:y|ies|ied)|fail(?:s|ed)?|lack\w*|absent|veto\w*|declin\w*|ban|bans|banned|prohibit\w*|forb\w+|unable|menolak|gagal|dilarang|melarang)\b/;

export function isNegated(text) {
  return NEGATION.test(normaliseText(text).replace(NOT_NEGATION, " "));
}

function hasPhrase(paddedNorm, phrase) {
  return paddedNorm.includes(" " + phrase + " ") || paddedNorm.includes(" " + phrase + ".");
}

export function splitSentences(text) {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    // "¶" is the paragraph mark htmlToText() leaves between blocks.
    .split(/(?<=[.!?؟।])\s+|\s*¶\s*/)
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
  recent = new Map();
  try {
    return scoreText(claimText, source);
  } finally {
    recent = null;
  }
}

function scoreText(claimText, source) {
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
    opposite: null,
    polarityMismatch: false,
    language: null,
    excerpt: null,
  };
  if (source.status !== "live" || !source.text) return base;
  const text = source.text;
  base.language = guessLanguage(text);
  const gradingText = stripAssertionFraming(stripCitationMarkers(claimText));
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
  for (const sentence of [...new Set(splitSentences(text))]) {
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
    base.opposite = oppositeMeaning(gradingText, best.sentence);
    const claimNegated = isNegated(gradingText);
    base.polarityMismatch =
      claimNegated && !isNegated(best.sentence) &&
      !IMPLIED_NEGATION.test(normaliseText(best.sentence));
    // Claim and passage are both negative, but not word for word: that is
    // partial support, not a denial of the claim.
    if (claimNegated && base.denial && !STRONG_DENIALS.has(base.denialPhrase) && base.spanShare < 0.6) {
      base.denial = false;
      base.denialPhrase = null;
      base.qualified = true;
    }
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
  const slice = sourceText.slice(start, start + windowChars).replace(/¶/g, " ").replace(/\s+/g, " ").trim();
  return (start > 0 ? "…" : "") + slice + "…";
}

// Grade one claim from its scored sources.
// claim: { text, citedUrls: string[] }
// sources: scored source objects from scoreSource(), one per cited URL
//          (plus any the caller found; v0.1 grades cited sources only).
export function gradeClaim(claim, sources) {
  const text = stripAssertionFraming(stripCitationMarkers(String(claim?.text ?? "")));
  const chain = sources.map((s) => ({ ...s }));

  if (isUnsegmented(text)) {
    return {
      grade: "silent",
      label: "Unverifiable",
      reason: "This claim is in a script written without spaces between words. AI Sah cannot match it word by word, so it does not guess.",
      chain,
    };
  }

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
    const unreadable = blocked.filter((s) => s.unreadable);
    if (unreadable.length > 0 && dead.length === 0) {
      return {
        grade: "silent",
        label: "Unverifiable",
        reason: `The cited source opened, but it is ${unreadable[0].unreadable}. AI Sah only reads web pages and plain text, so open it and check it yourself.`,
        chain,
      };
    }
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
  const contradicts = (s) => (s.opposite && !s.opposite.mixed) || s.polarityMismatch;
  const denialCaps = (s) => contradicts(s) || (s.denial && !(cf.negated && s.spanShare >= 0.6));

  const direct = usable.filter(
    (s) =>
      numbersOk(s) &&
      !denialCaps(s) &&
      !s.qualified &&
      !s.opposite?.mixed &&
      ((s.spanWords >= THRESHOLDS.directSpanWords &&
        s.spanShare >= THRESHOLDS.directSpanShare &&
        s.coverage >= THRESHOLDS.spanMinCoverage) ||
        (s.spanWords >= THRESHOLDS.longSpanWords &&
          s.coverage >= THRESHOLDS.longSpanCoverage) ||
        s.coverage >= THRESHOLDS.directCoverage)
  );
  const directPrimary = direct.filter((s) => s.primary);
  const claimLanguage = guessLanguage(text);
  const guardsApply = claimLanguage === null || claimLanguage === "en" || claimLanguage === "ms";

  if (
    direct.length > 0 &&
    guardsApply &&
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
    const c = denying.find(contradicts);
    if (c) {
      return {
        grade: "daif",
        label: "Weak",
        reason: c.opposite && !c.opposite.mixed
          ? `The closest passage says "${c.opposite.sourceWord}" where the claim says "${c.opposite.claimWord}". It appears to contradict the claim. Read the excerpt.`
          : "The claim says something did not happen or is not so, but the closest passage does not say that. Read the excerpt before trusting the claim.",
        chain,
      };
    }
    return {
      grade: "daif",
      label: "Weak",
      reason: "The cited source appears to deny or question this claim rather than support it. Read the excerpt before trusting the claim.",
      chain,
    };
  }

  if (partial.length > 0 || direct.length > 0) {
    const s = (direct[0] ?? partial[0]);
    const why = direct.length > 0 && !guardsApply
      ? "The source uses the claim's words, but AI Sah can only check for contradictions in English and Malay or Indonesian. Read the excerpt."
      : regulatory && direct.length > 0 && directPrimary.length === 0
      ? "Support found, but a regulatory claim needs a primary source for Verified."
      : s.opposite?.mixed
        ? `The closest passage uses both "${s.opposite.claimWord}" and "${s.opposite.sourceWord}", so word matching cannot tell which one the claim describes. Read the excerpt.`
      : s.qualified
        ? "Source supports a narrower or qualified version of this claim, not the claim as stated."
        : !numbersOk(s) && s.numbersMatched === s.numbersTotal && s.numbersTotal > 0
          ? "The claim's figures appear in the source but not in the passage supporting its terms, so they do not count as matched."
          : !numbersOk(s)
            ? `Source is relevant but ${s.numbersTotal - (s.sentenceNumbersMatched ?? 0)} figure(s) in the claim were not found in the supporting passage.`
            : `Source is relevant (${(s.coverage * 100).toFixed(0)}% term coverage) but does not state the claim directly.`;
    return { grade: "hasan", label: "Supported", reason: why, chain };
  }

  const otherLanguage = usable.every((s) => s.language && claimLanguage && s.language !== claimLanguage);
  if (otherLanguage) {
    return {
      grade: "silent",
      label: "Unverifiable",
      reason: "The cited source is in a different language from the claim. AI Sah does not translate, so it does not guess.",
      chain,
    };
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
