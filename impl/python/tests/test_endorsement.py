"""Cross-chain endorsement claims (statecert.endorsement + StateVerifier)."""

from __future__ import annotations

import random

import pytest

from uov import RandomAdapter, keygen
from statecert import CrossChainEndorsement, StateVerifier, endorsement_from_request
from statecert.endorsement import ENDORSEMENT_SCHEMA, endorsement_to_digest


def _toy_key():
    return keygen(31, 4, 8, rng=RandomAdapter(random.Random(1)), allow_toy_params=True)


_SOL = {
    "chain": "solana",
    "chain_id": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
    "address": "11111111111111111111111111111111",
}
_NEAR = {
    "chain": "near",
    "chain_id": "near:mainnet",
    "address": "alice.near",
}


class TestEndorsementClaims:
    def test_from_request_sorts_and_normalizes(self):
        claims = endorsement_from_request(
            subject_did="did:erc8004:0xabc",
            bound_keys=[_NEAR, _SOL],
            previous_cert_digest="sha256:aa",
            expires_in_days=7,
        )
        d = claims.to_canonical_dict()
        assert d["kind"] == "CrossChainEndorsement"
        assert d["schema"] == ENDORSEMENT_SCHEMA
        assert d["subject"]["did"] == "did:erc8004:0xabc"
        assert [k["chain"] for k in d["bound_keys"]] == ["near", "solana"]
        assert d["previous_cert_digest"] == "sha256:aa"
        assert claims.issued_at_unix is not None
        assert claims.expires_at_unix == claims.issued_at_unix + 7 * 86400

    def test_digest_independent_of_input_order(self):
        a = CrossChainEndorsement(
            subject_did="did:erc8004:0x1",
            bound_keys=(_SOL, _NEAR),
            issued_at_unix=1_800_000_000,
            expires_at_unix=1_800_086_400,
        )
        b = CrossChainEndorsement(
            subject_did="did:erc8004:0x1",
            bound_keys=(_NEAR, _SOL),
            issued_at_unix=1_800_000_000,
            expires_at_unix=1_800_086_400,
        )
        assert endorsement_to_digest(31, 4, a) == endorsement_to_digest(31, 4, b)

    def test_rejects_full_pubkey_field(self):
        with pytest.raises(ValueError, match="full pubkeys"):
            endorsement_from_request(
                subject_did="did:erc8004:0x1",
                bound_keys=[{**_SOL, "public_key": "0xdead"}],
            )

    def test_rejects_duplicate_address(self):
        with pytest.raises(ValueError, match="duplicate"):
            CrossChainEndorsement(
                subject_did="did:erc8004:0x1",
                bound_keys=(_SOL, dict(_SOL)),
            ).to_canonical_dict()

    def test_rejects_non_caip2(self):
        with pytest.raises(ValueError, match="CAIP-2"):
            endorsement_from_request(
                subject_did="did:erc8004:0x1",
                bound_keys=[{"chain": "solana", "chain_id": "mainnet", "address": "x"}],
            )

    def test_key_fp_normalized(self):
        fp = "AA" * 32
        claims = endorsement_from_request(
            subject_did="did:erc8004:0x1",
            bound_keys=[{**_SOL, "key_fp": f"sha256:{fp}"}],
        )
        assert claims.bound_keys[0]["key_fp"] == fp.lower()

    def test_issue_roundtrip(self):
        k = _toy_key()
        v = StateVerifier(k)
        claims = endorsement_from_request(
            subject_did="did:erc8004:0x1",
            bound_keys=[_SOL, _NEAR],
            expires_in_days=30,
        )
        cert = v.issue_for_endorsement(claims, RandomAdapter(random.Random(2)))
        assert StateVerifier.verify_certificate(cert)
        meta = cert.to_wire_dict()["metadata"]
        assert meta["cert_type"] == "endorsement"
        assert meta["subject"]["did"] == "did:erc8004:0x1"
        assert len(meta["bound_keys"]) == 2
        assert "sigma" in cert.to_wire_dict()
        assert "uov_signature" not in cert.to_wire_dict()
