import { readFileSync } from "node:fs";
import type { CertWire } from "../src/vendor";

type Fixture = { did: string; entries: { wire: CertWire; digest: string }[] };

const fixture: Fixture = JSON.parse(
    readFileSync(
        new URL("../../../silent-verify-client/lib/passport/__fixtures__/agent_chain.json", import.meta.url),
        "utf8"
    )
);

export const NOW = 1;
export const genesis = (): CertWire => structuredClone(fixture.entries[0].wire);
export const issuerFp = fixture.entries[0].wire.pubkey_fp;
export const publicKey = fixture.entries[0].wire.public_key;
export const bundle = () => ({
    version: 1,
    did: fixture.did,
    entries: structuredClone(fixture.entries).map((e, i) => ({
        seq: i,
        kind: i === 0 ? "genesis" : "action",
        summary: "",
        createdAt: "",
        ...e,
    })),
});

export function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
