import { build } from "esbuild";

// The verifier source lives in ../../silent-verify-client/lib/passport. Bundling copies it, with its
// crypto dependencies, into dist so the published package does not need the web client.
const common = {
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    external: ["@modelcontextprotocol/sdk", "@modelcontextprotocol/sdk/*", "zod"],
    banner: { js: "#!/usr/bin/env node" },
    logLevel: "info",
};

await build({ ...common, entryPoints: { cli: "src/bin.ts", mcp: "src/mcp.ts" }, outdir: "dist" });
