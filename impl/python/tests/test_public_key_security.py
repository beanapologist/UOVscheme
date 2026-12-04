"""The public key must not contain signing material, and v1 certificates must never verify.

Schema v1 embedded the central map ``F`` and the matrix ``T``. Together they are the secret key:
``uovkey_from_public_wire`` rebuilt a full signing key from a certificate, so anyone could forge.
"""

import os
import random
import sys
import warnings

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from uov import RandomAdapter, keygen
from uov import certificate as cert_mod
from uov.certificate import (
    SCHEMA_V1,
    StateCertificateV1,
    issue_message_certificate,
    public_key_wire,
    verify_certificate,
)
from uov.public_map import PUBLIC_MAP_FORMAT, PublicMap, quad_index


def make_key(seed=1, q=31, o=4, v=8):
    rng = RandomAdapter(random.Random(seed))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        return keygen(q, o, v, rng=rng, allow_toy_params=True), rng


def test_wire_contains_only_the_public_map():
    key, _ = make_key()
    wire = public_key_wire(key)
    assert set(wire) == {"format", "q", "o", "v", "polys"}
    assert wire["format"] == PUBLIC_MAP_FORMAT
    assert all(set(p) == {"quad", "lin", "const"} for p in wire["polys"])
    text = str(wire)
    assert "central_map" not in text and "T_inv" not in text


def test_old_key_reconstruction_helper_is_gone():
    assert not hasattr(cert_mod, "uovkey_from_public_wire")


def test_certificate_wire_has_no_trapdoor_fields():
    key, rng = make_key()
    wire = issue_message_certificate(key, b"m", rng).to_wire_dict()
    assert wire["schema_version"] == "silentverify.state_cert/v2"
    assert "central_map" not in wire["public_key"] and "T" not in wire["public_key"]


def test_v1_certificate_with_embedded_signing_key_is_rejected():
    """A genuine v1-shaped document (embeds F and T) must no longer verify."""
    key, rng = make_key()
    cert = issue_message_certificate(key, b"m", rng)
    legacy_pk = {
        "q": key.q,
        "o": key.o,
        "v": key.v,
        "central_map": {
            "comps": [
                {"A": c.A, "B": c.B, "c": c.c, "d": c.d, "e": c.e} for c in key.F.comps
            ]
        },
        "T": key.T,
    }
    legacy = cert.to_wire_dict()
    legacy["schema_version"] = SCHEMA_V1
    legacy["public_key"] = legacy_pk
    parsed = StateCertificateV1.from_wire_dict(legacy)
    assert not verify_certificate(parsed)


def test_v2_label_cannot_smuggle_a_v1_key():
    key, rng = make_key()
    wire = issue_message_certificate(key, b"m", rng).to_wire_dict()
    wire["public_key"] = {
        "q": key.q,
        "o": key.o,
        "v": key.v,
        "T": key.T,
        "central_map": {"comps": []},
    }
    assert not verify_certificate(StateCertificateV1.from_wire_dict(wire))


def test_signature_for_one_digest_does_not_verify_another():
    key, rng = make_key()
    cert = issue_message_certificate(key, b"a", rng)
    other = issue_message_certificate(key, b"b", rng)
    assert other.digest_y != cert.digest_y
    cert.digest_y = other.digest_y
    assert not verify_certificate(cert)


def test_random_signatures_do_not_verify():
    key, rng = make_key()
    cert = issue_message_certificate(key, b"a", rng)
    ok = 0
    for _ in range(300):
        cert.sigma = [rng.randbelow(key.q) for _ in range(key.o + key.v)]
        ok += verify_certificate(cert)
    assert ok == 0


@pytest.mark.parametrize(
    "mutate",
    [
        lambda w: w.update(format="other"),
        lambda w: w.update(q=32),
        lambda w: w.update(o=3),
        lambda w: w["polys"].pop(),
        lambda w: w["polys"][0]["quad"].pop(),
        lambda w: w["polys"][0]["lin"].append(0),
        lambda w: w["polys"][0].update(const=-1),
        lambda w: w["polys"][0]["lin"].__setitem__(0, 10**9),
        lambda w: w["polys"][0]["lin"].__setitem__(0, 1.5),
        lambda w: w["polys"][0]["lin"].__setitem__(0, True),
    ],
)
def test_malformed_public_map_is_rejected(mutate):
    key, _ = make_key()
    wire = public_key_wire(key)
    mutate(wire)
    with pytest.raises(ValueError):
        PublicMap.from_wire(wire)


def test_oversized_parameters_are_rejected():
    key, _ = make_key()
    wire = public_key_wire(key)
    wire["o"], wire["v"] = 10_000, 10_000
    with pytest.raises(ValueError):
        PublicMap.from_wire(wire)


def test_quad_index_covers_upper_triangle_exactly_once():
    n = 7
    seen = [quad_index(n, i, j) for i in range(n) for j in range(i, n)]
    assert sorted(seen) == list(range(n * (n + 1) // 2))
