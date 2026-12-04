"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Container } from "@/components/layout";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { useEnsureApiKey } from "@/hooks/useEnsureApiKey";
import type { Json } from "@/lib/passport/canonical";
import {
    actionMessage,
    actionRequest,
    bindingMessage,
    dataDigest,
    genesisRequest,
    toEntry,
    verifyTrail,
    type TrailEntry,
    type TrailVerification,
} from "@/lib/passport/trail";
import { detectWallets, type ConnectedWallet, type DetectedWallet } from "@/lib/passport/wallets";
import { ShareCertificate } from "@/components/blocks/passport/ShareCertificate";
import { issueAgentCert } from "@/services/passportService";
import { MAX_ENTRIES_PER_TRAIL, usePassportStore } from "@/stores/usePassportStore";
import { toMessage } from "@/utils/functions";

const SUPPORTED_WALLETS = [
    { name: "MetaMask", chain: "EVM", url: "https://metamask.io/download/" },
    { name: "Rainbow", chain: "EVM", url: "https://rainbow.me/extension" },
    { name: "Rabby", chain: "EVM", url: "https://rabby.io/" },
    { name: "Coinbase Wallet", chain: "EVM", url: "https://www.coinbase.com/wallet/downloads" },
    { name: "Phantom", chain: "Solana", url: "https://phantom.com/download" },
    { name: "Solflare", chain: "Solana", url: "https://solflare.com/" },
    { name: "Backpack", chain: "Solana", url: "https://backpack.app/" },
];

const AGENT_TYPES = ["trading", "governance", "analytics", "automation", "security", "other"];
const CHECK_LABELS: Record<string, string> = {
    signature: "UOV signature",
    claimsBound: "Claims bound to signature",
    chainLink: "Hash-chain link",
    issuer: "Same issuer key",
    expiry: "Not expired",
    wallet: "Wallet proof",
};

function short(value: string, n = 10) {
    return value.length > n * 2 + 1 ? `${value.slice(0, n)}…${value.slice(-6)}` : value;
}

function hasFloat(v: Json): boolean {
    if (typeof v === "number") return !Number.isInteger(v);
    if (Array.isArray(v)) return v.some(hasFloat);
    if (v && typeof v === "object") return Object.values(v).some(hasFloat);
    return false;
}

