"""The files of a call: in its input and in its output stands a text for each of them."""

from __future__ import annotations

import asyncio
import hashlib
import uuid
from dataclasses import dataclass, field

from nexgile_adk.worker._failure import FunctionFailure

__all__ = ["File", "Files"]

LONGEST_NAME = 1_000


@dataclass(frozen=True, slots=True)
class File:
    """A file of a call, with its bytes."""

    name: str
    """What it was called where it came from. It says nothing about what is in it, and is no safe name for a file of yours."""
    type: str
    """What a look into it found: ``application/pdf``."""
    data: bytes = field(repr=False)
    sha256: str
    """In hexadecimal. The bytes have it: that was looked at."""

    @property
    def size(self) -> int:
        return len(self.data)


class Files:
    """What ``call.files`` is.

    In a test of your own it keeps them in memory::

        call = Call(key="test")
        output = stamp.run({"letter": call.files.give("letter.txt", b"Dear all")}, call)
        assert call.files.read(output["stamped"]).data.startswith(b"RECEIVED")
    """

    def __init__(self) -> None:
        self._kept: dict[str, File] = {}

    def read(self, file: str) -> File:
        """A file whose number stands in the input: ``call.files.read(input["contract"]).data``.

        In a read or an action of the business map the rules of the area for the content were asked before the function began. In a step of a workflow they are asked
        now, and it raises ``FunctionFailure`` with the code ``file_held`` when they do not let it go.
        """
        if not isinstance(file, str) or not file:
            raise TypeError("files.read takes the text that stands in the input for the file.")
        return self._read(file)

    def give(self, name: str, data: bytes | bytearray | memoryview, *, type: str | None = None) -> str:
        """Hands a file over that the function has made, of 50 MB at most, or as much as the area takes when that is more: 100 MB.

        ``return {"letter": call.files.give("letter.pdf", data)}``: what it gives stands for the file in the output, at a field that is made with ``data.file()``.
        One that is in no output is deleted. ``type`` is what it is, when you know it. The Runtime looks for itself.
        """
        if not isinstance(name, str) or not name.strip() or len(name) > LONGEST_NAME:
            raise ValueError(f"The name of a file has 1 to {LONGEST_NAME} characters.")
        if not isinstance(data, bytes | bytearray | memoryview):
            raise TypeError(f"{name}: a file is given as bytes, not as {data.__class__.__name__}.")
        return self._give(name, bytes(data), type)

    async def read_async(self, file: str) -> File:
        """``read`` for an ``async`` function."""
        return await asyncio.to_thread(self.read, file)

    async def give_async(self, name: str, data: bytes | bytearray | memoryview, *, type: str | None = None) -> str:
        """``give`` for an ``async`` function."""
        return await asyncio.to_thread(self.give, name, data, type=type)

    def _read(self, file: str) -> File:
        if file not in self._kept:
            raise FunctionFailure("This call has no such file.", code="file_not_there", again=False)
        return self._kept[file]

    def _give(self, name: str, data: bytes, type: str | None) -> str:
        number = f"file-{uuid.uuid4()}"
        self._kept[number] = File(name, type or "application/octet-stream", data, hashlib.sha256(data).hexdigest())
        return number
