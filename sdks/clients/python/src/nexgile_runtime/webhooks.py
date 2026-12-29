"""Is a call from the Runtime? (docs/agents/programs.md, in the form of https://www.standardwebhooks.com)"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import re
import time
from collections.abc import Mapping, Sequence
from typing import Any, cast

from .errors import WrongSignature

_ID = re.compile(r"[A-Za-z0-9._:~+/=@-]{1,255}")


def _key(secret: str) -> bytes:
    key = base64.b64decode(secret.removeprefix("whsec_")) if secret.startswith("whsec_") else secret.encode()
    if len(key) < 24:
        raise ValueError("The secret of a webhook has at least 24 bytes.")
    return key


def check_webhook(body: bytes, headers: Mapping[str, str], secret: str | Sequence[str], *, now: float | None = None, oldest: float = 300) -> dict[str, Any]:
    """
    What the Runtime says with a call, when it is from the Runtime and not older than five minutes. Give the bytes as they came. `secret` can be
    two, while one takes the place of the other. The same call can come twice: keep its `webhook-id` for a day, and do nothing a second time.
    """
    given = {name.lower(): value for name, value in headers.items()}
    number, at = given.get("webhook-id", ""), given.get("webhook-timestamp", "")
    if not _ID.fullmatch(number) or not re.fullmatch(r"[0-9]{1,11}", at):
        raise WrongSignature("This call has no signature of the Runtime.")
    signed = f"{number}.{at}.".encode() + body
    wanted = [hmac.new(_key(one), signed, hashlib.sha256).digest() for one in ([secret] if isinstance(secret, str) else secret)]
    is_right = False
    for one in given.get("webhook-signature", "").split(" ")[:10]:
        try:
            found = base64.b64decode(one[3:], validate=True) if one.startswith("v1,") else b""
        except binascii.Error:
            continue
        for right in wanted:
            is_right |= hmac.compare_digest(found, right)
    if not is_right:
        raise WrongSignature("The signature of this call is not right.")
    if abs((time.time() if now is None else now) - int(at)) > oldest:
        raise WrongSignature("This call is too old, so it can be a copy that somebody sends again.")
    return cast("dict[str, Any]", json.loads(body))
