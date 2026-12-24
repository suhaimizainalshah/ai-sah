// AI Sah — SSRF-guarded source fetching.
//
// The Worker fetches URLs that arrive inside user-supplied claims. Every
// fetch is treated as hostile input:
//   - http/https only; no credentials in URLs; default ports only
//   - IP-literal hosts in private/reserved ranges are refused outright
//   - localhost / *.local / cloud metadata hostnames refused
//   - redirects followed manually (max 3), each hop re-validated
//   - response body capped (streamed, hard byte limit), 6s timeout
//   - only text-like content types are read; body is reduced to plain text
//
// Note on DNS rebinding: Cloudflare Workers cannot pin DNS resolutions, so
// a public hostname that resolves to a private address is a residual risk
// of the platform. Workers run outside any private network and cannot
// reach link-local metadata services, which bounds the impact; see
// SECURITY.md for the full threat model.

const MAX_REDIRECTS = 3;
const MAX_BYTES = 512 * 1024; // 512 KB of HTML is plenty for a support check
const TIMEOUT_MS = 6000;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "instance-data",
]);

function ipv4ToInt(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

function isPrivateIpv4(ip) {
  const n = ipv4ToInt(ip);
  if (n === null) return false;
  const inRange = (base, bits) => {
    const b = ipv4ToInt(base);
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (n & mask) === (b & mask);
  };
  return (
    inRange("0.0.0.0", 8) ||
    inRange("10.0.0.0", 8) ||
    inRange("100.64.0.0", 10) ||
    inRange("127.0.0.0", 8) ||
    inRange("169.254.0.0", 16) ||
    inRange("172.16.0.0", 12) ||
    inRange("192.0.0.0", 24) ||
    inRange("192.0.2.0", 24) ||
    inRange("192.88.99.0", 24) ||
    inRange("192.168.0.0", 16) ||
    inRange("198.51.100.0", 24) ||
    inRange("198.18.0.0", 15) ||
    inRange("203.0.113.0", 24) ||
    inRange("224.0.0.0", 4) ||
    inRange("240.0.0.0", 4) ||
    n === 0xffffffff
  );
}

// Only global unicast addresses (2000::/3) are public web hosts. Everything
// outside it is refused, which covers loopback, link-local, unique-local
// and IPv4-mapped forms such as [::ffff:7f00:1]. Ranges inside it that wrap
// an IPv4 address or are reserved for documentation are refused too.
function isPrivateIpv6(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (!/^[23][0-9a-f]{3}:/.test(h)) return true;
  return /^(2002:|2001:(?:db8|0)?:)/.test(h);
}

export function validateUrl(raw) {
  let u;
  try {
    u = new URL(String(raw));
  } catch {
    return { ok: false, error: "not a valid URL" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, error: "only http and https URLs are checked" };
  }
  if (u.username || u.password) {
    return { ok: false, error: "URLs with embedded credentials are refused" };
  }
  if (u.port && u.port !== "80" && u.port !== "443") {
    return { ok: false, error: "only default web ports are checked" };
  }
  const host = u.hostname.toLowerCase().replace(/\.+$/, ""); // "localhost." is localhost
  if (!host || BLOCKED_HOSTNAMES.has(host) || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return { ok: false, error: "host is not a public web address" };
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    if (isPrivateIpv4(host)) return { ok: false, error: "private IP addresses are refused" };
    return { ok: true, url: u.toString() };
  }
  if (host.includes(":") || host.startsWith("[")) {
    if (isPrivateIpv6(host)) return { ok: false, error: "private IP addresses are refused" };
    return { ok: true, url: u.toString() };
  }
  if (!host.includes(".")) {
    return { ok: false, error: "host is not a public web address" };
  }
  return { ok: true, url: u.toString() };
}

// Reduce HTML to readable text. Deliberately crude and safe: scripts and
// styles are removed, tags stripped, entities decoded for the few that
// matter. The result is only ever compared as text and escaped on render.
export function htmlToText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    // Mark block ends so a heading, a menu and a paragraph are not read as
    // one sentence. splitSentences() in grade.js breaks on this mark.
    .replace(/<\/(?:p|li|h[1-6]|tr|div|section|article|header|footer|nav|title|blockquote|dd|dt|figcaption)\s*>/gi, " ¶ ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(x[0-9a-f]{1,6}|\d{1,7});/gi, (_, n) => {
      const code = /^x/i.test(n) ? parseInt(n.slice(1), 16) : Number(n);
      return code > 31 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : " ";
    })
    .replace(/&(rsquo|lsquo|rdquo|ldquo|ndash|mdash|euro|pound);/gi, (_, n) => NAMED_ENTITIES[n.toLowerCase()])
    .replace(/\s+/g, " ")
    .replace(/(?:¶ ?){2,}/g, "¶ ")
    .replace(/^¶ ?| ?¶ ?$/g, "")
    .trim();
}

