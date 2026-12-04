import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { CertWire } from "./trail";
import {
    decodeCompactCert,
    encodeCompactCert,
    payloadFromHash,
    resolvePublicKey,
    toCompactCert,
    verificationLink,
    verifyPortableCert,
    MAX_FRAGMENT_CHARS,
} from "./portable";
import { publicKeyFingerprint, type PublicMapWire } from "./uov";
import { verifyCertificateLocally } from "./portable";
import { buildCertPdf, buildPrintHtml, certFileLabel, escapeHtml, qrDataUrl } from "./export";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";

type Fixture = { did: string; entries: { wire: CertWire; digest: string }[] };
const fixture: Fixture = JSON.parse(
    readFileSync(new URL("./__fixtures__/agent_chain.json", import.meta.url), "utf8")
);

const genesis = structuredClone(fixture.entries[0].wire);
const key = genesis.public_key as PublicMapWire;
const fp = genesis.pubkey_fp;
const NOW = 1;

const serverKey = async () => key;

test("compact certificate drops the public key and keeps the fingerprint", () => {
    const compact = toCompactCert(genesis);
    assert.equal("public_key" in compact, false);
    assert.equal(compact.pubkey_fp, fp);
    assert.deepEqual(compact.sigma, genesis.sigma);
});

test("payload round-trips through the fragment encoding", () => {
    const compact = toCompactCert(genesis);
    const payload = encodeCompactCert(compact);
    assert.deepEqual(decodeCompactCert(payload), compact);
    assert.ok(/^[A-Za-z0-9_-]+$/.test(payload));
    const link = verificationLink("https://sv.example/", compact);
    assert.equal(link.startsWith("https://sv.example/v#"), true);
    assert.equal(payloadFromHash(link.slice(link.indexOf("#"))), payload);
});

test("decoder rejects oversized, non-base64url and malformed payloads", () => {
    assert.throws(() => decodeCompactCert("A".repeat(MAX_FRAGMENT_CHARS + 1)));
    assert.throws(() => decodeCompactCert("not base64!"));
    const noFp = { ...toCompactCert(genesis), pubkey_fp: "xyz" };
    assert.throws(() => decodeCompactCert(encodeCompactCert(noFp as never)));
    assert.throws(() => decodeCompactCert(encodeCompactCert({ pubkey_fp: fp } as never)));
});

test("verifies a key-less certificate against the pinned fingerprint and a key from the server", async () => {
    const ok = await verifyPortableCert(toCompactCert(genesis), {
        pinnedFingerprint: fp,
        candidates: [serverKey],
        nowUnix: NOW,
    });
    assert.equal(ok.ok, true, JSON.stringify(ok.checks));
    assert.equal(ok.did, fixture.did);
});

test("a different pinned issuer is rejected before any key is used", async () => {
    const other = "0".repeat(64);
    const res = await verifyPortableCert(toCompactCert(genesis), {
        pinnedFingerprint: other,
        candidates: [serverKey],
        nowUnix: NOW,
    });
    assert.equal(res.ok, false);
    assert.equal(res.checks.issuer.ok, false);
    assert.equal(res.checks.signature.ok, false);
});

test("a hostile key source cannot substitute a key with a different fingerprint", async () => {
    const forged: PublicMapWire = structuredClone(key);
    forged.polys[0].const = (forged.polys[0].const + 1) % forged.q;
    assert.notEqual(publicKeyFingerprint(forged), fp);

    const res = await verifyPortableCert(toCompactCert(genesis), {
        pinnedFingerprint: fp,
        candidates: [async () => forged],
        nowUnix: NOW,
    });
    assert.equal(res.ok, false);
    assert.equal(res.checks.key.ok, false);
});

test("a failing source is skipped in favour of a later valid one", async () => {
    const resolved = await resolvePublicKey(fp, [
        async () => {
            throw new Error("network down");
        },
        async () => null,
        serverKey,
    ]);
    assert.equal(resolved.ok, true);
    if (resolved.ok) assert.equal(resolved.source, 2);
});

test("tampered signature and tampered claims are both detected", async () => {
    const badSig = toCompactCert(genesis);
    badSig.sigma = [...badSig.sigma];
    badSig.sigma[0] = (badSig.sigma[0] + 1) % key.q;
    const r1 = await verifyPortableCert(badSig, { pinnedFingerprint: fp, candidates: [serverKey], nowUnix: NOW });
    assert.equal(r1.checks.signature.ok, false);

    const badClaims = toCompactCert(genesis);
    badClaims.metadata = { ...badClaims.metadata, agent_did: "did:pkh:eip155:1:0x0000000000000000000000000000000000000002" };
    const r2 = await verifyPortableCert(badClaims, { pinnedFingerprint: fp, candidates: [serverKey], nowUnix: NOW });
    assert.equal(r2.checks.claimsBound.ok, false);
    assert.equal(r2.ok, false);
});

test("expired certificates fail the expiry check", async () => {
    const res = await verifyPortableCert(toCompactCert(genesis), {
        pinnedFingerprint: fp,
        candidates: [serverKey],
        nowUnix: Number(genesis.metadata.expires_at_unix) + 1,
    });
    assert.equal(res.checks.expiry.ok, false);
    assert.equal(res.ok, false);
});

