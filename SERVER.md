# Proof of Thought: server design

The first release needs no server (see "No server of our own" in [PLAN.md](PLAN.md)). This document describes the small, optional server to build **only when a feature needs one**. It covers what the server would do, what it would store, its API, the recommended technology, security, costs and running it.

## Principles

1. **Optional.** Everything that works today keeps working without the server. Long card links, proof files and replay videos never depend on it.
2. **It stores only what the writer chose to share.** That is the signed summary card: title, percentages, word and session counts, and fingerprints. Never the text, the keystroke record, or AI prompts and replies.
3. **It cannot change what a card says.** Cards are signed on the writer's device and checked in the reader's browser. A server that is hacked or dishonest can withhold or delete a card, but it cannot alter one without the signature failing.
4. **Losing it loses convenience, not proof.** If the server disappears, writers still hold their proof files, and anyone with a card's long link can still check it.
5. **No accounts for writers.** The device key that signs a writer's proofs is also how they prove a card is theirs, for example to withdraw it.
6. **No tracking.** No cookies, no analytics scripts, no IP addresses in storage or logs.

## What it would do

| Feature | Why a server is needed | When to build |
|---|---|---|
| **Short links** | Today a card link is several kilobytes, too long for some chat apps, social posts and print. The server stores the signed card and hands out a short address. | Phase 1, if writers find long links a problem |
| **Withdrawing a card** | A long link cannot be taken back once shared. A stored card can be deleted, and the short link then says the writer withdrew it. | Phase 1, with short links |
| **View counts** (off by default) | Counting needs somewhere to count. The writer turns it on per card. Counts only, with nothing about who viewed. | Phase 1, optional |
| **Assignment links** | A teacher or editor publishes the AI rules for a piece of work and collects writers' signed cards in one place. | Phase 2, when classrooms or publications are in scope |

### What it would not do

- **Timestamps.** These stay with public RFC 3161 services, which are independent of us. That independence is the point of a timestamp.
- **Checking proofs.** This stays in the reader's browser, so readers need not trust the server.
- **Storing writing, keystroke records or AI chats.** No feature needs them, so the server has no place to put them.
- **The optional AI review for teachers and editors** (Claude Opus 5.5 in the plan). If built, it runs on the reader's side with the full proof file the writer gave them. It is a separate service, not part of this one.

## What it stores

| Table | Fields | Notes |
|---|---|---|
| `cards` | `id`, `proof` (signed summary JSON, at most 16 KB), `key_id`, `created_at`, `expires_at`, `withdrawn_at`, `count_views`, `views` | `key_id` is the SHA-256 hash of the card's public key. A withdrawn card keeps only `id`, `key_id` and `withdrawn_at`, so its short link can say "withdrawn". |
| `assignments` (phase 2) | `id`, `title`, `rules` (allowed AI uses), `due_at`, `owner_key_id`, `owner_public_key`, `created_at` | The rules are public, so writers can read them before starting. |
| `submissions` (phase 2) | `assignment_id`, `card_id`, `writer_label` (a name the writer types, optional), `submitted_at` | A submission points to a stored card. Only the assignment's owner can list them. |
| `nonces` | `key_id`, `nonce`, `seen_at` | Stops a signed request being replayed. Cleared after 10 minutes. |

Nothing else: no IP addresses, no browser details, no email addresses.

**Retention.** A card lasts as long as the writer chooses: 30 days, 1 year (the default) or until withdrawn. Expired cards are deleted by a daily cleanup job. Assignments are deleted 90 days after their due date unless the owner extends them.

## API

All requests and responses are JSON over HTTPS. The base path is `/v1`.

### Signed requests

Writers and assignment owners have no passwords. Requests that create or change something are signed with the device key that signs their proofs (ECDSA P-256, already in the extension):

```
X-PoT-Key:       <key_id>
X-PoT-Time:      <Unix time in seconds>
X-PoT-Nonce:     <16 random bytes, base64url>
X-PoT-Signature: <base64 ECDSA signature over: METHOD \n path \n X-PoT-Time \n X-PoT-Nonce \n SHA-256(body)>
```

The server rejects signatures more than 5 minutes old and nonces it has already seen. For a new card, the public key is inside the uploaded proof, so the server checks that the request is signed by the same key that signed the card.

### Cards (phase 1)

| Method and path | Signed | Does |
|---|---|---|
| `POST /v1/cards` | Yes | Stores a signed summary card. The body is `{ proof, expires: "30d" \| "1y" \| "never", countViews: false }`. The server checks that the proof's signature is valid, that it is a summary (no `events` field) and that it is at most 16 KB. It returns `{ id, url }`, for example `https://<domain>/c/7Kq2mX9pTa`. |
| `GET /v1/cards/{id}` | No | Returns `{ proof }`, or `{ withdrawn: true }`, or 404. If view counting is on, it adds 1 to the count. |
| `DELETE /v1/cards/{id}` | Yes, by the card's key | Withdraws the card. The proof is deleted at once. |
| `GET /v1/cards/{id}/views` | Yes, by the card's key | Returns `{ views }`. |

