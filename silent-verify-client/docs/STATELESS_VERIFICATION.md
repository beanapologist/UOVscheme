# Stateless verification contract (`silentverify.state_cert/v2`)

A verifier decides validity from the certificate bytes and one trusted fact about the issuer. It never asks a
server whether a certificate is valid.

## What a verifier may depend on

1. The certificate (wire JSON).
2. A trusted issuer fingerprint (`pubkey_fp`), obtained out of band: published by the issuer, printed in a QR code,
   or pinned from the first certificate you accepted. Without a pinned fingerprint a verifier can only prove that a
   certificate is self-consistent, not who issued it.
3. The current time, for `expires_at_unix`.

Nothing else: no session, no database lookup, no network call. It works offline.

## Verification steps (reference: `uov/public_map.py`, `lib/passport/uov.ts`)

1. `schema_version` must be `silentverify.state_cert/v2`. Schema v1 and the legacy `fieldcert` / `eigenverse`
   names parse but never verify, because they embedded the signing key.
2. Validate the public key structurally: `format = "uov-public-map/v1"`, `q` prime in `(2, 2^20]`, exactly `o`
   polynomials, exact vector lengths, every coefficient an integer in `[0, q)`, `o + v <= 512`.
3. `q`, `o`, `v` of the certificate equal those of the key.
4. `sha256(canonical_json(public_key)) == pubkey_fp`, and `pubkey_fp` equals the pinned fingerprint if one is given.
5. `digest_y` has length `o`, `sigma` has length `o + v`, all entries in `[0, q)`.
6. Evaluate each public polynomial at `sigma` and require the result to equal `digest_y`.
7. Separately, recompute `digest_y` from the claims (`claimsBound`), then check chain links, expiry and wallet
   signatures. The signature only covers `digest_y`.

## Public key format

```json
{"format": "uov-public-map/v1", "q": 251, "o": 8, "v": 24,
 "polys": [{"quad": [...], "lin": [...], "const": 0}]}
```

`quad` is the upper triangle `a[i][j]`, `i <= j`, row-major, length `n(n+1)/2` with `n = o + v`; each polynomial is
`sum a[i][j]*s_i*s_j + sum lin[i]*s_i + const`. It contains no central map, no `T` and no `T^-1`.

## Sizes (production profile `(q, o, v) = (251, 8, 24)`)

| Item | Size |
|---|---|
| Public key, 4,488 coefficients | about 4.5 KB packed at one byte each, about 16 KB as JSON |
| `digest_y` + `sigma` | 40 bytes packed |
| Certificate without the public key | about 350 bytes of JSON |
| Profile `(1009, 16, 40)` public key | about 33 KB packed (26,448 coefficients at 10 bits) |

A QR code holds under 3 KB, so it cannot carry the public key. It can carry the key-less certificate plus the
issuer fingerprint; the verifier fetches the key by fingerprint from any untrusted source and checks it against the
pinned fingerprint before use. File downloads embed the key and are fully self-contained.

## Portable forms

| Form | Contents | Verifies offline |
|---|---|---|
| Verifier link / QR code | `https://<host>/v#<base64url(compact cert JSON)>` | No key inside. Fetches the key by fingerprint, then checks it hashes to the pinned fingerprint. |
| PDF | One page, SilentVerify logo, QR code, summary, attached `silentverify-cert.json` | Yes: the attachment carries the public key. |
| JSON | Full certificate wire, including `public_key` | Yes. |

* Where the share panel appears: on `/docs` right after a certificate is issued (and when one is loaded from My certs),
  on `/verify` after a certificate verifies, and under the trail on `/passport`. It shows the QR code and link, and
  offers Download PDF, Print QR + JSON (a printable page with the QR code, link and full JSON) and Download JSON.
* The payload sits in the URL fragment, so it is never sent to the server.
* A compact certificate is the wire without `public_key`. A wallet-signed passport entry produces a link of about 820
  characters, well inside a QR code's capacity at error correction M. Entries with much larger `metadata` can exceed
  that; the UI then reports that the QR code is too large and the PDF or JSON export still works.
* Key lookup: `GET /api/v1/keys/{pubkey_fp}` returns `{pubkey_fp, public_key}` for the loaded issuer key, and 404
  otherwise. The response is untrusted transport. A verifier accepts it only if `sha256(canonical(public_key))`
  equals the fingerprint it trusts. A hostile or stale server can cause a miss, never a false accept.
* The trusted fingerprint must come from the verifier's own source: a value the verifier already holds, or the
  `pin` query parameter. The `/v` page prefills it from `/api/v1/params` for convenience. Compare it with the
  issuer's published fingerprint before trusting a verdict. Trusting `params` means trusting the server that serves it.
* The single-certificate check covers the issuer, the key, the UOV signature, the claims binding and expiry. It does
  not check hash-chain links or wallet proofs; those need the full trail.
* Key rotation: the endpoint serves only the currently loaded key. Old fingerprints stop resolving until a key archive
  exists, so certificates from a retired key need their embedded PDF or JSON copy.

## What is inherently not stateless

* **Issuing** needs the secret key and API-key and quota accounting (issuer state).
* **Revocation** cannot be checked statelessly. A certificate is valid until it expires.
* **Trails** carry their own state (each entry holds the previous digest). Tail truncation is undetectable without an
  external anchor.

## Security notes

* Security rests on the UOV assumption for the chosen parameters. The prime-field profiles in `uov/params.py` are
  reference profiles, not NIST parameter sets, and the code has not been audited. Treat the toy profile as insecure.
* Regression tests: `impl/python/tests/test_public_key_security.py` and `lib/passport/uov.test.ts`.
* The standalone WASM demo under `web/` still issues and verifies schema v1 and must not be used as a verifier
  (see `web/README.md`).
