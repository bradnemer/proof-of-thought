# Proof of Thought

Homepage: https://bradnemer.github.io/proof-of-thought/

A browser extension that records how a piece of writing was made, including typing, deletions, pauses, rewrites and use of AI tools. It turns that record into a "Proof of Thought" summary of what share of the text is human-written and what share is AI-generated, AI-inspired, AI-reviewed, AI fact-checked or AI spell-checked.

## Contents

- `report/index.html` is a design mock-up of the summary report. It is one self-contained page that uses sample data. Open it in a browser to view it.

- `PLAN.md` is the product and technical plan.

- `SERVER.md` is the design for an optional server (short links, withdrawing cards, assignment links), with public blockchain options and other ways to prove without a server.

- `extension/` is a working prototype of the Chrome extension. See below.

- `card/index.html` is the public summary card page. It is a static page that uses the extension's own card code, so it can be hosted as plain files.

## Try the prototype

1. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension` folder.
3. Open a page with a text box, click into the text, then click the extension icon and press **Start recording**.
4. Write. Use ChatGPT, Claude, Gemini, Copilot, Perplexity or DeepSeek in another tab as you normally would.
5. Click **Open report** in the extension menu. The report shows the breakdown, the text coloured by origin, a timeline, your AI chats, writing signals and integrity checks.
6. Click **Share summary card** in the report and copy the link. Anyone can open it; no extension is needed. To send everything instead, use **Export full proof file**, which a reader checks with **Check someone's proof**.

There is no server of our own, and the extension makes no outside connections: its security policy blocks them. The writing and the record stay in the browser until the writer shares something.

### Hosting the card page

Summary card links point to `https://bradnemer.github.io/proof-of-thought/card/`. To make them open, turn on GitHub Pages for this repository: **Settings → Pages → Deploy from a branch → `main`, `/ (root)`**. The page only serves files. The card itself is inside the link, after the `#`, which browsers do not send to the website. Until Pages is on, **Preview card** in the report opens the same page inside the extension.

### What the prototype does

- Records every edit in plain text boxes and most rich text editors, with its kind: typed, deleted, pasted, dropped, spelling replacement, undo. Changes made by scripts, or made while nothing was recording, are marked as unobserved.
- Records prompts, replies and copies on the AI chat sites above.
- Classifies every character with fixed rules: pasted AI text is AI-generated; the writer's own sentences that reuse an AI reply's ideas are AI-inspired; edits soon after a spelling, fact-check or review chat are counted as those.
- Uses Chrome's built-in Gemini Nano, where available, to suggest what each chat was for. The scores change only when the writer confirms a purpose.
- Hash-chains every event, fingerprints the live text every 30 seconds, and signs exported proofs with a key made on the device. A checker replays a full proof and recomputes the figures.
- Shows the date a proof was signed, by the writer's own clock, and says plainly that no outside service confirms it.
- Makes a replay video to post publicly, for example on YouTube. The video shows the text being written, coloured by origin, with markers where AI chats happened. It ends with the summary and a QR code that opens the signed card. YouTube's publish date then gives a public date that the writer cannot change. The video shows the whole text, so it is only for writing that will be published anyway. AI prompts and replies are never shown.
- Packs a signed summary card into a link of about a kilobyte. The card page checks the signature in the reader's browser, and the reader can paste the text to check it is the version the card covers.

### Prototype limits

- **Dates are not independently confirmed.** Version 0.1 sent a fingerprint of the record to DigiCert and to OpenTimestamps (Bitcoin). Version 0.2 removed both, because they revealed the writer's internet address and writing times. Without them, a determined writer could make up a record and its dates. Cards from version 0.1 still open and their signatures still check out, but their timestamps are no longer checked.
- **A card cannot be withdrawn** once its link is shared.
- **Word overlap stands in for EmbeddingGemma.** AI-inspired scoring uses shared content words, so it misses paraphrases with new vocabulary.
- **Google Docs is not supported.** It draws text on a canvas.
- **Reply capture is generic.** A reply is the text that appears on the chat page after a prompt. Site-specific adapters would be more precise. Copy buttons on chat sites are not seen, but pasting their text is still matched against the reply.
- **AI chats go into every document being recorded.** If a recording is left on, chats that have nothing to do with it are recorded too, and a full proof file includes them. Press Stop when you finish writing, and read a full proof file before you send it.
- **One text box per page** is recorded.
- **Replay videos are recorded in real time.** A video takes as long to make as it lasts: 30 seconds to under 2 minutes.
- **The QR code has not been tried with a phone camera on a YouTube upload.** It is decoded in the tests at full resolution. It has about 9 pixels per module at 1080p, which should survive YouTube's compression, but this is unconfirmed.

### Security

- Web pages, and the recorder that runs inside them, cannot read the extension's storage. A page can add edits only to a record made on its own site, only the AI chat sites can add chats, and no page can list, sign, export or delete records.
- The signing key is a non-extractable key in the extension's own database. It can sign, but cannot be read out. A key from version 0.1 is moved there the first time version 0.2 runs, and the readable copy is deleted.
- The record keeps the site's name, not the full address of the page. Records made with version 0.1 still contain full addresses, because removing them would break the record.
- Proof files and card links are treated as untrusted: figures must be plain numbers, and a link that unpacks to more than 256 KB is refused.

### Tests

```bash
cd extension && npm install && npm test
```

`npm install` fetches one test-only package (`jsqr`, to read the QR code in the video); the extension itself has no dependencies to install.

The end-to-end test loads the extension into Chromium with Playwright, records a session on a local test page with a fake AI chat, and checks the report and a signed proof:

```bash
cd extension && node test/e2e/run.mjs
```
