import { shake256 } from "@noble/hashes/sha3.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { canonicalJson, sha256Bytes, type Json } from "./canonical";

/**
 * Local verifier for `silentverify.state_cert/v2`. Port of `uov/public_map.py` and
 * `uov/certificate.py::verify_certificate`: it evaluates the public quadratic map `P(sigma)` and
 * compares with `digest_y`. It never calls the server, so a verdict depends only on the
 * certificate bytes and a fingerprint the caller already trusts.
 */

export const SCHEMA_V2 = "silentverify.state_cert/v2";
export const PUBLIC_MAP_FORMAT = "uov-public-map/v1";

const MAX_Q = 1 << 20;
const MAX_O = 128;
const MAX_N = 512;

export type PublicPoly = { quad: number[]; lin: number[]; const: number };
export type PublicMapWire = {
    format: string;
    q: number;
    o: number;
    v: number;
    polys: PublicPoly[];
};

export type UovCertWire = {
    schema_version: string;
    q: number;
    o: number;
    v: number;
    digest_y: number[];
    sigma: number[];
    public_key: PublicMapWire;
    pubkey_fp: string;
};

export type Verdict = { ok: boolean; reason: string };

const ok = (reason: string): Verdict => ({ ok: true, reason });
const bad = (reason: string): Verdict => ({ ok: false, reason });

function isPrime(n: number): boolean {
    if (n < 2) return false;
    if (n % 2 === 0) return n === 2;
    for (let d = 3; d * d <= n; d += 2) if (n % d === 0) return false;
    return true;
}

function isInt(x: unknown): x is number {
    return typeof x === "number" && Number.isSafeInteger(x);
}

function isVec(x: unknown, length: number, q: number): x is number[] {
    return (
        Array.isArray(x) &&
        x.length === length &&
        x.every((e) => isInt(e) && e >= 0 && e < q)
    );
}

/** Index of coefficient (i, j), i <= j, in the flat upper-triangular list. */
export function quadIndex(n: number, i: number, j: number): number {
    return i * n - (i * (i - 1)) / 2 + (j - i);
}

/** Strict structural validation of an untrusted public map. Returns a reason on failure. */
export function validatePublicMap(pk: unknown): Verdict {
    if (typeof pk !== "object" || pk === null) return bad("public key is not an object");
    const d = pk as Record<string, unknown>;
    if (d.format !== PUBLIC_MAP_FORMAT) return bad("unsupported public key format");
    const { q, o, v } = d;
    if (!isInt(q) || !isInt(o) || !isInt(v)) return bad("q, o, v must be integers");
    if (q <= 2 || q > MAX_Q || !isPrime(q)) return bad("q must be a prime in (2, 2^20]");
    if (o < 1 || o > MAX_O || v < 1 || o + v > MAX_N) return bad("o/v out of range");
    const n = o + v;
    if (!Array.isArray(d.polys) || d.polys.length !== o)
        return bad("expected exactly o polynomials");
    for (const p of d.polys) {
        if (typeof p !== "object" || p === null) return bad("malformed polynomial");
        const poly = p as Record<string, unknown>;
        if (!isVec(poly.quad, (n * (n + 1)) / 2, q)) return bad("bad quad coefficients");
        if (!isVec(poly.lin, n, q)) return bad("bad linear coefficients");
        if (!isInt(poly.const) || poly.const < 0 || poly.const >= q)
            return bad("bad constant term");
    }
    return ok("public key well-formed");
}

/** Evaluate P(sigma) over GF(q). All intermediates stay below 2^53 because q <= 2^20. */
export function evalPublicMap(pk: PublicMapWire, sigma: number[]): number[] {
    const { q } = pk;
    const n = pk.o + pk.v;
    return pk.polys.map((p) => {
        let acc = p.const;
        for (let i = 0; i < n; i++) {
            const si = sigma[i];
            acc += p.lin[i] * si;
            if (si !== 0) {
                const base = quadIndex(n, i, i);
                let row = 0;
                for (let j = i; j < n; j++) row += p.quad[base + (j - i)] * sigma[j];
                acc += si * (row % q);
            }
        }
        return acc % q;
    });
}

/** SHA-256 hex of the canonical JSON of the public key (same as Python `fingerprint_public_key`). */
export function publicKeyFingerprint(pk: PublicMapWire): string {
    return bytesToHex(sha256Bytes(canonicalJson(pk as unknown as Json)));
}

/**
 * Authenticate a certificate's signature locally.
 * `pinnedFingerprint`, when given, must equal the SHA-256 of the embedded public key: this is what
 * ties the signature to an issuer you trust rather than to whatever key the certificate carries.
 */
export function verifyUovCertificate(
    wire: Partial<UovCertWire>,
    opts: { pinnedFingerprint?: string } = {}
): Verdict {
    if (wire.schema_version !== SCHEMA_V2) {
        return bad(
            `schema ${String(wire.schema_version)} is not accepted; v1 certificates embed the signing key and can be forged`
        );
    }
    const pkCheck = validatePublicMap(wire.public_key);
    if (!pkCheck.ok) return pkCheck;
    const pk = wire.public_key as PublicMapWire;
    if (wire.q !== pk.q || wire.o !== pk.o || wire.v !== pk.v)
        return bad("certificate parameters do not match the public key");
    const fp = publicKeyFingerprint(pk);
    if (wire.pubkey_fp !== fp) return bad("pubkey_fp does not match the embedded public key");
    if (opts.pinnedFingerprint && opts.pinnedFingerprint !== fp)
        return bad("public key does not match the pinned issuer fingerprint");
    const n = pk.o + pk.v;
    if (!isVec(wire.digest_y, pk.o, pk.q) || !isVec(wire.sigma, n, pk.q))
        return bad("digest_y or sigma malformed");
    const y = evalPublicMap(pk, wire.sigma as number[]);
    for (let i = 0; i < y.length; i++)
        if (y[i] !== (wire.digest_y as number[])[i]) return bad("P(sigma) does not equal digest_y");
    return ok("P(sigma) = digest_y under the embedded public key");
}

const MESSAGE_DOMAIN = "UOVscheme/v1|";

/** Port of `uov.message_hash.hash_message_to_digest`. */
export function hashMessageToDigest(q: number, o: number, message: Uint8Array): number[] {
    const domain = utf8ToBytes(MESSAGE_DOMAIN);
    const input = new Uint8Array(domain.length + 8 + message.length);
    input.set(domain, 0);
    new DataView(input.buffer).setBigUint64(domain.length, BigInt(message.length), false);
    input.set(message, domain.length + 8);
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
