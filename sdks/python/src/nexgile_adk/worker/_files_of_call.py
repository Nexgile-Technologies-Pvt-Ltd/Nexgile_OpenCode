"""The files of one call, asked of the Runtime."""

from __future__ import annotations

import threading
from collections.abc import Callable
from typing import NoReturn, TypeVar

from nexgile_adk.worker._failure import CallOver, FunctionFailure
from nexgile_adk.worker._files import File, Files
from nexgile_adk.worker._wire import FILE_BYTES, Line, NotTaken, Stopped, Wire, WorkerRefused

__all__ = ["FilesOfCall"]

T = TypeVar("T")

_CODES = {"not_there": "file_not_there", "file_lost": "file_lost", "held": "file_held"}
_OVER = ("canceled", "too_late", "unknown", "not_begun")


class FilesOfCall(Files):
    """``interrupt``: tells the function that nobody waits for its result any longer."""

    def __init__(self, wire: Wire, ticket: str, over: threading.Event, interrupt: Callable[[str, str], None]) -> None:
        super().__init__()
        self._wire = wire
        self._ticket = ticket
        self._over = over
        self._interrupt = interrupt

    def _read(self, file: str) -> File:
        return self._ask(lambda line: line.read_file(self._ticket, file, self._over))

    def _give(self, name: str, data: bytes, type: str | None) -> str:
        if len(data) > FILE_BYTES:
            message = f'The file "{name}" is larger than {FILE_BYTES // 1024 // 1024} MB, and the Runtime takes none that is.'
            raise FunctionFailure(message, code="too_large", again=False)
        return self._ask(lambda line: line.give_file(self._ticket, name, data, type, self._over))

    def _ask(self, what: Callable[[Line], T]) -> T:
        # a function may ask from several threads, so each request has a connection of its own
        line = self._wire.line()
        try:
            return what(line)
        except Stopped:
            raise CallOver from None
        except WorkerRefused:
            self._interrupt("canceled", "The Runtime does not take the access key any longer.")
            raise CallOver from None
        except NotTaken as error:
            self._refused(error)
        finally:
            line.close()

    def _refused(self, error: NotTaken) -> NoReturn:
        if error.reason in _OVER:
            self._interrupt("canceled", str(error))
            raise CallOver from None
        if error.status == 413:
            raise FunctionFailure(
                "The file is too large for the Runtime, or for a proxy in front of it.", code="too_large", again=False
            ) from None
        if error.status == 404 and error.reason is None:
            raise FunctionFailure(
                "This Runtime has no files for workers. It is older than this worker.", code="no_files", again=False
            ) from None
        raise FunctionFailure(str(error), code=_CODES.get(error.reason or "", "file_not_taken"), again=False) from None