test("QR code and PDF export produce output for a certificate", async () => {
    const url = await qrDataUrl("https://sv.example/v#" + encodeCompactCert(toCompactCert(genesis)));
    assert.ok(url.startsWith("data:image/png;base64,"));

    const pdf = await buildCertPdf({ wire: genesis, link: "https://sv.example/v#x" });
    assert.equal(new TextDecoder().decode(pdf.slice(0, 5)), "%PDF-");
    assert.ok(pdf.length > 2000);

    const doc = await PDFDocument.load(pdf);
    assert.equal(doc.getTitle(), "SilentVerify certificate");
    assert.equal(doc.getPageCount(), 1);
    const names = doc.catalog.lookup(PDFName.of("Names")) as PDFDict;
    const embedded = names.lookup(PDFName.of("EmbeddedFiles")) as PDFDict;
    const list = embedded.lookup(PDFName.of("Names")) as PDFArray;
    assert.equal((list.lookup(0) as PDFString).decodeText(), "silentverify-cert.json");
});

test("verify page verdict: full certificate with embedded key", async () => {
    const v = await verifyCertificateLocally(structuredClone(genesis), { pinnedFingerprint: fp, nowUnix: NOW });
    assert.equal(v.valid, true, v.detail);
    assert.equal(v.pubkey_fp, fp);
    assert.equal(v.cert_type, String(genesis.metadata.cert_type ?? "agent"));
});

test("verify page verdict: wrong pinned issuer, tampered claims, v1 schema and missing key", async () => {
    const wrongPin = await verifyCertificateLocally(structuredClone(genesis), { pinnedFingerprint: "1".repeat(64), nowUnix: NOW });
    assert.equal(wrongPin.valid, false);

    const tampered = structuredClone(genesis);
    tampered.metadata = { ...tampered.metadata, agent_did: "did:example:forged" };
    const t = await verifyCertificateLocally(tampered, { pinnedFingerprint: fp, nowUnix: NOW });
    assert.equal(t.valid, false);
    assert.match(t.detail, /altered after signing/);

    const v1 = structuredClone(genesis);
    v1.schema_version = "silentverify.state_cert/v1";
    const old = await verifyCertificateLocally(v1, { pinnedFingerprint: fp, nowUnix: NOW });
    assert.equal(old.valid, false);
    assert.match(old.detail, /not accepted/);

    const noKey = structuredClone(genesis);
    delete noKey.public_key;
    const missing = await verifyCertificateLocally(noKey, { pinnedFingerprint: fp, nowUnix: NOW });
    assert.equal(missing.valid, false);
    assert.match(missing.detail, /no source/);
});

test("verify page verdict: key from a later source when the embedded key is wrong", async () => {
    const wrongKey = structuredClone(genesis);
    (wrongKey.public_key as PublicMapWire).polys[0].const = ((key.polys[0].const + 1) % key.q);
    const v = await verifyCertificateLocally(wrongKey, {
        pinnedFingerprint: fp,
        keySources: [async () => key],
        nowUnix: NOW,
    });
    assert.equal(v.valid, true, v.detail);
});

test("verify page verdict rejects non-certificates", async () => {
    await assert.rejects(verifyCertificateLocally({ foo: 1 }, { pinnedFingerprint: fp }));
    await assert.rejects(verifyCertificateLocally(null, { pinnedFingerprint: fp }));
});

test("print document carries QR, link and full JSON, and escapes markup", () => {
    const wire = structuredClone(genesis);
    wire.metadata = { ...wire.metadata, agent_did: 'did:x:<script>alert("1")</script>' };
    const html = buildPrintHtml({ wire, link: "https://example.test/v#abc&x=<1>", qr: "data:image/png;base64,AAAA" });
    assert.match(html, /<img src="data:image\/png;base64,AAAA"/);
    assert.ok(html.includes("https://example.test/v#abc&amp;x=&lt;1&gt;"));
    assert.ok(html.includes(escapeHtml(JSON.stringify(wire, null, 2))));
    assert.ok(!html.includes("<script>alert"));
    assert.ok(html.includes("window.print()"));
    assert.ok(!buildPrintHtml({ wire, link: "l", qr: "q", autoPrint: false }).includes("window.print()"));
});

test("file label is a safe slug", () => {
    assert.equal(certFileLabel({ metadata: { agent_did: "did:example:Acme Agent/7" } }), "did-example-acme-agent-7");
    assert.equal(certFileLabel({ metadata: { chain_id: "eip155:1", block_height: "19000000" } }), "eip155-1-19000000");
    assert.equal(certFileLabel({ metadata: {} }), "certificate");
});

test("PDF embeds the logo when given and still builds without a usable one", async () => {
    const logo = new Uint8Array(readFileSync(new URL("../../public/img/silentverify-logo.png", import.meta.url)));
    const images = async (bytes: Uint8Array) => {
        const doc = await PDFDocument.load(bytes);
        const resources = doc.getPage(0).node.Resources() as PDFDict;
        return (resources.lookup(PDFName.of("XObject")) as PDFDict).keys().length;
    };
    const link = "https://sv.example/v#x";
    assert.equal(await images(await buildCertPdf({ wire: genesis, link })), 1);
    assert.equal(await images(await buildCertPdf({ wire: genesis, link, logo })), 2);
    assert.equal(await images(await buildCertPdf({ wire: genesis, link, logo: new Uint8Array([1, 2, 3]) })), 1);
});
