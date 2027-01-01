# Chrome Web Store submission

Everything to paste or upload in the [developer dashboard](https://chrome.google.com/webstore/devconsole). The dashboard's wording may differ a little.

**First:** the privacy policy must be live at https://designsuperteam.github.io/proof-of-thought/privacy/.

**The file to upload:** `cd extension && npm run zip` makes `proof-of-thought-store.zip` in the main folder. For each later version, raise `version` in `extension/manifest.json` first.

## Store listing

**Title and summary** come from the upload file:

- Proof of Thought
- Records how a piece of writing was made, on this computer, shows where AI helped, and makes a time-lapse video of it.

**Description**

```
Credit for your creative process.

Proof of Thought records how a piece of writing was made and shows the part AI played in it, or didn't. It works in the background while you write, and everything stays on your computer.

WHAT YOU GET
• A report on your text: what you wrote yourself, where AI helped, and what came straight from AI, with each part highlighted in colour.
• A timeline of your work: every writing session, and every AI chat you chose to include.
• A time-lapse video that replays your piece taking shape, ready to post or send.

HOW IT WORKS
1. Click into the text you're writing, then the Proof of Thought button, then Start recording. Chrome asks you to allow that website.
2. Write as usual, across as many sessions as you need.
3. Open your report, and make a video if you'd like to share your process.

WHAT IT RECORDS
Once you press Start, it records what you type, delete and paste in that one text box. If you use ChatGPT, Claude, Gemini, Copilot, Perplexity or DeepSeek, it asks in each tab before recording a chat. You can remove any chat from your record for good.

PRIVATE BY DESIGN
• No account and no server. The extension can't connect to anything outside your browser.
• It starts with access to no websites. You allow each one, and can remove it at any time.
• Your report is worked out on your computer, with help from Chrome's built-in AI model if you have it.
• The video is the only thing there is to share, and only you can share it. It shows your whole text, so you'll see a warning first.

GOOD TO KNOW
• It works in ordinary text boxes and most rich text editors. Google Docs isn't supported yet.
• It records one text box per page.
• The report and video describe how a text was written. They aren't a certificate, and can't be checked by someone else.
• Uninstalling deletes all your records.

Proof of Thought is a free social art project. It isn't connected with, or endorsed by, the AI services named above.

Questions? buildersuperteam@gmail.com
```

**Category:** Tools, or the closest match about writing or productivity

**Language:** English

**Pictures**

| Field | File |
|---|---|
| Store icon | `extension/icons/128.png` |
| Screenshots, in this order | `screenshot-1-report.png` to `screenshot-5-menu.png` |
| Small promo tile | `promo-small.png` |
| Marquee promo tile (optional) | `promo-marquee.png` |

**Links**

- Homepage: https://designsuperteam.github.io/proof-of-thought/
- Support: https://designsuperteam.github.io/proof-of-thought/support/

**Mature content:** No

## Privacy

**Single purpose**

```
Records how the user writes a document they choose, and shows them on their own computer how it was written and where AI helped, as a report and a time-lapse video.
```

**Why it needs each permission**

`storage`

```
Keeps the user's writing records and settings on their own computer. Nothing is sent or synced anywhere.
```

`unlimitedStorage`

```
A record holds every edit to a document, and the text of any AI chats the user chose to include. Long documents worked on over many sessions can go past the usual storage limit, and losing part of a record would make the report wrong.
```

`scripting`

```
Loads the extension's own recorder, which is included in the package, on the websites the user has allowed, and in a tab that was already open when they allowed its website. It is never loaded on any other website.
```

`activeTab`

```
When the user opens the menu, this tells the extension which page they are on, so it can show whether that page is being recorded and ask for access to that website only.
```

Host permissions (`https://*/*` and `http://*/*`, both optional)

```
The extension is installed with access to no website. People write on many different websites, so we can't list them in advance. When the user presses Start on a page, or turns on an AI chat site in the menu, Chrome asks them to allow that one website. The extension then reads the one text box they chose or, on an AI chat site, the chats in tabs where they also said yes. Allowed websites are listed in the menu, each with a Remove button.
```

**Remote code:** No, I am not using remote code. All code is in the package.

**Data use.** Google asks for this even though the data never leaves the user's computer. Tick:

- **Personal communications:** AI chats, when the user says yes.
- **User activity:** what the user types, deletes and pastes in the chosen text box, and when.
- **Website content:** the text in that box, and the page's title and address.

Leave the rest unticked. The closest call is **Web history**: the extension keeps the address and title only of documents the user chose to record, not a list of pages visited. If a reviewer disagrees, tick it.

If there is a box saying you collect no user data, leave it unticked.

**Statements to confirm.** All three are true of this version:

- We don't sell or transfer user data to third parties, outside the approved uses.
- We don't use or transfer user data for purposes unrelated to the single purpose.
- We don't use or transfer user data to work out creditworthiness or for lending.

**Privacy policy:** https://designsuperteam.github.io/proof-of-thought/privacy/

## Test instructions for the reviewer

```
No account or payment is needed.

1. Open https://designsuperteam.github.io/proof-of-thought/support/#test, which has a text box for testing.
2. Click into the box, then the Proof of Thought button, then Start recording. Chrome asks to allow the website: choose Allow.
3. Type a few sentences, delete some, and paste something in.
4. Click the Proof of Thought button, then Open report.
5. In the report, click Make time-lapse video, then Make video.

To test AI chats: while a document is recording, turn on an AI chat site in the menu and allow it. Open that site in another tab and choose Record in the panel at the bottom right.

Chrome's built-in AI model is optional. Without it, keywords are used to label AI chats.
```

## Distribution

- **Price:** free
- **Visibility:** Unlisted to start with, then Public
- **Trader status:** each publisher must decide and declare this themselves
