import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server";
import { genesis, issuerFp, jsonResponse } from "./fixture";

async function connect(env: Record<string, string | undefined>, fetchImpl?: typeof fetch) {
    const server = createServer({ env, fetchImpl });
    const client = new Client({ name: "test", version: "0.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    return client;
}

const textOf = (res: unknown) => JSON.parse((res as { content: { text: string }[] }).content[0].text);

test("issuing is only offered when an API key is configured", async () => {
    const without = await connect({});
    assert.deepEqual((await without.listTools()).tools.map((t) => t.name).sort(), ["get_issuer", "verify_certificate", "verify_trail"]);

    const withKey = await connect({ SILENTVERIFY_API_KEY: "k" });
    assert.ok((await withKey.listTools()).tools.some((t) => t.name === "issue_agent_certificate"));
});

test("tools describe themselves and mark read-only ones", async () => {
    const client = await connect({});
    for (const tool of (await client.listTools()).tools) {
        assert.ok(tool.description && tool.description.length > 40, tool.name);
        assert.equal(tool.annotations?.readOnlyHint, true, tool.name);
    }
});

test("verify_certificate returns a verdict, and bad input comes back as an error result", async () => {
    const client = await connect({});
    const tampered = genesis();
    tampered.metadata.agent_did = "did:example:forged";
    const verdict = textOf(
        await client.callTool({ name: "verify_certificate", arguments: { certificate: tampered, issuer_fingerprint: issuerFp } })
    );
    assert.equal(verdict.valid, false);
    assert.match(verdict.detail, /altered after signing/);

    const bad = await client.callTool({
        name: "verify_certificate",
        arguments: { certificate: genesis(), issuer_fingerprint: "nope" },
    });
    assert.equal((bad as { isError?: boolean }).isError, true);
    assert.equal(textOf(bad).error.code, "usage");
});

test("issue_agent_certificate uses the key from the environment, never from arguments", async () => {
    let header: string | undefined;
    const fetchImpl = async (_url: string, init: RequestInit) => {
        header = (init.headers as Record<string, string>)["x-api-key"];
        return jsonResponse({ cert: genesis() });
    };
    const client = await connect({ SILENTVERIFY_API_KEY: "env-key", SILENTVERIFY_URL: "https://sv.test" }, fetchImpl as never);
    const issued = textOf(
        await client.callTool({
            name: "issue_agent_certificate",
            arguments: { agent_did: "did:x:1", capabilities: { a: true } },
        })
    );
    assert.equal(header, "env-key");
    assert.equal(issued.pubkey_fp, issuerFp);

    const tool = (await client.listTools()).tools.find((t) => t.name === "issue_agent_certificate");
    assert.ok(!JSON.stringify(tool?.inputSchema).includes("api_key"));
});

test("the pinned issuer defaults to the server environment, and is required from somewhere", async () => {
    const pinned = await connect({ SILENTVERIFY_ISSUER_FP: issuerFp });
    const ok = await pinned.callTool({ name: "verify_certificate", arguments: { certificate: genesis() } });
    assert.notEqual(textOf(ok).error?.code, "usage");

    const unpinned = await connect({});
    const res = await unpinned.callTool({ name: "verify_certificate", arguments: { certificate: genesis() } });
    assert.equal(textOf(res).error.code, "usage");
});
