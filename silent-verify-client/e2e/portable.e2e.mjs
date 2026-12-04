/**
 * Browser end-to-end test for the portable verifier (/v). Requires:
 *   - the API running (default http://127.0.0.1:8765), with the dev key accepted
 *   - the client running (default http://127.0.0.1:3100), e.g. `yarn build && yarn start -p 3100`
 *
 * It issues a live certificate, builds verifier links from it, and checks that /v accepts the
 * genuine link and rejects a tampered one and a wrong pinned issuer. It also checks that /verify
 * accepts a pasted full certificate in the browser without calling the server's verify endpoint.
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const API = process.env.API_URL ?? "http://127.0.0.1:8765";
const API_KEY = process.env.SILENTVERIFY_E2E_KEY ?? "sv_dev_test_key";

const issued = await fetch(`${API}/api/v1/certs/agent/issue`, {
    method: "POST",
    headers: { "content-type": "application/json", "X-API-Key": API_KEY },
    body: JSON.stringify({
        agent_did: "did:example:portable-e2e",
        capabilities: { passport: true },
        task_context: { seq: 0, kind: "genesis" },
        expires_in_days: 30,
    }),
});
assert.equal(issued.status, 200, `issue failed: ${issued.status}`);
const wire = (await issued.json()).cert;

const fp = wire.pubkey_fp;
const compact = (w) => {
    const { public_key: _key, ...c } = w;
    void _key;
    return c;
};
const payload = (c) => Buffer.from(JSON.stringify(c)).toString("base64url");
const good = `${BASE}/v#${payload(compact(wire))}`;
const tamperedCert = structuredClone(compact(wire));
tamperedCert.metadata.agent_did = "did:example:attacker";
const tampered = `${BASE}/v#${payload(tamperedCert)}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));

async function verdictFor(url) {
    await page.goto(url, { waitUntil: "networkidle" });
    const verdict = page.getByTestId("portable-verdict");
    await verdict.waitFor({ timeout: 20000 });
    return verdict.textContent();
}

assert.equal((await verdictFor(good)).trim(), "VALID");
assert.equal((await verdictFor(tampered)).trim(), "INVALID");
const claims = await page.getByTestId("portable-check-claimsBound").textContent();
assert.ok(claims.startsWith("✗"), claims);

await page.goto(`${BASE}/v?pin=${"0".repeat(64)}`, { waitUntil: "networkidle" });
await page.getByTestId("portable-input").fill(good);
const issuer = page.getByTestId("portable-check-issuer");
await issuer.waitFor({ timeout: 20000 });
assert.ok((await issuer.textContent()).startsWith("✗"), "wrong pin must fail the issuer check");

const serverVerifyCalls = [];
page.on("request", (r) => {
    if (r.url().includes("/certs/verify")) serverVerifyCalls.push(r.url());
});
await page.goto(`${BASE}/verify`, { waitUntil: "networkidle" });
await page.waitForFunction(() => document.querySelector('[data-testid="verify-issuer"]')?.value.length === 64, null, {
    timeout: 20000,
});
const certBox = page.locator('textarea[placeholder^="Paste the full cert"]');
await certBox.fill(JSON.stringify(wire));
await page.getByRole("button", { name: "Verify", exact: true }).click();
await page.getByRole("heading", { name: "Valid Certificate" }).waitFor({ timeout: 20000 });

async function checkSharePanel(expectedDid) {
    await page.getByTestId("share-qr").waitFor({ timeout: 20000 });
    const link = (await page.getByTestId("share-link").textContent()).trim();
    assert.ok(link.startsWith(`${BASE}/v#`), link);

    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByTestId("download-json").click(),
    ]);
    const { readFile } = await import("node:fs/promises");
    const saved = JSON.parse(await readFile(await download.path(), "utf8"));
    assert.equal(saved.metadata.agent_did, expectedDid);
    assert.ok(saved.public_key, "downloaded JSON keeps the full certificate with its public key");

    const [pdfDownload] = await Promise.all([
        page.waitForEvent("download"),
        page.getByTestId("download-pdf").click(),
    ]);
    const { PDFDocument, PDFName } = await import("pdf-lib");
    const pdfDoc = await PDFDocument.load(await readFile(await pdfDownload.path()));
    const xobjects = pdfDoc.getPage(0).node.Resources().lookup(PDFName.of("XObject"));
    assert.equal(xobjects.keys().length, 2, "PDF embeds the QR code and the logo");

    const [popup] = await Promise.all([
        page.waitForEvent("popup"),
        page.getByTestId("print-certificate").click(),
    ]);
    await popup.waitForLoadState("domcontentloaded");
    const qrSrc = await popup.locator("img").getAttribute("src");
    assert.ok(qrSrc?.startsWith("data:image/png;base64,"), "print page shows the QR code");
    const body = await popup.locator("pre").textContent();
    assert.equal(JSON.parse(body).metadata.agent_did, expectedDid);
    assert.ok((await popup.content()).includes(link.replace(/&/g, "&amp;")));
    await popup.close();
}
await checkSharePanel("did:example:portable-e2e");

await certBox.fill(JSON.stringify({ ...wire, metadata: { ...wire.metadata, agent_did: "did:example:forged" } }));
await page.getByRole("button", { name: "Verify", exact: true }).click();
await page.getByRole("heading", { name: "Invalid or tampered" }).waitFor({ timeout: 20000 });
assert.deepEqual(serverVerifyCalls, [], "/verify must not ask the server whether a certificate is valid");

await page.goto(`${BASE}/docs?demo=agent`, { waitUntil: "networkidle" });
await page.waitForFunction(
    () => (document.querySelector('input[type="password"]')?.value ?? "").length > 0,
    null,
    { timeout: 20000 }
);
await page.getByRole("tab", { name: "Issue agent cert" }).click();
await page.getByRole("button", { name: "Issue agent certificate" }).click();
await page.getByTestId("issued-certificate").waitFor({ timeout: 30000 });
await checkSharePanel("did:example:acme-deploy-bot");

assert.deepEqual(pageErrors, [], "page raised uncaught errors");
await browser.close();
console.log(`PORTABLE E2E PASSED (issuer ${fp.slice(0, 12)}…)`);
