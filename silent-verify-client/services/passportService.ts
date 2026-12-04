import { api } from "@/lib/api";
import type { AgentIssueBody, CertWire } from "@/lib/passport/trail";

export async function issueAgentCert(key: string, body: AgentIssueBody) {
    const resp = await api.post("/certs/agent/issue", {
        body: JSON.stringify(body),
        headers: { "X-API-Key": key },
    });
    const text = await resp.text();
    if (!resp.ok) {
        let detail = text;
        try {
            const j = JSON.parse(text);
            detail = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? j);
        } catch {}
        throw new Error(`Issue failed (${resp.status}): ${detail}`);
    }
    return JSON.parse(text).cert as CertWire;
}

export async function verifyCertSignature(wire: CertWire) {
    const resp = await api.post("/certs/verify", {
        body: JSON.stringify({ cert: wire }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    return data.valid === true;
}
