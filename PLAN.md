# Proof of Thought: product and technical plan

Proof of Thought is a browser extension that records how a piece of writing was made and produces a summary of how much of it is human-written and how AI helped. This plan records the decisions made so far.

## Decisions for the first release

- **Who it's for:** individual writers (bloggers, journalists, freelancers). Classrooms and publications come later.
- **Editors:** plain text boxes and rich text editors. Google Docs is left out for now.
- **What a reader sees:** a summary card, shared as a self-contained link or as a proof file. Writers can also post a replay video that ends with the card's QR code.
- **Server:** none of our own. Summary cards travel inside the link and are checked on a static page. Timestamps send a hash only, once per writing session, to an RFC 3161 service and to OpenTimestamps for a Bitcoin anchor.

## What it measures

Every character of the final text is put in one of six categories:

| Category | Meaning |
|---|---|
| Human written | Typed by the writer with no AI involved |
| AI spell-checked | Spelling or grammar fixes suggested by AI and accepted |
| AI fact-checked | Claims the writer asked AI to verify, then corrected by hand |
| AI reviewed | Rewritten by the writer after AI critique; the words are theirs |
| AI-inspired | Typed by the writer after reading AI output on the same idea |
| AI-generated | Inserted from AI output, edited or not |

Alongside these, the report shows process signals (revision ratio, thinking pauses, typing bursts, out-of-order edits, paste events) and how much of the text was observed while it was written.

## Principles

1. **Evidence, not proof.** The report never claims certainty. It shows what was observed and what was not.
2. **The writing never leaves the device.** Only fingerprints (hashes) for timestamps and the summary the writer chooses to share go out.
3. **The writer sees everything first.** Nothing is shared until the writer has reviewed it.
4. **Scores are reproducible.** The percentages come from fixed rules and one pinned embedding model, so every device and every checker gets the same numbers. No LLM output feeds the scores.
5. **One install, no setup.** No accounts, API keys or model configuration are needed to get a report.

## Architecture

All of the following runs in the browser extension (Chrome, Manifest V3).

1. **Capture.** A content script records `beforeinput`, `input`, selection, paste and undo events in the editor, with time and cursor position. Editors that draw text on a canvas (Google Docs) need their own adapter.
2. **Watch AI tools.** The extension recognises AI chat sites, side panels and in-editor AI suggestions. It records the writer's prompts, and hashes each AI reply so a later paste can be matched to it.
3. **Track origin per character.** Each inserted span carries an origin tag that survives later edits.
4. **Classify.** Fixed rules turn the history into the six categories: an accepted correction is spell-checked; a "verify this" chat is fact-checked; a critique followed by the writer's own rewrite is reviewed; overlapping ideas with no copied text is inspired; inserted AI text is generated.
5. **Seal.** Events are hash-chained and signed with a key created on the device. At the end of each writing session, and at export, the chain head (a hash only) is sent to a public timestamp service. This shows the record grew session by session and was not made up afterwards. Writers can turn timestamps off; proofs then say they are not timestamped.
6. **Report.** The summary, timeline and AI ledger are built locally. The writer shares a summary card link, or a full proof file that a reader can replay.

## Models

| Role | Model | Where it runs | Affects scores? |
|---|---|---|---|
| Spotting AI-inspired text | EmbeddingGemma, one pinned version and compression setting; all-MiniLM-L6-v2 fallback on low-end machines | In the browser (Transformers.js) | Yes |
| Suggesting what an AI chat was for | **Gemini Nano**, Chrome's built-in model | In the browser (Prompt API) | No |
| Optional deeper review for a teacher or editor | Claude Opus 5.5 | Cloud, on the reader's side, only for proofs shared at full-replay level | No |

### Gemini Nano

Gemini Nano is the model for one job: **suggesting the purpose of each AI chat** (spelling, fact check, review, ideas or drafting). The writer always confirms or corrects the suggestion.

- **Why Gemini Nano.** It is built into Chrome, so there is nothing to download or configure, and Google says it processes data on the device. It is strong enough for a short, five-way classification of one prompt.
- **What it receives.** Only the prompt the writer typed into the AI chat. Never the keystroke log, the essay or the AI's reply.
- **How it is called.** Check `LanguageModel.availability()` first. If the model is available, create a session with a short fixed system prompt listing the five labels, and ask for one label per chat prompt, constrained to the five values where the API supports a response schema. Run it in the extension's offscreen document or side panel, not the content script.
- **When it is not available** (not Chrome, under about 22 GB of free disk space, a phone or most Chromebooks, or the writer turned it off): the writer picks the label from a list. Nothing else changes.
- **Optional fallback.** On browsers without Gemini Nano, the writer can opt in to Qwen3 1.7B (Apache 2.0) through WebLLM, an approximately 1 GB download.
- **Setting.** A "Suggest chat purposes on this device" switch, on by default for individuals and off by default under assignment links from teachers and editors.
- **Limits.** Gemini Nano is never used for scoring. It has a small context window, its version changes when Chrome updates, and it cannot judge the hard cases (whether an idea was borrowed or common). Those go to the optional cloud review.
- **Privacy wording.** The product's promise is about its own code: "Your writing never leaves your device." It does not rely on Google's statements about Gemini Nano.
- **Acceptance test.** Collect about 200 real chat prompts, label them by hand, and run Gemini Nano on them. Keep it if it agrees on about 9 in 10 or better; otherwise drop it and ask the writer to pick. Run the same test on Qwen3 1.7B and a 4B model to check whether either is worth its download.

