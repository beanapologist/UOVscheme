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

await certBox.fill(JSON.stringify({ ...wire, metadata: { ...wire.metadata, agent_did: "did:example:forged" } }));
await page.getByRole("button", { name: "Verify", exact: true }).click();
await page.getByRole("heading", { name: "Invalid or tampered" }).waitFor({ timeout: 20000 });
assert.deepEqual(serverVerifyCalls, [], "/verify must not ask the server whether a certificate is valid");

assert.deepEqual(pageErrors, [], "page raised uncaught errors");
await browser.close();
console.log(`PORTABLE E2E PASSED (issuer ${fp.slice(0, 12)}…)`);
