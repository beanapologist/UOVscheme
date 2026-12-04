# Agent Passport

A wallet-bound, hash-chained, post-quantum audit trail for software agents.

An agent (for example a trading bot) gets a **passport**: a DID derived from a crypto wallet address, plus a
sequence of SilentVerify **agent certificates**. Every recorded action is its own UOV-signed certificate
that commits to the digest of the previous one. Anyone holding the exported trail can re-verify it
without trusting the browser that produced it.

> Status: demo-grade. It exercises the real SilentVerify agent-cert API, but several pieces are deliberately
> simple (see [Security model and limits](#security-model-and-limits)). Read that section before relying on it.

Contents: [How it works](#how-it-works) | [Run it locally](#run-it-locally) | [Testing](#testing) |
[Paper-trading bot](#paper-trading-bot) | [Data formats](#data-formats) |
[Security model and limits](#security-model-and-limits) | [Deploying](#deploying-and-vercel-previews) |
[Troubleshooting](#troubleshooting)

---

## How it works

```
 wallet (EVM / Solana)                       SilentVerify API (Railway)
 ───────────────────                         ──────────────────────────
 signs binding message  ──► genesis cert ──► POST /certs/agent/issue   (UOV-signed)
 signs each action      ──► action cert  ──► POST /certs/agent/issue   previous_cert_digest = digest(prev cert)
 browser / CLI re-computes everything else locally  (lib/passport/trail.ts :: verifyTrail)
```

1. **Identity.** `did:pkh:eip155:1:<EIP-55 address>` for EVM wallets, `did:pkh:solana:<genesis hash>:<pubkey>`
   for Solana. The EVM DID is pinned to chain id 1 on purpose: a wallet message signature is not chain specific.
2. **Wallet binding (genesis, entry #0).** The wallet signs a human-readable message (`bindingMessage`)
   naming the DID, agent name, a nonce and a timestamp. The message and signature are stored inside the
   genesis cert at `metadata.task_context.wallet_binding`.
3. **Actions (entries #1..n).** Each action is a cert whose `metadata.task_context` holds `seq`, `kind`,
   `summary`, `data` and, optionally, a `wallet_signature` over
   `actionMessage({did, seq, previousDigest, sha256(canonical(data))})`. `metadata.previous_cert_digest` links to the
   previous cert. Because the server UOV-signs the digest of the claims, editing any field breaks the entry.
4. **Verification.** `verifyTrail` runs six checks per entry (below). All of them run in the browser, including
   the UOV signature: the client never asks the server whether a certificate is valid.

### The six checks

| Check | What it proves | Needs server? |
|---|---|---|
| `signature` | The cert is `silentverify.state_cert/v2`, its `pubkey_fp` equals the SHA-256 of the embedded public key (and the pinned issuer fingerprint), and the public map satisfies `P(sigma) = digest_y` (`lib/passport/uov.ts`). | no |
| `claimsBound` | The metadata shown actually hashes to the `digest_y` that was signed. Recomputed locally, ported from Python (`lib/passport/digest.ts`). | no |
| `chainLink` | `seq` is contiguous, `previous_cert_digest` equals the wire digest of the previous cert, genesis has no previous. Catches deleted/reordered/replaced entries. | no |
| `issuer` | Every cert was signed by the same issuer key (`pubkey_fp` identical to entry #0). | no |
| `expiry` | `expires_at_unix` not in the past. | no |
| `wallet` | Genesis binding / action signature is valid for the address inside the DID (viem `verifyMessage` for EVM, ed25519 for Solana) and signs the expected message. | no |

`claimsBound` exists because the signature covers `digest_y` only; it says nothing about whether the metadata shown
is the metadata that produced it. See the [security model](#security-model-and-limits) and
[STATELESS_VERIFICATION.md](STATELESS_VERIFICATION.md).

---

## Run it locally

Prerequisites: Node 22, yarn, Python 3.11+.

### 1. API (TOY parameters, fast)

```bash
cd impl/python
pip install -r requirements-saas.txt
pip install "fastapi==0.115.14"      # newer FastAPI breaks the telemetry middleware, see Troubleshooting
./run_saas.sh                         # serves http://127.0.0.1:8765, dev key: sv_dev_test_key
```

The local server uses the **TOY** UOV profile for speed. Production uses the real parameter set. TOY
signatures are not secure; they exist so tests run in milliseconds.

### 2. Client

```bash
cd silent-verify-client
yarn install --ignore-engines          # some icon deps declare Node >=24; they work on 22
echo 'NEXT_PUBLIC_API_URL=http://127.0.0.1:8765' > .env.local
yarn dev                               # or: yarn build && yarn start -p 3100
```

Open `/passport`. You need a browser wallet (MetaMask, Rabby, Coinbase Wallet, Phantom, Solflare, Backpack) for
the create/record flow. Without one the page still lets you **import and audit** a trail bundle.

### Environment variables

| Variable | Used by | Default |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | client, build time | `http://127.0.0.1:8765` (set to your Railway URL in Vercel) |
| `API_URL` | `yarn bot` | `http://127.0.0.1:8765` |
| `API_KEY` | `yarn bot` | requests a free key from `/billing/free-key` |
| `TRADES`, `SEED`, `OUT`, `TAMPER`, `BOT_PRIVATE_KEY` | `yarn bot` | see below |
| `BASE_URL`, `VIDEO_DIR` | `yarn e2e` | `http://127.0.0.1:3100`, unset |

`NEXT_PUBLIC_*` values are inlined at **build** time. Changing them in Vercel requires a redeploy.

---

## Testing

Four layers, fastest to most realistic.

### A. Unit tests (no server, about 1 second)

```bash
yarn test:passport
```

Covers: Python-compatible canonical JSON; wire digests and `digest_y` derivation checked **byte-for-byte against
a fixture generated by the Python implementation** (`__fixtures__/agent_chain.json`); detection of edited claims,
removed/reordered entries, a swapped issuer key and bad signatures; a second suite (`uov.test.ts`) checks the local
UOV verifier against Python-issued certificates (toy and production-size), every single-coordinate tamper, key
swaps, malformed keys and rejection of schema v1; EVM and Solana wallet signatures round-trip
and reject tampering.

Regenerate the fixture after changing the Python side:

```bash
cd impl/python && python scripts/gen_passport_fixture.py
```

### B. Bot against the real API (needs the API)

```bash
yarn bot                  # honest run: exits 0, prints TRAIL VERIFIED
TAMPER=1 yarn bot         # edits a trade after signing: exits 2, prints which checks failed
```

See [Paper-trading bot](#paper-trading-bot).

### C. Browser e2e (needs the API and a built client)

```bash
npx playwright install chromium       # once
yarn build && yarn start -p 3100 &
yarn e2e
VIDEO_DIR=/tmp/vid yarn e2e           # also records a video
```

`e2e/passport.e2e.mjs` drives headless Chromium with a mock EIP-1193/EIP-6963 wallet. Its signatures come from a
real secp256k1 key in Node, so wallet proofs are genuine. It walks: page loads -> connect -> sign binding ->
create passport -> record two wallet-signed actions -> float input rejected -> verify (all green) -> reload
persists -> export -> tamper with the exported file -> re-import -> verify shows INVALID. It also fails on any
console or page error.

### D. Manual test with a real wallet

1. Open `/passport` (see [Vercel previews](#deploying-and-vercel-previews) for preview access).
2. Connect your wallet. Use a **throwaway account**; only message signing happens, never a transaction or approval.
3. Name the agent, press *Sign & create passport*. Your wallet shows the binding message.
4. Record a few actions. Leave "Also sign with wallet" on to get one prompt per action.
5. *Verify trail*: every entry should show six green checks and a `VERIFIED` badge.
6. *Export bundle*, open the JSON, change any value inside `task_context`, then *Import a trail bundle* and verify again. It must say `INVALID`.

What has **not** been exercised with real wallet extensions: the automated tests use a mock wallet and a
generated Solana key. Phantom, Solflare, Backpack and hardware wallets should be tried by hand.

---

## Paper-trading bot

`scripts/paper-trading-bot.ts` is a **simulation**. Prices are a seeded random walk, positions are numbers in
memory, and no exchange, RPC node or funds are touched. Its purpose is to generate realistic, wallet-bound,
chained trails through the real API so you can test the whole pipeline (and the UI audit) with volume.

```bash
yarn bot                                  # 8 decisions, writes passport-trail.json
TRADES=50 SEED=7 yarn bot                 # reproducible run
BOT_PRIVATE_KEY=0x... yarn bot            # reuse a key (otherwise a throwaway one is generated)
TAMPER=1 yarn bot                         # prove the verifier catches an edit
```

Flow: generate/load an EVM key -> sign the binding message -> issue genesis -> for each decision issue a
chained cert containing the trade and a wallet signature over it -> run `verifyTrail` -> write
`passport-trail.json` (`{version:1, did, entries}`) -> exit 0 if valid, 2 if invalid.
Import that file on `/passport` to audit it in the browser. Free keys allow 100 issuances per month, so keep
runs small.

**Should you build a real trading bot?** Not yet. The valuable question right now is whether the trail is
useful and trustworthy, and a simulation answers that. A funded bot adds exchange API risk, key custody and
money at stake without testing anything about the passport itself. If you later want one, keep the signing key
that binds the agent separate from any key that can move funds, and start on a testnet.

---

## Data formats

### Agent cert request (`POST /api/v1/certs/agent/issue`, header `X-API-Key`)

```jsonc
{
  "agent_did": "did:pkh:eip155:1:0xAbC...",
  "capabilities": { "passport": true, "agent_type": "trading" },
  "previous_cert_digest": "sha256:<hex>",        // absent on genesis
  "task_context": { "seq": 1, "kind": "trade", "summary": "...", "data": { "qty": 1 },
                    "wallet_signature": { "scheme": "eip191", "address": "0x...", "message": "...", "signature": "0x..." } },
  "expires_in_days": 365
}
```

Numbers inside signed claims must be **integers** (the client rejects floats: JSON float formatting differs
between languages, which would break digests). Store prices as integer cents or strings.

### Wire digest

`sha256:` + hex(SHA-256(canonical JSON of the full cert wire)). Canonical JSON = sorted keys, no whitespace,
non-ASCII escaped as `\uXXXX`. This is what `previous_cert_digest` points at.

### Exported bundle

```json
{ "version": 1, "did": "did:pkh:...", "entries": [ { "seq": 0, "kind": "genesis", "summary": "...", "createdAt": "...", "wire": {}, "digest": "sha256:..." } ] }
```

---

## Security model and limits

Please read these. They are the reason some checks run client-side.

1. **Do not trust the server's verdict; the client recomputes.** `POST /certs/verify` checks the UOV signature over
   `digest_y`, but not that the supplied `metadata` hashes to that `digest_y`, and it does not pin which issuer key
   is trusted. This project therefore never uses it: the browser verifies the signature itself, recomputes the
   digest (`claimsBound`) and pins the issuer fingerprint (`issuer`). **Recommended server fix:** have the verify
   route recompute `digest_y` from metadata and accept an optional expected `pubkey_fp`.
   **Schema v1 was forgeable.** `silentverify.state_cert/v1` embedded the central map `F` and the matrix `T` as
   the "public key". Together they are the signing key, so anyone holding a v1 certificate could mint valid ones
   under the same key and fingerprint. Schema v2 publishes only the composed polynomials `P = F∘T`, and verifiers
   reject v1. Trails stored in a browser before this change fail the `signature` check and must be re-issued.
2. **The server does not check wallet signatures.** It signs whatever claims an API-key holder submits.
   Wallet proofs are therefore verified by the *auditor* (the `wallet` check). A trail whose wallet check is red
   is not attributable to the wallet.
3. **Issuer trust is by first-seen key.** `issuer` only proves all certs share one key. To audit someone else's
   trail, compare the fingerprint of entry #0 with one the issuer published out of band.
4. **Tail truncation is not detectable.** A chain proves what exists, not that nothing newer was removed. Publish
   or anchor the latest digest somewhere you control if you need completeness.
5. **Browser storage is a demo store.** Trails persist in `localStorage` (cap: 100 entries per trail). It can be
   cleared and is not a system of record. Export bundles you care about.
6. **No transactions.** The app only requests account access and message signatures. It never asks for
   transactions, approvals or typed-data permits.
7. **Parameters.** Local development uses the TOY UOV profile, which is not cryptographically secure.
   Production strength depends on the deployed profile.
8. **Timestamps are issuer-asserted.** There is no external time-stamping authority.

---

## Deploying and Vercel previews

- Vercel project root: `silent-verify-client`. Production serves branch `main`; `/passport` returns **404 in
  production until this branch is merged**.
- Pull-request previews are protected by Vercel Authentication. Log in to the Vercel team, or create a
  shareable link (Project -> Settings -> Deployment Protection) or use a protection-bypass token.
- Set `NEXT_PUBLIC_API_URL` to your Railway API URL in Vercel (Production and Preview) and redeploy.
- The API must allow the client origin via CORS. The e2e run confirmed this for `localhost`; verify it for your
  Vercel domains.

---

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "This page couldn't load" on `/passport` (earlier version) | A global provider bundled heavy wallet-adapter libraries and the production chunk failed (`module factory is not available`). The current page imports no wallet SDK and has no global provider; wallet code loads only inside the page. |
| `No wallet detected` | No extension injected a provider. Install one, or use *Import a trail bundle*. |
| Local API returns 500 on every request | FastAPI >= 0.116 breaks the repo's telemetry middleware (`get_logger()` TypeError). `pip install "fastapi==0.115.14"`. |
| `Issue failed (...)` with an auth message | Bad or missing API key. The page requests a free key automatically; `yarn bot` uses `API_KEY` or requests one. |
| `Issue failed (...)` mentioning `quota_exceeded` | Free-tier monthly issuance limit (default 100; each recorded action costs one). Use a new key or a paid tier. |
| `yarn install` engine error | Use `yarn install --ignore-engines` on Node 22. |
| Browser can't reach API | Check `NEXT_PUBLIC_API_URL` (build-time) and CORS. |
| e2e: blank page / 500 on chunks | A stale `next start` from a previous build holds the port. `pkill -f next-server` and restart. |
| `Use integers or strings...` | Signed data cannot contain floats. Use integer cents or strings. |

## File map

| Path | Purpose |
|---|---|
| `lib/passport/canonical.ts`, `digest.ts` | Python-compatible canonical JSON, wire digest, `digest_y` derivation |
| `lib/passport/wallets.ts` | Wallet discovery (EIP-6963, Phantom/Solflare/Backpack), DIDs, signature verification |
| `lib/passport/trail.ts` | Messages, request builders, `verifyTrail` |
| `lib/passport/passport.test.ts` | Unit tests |
| `components/blocks/passport/Passport.tsx`, `app/passport/page.tsx` | UI |
| `services/passportService.ts`, `stores/usePassportStore.ts` | API calls, local persistence |
| `scripts/paper-trading-bot.ts` | Simulated bot |
| `e2e/passport.e2e.mjs` | Browser test |
| `impl/python/scripts/gen_passport_fixture.py` | Generates the Python parity fixture |
