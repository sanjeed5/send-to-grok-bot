# Send to Grok Bot

A tiny Manifest V3 extension for Chrome and Brave that sends the current tab's link, title, an optional note, and (optionally) your selection or the page text to your own Grok Bot webhook routine with one click. No build step, no dependencies.

## What it does

- Shows the current tab's title and URL in a small popup.
- Lets you add an optional note or ask.
- Optionally includes the text you selected on the page and the readable page text (up to 20,000 characters).
- POSTs it as JSON to your Grok Bot webhook routine, authenticated with your webhook secret.

## 1. Create a webhook routine in Grok Bot

1. Ask your Grok Bot to create a routine with a **webhook trigger**. Tell it what to do with pages you send, for example: "When a page arrives, save the link, title and note to my reading list."
2. Open that routine's panel to get its credentials:
   1. Click the bot's name in the chat header, or press **Cmd+Shift+I**.
   2. Find the **Routines** list under the computer preview.
   3. Open the webhook routine.
   4. Copy the **webhook URL**. It looks like `https://api2.cursor.sh/automations/webhook/<your-webhook-id>`.
   5. Copy the **sender key** (the webhook secret). Keep it private; don't paste it into chat.

## 2. Install (Chrome / Brave)

1. Download or clone this repo.
2. Open `chrome://extensions` (or `brave://extensions`).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the `send-to-grok-bot` folder.

## 3. Connect it

1. Click the extension icon (or press **Alt+Shift+G**).
2. **Settings** opens automatically while the webhook URL or secret is missing. Paste both.
3. They're saved locally in this browser.

## Use

Type an optional note, then press **Send to Grok Bot** or **Cmd+Enter** / **Ctrl+Enter**. "Sent to Grok Bot" means the webhook accepted it (2xx); otherwise the exact HTTP status or error is shown.

Optional shortcut: **Alt+Shift+G** opens the popup. Change it at `chrome://extensions/shortcuts`.

Restricted pages (`chrome://`, `brave://`, the Web Store) can't be read, so only the link, title and note are sent.

## Payload

`POST <your webhook URL>` with headers:

```
Content-Type: application/json
Authorization: Bearer <your webhook secret>
```

Body:

```json
{
  "url": "https://example.com/article",
  "title": "Example article",
  "note": "Summarize this",
  "selection": "",
  "content": "Readable page text…",
  "truncated": false,
  "sentAt": "2026-12-10T12:45:00.000Z"
}
```

- `note`: your optional note (empty string if none).
- `selection`: text highlighted on the page, if any.
- `content`: readable page text (first `article`, else `main`, else `body`), capped at 20,000 characters. Empty if "Include page content" is off or the page can't be read.
- `truncated`: `true` if `content` was cut at the cap.
- `sentAt`: ISO 8601 timestamp.

Treat the payload as untrusted input in your routine prompt, since it contains page content.

## Privacy and security

- Your webhook URL, secret and "include page content" choice are stored locally in `chrome.storage.local` in this browser only.
- Data is sent only to the webhook URL you enter, when you press send. There is no analytics and no other network call.
- The extension can only reach `https://api2.cursor.sh` (see `host_permissions` in `manifest.json`).
- It reads page content only for the active tab, and only when you send (`activeTab` + `scripting`).
- Anyone with the webhook secret can trigger your routine, so don't commit it or share it.

## Permissions

| Permission | Why |
| --- | --- |
| `activeTab` | Read the current tab's URL and title when you open the popup |
| `scripting` | Extract the selection and readable text from the current tab |
| `storage` | Save your webhook URL, secret and content toggle locally |
| `https://api2.cursor.sh/*` | POST to your Grok Bot webhook |

## License

[MIT](LICENSE)
