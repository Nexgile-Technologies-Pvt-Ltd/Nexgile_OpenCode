"""One own function of the company: its name, its version, what goes in and comes out, and the code."""

from __future__ import annotations

import inspect
import re
import threading
import time
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Any, Literal, TypeAlias

from nexgile_adk._yaml import Json
from nexgile_adk.data import Fields, shape_of
from nexgile_adk.worker._log import Logger

__all__ = ["Call", "CallOver", "FunctionFailure", "Run", "WorkerFunction", "function"]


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


@dataclass(frozen=True, slots=True)
class Call:
    """What a function gets beside its input. In a test of your own: ``Call(key="test")``."""

    key: str
    """The key against repeats: the same when this call comes a second time. An action hands it to the system that it changes."""
    secrets: Mapping[str, str] = field(default_factory=lambda: MappingProxyType({}), repr=False)
    """The secrets that the settings of the area give to this function, by name."""
    attempt: int = 1
    """1, and more when a worker before had this call and disappeared."""
    run: str = ""
    step: str = ""
    """The run and its step, for a system that wants to know where a call comes from."""
    system: str | None = None
    """In a test that has a business system of its own, the address of that system: the function works there, and nowhere else. ``None``
    otherwise, and then it takes its own address: ``ledger = call.system or os.environ["LEDGER_URL"]``."""
    log: Logger = field(default_factory=lambda: Logger({}), repr=False)
    """Writes lines that say to which run they belong. The secrets of this call are taken out of them."""
    over: threading.Event = field(default_factory=threading.Event, repr=False)
    """Is set when the time is over, the run was ended, or the worker stops. An ``async`` function is cancelled as well."""
    ends_at: float = field(default=float("inf"), repr=False)
    """When the time of the call is over, on the clock of ``time.monotonic()``."""

    @property
    def seconds_left(self) -> float:
        """The time that is left, for everything that takes a limit: ``requests.get(address, timeout=call.seconds_left)``. Never below 0.1."""
        return max(0.1, self.ends_at - time.monotonic())

    def check(self) -> None:
        """Raises ``CallOver`` when nobody waits for the result any longer: for a function that works through a long list."""
        if self.over.is_set():
            raise CallOver

    def sleep(self, seconds: float) -> None:
        """Waits, and raises ``CallOver`` as soon as nobody waits for the result any longer."""
        if self.over.wait(seconds):
            raise CallOver


Output: TypeAlias = Mapping[str, Any] | None
Run: TypeAlias = Callable[[dict[str, Any], Call], Output] | Callable[[dict[str, Any], Call], Awaitable[Output]]


@dataclass(frozen=True, slots=True)
class WorkerFunction:
    """What ``@function`` makes, for ``Worker``. In a test of your own: ``compute_tax.run({"amount": Decimal("1.00")}, Call(key="test"))``."""

    name: str
    version: str
    kind: Literal["read", "action"]
    input: Mapping[str, Json]
    output: Mapping[str, Json]
    run: Run = field(repr=False)
    is_async: bool = False


def one_line(what: str, value: object, example: str) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > 200 or "\n" in value or "\r" in value:
        raise ValueError(f"The {what} of a function is one line of 1 to 200 characters: {example}.")
    return value


def function(name: str, version: str, *, kind: Literal["read", "action"], input: Fields, output: Fields) -> Callable[[Run], WorkerFunction]:
    """An own function, for the steps of a workflow and for the reads and actions of the business map.

    ::

        @function("computeTax", "1.2", kind="read", input={"amount": data.decimal(), "country": data.text()}, output={"tax": data.decimal()})
        def compute_tax(input: dict[str, Any], call: Call) -> dict[str, Any]:
            return {"tax": (input["amount"] * rate_of(input["country"])).quantize(Decimal("0.01"))}

    ``name`` and ``version`` are what the package names. Give it another version when the input, the output or the meaning changes.
    ``kind="read"``: it reads or calculates, and may be done twice. ``kind="action"``: it changes something, and is never simply done again.

    The input is checked before the function begins, and an amount in it is a ``Decimal``. The output is checked before it leaves. A normal
    function gets a thread, so it may wait and calculate. An ``async`` function runs in one loop with the others, so it may never block it.
    """
    one_line("name", name, '"computeTax"')
    one_line("version", version, 'in quotes, "1.2"')
    if kind not in ("read", "action"):
        raise ValueError(f'{name}: say kind="read" when it changes nothing, or kind="action" when it changes something.')

    def described(run: Run) -> WorkerFunction:
        if not callable(run):
            raise ValueError(f"{name}: @function(...) stands above the function that does the work.")
        try:
            inspect.signature(run).bind({}, None)
        except TypeError:
            raise ValueError(
                f"{name}: the function takes its input and the call: def {getattr(run, '__name__', 'run')}(input, call)."
            ) from None
        except ValueError:
            pass  # one that is written in C, and says nothing about itself
        is_async = inspect.iscoroutinefunction(run) or inspect.iscoroutinefunction(getattr(run, "__call__", None))  # noqa: B004
        return WorkerFunction(name, version, kind, _object(name, "input", input), _object(name, "output", output), run, is_async)

    return described


def _object(name: str, what: str, fields: Fields) -> dict[str, Json]:
    shape = shape_of(fields)
    if shape["type"] != "object":
        raise ValueError(f'{name}: the {what} has fields: {what}={{"amount": data.decimal()}}.')
    return shape
