# AI Sah — security notes

AI Sah handles two kinds of hostile input: text a user selects (which may come from a page written by someone else) and pages fetched from URLs inside that text. This document states the threat model and the controls. It is a v0.1 document: where a control is partial, it says so.

## Assets and boundaries

- **User text** (selected claims): sensitive by default. It must reach only the grading Worker, be used only for the checks in that request, and never be stored or logged.
- **The Worker's fetch capability:** a server-side fetcher pointed by user-supplied URLs is an SSRF surface. It must never reach private networks, metadata services, or non-web ports.
- **The extension pages:** graded content (claim text, source excerpts, URLs) is untrusted and must never become code or markup in the popup or side panel.
- **Availability:** the Worker runs on a free tier; abusive traffic must be bounded without harming ordinary use.

## Threats and controls

### 1. SSRF through cited URLs

Controls in `worker/src/fetch-source.js`:

- Scheme allowlist: `http` and `https` only. URLs with embedded credentials refused. Non-default ports refused.
- Hostname blocklist: `localhost`, `*.local`, `*.internal`, `metadata.google.internal`, single-label hosts.
- IP-literal checks: IPv4 private, loopback, link-local (including 169.254.169.254), CGNAT, documentation and multicast ranges refused; only global unicast IPv6 is accepted, so loopback, link-local, unique-local and v4-mapped addresses are refused in every spelling, as are 6to4, Teredo and documentation ranges. Trailing dots are removed before the hostname check.
- Redirects followed manually (max 3); every hop re-validated with the same rules, so a public URL cannot bounce the fetcher inward.
- Response handling: 6-second timeout, streamed body capped at 512 KB, text-like content types only.

Residual risk, stated plainly: Cloudflare Workers cannot pin DNS resolutions, so a public hostname whose DNS answer is a private address (DNS rebinding) cannot be fully excluded at the application layer. Workers execute outside any private network and cannot reach link-local metadata services, which bounds the impact to fetching a public-facing response under a misleading name. The grade only ever reports what the fetched text contains, with the final URL shown in the chain.

### 2. Prompt injection and instruction smuggling via fetched pages

Fetched pages are **data, never instructions**. The grader performs only deterministic text comparisons (term coverage, verbatim spans, figure matching). No fetched content is passed to a language model in v0.1, and no fetched string is executed, rendered as markup, or used to build further requests. If the optional AI-assist phrasing (roadmap v0.3) is ever enabled, it is default-off and constrained: every generated sentence must derive from fetched sources or the deterministic template is used instead.

### 3. XSS through claim text, excerpts, or URLs

- Extension and site render all graded content with `createElement`/`textContent`. `innerHTML` is never used with untrusted data.
- Links are rendered only after `new URL()` parsing and an http/https scheme check; `javascript:` and other schemes render as inert text. Links carry `rel="noopener noreferrer"`.
- Extension pages run under a strict CSP: `script-src 'self'; object-src 'self'; base-uri 'none'`. No remote code, no inline scripts, no `eval`.
- The Worker returns JSON only, with `x-content-type-options: nosniff` and `cache-control: no-store`.

### 4. Privacy leakage

- The extension reads a page only on user gesture (`activeTab` + `scripting` injection). There is no content script on page load and no `<all_urls>` host permission; the single host permission is the grading Worker origin.
- Claim text is sent only to the Worker, over HTTPS, inside the grading request. The Worker stores nothing and logs no claim content. Results are kept in `chrome.storage.session` (memory only, cleared on browser close); settings in `chrome.storage.local`.
- Source fetching necessarily tells each cited site that the Worker requested its page, with a descriptive `AI-Sah/0.1` user agent. It does not forward the user's IP, cookies, or referrer.
- No analytics, no error reporting, no third-party requests from the extension. The site loads fonts from Google Fonts; the extension loads nothing remote.

### 5. Abuse and resource exhaustion

- Input caps: 12 claims per request, 1,200 characters per claim, 4 cited URLs per claim, 64 KB request body. Oversized or malformed payloads are rejected before any fetch.
- Per-isolate token-bucket rate limiting in the Worker, plus a Cloudflare WAF rate rule on `/grade` as the hard limit (see README deploy notes).
- CORS grants browser access only to the extension origins and aibenar.dev, so arbitrary websites cannot spend the fetch budget from a visitor's browser.
- Fetch cost per request is bounded: at most 48 guarded fetches, each capped in time and bytes.

### 6. Supply chain

- The extension ships only code in this repository: no remote scripts, no CDN assets, no WASM.
- The Worker has zero runtime dependencies; `wrangler` is a deploy-time tool only.
- The site demo imports the same `grade.js` the Worker runs, so the public demo cannot silently grade differently from the product.

## What AI Sah does not claim

- A Verified grade means the cited source states the claim, checked mechanically. It does not certify that the source is correct, current, or honestly cited in context.
- Support checks are lexical (whole-word coverage, verbatim spans, figures in the supporting passage) with sentence-level denial and qualification guards, so a source that denies or narrows the claim cannot grade Verified. A contradiction phrased without those markers can still over-score, and paraphrase can under-score. The chain display is the mitigation: users see the excerpt and the numbers behind every grade.
- AI Sah grades evidence chains. It is not a fact-checking authority and not a religious certification of any kind.

## Reporting

Open a GitHub issue for ordinary bugs. For anything security-sensitive, contact AI Benar Advisory through https://aibenar.dev rather than filing publicly.
