// AI Sah — popup. Quick summary; the side panel carries the full chains.
"use strict";

const RESULT_KEY = "aiSahLastResult";
const resultsEl = document.getElementById("results");
const gradeBtn = document.getElementById("grade");

async function showStored() {
  const stored = await chrome.storage.session.get(RESULT_KEY);
  renderResults(resultsEl, stored[RESULT_KEY] || null);
}

gradeBtn.addEventListener("click", async () => {
  gradeBtn.disabled = true;
  gradeBtn.textContent = "Grading…";
  renderResults(resultsEl, { status: "grading" });
  try {
    const reply = await chrome.runtime.sendMessage({ type: "ai-sah:grade-active-tab" });
    if (!reply?.ok) throw new Error(reply?.error || "Grading failed.");
    renderResults(resultsEl, reply.result);
  } catch (err) {
    renderResults(resultsEl, { status: "error", error: String(err?.message || err) });
  } finally {
    gradeBtn.disabled = false;
    gradeBtn.textContent = "Grade this page's answer";
  }
});

document.getElementById("open-panel").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "ai-sah:open-panel" });
  window.close();
});

showStored();
