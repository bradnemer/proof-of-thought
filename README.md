# Proof of Thought

Homepage: https://bradnemer.github.io/proof-of-thought/

A browser extension that records how a piece of writing was made, including typing, deletions, pauses, rewrites and use of AI tools. It turns that record into a "Proof of Thought" summary of what share of the text is human-written and what share is AI-generated, AI-inspired, AI-reviewed, AI fact-checked or AI spell-checked.

It does three things: records a writing session, analyzes it on your computer, and makes a time-lapse video.

## Privacy by design

- **No outside connections.** There is no server and no account, and the extension's security policy blocks it from connecting to anything outside the browser.
- **No access until you give it.** It starts with access to no website. You allow each writing site and AI chat site, and can remove any of them.
- **It asks before recording AI chats.** Each AI chat tab needs its own yes. A panel shows while it records, with a **Stop** button. Recording pauses after 30 minutes without writing.
- **You can change your mind.** Remove any AI chat and it is deleted for good. The report and video say that one was removed.
- **Analysis stays on your computer.** Fixed rules work out the percentages. Chrome's built-in model, Gemini Nano, only works out what each chat was for.
- **You choose what to share.** The time-lapse video is the only thing there is to share. It shows your whole text, and warns you first.

## Contents

- `report/index.html` is a design mock-up of the summary report. It is one self-contained page that uses sample data. Open it in a browser to view it.

- `PLAN.md` is the product and technical plan.

- `SERVER.md` is a shelved design for a server that hosted summary cards. The extension no longer has cards, so nothing here is planned.

- `fonts/` holds the Red Hat fonts the website uses, so visitors' browsers do not contact Google.

- `extension/` is a working prototype of the Chrome extension. See below.

## Try the prototype

1. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension` folder.
3. Open a page with a text box, click into the text, then click the extension icon and press **Start recording**. The first time on each site, Chrome asks you to allow it; recording starts once you do.
4. In the extension menu, turn on the AI chat sites you use. Chrome asks to allow each.
5. Write. Use ChatGPT, Claude, Gemini, Copilot, Perplexity or DeepSeek in another tab as you normally would. A small panel asks whether to record the chats in that tab; choose **Record** or **Not now**.
6. Click **Open report** in the extension menu. The report shows the breakdown, the text coloured by origin, a timeline, your AI chats, writing signals and how complete the record is.
7. Click **Make time-lapse video** in the report, then download the video.

## Coming from an earlier version

Check your version at `chrome://extensions`. The current one is 0.4.0.

### Remove it completely and reinstall

This permanently deletes every recording and report. They cannot be exported, so make any time-lapse video you want to keep first.

1. Open `chrome://extensions`, find Proof of Thought, and click **Remove**, then **Remove** again. If more than one copy is listed, remove each. This deletes its recordings, settings, the signing key that versions 0.1 and 0.2 kept, and its access to websites.
2. Delete the old `proof-of-thought-main` folder and the ZIP file. Chrome does not delete them for you.
3. Delete any Proof of Thought proof files or videos you downloaded and no longer want.
4. Quit Chrome completely and open it again, so no page still has the old recorder running in it.
5. Download the [new ZIP](https://github.com/bradnemer/proof-of-thought/archive/refs/heads/main.zip) and unzip it somewhere it will stay.
6. On `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension` folder. Check that it says version 0.4.0 or later.
7. Pin it, then follow [Try the prototype](#try-the-prototype) from step 3.

If you load it in more than one Chrome profile, do this in each.

Version 0.1 could send fingerprints (hashes) of a record to DigiCert and to OpenTimestamps, which writes them to Bitcoin. Those cannot be recalled. They do not contain your writing and cannot be turned back into it. Later versions send nothing.

### Update and keep your records

1. Download and unzip the new version.
2. Replace the contents of the old `proof-of-thought-main` folder with the new ones, keeping the folder in the same place. Chrome treats a different folder as a different extension, with none of your records.
3. On `chrome://extensions`, click the reload arrow on Proof of Thought, then reload any pages you were writing in.

The first run deletes the old signing key, signatures and full page addresses, and hands back the access to every site that versions before 0.4 had. Your recordings stay, shown as paused until you press **Resume recording** and allow the site.

## How it works

### What the prototype does

- Records every edit in plain text boxes and most rich text editors, with its kind: typed, deleted, pasted, dropped, spelling replacement, undo. Changes made by scripts, or made while nothing was recording, are marked as unobserved.
- Records prompts, replies and copies on the AI chat sites above, only in tabs where you said yes, and only into the document you are writing. The extension menu can switch a tab to another document. Recording in the tab stops when you stop the document's recording, and pauses when you have not written for 30 minutes.
- Lets you remove any AI chat from the record for good. The report and the video then say that a chat was removed.
- Classifies every character with fixed rules: pasted AI text is AI-generated; the writer's own sentences that reuse an AI reply's ideas are AI-inspired; edits soon after a spelling, fact-check or review chat are counted as those.
- Uses Chrome's built-in model, Gemini Nano, where available, to work out what each chat was for. It runs on your computer. Keywords are used where it is not available, and you can change any answer. The percentages come from the fixed rules above, using those purposes.
- Fingerprints the live text every 30 seconds, and checks that replaying the edits gives the same text.
- Makes a time-lapse video to post or send. It shows the text being written, coloured by origin, with markers where AI chats happened, and ends with the summary. It shows the whole text, so it is only for writing you are happy to share. AI prompts and replies are never shown.

### Prototype limits

- **A video cannot be checked.** It is something to watch, not a certificate: the record behind it stays with the writer, and a determined writer could fake one. Versions 0.1 and 0.2 had signed proof files and summary cards; version 0.3 removed them.
- **AI chats you decline are not noted.** Text pasted from one shows as pasted from elsewhere, and text typed from one shows as human written.
- **Word overlap stands in for EmbeddingGemma.** AI-inspired scoring uses shared content words, so it misses paraphrases with new vocabulary.
- **Google Docs is not supported.** It draws text on a canvas.
- **Reply capture is generic.** A reply is the text that appears on the chat page after a prompt. Site-specific adapters would be more precise. Copy buttons on chat sites are not seen, but pasting their text is still matched against the reply.
- **Permission covers the whole tab.** Starting a new chat in a tab you said yes to records that chat too. The panel shows while it is recording; press **Stop** there first.
- **One text box per page** is recorded.
- **Local files are not supported.** Only `http` and `https` pages can be recorded.
- **Videos are recorded in real time.** A video takes as long to make as it lasts: 30 seconds to under 2 minutes.

### Security

- The extension starts with access to no site. Chrome asks about each one, the recorder loads only on sites you allowed, and the menu lists them with a **Remove** button. Removing a site stops its recording. Updating from a version that ran on every site hands that access back.
- No file of the extension can be loaded by web pages, so a site cannot detect the extension that way.
- Web pages, and the recorder that runs inside them, cannot read the extension's storage. A page can add edits only to a record made on its own site, only an AI chat tab you said yes to can add chats, and no page can list, read or delete records.
- Each session keeps the site's name, not the full address of the page. The document's own address is kept only to recognise the page when you come back.
- The first run of version 0.3 or later deletes the signing key, signatures and full addresses that earlier versions stored.

### Tests

```bash
cd extension && npm test
```

The end-to-end test loads the extension into Chromium with Playwright, records a session on a local test page with a fake AI chat, and checks permission, pausing, the report and the video:

```bash
cd extension && node test/e2e/run.mjs
```
