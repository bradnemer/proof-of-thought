# Proof of Thought

A browser extension that records how a piece of writing was made, including typing, deletions, pauses, rewrites and use of AI tools. It turns that record into a "Proof of Thought" summary of what share of the text is human-written and what share is AI-generated, AI-inspired, AI-reviewed, AI fact-checked or AI spell-checked.

## Contents

- `report/index.html` is a design mock-up of the summary report. It is one self-contained page that uses sample data. Open it in a browser to view it.

- `PLAN.md` is the product and technical plan.

- `extension/` is a working prototype of the Chrome extension. See below.

## Try the prototype

1. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension` folder.
3. Open a page with a text box, click into the text, then click the extension icon and press **Start recording**.
4. Write. Use ChatGPT, Claude, Gemini, Copilot, Perplexity or DeepSeek in another tab as you normally would.
5. Click **Open report** in the extension menu. The report shows the breakdown, the text coloured by origin, a timeline, your AI chats, writing signals and integrity checks.
6. Export a signed proof from the report. Anyone with the extension can check it with **Check someone's proof**.

Everything stays in the browser. Nothing is sent to a server.

### What the prototype does

- Records every edit in plain text boxes and most rich text editors, with its kind: typed, deleted, pasted, dropped, spelling replacement, undo. Changes made by scripts, or made while nothing was recording, are marked as unobserved.
- Records prompts, replies and copies on the AI chat sites above.
- Classifies every character with fixed rules: pasted AI text is AI-generated; the writer's own sentences that reuse an AI reply's ideas are AI-inspired; edits soon after a spelling, fact-check or review chat are counted as those.
- Uses Chrome's built-in Gemini Nano, where available, to suggest what each chat was for. The scores change only when the writer confirms a purpose.
- Hash-chains every event, fingerprints the live text every 30 seconds, and signs exported proofs with a key made on the device. A checker replays a full proof and recomputes the figures.

### Prototype limits

- **No timestamps.** Proofs are not yet anchored to a timestamp service, so they cannot show when the writing happened.
- **Word overlap stands in for EmbeddingGemma.** AI-inspired scoring uses shared content words, so it misses paraphrases with new vocabulary.
- **Google Docs is not supported.** It draws text on a canvas.
- **Reply capture is generic.** A reply is the text that appears on the chat page after a prompt. Site-specific adapters would be more precise. Copy buttons on chat sites are not seen, but pasting their text is still matched against the reply.
- **The signing key can be exported.** It is kept in extension storage. The product should use a non-extractable key.
- **One text box per page** is recorded.

### Tests

```bash
cd extension && npm test
```

The end-to-end test loads the extension into Chromium with Playwright, records a session on a local test page with a fake AI chat, and checks the report and a signed proof:

```bash
cd extension && node test/e2e/run.mjs
```