## User experience decisions

From the [UX options canvas](https://claude.ai/artifact/KcTrd4dvTZwbWSG3HTCoY8):

- **Setup:** recording starts per document for individuals; classrooms and publications (later) would use assignment links that state the AI rules.
- **While writing:** a quiet status badge in the toolbar; the extension icon always shows when recording is on.
- **When AI text arrives:** the writer labels each AI chat's purpose (pre-filled by Gemini Nano), and pasted AI text is matched and tagged automatically as a safety net.
- **Before sharing:** the writer reviews the record, can add notes to AI events, and chooses a summary card link or a full proof file. Sessions can be deleted but never edited.
- **What readers see:** a summary card (option B). A byline badge that links to the card, and a "Writing facts" label for print, can follow.
- **Checking:** anyone can open the card link, and paste the text to check it is the version the card covers. Partial or edited proofs say exactly what is wrong.
- **No screen video.** The replay is rebuilt from the event log.

## No server of our own

The first release runs without a server we operate, so there is nothing of the writer's for us to store, secure or lose.

- **Summary card links.** The extension signs the summary, compresses it and puts it after the `#` in a link to a static checking page. Browsers do not send that part of a link to the website, so the page's host sees only that someone opened it. The page checks the signature and timestamp in the reader's browser. Readers do not need the extension. The page can be hosted as plain files, for example on GitHub Pages from this repository.
- **What this gives up.** Links are long (several kilobytes, mostly the timestamp's certificates). A card cannot be withdrawn once the link is shared. There are no view counts.
- **Timestamps.** The extension sends only a SHA-256 hash of the record to a public RFC 3161 timestamp service (DigiCert's by default). The hash reveals nothing about the text. The service does see the writer's internet address and when they finished a session, which is why stamps are sent per session and not every few minutes. The service's certificate chain is checked against root certificates pinned in the extension and the checking page.
- **Bitcoin anchors.** The same hash, combined with a random number so the calendars cannot recognise it, goes to free OpenTimestamps calendars. They put many hashes into one Bitcoin transaction. Hours later the extension upgrades the anchor with the path to the block, prunes it to that one path, and stores the block's header. Readers check the path and the header's proof of work with no network, and the card page also asks a block explorer whether the block is in the main chain. This gives a second date that depends on no company's certificates. Anchors are outside the signature because they prove themselves, so they can complete after signing.
- **Replay video.** For writing that will be published anyway, the extension can make a sped-up replay video for YouTube or similar. It ends with the summary and a QR code holding a compact signed card. The platform's publish date is a public date the writer cannot change, which stands in for a timestamp. The video publishes the whole text and how it was written; AI prompts and replies are shown only as markers. A video is evidence for people to watch; only the signed card it links to can be checked.
- **Proof files.** A writer can send the full proof file instead. A reader checks it with the extension's checking page, which replays every event.
- **Later, if needed.** Assignment links for teachers and editors, and short links, would need a small server. Neither is needed for individual writers. [SERVER.md](SERVER.md) describes that server, public blockchain options and more ways to prove without a server.

## Related services

Other products working on the same question, to watch and compare against:

- [Pangram](https://www.pangram.com) detects AI-generated text from the text alone. Proof of Thought takes the opposite approach: it records how the text was made rather than judging the finished text.
- [iA Writer](https://ia.net/writer) is a writing app that marks which parts of a document were written by the author and which were pasted in, for example from an AI. Proof of Thought does similar tracking in the browser, across editors and AI chat sites, and adds signed, checkable proofs.
- [HeyGen Identity Vault](https://help.heygen.com/en/articles/18991470-identity-vault-how-we-protect-your-identity-on-heygen) is HeyGen's help article on how the AI video service protects people's identities on its platform. It is a comparison from the AI-generation side: protecting a person's likeness, where Proof of Thought proves a writer's process. (Not yet read in full; the build environment could not reach the page.)

## Known limits

- Someone can retype an AI draft by hand from another screen, and keystroke timing can be faked. Typing signals and timestamps make this harder, not impossible.
- AI used on a phone or second computer is not seen.
- "AI-inspired" is a judgement. The report shows the AI reply and the writer's text side by side so readers can judge.

## Open questions

- Product name (see the Naming ideas screen on the canvas). Trademarks and domains have not been checked.
- Gemini Nano acceptance test results.
- Calibration of the "composing" and "transcribing" ranges for typing signals, using consented writing samples.
- When to add Google Docs, which needs a canvas adapter.

## Next steps

Steps 1, 2, 3, 5 and 6 are built in the `extension/` prototype. EmbeddingGemma (step 4) is still to do. The README lists the prototype's limits.

1. Extension skeleton: capture in plain text areas and content-editable editors, local event log, hash chain.
2. AI tool detection and paste matching.
3. Gemini Nano chat-purpose suggestion with the manual fallback.
4. EmbeddingGemma for AI-inspired scoring.
5. Report generation from the real log, using `report/index.html` as the template.
6. Timestamping, summary card links and verification, with no server of our own.
