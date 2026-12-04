#!/usr/bin/env python3
"""Emit cross-language test vectors for the schema-v2 public-map verifier.

Writes (relative to repo root)::

    silent-verify-client/lib/passport/__fixtures__/uov_vectors.json

Contents: valid v2 certificates (toy and the production-size profile), a v1-shaped certificate that
embeds the signing key (must be rejected), and message-hash vectors for ``hash_message_to_digest``.

Run from repository root::

    python3 impl/python/scripts/gen_uov_vectors.py
"""

from __future__ import annotations

import json
import random
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO / "impl" / "python"))

from uov import RandomAdapter, hash_message_to_digest, keygen  # noqa: E402
from uov.certificate import SCHEMA_V1, issue_message_certificate  # noqa: E402
from uov.params import NIST_STYLE_PRIME_I_MIN  # noqa: E402
from statecert.certificate import fingerprint_public_key  # noqa: E402

MESSAGES = [b"", b"a", "caf\u00e9 \u2713".encode(), bytes(range(256))]


def cert_wire(key, rng, message: bytes) -> dict:
    cert = issue_message_certificate(key, message, rng)
    wire = cert.to_wire_dict()
    wire["pubkey_fp"] = fingerprint_public_key(wire["public_key"])
    return wire


def legacy_v1_wire(key, wire: dict) -> dict:
    legacy = dict(wire)
    legacy["schema_version"] = SCHEMA_V1
    legacy["public_key"] = {
        "q": key.q,
        "o": key.o,
        "v": key.v,
        "central_map": {
            "comps": [{"A": c.A, "B": c.B, "c": c.c, "d": c.d, "e": c.e} for c in key.F.comps]
        },
        "T": key.T,
    }
    legacy["pubkey_fp"] = fingerprint_public_key(legacy["public_key"])
    return legacy


def main() -> None:
    rng = RandomAdapter(random.Random(20261204))
    toy = keygen(31, 4, 8, rng=rng, allow_toy_params=True)
    q, o, v = NIST_STYLE_PRIME_I_MIN
    prod = keygen(q, o, v, rng=rng)

    toy_wire = cert_wire(toy, rng, b"toy vector")
    prod_wire = cert_wire(prod, rng, b"production-size vector")
    out = {
        "valid": {"toy": toy_wire, "production": prod_wire},
        "legacy_v1_embedding_signing_key": legacy_v1_wire(toy, toy_wire),
        "message_hashes": [
            {"q": qq, "o": oo, "message_hex": m.hex(), "digest": hash_message_to_digest(qq, oo, m)}
            for qq, oo in ((31, 4), (251, 8), (1009, 16))
            for m in MESSAGES
        ],
    }
    path = REPO / "silent-verify-client" / "lib" / "passport" / "__fixtures__" / "uov_vectors.json"
    path.write_text(json.dumps(out, separators=(",", ":")) + "\n")
    print(f"wrote {path.relative_to(REPO)} ({path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
