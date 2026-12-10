// Send to Grok Bot: popup logic. Zero dependencies.
(() => {
  "use strict";

  const CONTENT_LIMIT = 20000;
  const STORAGE_KEYS = { url: "webhookUrl", secret: "webhookSecret", include: "includeContent" };

  const el = {
    tabTitle: document.getElementById("tabTitle"),
    tabUrl: document.getElementById("tabUrl"),
    note: document.getElementById("note"),
    includeContent: document.getElementById("includeContent"),
    pageNote: document.getElementById("pageNote"),
    sendBtn: document.getElementById("sendBtn"),
    status: document.getElementById("status"),
    settings: document.getElementById("settings"),
    setupPrompt: document.getElementById("setupPrompt"),
    webhookUrl: document.getElementById("webhookUrl"),
    webhookSecret: document.getElementById("webhookSecret"),
  };

  let currentTab = null;
  let sending = false;

  // ---------- helpers ----------

  function setStatus(message, kind) {
    el.status.textContent = message || "";
    el.status.className = "status" + (kind ? " " + kind : "");
  }

  function setPageNote(message) {
    el.pageNote.textContent = message || "";
    el.pageNote.hidden = !message;
  }

  function isRestrictedUrl(url) {
    if (!url) return true;
    let u;
    try {
      u = new URL(url);
    } catch {
      return true;
    }
    const blockedProtocols = [
      "chrome:",
      "brave:",
      "edge:",
      "about:",
      "devtools:",
      "chrome-extension:",
      "chrome-search:",
      "chrome-untrusted:",
      "view-source:",
    ];
    if (blockedProtocols.includes(u.protocol)) return true;
    if (u.hostname === "chromewebstore.google.com") return true;
    if (u.hostname === "chrome.google.com" && u.pathname.startsWith("/webstore")) return true;
    return false;
  }

  // Runs inside the page (injected via chrome.scripting.executeScript). Must be self-contained.
  function extractPageContent(limit) {
    let selection = "";
    try {
      const sel = window.getSelection();
      selection = sel ? sel.toString().trim() : "";
    } catch {
      selection = "";
    }

    const root =
      document.querySelector("article") ||
      document.querySelector("main") ||
      document.body;

    let text = root ? root.innerText || "" : "";
    text = text
      .replace(/\u00a0/g, " ")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    const truncated = text.length > limit;
    if (truncated) text = text.slice(0, limit);

    return { selection, content: text, truncated };
  }

  async function getActiveTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs && tabs[0] ? tabs[0] : null;
  }

  async function loadSettings() {
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.url,
      STORAGE_KEYS.secret,
      STORAGE_KEYS.include,
    ]);
    const url = (stored[STORAGE_KEYS.url] || "").trim();
    const secret = (stored[STORAGE_KEYS.secret] || "").trim();
    const include =
      typeof stored[STORAGE_KEYS.include] === "boolean" ? stored[STORAGE_KEYS.include] : true;
    return { url, secret, include };
  }

  async function saveSetting(key, value) {
    await chrome.storage.local.set({ [key]: value });
  }

  async function grabPageContent() {
    // Returns { selection, content, truncated, readable }
    const empty = { selection: "", content: "", truncated: false, readable: false };
    if (!currentTab || typeof currentTab.id !== "number") return empty;
    if (isRestrictedUrl(currentTab.url)) return empty;
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: currentTab.id },
        func: extractPageContent,
        args: [CONTENT_LIMIT],
      });
      const r = results && results[0] ? results[0].result : null;
      if (!r) return empty;
      return {
        selection: r.selection || "",
        content: r.content || "",
        truncated: !!r.truncated,
        readable: true,
      };
    } catch {
      return empty;
    }
  }

  // Opens Settings and explains what is missing when the webhook URL or secret is not set.
  function setupMessage(missingUrl, missingSecret) {
    if (missingUrl && missingSecret) return "Add your webhook URL and secret in Settings first.";
    if (missingUrl) return "Add your webhook URL in Settings first.";
    return "Add the webhook secret in Settings first.";
  }

  function showSetup(missingUrl, missingSecret) {
    el.settings.open = true;
    el.setupPrompt.textContent = "Paste " + (
      missingUrl && missingSecret ? "your webhook URL and secret" : missingUrl ? "your webhook URL" : "the webhook secret"
    ) + " from the routine panel.";
    el.setupPrompt.hidden = false;
    (missingUrl ? el.webhookUrl : el.webhookSecret).focus();
  }

  function updateSetupPrompt() {
    const missingUrl = !el.webhookUrl.value.trim();
    const missingSecret = !el.webhookSecret.value.trim();
    if (missingUrl || missingSecret) {
      showSetup(missingUrl, missingSecret);
    } else {
      el.setupPrompt.hidden = true;
    }
  }

  // ---------- sending ----------

  async function send() {
    if (sending) return;

    const webhookUrl = (el.webhookUrl.value || "").trim();
    const secret = (el.webhookSecret.value || "").trim();

    if (!webhookUrl || !secret) {
      showSetup(!webhookUrl, !secret);
      setStatus(setupMessage(!webhookUrl, !secret), "err");
      return;
    }

    sending = true;
    el.sendBtn.disabled = true;
    el.sendBtn.textContent = "Sending…";
    setStatus("");
    setPageNote("");

    try {
      await Promise.all([
        saveSetting(STORAGE_KEYS.url, webhookUrl),
        saveSetting(STORAGE_KEYS.secret, secret),
        saveSetting(STORAGE_KEYS.include, el.includeContent.checked),
      ]);

      let selection = "";
      let content = "";
      let truncated = false;

      if (el.includeContent.checked) {
        const page = await grabPageContent();
        selection = page.selection;
        content = page.content;
        truncated = page.truncated;
        if (!page.readable) {
          setPageNote("This page can't be read by extensions, so only the link, title and note are sent.");
        }
      }

      const payload = {
        url: currentTab ? currentTab.url || "" : "",
        title: currentTab ? currentTab.title || "" : "",
        note: el.note.value.trim(),
        selection,
        content,
        truncated,
        sentAt: new Date().toISOString(),
      };

      let response;
      try {
        response = await fetch(webhookUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + secret,
          },
          body: JSON.stringify(payload),
        });
      } catch (err) {
        throw new Error("Network error: " + (err && err.message ? err.message : String(err)));
      }

      if (response.ok) {
        setStatus("Sent to Grok Bot", "ok");
        el.sendBtn.textContent = "Sent";
        setTimeout(() => window.close(), 1000);
        return; // keep disabled until the popup closes
      }

      let detail = "";
      try {
        detail = (await response.text()).trim();
      } catch {
        detail = "";
      }
      if (detail.length > 300) detail = detail.slice(0, 300) + "…";
      const statusLine =
        "HTTP " + response.status + (response.statusText ? " " + response.statusText : "");
      throw new Error(detail ? statusLine + ": " + detail : statusLine);
    } catch (err) {
      setStatus(err && err.message ? err.message : String(err), "err");
      sending = false;
      el.sendBtn.disabled = false;
      el.sendBtn.textContent = "Send to Grok Bot";
    }
  }

  // ---------- init ----------

  async function init() {
    const [settings, tab] = await Promise.all([loadSettings(), getActiveTab()]);
    currentTab = tab;

    el.webhookUrl.value = settings.url;
    el.webhookSecret.value = settings.secret;
    el.includeContent.checked = settings.include;

    if (tab) {
      el.tabTitle.textContent = tab.title || "(untitled)";
      el.tabUrl.textContent = tab.url || "";
      el.tabUrl.title = tab.url || "";
      el.tabTitle.title = tab.title || "";
      if (settings.include && isRestrictedUrl(tab.url)) {
        setPageNote("This page can't be read by extensions, so only the link, title and note will be sent.");
      }
    } else {
      el.tabTitle.textContent = "No active tab";
      el.tabUrl.textContent = "";
    }

    if (!settings.url || !settings.secret) {
      showSetup(!settings.url, !settings.secret);
    } else {
      el.note.focus();
    }
  }

  // ---------- events ----------

  el.sendBtn.addEventListener("click", send);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      send();
    }
  });

  el.webhookUrl.addEventListener("change", () => {
    const v = el.webhookUrl.value.trim();
    el.webhookUrl.value = v;
    saveSetting(STORAGE_KEYS.url, v);
    updateSetupPrompt();
  });

  el.webhookSecret.addEventListener("change", () => {
    const v = el.webhookSecret.value.trim();
    saveSetting(STORAGE_KEYS.secret, v);
    updateSetupPrompt();
  });

  el.includeContent.addEventListener("change", () => {
    saveSetting(STORAGE_KEYS.include, el.includeContent.checked);
    if (!el.includeContent.checked) setPageNote("");
    else if (currentTab && isRestrictedUrl(currentTab.url)) {
      setPageNote("This page can't be read by extensions, so only the link, title and note will be sent.");
    }
  });

  init().catch((err) => {
    setStatus("Couldn't load: " + (err && err.message ? err.message : String(err)), "err");
  });
})();
