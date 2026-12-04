# @silentverify/agent

Verify SilentVerify certificates and agent trails from an agent, a script, or an MCP client.
Verification is a local recomputation: the issuer key must hash to a fingerprint **you** pin,
the claims must match the signed digest, the UOV signature must verify and the certificate must
be unexpired. The server is only a place to fetch the public key; it is never asked "is this valid?".

## Pin the issuer

Take the issuer fingerprint from a channel you trust (your config, a signed release, a pinned
value), not from the certificate you are checking. Set it once:

```sh
export SILENTVERIFY_ISSUER_FP=<64 hex characters>
export SILENTVERIFY_URL=https://your-silentverify-host   # only used to fetch keys / discover
```

`silentverify discover` prints the server's `/.well-known/silentverify.json`, which includes the
issuer fingerprint it currently uses. Treat that as a hint to review and pin, not as a trust anchor.

## CLI

```sh
silentverify verify cert.json --issuer <fp>        # file, or - for stdin
silentverify trail trail.json --issuer <fp>        # passport trail bundle
silentverify discover --server https://host
SILENTVERIFY_API_KEY=... silentverify issue --did did:example:agent --capabilities '{"deploy":true}'
```

Output is JSON on stdout. Exit codes: `0` valid, `1` invalid (the verdict explains why),
`2` usage, input or transport error (`{"error": {"code", "message"}}`).

A certificate that embeds `public_key` needs no server. A compact one (no key) needs `--server`;
the fetched key is accepted only if it hashes to the pin.

Trail `ok` is strict: a genesis entry with no wallet binding fails only its `wallet` check.

## MCP server

Build first (`yarn build`); the package is not published to npm yet.

```json
{
  "mcpServers": {
    "silentverify": {
      "command": "node",
      "args": ["/path/to/packages/agent/dist/mcp.js"],
      "env": {
        "SILENTVERIFY_URL": "https://your-silentverify-host",
        "SILENTVERIFY_ISSUER_FP": "<64 hex characters>"
      }
    }
  }
}
```

Tools: `verify_certificate`, `verify_trail`, `get_issuer` (all read-only), and
`issue_agent_certificate` only when `SILENTVERIFY_API_KEY` is set in the server environment.
API keys are never accepted as tool arguments.

## Develop

```sh
(cd ../../silent-verify-client && yarn install --frozen-lockfile)
yarn install --frozen-lockfile
yarn typecheck && yarn test && yarn build
```

The verifier is shared with the web client (`src/vendor.ts` is the only import site), so the CLI,
MCP server and `/verify` page cannot disagree.
