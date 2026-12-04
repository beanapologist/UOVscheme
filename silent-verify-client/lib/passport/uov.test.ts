import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hexToBytes } from "@noble/hashes/utils.js";
import {
    evalPublicMap,
    hashMessageToDigest,
    publicKeyFingerprint,
    quadIndex,
    validatePublicMap,
    verifyUovCertificate,
    type PublicMapWire,
    type UovCertWire,
} from "./uov";

type Vectors = {
    valid: { toy: UovCertWire; production: UovCertWire };
    legacy_v1_embedding_signing_key: Partial<UovCertWire>;
    message_hashes: { q: number; o: number; message_hex: string; digest: number[] }[];
};
const vectors: Vectors = JSON.parse(
    readFileSync(new URL("./__fixtures__/uov_vectors.json", import.meta.url), "utf8")
);
const clone = <T,>(x: T): T => structuredClone(x);

for (const name of ["toy", "production"] as const) {
    test(`${name}: Python-issued v2 certificate verifies locally`, () => {
        const w = vectors.valid[name];
        const v = verifyUovCertificate(w);
        assert.equal(v.ok, true, v.reason);
        assert.equal(publicKeyFingerprint(w.public_key), w.pubkey_fp);
        assert.equal(verifyUovCertificate(w, { pinnedFingerprint: w.pubkey_fp }).ok, true);
    });

    test(`${name}: any single changed signature coordinate is rejected`, () => {
        const w = vectors.valid[name];
        for (let i = 0; i < w.sigma.length; i++) {
            const t = clone(w);
            t.sigma[i] = (t.sigma[i] + 1) % t.q;
            assert.equal(verifyUovCertificate(t).ok, false, `coordinate ${i}`);
        }
    });

    test(`${name}: any single changed digest coordinate is rejected`, () => {
        const w = vectors.valid[name];
        for (let i = 0; i < w.digest_y.length; i++) {
            const t = clone(w);
            t.digest_y[i] = (t.digest_y[i] + 1) % t.q;
            assert.equal(verifyUovCertificate(t).ok, false, `coordinate ${i}`);
        }
    });
}

test("pinned fingerprint mismatch is rejected even for a valid certificate", () => {
    const v = verifyUovCertificate(vectors.valid.toy, { pinnedFingerprint: "0".repeat(64) });
    assert.equal(v.ok, false);
    assert.match(v.reason, /pinned/);
});

test("swapping in a different public key under the old fingerprint is rejected", () => {
    const t = clone(vectors.valid.toy);
    t.public_key = clone(vectors.valid.production.public_key);
    assert.equal(verifyUovCertificate(t).ok, false);
});

test("editing the public key without updating pubkey_fp is rejected", () => {
    const t = clone(vectors.valid.toy);
    t.public_key.polys[0].const = (t.public_key.polys[0].const + 1) % t.q;
    const v = verifyUovCertificate(t);
    assert.equal(v.ok, false);
    assert.match(v.reason, /pubkey_fp/);
});

test("a re-fingerprinted edited key still cannot validate the old signature", () => {
    const t = clone(vectors.valid.toy);
    t.public_key.polys[0].const = (t.public_key.polys[0].const + 1) % t.q;
    t.pubkey_fp = publicKeyFingerprint(t.public_key);
    assert.equal(verifyUovCertificate(t).ok, false);
});

test("schema v1 certificates, which embed the signing key, never verify", () => {
    const v = verifyUovCertificate(vectors.legacy_v1_embedding_signing_key);
    assert.equal(v.ok, false);
    assert.match(v.reason, /v1|forged/);
});

test("relabelling a v1 key as v2 is rejected as a malformed public key", () => {
    const t = clone(vectors.legacy_v1_embedding_signing_key) as Record<string, unknown>;
    t.schema_version = "silentverify.state_cert/v2";
    assert.equal(verifyUovCertificate(t as never).ok, false);
});

test("the public key carries no signing material", () => {
    const keys = Object.keys(vectors.valid.production.public_key).sort();
    assert.deepEqual(keys, ["format", "o", "polys", "q", "v"]);
    assert.ok(!JSON.stringify(vectors.valid.production).includes("central_map"));
});

test("malformed public keys are rejected without throwing", () => {
    const base = vectors.valid.toy.public_key;
    const cases: Array<(pk: PublicMapWire) => void> = [
        (pk) => (pk.format = "x"),
        (pk) => (pk.q = 32),
        (pk) => (pk.q = 2 ** 25 + 1),
        (pk) => (pk.o = 3),
        (pk) => pk.polys.pop(),
        (pk) => pk.polys[0].quad.pop(),
        (pk) => pk.polys[0].lin.push(0),
        (pk) => (pk.polys[0].const = -1),
        (pk) => (pk.polys[0].lin[0] = 1.5),
        (pk) => (pk.polys[0].lin[0] = 1e18),
        (pk) => ((pk.polys[0].lin as unknown[])[0] = "1"),
        (pk) => ((pk as { polys: unknown }).polys = null),
        (pk) => ((pk.o = 1e6), (pk.v = 1e6)),
    ];
    for (const [i, mutate] of cases.entries()) {
        const pk = clone(base);
        mutate(pk);
        assert.equal(validatePublicMap(pk).ok, false, `case ${i}`);
    }
    assert.equal(validatePublicMap(null).ok, false);
    assert.equal(validatePublicMap("x").ok, false);
});

test("quadIndex enumerates the upper triangle exactly once", () => {
    const n = 7;
    const seen: number[] = [];
    for (let i = 0; i < n; i++) for (let j = i; j < n; j++) seen.push(quadIndex(n, i, j));
    assert.deepEqual(
        [...seen].sort((a, b) => a - b),
        Array.from({ length: (n * (n + 1)) / 2 }, (_, k) => k)
    );
});

test("random signatures never verify", () => {
    const w = clone(vectors.valid.production);
    let hits = 0;
    for (let t = 0; t < 200; t++) {
        const sigma = w.sigma.map(() => Math.floor(Math.random() * w.q));
        const y = evalPublicMap(w.public_key, sigma);
        if (y.every((v, i) => v === w.digest_y[i])) hits++;
    }
    assert.equal(hits, 0);
});

test("hash_message_to_digest equals the Python reference", () => {
    assert.ok(vectors.message_hashes.length >= 12);
    for (const m of vectors.message_hashes)
        assert.deepEqual(hashMessageToDigest(m.q, m.o, hexToBytes(m.message_hex)), m.digest);
});
