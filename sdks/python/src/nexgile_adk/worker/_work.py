"""Runs one function for one call. Whatever it does, a result comes out: it gives something, raises something, or never ends."""

from __future__ import annotations

import asyncio
import threading
import time
from collections.abc import Callable, Mapping
from contextlib import suppress
from dataclasses import dataclass
from queue import SimpleQueue
from types import MappingProxyType
from typing import Any, cast

from nexgile_adk.worker._check import Misfit, taken_in, to_give
from nexgile_adk.worker._files import Files
from nexgile_adk.worker._files_of_call import FilesOfCall
from nexgile_adk.worker._function import Call, FunctionFailure, WorkerFunction
from nexgile_adk.worker._log import Logger, WriteLine, hiding
from nexgile_adk.worker._wire import GIVEN_BACK, RESULT_BYTES, Wire, failure, in_bytes

__all__ = ["Given", "Hand", "Work"]

GRACE = 2.0
"""So long a function may still end by itself after it was told: what it says is more exact than "it took too long"."""


@dataclass(frozen=True, slots=True)
class Given:
    """A call as the Runtime gives it."""

    ticket: str
    function: str
    version: str
    kind: str
    input: object
    secrets: Mapping[str, str]
    key: str
    attempt: int
    timeout: float
    run: str
    step: str
    system: str | None

    @staticmethod
    def of(call: Mapping[str, Any]) -> Given:
        return Given(
            ticket=call["ticket"], function=call["function"], version=call["version"], kind=call["kind"], input=call["input"],
            secrets=MappingProxyType(dict(call.get("secrets") or {})), key=call["key"], attempt=call["attempt"], timeout=call["timeoutSeconds"],
            run=call["run"], step=call["step"], system=call.get("system"),
        )  # fmt: skip


class Hand:
    """A thread for normal functions, one after the other. A library that keeps something for each thread finds it again."""

    def __init__(self) -> None:
        self._jobs: SimpleQueue[Callable[[], None] | None] = SimpleQueue()
        # a daemon: a function that never ends does not keep the process
        threading.Thread(target=self._work, name="nexgile-function", daemon=True).start()

    def do(self, job: Callable[[], None]) -> None:
        self._jobs.put(job)

    def let_go(self) -> None:
        self._jobs.put(None)

    def _work(self) -> None:
        while (job := self._jobs.get()) is not None:
            job()


