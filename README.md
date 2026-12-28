<img src="assets/logo.svg" alt="AI Sah logo" width="80" height="80">

**The logo, explained.** The tile is a blue gradient, deep navy to azure:
the depth of verification, and the cool counterpart to AI Asli's warm
gradient. Three interlocking chain links in gold-to-orange trace an S-curve:
the isnad, the chain of transmission every claim must carry, drawn
as the initial of Sah. Where the links
overlap, the inverted space is cut as a tick in tile blue: validity is
literally formed by the chain. No chain, no tick. The small gold star
marks the verified claim, echoing the gold star on aibenar.dev.

# AI Sah: Every claim needs a chain

*Sah*, pronounced *sah*, Malay for valid. AI Sah grades the claims inside AI-generated answers by their chain of evidence: does the cited source exist, does it open, and does it actually say what the answer claims it says?

| Grade | Meaning |
|---|---|
| **Verified (Sahih)** | A live source states the claim directly, figures matched. Regulatory claims need a primary source. |
| **Supported (Hasan)** | A live, relevant source backs the claim partly or indirectly. |
| **Weak (Da'if)** | No working source, a dead link, or the source does not contain the claim. |
| **Unverifiable (Silent)** | The check could not be run (paywall, blocked, opinion). AI Sah says so rather than guessing. |

Every grade ships with its chain: claim → source → checks → grade. You see why, not just what.

Made by [AI Benar Advisory](https://aibenar.dev) — independent AI compliance and governance support for the EU, Vietnam, South Korea, ASEAN and the Arab Gulf. AI Sah is the validity sibling in the family: Benar (true), Asli (genuine), Sah (valid).

## What it is

AI Sah is three parts in one repository:

1. **Chrome extension** (`manifest.json`, `extension/`): select text on any page, grade the page's main answer block, or type `sah` in the address bar followed by one claim and its cited source URL. The side panel lists each extracted claim with its grade chip, a one-line reason, and an expandable chain of evidence.
2. **Grading Worker** (`worker/`): a stateless Cloudflare Worker. It fetches cited sources through SSRF-guarded fetching and grades each claim with deterministic checks. No AI model is involved in v0.1 grading.
3. **Site** (`site/`): a one-page explainer with a live demo that runs the same grading code in the browser against bundled sample sources.

## The method: isnad as evidence discipline

For over a thousand years, scholars graded transmitted reports by their *isnad*: the chain of narrators carrying a report back to its source. An unbroken chain of reliable transmitters earned *sahih* (sound); a good but imperfect chain, *hasan*; a broken chain, *da'if* (weak). The grade was never about whether a report sounded plausible. It was about whether the chain held.

AI Sah borrows that discipline for machine text. A fluent paragraph with a dead citation is a broken chain in good clothes. The grades describe evidence chains, mechanically checked. This is an evidence method, not a religious ruling, and AI Sah makes no claim beyond what the cited sources support. A Verified grade means "the cited source says this, checked mechanically" — it is not a guarantee that the source itself is right.

## How AI Sah differs

AI Sah is a reader-facing tool. It takes an AI-generated answer a person is already looking at, extracts its checkable claims, fetches the sources those claims cite, and grades each claim against the source text itself: does the cited passage state this, with its figures, and without denying or narrowing it? The checks are deterministic and mechanical (verbatim spans, whole-word coverage, figures in the supporting passage, denial and qualification guards), they run in a browser extension, a one-page site demo and a small stateless Worker, and every grade is shown with its chain so the reader can inspect the excerpt behind it. There is no model in the grading path, no registry of transmitters to maintain, and no pipeline to integrate.

That is a different job from developer provenance tooling such as [ISNAD](https://isnadhq.com/) (`pip install isnad`), which grades the transmitters that handled a claim inside an AI pipeline (source, retriever, model, tool, agent), caps the chain at its weakest link, and exports signed, tamper-detecting audit records as evidence for governance review. ISNAD states plainly that it grades who handled a claim, not whether the claim or its upstream source is true. AI Sah does the complementary, smaller thing at the reading end: it does not grade pipeline components or produce audit records, and it does not judge whether a source is correct. It checks one link a reader can verify on the spot, claim against cited passage, and says Silent when it cannot check.

Both projects borrow isnad as an evidence discipline, the insistence that a claim travel with a chain that can be inspected. In AI Sah the grades are English-first (Verified, Supported, Weak, Unverifiable) with the Arabic method terms alongside, and the framing stays methodological throughout: an evidence-grading discipline, never a religious certification.

## How grading works

```
answer text ──► claim extraction ──► cited sources ──► guarded fetch
                                                          │
              grade ◄── thresholds ◄── support checks ◄───┘
              (sahih / hasan / daif / silent)
```

1. **Extract.** Sentences that look like checkable factual claims are pulled out (figures, dates, named entities, assertion verbs). Questions and opinion are set aside as Unverifiable.
2. **Fetch.** Each cited URL is fetched with SSRF guards: http/https only, no embedded credentials, default ports only, private and metadata addresses refused, redirects re-validated hop by hop (max 3), 512 KB body cap, 6-second timeout, text content types only.
3. **Check.** Deterministic support tests per source:
   - longest verbatim word-run shared between claim and source, and the share of the claim it covers;
   - key-term coverage (whole-word matching, never substrings: "act" inside "action" is not evidence);
   - figure matching (every number in the claim must appear in the supporting passage itself, not merely somewhere on the page);
   - primary-source test for regulatory claims (official gazettes, regulators, government domains);
   - contradiction guards: denial markers ("false", "will not", "asked whether"…) in the supporting passage cap the grade at Weak; qualification markers ("some", "only", "exempt", modal verbs…) against an absolute claim cap it at Supported.
4. **Grade.** Published thresholds decide:
   - **Verified (Sahih):** verbatim run ≥ 5 words covering ≥ 50% of the claim with ≥ 60% term coverage, or coverage ≥ 75% — in both cases with all figures matched in the supporting passage and no denial or qualification markers. Regulatory claims additionally need a primary source or a near-verbatim (≥ 80%) quotation.
   - **Supported (Hasan):** coverage 40–75%, figures partly matched or matched only outside the supporting passage, a qualified/narrower version of the claim, or direct support from a secondary source on a regulatory claim.
   - **Weak (Da'if):** no citation, dead link (404/410), coverage below 40%, or a cited source that denies or questions the claim.
   - **Unverifiable (Silent):** every source blocked (401/403/429), too little readable text, or the sentence is not a factual claim.

Thresholds live in `worker/src/grade.js` (`THRESHOLDS`) and are covered by tests in `worker/test/`, including adversarial fixtures: expert attribution, confidence boosters and repetition that must never change a grade, a source denying the claim in the claim's own words, a hypothetical framing, "some, not all" narrowing, substring look-alikes, and figures that appear elsewhere on the page. Known limits, stated plainly: support is measured lexically at sentence level, so a heavily paraphrased support can under-score, and a contradiction in words outside the built-in lists can still over-score. Since 0.1.5 the grader also catches opposite directions (rose or fell, approved or rejected) and a negative claim set against a positive passage. Those checks know English and Malay or Indonesian only, so claims recognised as other languages stop at Supported. AI Sah does not translate, and it cannot read PDFs, or scripts written without spaces such as Thai and Chinese. It says so rather than grading them Weak. The chain display exists so you can spot both; a Verified grade means the cited passage states the claim and passes these guards, checked mechanically.

## Install the extension (unpacked)

1. Clone this repository.
2. Open `chrome://extensions`, enable **Developer mode**.
3. **Load unpacked** → select the repository root (the folder containing `manifest.json`).
4. Open any page with an AI answer. Select text and choose **Grade selection with AI Sah**, press **Alt+Shift+V**, click the toolbar icon and choose **Grade this page's answer**, or type `sah` in the address bar followed by a claim and cited URL, for example `sah The EU AI Act entered into force on 1 August 2024 https://…`.

The extension talks to the grading Worker at `https://ai-sah.suhaimizainalshah.workers.dev` by default. To point it at your own Worker, set `workerUrl` in extension storage (`aiSahSettings`) to your Worker origin.

## Deploy the Worker

The extension cannot grade until the Worker is deployed; before that the popup says the grading service is unreachable. Deploy is three steps:

```bash
cd worker
npm test                  # 41 grading, pairing and SSRF tests
npx wrangler login        # once, opens the browser to authorise
npx wrangler deploy
```

Then verify: `curl https://ai-sah.suhaimizainalshah.workers.dev/health` should return `{"ok":true,"service":"ai-sah","version":"0.1.5"}`. The `workers.dev` subdomain comes from the `name = "ai-sah"` in `worker/wrangler.toml`, which is also the extension's default Worker URL and its only host permission, so no configuration changes are needed.

The Worker is stateless with no bindings, so it runs on Workers Free. Two operational notes:

- **Rate limiting:** the Worker carries a per-isolate courtesy limiter (30-request burst, 0.5/s refill per IP), which is the hard limit while it serves from `workers.dev` — WAF rate-limiting rules attach to zones you control, and `workers.dev` is not one. For a zone-level hard limit, add a custom domain: in `worker/wrangler.toml` add a route with `custom_domain = true` for `ai-sah.aibenar.dev`, point the extension at it (`DEFAULT_WORKER_URL` in `extension/background.js` plus the matching `host_permissions` entry in `manifest.json`), redeploy, then add a WAF rate-limiting rule on the `/grade` path (for example 30 requests per minute per IP, block 60 seconds), the same pattern as the Naik and Benar Tanya Workers.
- **CORS:** `/grade` answers browser calls only from the extension origins and aibenar.dev. Non-browser clients are bounded by the rate limit.
- **Troubleshooting:** "Grading service not found (404)" means the Worker is not deployed at the configured URL (or the `workerUrl` setting points elsewhere). Run the health check above; if it fails, redeploy.

API:

```http
POST /grade
{ "claims": [{ "text": "The EU AI Act entered into force on 1 August 2024.",
               "citedUrls": ["https://eur-lex.europa.eu/…"] }] }
```

Response: per claim, the grade, a one-line reason, and the chain (per source: status, primary flag, coverage, longest match, figures matched, short excerpt). Caps: 12 claims per request, 1,200 characters per claim, 4 cited URLs per claim, 64 KB body.

## Privacy

- Claim text leaves the browser only to the grading Worker, is checked inside that request, and is discarded. Nothing is stored; claim content is never logged.
- The extension reads a page only on your gesture (click, menu, shortcut, address-bar entry). It never runs on page load.
- The last result is kept in `chrome.storage.session` (memory only) so the side panel can render it. Settings (Worker URL) live in `chrome.storage.local`.
- **Copy report** puts the grades and sources on your clipboard, only when you click it.
- No analytics, no accounts, no third-party requests from the extension.

## Security

The full threat model is in [SECURITY.md](SECURITY.md). In short: SSRF-hardened fetching, fetched pages treated as data never instructions, all graded content rendered with `textContent` (no `innerHTML` with untrusted data), strict extension CSP, no remote code, minimal permissions (`activeTab`, `scripting`, `sidePanel`, `storage`, `contextMenus`, host access to the Worker only).

## Repository layout

```
manifest.json          MV3 manifest (load this folder unpacked)
extension/             popup, side panel, content script, background worker, icons
worker/                Cloudflare Worker: src/grade.js (rubric), src/fetch-source.js (SSRF guards), src/index.js (API), test/
site/                  static explainer + in-browser demo (same grade.js)
index.html             GitHub Pages root (serves the site at aibenar.dev/ai-sah/)
privacy.html           privacy policy (linked from the extension and store listing)
store/                 Chrome Web Store listing copy and images
assets/                logo.svg, logo PNGs, family lineup
SECURITY.md            threat model and hardening notes
```

## Website and store

- Live site (GitHub Pages, served from this repo): https://aibenar.dev/ai-sah/
- Privacy policy: https://aibenar.dev/ai-sah/privacy.html
- Chrome Web Store pack (listing copy, permission justifications, images): [store/STORE_LISTING.md](store/STORE_LISTING.md)

## Roadmap

- **v0.2:** deeper contradiction checks (figure-context mismatch), Firefox build. Per-claim citation pairing arrived in 0.1.5: each sentence gets the links inside it or directly after it, and footnote links on the same page are followed to the source they name.
- **v0.3:** optional AI-assist phrasing of reasons, default off, allowed only when every sentence derives from fetched sources (deterministic template otherwise).
- **Later:** source-finding for uncited claims (search, then grade what is found, labelled as found-not-cited), C2PA-aware grading for media claims, store listings.

## Licence

MIT. See [LICENSE](LICENSE). The grading rubric and thresholds are part of the code; if you reuse them, keep the chain display — a grade without its chain is just another assertion.
