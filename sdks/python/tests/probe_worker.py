"""The worker that the shared tests look at (packages/adk/src/worker/__tests__/worker-tests.ts), the same as probe.ts beside them.

``NEXGILE_RUNTIME`` and ``NEXGILE_ACCESS_KEY`` say where, ``PROBE_CLOCK=wrong`` makes its clock wrong by years, and ``PROBE_FUNCTIONS=async``
makes its functions ``async``. ``PROBE_OWN_LOOP=1`` runs them in a loop of this program.
"""

from __future__ import annotations

import asyncio
import contextlib
import datetime
import os
import re
import time
from collections.abc import Awaitable, Callable
from typing import Any, Literal

if os.environ.get("PROBE_CLOCK") == "wrong":
    WRONG_BY = datetime.timedelta(days=3 * 365)
    right_time, right_now = time.time, datetime.datetime.now

    class WrongDatetime(datetime.datetime):
        @classmethod
        def now(cls, tz: Any = None) -> Any:
            return right_now(tz) + WRONG_BY

    time.time = lambda: right_time() + WRONG_BY.total_seconds()
    datetime.datetime = WrongDatetime  # type: ignore[misc]

from nexgile_adk import data
from nexgile_adk.worker import Call, CallOver, FunctionFailure, Worker, WorkerFunction, function

Input = dict[str, Any]
Run = Callable[[Input, Call], Any]
IS_ASYNC = os.environ.get("PROBE_FUNCTIONS") == "async"
functions: list[WorkerFunction] = []


def note(line: str) -> None:
    """Everything that somebody can see from outside: which of them ran, and how it ended."""
    if os.environ.get("PROBE_FILE"):
        with open(os.environ["PROBE_FILE"], "a", encoding="utf-8") as file:
            file.write(f"{line}\n")


def offered(
    name: str, input: dict[str, data.Shape], output: dict[str, data.Shape], *, version: str = "1", kind: Literal["read", "action"] = "read"
) -> Callable[[Run], Run]:
    """The function, as it is or as an ``async`` one."""

    def offer(run: Run) -> Run:
        async def later(input: Input, call: Call) -> Any:
            result = run(input, call)
            return await result if isinstance(result, Awaitable) else result

        functions.append(function(name, version, kind=kind, input=input, output=output)(later if IS_ASYNC else run))
        return run

    return offer


SECONDS = {"seconds": data.integer()}


@offered("add", {"a": data.integer(), "b": data.integer()}, {"sum": data.integer()})
def add(input: Input, call: Call) -> Input:
    return {"sum": input["a"] + input["b"]}


# the same name with a version that takes more
@offered("add", {"a": data.integer(), "b": data.integer(), "c": data.integer(optional=True)}, {"sum": data.integer()}, version="2")
def add_more(input: Input, call: Call) -> Input:
    return {"sum": input["a"] + input["b"] + input.get("c", 0)}


@offered("echo", {"text": data.text(), "amount": data.decimal()}, {"text": data.text(), "amount": data.decimal()})
def echo(input: Input, call: Call) -> Input:
    return input


@offered(
    "about",
    {},
    {"key": data.text(), "attempt": data.integer(), "run": data.text(), "step": data.text(), "system": data.text(nullable=True)},
)
def about(input: Input, call: Call) -> Input:
    return {"key": call.key, "attempt": call.attempt, "run": call.run, "step": call.step, "system": call.system}


# names the secrets that it sees, and writes them into its log and into an error, as a careless function does
@offered("careless", {"fails": data.boolean()}, {"names": data.text()})
def careless(input: Input, call: Call) -> Input:
    call.log.info(f"the secrets are {' '.join(call.secrets.values())}", secrets=dict(call.secrets), all=repr(call.secrets))
    if input["fails"]:
        raise RuntimeError(f"The library refused {next(iter(call.secrets.values()))}")
    return {"names": " ".join(sorted(call.secrets))}