The short link `https://<domain>/c/{id}` serves the same static card page as today. The page reads the id, fetches the proof from the API and checks it in the browser exactly as it checks a long link. Long links (`#p=` and `#q=`) keep working on the same page.

IDs are 10 random characters from 62 letters and digits (about 59 bits), so they cannot be guessed or listed.

### Assignments (phase 2)

| Method and path | Signed | Does |
|---|---|---|
| `POST /v1/assignments` | Yes, by the owner's key | Creates an assignment from `{ title, rules, dueAt }`. Returns `{ id, url }`. |
| `GET /v1/assignments/{id}` | No | Returns the title, rules and due date. The extension shows these when a writer opens the assignment link, and records the assignment id in the proof. |
| `POST /v1/assignments/{id}/submissions` | Yes, by the writer's key | Submits a card: `{ cardId, writerLabel }`. The card must already be stored and signed by the same key. |
| `GET /v1/assignments/{id}/submissions` | Yes, by the owner's key | Lists submissions with each card's summary. This feeds the "class or desk overview" screen from the UX canvas. |
| `DELETE /v1/assignments/{id}` | Yes, by the owner's key | Deletes the assignment and its submission list. The writers' cards are theirs and are not deleted. |

**Open question for phase 2.** Teachers and editors work across several devices and need to hand access to colleagues. One device key may not be enough for them. Options are exporting the key to other devices, or adding sign-in for assignment owners only. Writers would still need no account.

## Recommended technology

**Cloudflare Workers, with D1 for storage.**

- **Workers** runs the API as small JavaScript functions at Cloudflare's edge, with no machines to look after. The verification code in `extension/src/core/` already runs on WebCrypto, which Workers supports, so the server checks signatures with the same code as the extension and the card page.
- **D1** is Cloudflare's SQLite database. It suits the few small tables above, and it handles counters and relations (assignments and their submissions) better than a key-value store.
- **The static card page** moves from GitHub Pages to the same Cloudflare project (Workers static assets), so the short links and the page share one domain.
- **Rate limiting** uses Workers' built-in rate limiting, keyed on a hash of the client address that is kept in memory only, never stored.
- **Deployment** uses Cloudflare's `wrangler` tool from a GitHub Actions workflow, with database migrations kept in the repository.

### Alternatives considered

| Option | For | Against |
|---|---|---|
| **Cloudflare Workers + D1** (recommended) | Nothing to patch or scale. Generous free tier, then $5 a month. Same WebCrypto code as the extension. | Ties the server to one provider. D1 is younger than mainstream databases. Because the API is small and the data is plain JSON, moving later is easy. |
| Vercel or Netlify functions + a hosted Postgres (for example Neon or Supabase) | Familiar tools. Postgres is a mature database. | Two providers to manage. The database is usually the costliest part at small scale. |
| A small virtual server (Node.js, SQLite, Caddy for HTTPS) | Full control and no lock-in. A predictable monthly price. | We patch the operating system, handle backups, and watch uptime. That is more work than the data justifies. |

## Security and abuse

- **Uploads must be valid signed proofs.** Anything else is rejected: bad signatures, full proofs with events, more than 16 KB, or titles over 200 characters. This stops the server being used as free file storage.
- **Rate limits.** Card uploads are limited to 20 an hour per key and 60 an hour per address hash. Reads are limited generously, to stop scraping without blocking readers.
- **Card pages show text, never HTML.** The title is the only free text, and it is always shown as plain text, as the card page already does.
- **Abuse reports.** A "Report this card" link sends the card id to an abuse address. Cards that break the terms are withdrawn by hand.
- **No secrets to steal.** The server holds no private keys and no passwords. A database leak would expose public summaries and public keys, which are already given to anyone the writer shares with.
- **Transport.** HTTPS only, HSTS, a strict Content Security Policy on the card page, and `Referrer-Policy: no-referrer`.
- **Logs.** Request logs carry the path, status and timing only. Cloudflare's logging is set so client addresses are not kept.

## Cost

These are rough figures from Cloudflare's published prices at the time of writing ([Workers](https://developers.cloudflare.com/workers/platform/pricing/), [D1](https://developers.cloudflare.com/d1/platform/pricing/)). Check them before launch.

| Scale | Estimate |
|---|---|
| Up to a few thousand cards and about 100,000 card views a day | Free plan: the free daily allowances cover it |
| Tens of thousands of cards and around a million views a month | About $5 a month (Workers Paid minimum, which includes these volumes) |
| 1 million stored cards (about 5 GB at 3–8 KB each) | About $5 a month plus a few dollars of D1 storage |
| A domain name | About $10–20 a year |

