/**
 * Paper-trading demo agent. PAPER ONLY: prices are simulated and no exchange,
 * RPC or funds are touched. It exists to produce a realistic, wallet-bound,
 * hash-chained paper trail through the real SilentVerify API.
 *
 *   yarn bot                       # 8 simulated decisions, writes passport-trail.json
 *   TRADES=20 SEED=7 yarn bot
 *   BOT_PRIVATE_KEY=0x… yarn bot   # reuse a wallet key (otherwise a throwaway one is generated)
 *
 * Env: API_URL (default http://127.0.0.1:8765), API_KEY (default: request a free key),
 *      TRADES, SEED, OUT, TAMPER=1 (flip one recorded trade to prove detection).
 */
import { writeFileSync } from "node:fs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Json } from "../lib/passport/canonical";
import {
    actionMessage,
    actionRequest,
    bindingMessage,
    dataDigest,
    genesisRequest,
    toEntry,
    verifyTrail,
    type AgentIssueBody,
    type CertWire,
    type TrailEntry,
} from "../lib/passport/trail";
import { didForEvm, type WalletSignature } from "../lib/passport/wallets";

const API = (process.env.API_URL ?? "http://127.0.0.1:8765").replace(/\/$/, "") + "/api/v1";
const TRADES = Number(process.env.TRADES ?? 8);
const OUT = process.env.OUT ?? "passport-trail.json";

function rng(seed: number) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

async function apiKey(): Promise<string> {
    if (process.env.API_KEY) return process.env.API_KEY;
    const r = await fetch(`${API}/billing/free-key`, { method: "POST" });
    if (!r.ok) throw new Error(`free-key failed: ${r.status} ${await r.text()}`);
    return (await r.json()).api_key;
}

async function issue(key: string, body: AgentIssueBody): Promise<CertWire> {
    const r = await fetch(`${API}/certs/agent/issue`, {
        method: "POST",
        headers: { "content-type": "application/json", "X-API-Key": key },
        body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`issue failed: ${r.status} ${await r.text()}`);
    return (await r.json()).cert as CertWire;
}

async function verifySignature(wire: CertWire): Promise<boolean> {
    const r = await fetch(`${API}/certs/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cert: wire }),
    });
    return r.ok && (await r.json()).valid === true;
}

async function main() {
    const account = privateKeyToAccount(
        (process.env.BOT_PRIVATE_KEY as `0x${string}` | undefined) ?? generatePrivateKey()
    );
    const did = didForEvm(account.address);
    const key = await apiKey();
    const rand = rng(Number(process.env.SEED ?? Date.now()));
    console.log(`agent DID  ${did}`);
    console.log(`API        ${API}\n`);

    const trail: TrailEntry[] = [];

    const agentName = "paper-momentum-bot";
    const message = bindingMessage({
        did,
        agentName,
        nonce: Math.random().toString(36).slice(2),
        issuedAt: new Date().toISOString(),
    });
    const binding: WalletSignature = {
        scheme: "eip191",
        address: account.address,
        message,
        signature: await account.signMessage({ message }),
    };
    trail.push(
        toEntry(
            await issue(key, genesisRequest({ did, agentName, agentType: "trading", binding })),
            "genesis",
            "Wallet bound to agent identity"
        )
    );
    console.log("#0 genesis  wallet-bound");

    let price = 3500_00;
    let prev = price;
    let position = 0;
    for (let i = 1; i <= TRADES; i++) {
        prev = price;
        price = Math.max(100_00, Math.round(price * (1 + (rand() - 0.5) * 0.04)));
        const momentum = price - prev;
        const side = momentum >= 0 ? "buy" : "sell";
        const qty = 1 + Math.floor(rand() * 5);
        if (side === "sell" && position < qty) {
            console.log(`#${i} skip     (no position to sell)`);
            continue;
        }
        position += side === "buy" ? qty : -qty;

        const data: Record<string, Json> = {
            mode: "paper",
            symbol: "ETH-USD",
            side,
            qty,
            price_cents: price,
            reason: `momentum ${momentum >= 0 ? "+" : ""}${momentum} cents`,
            position_after: position,
        };
        const seq = trail.length;
        const previousDigest = trail[seq - 1].digest;
        const msg = actionMessage({ did, seq, previousDigest, dataSha256: dataDigest(data) });
        const walletSignature: WalletSignature = {
            scheme: "eip191",
            address: account.address,
            message: msg,
            signature: await account.signMessage({ message: msg }),
        };
        const wire = await issue(
            key,
            actionRequest({
                did,
                seq,
                kind: "trade",
                summary: `${side} ${qty} ETH-USD @ ${(price / 100).toFixed(2)} (paper)`,
                data,
                previousDigest,
                walletSignature,
            })
        );
        trail.push(toEntry(wire, "trade", `${side} ${qty} ETH-USD @ ${(price / 100).toFixed(2)} (paper)`));
        console.log(`#${seq} ${side.padEnd(4)}     ${qty} ETH-USD @ ${(price / 100).toFixed(2)}  chained`);
    }

    if (process.env.TAMPER === "1" && trail.length > 2) {
        const tc = trail[2].wire.metadata.task_context as Record<string, Json>;
        (tc.data as Record<string, Json>).qty = 9999;
        console.log("\n!! TAMPER=1: edited trade #2 after signing");
    }

    const result = await verifyTrail(trail, { verifySignature });
    console.log("\naudit:");
    for (const e of result.entries) {
        const bad = Object.entries(e.checks).filter(([, c]) => !c.ok);
        console.log(`  #${e.seq} ${e.kind.padEnd(7)} ${e.ok ? "OK" : "FAIL " + bad.map(([k, c]) => `${k}: ${c.detail}`).join("; ")}`);
    }
    writeFileSync(OUT, JSON.stringify({ version: 1, did, entries: trail }, null, 1));
    console.log(`\nwrote ${OUT}  → import it on /passport to audit it in the browser`);
    console.log(result.ok ? "TRAIL VERIFIED" : "TRAIL INVALID");
    process.exit(result.ok ? 0 : 2);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
