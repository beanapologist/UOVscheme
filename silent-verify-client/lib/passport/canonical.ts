import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

export type Json =
    | null
    | boolean
    | number
    | string
    | Json[]
    | { [key: string]: Json };

function escapeString(value: string): string {
    let out = '"';
    for (let i = 0; i < value.length; i++) {
        const ch = value.charCodeAt(i);
        const c = value[i];
        if (c === '"') out += '\\"';
        else if (c === "\\") out += "\\\\";
        else if (c === "\n") out += "\\n";
        else if (c === "\r") out += "\\r";
        else if (c === "\t") out += "\\t";
        else if (c === "\b") out += "\\b";
        else if (c === "\f") out += "\\f";
        else if (ch < 0x20 || ch > 0x7e)
            out += "\\u" + ch.toString(16).padStart(4, "0");
        else out += c;
    }
    return out + '"';
}

/**
 * Matches Python `json.dumps(obj, sort_keys=True, separators=(",", ":"))`
 * (ensure_ascii=True). Floats are rejected: Python and JS format them
 * differently, so claims must use integers and strings.
 */
export function canonicalJson(value: Json): string {
    if (value === null) return "null";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "number") {
        if (!Number.isInteger(value))
            throw new Error("canonicalJson: non-integer numbers are not allowed");
        return String(value);
    }
    if (typeof value === "string") return escapeString(value);
    if (Array.isArray(value))
        return "[" + value.map((v) => canonicalJson(v)).join(",") + "]";
    const keys = Object.keys(value).sort();
    return (
        "{" +
        keys
            .filter((k) => value[k] !== undefined)
            .map((k) => escapeString(k) + ":" + canonicalJson(value[k]))
            .join(",") +
        "}"
    );
}

export function sha256Bytes(text: string): Uint8Array {
    return sha256(utf8ToBytes(text));
}

/** `sha256:<hex>` over canonical JSON of the full cert wire (`previous_cert_digest`). */
export function certificateWireDigest(wire: Json): string {
    return `sha256:${bytesToHex(sha256Bytes(canonicalJson(wire)))}`;
}
