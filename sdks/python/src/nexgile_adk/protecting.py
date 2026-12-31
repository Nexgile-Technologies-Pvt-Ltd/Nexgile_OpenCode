"""What a step with a key of the area can say: in which way, how the bytes are written, and what a test encrypts before it begins.

The steps are ``w.encrypt``, ``w.decrypt``, ``w.sign`` and ``w.check_signature``. The key is a secret of the area, and the package only names it.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal, TypeAlias, TypedDict

from nexgile_adk._yaml import Json
from nexgile_adk.part import written

__all__ = ["Layout", "LockedPart", "LockingWay", "ProtectedThen", "SigningWay"]

LockingWay: TypeAlias = Literal["aes-256-gcm", "rsa-oaep-256", "openpgp"]
SigningWay: TypeAlias = Literal["hmac-sha256", "rsa-sha256", "rsa-pss-sha256", "ed25519", "openpgp"]
LockedPart: TypeAlias = Literal["nonce", "text", "tag"]

Layout = TypedDict("Layout", {"as": Literal["base64", "base64url", "hex", "jws"], "order": Sequence[LockedPart]}, total=False)
"""How a partner writes the bytes: ``{"as": "hex", "order": ["nonce", "tag", "text"]}``. ``jws`` is only for a signature, ``order`` only for ``aes-256-gcm``."""


@dataclass(frozen=True, slots=True)
class ProtectedThen:
    value: Mapping[str, Json]


def protected_then(
    at: str,
    do: Literal["encrypt", "sign"],
    way: LockingWay | SigningWay,
    key: str,
    of: str | None,
    fields: Sequence[str] | None,
    more_keys: Sequence[str] | None,
    sign_with: str | None,
    layout: Layout | None,
    bound_to: str | None,
) -> ProtectedThen:
    return ProtectedThen(
        written(
            at=at, do=do, of=of, way=way, key=key, more_keys=more_keys, sign_with=sign_with, fields=fields, layout=layout, bound_to=bound_to
        )
    )