class Work:
    """One function at work for one call."""

    def __init__(self, function: WorkerFunction, given: Given, *, worker: str, write: WriteLine | None, wire: Wire | None = None) -> None:
        self.function = function
        self.given = given
        self._hide = hiding(given.secrets.values())
        about = {"worker": worker, "function": function.name, "version": function.version, "run": given.run, "step": given.step}
        self._log = Logger(about, write=write, hide=self._hide)
        self._changed = threading.Condition()
        self._over = threading.Event()
        self._files = Files() if wire is None else FilesOfCall(wire, given.ticket, self._over, self.interrupt)
        self._why: tuple[str, str] | None = None
        self._output: object = None
        self._error: BaseException | None = None
        self.has_ended = False
        self.is_unwanted = False
        self._cancel: Callable[[], None] = lambda: None

    def interrupt(self, code: str, message: str, *, is_unwanted: bool = False) -> None:
        """Tells the function to end, from another thread: ``timeout``, ``stopped`` or ``canceled``. The first reason counts."""
        with self._changed:
            self.is_unwanted = self.is_unwanted or is_unwanted
            if self.has_ended or self._why is not None:
                return
            self._why = (code, message)
            self._over.set()
            self._changed.notify_all()
            self._cancel()

    def result(self, hand: Hand, loop: asyncio.AbstractEventLoop | None) -> bytes:
        """Runs the function and gives the body for the Runtime. The function itself may go on after that."""
        function, given = self.function, self.given
        try:
            input = taken_in(function.input, given.input)
        except Misfit as wrong:
            self.has_ended = True
            message = f'The input does not fit the function "{function.name}" {function.version}: {wrong}'
            return self._failed("wrong_input", message, again=False, nothing_happened=True)
        ends_at = time.monotonic() + given.timeout
        call = Call(
            key=given.key, secrets=given.secrets, attempt=given.attempt, run=given.run, step=given.step, system=given.system, log=self._log,
            over=self._over, ends_at=ends_at, files=self._files
        )  # fmt: skip
        if function.is_async:
            assert loop is not None
            loop.call_soon_threadsafe(self._begin_async, loop, input, call)
        else:
            hand.do(lambda: self._run(input, call))
        with self._changed:
            is_in_time = self._changed.wait_for(lambda: self.has_ended or self._why is not None, min(given.timeout, threading.TIMEOUT_MAX))
        if not is_in_time:
            self.interrupt("timeout", f"The function took longer than {given.timeout:g} seconds.")
        with self._changed:
            self._changed.wait_for(lambda: self.has_ended, GRACE)
            if not self.has_ended:
                return self._interrupted(*cast(tuple[str, str], self._why))
        return self._outcome()

    def _run(self, input: dict[str, Any], call: Call) -> None:
        try:
            self._ended(self.function.run(input, call), None)
        except BaseException as error:  # also `sys.exit()`: it ends the function, and no more
            self._ended(None, error)

    def _begin_async(self, loop: asyncio.AbstractEventLoop, input: dict[str, Any], call: Call) -> None:
        async def run() -> None:
            try:
                self._ended(await cast(Any, self.function.run)(input, call), None)
            except BaseException as error:  # in a loop, `sys.exit()` would end everything
                self._ended(None, error)

        task = loop.create_task(run(), name=f"{self.function.name} {self.function.version}")
        # a task that is cancelled before its first step never runs
        task.add_done_callback(lambda task: self._ended(None, asyncio.CancelledError()) if task.cancelled() else None)
        with self._changed:
            self._cancel = lambda: _call_in(loop, task.cancel)
            if self._why is not None:
                task.cancel()

    def _ended(self, output: object, error: BaseException | None) -> None:
        with self._changed:
            if self.has_ended:
                return
            self._output, self._error, self.has_ended = output, error, True
            self._changed.notify_all()

    def _outcome(self) -> bytes:
        error = self._error
        if error is None:
            try:
                result = in_bytes({"output": to_give(self.function.output, self._output)})
            except Misfit as wrong:
                return self._failed("output", f"The function gave something else than it says: {wrong}", again=False)
            except Exception as wrong:
                return self._failed("output", f"What the function gave cannot be written as JSON: {_words_of(wrong)}", again=False)
            if len(result) > RESULT_BYTES:
                size = f"The function gave {len(result) / 1e6:.1f} MB. At most {RESULT_BYTES // 1_000_000} MB are possible."
                return self._failed("too_large", size, again=False)
            return result
        if isinstance(error, FunctionFailure):
            nothing_happened = error.nothing_happened if self.function.kind == "action" else None
            return self._failed(error.code, _words_of(error), again=error.again, nothing_happened=nothing_happened)
        if self._why is not None:
            # what a function raises because it was told to end says less than the reason
            return self._interrupted(*self._why)
        self._log.error("The function failed.", error=error)
        return self._failed("failed", _words_of(error))

    def _interrupted(self, code: str, message: str) -> bytes:
        # A function that only reads may be begun anew, so another worker gets the call at once. What an action did by now, the Runtime
        # has to find out.
        return GIVEN_BACK if code == "stopped" and self.function.kind == "read" else self._failed(code, message)

    def _failed(self, code: str, message: str, *, again: bool | None = None, nothing_happened: bool | None = None) -> bytes:
        return failure(code, self._hide(message), again=again, nothing_happened=nothing_happened)


def _call_in(loop: asyncio.AbstractEventLoop, what: Callable[[], object]) -> None:
    # one that is closed: the worker has ended
    with suppress(RuntimeError):
        loop.call_soon_threadsafe(what)


def _words_of(error: BaseException) -> str:
    """What was raised, in words for the person who looks after the run."""
    name = type(error).__name__
    try:
        text = str(error)
    except Exception:
        text = ""
    if not text.strip():
        return f"The function failed with {name} and did not say why."
    # the text of a KeyError is only the name of the field
    return f"{name}: {text}" if isinstance(error, KeyError) else text
