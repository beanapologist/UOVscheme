import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ed25519 } from "@noble/curves/ed25519.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import bs58 from "bs58";
import { privateKeyToAccount } from "viem/accounts";
import { canonicalJson, certificateWireDigest, type Json } from "./canonical";
import { agentDigestFromMetadata } from "./digest";
import { verifyTrail, bindingMessage, type CertWire, type TrailEntry } from "./trail";
import { didForEvm, didForSolana, verifyWalletSignature } from "./wallets";

type Fixture = { did: string; entries: { wire: CertWire; digest: string }[] };
const fixture: Fixture = JSON.parse(
    readFileSync(new URL("./__fixtures__/agent_chain.json", import.meta.url), "utf8")
);

const entriesOf = (f: Fixture): TrailEntry[] =>
    f.entries.map((e, i) => ({
        seq: i,
        kind: String(e.wire.metadata.task_context?.kind),
        summary: "",
        createdAt: "",
        wire: structuredClone(e.wire),
        digest: e.digest,
    }));

test("canonical JSON matches Python (incl. non-ASCII + sorted keys)", () => {
    assert.equal(canonicalJson({ b: 1, a: "é✓🚀" }), '{"a":"\\u00e9\\u2713\\ud83d\\ude80","b":1}');
    assert.throws(() => canonicalJson({ x: 1.5 }));
});

test("certificate wire digests equal the Python reference", () => {
    for (const e of fixture.entries)
        assert.equal(certificateWireDigest(e.wire as unknown as Json), e.digest);
});

test("AgentIdentity -> digest_y derivation equals the Python reference", () => {
    for (const e of fixture.entries)
        assert.deepEqual(
            agentDigestFromMetadata(e.wire.q, e.wire.o, e.wire.metadata as never),
            e.wire.digest_y
        );
});

test("untampered chain passes every check except the (absent) wallet binding", async () => {
    const res = await verifyTrail(entriesOf(fixture), { nowUnix: 1 });
    for (const e of res.entries) {
        assert.ok(e.checks.signature.ok);
        assert.ok(e.checks.claimsBound.ok, `claims ${e.seq}`);
        assert.ok(e.checks.chainLink.ok, `chain ${e.seq}: ${e.checks.chainLink.detail}`);
        assert.ok(e.checks.issuer.ok);
    }
    assert.equal(res.entries[0].checks.wallet.ok, false);
    assert.equal(res.ok, false);
});

test("editing signed claims is detected", async () => {
    const t = entriesOf(fixture);
    (t[1].wire.metadata.task_context as Record<string, Json>).data = { side: "sell", qty: 999 };
    const res = await verifyTrail(t, { nowUnix: 1 });
    assert.equal(res.entries[1].checks.claimsBound.ok, false);
});

test("removing or reordering an entry breaks the chain", async () => {
    const t = entriesOf(fixture);
    const dropped = [t[0], { ...t[2], seq: 1 }];
    dropped[1].wire.metadata.task_context = { ...dropped[1].wire.metadata.task_context, seq: 1 };
    const res = await verifyTrail(dropped, { nowUnix: 1 });
    assert.equal(res.entries[1].checks.chainLink.ok, false);
});

test("a cert signed by a different issuer key is flagged", async () => {
    const t = entriesOf(fixture);
    t[2].wire.pubkey_fp = "0".repeat(64);
    const res = await verifyTrail(t, { nowUnix: 1 });
    assert.equal(res.entries[2].checks.issuer.ok, false);
});

test("a corrupted UOV signature is flagged without any server call", async () => {
    const t = entriesOf(fixture);
    t[1].wire.sigma = t[1].wire.sigma.map((x, i) => (i === 0 ? (x + 1) % t[1].wire.q : x));
    const res = await verifyTrail(t, { nowUnix: 1 });
    assert.equal(res.entries[0].checks.signature.ok, true);
    assert.equal(res.entries[1].checks.signature.ok, false);
});

test("a trail pinned to a different issuer fingerprint fails every entry", async () => {
    const res = await verifyTrail(entriesOf(fixture), { expectedIssuerFp: "0".repeat(64), nowUnix: 1 });
    assert.ok(res.entries.every((e) => !e.checks.signature.ok && !e.checks.issuer.ok));
});

test("EVM wallet signature round-trips and rejects tampering", async () => {
    const account = privateKeyToAccount(
        "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
    );
    const did = didForEvm(account.address);
    const message = bindingMessage({ did, agentName: "bot", nonce: "n1", issuedAt: "2026-01-01T00:00:00Z" });
    const signature = await account.signMessage({ message });
    const proof = { scheme: "eip191" as const, address: account.address, message, signature };
    assert.equal(await verifyWalletSignature(proof), true);
    assert.equal(await verifyWalletSignature({ ...proof, message: message + "x" }), false);
});

test("Solana wallet signature round-trips and rejects tampering", async () => {
    const secret = ed25519.utils.randomSecretKey();
    const address = bs58.encode(ed25519.getPublicKey(secret));
    const did = didForSolana(address);
    const message = bindingMessage({ did, agentName: "bot", nonce: "n1", issuedAt: "2026-01-01T00:00:00Z" });
    const signature = bs58.encode(ed25519.sign(utf8ToBytes(message), secret));
    const proof = { scheme: "ed25519" as const, address, message, signature };
    assert.equal(await verifyWalletSignature(proof), true);
    assert.equal(await verifyWalletSignature({ ...proof, message: message + "x" }), false);
});
