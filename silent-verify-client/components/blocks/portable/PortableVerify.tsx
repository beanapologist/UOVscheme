"use client";

import { useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { Container } from "@/components/layout";
import { Badge } from "@/components/ui/Badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { API_ORIGIN, api } from "@/lib/api";
import {
    decodeCompactCert,
    keyServerSource,
    payloadFromHash,
    toCompactCert,
    verifyPortableCert,
    type CompactCert,
    type PortableVerification,
} from "@/lib/passport/portable";
import type { CertWire } from "@/lib/passport/trail";
import { toMessage } from "@/utils/functions";

const FINGERPRINT_RE = /^[0-9a-f]{64}$/;

const CHECK_LABELS: Record<keyof PortableVerification["checks"], string> = {
    issuer: "Issued by the trusted key",
    key: "Public key found by fingerprint",
    signature: "UOV signature",
    claimsBound: "Claims bound to signature",
    expiry: "Not expired",
};

type Parsed = { cert: CompactCert; embeddedKey?: unknown };

/** Accepts a verifier link, a bare fragment payload, or a full certificate JSON. */
function parseInput(raw: string): Parsed {
    const text = raw.trim();
    if (text.startsWith("{")) {
        const parsed = JSON.parse(text) as { cert?: CertWire } & Partial<CertWire>;
        const wire = (parsed.cert ?? parsed) as CertWire;
        if (typeof wire.pubkey_fp !== "string" || typeof wire.metadata !== "object")
            throw new Error("JSON is not a certificate");
        return { cert: toCompactCert(wire), embeddedKey: wire.public_key };
    }
    const hashIndex = text.indexOf("#");
    const payload = hashIndex >= 0 ? payloadFromHash(text.slice(hashIndex)) : text;
    return { cert: decodeCompactCert(payload) };
}

function subscribeToLocation(onChange: () => void) {
    window.addEventListener("hashchange", onChange);
    window.addEventListener("popstate", onChange);
    return () => {
        window.removeEventListener("hashchange", onChange);
        window.removeEventListener("popstate", onChange);
    };
}

const currentHref = () => window.location.href;
const serverHref = () => "";
const noopSubscribe = () => () => undefined;
const currentPin = () => new URLSearchParams(window.location.search).get("pin")?.trim().toLowerCase() ?? null;
const serverPin = () => null;

export function PortableVerify() {
    const hrefFromLocation = useSyncExternalStore(subscribeToLocation, currentHref, serverHref);
    const hasFragment = hrefFromLocation.includes("#") && hrefFromLocation.split("#")[1].length > 0;
    const [typed, setTyped] = useState<string | null>(null);
    const [pinTyped, setPinTyped] = useState<string | null>(null);

    const input = typed ?? (hasFragment ? hrefFromLocation : "");

    const urlPin = useSyncExternalStore(noopSubscribe, currentPin, serverPin);
    const urlPinValid = urlPin !== null && FINGERPRINT_RE.test(urlPin);

    const issuer = useQuery({
        queryKey: ["portable", "issuer-fingerprint"],
        enabled: !urlPinValid,
        queryFn: async () => {
            const res = await api.get("/params");
            if (!res.ok) return null;
            const body = (await res.json()) as { issuer?: { pubkey_fp?: string } };
            const fp = body.issuer?.pubkey_fp?.toLowerCase() ?? null;
            return fp && FINGERPRINT_RE.test(fp) ? fp : null;
        },
        retry: false,
    });

    const pin = pinTyped ?? (urlPinValid ? urlPin : issuer.data) ?? "";
    const pinSource =
        pinTyped !== null
            ? "entered by you"
            : urlPinValid
              ? "from the pin in this link; compare it with the issuer's published fingerprint"
              : issuer.data
                ? `published by ${API_ORIGIN}; confirm it matches the fingerprint you were given`
                : "enter the issuer fingerprint you trust";
    const pinValid = FINGERPRINT_RE.test(pin);

    let parseError: string | null = null;
    let parsed: Parsed | null = null;
    if (input.trim()) {
        try {
            parsed = parseInput(input);
        } catch (err) {
            parseError = `Could not read the certificate: ${toMessage(err)}`;
        }
    }

    const verification = useQuery({
        queryKey: ["portable", "verify", input, pin],
        enabled: parsed !== null && pinValid,
        gcTime: 0,
        queryFn: async (): Promise<PortableVerification> => {
            if (!parsed) throw new Error("nothing to verify");
            const candidates: unknown[] = [];
            if (parsed.embeddedKey) candidates.push(parsed.embeddedKey);
            candidates.push(keyServerSource(API_ORIGIN));
            return verifyPortableCert(parsed.cert, { pinnedFingerprint: pin, candidates });
        },
    });

    const result = parsed && pinValid ? verification.data : undefined;

    return (
        <section className="section-sm flex flex-col">
            <Container className="flex flex-col gap-6">
                <div>
                    <h1 className="text-3xl font-semibold">Verify a certificate</h1>
                    <p className="text-muted-foreground max-w-3xl mt-2">
                        Checks run in your browser. The link carries the certificate without its public key; the key is
                        fetched by fingerprint and used only if it hashes to the issuer fingerprint you trust.
                    </p>
                </div>

                <Card>
                    <CardHeader>
                        <CardTitle>Certificate</CardTitle>
                        <CardDescription>
                            Paste a verifier link, the payload after <code>#</code>, or a full certificate JSON.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                        <Textarea
                            value={input}
                            onChange={(e) => setTyped(e.target.value)}
                            className="font-mono text-xs"
                            placeholder="https://…/v#…"
                            data-testid="portable-input"
                        />
                        <label className="flex flex-col gap-1 text-sm">
                            Trusted issuer fingerprint (SHA-256, 64 hex characters)
                            <Input
                                value={pin}
                                onChange={(e) => setPinTyped(e.target.value.trim().toLowerCase())}
                                className="font-mono text-xs"
                                data-testid="portable-pin"
                            />
                            <span className="text-xs text-muted-foreground">{pinSource}</span>
                        </label>
                    </CardContent>
                </Card>

                {parseError && <p className="text-error" data-testid="portable-error">{parseError}</p>}
                {!parseError && !pinValid && (
                    <p className="text-muted-foreground">Enter a trusted issuer fingerprint to verify.</p>
                )}
                {verification.isFetching && <p className="text-muted-foreground">Verifying…</p>}
                {verification.isError && (
                    <p className="text-error" data-testid="portable-error">{toMessage(verification.error)}</p>
                )}

                {result && (
                    <Card data-testid="portable-result">
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2">
                                Verdict
                                <Badge variant={result.ok ? "support" : "error"} data-testid="portable-verdict">
                                    {result.ok ? "VALID" : "INVALID"}
                                </Badge>
                            </CardTitle>
                            <CardDescription className="break-all">{result.did ?? "no agent DID"}</CardDescription>
                        </CardHeader>
                        <CardContent>
                            <ul className="grid gap-1 text-sm">
                                {(Object.keys(CHECK_LABELS) as Array<keyof typeof CHECK_LABELS>).map((k) => {
                                    const c = result.checks[k];
                                    return (
                                        <li key={k} className={c.ok ? "text-muted-foreground" : "text-error"} data-testid={`portable-check-${k}`}>
                                            {c.ok ? "✓" : "✗"} {CHECK_LABELS[k]}: {c.detail}
                                        </li>
                                    );
                                })}
                            </ul>
                            <p className="text-xs text-muted-foreground mt-3">
                                This verifies one certificate. Chain links and wallet proofs need the full trail bundle.
                            </p>
                        </CardContent>
                    </Card>
                )}
            </Container>
        </section>
    );
}
