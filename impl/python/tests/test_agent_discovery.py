"""Agent-facing surface: discovery document, llms.txt, stable operationIds, structured errors."""

from __future__ import annotations

import os
import sys

import pytest

pytest.importorskip("fastapi")
from fastapi.testclient import TestClient  # noqa: E402

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

os.environ.setdefault("SILENTVERIFY_UOV_PROFILE", "TOY")
os.environ.setdefault("SILENTVERIFY_API_KEYS", "free:saas-test-key")

from api.errors import error_envelope, validation_fields  # noqa: E402


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("SILENTVERIFY_USAGE_DB", str(tmp_path / "usage.db"))
    from api.app_common import load_verifier_instance
    from statecert.issuer import load_root_key, load_verifier

    load_root_key.cache_clear()
    load_verifier.cache_clear()
    load_verifier_instance.cache_clear()
    from api import auth

    auth.init_db()
    from api.app import app

    return TestClient(app)


class TestDiscovery:
    def test_well_known_matches_params_and_needs_no_key(self, client):
        r = client.get("/.well-known/silentverify.json")
        assert r.status_code == 200
        doc = r.json()
        assert doc["schema"] == "silentverify.discovery/v1"
        fp = client.get("/api/v1/params").json()["issuer"]["pubkey_fp"]
        assert doc["issuer"]["pubkey_fp"] == fp
        assert doc["issuer"]["key_url_template"].endswith("/api/v1/keys/{pubkey_fp}")
        assert doc["certificates"]["accepted_schemas"] == ["silentverify.state_cert/v2"]
        assert doc["certificates"]["verification"]["model"] == "client-recompute"
        assert "not a trust anchor" in doc["issuer"]["trust_note"]

    def test_well_known_key_url_serves_the_pinned_key(self, client):
        doc = client.get("/.well-known/silentverify.json").json()
        fp = doc["issuer"]["pubkey_fp"]
        r = client.get(f"/api/v1/keys/{fp}")
        assert r.status_code == 200
        assert r.json()["pubkey_fp"] == fp

    def test_public_url_override(self, client, monkeypatch):
        monkeypatch.setenv("SILENTVERIFY_API_PUBLIC_URL", "https://api.example.test/")
        doc = client.get("/.well-known/silentverify.json").json()
        assert doc["service"]["base_url"] == "https://api.example.test"
        assert doc["endpoints"]["issue_agent_certificate"]["url"].startswith(
            "https://api.example.test/api/v1/"
        )

    def test_web_app_url_is_not_used_as_the_api_origin(self, client, monkeypatch):
        monkeypatch.setenv("SILENTVERIFY_PUBLIC_URL", "http://localhost:3000")
        monkeypatch.delenv("SILENTVERIFY_API_PUBLIC_URL", raising=False)
        doc = client.get("/.well-known/silentverify.json").json()
        assert doc["service"]["base_url"] == "http://testserver"

    def test_forwarded_headers_describe_the_public_origin(self, client, monkeypatch):
        monkeypatch.delenv("SILENTVERIFY_API_PUBLIC_URL", raising=False)
        doc = client.get(
            "/.well-known/silentverify.json",
            headers={
                "x-forwarded-proto": "https",
                "x-forwarded-host": "api.example.test",
            },
        ).json()
        assert doc["service"]["base_url"] == "https://api.example.test"
        assert (
            doc["issuer"]["key_url_template"]
            == "https://api.example.test/api/v1/keys/{pubkey_fp}"
        )

    def test_discovered_operation_ids_exist_in_openapi(self, client):
        doc = client.get("/.well-known/silentverify.json").json()
        spec = client.get("/openapi.json").json()
        ids = {
            op["operationId"]
            for methods in spec["paths"].values()
            for op in methods.values()
            if isinstance(op, dict)
        }
        for name, ep in doc["endpoints"].items():
            assert ep["operation_id"] in ids, name

    def test_operation_ids_are_unique_and_stable(self, client):
        spec = client.get("/openapi.json").json()
        ids = [
            op["operationId"]
            for methods in spec["paths"].values()
            for op in methods.values()
            if isinstance(op, dict)
        ]
        assert len(ids) == len(set(ids))
        assert "certs_agent_issue_post" in ids
        assert "keys_pubkey_fp_get" in ids

    def test_llms_txt(self, client, monkeypatch):
        monkeypatch.setenv("SILENTVERIFY_API_PUBLIC_URL", "https://api.example.test")
        r = client.get("/llms.txt")
        assert r.status_code == 200
        assert r.headers["content-type"].startswith("text/plain")
        assert "https://api.example.test/.well-known/silentverify.json" in r.text
        assert "/api/v1/keys/{pubkey_fp}" in r.text
        assert "{base}" not in r.text


class TestStructuredErrors:
    def test_missing_api_key(self, client):
        r = client.post(
            "/api/v1/certs/agent/issue",
            json={"agent_did": "did:example:a", "capabilities": {}},
        )
        assert r.status_code == 401
        body = r.json()
        assert body["error"]["code"] == "missing_api_key"
        assert body["error"]["retryable"] is False
        assert body["error"]["status"] == 401
        assert body["detail"]["error"] == "missing_api_key"

    def test_not_found_has_code_and_keeps_detail(self, client):
        r = client.get("/api/v1/keys/" + "0" * 64)
        assert r.status_code == 404
        body = r.json()
        assert body["detail"] == "unknown public key fingerprint"
        assert body["error"]["code"] == "not_found"
        assert body["error"]["retryable"] is False

    def test_unknown_route(self, client):
        r = client.get("/api/v1/nope")
        assert r.status_code == 404
        assert r.json()["error"]["code"] == "not_found"

    def test_validation_lists_fields(self, client):
        r = client.post(
            "/api/v1/certs/agent/issue",
            json={"agent_did": "did:example:a", "capabilities": "not-an-object"},
            headers={"X-API-Key": "saas-test-key"},
        )
        assert r.status_code == 422
        body = r.json()
        assert body["error"]["code"] == "validation_failed"
        assert body["error"]["retryable"] is False
        assert any(f["field"] == "capabilities" for f in body["error"]["fields"])
        assert "errors" in body["detail"]


class TestErrorEnvelope:
    def test_retryable_statuses(self):
        for status in (429, 502, 503, 504):
            assert error_envelope(status, "x")["retryable"] is True
        for status in (400, 401, 403, 404, 409, 422):
            assert error_envelope(status, "x")["retryable"] is False

    def test_quota_is_not_retryable_but_rate_limit_is(self):
        quota = error_envelope(
            429, {"error": "quota_exceeded", "message": "Monthly limit"}
        )
        assert quota["code"] == "quota_exceeded"
        assert quota["retryable"] is False
        assert quota["hint"]
        limited = error_envelope(429, "slow down", code="rate_limited", retry_after=60)
        assert limited["code"] == "rate_limited"
        assert limited["retryable"] is True
        assert limited["retry_after_seconds"] == 60

    def test_string_detail_gets_hint_when_known(self):
        env = error_envelope(400, "cert_type mismatch")
        assert env["code"] == "invalid_request"
        assert "verify route" in env["hint"]

    def test_validation_fields_strip_location_prefix(self):
        fields = validation_fields(
            [{"loc": ("body", "agent_did"), "msg": "Field required", "type": "missing"}]
        )
        assert fields == [
            {"field": "agent_did", "message": "Field required", "type": "missing"}
        ]