const NAMED_ENTITIES = { rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", euro: "€", pound: "£" };

function describeType(type, url) {
  const path = new URL(url).pathname.toLowerCase();
  if (type.includes("pdf") || path.endsWith(".pdf")) return "a PDF file";
  if (/word|officedocument|excel|powerpoint|opendocument/.test(type)) return "an office document";
  if (type.startsWith("image/")) return "an image";
  if (/^(video|audio)\//.test(type)) return "a video or audio file";
  return "not a readable web page";
}

function decoderFor(type) {
  const charset = type.match(/charset=["']?([\w-]+)/)?.[1];
  try {
    return new TextDecoder(charset || "utf-8", { fatal: false });
  } catch {
    return new TextDecoder("utf-8", { fatal: false });
  }
}

async function readCapped(response, type) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks = [];
  let total = 0;
  const decoder = decoderFor(type);
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      text += decoder.decode(value.subarray(0, value.byteLength - (total - MAX_BYTES)), { stream: false });
      try { await reader.cancel(); } catch { /* already closed */ }
      break;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text;
}

// Fetch one source. Returns { url, status, text?, textLength } where
// status is 'live' | 'dead' | 'blocked' | 'error'. Never throws.
//
// Some publishers answer automated fetches with a bot challenge
// (HTTP 202 with a script-only page, or 403/429). One retry with
// browser-like headers clears the milder challenges; anything still
// challenged is reported 'blocked' so the grade is an honest Silent
// rather than a check against challenge-page text.
const CHALLENGE_STATUSES = new Set([202, 403, 429]);
const ATTEMPT_HEADERS = [
  {
    "user-agent": "AI-Sah/0.1 (+https://github.com/suhaimizainalshah/ai-sah)",
    accept: "text/html,application/xhtml+xml,text/plain;q=0.8",
  },
  {
    "user-agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 AI-Sah/0.1",
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8",
    "accept-language": "en-GB,en;q=0.9",
  },
];

export async function fetchSource(rawUrl, fetchImpl = fetch) {
  const checked = validateUrl(rawUrl);
  if (!checked.ok) {
    return { url: String(rawUrl), status: "error", error: checked.error, textLength: 0 };
  }
  let lastChallenge = null;
  for (let attempt = 0; attempt < ATTEMPT_HEADERS.length; attempt++) {
    const result = await fetchOnce(checked, fetchImpl, ATTEMPT_HEADERS[attempt]);
    if (result.challenge && attempt < ATTEMPT_HEADERS.length - 1) {
      lastChallenge = result;
      continue;
    }
    delete result.challenge;
    return result;
  }
  delete lastChallenge.challenge;
  return lastChallenge;
}

async function fetchOnce(checked, fetchImpl, headers) {
  let url = checked.url;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await fetchImpl(url, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers,
      });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = res.headers.get("location");
        if (!loc || hop === MAX_REDIRECTS) {
          return { url: checked.url, status: "error", error: "too many redirects", textLength: 0 };
        }
        const next = validateUrl(new URL(loc, url).toString());
        if (!next.ok) {
          return { url: checked.url, status: "error", error: "redirect refused: " + next.error, textLength: 0 };
        }
        url = next.url;
        continue;
      }
      if (CHALLENGE_STATUSES.has(res.status)) {
        return { url: checked.url, finalUrl: url, status: "blocked", httpStatus: res.status, textLength: 0, challenge: true };
      }
      if (res.status === 401) {
        return { url: checked.url, finalUrl: url, status: "blocked", httpStatus: res.status, textLength: 0 };
      }
      if (res.status === 404 || res.status === 410) {
        return { url: checked.url, finalUrl: url, status: "dead", httpStatus: res.status, textLength: 0 };
      }
      if (!res.ok) {
        return { url: checked.url, finalUrl: url, status: "error", httpStatus: res.status, textLength: 0 };
      }
      const type = (res.headers.get("content-type") || "").toLowerCase();
      if (!/(text\/|application\/xhtml|application\/json)/.test(type)) {
        return { url: checked.url, finalUrl: url, status: "blocked", error: "file type AI Sah cannot read", unreadable: describeType(type, url), textLength: 0 };
      }
      const body = await readCapped(res, type);
      const text = type.includes("text/plain") ? body.replace(/\s+/g, " ").trim() : htmlToText(body);
      return { url: checked.url, finalUrl: url, status: "live", httpStatus: res.status, text, textLength: text.length };
    }
    return { url: checked.url, status: "error", error: "too many redirects", textLength: 0 };
  } catch (err) {
    const msg = err && err.name === "TimeoutError" ? "timed out" : "fetch failed";
    return { url: checked.url, status: "error", error: msg, textLength: 0 };
  }
}
