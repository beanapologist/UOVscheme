import { test } from "node:test";
import assert from "node:assert/strict";
import {
    AgentError,
    discover,
    issueAgentCertificate,
    normalizeFingerprint,
    parseTrail,
    verifyCertificate,
    verifyTrailInput,
} from "../src/core";
import { bundle, genesis, issuerFp, jsonResponse, NOW, publicKey } from "./fixture";

test("a certificate with an embedded key verifies against the pinned issuer", async () => {
    const v = await verifyCertificate(genesis(), { issuer: issuerFp, nowUnix: NOW });
    assert.equal(v.valid, true, v.detail);
    assert.equal(v.issuer_pinned, issuerFp);
    assert.equal(v.pubkey_fp, issuerFp);
});

test("a response body that wraps the certificate is accepted, as a string or an object", async () => {
    const body = { status: "issued", cert: genesis() };
    assert.equal((await verifyCertificate(body, { issuer: issuerFp, nowUnix: NOW })).valid, true);
    assert.equal((await verifyCertificate(JSON.stringify(body), { issuer: issuerFp.toUpperCase(), nowUnix: NOW })).valid, true);
});

test("a wrong pin, altered claims and a missing pin are all rejected", async () => {
    assert.equal((await verifyCertificate(genesis(), { issuer: "1".repeat(64), nowUnix: NOW })).valid, false);

    const tampered = genesis();
    tampered.metadata.agent_did = "did:example:forged";
    const v = await verifyCertificate(tampered, { issuer: issuerFp, nowUnix: NOW });
    assert.equal(v.valid, false);
    assert.match(v.detail, /altered after signing/);

    await assert.rejects(verifyCertificate(genesis(), { issuer: undefined }), (e: AgentError) => e.code === "usage");
    await assert.rejects(verifyCertificate(genesis(), { issuer: "abc" }), (e: AgentError) => e.code === "usage");
});

test("input that is not a certificate is an error, not a verdict", async () => {
    await assert.rejects(verifyCertificate("not json", { issuer: issuerFp }), (e: AgentError) => e.code === "invalid_input");
    await assert.rejects(verifyCertificate([1], { issuer: issuerFp }), (e: AgentError) => e.code === "invalid_input");
    await assert.rejects(verifyCertificate({ foo: 1 }, { issuer: issuerFp }), /not a certificate/);
});

test("the key can come from a server, but only if it hashes to the pin", async () => {
    const compact = genesis();
    delete compact.public_key;

    const honest = async () => jsonResponse({ pubkey_fp: issuerFp, public_key: publicKey });
    const ok = await verifyCertificate(compact, { issuer: issuerFp, server: "https://sv.test", nowUnix: NOW, fetchImpl: honest as never });
    assert.equal(ok.valid, true, ok.detail);

    const forged = structuredClone(publicKey) as { polys: { const: number }[]; q: number };
    forged.polys[0].const = (forged.polys[0].const + 1) % forged.q;
    const hostile = async () => jsonResponse({ public_key: forged });
    const bad = await verifyCertificate(compact, { issuer: issuerFp, server: "https://sv.test", nowUnix: NOW, fetchImpl: hostile as never });
    assert.equal(bad.valid, false);

    const down = async () => {
        throw new Error("connection refused");
    };
    const unreachable = await verifyCertificate(compact, { issuer: issuerFp, server: "https://sv.test", nowUnix: NOW, fetchImpl: down as never });
    assert.equal(unreachable.valid, false);
});

test("an expired certificate is invalid", async () => {
    const v = await verifyCertificate(genesis(), { issuer: issuerFp, nowUnix: 4_000_000_000 });
    assert.equal(v.valid, false);
    assert.match(v.detail, /expir/i);
});

test("a trail reports per-entry failures, and a tampered entry is caught", async () => {
    const clean = await verifyTrailInput(bundle(), { issuer: issuerFp, nowUnix: NOW });
    assert.equal(clean.entries.length, 3);
    for (const e of clean.entries) {
        assert.deepEqual(
            e.failed.map((f) => f.check),
            e.seq === 0 ? ["wallet"] : [],
            `entry ${e.seq}: only the genesis lacks its wallet binding`
        );
    }
    assert.equal(clean.ok, false);

    const b = bundle();
    b.entries[1].wire.metadata.task_context = { ...b.entries[1].wire.metadata.task_context, extra: "x" };
    const tampered = await verifyTrailInput(b, { issuer: issuerFp, nowUnix: NOW });
    assert.ok(tampered.entries[1].failed.some((f) => f.check === "claimsBound"));
});

