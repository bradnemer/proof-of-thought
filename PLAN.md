# Proof of Thought: product and technical plan

Proof of Thought is a browser extension that records how a piece of writing was made and produces a summary of how much of it is human-written and how AI helped. This plan records the decisions made so far.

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
5. **Seal.** Events are hash-chained and signed with a key created on the device. Every few minutes the chain head (a hash only) is sent to a timestamp service, which proves the record grew gradually and was not made up afterwards.
6. **Report.** The summary, timeline and AI ledger are built locally. The writer chooses a disclosure level (badge, summary or full replay) before sharing.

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

- **Setup:** recording starts per document for individuals; classrooms and publications use assignment links that state the AI rules.
- **While writing:** a quiet status badge in the toolbar; the extension icon always shows when recording is on.
- **When AI text arrives:** the writer labels each AI chat's purpose (pre-filled by Gemini Nano), and pasted AI text is matched and tagged automatically as a safety net.
- **Before sharing:** the writer reviews the record, can add notes to AI events, and chooses badge, summary or full replay. Sessions can be deleted but never edited.
- **What readers see:** a byline badge, a summary card, or a "Writing facts" label for print.
- **Checking:** anyone can paste the text or enter a code to verify it. Partial or edited proofs say exactly what is wrong.
- **No screen video.** The replay is rebuilt from the event log.

## What needs a server

- Storage for share links (only the summary the writer shared).
- Issuing assignment links.
- The timestamp service (receives hashes only).
- An offline mode without these gives weaker proofs, and the report says so.

## Known limits

- Someone can retype an AI draft by hand from another screen, and keystroke timing can be faked. Typing signals and timestamps make this harder, not impossible.
- AI used on a phone or second computer is not seen.
- "AI-inspired" is a judgement. The report shows the AI reply and the writer's text side by side so readers can judge.

## Open questions

- Product name (see the Naming ideas screen on the canvas). Trademarks and domains have not been checked.
- Gemini Nano acceptance test results.
- Calibration of the "composing" and "transcribing" ranges for typing signals, using consented writing samples.
- Which editors to support first (Google Docs needs a canvas adapter).

## Next steps

Steps 1, 2, 3 and 5 are built in the `extension/` prototype, along with signing and offline verification from step 6. EmbeddingGemma (step 4), timestamping and sharing links are still to do. The README lists the prototype's limits.


1. Extension skeleton: capture in plain text areas and content-editable editors, local event log, hash chain.
2. AI tool detection and paste matching.
3. Gemini Nano chat-purpose suggestion with the manual fallback.
4. EmbeddingGemma for AI-inspired scoring.
5. Report generation from the real log, using `report/index.html` as the template.
6. Timestamping, sharing and verification.
