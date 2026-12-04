import { shake256 } from "@noble/hashes/sha3.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { canonicalJson, sha256Bytes, type Json } from "./canonical";

const FIELD_DOMAIN = "statecert/state-to-field/v1|";

/** Port of `statecert.state_hash.sha256_preimage_to_digest`. */
export function sha256PreimageToDigest(
    q: number,
    o: number,
    sha256_32: Uint8Array
): number[] {
    if (sha256_32.length !== 32) throw new Error("expected 32-byte SHA-256 digest");
    const domain = utf8ToBytes(FIELD_DOMAIN);
    const input = new Uint8Array(domain.length + 8 + 32);
    input.set(domain, 0);
    new DataView(input.buffer).setBigUint64(domain.length, BigInt(32), false);
    input.set(sha256_32, domain.length + 8);
    const stream = shake256(input, { dkLen: o * 8 * 16 });
    const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
    const bq = BigInt(q);
    const maxValid = ((BigInt(1) << BigInt(64)) / bq) * bq;
    const out: number[] = [];
    for (let pos = 0; out.length < o; pos += 8) {
        if (pos + 8 > stream.length) throw new Error("insufficient XOF output");
        const chunk = view.getBigUint64(pos, false);
        if (chunk < maxValid) out.push(Number(chunk % bq));
    }
    return out;
}

type AgentMetadata = {
    agent_did?: string;
    capabilities?: Json;
    reputation_hash?: string;
    anchor?: Json;
    previous_cert_digest?: string;
    task_context?: Json;
    expires_at_unix?: number;
};

/**
 * Rebuild the canonical `AgentIdentity` the issuer signed, from the claims that
 * the cert exposes in `metadata`, and map it to `digest_y`.
 * Mirrors `statecert.agent.AgentIdentity.to_canonical_dict`.
 */
export function agentDigestFromMetadata(
    q: number,
    o: number,
    md: AgentMetadata
): number[] {
    const identity: Record<string, Json> = {
        kind: "AgentIdentity",
        schema: "silentverify.agent_identity/v1",
        agent_did: String(md.agent_did ?? "").trim(),
        capabilities: (md.capabilities ?? {}) as Json,
    };
    if (md.reputation_hash != null) identity.reputation_hash = String(md.reputation_hash);
    if (md.anchor != null) identity.anchor = md.anchor;
    if (md.previous_cert_digest != null)
        identity.previous_cert_digest = String(md.previous_cert_digest);
    if (md.task_context != null) identity.task_context = md.task_context;
    if (md.expires_at_unix != null) identity.expires_at_unix = Number(md.expires_at_unix);
    return sha256PreimageToDigest(q, o, sha256Bytes(canonicalJson(identity)));
}
