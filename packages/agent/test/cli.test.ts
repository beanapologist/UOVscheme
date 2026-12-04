import { test } from "node:test";
import assert from "node:assert/strict";
import { runCli, type CliIo } from "../src/cli";
import { bundle, genesis, issuerFp, jsonResponse, NOW, publicKey } from "./fixture";

function io(files: Record<string, unknown>, extra: Partial<CliIo> = {}): CliIo {
    return {
        stdin: async () => JSON.stringify(files["-"] ?? {}),
        readFile: async (path) => {
            if (!(path in files)) throw new Error("ENOENT");
            return JSON.stringify(files[path]);
        },
        env: {},
        ...extra,
    };
}

// The fixture certificate expires in 2027, so verdicts are computed at a fixed clock via a wrapper.
const clock = (realNow: number) => {
    const original = Date.now;
    Date.now = () => realNow * 1000;
    return () => {
        Date.now = original;
    };
};

test("verify exits 0 for a valid certificate and prints JSON", async () => {
    const restore = clock(NOW);
    try {
        const { output, code } = await runCli(["verify", "cert.json", "--issuer", issuerFp], io({ "cert.json": genesis() }));
        assert.equal(code, 0);
        assert.equal((output as { valid: boolean }).valid, true);
        assert.equal((output as { issuer_source: string }).issuer_source, "pinned");
    } finally {
        restore();
    }
});

test("verify reads stdin and the issuer from the environment, and exits 1 when invalid", async () => {
    const restore = clock(NOW);
    try {
        const bad = genesis();
        bad.metadata.agent_did = "did:example:forged";
        const { output, code } = await runCli(["verify", "-"], io({ "-": bad }, { env: { SILENTVERIFY_ISSUER_FP: issuerFp } }));
        assert.equal(code, 1);
        assert.equal((output as { valid: boolean }).valid, false);
    } finally {
        restore();
    }
});

test("usage and input problems exit 2 with a JSON error", async () => {
    for (const argv of [["verify", "cert.json"], ["verify"], ["verify", "missing.json", "--issuer", issuerFp], ["bogus"], ["verify", "x", "--nope"], ["verify", "x", "--issuer"]]) {
        const { output, code } = await runCli(argv, io({ "cert.json": genesis() }));
        assert.equal(code, 2, argv.join(" "));
        assert.ok((output as { error: { message: string } }).error.message);
    }
});

test("help prints usage and exits 0", async () => {
    const { output, code } = await runCli(["--help"], io({}));
    assert.equal(code, 0);
    assert.match((output as { usage: string }).usage, /silentverify verify/);
});

test("trail summarises per-entry failures", async () => {
    const restore = clock(NOW);
    try {
        const { output, code } = await runCli(["trail", "t.json", "--issuer", issuerFp], io({ "t.json": bundle() }));
        const summary = output as { ok: boolean; entries: { failed: { check: string }[] }[] };
        assert.equal(code, 1);
        assert.deepEqual(summary.entries[0].failed.map((f) => f.check), ["wallet"]);
        assert.deepEqual(summary.entries[1].failed, []);
    } finally {
        restore();
    }
});

test("--trust-server-issuer uses the advertised fingerprint and says so", async () => {
    const restore = clock(NOW);
    try {
        const fetchImpl = async (url: string) =>
            url.endsWith("silentverify.json")
                ? jsonResponse({ schema: "silentverify.discovery/v1", issuer: { pubkey_fp: issuerFp, trust_note: "n" } })
                : jsonResponse({ public_key: publicKey });
        const { output, code } = await runCli(
            ["verify", "c.json", "--server", "https://sv.test", "--trust-server-issuer"],
            io({ "c.json": genesis() }, { fetchImpl: fetchImpl as never })
        );
        assert.equal(code, 0);
        assert.match((output as { issuer_source: string }).issuer_source, /not independent/);
    } finally {
        restore();
    }
});

test("discover and issue go through the server", async () => {
    const fetchImpl = async (url: string, init?: RequestInit) =>
        url.endsWith("silentverify.json")
            ? jsonResponse({ schema: "silentverify.discovery/v1", issuer: { pubkey_fp: issuerFp, trust_note: "n" } })
            : jsonResponse({ cert: genesis(), received: JSON.parse(String(init?.body)) });
    const env = { SILENTVERIFY_URL: "https://sv.test", SILENTVERIFY_API_KEY: "k" };

    const found = await runCli(["discover"], io({}, { env, fetchImpl: fetchImpl as never }));
    assert.equal(found.code, 0);

    const issued = await runCli(
        ["issue", "--did", "did:x:1", "--capabilities", '{"a":true}', "--expires-days", "7"],
        io({}, { env, fetchImpl: fetchImpl as never })
    );
    assert.equal(issued.code, 0);
    assert.equal((issued.output as { pubkey_fp: string }).pubkey_fp, issuerFp);

    const noKey = await runCli(["issue", "--did", "did:x:1"], io({}, { env: { SILENTVERIFY_URL: "https://sv.test" } }));
    assert.equal(noKey.code, 2);
    const badCaps = await runCli(["issue", "--did", "did:x:1", "--capabilities", "{nope"], io({}, { env }));
    assert.equal(badCaps.code, 2);
});

test("structurally malformed input is an input error (exit 2), never a verdict", async () => {
    const { output, code } = await runCli(
        ["verify", "bad.json", "--issuer", issuerFp],
        io({ "bad.json": { hello: "world" } })
    );
    assert.equal(code, 2);
    assert.equal((output as { error: { code: string } }).error.code, "invalid_input");
});
