import { readFile } from "node:fs/promises";
import { runCli } from "./cli";

async function readStdin(): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8");
}

const { output, code } = await runCli(process.argv.slice(2), {
    stdin: readStdin,
    readFile: (path) => readFile(path, "utf8"),
    env: process.env,
});
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
process.exitCode = code;
