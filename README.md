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

There is no server of our own. The writing and the record stay in the browser. The only thing sent anywhere is a fingerprint (hash) of the record, at the end of each writing session, to DigiCert's public timestamp service, and to free OpenTimestamps calendars that record it in Bitcoin. Both can be turned off in the extension menu.

### Hosting the card page

Summary card links point to `https://bradnemer.github.io/proof-of-thought/card/`. To make them open, turn on GitHub Pages for this repository: **Settings → Pages → Deploy from a branch → `main`, `/ (root)`**. The page only serves files. The card itself is inside the link, after the `#`, which browsers do not send to the website. Until Pages is on, **Preview card** in the report opens the same page inside the extension.

### What the prototype does

- Records every edit in plain text boxes and most rich text editors, with its kind: typed, deleted, pasted, dropped, spelling replacement, undo. Changes made by scripts, or made while nothing was recording, are marked as unobserved.
- Records prompts, replies and copies on the AI chat sites above.
- Classifies every character with fixed rules: pasted AI text is AI-generated; the writer's own sentences that reuse an AI reply's ideas are AI-inspired; edits soon after a spelling, fact-check or review chat are counted as those.
- Uses Chrome's built-in Gemini Nano, where available, to suggest what each chat was for. The scores change only when the writer confirms a purpose.
- Hash-chains every event, fingerprints the live text every 30 seconds, and signs exported proofs with a key made on the device. A checker replays a full proof and recomputes the figures.
- Timestamps the record at the end of each writing session (on Stop, when a new session starts, or after 10 quiet minutes) and when you share. Each timestamp is a standard RFC 3161 token. The card page checks it offline, and the service's certificate chain must end at a pinned root (DigiCert Trusted Root G4).
- Makes a replay video to post publicly, for example on YouTube. The video shows the text being written, coloured by origin, with markers where AI chats happened. It ends with the summary and a QR code that opens the signed card. YouTube's publish date then gives a public date that the writer cannot change. The video shows the whole text, so it is only for writing that will be published anyway. AI prompts and replies are never shown.
- Anchors the same fingerprint in Bitcoin through OpenTimestamps, hidden behind a random number so the calendars never see it. A few hours later the extension fetches the path to the Bitcoin block and that block's 80-byte header. The card page checks the path and the header's proof of work offline, then asks blockstream.info or mempool.space whether the block is in Bitcoin's main chain (only the block number is sent). Anchors sit outside the signature, because they prove themselves, so they can be added after signing. Anchor files use the standard .ots format and can also be checked with the `ots` command-line tool.
- Packs a signed summary card into a link of a few kilobytes. The card page checks the signature and timestamp in the reader's browser, and the reader can paste the text to check it is the version the card covers.

### Prototype limits

- **The live timestamp service is untested.** The build environment could not reach DigiCert, so timestamping was tested against a local test authority made with openssl. The first real stamp should be checked by hand. If DigiCert's chain does not end at the pinned root, cards will show the timestamp as from an unrecognised service.
- **Bitcoin anchoring is untested against live calendars.** The build environment could not reach the calendars or block explorers. The code reads and writes the .ots format byte for byte like the reference library, and checks the OpenTimestamps project's own example against the real header of Bitcoin block 358391; the full flow was tested against local stand-ins. Anchors complete hours later, so a card shared straight after writing carries only the RFC 3161 timestamp.
- **Card links are long.** Expect several kilobytes, mostly the timestamp's certificates. A card cannot be withdrawn once its link is shared.
- **Word overlap stands in for EmbeddingGemma.** AI-inspired scoring uses shared content words, so it misses paraphrases with new vocabulary.
- **Google Docs is not supported.** It draws text on a canvas.
- **Reply capture is generic.** A reply is the text that appears on the chat page after a prompt. Site-specific adapters would be more precise. Copy buttons on chat sites are not seen, but pasting their text is still matched against the reply.
- **The signing key can be exported.** It is kept in extension storage. The product should use a non-extractable key.
- **One text box per page** is recorded.
- **Replay videos are recorded in real time.** A video takes as long to make as it lasts: 30 seconds to under 2 minutes. Video cards leave out the timestamp to fit in a QR code.
- **The QR code has not been tried with a phone camera on a YouTube upload.** It is decoded in the tests at full resolution. It has about 9 pixels per module at 1080p, which should survive YouTube's compression, but this is unconfirmed.

### Tests

```bash
cd extension && npm install && npm test
```

`npm install` fetches one test-only package (`jsqr`, to read the QR code in the video); the extension itself has no dependencies to install.

The end-to-end test loads the extension into Chromium with Playwright, records a session on a local test page with a fake AI chat, and checks the report and a signed proof:

```bash
cd extension && node test/e2e/run.mjs
```
