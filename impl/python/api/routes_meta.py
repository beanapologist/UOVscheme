"""Health, params, and chain catalog."""

from __future__ import annotations

from typing import Any, Dict

from fastapi import APIRouter, HTTPException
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
