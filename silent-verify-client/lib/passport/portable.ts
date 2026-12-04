import { claimsBoundCheck, type CertWire, type CheckResult } from "./trail";
import {
    publicKeyFingerprint,
    validatePublicMap,
    verifyUovCertificate,
    type PublicMapWire,
    type UovCertWire,
} from "./uov";

/**
 * Portable certificates: a certificate without its public key, small enough for a QR code, plus the
 * issuer fingerprint the verifier must trust. The key is fetched by fingerprint from any source and
 * accepted only if it hashes to that fingerprint, so the source never has to be trusted.
 */

export type CompactCert = Omit<UovCertWire, "public_key"> & {
    metadata: CertWire["metadata"];
    [k: string]: unknown;
};

export const MAX_FRAGMENT_CHARS = 8192;
const FINGERPRINT_RE = /^[0-9a-f]{64}$/;

export function toCompactCert(wire: CertWire): CompactCert {
    const compact: Record<string, unknown> = { ...wire };
    delete compact.public_key;
    return compact as CompactCert;
}

function toBase64Url(bytes: Uint8Array): string {
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
    if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error("payload is not base64url");
    const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

export function encodeCompactCert(cert: CompactCert): string {
    return toBase64Url(new TextEncoder().encode(JSON.stringify(cert)));
}

export function decodeCompactCert(payload: string): CompactCert {
    if (payload.length === 0 || payload.length > MAX_FRAGMENT_CHARS)
        throw new Error("payload length is out of range");
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(fromBase64Url(payload)));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
        throw new Error("payload is not a certificate object");
    const cert = parsed as Record<string, unknown>;
    if (typeof cert.pubkey_fp !== "string" || !FINGERPRINT_RE.test(cert.pubkey_fp))
        throw new Error("payload has no valid pubkey_fp");
    if (typeof cert.metadata !== "object" || cert.metadata === null)
        throw new Error("payload has no metadata");
    return cert as CompactCert;
}

/** Fragment-based link: the payload after `#` is never sent to the server. */
export function verificationLink(origin: string, cert: CompactCert): string {
    return `${origin.replace(/\/+$/, "")}/v#${encodeCompactCert(cert)}`;
}

