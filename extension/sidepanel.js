// AI Sah — side panel. Renders the session result and stays in sync
// when grading is triggered from the popup, menu, or shortcut.
"use strict";

const RESULT_KEY = "aiSahLastResult";
const resultsEl = document.getElementById("results");
const gradeBtn = document.getElementById("grade");

async function showStored() {
  const stored = await chrome.storage.session.get(RESULT_KEY);
  renderResults(resultsEl, stored[RESULT_KEY] || null, grade);
}

async function grade() {
  gradeBtn.disabled = true;
  gradeBtn.textContent = "Grading…";
  renderResults(resultsEl, { status: "grading" }, grade);
  try {
    const reply = await chrome.runtime.sendMessage({ type: "ai-sah:grade-active-tab" });
    if (!reply?.ok) {
      renderResults(resultsEl, {
        status: "error",
        error: reply?.error || "Grading failed.",
        serviceDown: Boolean(reply?.serviceDown),
      }, grade);
      return;
    }
    renderResults(resultsEl, reply.result, grade);
  } catch (err) {
    renderResults(resultsEl, { status: "error", error: String(err?.message || err) }, grade);
  } finally {
    gradeBtn.disabled = false;
    gradeBtn.textContent = "Grade this page's answer";
  }
}

gradeBtn.addEventListener("click", grade);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes[RESULT_KEY]) {
    renderResults(resultsEl, changes[RESULT_KEY].newValue || null, grade);
  }
});

showStored();
