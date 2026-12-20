// AI Sah — popup. Quick summary; the side panel carries the full chains.
"use strict";

const RESULT_KEY = "aiSahLastResult";
const resultsEl = document.getElementById("results");
const gradeBtn = document.getElementById("grade");
const serviceEl = document.getElementById("service-status");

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

document.getElementById("open-panel").addEventListener("click", async () => {
  // Open the panel from the popup itself: sidePanel.open() needs the
  // click's user gesture, which does not survive a runtime message to
  // the service worker.
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("No active tab found.");
    await chrome.sidePanel.open({ tabId: tab.id });
    window.close();
  } catch (err) {
    renderResults(resultsEl, {
      status: "error",
      error: "Could not open the side panel: " + String(err?.message || err),
    }, grade);
  }
});

async function showServiceStatus() {
  try {
    const reply = await chrome.runtime.sendMessage({ type: "ai-sah:health" });
    const h = reply?.health;
    if (h?.ok) {
      serviceEl.textContent = `Grading service: connected${h.version ? " (v" + h.version + ")" : ""}.`;
    } else {
      serviceEl.textContent = "Grading service: unreachable — the Worker may not be deployed yet. Grading will fail until it is.";
    }
  } catch {
    serviceEl.textContent = "Grading service: status unknown.";
  }
}

showStored();
showServiceStatus();
