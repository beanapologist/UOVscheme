"""Cross-chain key-binding endorsement: DID subject + bound chain addresses."""

from __future__ import annotations

import re
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

from .state_hash import _sha256_digest_bytes, sha256_preimage_to_digest

ENDORSEMENT_SCHEMA = "silentverify.cross_chain_endorsement/v1"
_CHAIN_RE = re.compile(r"^[a-z][a-z0-9_-]{0,31}$")
_HEX64_RE = re.compile(r"^[0-9a-f]{64}$")


def _normalize_previous_cert_digest(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    d = str(value).strip()
    if not d:
        raise ValueError("previous_cert_digest must be non-empty when present")
    if len(d) > 128:
        raise ValueError("previous_cert_digest must be <= 128 characters")
    return d


def _normalize_key_fp(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    raw = str(value).strip()
    if not raw:
        raise ValueError("key_fp must be non-empty when present")
    if raw.lower().startswith("sha256:"):
        raw = raw[7:]
    if raw.lower().startswith("0x"):
        raw = raw[2:]
    fp = raw.lower()
    if not _HEX64_RE.match(fp):
        raise ValueError("key_fp must be a 64-character hex SHA-256 digest")
    return fp


def _normalize_bound_key(entry: Dict[str, Any]) -> Dict[str, str]:
    if not isinstance(entry, dict):
        raise ValueError("bound_keys entries must be JSON objects")
    extra = set(entry) - {"chain", "chain_id", "address", "key_fp"}
    if extra:
        raise ValueError(
            "bound_keys entries must not include "
            + ", ".join(sorted(extra))
            + " (address + optional key_fp only; no full pubkeys)"
        )
    chain = str(entry.get("chain") or "").strip().lower()
    if not _CHAIN_RE.match(chain):
        raise ValueError("bound_keys.chain must be a lowercase chain name")
    chain_id = str(entry.get("chain_id") or "").strip()
    if ":" not in chain_id or len(chain_id) < 3 or len(chain_id) > 256:
        raise ValueError("bound_keys.chain_id must be CAIP-2 (namespace:reference)")
    address = str(entry.get("address") or "").strip()
    if not address or len(address) > 256 or any(c.isspace() for c in address):
        raise ValueError("bound_keys.address must be a non-empty chain address")
    out: Dict[str, str] = {
        "chain": chain,
        "chain_id": chain_id,
        "address": address,
    }
    key_fp = _normalize_key_fp(entry.get("key_fp"))
    if key_fp is not None:
        out["key_fp"] = key_fp
    return out


def _sort_bound_keys(keys: List[Dict[str, str]]) -> List[Dict[str, str]]:
    return sorted(
        keys, key=lambda k: (k["chain_id"], k["address"], k.get("key_fp", ""))
    )


@dataclass(frozen=True)
class CrossChainEndorsement:
    """Claims bound into a multi-chain key-binding certificate."""

    subject_did: str
    bound_keys: Tuple[Dict[str, str], ...]
    previous_cert_digest: Optional[str] = None
    issued_at_unix: Optional[int] = None
    expires_at_unix: Optional[int] = None

    def to_canonical_dict(self) -> Dict[str, Any]:
        did = self.subject_did.strip()
        if not did:
            raise ValueError("subject.did must be non-empty")
        keys = _sort_bound_keys([dict(k) for k in self.bound_keys])
        if not keys:
            raise ValueError("bound_keys must contain at least one entry")
        seen = set()
        for k in keys:
            pair = (k["chain_id"], k["address"])
            if pair in seen:
                raise ValueError(
                    f"duplicate bound_keys entry for {k['chain_id']} {k['address']}"
                )
            seen.add(pair)
        out: Dict[str, Any] = {
            "kind": "CrossChainEndorsement",
            "schema": ENDORSEMENT_SCHEMA,
            "subject": {"did": did},
            "bound_keys": keys,
        }
        if self.previous_cert_digest is not None:
            out["previous_cert_digest"] = str(self.previous_cert_digest)
        if self.issued_at_unix is not None:
            out["issued_at_unix"] = int(self.issued_at_unix)
        if self.expires_at_unix is not None:
            out["expires_at_unix"] = int(self.expires_at_unix)
        return out


def endorsement_to_digest(q: int, o: int, claims: CrossChainEndorsement) -> List[int]:
    preimage = _sha256_digest_bytes(claims.to_canonical_dict())
    return sha256_preimage_to_digest(q, o, preimage)


def endorsement_from_request(
    *,
    subject_did: str,
    bound_keys: List[Dict[str, Any]],
    previous_cert_digest: Optional[str] = None,
    expires_in_days: int = 30,
) -> CrossChainEndorsement:
    """Build endorsement claims with issuance/expiry unix timestamps."""
    if expires_in_days < 1:
        raise ValueError("expires_in_days must be >= 1")
    if expires_in_days > 3650:
        raise ValueError("expires_in_days must be <= 3650")
    if not isinstance(bound_keys, list):
        raise ValueError("bound_keys must be a JSON array")
    normalized = [_normalize_bound_key(k) for k in bound_keys]
    now = int(time.time())
    return CrossChainEndorsement(
        subject_did=subject_did,
        bound_keys=tuple(_sort_bound_keys(normalized)),
        previous_cert_digest=_normalize_previous_cert_digest(previous_cert_digest),
        issued_at_unix=now,
        expires_at_unix=now + int(expires_in_days) * 86400,
    )