test("a trail may be a bare array of entries, and an empty or malformed one is an error", () => {
    assert.equal(parseTrail(bundle().entries.map((e) => e.wire)).length, 3);
    assert.throws(() => parseTrail({ entries: [] }), AgentError);
    assert.throws(() => parseTrail("[]"), AgentError);
    assert.throws(() => parseTrail([{ nothing: true }]), AgentError);
});

test("a trail without embedded keys gets the key from the server only if it matches the pin", async () => {
    const stripped = bundle();
    for (const e of stripped.entries) delete e.wire.public_key;

    const without = await verifyTrailInput(stripped, { issuer: issuerFp, nowUnix: NOW });
    assert.ok(without.entries[0].failed.some((f) => f.check === "signature"));

    const honest = async () => jsonResponse({ public_key: publicKey });
    const withKey = await verifyTrailInput(stripped, {
        issuer: issuerFp,
        server: "https://sv.test",
        nowUnix: NOW,
        fetchImpl: honest as never,
    });
    assert.ok(withKey.entries.every((e) => !e.failed.some((f) => f.check === "signature")));
});

test("fingerprints are normalised", () => {
    assert.equal(normalizeFingerprint(` ${issuerFp.toUpperCase()} `), issuerFp);
    assert.throws(() => normalizeFingerprint(undefined), AgentError);
});

test("discover reads the discovery document and rejects anything else", async () => {
    const doc = { schema: "silentverify.discovery/v1", issuer: { pubkey_fp: issuerFp, trust_note: "n" } };
    const seen: string[] = [];
    const fetchImpl = async (url: string) => {
        seen.push(url);
        return jsonResponse(doc);
    };
    assert.equal((await discover("https://sv.test/", fetchImpl as never)).issuer.pubkey_fp, issuerFp);
    assert.deepEqual(seen, ["https://sv.test/.well-known/silentverify.json"]);

    await assert.rejects(discover("https://sv.test", (async () => jsonResponse({ hello: 1 })) as never), /discovery document/);
    await assert.rejects(discover(undefined), (e: AgentError) => e.code === "usage");
    await assert.rejects(discover("ftp://x"), (e: AgentError) => e.code === "usage");
});

test("server errors surface the structured code and whether to retry", async () => {
    const limited = async () =>
        jsonResponse({ detail: "x", error: { code: "rate_limited", message: "slow down", retryable: true } }, 429);
    await assert.rejects(discover("https://sv.test", limited as never), /429 rate_limited: slow down \(retryable\)/);

    const quota = async () =>
        jsonResponse({ detail: "x", error: { code: "quota_exceeded", message: "monthly", retryable: false } }, 429);
    await assert.rejects(
        issueAgentCertificate("https://sv.test", "k", { agent_did: "did:x:1", capabilities: {} }, quota as never),
        (e: AgentError) => e.code === "server" && !/retryable/.test(e.message)
    );
});

test("issuing sends the key in a header and needs one", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const fetchImpl = async (url: string, init: RequestInit) => {
        seen = { url, init };
        return jsonResponse({ status: "issued", cert: genesis() });
    };
    const out = await issueAgentCertificate(
        "https://sv.test",
        "secret-key",
        { agent_did: "did:x:1", capabilities: { a: true } },
        fetchImpl as never
    );
    assert.equal(out.pubkey_fp, issuerFp);
    assert.equal(seen?.url, "https://sv.test/api/v1/certs/agent/issue");
    assert.equal((seen?.init.headers as Record<string, string>)["x-api-key"], "secret-key");
    assert.equal(JSON.parse(String(seen?.init.body)).expires_in_days, 30);

    await assert.rejects(
        issueAgentCertificate("https://sv.test", undefined, { agent_did: "did:x:1", capabilities: {} }),
        (e: AgentError) => e.code === "usage"
    );
});
