// AI Sah — grading Worker.
//
// POST /grade   { claims: [{ text, citedUrls: [..] }, ..] }
//   -> { results: [{ claim, grade, label, reason, chain: [..] }], meta }
//
// GET  /health  -> { ok: true, service: "ai-sah", version }
//
// Privacy posture: stateless. Claim text is used for the checks in this
// request only; nothing is stored, and claim content is never logged.
// Optional AI-assist phrasing is OFF in v0.1 (see README): every reason
// string comes from the deterministic templates in grade.js.

import { gradeClaim, scoreSource, GRADE_META } from "./grade.js";
import { fetchSource } from "./fetch-source.js";

const VERSION = "0.1.5";
const MAX_CLAIMS = 12;
const MAX_CLAIM_CHARS = 1200;
const MAX_URLS_PER_CLAIM = 4;
const MAX_BODY_BYTES = 64 * 1024;

// Per-isolate token bucket. This is a courtesy limit; the hard limit is
// the Cloudflare WAF rate rule on the zone (see DEPLOY notes in README),
// same pattern as the Naik/Benar Tanya Workers.
const RATE = { capacity: 30, refillPerSec: 0.5 };
const buckets = new Map();

function rateLimited(ip) {
  const now = Date.now();
  let b = buckets.get(ip);
  if (!b) {
    b = { tokens: RATE.capacity, last: now };
    buckets.set(ip, b);
  }
  const refill = ((now - b.last) / 1000) * RATE.refillPerSec;
  b.tokens = Math.min(RATE.capacity, b.tokens + refill);
  b.last = now;
  if (b.tokens < 1) return true;
  b.tokens -= 1;
  if (buckets.size > 5000) buckets.clear(); // crude memory bound
  return false;
}

// CORS: the extension origin (chrome-extension://<id>) and the project
// site may call /grade. Everything else gets no CORS grant, which stops
// arbitrary websites from spending the Worker's fetch budget from a
// visitor's browser. Non-browser clients are unaffected by CORS and are
// bounded by the rate limit instead.
const ALLOWED_ORIGIN_PATTERNS = [
  /^chrome-extension:\/\/[a-z]{32}$/,
  /^moz-extension:\/\/[0-9a-f-]{36}$/,
  /^https:\/\/aibenar\.dev$/,
  /^https:\/\/suhaimizainalshah\.github\.io$/,
];

function corsHeaders(request) {
  const origin = request.headers.get("origin") || "";
  const allowed = ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(origin));
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };
  if (allowed) {
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-methods"] = "POST, GET, OPTIONS";
    headers["access-control-allow-headers"] = "content-type";
    headers["access-control-max-age"] = "86400";
    headers["vary"] = "origin";
  }
  return headers;
}

function json(request, status, body) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(request) });
}

function validatePayload(body) {
  if (!body || typeof body !== "object") return "body must be a JSON object";
  const claims = body.claims;
  if (!Array.isArray(claims) || claims.length === 0) return "claims must be a non-empty array";
  if (claims.length > MAX_CLAIMS) return `at most ${MAX_CLAIMS} claims per request`;
  for (const c of claims) {
    if (!c || typeof c.text !== "string" || c.text.trim().length === 0) {
      return "each claim needs a non-empty text string";
    }
    if (c.text.length > MAX_CLAIM_CHARS) return `claim text is capped at ${MAX_CLAIM_CHARS} characters`;
    const urls = c.citedUrls ?? [];
    if (!Array.isArray(urls)) return "citedUrls must be an array";
    if (urls.length > MAX_URLS_PER_CLAIM) return `at most ${MAX_URLS_PER_CLAIM} cited URLs per claim`;
    for (const u of urls) {
      if (typeof u !== "string" || u.length > 2048) return "citedUrls entries must be URL strings";
    }
  }
  return null;
}

async function handleGrade(request) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (rateLimited(ip)) {
    return json(request, 429, { error: "rate limited: slow down and retry shortly" });
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return json(request, 413, { error: "request body too large" });
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return json(request, 400, { error: "body must be valid JSON" });
  }
  const problem = validatePayload(body);
  if (problem) return json(request, 400, { error: problem });

  const results = [];
  for (const claim of body.claims) {
    const urls = [...new Set(claim.citedUrls ?? [])];
    const fetched = await Promise.all(urls.map((u) => fetchSource(u)));
    const scored = fetched.map((f) => {
      const s = scoreSource(claim.text, f);
      return { ...s, finalUrl: f.finalUrl, httpStatus: f.httpStatus, error: f.error, unreadable: f.unreadable, textLength: f.textLength };
    });
    const graded = gradeClaim({ text: claim.text, citedUrls: urls }, scored);
    results.push({
      claim: claim.text,
      grade: graded.grade,
      label: graded.label,
      arabic: GRADE_META[graded.grade].arabic,
      reason: graded.reason,
      chain: graded.chain.map((s) => ({
        url: s.url,
        finalUrl: s.finalUrl,
        status: s.status,
        httpStatus: s.httpStatus,
        primary: s.primary,
        coverage: Number(s.coverage.toFixed(3)),
        spanWords: s.spanWords,
        numbersMatched: s.numbersMatched,
        numbersTotal: s.numbersTotal,
        sentenceNumbersMatched: s.sentenceNumbersMatched ?? 0,
        denial: Boolean(s.denial),
        qualified: Boolean(s.qualified),
        opposite: s.opposite ?? null,
        polarityMismatch: Boolean(s.polarityMismatch),
        excerpt: s.excerpt,
        error: s.error,
      })),
    });
  }

  return json(request, 200, {
    results,
    meta: {
      service: "ai-sah",
      version: VERSION,
      gradedAt: new Date().toISOString(),
      storage: "none: claim text is checked in this request and discarded",
    },
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    if (url.pathname === "/health" && request.method === "GET") {
      return json(request, 200, { ok: true, service: "ai-sah", version: VERSION });
    }
    if (url.pathname === "/grade" && request.method === "POST") {
      return handleGrade(request);
    }
    if (url.pathname === "/" && request.method === "GET") {
      return json(request, 200, {
        service: "ai-sah",
        version: VERSION,
        tagline: "Every claim needs a chain.",
        endpoints: { health: "GET /health", grade: "POST /grade" },
        grades: GRADE_META,
      });
    }
    return json(request, 404, { error: "not found" });
  },
};