export function payloadFromHash(hash: string): string {
    return hash.replace(/^#/, "").trim();
}

export type KeySource = (fingerprint: string) => Promise<unknown>;

/** Key source backed by the SilentVerify API. Untrusted: its answer is checked against the fingerprint. */
export function keyServerSource(baseUrl: string): KeySource {
    return async (fingerprint) => {
        const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/v1/keys/${fingerprint}`);
        if (!res.ok) return null;
        const body = (await res.json()) as { public_key?: unknown };
        return body.public_key ?? null;
    };
}

export type KeyResolution =
    | { ok: true; key: PublicMapWire; source: number }
    | { ok: false; reason: string };

/**
 * Returns the first candidate key whose canonical hash equals `fingerprint`. Candidates that are
 * malformed or hash to something else are skipped, so a hostile source can only cause a miss.
 */
export async function resolvePublicKey(
    fingerprint: string,
    candidates: Array<KeySource | unknown>
): Promise<KeyResolution> {
    const wanted = fingerprint.toLowerCase();
    const misses: string[] = [];
    for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        let raw: unknown;
        try {
            raw = typeof c === "function" ? await (c as KeySource)(wanted) : c;
        } catch (err) {
            misses.push(`source ${i}: ${(err as Error).message}`);
            continue;
        }
        if (raw == null) {
            misses.push(`source ${i}: no key`);
            continue;
        }
        if (!validatePublicMap(raw).ok) {
            misses.push(`source ${i}: malformed key`);
            continue;
        }
        const key = raw as PublicMapWire;
        if (publicKeyFingerprint(key) === wanted) return { ok: true, key, source: i };
        misses.push(`source ${i}: key does not match fingerprint`);
    }
    return { ok: false, reason: `no source provided the key for ${wanted.slice(0, 12)}… (${misses.join("; ") || "no sources"})` };
}

export type PortableCheck = CheckResult;

export type PortableVerification = {
    ok: boolean;
    did: string | null;
    checks: {
        issuer: PortableCheck;
        key: PortableCheck;
        signature: PortableCheck;
        claimsBound: PortableCheck;
        expiry: PortableCheck;
    };
};

const pass = (detail: string): CheckResult => ({ ok: true, detail });
const fail = (detail: string): CheckResult => ({ ok: false, detail });

/**
 * Verifies one certificate with no network trust. `pinnedFingerprint` is the issuer key the verifier
 * already trusts (not one taken from the payload). This checks one entry in isolation; a trail's
 * chain links still need the full trail.
 */
export async function verifyPortableCert(
    cert: CompactCert,
    opts: {
        pinnedFingerprint: string;
        candidates: Array<KeySource | unknown>;
        nowUnix?: number;
    }
): Promise<PortableVerification> {
    const now = opts.nowUnix ?? Math.floor(Date.now() / 1000);
    const pinned = opts.pinnedFingerprint.toLowerCase();
    const did = typeof cert.metadata.agent_did === "string" ? cert.metadata.agent_did : null;

    const issuer: CheckResult =
        cert.pubkey_fp.toLowerCase() === pinned
            ? pass(`issuer ${pinned.slice(0, 12)}… pinned`)
            : fail("certificate was issued by a different key than the one you trust");

    const expiry: CheckResult =
        cert.metadata.expires_at_unix == null
            ? fail("no expiry")
            : Number(cert.metadata.expires_at_unix) > now
              ? pass("not expired")
              : fail("expired");

    if (!issuer.ok) {
        const skipped = fail("skipped: issuer mismatch");
        return {
            ok: false,
            did,
            checks: { issuer, key: skipped, signature: skipped, claimsBound: skipped, expiry },
        };
    }

    const resolved = await resolvePublicKey(pinned, opts.candidates);
    if (!resolved.ok) {
        const missing = fail(resolved.reason);
        return {
            ok: false,
            did,
            checks: { issuer, key: missing, signature: missing, claimsBound: claimsBoundCheck(cert as unknown as CertWire), expiry },
        };
    }

    const key = resolved.key;
    const sig = verifyUovCertificate({ ...cert, public_key: key } as Partial<UovCertWire>, {
        pinnedFingerprint: pinned,
    });
    const checks = {
        issuer,
        key: pass(`key matches ${pinned.slice(0, 12)}… (candidate ${resolved.source})`),
        signature: sig.ok ? pass(sig.reason) : fail(sig.reason),
        claimsBound: claimsBoundCheck(cert as unknown as CertWire),
        expiry,
    };
    return { ok: Object.values(checks).every((c) => c.ok), did, checks };
}

export type LocalCertVerdict = {
    valid: boolean;
    cert_type: string;
    pubkey_fp: string;
    detail: string;
};

/**
 * Verifies a full certificate wire in the browser, for the verify page. The key comes from the wire
 * when it is embedded, otherwise from the key sources, and is accepted only if it matches the pinned fingerprint.
 */
export async function verifyCertificateLocally(
    input: unknown,
    opts: { pinnedFingerprint: string; keySources?: unknown[]; nowUnix?: number }
): Promise<LocalCertVerdict> {
    const candidate = input as Partial<CertWire> | null;
    if (!candidate || typeof candidate.pubkey_fp !== "string" || typeof candidate.metadata !== "object" || candidate.metadata === null)
        throw new Error("not a certificate: pubkey_fp and metadata are required");
    const wire = candidate as CertWire;
    const candidates: unknown[] = [];
    if (wire.public_key != null) candidates.push(wire.public_key);
    candidates.push(...(opts.keySources ?? []));
    const v = await verifyPortableCert(toCompactCert(wire), {
        pinnedFingerprint: opts.pinnedFingerprint,
        candidates,
        nowUnix: opts.nowUnix,
    });
    const failures = Object.values(v.checks)
        .filter((c) => !c.ok)
        .map((c) => c.detail);
    return {
        valid: v.ok,
        cert_type: String(wire.metadata.cert_type ?? "agent"),
        pubkey_fp: wire.pubkey_fp,
        detail: failures.length
            ? failures.join("; ")
            : "Issuer, key, signature, claims and expiry checks passed in this browser.",
    };
}
