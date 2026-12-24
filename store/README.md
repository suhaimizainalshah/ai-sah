# AI Sah — Chrome Web Store submission pack

Everything needed to submit AI Sah to the Chrome Web Store lives in this
folder, so the store submission always matches the code in this repo.

## What to upload

Upload **`ai-sah-0.1.5-store.zip`** (built from this repo at version
0.1.5; the zip contains `manifest.json` and `extension/` only). Never
upload an older zip: 0.1.1 to 0.1.4 predate grader, side-panel and
fetch-retry fixes. The manifest version in the zip, in `manifest.json`, and the
Worker's `/health` version must all agree before submitting.

## Order of operations

1. **Merge** the release PR into `main`. Cloudflare Workers Builds
   redeploys the grading Worker automatically; confirm
   `https://ai-sah.suhaimizainalshah.workers.dev/health` reports the
   new version.
2. **Build the zip** from merged `main` (or take the zip attached to the
   release report): zip `manifest.json` + `extension/` at the repo root
   of the archive, nothing else.
3. **Load-test** the zip: chrome://extensions → Developer mode → Load
   unpacked (unzipped copy) → grade the reviewer sample from
   `STORE_LISTING.md` and confirm the expected grades.
4. **Submit** in the Chrome Web Store Developer Dashboard using the
   field order below, pasting from `STORE_LISTING.md`.

## Dashboard field order

1. **Package**: upload the zip; the dashboard reads name, summary and
   version from the manifest.
2. **Store listing**: title, summary, detailed description, category
   (Productivity), language (English).
3. **Graphics**: `icon-128.png`; screenshots
   `screenshot-1-grades.png` … `screenshot-4-site-demo.png` (1280×800);
   `promo-440x280.png`; `marquee-1400x560.png`.
4. **Privacy**: single-purpose statement, per-permission
   justifications, data-usage disclosure and certifications, privacy
   policy URL — all in `STORE_LISTING.md`.
5. **Distribution**: public, all regions (or as chosen); homepage and
   support URLs from `STORE_LISTING.md`.
6. **Test instructions**: paste the reviewer instructions, including
   the sample claims and their expected grades.

## Keeping this pack current

When the extension changes: bump the version in `manifest.json`,
`worker/src/index.js` (`VERSION`) and `worker/package.json` together;
regenerate screenshots from the real UI fed by the real grader (no
mock grades); re-run the reviewer sample and update the expected
grades in `STORE_LISTING.md` if they change; rebuild the zip.
