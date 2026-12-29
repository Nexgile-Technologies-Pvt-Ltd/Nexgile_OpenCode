"""Asks the Runtime for work, runs own functions, and gives their results back. It only calls out and listens nowhere."""

from __future__ import annotations

import asyncio
import os
import signal
import socket
import threading
import time
from collections.abc import Callable, Sequence
from contextlib import suppress
from secrets import token_hex
from types import FrameType
from typing import Any

from nexgile_adk.worker._function import WorkerFunction
from nexgile_adk.worker._log import Logger, WriteLine, hiding
from nexgile_adk.worker._watch import Watch, own_loop
from nexgile_adk.worker._wire import ALIVE_SECONDS, GaveUp, Line, Stopped, Wire, WorkerRefused
from nexgile_adk.worker._work import GRACE, Given, Hand, Work

__all__ = ["TooManyLeft", "Worker"]

_TICK = 0.2
"""So often the thread that keeps the times looks. It is also how long Ctrl+C takes: on Windows, a wait in the main thread does not hear it."""
_LEAVING = GRACE + 3
"""From the word to the functions to the end: they get their time to end, and the result a moment to go out."""
_AFTER_THE_END = 5
"""So long the program may still take after the worker has ended: a thread of a library that never ends must not keep the process."""

_SIGNALS = [getattr(signal, name) for name in ("SIGINT", "SIGTERM", "SIGBREAK") if hasattr(signal, name)]


class TooManyLeft(Exception):
    """More functions than ``at_once`` go on although their calls are over. Only a new process gets rid of them."""


