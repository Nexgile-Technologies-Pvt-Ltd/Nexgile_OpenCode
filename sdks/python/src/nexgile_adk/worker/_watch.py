"""Ends a process that is blocked. Whoever started it starts it again: a container does this by itself.

A normal function has a thread of its own, so one that calculates for ever holds nobody up. Two things do:

- an ``async`` function that waits or calculates without ``await`` holds up all others in its loop;
- code in C that never lets go of Python's lock, such as a regular expression that tries for ever, holds up the whole process: also the word
  to the Runtime that the worker is alive.
"""

from __future__ import annotations

import asyncio
import faulthandler
import os
import sys
import threading
import traceback
from contextlib import suppress
from types import FrameType

from nexgile_adk.worker._log import Logger, json_text

__all__ = ["Watch"]

# so long a loop may stand still before the log says who holds it up
_WARN_SECONDS = 5


class Watch:
    """Is asked to look once in a second. It counts its looks and no time: a machine that slept has not been blocked."""

    def __init__(self, seconds: float, worker: str, log: Logger) -> None:
        self._seconds = seconds
        self._worker = worker
        self._log = log
        self._loop: asyncio.AbstractEventLoop | None = None
        self._thread: int | None = None
        self._has_turned = True
        self._silent = 0

    def begin(self, loop: asyncio.AbstractEventLoop | None, thread: int | None) -> None:
        self._loop, self._thread = loop, thread

    def end(self) -> None:
        if self._seconds > 0 and not _is_debugged():
            faulthandler.cancel_dump_traceback_later()

    def look(self) -> None:
        if self._seconds <= 0:
            return
        if not _is_debugged():
            # without a standard error to write to, there is none
            with suppress(AttributeError, OSError, RuntimeError, ValueError):
                # A thread in C, which needs no lock of Python. It writes where each thread stands, and ends the process, unless the next look
                # comes first.
                faulthandler.dump_traceback_later(self._seconds, exit=True, file=sys.__stderr__ or sys.stderr)
        if self._loop is not None:
            self._look_at(self._loop)

    def _look_at(self, loop: asyncio.AbstractEventLoop) -> None:
        if self._has_turned:
            self._has_turned, self._silent = False, 0
            try:
                loop.call_soon_threadsafe(self._turned)
            except RuntimeError:  # it is closed
                self._loop = None
            return
        self._silent += 1
        frame = sys._current_frames().get(self._thread or 0)
        if frame is None or _is_at_a_breakpoint(frame):
            self._silent = 0
            return
        if self._silent == _WARN_SECONDS and self._seconds > _WARN_SECONDS:
            self._log.warning(
                "A function holds up all async functions, because it waits or calculates without `await`. Make it a normal function, or use "
                "`await asyncio.to_thread(...)`.",
                function=_who(loop), stack=_stack(frame),
            )  # fmt: skip
        if self._silent >= self._seconds:
            message = f"A function let no other async function run for {self._seconds:g} seconds. The process of the worker ends."
            line = {"level": "error", "message": message, "worker": self._worker, "function": _who(loop), "stack": _stack(frame)}
            _end(json_text(line))

    def _turned(self) -> None:
        self._has_turned = True


def _end(line: str) -> None:
    with suppress(OSError):
        os.write(2, f"{line}\n".encode("utf-8", "backslashreplace"))
    os._exit(1)


def _who(loop: asyncio.AbstractEventLoop) -> str | None:
    try:
        task = asyncio.current_task(loop)
    except RuntimeError:
        return None
    return None if task is None else task.get_name()


def _stack(frame: FrameType) -> str:
    return "".join(traceback.format_stack(frame)[-6:])


def _is_debugged() -> bool:
    # such a debugger holds all threads at a breakpoint, also this one
    return "pydevd" in sys.modules or "debugpy" in sys.modules


def _is_at_a_breakpoint(frame: FrameType | None) -> bool:
    while frame is not None:
        if frame.f_globals.get("__name__", "").partition(".")[0] in ("bdb", "pdb", "pydevd", "_pydevd_bundle"):
            return True
        frame = frame.f_back
    return False


def own_loop() -> tuple[asyncio.AbstractEventLoop, threading.Thread]:
    """A loop for ``async`` functions in a thread of its own."""
    loop = asyncio.new_event_loop()

    def turn() -> None:
        asyncio.set_event_loop(loop)
        try:
            loop.run_forever()
        finally:
            loop.close()

    thread = threading.Thread(target=turn, name="nexgile-async-functions", daemon=True)
    thread.start()
    return loop, thread
