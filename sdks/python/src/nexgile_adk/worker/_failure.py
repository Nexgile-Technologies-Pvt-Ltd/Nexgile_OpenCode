"""What ends a function before it gives something."""

from __future__ import annotations

import re

__all__ = ["CallOver", "FunctionFailure"]


class CallOver(BaseException):
    """The time of a call is over, its run was ended, or the worker stops: nobody waits for the result any longer.

    Like ``asyncio.CancelledError`` it is no ``Exception``, so that ``except Exception`` in a loop does not swallow it.
    """


class FunctionFailure(Exception):
    """A failure with more to say than a plain exception.

    ::

        raise FunctionFailure("There is no such account.", code="no_such_account", again=False, nothing_happened=True)

    ``code``: a short word for programs. ``again=False``: the same call will never go well, so nobody has to try again.
    ``nothing_happened=True``: only for an action, when it is certain that nothing was changed. Without it, the Runtime has to find out.
    """

    def __init__(self, message: str, *, code: str = "failed", again: bool = True, nothing_happened: bool = False) -> None:
        super().__init__(message)
        if not isinstance(code, str) or not re.fullmatch(r"[a-z][a-z0-9_]{0,59}", code):
            raise ValueError(f'The code of a failure is a short word of small letters, digits and "_", not {str(code)[:80]!r}.')
        self.code = code
        self.again = again
        self.nothing_happened = nothing_happened
