# Proof of Thought: product and technical plan

Proof of Thought is a browser extension that records how a piece of writing was made and produces a summary of how much of it is human-written and how AI helped. This plan records the decisions made so far. The guiding choice is privacy: everything happens on the writer's computer, and nothing is recorded without a yes.

## Decisions for the first release

- **Who it's for:** individual writers (bloggers, journalists, freelancers). Classrooms and publications come later.
- **Editors:** plain text boxes and rich text editors. Google Docs is left out for now.
- **What the extension does:** three things only. It records the session, analyzes it with Chrome's on-device model, and makes a time-lapse video. There are no summary cards, proof files, links or signatures.
- **What a reader sees:** the time-lapse video, if the writer shares it.
- **Server:** none. The extension makes no outside connections.
- **Site access:** none at first. The writer allows each writing site and AI chat site, and can take any away.
- **AI chats:** recorded only in tabs where the writer says yes, into one document, and paused after 30 minutes without writing. The writer can remove any chat.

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
2. **The writing never leaves the device.** The extension makes no outside connections. A video goes out only if the writer shares it.
3. **Off until allowed.** No site is read and no AI chat is recorded until the writer says yes, and every yes can be taken back.
4. **The writer has the last word on the record.** They can review it, change what a chat was for, and remove chats. Removals are shown, not hidden.
5. **Fixed rules, with one judgement.** The percentages come from fixed rules. The on-device model only decides what each AI chat was for, and the writer can change its answer.
6. **One install, no accounts.** No API keys or model configuration are needed. The only setup is allowing the sites the writer uses.

## Architecture

All of the following runs in the browser extension (Chrome, Manifest V3).

1. **Capture.** A content script records `beforeinput`, `input`, selection, paste and undo events in the editor, with time and cursor position. Editors that draw text on a canvas (Google Docs) need their own adapter.
2. **Watch AI tools.** The extension recognises AI chat sites, side panels and in-editor AI suggestions. After the writer agrees for that tab, it records prompts and replies, so a later paste can be matched to them.
3. **Track origin per character.** Each inserted span carries an origin tag that survives later edits.
4. **Classify.** Fixed rules turn the history into the six categories: an accepted correction is spell-checked; a "verify this" chat is fact-checked; a critique followed by the writer's own rewrite is reviewed; overlapping ideas with no copied text is inspired; inserted AI text is generated.
5. **Report and video.** The summary, timeline and AI ledger are built locally. The writer can make a time-lapse video from them.

## Models

| Role | Model | Where it runs | Affects scores? |
|---|---|---|---|
| Spotting AI-inspired text | EmbeddingGemma, one pinned version and compression setting; all-MiniLM-L6-v2 fallback on low-end machines | In the browser (Transformers.js) | Yes |
| Deciding what an AI chat was for | **Gemini Nano**, Chrome's built-in model | In the browser (Prompt API) | Yes: spell-checked, fact-checked and reviewed depend on it |

### Gemini Nano

Gemini Nano is the model for one job: **working out the purpose of each AI chat** (spelling, fact check, review, ideas or drafting). Its answer is used straight away, and the writer can change it.

- **Why Gemini Nano.** It is built into Chrome, so there is nothing to download or configure, and Google says it processes data on the device. It is strong enough for a short, five-way classification of one prompt.
- **What it receives.** Only the prompt the writer typed into the AI chat. Never the keystroke log, the essay or the AI's reply.
- **How it is called.** Check `LanguageModel.availability()` first. If the model is available, create a session with a short fixed system prompt listing the five labels, and ask for one label per chat prompt, constrained to the five values where the API supports a response schema. Run it in the extension's offscreen document or side panel, not the content script.
- **When it is not available** (not Chrome, under about 22 GB of free disk space, a phone or most Chromebooks, or the writer turned it off): keywords decide, and the writer can change the label. Nothing else changes.
- **Optional fallback.** On browsers without Gemini Nano, the writer can opt in to Qwen3 1.7B (Apache 2.0) through WebLLM, an approximately 1 GB download.
- **Setting.** A "Work out what each AI chat was for" switch, on by default.
- **Limits.** Gemini Nano does not judge the text itself. It has a small context window, its version changes when Chrome updates, and it cannot judge the hard cases (whether an idea was borrowed or common).
- **Privacy wording.** The product's promise is about its own code: "Your writing never leaves your device." It does not rely on Google's statements about Gemini Nano. The extension never starts a download of the model.
- **Acceptance test.** Collect about 200 real chat prompts, label them by hand, and run Gemini Nano on them. Keep it if it agrees on about 9 in 10 or better; otherwise drop it and ask the writer to pick. Run the same test on Qwen3 1.7B and a 4B model to check whether either is worth its download.