The card data is tiny, and checking happens in readers' browsers, so costs stay low even at large scale.

## Running it

- **Backups.** D1's point-in-time recovery, plus a weekly export to a private storage bucket. Losing data would lose short links and assignment lists, but not proof: writers keep their files and long links.
- **Monitoring.** Cloudflare's built-in request metrics (aggregate counts and errors) and an uptime check on `GET /v1/health`.
- **Privacy policy.** It should state plainly what is stored (the fields above), for how long, and how to withdraw a card.
- **Extension changes.** In the report: a "Short link" option next to **Share summary card**, a list of stored cards with **Withdraw** and view counts, and later the assignment flow. The server's address would be a setting, so organisations could run their own copy.

## Public blockchains

A public blockchain can act as a timestamp that no company controls. Only a hash would ever be written, never the card or the text.

| Option | How it would work | Cost | Needs a server or wallet? | Verdict |
|---|---|---|---|---|
| **Bitcoin, through OpenTimestamps** | The extension sends the record's hash to free public "calendar" servers. They combine many hashes into one Bitcoin transaction. After a few hours the extension fetches the path from its hash to that transaction and adds it to the proof. | Free | Neither. Calendars are run by volunteers, and any of several can be used. | **Built**, as a second timestamp next to RFC 3161. RFC 3161 gives a signed date at once; the Bitcoin anchor gives a slower one that does not depend on any company's certificates. |
| A registry contract on an Ethereum layer 2 (for example Base or Arbitrum) | A transaction writes the hash, or a daily Merkle root of many hashes, to a contract. | Roughly $0.001 to $0.10 a transaction in 2026, depending on network and day | Yes: someone pays fees from a funded wallet. Either every writer has a wallet, or we run a server holding one. | Not worth it. It gives no more than OpenTimestamps, and brings back the server and a wallet to secure. |
| Permanent storage (Arweave) or content-addressed storage (IPFS) | The signed card itself is stored on the network, and its address becomes the short link. | Arweave: a one-off fee per kilobyte, paid in its token. IPFS: free to publish, but a pinning service must keep it online. | Arweave: a wallet. IPFS: a pinning service, which is a server under another name. | Not by default. Stored cards can never be withdrawn, which conflicts with the withdraw feature and with privacy. Could be an opt-in "permanent card" later. |
| Minting the proof as an NFT | A token points to the card. | Fees, plus a wallet | Wallet | No. It adds speculation and cost, and no extra assurance. |

**Checking a Bitcoin anchor.** A fully independent check needs Bitcoin block headers (about 4 MB a year) or a Bitcoin node. The card page can instead ask a public block explorer for one block header. That is a convenient check, but it trusts the explorer. The card should say which kind of check it did.

**Delay.** A Bitcoin anchor completes a few hours after the session ends. Until then the proof holds a "pending" attestation. The extension upgrades it the next time it runs, and any card shared before then carries only the RFC 3161 timestamp.

## Ways to prove without any server

Built already:

- **Card link.** The signed card travels in the link and is checked by a static page.
- **Proof file.** The full record, which a reader replays and recomputes.
- **Replay video.** A public video whose publish date the writer cannot change, ending in a QR code that opens the signed card.
- **RFC 3161 timestamps.** A hash only, once per session.
- **Bitcoin anchoring through OpenTimestamps.** See above. Free, and no server of ours.

Possible next:

- **Fingerprint line in the published piece.** For example, "Proof of Thought: 3e0b0fb…" at the foot of a blog post, with the card link. Readers paste the post's text into the card page to check it. It costs nothing, and the writer's own site hosts it.
- **Image card.** A PNG of the summary card with the QR code drawn on it, and the signed card also stored in the PNG's metadata. Social sites strip metadata, but the QR code survives.
- **PDF with the proof attached.** The finished piece as a PDF, with a summary page and the proof file embedded as a PDF attachment. This suits schools, journals and competitions that take PDF submissions. It could later follow the C2PA "content credentials" standard.
- **Self-contained card file.** One HTML file holding the card and the checking code, so it opens offline from email or a shared drive. Caution: whoever sends the file controls the checking code inside it. The file must point readers to an independent checker, such as the public card page or the extension, rather than ask to be trusted.

Weak, not recommended:

- **Emailing the hash to yourself.** The email provider's DKIM signature dates the message. But providers rotate their keys, and DKIM was not designed as a timestamp.
- **Committing the hash to a public Git repository.** Commit dates can be set to anything, so this proves little.

## Phases

| Phase | Server work | Trigger |
|---|---|---|
| 0 (now) | None. Long links, proof files, replay videos, RFC 3161 timestamps and Bitcoin anchors. Next without a server: image and PDF cards. | — |
| 1 | Short links, withdrawing cards, optional view counts. | Writers report long links as a problem, or ask to withdraw cards |
| 2 | Assignment links and submissions. Decide how owners sign in. | Classrooms or publications become a target audience |
