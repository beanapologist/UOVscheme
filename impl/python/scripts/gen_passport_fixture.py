#!/usr/bin/env python3
"""Emit a chained agent-cert fixture for the TypeScript passport verifier tests.

Writes (relative to repo root)::

    silent-verify-client/lib/passport/__fixtures__/agent_chain.json

Each entry has the cert wire plus the Python-computed ``certificate_wire_digest``,
so ``lib/passport`` can prove byte-for-byte parity of canonical JSON and of the
``AgentIdentity -> digest_y`` derivation.

Run from repository root::

    python3 impl/python/scripts/gen_passport_fixture.py
"""

from __future__ import annotations

import json
import random
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO / "impl" / "python"))

from uov import RandomAdapter, keygen  # noqa: E402
from statecert import StateVerifier, agent_identity_from_request  # noqa: E402
from statecert.certificate import certificate_wire_digest  # noqa: E402

DID = "did:pkh:eip155:1:0x0000000000000000000000000000000000000001"
ACTIONS = [
    ("genesis", {"agent_name": "Fixture bot", "note": "caf\u00e9 \u2713 \U0001f680"}),
    ("trade", {"side": "buy", "symbol": "ETH-USD", "qty": 3, "price_cents": 350012}),
    ("trade", {"side": "sell", "symbol": "ETH-USD", "qty": 3, "price_cents": 351500}),
]


def main() -> None:
    rng = RandomAdapter(random.Random(8004))
    key = keygen(31, 4, 8, rng=rng, allow_toy_params=True)
    verifier = StateVerifier(key)

    entries = []
    prev = None
    for seq, (kind, ctx) in enumerate(ACTIONS):
        ident = agent_identity_from_request(
            agent_did=DID,
            capabilities={"role": "fixture", "kind": kind},
            previous_cert_digest=prev,
            task_context={"seq": seq, "kind": kind, **ctx},
            expires_in_days=30,
        )
        wire = verifier.issue_for_agent(ident, rng).to_wire_dict()
        digest = certificate_wire_digest(wire)
        entries.append({"wire": wire, "digest": digest})
        prev = digest

    out = REPO / "silent-verify-client" / "lib" / "passport" / "__fixtures__"
    out.mkdir(parents=True, exist_ok=True)
    path = out / "agent_chain.json"
    path.write_text(json.dumps({"did": DID, "entries": entries}, indent=1) + "\n")
    print(f"wrote {path.relative_to(REPO)} ({len(entries)} entries)")


if __name__ == "__main__":
    main()
