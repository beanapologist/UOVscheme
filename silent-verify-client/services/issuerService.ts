import { getParams } from "@/services/paramsService";

const FINGERPRINT_RE = /^[0-9a-f]{64}$/;

/** The issuer fingerprint the API publishes. Trusting it means trusting the server that serves it. */
export async function getPublishedIssuerFingerprint(): Promise<string | null> {
    const params = await getParams();
    const fp = params?.issuer?.pubkey_fp;
    return typeof fp === "string" && FINGERPRINT_RE.test(fp) ? fp : null;
}
