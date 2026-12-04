import {
    AgentError,
    discover,
    issueAgentCertificate,
    verifyCertificate,
    verifyTrailInput,
    type Fetch,
} from "./core";

export const USAGE = `silentverify: verify SilentVerify certificates by local recomputation

Usage:
  silentverify verify <file|-> --issuer <fingerprint> [--server <url>]
  silentverify trail <file|-> --issuer <fingerprint> [--server <url>]
  silentverify discover --server <url>
  silentverify issue --did <did> [--capabilities <json>] [--expires-days <n>] --server <url>

Options:
  --issuer <fp>           64-hex issuer fingerprint you trust (env SILENTVERIFY_ISSUER_FP)
  --server <url>          server for the public key / discovery / issuing (env SILENTVERIFY_URL)
  --trust-server-issuer   use the fingerprint the server advertises instead of one you pinned.
                          This is trust on first use, not independent verification.

Output is JSON on stdout. Exit codes: 0 valid, 1 invalid, 2 usage or transport error.
Issuing reads the API key from SILENTVERIFY_API_KEY.
`;

export type CliIo = {
    stdin: () => Promise<string>;
    readFile: (path: string) => Promise<string>;
    fetchImpl?: Fetch;
    env: Record<string, string | undefined>;
};

type Parsed = { positional: string[]; flags: Map<string, string | true> };

const VALUE_FLAGS = new Set(["issuer", "server", "did", "capabilities", "expires-days"]);
const BOOL_FLAGS = new Set(["trust-server-issuer", "help"]);

function parseArgs(argv: string[]): Parsed {
    const positional: string[] = [];
    const flags = new Map<string, string | true>();
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "-") {
            positional.push(arg);
        } else if (arg.startsWith("--")) {
            const [name, inline] = arg.slice(2).split("=", 2);
            if (BOOL_FLAGS.has(name)) flags.set(name, true);
            else if (VALUE_FLAGS.has(name)) {
                const value = inline ?? argv[++i];
                if (value === undefined) throw new AgentError("usage", `--${name} needs a value`);
                flags.set(name, value);
            } else throw new AgentError("usage", `unknown option --${name}`);
        } else positional.push(arg);
    }
    return { positional, flags };
}

const str = (v: string | true | undefined) => (typeof v === "string" ? v : undefined);

async function readInput(source: string | undefined, io: CliIo): Promise<string> {
    if (!source) throw new AgentError("usage", "a file path or - (stdin) is required");
    try {
        return source === "-" ? await io.stdin() : await io.readFile(source);
    } catch (err) {
        throw new AgentError("invalid_input", `cannot read ${source}: ${(err as Error).message}`);
    }
}

/** Runs one command and returns the JSON to print and the process exit code. */
export async function runCli(argv: string[], io: CliIo): Promise<{ output: unknown; code: number }> {
    try {
        const { positional, flags } = parseArgs(argv);
        const [command, source] = positional;
        if (!command || flags.has("help") || command === "help") return { output: { usage: USAGE }, code: 0 };

        const server = str(flags.get("server")) ?? io.env.SILENTVERIFY_URL;
        let issuer = str(flags.get("issuer")) ?? io.env.SILENTVERIFY_ISSUER_FP;
        let issuerSource = "pinned";
        if (!issuer && flags.has("trust-server-issuer") && (command === "verify" || command === "trail")) {
            issuer = (await discover(server, io.fetchImpl)).issuer.pubkey_fp;
            issuerSource = "server (trust on first use, not independent)";
        }

        if (command === "verify") {
            const verdict = await verifyCertificate(await readInput(source, io), {
                issuer,
                server,
                fetchImpl: io.fetchImpl,
            });
            return { output: { ...verdict, issuer_source: issuerSource }, code: verdict.valid ? 0 : 1 };
        }
        if (command === "trail") {
            const summary = await verifyTrailInput(await readInput(source, io), {
                issuer,
                server,
                fetchImpl: io.fetchImpl,
            });
            return { output: { ...summary, issuer_source: issuerSource }, code: summary.ok ? 0 : 1 };
        }
        if (command === "discover") return { output: await discover(server, io.fetchImpl), code: 0 };
        if (command === "issue") {
            const did = str(flags.get("did"));
            if (!did) throw new AgentError("usage", "--did is required");
            let capabilities: Record<string, unknown> = {};
            const rawCaps = str(flags.get("capabilities"));
            if (rawCaps) {
                try {
                    capabilities = JSON.parse(rawCaps);
                } catch {
                    throw new AgentError("usage", "--capabilities must be a JSON object");
                }
            }
            const days = str(flags.get("expires-days"));
            const issued = await issueAgentCertificate(
                server,
                io.env.SILENTVERIFY_API_KEY,
                { agent_did: did, capabilities, ...(days ? { expires_in_days: Number(days) } : {}) },
                io.fetchImpl
            );
            return { output: issued, code: 0 };
        }
        throw new AgentError("usage", `unknown command ${command}`);
    } catch (err) {
        if (err instanceof AgentError)
            return { output: { error: { code: err.code, message: err.message } }, code: 2 };
        return { output: { error: { code: "internal", message: (err as Error).message } }, code: 2 };
    }
}
