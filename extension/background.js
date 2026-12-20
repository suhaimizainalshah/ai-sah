// AI Sah — background service worker.
//
// Flow: user gesture (popup button, context menu, shortcut) -> inject
// claims.js + content.js into the active tab -> collect claims -> POST to
// the grading Worker -> store the result for the side panel -> open panel.
//
// Privacy: claim text goes only to the AI Sah Worker, which checks it in
// the request and discards it. The last result is kept in
// chrome.storage.session (memory only, cleared when the browser closes)
// so the side panel can render it. Settings live in chrome.storage.local.
// No analytics, no third-party requests.
"use strict";

const DEFAULT_WORKER_URL = "https://ai-sah.suhaimizainalshah.workers.dev";
const RESULT_KEY = "aiSahLastResult";
const SETTINGS_KEY = "aiSahSettings";

async function getWorkerUrl() {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  const url = stored[SETTINGS_KEY]?.workerUrl;
  if (typeof url === "string" && /^https:\/\/[^\s]+$/.test(url)) return url.replace(/\/$/, "");
  return DEFAULT_WORKER_URL;
}

async function collectFromTab(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["extension/claims.js", "extension/content.js"],
  });
  const response = await chrome.tabs.sendMessage(tabId, { type: "ai-sah:collect" });
  if (!response || !response.ok) {
    throw new Error(response?.error || "Could not read this page. Select some text and try again.");
  }
  if (!response.claims || response.claims.length === 0) {
    throw new Error("No checkable claims found in that text. Try selecting a fuller answer.");
  }
  return response;
}

async function gradeClaims(claims) {
  const workerUrl = await getWorkerUrl();
  const res = await fetch(workerUrl + "/grade", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ claims }),
  });
  if (!res.ok) {
    let detail = "";
    try { detail = (await res.json())?.error || ""; } catch { /* non-JSON error */ }
    throw new Error(`Grading service replied ${res.status}${detail ? ": " + detail : ""}`);
  }
  return res.json();
}

async function runGrading(tab) {
  const collected = await collectFromTab(tab.id);
  const graded = await gradeClaims(collected.claims);
  const result = {
    gradedAt: new Date().toISOString(),
    pageUrl: collected.pageUrl,
    pageTitle: collected.pageTitle,
    source: collected.source,
    results: graded.results,
    meta: graded.meta,
  };
  await chrome.storage.session.set({ [RESULT_KEY]: result });
  return result;
}

async function openPanelAndGrade(tab) {
  // Open the panel first so the user sees progress, then grade.
  await chrome.storage.session.set({
    [RESULT_KEY]: { status: "grading", pageTitle: tab.title || "", pageUrl: tab.url || "" },
  });
  try {
    await chrome.sidePanel.open({ tabId: tab.id });
  } catch { /* panel may already be open */ }
  try {
    await runGrading(tab);
  } catch (err) {
    await chrome.storage.session.set({
      [RESULT_KEY]: { status: "error", error: String(err?.message || err) },
    });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "ai-sah-grade-selection",
    title: "Grade selection with AI Sah",
    contexts: ["selection"],
  });
  chrome.contextMenus.create({
    id: "ai-sah-grade-page",
    title: "Grade this page's answer with AI Sah",
    contexts: ["page"],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (tab?.id) await openPanelAndGrade(tab);
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "grade-selection") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) await openPanelAndGrade(tab);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "ai-sah:grade-active-tab") {
    (async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error("No active tab found.");
      return runGrading(tab);
    })()
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  if (msg?.type === "ai-sah:open-panel") {
    (async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id) await chrome.sidePanel.open({ tabId: tab.id });
    })()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  return false;
});
