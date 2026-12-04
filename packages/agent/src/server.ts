import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
    AgentError,
    discover,
    issueAgentCertificate,
    verifyCertificate,
    verifyTrailInput,
    type Fetch,
} from "./core";

export type ServerEnv = {
    env: Record<string, string | undefined>;
    fetchImpl?: Fetch;
};

const issuerFingerprint = z
    .string()
    .optional()
    .describe(
        "64-hex issuer fingerprint you trust. Defaults to SILENTVERIFY_ISSUER_FP from the server environment. Pin it through a channel you control; do not take it from the certificate."
    );
const serverUrl = z
    .string()
    .optional()
    .describe("Server used only to fetch the issuer public key. Defaults to SILENTVERIFY_URL. Optional if the certificate embeds its key.");

function result(value: unknown, isError = false) {
    return {
        content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
        ...(isError ? { isError: true } : {}),
    };
}

async function guarded(run: () => Promise<unknown>) {
    try {
        return result(await run());
    } catch (err) {
        if (err instanceof AgentError) return result({ error: { code: err.code, message: err.message } }, true);
        throw err;
    }
}

/**
 * MCP server exposing verification by local recomputation. Issuing is only offered when an API key is
 * configured in the environment; keys are never accepted as tool arguments.
 */
export function createServer({ env, fetchImpl }: ServerEnv): McpServer {
    const server = new McpServer({ name: "silentverify", version: "0.1.0" });
    const defaultServer = () => env.SILENTVERIFY_URL;

    server.registerTool(
        "verify_certificate",
        {
            title: "Verify a SilentVerify certificate",
            description:
                "Recomputes the verdict locally: the key must hash to the pinned issuer fingerprint, the claims must match the signed digest, the UOV signature must verify, and the certificate must not be expired. The server is never asked whether a certificate is valid.",
            inputSchema: {
                certificate: z.record(z.string(), z.unknown()).describe("The certificate object, or a response body that wraps it as `cert`."),
                issuer_fingerprint: issuerFingerprint,
                server_url: serverUrl,
            },
            annotations: { readOnlyHint: true, idempotentHint: true },
        },
        ({ certificate, issuer_fingerprint, server_url }) =>
            guarded(() =>
                verifyCertificate(certificate, {
                    issuer: issuer_fingerprint ?? env.SILENTVERIFY_ISSUER_FP,
                    server: server_url ?? defaultServer(),
                    fetchImpl,
                })
            )
    );

    server.registerTool(
        "verify_trail",
        {
            title: "Verify an agent's certificate trail",
            description:
                "Audits a chain of certificates: each entry's signature, claims binding, expiry, issuer and link to the previous entry, plus wallet proofs where present.",
            inputSchema: {
                trail: z
                    .union([z.array(z.record(z.string(), z.unknown())), z.record(z.string(), z.unknown())])
                    .describe("A passport bundle {version, did, entries} or an array of entries or certificates."),
                issuer_fingerprint: issuerFingerprint,
                server_url: serverUrl,
            },
            annotations: { readOnlyHint: true, idempotentHint: true },
        },
        ({ trail, issuer_fingerprint, server_url }) =>
            guarded(() =>
                verifyTrailInput(trail, {
                    issuer: issuer_fingerprint ?? env.SILENTVERIFY_ISSUER_FP,
                    server: server_url ?? defaultServer(),
                    fetchImpl,
                })
            )
    );

    server.registerTool(
        "get_issuer",
        {
            title: "Read a server's discovery document",
            description:
                "Returns the issuer fingerprint, accepted schemas and endpoints a server advertises. The fingerprint comes from the same host as its certificates, so use it to learn what to pin, not as proof of trust.",
            inputSchema: { server_url: serverUrl },
            annotations: { readOnlyHint: true, idempotentHint: true },
        },
        ({ server_url }) => guarded(() => discover(server_url ?? defaultServer(), fetchImpl))
    );

    if (env.SILENTVERIFY_API_KEY) {
        server.registerTool(
            "issue_agent_certificate",
            {
                title: "Issue an agent certificate",
                description:
                    "Issues a post-quantum identity certificate for an agent DID with the given capabilities. Uses the API key from the server's environment.",
                inputSchema: {
                    agent_did: z.string().min(1).describe("The agent's DID, e.g. did:example:acme-agent-7"),
                    capabilities: z.record(z.string(), z.unknown()).describe("Capabilities granted to the agent."),
                    expires_in_days: z.number().int().positive().max(365).optional(),
                    server_url: serverUrl,
                },
                annotations: { readOnlyHint: false, idempotentHint: false },
            },
            ({ agent_did, capabilities, expires_in_days, server_url }) =>
                guarded(() =>
                    issueAgentCertificate(
                        server_url ?? defaultServer(),
                        env.SILENTVERIFY_API_KEY,
                        { agent_did, capabilities, ...(expires_in_days ? { expires_in_days } : {}) },
                        fetchImpl
                    )
                )
        );
    }

    return server;
}
