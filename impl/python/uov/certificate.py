"""Versioned state certificates: JSON wire format + issue / verify pipeline.

Schema ``silentverify.state_cert/v2`` carries a digest ``y``, signature ``sigma`` and the
**public map** ``P = F ∘ T`` as explicit quadratic polynomials (see :mod:`uov.public_map`).
Verification evaluates ``P(sigma) = y`` and needs nothing else.  Issuance requires a full
:class:`UOVKey`.

Schema ``v1`` embedded ``F`` and ``T``, which together are the signing key, so any holder of a
``v1`` certificate could forge new ones.  ``v1`` documents can still be parsed but never verify.
"""

from __future__ import annotations

import base64
import hashlib
import json
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from .message_hash import hash_message_to_digest
from .public_map import PublicMap
from .scheme import UOVKey


SCHEMA_V2 = "silentverify.state_cert/v2"
# Insecure: embeds the signing key. Parsed for diagnostics, never verified.
SCHEMA_V1 = "silentverify.state_cert/v1"
# Legacy identifiers (also schema v1 semantics, never verified).
SCHEMA_LEGACY_FIELDCERT = "fieldcert.state_cert/v1"
SCHEMA_LEGACY_EIGENVERSE = "eigenverse.state_cert/v1"


def public_key_wire(key: UOVKey) -> Dict[str, Any]:
    """Serializable public material: the composed public map only (no ``F``, ``T`` or ``T_inv``)."""
    return PublicMap.from_key(key).to_wire()


@dataclass
class StateCertificateV1:
    """In-memory certificate (schema v2; v1 parses but never verifies)."""

    q: int
    o: int
    v: int
    digest_y: List[int]
    sigma: List[int]
    public_key: Dict[str, Any]
    message_sha256_hex: Optional[str] = None
    schema_version: str = field(default=SCHEMA_V2, init=False)

    def to_wire_dict(self) -> Dict[str, Any]:
        out: Dict[str, Any] = {
            "schema_version": self.schema_version,
            "q": self.q,
            "o": self.o,
            "v": self.v,
            "digest_y": self.digest_y,
            "sigma": self.sigma,
            "public_key": self.public_key,
        }
        if self.message_sha256_hex is not None:
            out["message_sha256_hex"] = self.message_sha256_hex
        return out

    def to_json(self, *, indent: Optional[int] = 2) -> str:
        return json.dumps(self.to_wire_dict(), indent=indent)

    @staticmethod
    def from_wire_dict(d: Dict[str, Any]) -> "StateCertificateV1":
        sv = d.get("schema_version")
        if sv not in (
            SCHEMA_V2,
            SCHEMA_V1,
            SCHEMA_LEGACY_FIELDCERT,
            SCHEMA_LEGACY_EIGENVERSE,
        ):
            raise ValueError(f"unsupported schema_version: {sv!r}")
        cert = StateCertificateV1(
            q=int(d["q"]),
            o=int(d["o"]),
            v=int(d["v"]),
            digest_y=list(d["digest_y"]),
            sigma=list(d["sigma"]),
            public_key=dict(d["public_key"]),
            message_sha256_hex=d.get("message_sha256_hex"),
        )
        cert.schema_version = sv
        return cert

    @staticmethod
    def from_json(s: str) -> "StateCertificateV1":
        return StateCertificateV1.from_wire_dict(json.loads(s))


def issue_digest_certificate(
    key: UOVKey, digest_y: List[int], rng
) -> StateCertificateV1:
    """Sign a raw digest ``y`` (already in ``GF(q)^o``)."""
    sig = key.sign(digest_y, rng)
    if sig is None:
        raise RuntimeError("signing failed (singular linear systems); retry")
    return StateCertificateV1(
        q=key.q,
        o=key.o,
        v=key.v,
        digest_y=list(digest_y),
        sigma=sig,
        public_key=public_key_wire(key),
    )


def issue_message_certificate(key: UOVKey, message: bytes, rng) -> StateCertificateV1:
    """Hash-then-sign: ``digest_y = H(message)``, then issue."""
    digest_y = hash_message_to_digest(key.q, key.o, message)
    cert = issue_digest_certificate(key, digest_y, rng)
    cert.message_sha256_hex = hashlib.sha256(message).hexdigest()
    return cert


def verify_certificate(cert: StateCertificateV1) -> bool:
    """Return True iff ``P(sigma) = digest_y`` under the embedded public map (schema v2 only)."""
    if cert.schema_version != SCHEMA_V2:
        return False
    try:
        pm = PublicMap.from_wire(dict(cert.public_key))
    except (KeyError, ValueError, TypeError):
        return False
    if pm.q != cert.q or pm.o != cert.o or pm.v != cert.v:
        return False
    return pm.verify(list(cert.digest_y), list(cert.sigma))


def message_matches_certificate(cert: StateCertificateV1, message: bytes) -> bool:
    """If ``message_sha256_hex`` is present, check it matches ``message``."""
    if cert.message_sha256_hex is None:
        return False
    return cert.message_sha256_hex == hashlib.sha256(message).hexdigest()


def b64encode_canonical(obj: Dict[str, Any]) -> str:
    """URL-safe base64 (no newlines) of minified JSON — handy for on-chain blobs."""
    raw = json.dumps(obj, separators=(",", ":"), sort_keys=True).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def b64decode_canonical(token: str) -> Dict[str, Any]:
    pad = "=" * ((4 - len(token) % 4) % 4)
    raw = base64.urlsafe_b64decode(token + pad)
    return json.loads(raw.decode())


__all__ = [
    "SCHEMA_V2",
    "SCHEMA_V1",
    "SCHEMA_LEGACY_FIELDCERT",
    "SCHEMA_LEGACY_EIGENVERSE",
    "StateCertificateV1",
    "public_key_wire",
    "issue_digest_certificate",
    "issue_message_certificate",
    "verify_certificate",
    "message_matches_certificate",
    "b64encode_canonical",
    "b64decode_canonical",
]
