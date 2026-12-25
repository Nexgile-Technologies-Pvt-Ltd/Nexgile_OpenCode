"""What a worker and its functions write: one JSON object in each line, as programs that collect logs like it."""

from __future__ import annotations

import json
import re
import sys
import threading
import traceback
from collections.abc import Callable, Iterable, Mapping
from datetime import UTC, datetime
from typing import TypeAlias
from urllib.parse import quote, quote_plus

__all__ = ["Hide", "Logger", "WriteLine", "hiding", "json_text"]

WriteLine: TypeAlias = Callable[[str], None]
"""Takes a finished line. It is called by several threads."""
Hide: TypeAlias = Callable[[str], str]

# a text that is shorter is no secret, and taking it out would make a line unreadable
_SHORTEST_SECRET = 4
_writing = threading.Lock()


def json_text(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def hiding(secrets: Iterable[str]) -> Hide:
    """Takes the secrets out of a text, also as they stand in JSON, in an address and in ``repr``."""
    forms: set[str] = set()
    for secret in secrets:
        if len(secret) < _SHORTEST_SECRET:
            continue
        safe = secret.encode("utf-8", "replace").decode()
        # a text in a line of the log can be JSON or the `repr` of something itself
        for form in (secret, repr(secret)[1:-1], json.dumps(secret)[1:-1], json.dumps(secret, ensure_ascii=False)[1:-1]):
            forms |= {form, json.dumps(form, ensure_ascii=False)[1:-1]}
        forms |= {quote(safe, safe=""), quote(safe, safe="!*'()"), quote_plus(safe)}
    # the longest first: one secret can be the beginning of another
    found = re.compile("|".join(map(re.escape, sorted(forms, key=len, reverse=True)))) if forms else None
    return lambda text: text if found is None else found.sub("[hidden]", text)


def _to_output(line: str) -> None:
    out = sys.stdout
    if out is None:  # a program without a window on Windows
        return
    if (out.encoding or "").lower().replace("-", "") != "utf8":
        # the console of Windows may not know a letter. In JSON, each of them can be written with a number
        line = re.sub(r"[^\x00-\x7f]", lambda letter: json.dumps(letter[0])[1:-1], line)
    with _writing:
        out.write(f"{line}\n")
        out.flush()


def _plain(value: object) -> object:
    if isinstance(value, BaseException):
        return {"name": type(value).__name__, "message": str(value), "stack": "".join(traceback.format_exception(value))}
    if isinstance(value, set | frozenset):
        return sorted(map(str, value))
    return str(value)


class Logger:
    """``call.log.info("Asked the tariff", tariff=7)`` writes one line that says to which run it belongs, without the secrets of the call."""

    def __init__(self, about: Mapping[str, object], *, write: WriteLine | None = None, hide: Hide = lambda text: text) -> None:
        self._about = dict(about)
        self._write = write or _to_output
        self._hide = hide

    def info(self, message: str, /, **details: object) -> None:
        self._say("info", message, details)

    def warning(self, message: str, /, **details: object) -> None:
        self._say("warn", message, details)

    def error(self, message: str, /, **details: object) -> None:
        self._say("error", message, details)

    def _say(self, level: str, message: str, details: Mapping[str, object]) -> None:
        # a line of a log never ends a function
        try:
            time = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            line = {"time": time, "level": level, "message": str(message), **self._about}
            try:
                text = json.dumps({**line, **details}, ensure_ascii=False, separators=(",", ":"), allow_nan=False, default=_plain)
            except Exception:  # a circle in it, or a value without a text
                text = json_text({**line, "details": "cannot be written"})
            self._write(self._hide(text))
        except Exception:
            pass
