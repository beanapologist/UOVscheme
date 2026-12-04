"""Public verification map for UOV: the composed polynomials ``P = F ∘ T`` only.

A UOV public key must expose ``P(σ) = F(T·σ)`` as ``o`` explicit quadratic polynomials in the
``n = o + v`` signature variables, **never** the central map ``F`` or the change-of-variables
matrix ``T``.  ``F`` and ``T`` together are the trapdoor: anyone holding them can sign.  This module
is the only thing a verifier needs, and it cannot be turned back into a signing key by the
reconstruction shortcut that the schema-v1 wire format allowed.

Wire format (``format = "uov-public-map/v1"``)::

    {"format": "uov-public-map/v1", "q": Q, "o": O, "v": V,
     "polys": [{"quad": [...], "lin": [...], "const": C}, ...]}

* ``quad`` holds the upper-triangular coefficients ``a[i][j]`` for ``i <= j`` in row-major order
  (length ``n(n+1)/2``), meaning the term ``a[i][j] * σ_i * σ_j``.
* ``lin`` holds ``n`` linear coefficients; ``const`` is the constant term.
* Every number is an integer in ``[0, q)``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List

from .message_hash import hash_message_to_digest
from .params import is_prime
from .scheme import UOVKey


PUBLIC_MAP_FORMAT = "uov-public-map/v1"

# Bounds keep verification cost predictable for untrusted input and keep every intermediate product
# well inside IEEE-754 safe integers, so the TypeScript verifier can use plain numbers.
MAX_Q = 1 << 20
MAX_O = 128
MAX_N = 512


def quad_index(n: int, i: int, j: int) -> int:
    """Index of the ``(i, j)`` coefficient (``i <= j``) in the flat upper-triangular list."""
    return i * n - i * (i - 1) // 2 + (j - i)


@dataclass(frozen=True)
class PublicPoly:
    quad: List[int]
    lin: List[int]
    const: int


@dataclass(frozen=True)
class PublicMap:
    q: int
    o: int
    v: int
    polys: List[PublicPoly]

    @property
    def n(self) -> int:
        return self.o + self.v

    def eval(self, sigma: List[int]) -> List[int]:
        n, q = self.n, self.q
        out: List[int] = []
        for p in self.polys:
            acc = p.const
            for i in range(n):
                si = sigma[i]
                acc += p.lin[i] * si
                if si:
                    base = quad_index(n, i, i)
                    row = 0
                    for j in range(i, n):
                        row += p.quad[base + (j - i)] * sigma[j]
                    acc += si * (row % q)
            out.append(acc % q)
        return out

    def verify(self, y: List[int], sigma: List[int]) -> bool:
        if len(y) != self.o or len(sigma) != self.n:
            return False
        if any(not 0 <= x < self.q for x in y) or any(
            not 0 <= x < self.q for x in sigma
        ):
            return False
        return self.eval(sigma) == list(y)

    def verify_message(self, message: bytes, sigma: List[int]) -> bool:
        return self.verify(hash_message_to_digest(self.q, self.o, message), sigma)

    def to_wire(self) -> Dict[str, Any]:
        return {
            "format": PUBLIC_MAP_FORMAT,
            "q": self.q,
            "o": self.o,
            "v": self.v,
            "polys": [
                {"quad": p.quad, "lin": p.lin, "const": p.const} for p in self.polys
            ],
        }

    @staticmethod
    def from_wire(d: Dict[str, Any]) -> "PublicMap":
        """Parse and strictly validate untrusted input. Raises ``ValueError`` on any defect."""
        if not isinstance(d, dict) or d.get("format") != PUBLIC_MAP_FORMAT:
            raise ValueError("unsupported public key format")
        q, o, v = _int(d.get("q")), _int(d.get("o")), _int(d.get("v"))
        if not (2 < q <= MAX_Q) or not is_prime(q):
            raise ValueError("q must be a prime in (2, 2^20]")
        if not (1 <= o <= MAX_O) or v < 1 or o + v > MAX_N:
            raise ValueError("o/v out of range")
        n = o + v
        polys_raw = d.get("polys")
        if not isinstance(polys_raw, list) or len(polys_raw) != o:
            raise ValueError("expected exactly o polynomials")
        polys: List[PublicPoly] = []
        for raw in polys_raw:
            if not isinstance(raw, dict):
                raise ValueError("malformed polynomial")
            quad = _vec(raw.get("quad"), n * (n + 1) // 2, q)
            lin = _vec(raw.get("lin"), n, q)
            const = _int(raw.get("const"))
            if not 0 <= const < q:
                raise ValueError("constant out of range")
            polys.append(PublicPoly(quad, lin, const))
        return PublicMap(q, o, v, polys)

    @staticmethod
    def from_key(key: UOVKey) -> "PublicMap":
        """Expand ``P = F ∘ T`` into explicit coefficients (issuer side, needs ``F`` and ``T``)."""
        q, o, v, n = key.q, key.o, key.v, key.o + key.v
        T = key.T
        polys: List[PublicPoly] = []
        for comp in key.F.comps:
            # Quadratic form of F_k over x = (oil, vin): oil·A·vin + vin·B·vin.
            Q = [[0] * n for _ in range(n)]
            for i in range(o):
                for j in range(v):
                    Q[i][o + j] = comp.A[i][j] % q
            for i in range(v):
                for j in range(v):
                    Q[o + i][o + j] = comp.B[i][j] % q
            L = [x % q for x in comp.c] + [x % q for x in comp.d]
            # σ ↦ x = T·σ gives M = Tᵀ Q T and linear part Tᵀ L.
            QT = [
                [sum(Q[a][k] * T[k][b] for k in range(n)) % q for b in range(n)]
                for a in range(n)
            ]
            M = [
                [sum(T[k][a] * QT[k][b] for k in range(n)) % q for b in range(n)]
                for a in range(n)
            ]
            lin = [sum(L[k] * T[k][j] for k in range(n)) % q for j in range(n)]
            quad = [0] * (n * (n + 1) // 2)
            for i in range(n):
                for j in range(i, n):
                    quad[quad_index(n, i, j)] = (
                        M[i][j] + (M[j][i] if j != i else 0)
                    ) % q
            polys.append(PublicPoly(quad, lin, comp.e % q))
        return PublicMap(q, o, v, polys)


def _int(x: Any) -> int:
    if isinstance(x, bool) or not isinstance(x, int):
        raise ValueError("expected integer")
    return x


def _vec(x: Any, length: int, q: int) -> List[int]:
    if not isinstance(x, list) or len(x) != length:
        raise ValueError("wrong vector length")
    out = [_int(e) for e in x]
    if any(not 0 <= e < q for e in out):
        raise ValueError("coefficient out of range")
    return out