export function Passport() {
    const ensureKey = useEnsureApiKey();
    const { trails, startTrail, addEntry, importTrail, removeTrail } = usePassportStore();

    const [wallets, setWallets] = useState<DetectedWallet[] | null>(null);
    const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [agentName, setAgentName] = useState("");
    const [agentType, setAgentType] = useState("trading");
    const [kind, setKind] = useState("trade");
    const [summary, setSummary] = useState("");
    const [data, setData] = useState('{\n  "symbol": "ETH-USD",\n  "side": "buy",\n  "qty": 1\n}');
    const [signAction, setSignAction] = useState(true);
    const [result, setResult] = useState<TrailVerification | null>(null);
    const [auditDid, setAuditDid] = useState<string | null>(null);
    const fileRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        detectWallets().then(setWallets);
    }, []);

    const did = wallet?.did ?? null;
    const trail = did ? trails[did] : undefined;
    const activeDid = auditDid ?? did;
    const activeTrail = activeDid ? trails[activeDid] : undefined;

    const run = async (label: string, fn: () => Promise<void>) => {
        setBusy(label);
        try {
            await fn();
        } catch (e) {
            toast.error(toMessage(e));
        } finally {
            setBusy(null);
        }
    };

    const connect = (w: DetectedWallet) =>
        run("connect", async () => {
            const c = await w.connect();
            setWallet(c);
            setAuditDid(null);
            setResult(null);
            toast.success(`Connected ${short(c.address)}`);
        });

    const createPassport = () =>
        run("genesis", async () => {
            if (!wallet) return;
            const name = agentName.trim() || "unnamed agent";
            const message = bindingMessage({
                did: wallet.did,
                agentName: name,
                nonce: crypto.randomUUID(),
                issuedAt: new Date().toISOString(),
            });
            const binding = await wallet.sign(message);
            const key = await ensureKey.mutateAsync();
            const wire = await issueAgentCert(
                key,
                genesisRequest({ did: wallet.did, agentName: name, agentType, binding })
            );
            startTrail(wallet.did, name, agentType, toEntry(wire, "genesis", "Wallet bound to agent identity"));
            toast.success("Passport created");
        });

    const recordAction = () =>
        run("record", async () => {
            if (!wallet || !trail) return;
            if (trail.entries.length >= MAX_ENTRIES_PER_TRAIL)
                throw new Error(`Trail is full (${MAX_ENTRIES_PER_TRAIL}). Export it and start a new one.`);
            let parsed: Json;
            try {
                parsed = data.trim() ? JSON.parse(data) : {};
            } catch {
                throw new Error("Data must be valid JSON");
            }
            if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
                throw new Error("Data must be a JSON object");
            if (hasFloat(parsed))
                throw new Error("Use integers or strings (e.g. price_cents) — floats are not allowed in signed claims");
            const dataObj = parsed as Record<string, Json>;
            const seq = trail.entries.length;
            const previousDigest = trail.entries[seq - 1].digest;
            const text = summary.trim() || kind;
            const walletSignature = signAction
                ? await wallet.sign(
                      actionMessage({ did: wallet.did, seq, previousDigest, dataSha256: dataDigest(dataObj) })
                  )
                : undefined;
            const key = await ensureKey.mutateAsync();
            const wire = await issueAgentCert(
                key,
                actionRequest({ did: wallet.did, seq, kind, summary: text, data: dataObj, previousDigest, walletSignature })
            );
            addEntry(wallet.did, toEntry(wire, kind, text));
            setResult(null);
            setSummary("");
            toast.success(`Recorded entry #${seq}`);
        });

    const verify = () =>
        run("verify", async () => {
            if (!activeDid || !activeTrail) return;
            const res = await verifyTrail(activeTrail.entries);
            setResult(res);
            if (res.ok) toast.success("Trail verified");
            else toast.error("Trail failed verification");
        });

    const exportTrail = () => {
        if (!activeDid || !activeTrail) return;
        const blob = new Blob(
            [JSON.stringify({ version: 1, did: activeDid, entries: activeTrail.entries }, null, 1)],
            { type: "application/json" }
        );
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `passport-trail-${short(activeDid.split(":").pop() ?? "agent", 6)}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
    };

    const importFile = async (file: File) =>
        run("import", async () => {
            const bundle = JSON.parse(await file.text());
            if (bundle?.version !== 1 || !Array.isArray(bundle.entries) || !bundle.did)
                throw new Error("Not a SilentVerify passport bundle");
            importTrail(bundle.did, bundle.entries as TrailEntry[]);
            setAuditDid(bundle.did);
            setResult(null);
            toast.success(`Imported ${bundle.entries.length} entries — press Verify`);
        });

    return (
        <Container className="py-10 flex flex-col gap-6">
            <div data-testid="passport">
                <h1 className="text-3xl font-semibold">Agent Passport</h1>
                <p className="text-muted-foreground max-w-3xl mt-2">
                    Bind a wallet to an agent identity, then record each action as a post-quantum (UOV) certificate
                    chained to the previous one. Anyone holding the exported trail can re-verify it without trusting this page.
                </p>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle>1. Wallet</CardTitle>
                    <CardDescription>EVM wallets (MetaMask, Rainbow, Rabby, Coinbase…) and Solana wallets (Phantom, Solflare, Backpack).</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                    {wallet ? (
                        <div className="flex flex-wrap items-center gap-3" data-testid="wallet-connected">
                            <Badge variant="support">{wallet.name}</Badge>
                            <code className="text-sm break-all" data-testid="did">{wallet.did}</code>
                            <Button size="sm" variant="outline" onClick={() => { setWallet(null); setResult(null); }}>
                                Disconnect
                            </Button>
                        </div>
                    ) : wallets === null ? (
                        <p className="text-muted-foreground">Looking for wallets…</p>
                    ) : wallets.length === 0 ? (
                        <div className="flex flex-col gap-3" data-testid="no-wallet">
                            <p className="text-muted-foreground">
                                No wallet detected in this browser. Install one of the supported wallets below, then reload this page.
                                On mobile, open this page inside your wallet app&apos;s built-in browser. Or import an existing trail
                                below to audit it without a wallet.
                            </p>
                            <div className="flex flex-wrap gap-2" data-testid="supported-wallets">
                                {SUPPORTED_WALLETS.map((w) => (
                                    <a key={w.name} href={w.url} target="_blank" rel="noopener noreferrer">
                                        <Badge variant="outline">
                                            {w.name} · {w.chain}
                                        </Badge>
                                    </a>
                                ))}
                            </div>
                        </div>
                    ) : (
                        <div className="flex flex-wrap gap-2">
                            {wallets.map((w) => (
                                <Button key={w.id} variant="outline" disabled={busy === "connect"} onClick={() => connect(w)} data-testid={`connect-${w.id}`}>
                                    Connect {w.name}
                                </Button>
                            ))}
                        </div>
                    )}
                    <div>
                        <input
                            ref={fileRef}
                            type="file"
                            accept="application/json"
                            hidden
                            data-testid="import-input"
                            onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) importFile(f);
                                e.target.value = "";
                            }}
                        />
                        <Button size="sm" variant="ghost" onClick={() => fileRef.current?.click()}>
                            Import a trail bundle to audit…
                        </Button>
                    </div>
                </CardContent>
            </Card>

            {wallet && !trail && (
                <Card>
                    <CardHeader>
                        <CardTitle>2. Create passport</CardTitle>
                        <CardDescription>
                            You will sign a message proving this wallet controls the agent. It is embedded in the genesis certificate.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3 max-w-xl">
                        <Input placeholder="Agent name" value={agentName} onChange={(e) => setAgentName(e.target.value)} data-testid="agent-name" />
                        <select
                            className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm"
                            value={agentType}
                            onChange={(e) => setAgentType(e.target.value)}
                        >
                            {AGENT_TYPES.map((t) => <option key={t}>{t}</option>)}
                        </select>
                        <Button onClick={createPassport} disabled={busy !== null} data-testid="create-passport">
                            {busy === "genesis" ? "Waiting for signature…" : "Sign & create passport"}
                        </Button>
                    </CardContent>
                </Card>
            )}

            {wallet && trail && (
                <Card>
                    <CardHeader>
                        <CardTitle>2. Record an action</CardTitle>
                        <CardDescription>
                            Appends entry #{trail.entries.length}, chained to the digest of entry #{trail.entries.length - 1}.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3 max-w-xl">
                        <div className="flex gap-2">
                            <Input className="w-32" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind" data-testid="action-kind" />
                            <Input placeholder="Summary, e.g. Bought 1 ETH (paper)" value={summary} onChange={(e) => setSummary(e.target.value)} data-testid="action-summary" />
                        </div>
                        <Textarea value={data} onChange={(e) => setData(e.target.value)} className="font-mono" data-testid="action-data" />
                        <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" checked={signAction} onChange={(e) => setSignAction(e.target.checked)} data-testid="sign-action" />
                            Also sign this entry with my wallet (non-repudiation; one wallet prompt)
                        </label>
                        <Button onClick={recordAction} disabled={busy !== null} data-testid="record-action">
                            {busy === "record" ? "Recording…" : "Record action"}
                        </Button>
                    </CardContent>
                </Card>
            )}

            {activeTrail && activeDid && (
                <Card data-testid="trail">
                    <CardHeader>
                        <CardTitle>3. Paper trail — {activeTrail.agentName}</CardTitle>
                        <CardDescription className="break-all">{activeDid}</CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-4">
                        <div className="flex flex-wrap gap-2">
                            <Button onClick={verify} disabled={busy !== null} data-testid="verify-trail">
                                {busy === "verify" ? "Verifying…" : "Verify trail"}
                            </Button>
                            <Button variant="outline" onClick={exportTrail} data-testid="export-trail">Export bundle</Button>
                            <Button variant="ghost" onClick={() => { removeTrail(activeDid); setResult(null); setAuditDid(null); }}>
                                Remove from this browser
                            </Button>
                            {result && (
                                <Badge variant={result.ok ? "support" : "error"} data-testid="verdict">
                                    {result.ok ? "VERIFIED" : "INVALID"}
                                </Badge>
                            )}
                        </div>
                        <ol className="flex flex-col gap-2">
                            {activeTrail.entries.map((e, i) => {
                                const v = result?.entries.find((x) => x.seq === e.seq);
                                return (
                                    <li key={e.digest} className="rounded-lg border border-border p-3" data-testid={`entry-${i}`}>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <Badge variant="outline">#{e.seq}</Badge>
                                            <Badge variant="ghost">{e.kind}</Badge>
                                            <span className="font-medium">{e.summary}</span>
                                            {v && <Badge variant={v.ok ? "support" : "error"}>{v.ok ? "ok" : "failed"}</Badge>}
                                        </div>
                                        <code className="block text-xs text-muted-foreground mt-1 break-all">{e.digest}</code>
                                        {v && (
                                            <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
                                                {Object.entries(v.checks).map(([k, c]) => (
                                                    <li key={k} className={c.ok ? "text-muted-foreground" : "text-error"} data-testid={`check-${i}-${k}`}>
                                                        {c.ok ? "✓" : "✗"} {CHECK_LABELS[k]}: {c.detail}
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </li>
                                );
                            })}
                        </ol>
                        <p className="text-sm text-muted-foreground">
                            Verification pins the issuer to the first entry&apos;s key fingerprint
                            ({short(activeTrail.entries[0].wire.pubkey_fp, 8)}). To audit someone else&apos;s trail, compare that
                            fingerprint with the issuer fingerprint they published.
                        </p>
                    </CardContent>
                </Card>
            )}

            {activeTrail && activeDid && activeTrail.entries.length > 0 && (() => {
                const head = activeTrail.entries[activeTrail.entries.length - 1];
                const label = `${(activeDid.split(":").pop() ?? "agent").slice(0, 8)}-seq${head.seq}`;
                return <ShareCertificate wire={head.wire} label={label} />;
            })()}
        </Container>
    );
}
