import { ed25519 } from "@noble/curves/ed25519.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import bs58 from "bs58";
import {
    createWalletClient,
    custom,
    getAddress,
    verifyMessage,
    type EIP1193Provider,
} from "viem";

export type WalletKind = "evm" | "solana";
export type SignatureScheme = "eip191" | "ed25519";

export type WalletSignature = {
    scheme: SignatureScheme;
    address: string;
    message: string;
    signature: string;
};

export type ConnectedWallet = {
    kind: WalletKind;
    name: string;
    address: string;
    did: string;
    sign: (message: string) => Promise<WalletSignature>;
};

export type DetectedWallet = {
    id: string;
    kind: WalletKind;
    name: string;
    connect: () => Promise<ConnectedWallet>;
};

const SOLANA_MAINNET_REF = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";

/**
 * did:pkh identifiers (CAIP-10). An EOA controls the same address on every EVM
 * chain, so the DID is pinned to eip155:1 instead of the wallet's current chain.
 */
export function didForEvm(address: string) {
    return `did:pkh:eip155:1:${getAddress(address)}`;
}

export function didForSolana(address: string) {
    return `did:pkh:solana:${SOLANA_MAINNET_REF}:${address}`;
}

export function addressFromDid(did: string): {
    kind: WalletKind;
    address: string;
} | null {
    const evm = /^did:pkh:eip155:\d+:(0x[0-9a-fA-F]{40})$/.exec(did);
    if (evm) return { kind: "evm", address: evm[1] };
    const sol = /^did:pkh:solana:[1-9A-HJ-NP-Za-km-z]+:([1-9A-HJ-NP-Za-km-z]{32,44})$/.exec(
        did
    );
    if (sol) return { kind: "solana", address: sol[1] };
    return null;
}

type Eip6963Detail = {
    info: { uuid: string; name: string; icon: string; rdns: string };
    provider: EIP1193Provider;
};

function evmWallet(
    id: string,
    name: string,
    provider: EIP1193Provider
): DetectedWallet {
    return {
        id,
        kind: "evm",
        name,
        connect: async () => {
            const client = createWalletClient({ transport: custom(provider) });
            const [account] = await client.requestAddresses();
            if (!account) throw new Error("Wallet returned no accounts");
            const address = getAddress(account);
            return {
                kind: "evm",
                name,
                address,
                did: didForEvm(address),
                sign: async (message) => {
                    const signature = await client.signMessage({
                        account: address,
                        message,
                    });
                    return { scheme: "eip191", address, message, signature };
                },
            };
        },
    };
}

type SolanaProvider = {
    isPhantom?: boolean;
    isSolflare?: boolean;
    isBackpack?: boolean;
    publicKey?: { toString(): string } | null;
    connect: () => Promise<{ publicKey: { toString(): string } } | void>;
    signMessage: (
        message: Uint8Array,
        display?: "utf8" | "hex"
    ) => Promise<{ signature: Uint8Array } | Uint8Array>;
};

function solanaWallet(id: string, name: string, p: SolanaProvider): DetectedWallet {
    return {
        id,
        kind: "solana",
        name,
        connect: async () => {
            const res = await p.connect();
            const pk = (res && "publicKey" in res ? res.publicKey : p.publicKey) ?? null;
            if (!pk) throw new Error("Wallet returned no public key");
            const address = pk.toString();
            return {
                kind: "solana",
                name,
                address,
                did: didForSolana(address),
                sign: async (message) => {
                    const out = await p.signMessage(utf8ToBytes(message), "utf8");
                    const sig = out instanceof Uint8Array ? out : out.signature;
                    return {
                        scheme: "ed25519",
                        address,
                        message,
                        signature: bs58.encode(sig),
                    };
                },
            };
        },
    };
}

/** Discover installed wallets (EIP-6963 for EVM, injected providers for Solana). */
export async function detectWallets(timeoutMs = 400): Promise<DetectedWallet[]> {
    if (typeof window === "undefined") return [];
    const found = new Map<string, DetectedWallet>();

    const onAnnounce = (event: Event) => {
        const detail = (event as CustomEvent<Eip6963Detail>).detail;
        if (!detail?.provider) return;
        found.set(
            `evm:${detail.info.uuid}`,
            evmWallet(`evm:${detail.info.uuid}`, detail.info.name, detail.provider)
        );
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    await new Promise((r) => setTimeout(r, timeoutMs));
    window.removeEventListener("eip6963:announceProvider", onAnnounce);

    const w = window as unknown as {
        ethereum?: EIP1193Provider;
        phantom?: { solana?: SolanaProvider };
        solana?: SolanaProvider;
        solflare?: SolanaProvider;
        backpack?: SolanaProvider;
    };
    if (found.size === 0 && w.ethereum)
        found.set("evm:injected", evmWallet("evm:injected", "Browser wallet", w.ethereum));

    const sol: [string, string, SolanaProvider | undefined][] = [
        ["solana:phantom", "Phantom (Solana)", w.phantom?.solana ?? (w.solana?.isPhantom ? w.solana : undefined)],
        ["solana:solflare", "Solflare (Solana)", w.solflare],
        ["solana:backpack", "Backpack (Solana)", w.backpack],
    ];
    for (const [id, name, p] of sol)
        if (p?.signMessage) found.set(id, solanaWallet(id, name, p));

    return [...found.values()];
}

export async function verifyWalletSignature(sig: WalletSignature): Promise<boolean> {
    try {
        if (sig.scheme === "eip191") {
            return await verifyMessage({
                address: getAddress(sig.address),
                message: sig.message,
                signature: sig.signature as `0x${string}`,
            });
        }
        return ed25519.verify(
            bs58.decode(sig.signature),
            utf8ToBytes(sig.message),
            bs58.decode(sig.address)
        );
    } catch {
        return false;
    }
}
