"""Health, params, and chain catalog."""

from __future__ import annotations

import os
from typing import Any, Dict

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import PlainTextResponse
from statecert import StateVerifier
from uov.certificate import public_key_wire

from .app_common import chain_catalog, load_verifier_instance, params_payload
from .models import ChainCatalogResponse

router = APIRouter(tags=["Getting started"])


@router.get("/api/v1/health")
async def health() -> Dict[str, Any]:
    return {
        "ok": True,
        "service": "silentverify",
        "version": "1.1.0",
        "docs": "/docs",
        "chains": "/api/v1/chains",
    }


@router.get("/api/v1/chains", response_model=ChainCatalogResponse)
async def list_chains() -> ChainCatalogResponse:
    return ChainCatalogResponse(chains=chain_catalog())


@router.get("/api/v1/params")
async def params() -> Dict[str, Any]:
    return params_payload()


@router.get("/api/v1/keys/{pubkey_fp}")
async def public_key_by_fingerprint(pubkey_fp: str) -> Dict[str, Any]:
    """Serve the public map whose fingerprint is ``pubkey_fp``.

    The response is untrusted transport: a verifier accepts it only if ``sha256(canonical(public_key))``
    equals the fingerprint it already trusts. Only the currently loaded issuer key is served.
    """
    key = load_verifier_instance().key
    fp = StateVerifier.public_key_fingerprint(key)
    if pubkey_fp.lower() != fp:
        raise HTTPException(status_code=404, detail="unknown public key fingerprint")
    return {"pubkey_fp": fp, "public_key": public_key_wire(key)}


DISCOVERY_SCHEMA = "silentverify.discovery/v1"
ACCEPTED_CERT_SCHEMAS = ["silentverify.state_cert/v2"]
PUBLIC_MAP_FORMAT = "uov-public-map/v1"


def _base_url(request: Request) -> str:
    """Public origin of this API.

    ``SILENTVERIFY_PUBLIC_URL`` is the web app's URL (Stripe return links), not this API's, so the
    override is ``SILENTVERIFY_API_PUBLIC_URL``. Behind a proxy the forwarded headers describe the
    origin the caller used.
    """
    configured = os.environ.get("SILENTVERIFY_API_PUBLIC_URL", "").strip()
    if configured:
        return configured.rstrip("/")
    scheme = request.headers.get("x-forwarded-proto", request.url.scheme).split(",")[0].strip()
    host = request.headers.get("x-forwarded-host", request.headers.get("host", request.url.netloc))
    return f"{scheme}://{host.split(',')[0].strip()}".rstrip("/")


def discovery_document(base_url: str) -> Dict[str, Any]:
    """Machine-readable description of this deployment for agents and tooling."""
    key = load_verifier_instance().key
    fp = StateVerifier.public_key_fingerprint(key)
    return {
        "schema": DISCOVERY_SCHEMA,
        "service": {
            "name": "silentverify",
            "version": "1.1.0",
            "base_url": base_url,
            "openapi": f"{base_url}/openapi.json",
            "docs": f"{base_url}/docs",
            "llms_txt": f"{base_url}/llms.txt",
        },
        "issuer": {
            "pubkey_fp": fp,
            "q": key.q,
            "o": key.o,
            "v": key.v,
            "key_url_template": f"{base_url}/api/v1/keys/{{pubkey_fp}}",
            "trust_note": (
                "This fingerprint is served by the same host as the certificates, so it is a convenience, "
                "not a trust anchor. Pin the fingerprint you trust through a channel you control and "
                "recompute locally; a key from any source is accepted only if it hashes to that pin."
            ),
        },
        "certificates": {
            "accepted_schemas": ACCEPTED_CERT_SCHEMAS,
            "public_map_format": PUBLIC_MAP_FORMAT,
            "verification": {
                "model": "client-recompute",
                "steps": [
                    "sha256(canonical_json(public_key)) equals the pinned issuer fingerprint",
                    "digest_y is recomputed from metadata (claims binding)",
                    "P(sigma) equals digest_y over GF(q)",
                    "expires_at_unix is in the future",
                    "for trails: previous_cert_digest links each entry to the one before it",
                ],
                "server_verify_is_convenience": True,
            },
        },
        "auth": {
            "type": "apiKey",
            "header": "X-API-Key",
            "free_key": f"{base_url}/api/v1/billing/free-key",
            "required_for": "issuance only; verification needs no key",
        },
        "endpoints": {
            "issue_agent_certificate": {
                "method": "POST",
                "url": f"{base_url}/api/v1/certs/agent/issue",
                "operation_id": "certs_agent_issue_post",
                "auth": True,
            },
            "verify_certificate": {
                "method": "POST",
                "url": f"{base_url}/api/v1/certs/verify",
                "operation_id": "certs_verify_post",
                "auth": False,
                "note": "Convenience only. Prefer local recomputation.",
            },
            "public_key_by_fingerprint": {
                "method": "GET",
                "url": f"{base_url}/api/v1/keys/{{pubkey_fp}}",
                "operation_id": "keys_pubkey_fp_get",
                "auth": False,
            },
            "params": {"method": "GET", "url": f"{base_url}/api/v1/params", "operation_id": "params_get"},
            "health": {"method": "GET", "url": f"{base_url}/api/v1/health", "operation_id": "health_get"},
        },
        "errors": {
            "format": "Every error body has `detail` (as before) and `error`: {code, message, status, retryable, hint?}.",
            "retry": "Retry only when error.retryable is true; honor the Retry-After header on 429.",
            "validation": "422 responses add error.fields: [{field, message, type}].",
        },
    }


@router.get(
    "/.well-known/silentverify.json",
    summary="Discovery document for agents",
    tags=["Getting started"],
)
async def well_known(request: Request) -> Dict[str, Any]:
    return discovery_document(_base_url(request))


LLMS_TXT = """# SilentVerify

> Post-quantum (UOV) certificates for agent identity and accountability. Certificates are verified by
> recomputation in the client; the server is never asked whether a certificate is valid.

## Start here
- [Discovery document]({base}/.well-known/silentverify.json): issuer fingerprint, schemas, endpoints, error format
- [OpenAPI]({base}/openapi.json): stable operationIds such as certs_agent_issue_post
- [Interactive docs]({base}/docs)

## How to verify a certificate
1. Obtain the issuer fingerprint you trust through a channel you control (not from the certificate).
2. Recompute locally: key hashes to the pin, digest_y matches metadata, P(sigma) equals digest_y, not expired.
3. A public key can be fetched from {base}/api/v1/keys/{{pubkey_fp}}; accept it only if it hashes to the pin.
The CLI and MCP server in packages/agent do exactly this.

## How to get a certificate
- Free key: POST {base}/api/v1/billing/free-key, then send it as the X-API-Key header.
- Issue: POST {base}/api/v1/certs/agent/issue with agent_did, capabilities and expires_in_days.

## Errors
Every error body has `error`: {{code, message, status, retryable, hint}}. Retry only when retryable is true and
honor the Retry-After header on 429.
"""


@router.get("/llms.txt", include_in_schema=False, response_class=PlainTextResponse)
async def llms_txt(request: Request) -> PlainTextResponse:
    return PlainTextResponse(LLMS_TXT.format(base=_base_url(request)))
