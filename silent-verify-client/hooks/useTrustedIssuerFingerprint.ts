"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { API_ORIGIN } from "@/lib/api";
import { getPublishedIssuerFingerprint } from "@/services/issuerService";

const FINGERPRINT_RE = /^[0-9a-f]{64}$/;

/**
 * The issuer fingerprint a verdict is checked against. It is prefilled from the API's published value
 * and can be replaced by the user; the check itself never depends on where it came from.
 */
export function useTrustedIssuerFingerprint() {
    const [typed, setTyped] = useState<string | null>(null);
    const published = useQuery({
        queryKey: ["issuer-fingerprint"],
        queryFn: getPublishedIssuerFingerprint,
        retry: false,
    });

    const value = (typed ?? published.data ?? "").trim().toLowerCase();
    const source =
        typed !== null
            ? "entered by you"
            : published.data
              ? `published by ${API_ORIGIN}; confirm it matches the fingerprint you were given`
              : "enter the issuer fingerprint you trust";

    return {
        value,
        valid: FINGERPRINT_RE.test(value),
        source,
        setValue: (next: string) => setTyped(next),
    };
}
