/**
 * Browser end-to-end test for /passport. Requires:
 *   - the API running (default http://127.0.0.1:8765)
 *   - the client running (default http://127.0.0.1:3100), e.g. `yarn build && yarn start -p 3100`
 *
 * A mock EIP-1193/EIP-6963 wallet is injected into the page. Its signatures are
 * produced in Node with a real secp256k1 key, so wallet proofs are genuine.
 * Set VIDEO_DIR to record a video.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { privateKeyToAccount } from "viem/accounts";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const VIDEO_DIR = process.env.VIDEO_DIR;
const account = privateKeyToAccount(
    "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
);
const viewport = { width: 1280, height: 900 };

const browser = await chromium.launch();
const context = await browser.newContext({
    viewport,
    acceptDownloads: true,
    ...(VIDEO_DIR ? { recordVideo: { dir: VIDEO_DIR, size: viewport } } : {}),
});

await context.exposeFunction("__nodeSign", (message) => account.signMessage({ message }));

await context.addInitScript((address) => {
    const hexToUtf8 = (h) =>
        new TextDecoder().decode(Uint8Array.from(h.slice(2).match(/../g).map((b) => parseInt(b, 16))));
    const provider = {
        async request({ method, params }) {
            switch (method) {
                case "eth_requestAccounts":
                case "eth_accounts":
                    return [address];
                case "eth_chainId":
                    return "0x1";
                case "personal_sign":
                    return window.__nodeSign(hexToUtf8(params[0]));
                default:
                    throw new Error("mock wallet: unsupported " + method);
            }
        },
        on() {},
        removeListener() {},
    };
    const info = { uuid: "mock-wallet-0001", name: "Mock Wallet", icon: "data:image/svg+xml,<svg/>", rdns: "test.mock" };
    window.addEventListener("eip6963:requestProvider", () =>
        window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }))
    );

    // visible cursor for recordings
    window.addEventListener("DOMContentLoaded", () => {
        const dot = document.createElement("div");
        dot.style.cssText =
            "position:fixed;z-index:2147483647;width:18px;height:18px;border-radius:50%;background:rgba(255,60,60,.75);border:2px solid #fff;pointer-events:none;left:-30px;top:-30px;transform:translate(-50%,-50%)";
        document.body.appendChild(dot);
        window.addEventListener("mousemove", (e) => {
            dot.style.left = e.clientX + "px";
            dot.style.top = e.clientY + "px";
        }, true);
    });
}, account.address);

const page = await context.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
page.on("console", (m) => m.type() === "error" && problems.push("console: " + m.text()));

async function click(selector) {
    const el = page.locator(selector).first();
    await el.scrollIntoViewIfNeeded();
    const box = await el.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    await page.waitForTimeout(250);
    await el.click();
}
const step = (m) => console.log("•", m);

step("page loads without crashing");
const res = await page.goto(`${BASE}/passport`, { waitUntil: "networkidle" });
assert.equal(res.status(), 200);
await page.getByTestId("passport").waitFor();

step("detect + connect wallet");
await click('[data-testid^="connect-"]');
await page.getByTestId("wallet-connected").waitFor();
const did = await page.getByTestId("did").innerText();
assert.equal(did, `did:pkh:eip155:1:${account.address}`);

step("sign binding message + create passport (genesis cert)");
await page.getByTestId("agent-name").fill("e2e-agent");
await click('[data-testid="create-passport"]');
await page.getByTestId("entry-0").waitFor({ timeout: 30000 });

step("record two chained actions (wallet-signed)");
for (const [summary, qty] of [["Bought 1 ETH (paper)", 1], ["Sold 1 ETH (paper)", 1]]) {
    await page.getByTestId("action-summary").fill(summary);
    await page.getByTestId("action-data").fill(JSON.stringify({ symbol: "ETH-USD", qty }));
    await click('[data-testid="record-action"]');
    await page.getByText(summary, { exact: true }).waitFor({ timeout: 30000 });
}
await page.getByTestId("entry-2").waitFor();

step("floats are rejected with a clear message");
await page.getByTestId("action-data").fill('{"price": 1.5}');
await click('[data-testid="record-action"]');
await page.getByText(/floats are not allowed/).first().waitFor();
await page.getByTestId("action-data").fill("{}");

step("verify trail -> VERIFIED, computed locally with no server verification call");
const serverVerifyCalls = [];
page.on("request", (r) => {
    if (/\/certs\/verify/.test(r.url())) serverVerifyCalls.push(r.url());
});
await click('[data-testid="verify-trail"]');
await page.getByTestId("verdict").filter({ hasText: "VERIFIED" }).waitFor({ timeout: 30000 });
for (const i of [0, 1, 2]) {
    await page.getByTestId(`check-${i}-wallet`).filter({ hasText: "✓" }).waitFor();
    await page.getByTestId(`check-${i}-signature`).filter({ hasText: "✓" }).waitFor();
}
assert.deepEqual(serverVerifyCalls, [], "verification must not call the server");
await page.getByTestId("entry-0").scrollIntoViewIfNeeded();
await page.waitForTimeout(800);

step("persists across reload");
await page.reload({ waitUntil: "networkidle" });
await click('[data-testid^="connect-"]');
await page.getByTestId("entry-2").waitFor();

step("export bundle");
const [download] = await Promise.all([page.waitForEvent("download"), click('[data-testid="export-trail"]')]);
const exported = join(mkdtempSync(join(tmpdir(), "passport-")), "trail.json");
await download.saveAs(exported);
const bundle = JSON.parse(readFileSync(exported, "utf8"));
assert.equal(bundle.entries.length, 3);

step("tamper with the exported trade, re-import -> INVALID");
bundle.entries[1].wire.metadata.task_context.data.qty = 1000;
writeFileSync(exported, JSON.stringify(bundle));
await page.getByTestId("import-input").setInputFiles(exported);
await page.waitForTimeout(500);
await click('[data-testid="verify-trail"]');
await page.getByTestId("verdict").filter({ hasText: "INVALID" }).waitFor({ timeout: 30000 });
await page.getByTestId("check-1-claimsBound").filter({ hasText: "✗" }).waitFor();
await page.getByTestId("entry-1").scrollIntoViewIfNeeded();
await page.waitForTimeout(1500);

assert.deepEqual(
    problems.filter((p) => !/favicon|Download the React DevTools/.test(p)),
    [],
    "no console/page errors"
);
step("no wallet installed: supported wallets and install links are shown");
const bare = await browser.newContext({ viewport });
const barePage = await bare.newPage();
await barePage.goto(`${BASE}/passport`, { waitUntil: "networkidle" });
await barePage.getByTestId("no-wallet").waitFor();
assert.equal(await barePage.getByTestId("supported-wallets").locator("a").count(), 7);
assert.match(await barePage.getByTestId("no-wallet").innerText(), /MetaMask/);
await bare.close();

console.log("\nE2E PASSED");
const video = page.video();
await context.close();
if (video) console.log("video:", await video.path());
await browser.close();
