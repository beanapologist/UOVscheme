import { canonicalJson, certificateWireDigest, sha256Bytes, type Json } from "./canonical";
import { agentDigestFromMetadata } from "./digest";
import { verifyUovCertificate } from "./uov";
import {
    addressFromDid,
    verifyWalletSignature,
    type WalletSignature,
} from "./wallets";
import { bytesToHex } from "@noble/hashes/utils.js";

export type CertWire = {
    schema_version: string;
    q: number;
    o: number;
    v: number;
    digest_y: number[];
    sigma: number[];
    public_key?: unknown;
    pubkey_fp: string;
    metadata: {
        cert_type?: string;
        agent_did?: string;
        capabilities?: Json;
        previous_cert_digest?: string;
        task_context?: Record<string, Json>;
        expires_at_unix?: number;
        [k: string]: unknown;
    };
    [k: string]: unknown;
};

export type TrailEntry = {
    seq: number;
    kind: string;
    summary: string;
    createdAt: string;
    wire: CertWire;
    digest: string;
};

export type AgentIssueBody = {
    agent_did: string;
    capabilities: Record<string, Json>;
    previous_cert_digest?: string;
    task_context: Record<string, Json>;
    expires_in_days: number;
};

export function bindingMessage(p: {
    did: string;
    agentName: string;
    nonce: string;
    issuedAt: string;
}) {
    return [
        "SilentVerify Agent Passport",
        "",
        "I authorize this wallet as the controller of the agent identity below.",
        "",
        `DID: ${p.did}`,
        `Agent: ${p.agentName}`,
        `Nonce: ${p.nonce}`,
        `Issued At: ${p.issuedAt}`,
    ].join("\n");
}

export function actionMessage(p: {
    did: string;
    seq: number;
    previousDigest: string;
    dataSha256: string;
}) {
    return [
        "SilentVerify Agent Passport action",
        "",
        `DID: ${p.did}`,
        `Seq: ${p.seq}`,
        `Previous: ${p.previousDigest}`,
        `Data: ${p.dataSha256}`,
    ].join("\n");
}

export function dataDigest(data: Json) {
    return `sha256:${bytesToHex(sha256Bytes(canonicalJson(data)))}`;
}

export function genesisRequest(p: {
    did: string;
    agentName: string;
    agentType: string;
    binding: WalletSignature;
}): AgentIssueBody {
    return {
        agent_did: p.did,
        capabilities: { passport: true, agent_type: p.agentType },
        task_context: {
            seq: 0,
            kind: "genesis",
            agent_name: p.agentName,
            wallet_binding: { ...p.binding },
        },
        expires_in_days: 365,
    };
}

export function actionRequest(p: {
    did: string;
    seq: number;
    kind: string;
    summary: string;
    data: Record<string, Json>;
    previousDigest: string;
    walletSignature?: WalletSignature;
}): AgentIssueBody {
    const task_context: Record<string, Json> = {
        seq: p.seq,
        kind: p.kind,
        summary: p.summary,
        data: p.data,
    };
    if (p.walletSignature) task_context.wallet_signature = { ...p.walletSignature };
    return {
        agent_did: p.did,
        capabilities: { passport: true, action: p.kind },
        previous_cert_digest: p.previousDigest,
        task_context,
        expires_in_days: 365,
    };
}

export function toEntry(
    wire: CertWire,
    kind: string,
    summary: string
): TrailEntry {
    const seq = Number(wire.metadata.task_context?.seq ?? 0);
    return {
        seq,
        kind,
        summary,
        createdAt: new Date().toISOString(),
        wire,
        digest: certificateWireDigest(wire as unknown as Json),
    };
}

export type CheckResult = { ok: boolean; detail: string };

export type EntryVerification = {
    seq: number;
    kind: string;
    checks: {
        signature: CheckResult;
        claimsBound: CheckResult;
        chainLink: CheckResult;
        issuer: CheckResult;
        expiry: CheckResult;
        wallet: CheckResult;
    };
    ok: boolean;
};

export type TrailVerification = {
    ok: boolean;
    did: string | null;
    issuerFingerprint: string | null;
    entries: EntryVerification[];
};

const pass = (detail: string): CheckResult => ({ ok: true, detail });
const fail = (detail: string): CheckResult => ({ ok: false, detail });

/** Recomputes `digest_y` from the claims in `metadata` and compares it with the signed value. */
export function claimsBoundCheck(w: CertWire): CheckResult {
    try {
        const y = agentDigestFromMetadata(w.q, w.o, w.metadata as never);
        return JSON.stringify(y) === JSON.stringify(w.digest_y)
            ? pass("metadata matches signed digest")
            : fail("metadata was altered after signing");
    } catch (err) {
        return fail(`cannot recompute digest: ${(err as Error).message}`);
    }
}

