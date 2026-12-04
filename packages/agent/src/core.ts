import {
    resolvePublicKey,
    verifyCertificateLocally,
    verifyTrail,
    type CertWire,
    type KeySource,
    type LocalCertVerdict,
    type TrailEntry,
} from "./vendor";

export type ErrorCode = "usage" | "invalid_input" | "network" | "server";

/** A failure that is not a verdict: bad input, missing options, or an unreachable server. */
export class AgentError extends Error {
    constructor(
        readonly code: ErrorCode,
        message: string
    ) {
        super(message);
    }
}

export type Fetch = typeof fetch;

const FINGERPRINT = /^[0-9a-f]{64}$/i;
const REQUEST_TIMEOUT_MS = 15_000;

/** Returns the lowercase fingerprint, or throws if it is not 64 hex characters. */
export function normalizeFingerprint(value: string | undefined): string {
    const fp = (value ?? "").trim();
    if (!FINGERPRINT.test(fp))
        throw new AgentError(
            "usage",
            "an issuer fingerprint (64 hex characters) is required. Pin the one you trust; do not copy it from the certificate."
        );
    return fp.toLowerCase();
}

function asObject(value: unknown, what: string): Record<string, unknown> {
    if (typeof value === "string") {
        try {
            value = JSON.parse(value);
        } catch {
            throw new AgentError("invalid_input", `${what} is not valid JSON`);
        }
    }
    if (typeof value !== "object" || value === null || Array.isArray(value))
        throw new AgentError("invalid_input", `${what} must be a JSON object`);
    return value as Record<string, unknown>;
}

/** Accepts a bare certificate or a response body that wraps it as `cert` or `certificate`. */
export function parseCertificate(input: unknown): CertWire {
    const obj = asObject(input, "certificate");
    const inner = obj.cert ?? obj.certificate;
    return (inner && typeof inner === "object" ? inner : obj) as CertWire;
}

/** Accepts a passport bundle `{version, did, entries}` or a bare array of entries or certificates. */
export function parseTrail(input: unknown): TrailEntry[] {
    let parsed = input;
    if (typeof parsed === "string") {
        try {
            parsed = JSON.parse(parsed);
        } catch {
            throw new AgentError("invalid_input", "trail is not valid JSON");
        }
    }
    const list = Array.isArray(parsed) ? parsed : (parsed as { entries?: unknown } | null)?.entries;
    if (!Array.isArray(list) || list.length === 0)
        throw new AgentError("invalid_input", "trail must be a bundle with entries, or a non-empty array");
    return list.map((raw, index) => {
        const item = asObject(raw, `trail entry ${index}`);
        const wire = (item.wire ?? item) as CertWire;
        if (typeof wire !== "object" || !wire?.metadata)
            throw new AgentError("invalid_input", `trail entry ${index} has no certificate`);
        return {
            seq: typeof item.seq === "number" ? item.seq : index,
            kind: String(item.kind ?? wire.metadata.cert_type ?? "entry"),
            summary: String(item.summary ?? ""),
            createdAt: String(item.createdAt ?? ""),
            wire,
            digest: String(item.digest ?? ""),
        };
    });
}