class Worker:
    """Runs your own functions for the Runtime.

    ::

        Worker(
            address="https://tools.example.com/agents", key=Path("/run/secrets/worker-key").read_text().strip(), connection="prices",
            functions=[compute_tax], at_once=8,
        ).run()

    ``key`` is an access key of the role ``worker``, and ``connection`` the one of the kind ``worker`` that the packages name. ``at_once``
    functions run beside each other, 4 when nothing is written. ``name`` says to people which of your workers this is: without it, the name of
    the machine and a random end. ``write`` takes each line of the log; without it, they go to the standard output. After
    ``blocked_seconds`` in which a function lets nothing else run, the process is ended; 0: never.

    ``async`` functions run in one loop, beside each other: with ``run`` in a loop of the worker, with ``run_async`` in yours.
    """

    def __init__(
        self,
        *,
        address: str,
        key: str,
        connection: str,
        functions: Sequence[WorkerFunction],
        at_once: int = 4,
        name: str | None = None,
        write: WriteLine | None = None,
        blocked_seconds: float = 60,
    ) -> None:
        # two workers with one name are one to the Runtime, and in a container each process has the same number
        name = f"{socket.gethostname()}-{token_hex(3)}"[-100:] if name is None else name
        if not 1 <= len(functions) <= 200:
            raise ValueError('"functions" has 1 to 200 functions.')
        for one in functions:
            if not isinstance(one, WorkerFunction):
                raise ValueError(f"{getattr(one, '__name__', one)!r} is no function for a worker. Write @function(...) above it.")
        if not isinstance(at_once, int) or not 1 <= at_once <= 100:
            raise ValueError('"at_once" is a whole number from 1 to 100.')
        if not isinstance(connection, str) or not connection:
            raise ValueError('"connection" is the name of a connection of the kind worker.')
        if not isinstance(name, str) or not name.strip() or len(name) > 100:
            raise ValueError('"name" has 1 to 100 characters.')
        self._functions = {(one.name, one.version): one for one in functions}
        if len(self._functions) != len(functions):
            raise ValueError("Two functions have the same name and the same version.")

        self._name = name
        self._write = write
        self._log = Logger({"worker": name}, write=write, hide=hiding([str(key)]))
        self._wire = Wire(address, key, self._log)
        self._at_once = at_once
        self._offer = {
            "worker": name,
            "connection": connection,
            "functions": [
                {"name": one.name, "version": one.version, "kind": one.kind, "input": one.input, "output": one.output} for one in functions
            ],
        }
        self._watch = Watch(blocked_seconds, name, self._log)
        self._loop: asyncio.AbstractEventLoop | None = None
        self._time = threading.Thread(target=self._keep_time, name="nexgile-time", daemon=True)

        self._lock = threading.Lock()
        self._has_begun = False
        # no new work any longer; the functions that run have to end, too; a result that did not go out by now stays here; it is over
        self._closing, self._cutting, self._leaving, self._ended = (threading.Event() for _ in range(4))
        self._cut_at = self._leave_at = float("inf")
        self._asking: set[Line] = set()
        self._working: set[Work] = set()
        self._at_work = 0
        self._left: list[Work] = []
        self._failure: BaseException | None = None
        # set by a handler of a signal, which may do nothing else: it can come while this thread holds any lock
        self._signal: int | None = None

    # --- To begin and to end ----------------------------------------------------------------------------------------------------------------

    def run(self) -> None:
        """Works until the worker is stopped.

        At SIGTERM and Ctrl+C it takes no new work, gives its functions 25 seconds to end, gives their results, and ends the program with
        ``SystemExit``. A second signal ends it at once. It raises ``WorkerRefused`` when the Runtime takes no work from it, for example
        because its key was taken back, and ``TooManyLeft`` when too many functions do not end after their time.
        """
        loop: asyncio.AbstractEventLoop | None = None
        thread: threading.Thread | None = None
        if any(one.is_async for one in self._functions.values()):
            loop, thread = own_loop()
        release = self._begin(loop, thread.ident if thread else None)
        try:
            while not self._ended.wait(_TICK):
                pass
        finally:
            self._finish(release)
            if loop is not None:
                with suppress(RuntimeError):
                    loop.call_soon_threadsafe(loop.stop)
        self._leave()

    async def run_async(self) -> None:
        """Like ``run``, in the loop that runs now: for ``async`` functions that share something with the rest of the program, such as a pool of
        connections to a database.

        ::

            async def main() -> None:
                async with open_pool() as pool:
                    await Worker(..., functions=functions_with(pool)).run_async()

            asyncio.run(main())
        """
        release = self._begin(asyncio.get_running_loop(), threading.get_ident())
        try:
            while not self._ended.is_set():
                try:
                    await asyncio.sleep(_TICK)
                except asyncio.CancelledError:
                    # the program around it ends: the functions end first
                    self.stop()
                    while not self._ended.is_set():
                        await asyncio.sleep(_TICK)
                    raise
        finally:
            self._finish(release)
        self._leave()

    def stop(self, *, within_seconds: float = 25) -> None:
        """Takes no new work, and lets the functions that run end: so many seconds at most, then they are told to end. ``run`` ends after that.

        It does not wait, and can be called from every thread.
        """
        with self._lock:
            now = time.monotonic()
            self._cut_at = min(self._cut_at, now + within_seconds)
            self._leave_at = self._cut_at + _LEAVING
            self._closing.set()
            asking = list(self._asking)
            if self._at_work == 0:
                self._ended.set()
        for line in asking:
            line.cut()

    def _begin(self, loop: asyncio.AbstractEventLoop | None, thread: int | None) -> Callable[[], None]:
        with self._lock:
            if self._has_begun:
                raise RuntimeError("This worker has run already. Make a new one.")
            self._has_begun = True
        self._loop = loop
        self._watch.begin(loop, thread)
        release = self._take_signals()
        self._log.info(
            "The worker begins.", address=self._wire.shown, connection=self._offer["connection"],
            functions=[f"{name} {version}" for name, version in self._functions], at_once=self._at_once,
        )  # fmt: skip
        # before the first function begins: it can be the one that blocks everything
        self._watch.look()
        for at in range(self._at_once):
            threading.Thread(target=self._place, name=f"nexgile-place-{at + 1}", daemon=True).start()
        self._time.start()
        return release

    def _take_signals(self) -> Callable[[], None]:
        if threading.current_thread() is not threading.main_thread():
            return lambda: None
        before: dict[int, Any] = {}

        def release() -> None:
            while before:
                number, handler = before.popitem()
                signal.signal(number, signal.SIG_DFL if handler is None else handler)

        def take(number: int, _: FrameType | None) -> None:
            self._signal = number
            # a second one ends the process at once, as it would without us
            release()

        for number in _SIGNALS:
            # one that is ignored stays so: `nohup` and a shell do that for a program in the background
            if signal.getsignal(number) is not signal.SIG_IGN:
                before[number] = signal.signal(number, take)
        return release

    def _keep_time(self) -> None:
        looks = 0
        heard: int | None = None
        while not self._ended.wait(_TICK):
            if self._signal is not None and heard is None:
                heard = self._signal
                self._log.info(f"The worker ends: {signal.Signals(heard).name}.")
                self.stop()
            now = time.monotonic()
            if now >= self._cut_at and not self._cutting.is_set():
                self._cutting.set()
                with self._lock:
                    working = list(self._working)
                for work in working:
                    work.interrupt("stopped", "The worker was stopped.")
            if now >= self._leave_at:
                self._leaving.set()
                self._ended.set()
            looks += 1
            if looks * _TICK >= 1:
                looks = 0
                self._watch.look()

    def _finish(self, release: Callable[[], None]) -> None:
        # also when an exception came to the main thread
        self.stop(within_seconds=0)
        self._ended.set()
        self._time.join(1)
        self._watch.end()
        release()
        if self._failure is not None:
            self._log.error("The worker cannot go on.", error=self._failure)
        else:
            self._log.info("The worker has ended.")

    def _leave(self) -> None:
        if self._failure is None and self._signal is None:
            return
        code = 1 if self._signal is None else 128 + self._signal

        def end() -> None:
            time.sleep(_AFTER_THE_END)
            os._exit(code)

        if self._left or self._working:
            threading.Thread(target=end, name="nexgile-end", daemon=True).start()
        if self._failure is not None:
            raise self._failure
        raise SystemExit(code)

    def _fail(self, error: BaseException) -> None:
        with self._lock:
            self._failure = self._failure or error
        # the others end what they have
        self.stop()

    # --- One place: it works on one call after the other ------------------------------------------------------------------------------------

    def _place(self) -> None:
        line = self._wire.line()
        hand: Hand | None = None
        try:
            while not self._closing.is_set():
                asked = time.monotonic()
                call = self._next(line)
                if call is not None:
                    hand = self._do(call, line, hand)
                # no work, and it did not wait as it was asked to: without a pause this would be a storm
                elif time.monotonic() - asked < 1:
                    self._closing.wait(1)
        except Stopped:
            pass  # a stop is no failure
        except BaseException as error:
            self._fail(error)
        finally:
            line.close()
            if hand is not None:
                hand.let_go()

    def _next(self, line: Line) -> dict[str, Any] | None:
        with self._lock:
            if self._closing.is_set():
                raise Stopped
            self._asking.add(line)
        try:
            return line.next(self._offer, self._closing)
        finally:
            with self._lock:
                self._asking.discard(line)

    def _do(self, call: dict[str, Any], line: Line, hand: Hand | None) -> Hand | None:
        with self._lock:
            # the worker may have ended while the answer came. It has not said that it begins, so the call goes to another one.
            if self._closing.is_set():
                raise Stopped
            self._at_work += 1
        try:
            return self._work(Given.of(call), line, hand)
        finally:
            with self._lock:
                self._at_work -= 1
                if self._closing.is_set() and self._at_work == 0:
                    self._ended.set()

    def _work(self, given: Given, line: Line, hand: Hand | None) -> Hand | None:
        function = self._functions.get((given.function, given.version))
        if function is None or function.kind != given.kind:
            # only a Runtime that is not one sends such a call. It goes to another worker.
            self._log.error("The Runtime gave a call that this worker did not offer.", function=given.function, version=given.version)
            return hand
        # until `cutting` and not until `closing`: when the Runtime heard it and we did not hear the answer, an action would count as begun
        go_on, _ = line.alive(given.ticket, self._cutting)
        if not go_on:
            return hand
        work = Work(function, given, worker=self._name, write=self._write, wire=self._wire)
        is_over = threading.Event()
        with self._lock:
            self._working.add(work)
        if self._cutting.is_set():
            work.interrupt("stopped", "The worker was stopped.")
        threading.Thread(target=self._beat, args=(given.ticket, work, is_over), name="nexgile-alive", daemon=True).start()
        try:
            hand = hand or Hand()
            result = work.result(hand, self._loop)
            if not work.has_ended:
                self._left.append(work)
                if not function.is_async:
                    # this thread has still something to do, and nobody knows for how long
                    hand.let_go()
                    hand = None
            if not work.is_unwanted:
                self._give(line, given, result)
        finally:
            is_over.set()
            with self._lock:
                self._working.discard(work)
        self._look_who_is_left()
        return hand

    def _give(self, line: Line, given: Given, result: bytes) -> None:
        about = {"function": given.function, "run": given.run, "step": given.step}
        try:
            taken, why = line.result(given.ticket, result, self._leaving)
        except GaveUp:
            self._log.error("A result could not be given: the Runtime was away for too long.", **about)
        except Stopped:
            self._log.error("A result could not be given: the worker ends, and the Runtime does not answer.", **about)
        else:
            if not taken:
                self._log.warning("The Runtime did not take a result.", why=why, **about)

    def _beat(self, ticket: str, work: Work, is_over: threading.Event) -> None:
        """Says every 10 seconds that the function still runs."""
        line = self._wire.line()
        try:
            while not is_over.wait(ALIVE_SECONDS):
                go_on, why = line.alive(ticket, is_over)
                if not go_on:
                    message = "The time of the call was over." if why == "too_late" else "Nobody waits for the result any longer."
                    return work.interrupt("canceled", message, is_unwanted=True)
        except Stopped:
            pass
        except WorkerRefused as error:
            work.interrupt("canceled", "The Runtime does not take the access key any longer.", is_unwanted=True)
            self._fail(error)
        except BaseException as error:
            self._fail(error)
        finally:
            line.close()

    def _look_who_is_left(self) -> None:
        with self._lock:
            self._left = [work for work in self._left if not work.has_ended]
            left = len(self._left)
        if left > self._at_once:
            raise TooManyLeft(
                f"{left} functions go on although their calls are over, because they do not listen to `call.over`. Only a new process ends them."
            )
