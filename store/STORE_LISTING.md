# Chrome Web Store listing for AI Sah

Paste-ready copy for the Chrome Web Store Developer Dashboard. Title and summary match `manifest.json` (name 27/45 chars, description 132/132 chars).

## Name (title, 45 characters max)
AI Sah: Claim Chain Checker

## Summary (132 characters max)
Grades AI-generated claims by their chain of evidence: Verified (Sahih), Supported (Hasan), Weak (Da'if). Every claim needs a chain.

## Description
AI Sah checks whether the claims inside an AI answer are actually supported by the sources they cite. Every claim needs a chain.

AI answers sound certain even when their citations are dead, paywalled, or say something else. AI Sah traces each claim back to its cited source, checks the link, and grades the chain of evidence, showing its working for every grade.

HOW IT WORKS
• Select any text, click once to grade the page's main answer, or type “sah” in the address bar followed by one claim and its cited source URL. AI Sah extracts checkable factual claims and pairs each with its citation links.
• Each cited source is fetched and checked with deterministic tests: is the source live, does its text contain the claim (verbatim match and key-term coverage), and do the figures match?
• The side panel lists every claim with its grade, a one-line reason, and an expandable "Chain of evidence" showing exactly what was checked: source status, coverage, longest match, figure matching, and the supporting excerpt.

THE FOUR GRADES
• Verified (Sahih): a live source states the claim directly, figures matched in the supporting passage. Regulatory claims need a primary source (official gazette, regulator, government) or a near-verbatim quotation.
• Supported (Hasan): a live, relevant source backs the claim partly or indirectly.
• Weak (Da'if): the chain is broken. No source cited, the link is dead, or the source opens but does not contain the claim. An uncited assertion is Weak by definition.
• Unverifiable (Silent): the check could not be run (paywall, bot protection, a PDF, a source in another language, too little readable text, or opinion rather than fact). AI Sah says so instead of guessing.

THE METHOD
For over a thousand years, scholars graded transmitted reports by their isnad, the chain of narrators carrying a report back to its source: sahih (sound), hasan (good), da'if (weak). The grade was never about whether the report sounded plausible. It was about whether the chain held. AI Sah borrows that discipline for machine text. It is an evidence method, not a religious ruling, and it makes no claim beyond what the sources support. Sah, pronounced sah, is Malay for valid.

PRIVATE BY DESIGN
• Reads a page only when you invoke it (click, right-click menu, Alt+Shift+V, or address-bar “sah” entry). No always-on content script.
• Sends only the extracted claims and their citation links to the AI Sah grading Worker, which checks them inside the request and discards them. Nothing is stored; there are no accounts, analytics, or tracking.
• Minimal permissions, and host access to the grading Worker alone. No broad site access.
• Open source: read the rubric, run the tests, check the Worker yourself.

Please note: a Verified grade means the cited source states the claim, checked mechanically. It is a grade of the evidence chain, not a guarantee about the world, and the chain excerpt is always shown so you can judge for yourself.

Try the live demo and read the method: https://aibenar.dev/ai-sah/
Need AI governance that holds up in front of a regulator? AI Benar Advisory: https://aibenar.dev

## Category
Productivity (alternative: Tools). Suggested: Productivity.

## Single purpose
Grades the factual claims in AI-generated text against their cited sources and shows the chain of evidence for each grade.

## Permission justifications
- activeTab: read the current tab's selected text or main answer block only when the user invokes AI Sah (toolbar/popup click, context menu, or keyboard shortcut). No access at any other time.
- scripting: inject the claim-collection script into the active tab at the moment of invocation, to extract claims and citation links from the selection or answer block. Nothing is injected on page load.
- sidePanel: display grades, reasons, and expandable chains of evidence in Chrome's side panel.
- storage: keep the most recent grading result in session storage so the side panel can render it (cleared when the browser closes), and store the user's settings (grading Worker address) locally. No data leaves the device via storage.
- contextMenus: add "Grade selection with AI Sah" and "Grade this page's answer with AI Sah" to the right-click menu.
- Host permission (https://ai-sah.suhaimizainalshah.workers.dev/*): send extracted claims and cited URLs to the AI Sah grading Worker and receive grades. This is the only host the extension contacts. Source pages are fetched by the Worker server-side, never by the extension, so no broad host access is needed.

## Data usage disclosure
AI Sah handles one data type: user-provided text (the claims the user selects or asks to grade, plus the citation URLs inside that text). This is sent over HTTPS to the AI Sah grading Worker solely to compute grades, is checked inside the request, and is not stored, logged, sold, or used for any other purpose. No personally identifiable information, health, financial, authentication, location, or web-history data is collected. No analytics or tracking. Certifications: data is not sold to third parties; data is not used or transferred for purposes unrelated to the extension's single purpose; data is not used to determine creditworthiness or for lending.

## Privacy policy URL
https://aibenar.dev/ai-sah/privacy.html

## Homepage URL
https://aibenar.dev/ai-sah/

## Support URL
https://github.com/suhaimizainalshah/ai-sah/issues

## Test instructions for reviewers
1. Install the extension and open any page containing an AI-style answer with citation links, or use the sample below.
2. Select a sentence that contains a citation link, right-click, and choose "Grade selection with AI Sah" (or press Alt+Shift+V). The side panel opens and lists each claim with a grade chip.
3. Alternatively click the AI Sah toolbar button, then "Grade this page's answer", to grade the page's main answer block. Or type `sah The EU AI Act entered into force on 1 August 2024 https://digital-strategy.ec.europa.eu/en/policies/regulatory-framework-ai` in the address bar and press Enter.
4. Click "Chain of evidence" on any claim to see the checks: source status, term coverage, longest verbatim match, figure matching, and the supporting excerpt.
Sample text to paste into any page or document: "The EU AI Act entered into force on 1 August 2024 [https://digital-strategy.ec.europa.eu/en/policies/regulatory-framework-ai]. AI tutors raise maths scores by 40 percent in primary schools." Expected: the first claim grades Verified (Sahih) with a live chain; the second, uncited claim grades Weak (Da'if).
Note: grading calls the AI Sah Worker at ai-sah.suhaimizainalshah.workers.dev (GET /health returns {"ok":true,"service":"ai-sah","version":"0.1.5"}). The popup shows a "Grading service: connected (v0.1.4)" status line when the service is reachable. No account or credentials are required. If a cited source is paywalled or bot-protected (EUR-Lex, for example, currently answers automated fetches with a bot challenge), the claim grades Unverifiable (Silent) by design: AI Sah retries once with browser-like headers, then says so instead of guessing.

## Store images (in this folder)
- icon-128.png (128×128 store icon)
- screenshot-1-grades.png (1280×800): side panel grading five claims across all four grades
- screenshot-2-chain.png (1280×800): chain of evidence expanded
- screenshot-3-popup.png (1280×800): toolbar popup quick summary
- screenshot-4-site-demo.png (1280×800): website demo
- promo-440x280.png (small promo tile)
- marquee-1400x560.png (marquee promo tile)

Screenshots are captured from the real extension (popup and side panel) grading a live test page through the real Worker, so every grade shown is genuine grader output on live sources. No mock grades.