/** Key source backed by the server's key endpoint. Untrusted: callers check the key against the pin. */
export function serverKeySource(server: string, fetchImpl: Fetch = fetch): KeySource {
    return async (fingerprint) => {
        const res = await fetchImpl(`${baseUrl(server)}/api/v1/keys/${fingerprint}`, {
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (!res.ok) return null;
        return ((await res.json()) as { public_key?: unknown }).public_key ?? null;
    };
}

/** The vendored verifier throws on structurally malformed input; that is a bad request, not a verdict. */
async function malformedAsInvalidInput<T>(run: () => Promise<T>): Promise<T> {
    try {
        return await run();
    } catch (err) {
        if (err instanceof AgentError) throw err;
        throw new AgentError("invalid_input", (err as Error).message);
    }
}

export type CertificateVerdict = LocalCertVerdict & { issuer_pinned: string };

export async function verifyCertificate(
    input: unknown,
    opts: { issuer: string | undefined; server?: string; nowUnix?: number; fetchImpl?: Fetch }
): Promise<CertificateVerdict> {
    const issuer = normalizeFingerprint(opts.issuer);
    const wire = parseCertificate(input);
    const verdict = await malformedAsInvalidInput(() =>
        verifyCertificateLocally(wire, {
            pinnedFingerprint: issuer,
            keySources: opts.server ? [serverKeySource(opts.server, opts.fetchImpl)] : [],
            nowUnix: opts.nowUnix,
        })
    );
    return { ...verdict, issuer_pinned: issuer };
}

export type TrailSummary = {
    ok: boolean;
    did: string | null;
    issuer_pinned: string;
    entries: Array<{
        seq: number;
        kind: string;
        ok: boolean;
        failed: Array<{ check: string; detail: string }>;
    }>;
};

export async function verifyTrailInput(
    input: unknown,
    opts: { issuer: string | undefined; server?: string; nowUnix?: number; fetchImpl?: Fetch }
): Promise<TrailSummary> {
    const issuer = normalizeFingerprint(opts.issuer);
    const entries = parseTrail(input);

    if (opts.server && entries.some((e) => !e.wire.public_key)) {
        // The server is only transport: the key is used only if it hashes to the pinned fingerprint.
        const resolved = await resolvePublicKey(issuer, [serverKeySource(opts.server, opts.fetchImpl)]);
        if (resolved.ok) for (const e of entries) e.wire.public_key ??= resolved.key;
    }

    const result = await malformedAsInvalidInput(() =>
        verifyTrail(entries, { expectedIssuerFp: issuer, nowUnix: opts.nowUnix })
    );
    return {
        ok: result.ok,
        did: result.did,
        issuer_pinned: issuer,
        entries: result.entries.map((e) => ({
            seq: e.seq,
            kind: e.kind,
            ok: e.ok,
            failed: Object.entries(e.checks)
                .filter(([, c]) => !c.ok)
                .map(([check, c]) => ({ check, detail: c.detail })),
        })),
    };
}

function baseUrl(server: string | undefined): string {
    const url = (server ?? "").trim().replace(/\/+$/, "");
    if (!/^https?:\/\//.test(url))
        throw new AgentError("usage", "a server URL is required (--server or SILENTVERIFY_URL), e.g. https://host");
    return url;
}

async function request(fetchImpl: Fetch, url: string, init?: RequestInit): Promise<unknown> {
    let res: Response;
    try {
        res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (err) {
        throw new AgentError("network", `request to ${url} failed: ${(err as Error).message}`);
    }
    const text = await res.text();
    let body: unknown = text;
    try {
        body = JSON.parse(text);
    } catch {
        /* keep the raw text */
    }
    if (!res.ok) {
        const env = (body as { error?: { code?: string; message?: string; retryable?: boolean } } | null)?.error;
        const retry = env?.retryable ? " (retryable)" : "";
        throw new AgentError("server", `${res.status} ${env?.code ?? "error"}: ${env?.message ?? text.slice(0, 200)}${retry}`);
    }
    return body;
}

export type Discovery = {
    schema: string;
    issuer: { pubkey_fp: string; trust_note: string };
    [k: string]: unknown;
};

export async function discover(server: string | undefined, fetchImpl: Fetch = fetch): Promise<Discovery> {
    const body = (await request(fetchImpl, `${baseUrl(server)}/.well-known/silentverify.json`)) as Discovery;
    if (body?.schema !== "silentverify.discovery/v1" || typeof body.issuer?.pubkey_fp !== "string")
        throw new AgentError("server", "the server did not return a silentverify discovery document");
    return body;
}

export type IssueInput = {
    agent_did: string;
    capabilities: Record<string, unknown>;
    expires_in_days?: number;
    task_context?: Record<string, unknown>;
    previous_cert_digest?: string;
};

export async function issueAgentCertificate(
    server: string | undefined,
    apiKey: string | undefined,
    body: IssueInput,
    fetchImpl: Fetch = fetch
): Promise<{ cert: CertWire; pubkey_fp: string }> {
    if (!apiKey) throw new AgentError("usage", "SILENTVERIFY_API_KEY is required to issue a certificate");
    const res = (await request(fetchImpl, `${baseUrl(server)}/api/v1/certs/agent/issue`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": apiKey },
        body: JSON.stringify({ expires_in_days: 30, ...body }),
    })) as { cert?: CertWire; pubkey_fp?: string };
    if (!res?.cert) throw new AgentError("server", "issue response did not contain a certificate");
    return { cert: res.cert, pubkey_fp: res.cert.pubkey_fp };
}