## User experience decisions

From the [UX options canvas](https://claude.ai/artifact/KcTrd4dvTZwbWSG3HTCoY8):

- **Setup:** recording starts per document, on sites the writer has allowed.
- **While writing:** a quiet status badge in the toolbar; the extension icon always shows when recording is on.
- **When AI text arrives:** the extension asks before recording an AI chat tab. The on-device model labels each chat's purpose, and pasted AI text is matched and tagged automatically.
- **Before sharing:** the writer reviews the record, changes purposes and removes AI chats that do not belong. The report and video say when a chat was removed.
- **What readers see:** the time-lapse video.
- **No screen video.** The replay is rebuilt from the event log.

## No server, cards or proofs

There is nothing of the writer's for us to store, secure or lose.

- **Time-lapse video.** Made on the writer's computer and shared by the writer. It shows the whole text and how it was written; AI prompts and replies appear only as markers. A platform such as YouTube adds a public date the writer cannot change.
- **What was removed.** Version 0.1 sent hashes to DigiCert and OpenTimestamps; version 0.2 removed that because it revealed the writer's internet address and when they wrote. Version 0.3 removed summary cards, the public card page, proof files, signatures and the tamper-evident log behind them. No cards had been shared.
- **What this gives up.** A reader cannot check the figures independently. A video is evidence to watch, not a certificate.
- **Shelved.** [SERVER.md](SERVER.md) is the old design for a server that hosted cards.

## Related services

Other products working on the same question, to watch and compare against:

- [Pangram](https://www.pangram.com) detects AI-generated text from the text alone. Proof of Thought takes the opposite approach: it records how the text was made rather than judging the finished text.
- [iA Writer](https://ia.net/writer) is a writing app that marks which parts of a document were written by the author and which were pasted in, for example from an AI. Proof of Thought does similar tracking in the browser, across editors and AI chat sites.
- [HeyGen Identity Vault](https://help.heygen.com/en/articles/18991470-identity-vault-how-we-protect-your-identity-on-heygen) is HeyGen's help article on how the AI video service protects people's identities on its platform. It is a comparison from the AI-generation side: protecting a person's likeness, where Proof of Thought proves a writer's process. (Not yet read in full; the build environment could not reach the page.)

## Known limits

- Someone can retype an AI draft by hand from another screen, and keystroke timing can be faked. Typing signals make this harder, not impossible.
- AI used on a phone or second computer is not seen.
- "AI-inspired" is a judgement. The report shows the AI reply and the writer's text side by side so readers can judge.

## Open questions

- Product name (see the Naming ideas screen on the canvas). Trademarks and domains have not been checked.
- Gemini Nano acceptance test results.
- Calibration of the "composing" and "transcribing" ranges for typing signals, using consented writing samples.
- When to add Google Docs, which needs a canvas adapter.

## Next steps

Steps 1, 2, 3, 5, 6 and 7 are built in the `extension/` prototype. EmbeddingGemma (step 4) is still to do. [DEVELOPMENT.md](DEVELOPMENT.md) lists the prototype's limits.

1. Extension skeleton: capture in plain text areas and content-editable editors, local event log.
2. AI tool detection and paste matching.
3. Gemini Nano chat-purpose suggestion with the manual fallback.
4. EmbeddingGemma for AI-inspired scoring.
5. Report generation from the real log, using `report/index.html` as the template.
6. Time-lapse video.
7. Access to chosen sites only, in place of every site. Chrome asks about each one.