/**
 * Independent audit of a trail. Every check, including the UOV signature, is recomputed locally:
 * the verdict depends only on the entries and on `expectedIssuerFp` (a fingerprint you trust).
 * `verifySignature` exists only to inject a stub in tests; the app does not use it.
 */
export async function verifyTrail(
    entries: TrailEntry[],
    opts: {
        verifySignature?: (wire: CertWire) => Promise<boolean>;
        expectedIssuerFp?: string;
        nowUnix?: number;
    } = {}
): Promise<TrailVerification> {
    const now = opts.nowUnix ?? Math.floor(Date.now() / 1000);
    const sorted = [...entries].sort((a, b) => a.seq - b.seq);
    const did = sorted[0]?.wire.metadata.agent_did ?? null;
    const issuer = opts.expectedIssuerFp ?? sorted[0]?.wire.pubkey_fp ?? null;
    const out: EntryVerification[] = [];

    for (let i = 0; i < sorted.length; i++) {
        const e = sorted[i];
        const w = e.wire;
        const md = w.metadata;

        let signature: CheckResult;
        if (opts.verifySignature) {
            try {
                signature = (await opts.verifySignature(w))
                    ? pass("UOV signature valid")
                    : fail("UOV signature invalid");
            } catch (err) {
                signature = fail(`verify request failed: ${(err as Error).message}`);
            }
        } else {
            const v = verifyUovCertificate(w as never, { pinnedFingerprint: issuer ?? undefined });
            signature = v.ok ? pass(v.reason) : fail(v.reason);
        }

        const claimsBound = claimsBoundCheck(w);

        let chainLink: CheckResult;
        if (md.agent_did !== did) chainLink = fail("different agent DID");
        else if (Number(md.task_context?.seq) !== i) chainLink = fail(`expected seq ${i}, found ${String(md.task_context?.seq)}`);
        else if (i === 0)
            chainLink = md.previous_cert_digest == null ? pass("genesis") : fail("genesis must not link to a previous cert");
        else {
            const prev = certificateWireDigest(sorted[i - 1].wire as unknown as Json);
            chainLink =
                md.previous_cert_digest === prev
                    ? pass("links to previous cert")
                    : fail("previous_cert_digest does not match previous cert");
        }

        const issuerCheck =
            issuer && w.pubkey_fp === issuer
                ? pass(`issuer ${w.pubkey_fp.slice(0, 12)}…`)
                : fail("signed by a different issuer key");

        const expiry =
            md.expires_at_unix == null
                ? fail("no expiry")
                : md.expires_at_unix > now
                  ? pass("not expired")
                  : fail("expired");

        let wallet: CheckResult = pass("no wallet proof on this entry");
        const tc = md.task_context ?? {};
        const proof = (i === 0 ? tc.wallet_binding : tc.wallet_signature) as
            | WalletSignature
            | undefined;
        const controller = addressFromDid(did ?? "");
        if (i === 0 && !proof) wallet = fail("genesis has no wallet binding");
        else if (proof) {
            const sameAddr =
                controller &&
                (controller.kind === "evm"
                    ? controller.address.toLowerCase() === proof.address?.toLowerCase()
                    : controller.address === proof.address);
            const mentionsDid = proof.message?.includes(`DID: ${did}`);
            const expectedMsg =
                i === 0
                    ? true
                    : proof.message ===
                      actionMessage({
                          did: did ?? "",
                          seq: i,
                          previousDigest: String(md.previous_cert_digest),
                          dataSha256: dataDigest((tc.data ?? {}) as Json),
                      });
            if (!sameAddr) wallet = fail("wallet address does not match DID");
            else if (!mentionsDid || !expectedMsg) wallet = fail("signed message does not match this entry");
            else
                wallet = (await verifyWalletSignature(proof))
                    ? pass(`wallet signature valid (${proof.scheme})`)
                    : fail("wallet signature invalid");
        }

        const checks = { signature, claimsBound, chainLink, issuer: issuerCheck, expiry, wallet };
        out.push({
            seq: e.seq,
            kind: e.kind,
            checks,
            ok: Object.values(checks).every((c) => c.ok),
        });
    }

    return {
        ok: out.length > 0 && out.every((e) => e.ok),
        did,
        issuerFingerprint: issuer,
        entries: out,
    };
}
