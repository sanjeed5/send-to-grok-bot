// Send to Grok Bot: popup logic. Page content is extracted with Defuddle (vendor/defuddle.js),
// falling back to plain text.
(() => {
  "use strict";

  const CONTENT_LIMIT = 20000;
  const SELECTION_LIMIT = 10000;
  const NOTE_LIMIT = 5000;
  const TITLE_LIMIT = 1000;
  const URL_LIMIT = 4000;
  const META_LIMIT = 1000;
  const WEBHOOK_HOST = "api2.cursor.sh";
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

  // Accepts only https://api2.cursor.sh/... with no embedded credentials. Returns the normalized URL or "".
  function normalizeWebhookUrl(raw) {
    let u;
    try {
      u = new URL((raw || "").trim());
    } catch {
      return "";
    }
    if (u.protocol !== "https:" || u.hostname !== WEBHOOK_HOST) return "";
    if (u.username || u.password || u.port) return "";
    return u.href;
  }

  function cap(text, limit) {
    text = typeof text === "string" ? text : "";
    return text.length > limit ? text.slice(0, limit) : text;
  }

  // Runs inside the page (injected via chrome.scripting.executeScript). Must be self-contained.
  // Uses Defuddle (loaded just before by files: ["vendor/defuddle.js"]) and converts its cleaned
  // HTML to Markdown. Returns content "" if Defuddle is missing, throws, or finds nothing.
  function extractWithDefuddle(limit, selectionLimit, metaLimit) {
    const out = { selection: getSelectionText().slice(0, selectionLimit), content: "", truncated: false, meta: {} };

    function getSelectionText() {
      try {
        const sel = window.getSelection();
        return sel ? sel.toString().trim() : "";
      } catch {
        return "";
      }
    }

    // Minimal HTML -> Markdown for Defuddle's cleaned HTML.
    function htmlToMarkdown(html, baseUrl) {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const abs = (href) => {
        try {
          return new URL(href, baseUrl).href;
        } catch {
          return href;
        }
      };
      const NESTED = "p,div,section,article,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,table";

      function inline(node) {
        let s = "";
        for (const c of node.childNodes) {
          if (c.nodeType === 3) {
            s += c.nodeValue.replace(/\s+/g, " ");
          } else if (c.nodeType === 1) {
            const t = c.tagName;
            const inner = () => inline(c).trim();
            if (t === "BR") s += "\n";
            else if (t === "STRONG" || t === "B") s += inner() ? "**" + inner() + "**" : "";
            else if (t === "EM" || t === "I") s += inner() ? "*" + inner() + "*" : "";
            else if (t === "CODE") s += "\u0060" + c.textContent + "\u0060";
            else if (t === "A" && c.getAttribute("href") && inner()) s += "[" + inner() + "](" + abs(c.getAttribute("href")) + ")";
            else if (t === "IMG" && c.getAttribute("src")) s += "![" + (c.getAttribute("alt") || "") + "](" + abs(c.getAttribute("src")) + ")";
            else if (t !== "SCRIPT" && t !== "STYLE" && t !== "NOSCRIPT") s += inline(c);
          }
        }
        return s;
      }

      function list(node, depth) {
        const lines = [];
        let n = 1;
        for (const li of node.children) {
          if (li.tagName !== "LI") continue;
          const clone = li.cloneNode(true);
          const subs = [...clone.querySelectorAll(":scope > ul, :scope > ol")];
          subs.forEach((s) => s.remove());
          const marker = node.tagName === "OL" ? n++ + ". " : "- ";
          lines.push("  ".repeat(depth) + marker + inline(clone).trim().replace(/\s*\n\s*/g, " "));
          subs.forEach((s) => lines.push(list(s, depth + 1)));
        }
        return lines.join("\n");
      }

      function blocks(node) {
        const out = [];
        for (const c of node.childNodes) {
          if (c.nodeType === 3) {
            const s = c.nodeValue.replace(/\s+/g, " ").trim();
            if (s) out.push(s);
            continue;
          }
          if (c.nodeType !== 1) continue;
          const t = c.tagName;
          if (/^H[1-6]$/.test(t)) out.push("#".repeat(+t[1]) + " " + inline(c).trim());
          else if (t === "UL" || t === "OL") out.push(list(c, 0));
          else if (t === "BLOCKQUOTE")
            out.push(blocks(c).join("\n\n").split("\n").map((l) => ("> " + l).trimEnd()).join("\n"));
          else if (t === "PRE") out.push("\u0060\u0060\u0060\n" + c.textContent.replace(/\n$/, "") + "\n\u0060\u0060\u0060");
          else if (t === "HR") out.push("---");
          else if (t === "SCRIPT" || t === "STYLE" || t === "NOSCRIPT") continue;
          else if (c.querySelector(NESTED)) out.push(...blocks(c));
          else {
            const s = inline(c).trim();
            if (s) out.push(s);
          }
        }
        return out.filter(Boolean);
      }

      return blocks(doc.body).join("\n\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    }

    try {
      const D = window.Defuddle && (window.Defuddle.default || window.Defuddle);
      if (typeof D !== "function") return out;
      const res = new D(document, { url: location.href }).parse();
      if (!res || !res.content) return out;
      const md = htmlToMarkdown(res.content, location.href);
      const capped = md.length > limit;
      out.content = capped ? md.slice(0, limit) : md;
      out.truncated = capped;
      for (const k of ["author", "published", "site", "description"]) {
        if (typeof res[k] === "string" && res[k].trim()) out.meta[k] = res[k].trim().slice(0, metaLimit);
      }
    } catch {
      out.content = "";
    }
    return out;
  }

  // Fallback: plain text of the readable page (article, else main, else body). Self-contained.
  function extractPlainText(limit, selectionLimit) {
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

    return { selection: selection.slice(0, selectionLimit), content: text, truncated };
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

  async function runInTab(options) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: currentTab.id },
        ...options,
        world: "ISOLATED",
      });
      return results && results[0] && results[0].result ? results[0].result : null;
    } catch {
      return null;
    }
  }

  // Returns { selection, content, truncated, readable, extractor, meta }
  async function grabPageContent() {
    const empty = { selection: "", content: "", truncated: false, readable: false, extractor: "", meta: {} };
    if (!currentTab || typeof currentTab.id !== "number") return empty;
    if (isRestrictedUrl(currentTab.url)) return empty;

    await runInTab({ files: ["vendor/defuddle.js"] });
    const d = await runInTab({
      func: extractWithDefuddle,
      args: [CONTENT_LIMIT, SELECTION_LIMIT, META_LIMIT],
    });
    if (d && d.content) {
      return { ...empty, ...d, readable: true, extractor: "defuddle" };
    }

    const p = await runInTab({ func: extractPlainText, args: [CONTENT_LIMIT, SELECTION_LIMIT] });
    if (!p) return empty;
    return {
      ...empty,
      selection: p.selection || (d && d.selection) || "",
      content: p.content || "",
      truncated: !!p.truncated,
      readable: true,
      extractor: p.content ? "plain" : "",
    };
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

    const validUrl = normalizeWebhookUrl(webhookUrl);

    if (!validUrl || !secret) {
      showSetup(!validUrl, !secret);
      setStatus(
        webhookUrl && !validUrl
          ? "Webhook URL must be https://api2.cursor.sh/… with no username or password."
          : setupMessage(!validUrl, !secret),
        "err"
      );
      return;
    }

    sending = true;
    el.sendBtn.disabled = true;
    el.sendBtn.textContent = "Sending…";
    setStatus("");
    setPageNote("");

    try {
      await Promise.all([
        saveSetting(STORAGE_KEYS.url, validUrl),
        saveSetting(STORAGE_KEYS.secret, secret),
        saveSetting(STORAGE_KEYS.include, el.includeContent.checked),
      ]);

      const page = el.includeContent.checked
        ? await grabPageContent()
        : { selection: "", content: "", truncated: false, readable: true, extractor: "", meta: {} };
      if (el.includeContent.checked && !page.readable) {
        setPageNote("This page can't be read by extensions, so only the link, title and note are sent.");
      }

      const payload = {
        url: cap(currentTab ? currentTab.url : "", URL_LIMIT),
        title: cap(currentTab ? currentTab.title : "", TITLE_LIMIT),
        note: cap(el.note.value.trim(), NOTE_LIMIT),
        selection: cap(page.selection, SELECTION_LIMIT),
        content: page.content,
        truncated: page.truncated,
        sentAt: new Date().toISOString(),
      };
      if (page.extractor) {
        payload.extractor = page.extractor;
        Object.assign(payload, page.meta);
      }

      let response;
      try {
        response = await fetch(validUrl, {
          method: "POST",
          redirect: "error",
          credentials: "omit",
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
      if (secret) detail = detail.split(secret).join("[redacted]");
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

    const storedUrlOk = !!normalizeWebhookUrl(settings.url);
    if (!storedUrlOk || !settings.secret) {
      showSetup(!storedUrlOk, !settings.secret);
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
    const valid = normalizeWebhookUrl(v);
    if (v && !valid) {
      setStatus("Webhook URL must be https://api2.cursor.sh/… with no username or password.", "err");
      return; // don't save an invalid URL
    }
    el.webhookUrl.value = valid || v;
    saveSetting(STORAGE_KEYS.url, valid);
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