@offered("fails", {"how": data.text()}, {})
def fails(input: Input, call: Call) -> None:
    match input["how"]:
        case "text":
            raise SystemExit("only a text")
        case "nothing":
            raise ValueError
        case "long":
            raise RuntimeError("ä" * 5_000)
    raise RuntimeError("The table is gone")


@offered("refuses", {"knows": data.boolean()}, {}, kind="action")
def refuses(input: Input, call: Call) -> None:
    if input["knows"]:
        raise FunctionFailure("There is no such account.", code="no_such_account", again=False, nothing_happened=True)
    raise RuntimeError("The line was cut")


@offered("wrong", {}, {"sum": data.integer()})
def wrong(input: Input, call: Call) -> Input:
    return {"sum": "three"}


@offered("large", {"bytes": data.integer()}, {"text": data.text()})
def large(input: Input, call: Call) -> Input:
    return {"text": "x" * input["bytes"]}


# opens the file that it gets, or the one that `also` says, and gives it back under another name
@offered(
    "copies",
    {"letter": data.file(), "also": data.text(optional=True), "as": data.text(optional=True)},
    {"copy": data.file(), "name": data.text(), "type": data.text(), "size": data.integer(), "sha256": data.text()},
)
def copies(input: Input, call: Call) -> Any:
    also: str = input.get("also") or input["letter"]

    async def later() -> Input:
        file = await call.files.read_async(also)
        copy = await call.files.give_async(input.get("as", f"Copy of {file.name}"), file.data, type=file.type)
        return {"copy": copy, "name": file.name, "type": file.type, "size": file.size, "sha256": file.sha256}

    if IS_ASYNC:
        return later()
    file = call.files.read(also)
    copy = call.files.give(input.get("as", f"Copy of {file.name}"), file.data, type=file.type)
    return {"copy": copy, "name": file.name, "type": file.type, "size": file.size, "sha256": file.sha256}


# ends when it is told to
@offered("waits", SECONDS, {})
def waits(input: Input, call: Call) -> Any:
    async def later() -> None:
        note("waits began")
        try:
            await asyncio.sleep(input["seconds"])
        except asyncio.CancelledError:
            note("waits was ended")
            raise
        note("waits ended")

    if IS_ASYNC:
        return later()
    note("waits began")
    try:
        call.sleep(input["seconds"])
    except CallOver:
        note("waits was ended")
        raise
    note("waits ended")
    return None


# does not listen
@offered("deaf", SECONDS, {}, kind="action")
def deaf(input: Input, call: Call) -> Any:
    async def later() -> None:
        note("deaf began")
        end = time.monotonic() + input["seconds"]
        while (left := end - time.monotonic()) > 0:
            with contextlib.suppress(asyncio.CancelledError):
                await asyncio.sleep(left)
        note("deaf ended")

    if IS_ASYNC:
        return later()
    note("deaf began")
    time.sleep(input["seconds"])
    note("deaf ended")
    return None


# calculates and never waits
@offered("blocks", SECONDS, {})
def blocks(input: Input, call: Call) -> None:
    note("blocks began")
    end = time.monotonic() + input["seconds"]
    while time.monotonic() < end:
        pass


# never lets go of Python's lock: this expression would try for years
if os.environ.get("PROBE_HOLDS"):

    @offered("holds", {}, {})
    def holds(input: Input, call: Call) -> None:
        note("holds began")
        re.match(r"(a+)+$", "a" * 60 + "b")


def main() -> None:
    more: dict[str, Any] = {"blocked_seconds": float(os.environ["PROBE_BLOCKED_SECONDS"])} if "PROBE_BLOCKED_SECONDS" in os.environ else {}
    worker = Worker(
        address=os.environ["NEXGILE_RUNTIME"],
        key=os.environ["NEXGILE_ACCESS_KEY"],
        connection=os.environ.get("PROBE_CONNECTION", "probe"),
        functions=functions,
        at_once=int(os.environ.get("PROBE_AT_ONCE", "2")),
        **more,
    )
    if os.environ.get("PROBE_OWN_LOOP"):
        asyncio.run(worker.run_async())
    else:
        worker.run()


if __name__ == "__main__":
    main()
