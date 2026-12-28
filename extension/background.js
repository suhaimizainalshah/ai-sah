// AI Sah — background service worker.
//
// Flow: user gesture (popup button, context menu, shortcut, address bar) -> inject
// claims.js + content.js into the active tab -> collect claims -> POST to
// the grading Worker -> store the result for the side panel -> open panel.
//
// Privacy: claim text goes only to the AI Sah Worker, which checks it in
// the request and discards it. The last result is kept in
// chrome.storage.session (memory only, cleared when the browser closes)
// so the side panel can render it. Settings live in chrome.storage.local.
// No analytics, no third-party requests.
"use strict";
importScripts("omnibox.js");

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

function serviceError(message, serviceDown) {
  const e = new Error(message);
  e.serviceDown = Boolean(serviceDown);
  return e;
}

async function gradeClaims(claims) {
  const workerUrl = await getWorkerUrl();
  let res;
  try {
    res = await fetch(workerUrl + "/grade", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ claims }),
    });
  } catch {
    throw serviceError(
      `Could not reach the grading service at ${workerUrl}. It may not be deployed yet, or you are offline.`,
      true
    );
  }
  if (!res.ok) {
    let detail = "";
    try { detail = (await res.json())?.error || ""; } catch { /* non-JSON error */ }
    if (res.status === 404) {
      throw serviceError(
        `Grading service not found (404) at ${workerUrl}. The AI Sah Worker is probably not deployed yet — deploy it, then retry.`,
        true
      );
    }
    if (res.status === 429) {
      throw serviceError("The grading service is rate-limiting requests. Wait a few seconds and retry.", false);
    }
    throw serviceError(
      `Grading service replied ${res.status}${detail ? ": " + detail : ""}`,
      res.status >= 500
    );
  }
  return res.json();
}

async function checkHealth() {
  const workerUrl = await getWorkerUrl();
  try {
    const res = await fetch(workerUrl + "/health", { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { ok: false, workerUrl, error: `replied ${res.status}` };
    const body = await res.json();
    return { ok: Boolean(body?.ok), workerUrl, version: body?.version || "" };
  } catch {
    return { ok: false, workerUrl, error: "unreachable" };
  }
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
  // sidePanel.open() only works in response to a user gesture, so it is
  // called first, synchronously, before any await can drop the gesture
  // (context-menu and shortcut handlers carry one; a runtime message
  // from the popup does not, which is why the popup opens the panel
  // itself). A failed open never blocks grading: the result is stored
  // and the panel shows it whenever it is opened.
  const openPromise = chrome.sidePanel.open({ tabId: tab.id }).then(
    () => null,
    (err) => err
  );
  await chrome.storage.session.set({
    [RESULT_KEY]: { status: "grading", pageTitle: tab.title || "", pageUrl: tab.url || "" },
  });
  try {
    const result = await runGrading(tab);
    const openErr = await openPromise;
    if (openErr) {
      result.panelError =
        "The side panel could not open automatically. Use the side panel button in the Chrome toolbar to see these grades.";
      await chrome.storage.session.set({ [RESULT_KEY]: result });
    }
  } catch (err) {
    await chrome.storage.session.set({
      [RESULT_KEY]: {
        status: "error",
        error: String(err?.message || err),
        serviceDown: Boolean(err?.serviceDown),
      },
    });
  }
}


async function gradeOmniboxClaim(tab, input) {
  const claim = globalThis.AISahOmnibox.parseOmniboxInput(input);
  if (!claim.text || claim.text.split(/\s+/).length < 4) {
    throw new Error("Type a fuller claim after “sah”, ideally with a cited source URL. Example: sah The EU AI Act entered into force on 1 August 2024 https://…");
  }
  const graded = await gradeClaims([claim]);
  const result = {
    gradedAt: new Date().toISOString(),
    pageUrl: tab?.url || "",
    pageTitle: "Address-bar claim",
    source: "omnibox",
    results: graded.results,
    meta: graded.meta,
  };
  await chrome.storage.session.set({ [RESULT_KEY]: result });
  return result;
}

async function openPanelAndGradeOmnibox(tab, input) {
  const openPromise = tab?.id
    ? chrome.sidePanel.open({ tabId: tab.id }).then(() => null, (err) => err)
    : Promise.resolve(null);
  await chrome.storage.session.set({
    [RESULT_KEY]: { status: "grading", pageTitle: "Address-bar claim", pageUrl: tab?.url || "" },
  });
  try {
    const result = await gradeOmniboxClaim(tab, input);
    const openErr = await openPromise;
    if (openErr) {
      result.panelError = "The side panel could not open automatically. Use the side panel button in the Chrome toolbar to see this grade.";
      await chrome.storage.session.set({ [RESULT_KEY]: result });
    }
  } catch (err) {
    await chrome.storage.session.set({
      [RESULT_KEY]: { status: "error", error: String(err?.message || err), serviceDown: Boolean(err?.serviceDown) },
    });
  }
}

chrome.omnibox.setDefaultSuggestion({
  description: "AI Sah: type a claim plus a cited URL, then press Enter. No citation means it cannot be Verified.",
});

chrome.omnibox.onInputChanged.addListener((input, suggest) => {
  const claim = globalThis.AISahOmnibox.parseOmniboxInput(input);
  const esc = globalThis.AISahOmnibox.escapeSuggestion;
  const suggestions = [];
  if (claim.text) {
    suggestions.push({
      content: input,
      description: claim.citedUrls.length
        ? `Grade with AI Sah: ${esc(claim.text)} (${claim.citedUrls.length} cited source${claim.citedUrls.length === 1 ? "" : "s"})`
        : `Grade with AI Sah: ${esc(claim.text)} — add a source URL for a stronger chain`,
    });
  }
  suggestions.push({
    content: "The EU AI Act entered into force on 1 August 2024 https://digital-strategy.ec.europa.eu/en/policies/regulatory-framework-ai",
    description: "Example: claim + cited source URL",
  });
  suggestions.push({
    content: "A senior expert confidently says this claim is true",
    description: "Help: expert assertion, confidence and repetition never upgrade a grade",
  });
  suggest(suggestions);
});

chrome.omnibox.onInputEntered.addListener(async (input) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await openPanelAndGradeOmnibox(tab, input);
});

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
      .catch((err) =>
        sendResponse({ ok: false, error: String(err?.message || err), serviceDown: Boolean(err?.serviceDown) })
      );
    return true;
  }
  if (msg?.type === "ai-sah:health") {
    checkHealth()
      .then((health) => sendResponse({ ok: true, health }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  return false;
});
