"""The files of a call: in the memory of a test, and what a function hears when the Runtime does not give or take one.

That whole files go both ways is looked at with a worker: packages/adk/src/worker/__tests__/worker-tests.ts.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import threading
from collections.abc import Callable, Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, ClassVar

import pytest

from nexgile_adk import data
from nexgile_adk.worker import Call, CallOver, FunctionFailure, Logger, function
from nexgile_adk.worker._files_of_call import FilesOfCall
from nexgile_adk.worker._wire import Wire

KEY = "nxr_" + "k" * 43


def refusal(status: int, reason: str | None = None, message: str = "No.") -> tuple[int, dict[str, str], bytes]:
    error = {"code": "conflict", "message": message, **({} if reason is None else {"reason": reason})}
    return status, {"Content-Type": "application/json"}, json.dumps({"error": error}).encode()


def file(name: str, content: bytes) -> tuple[int, dict[str, str], bytes]:
    digest = base64.b64encode(hashlib.sha256(content).digest()).decode()
    return (
        200,
        {"Content-Type": "text/plain", "Content-Disposition": f"attachment; filename*=UTF-8''{name}", "Repr-Digest": f"sha-256=:{digest}:"},
        content,
    )


class Runtime(BaseHTTPRequestHandler):
    """Gives one answer after the other, and notes what it was asked."""

    answers: ClassVar[list[tuple[int, dict[str, str], bytes]]] = []
    asked: ClassVar[list[tuple[str, str, bytes]]] = []

    def do_GET(self) -> None:
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        self.asked.append((self.command, self.path, body))
        status, headers, content = self.answers.pop(0)
        self.send_response(status)
        for name, value in {**headers, "Content-Length": str(len(content))}.items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(content)

    do_POST = do_GET

    def log_message(self, *_: Any) -> None:
        pass


class World:
    def __init__(self, address: str) -> None:
        self.lines: list[str] = []
        self.interrupted: list[tuple[str, str]] = []
        self.over = threading.Event()
        wire = Wire(address, KEY, Logger({}, write=self.lines.append))
        wire.was_there = True
        self.files = FilesOfCall(wire, "wkt_1", self.over, lambda code, message: self.interrupted.append((code, message)))


@pytest.fixture
def world() -> Iterator[World]:
    Runtime.answers, Runtime.asked = [], []
    server = ThreadingHTTPServer(("127.0.0.1", 0), Runtime)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield World(f"http://127.0.0.1:{server.server_port}/agents")
    server.shutdown()
    server.server_close()


@pytest.mark.parametrize(
    ("answer", "code"),
    [
        (refusal(409, "held", "This file holds something that must not leave."), "file_held"),
        (refusal(404, "not_there"), "file_not_there"),
        (refusal(404, "file_lost"), "file_lost"),
        (refusal(409, "not_taken"), "file_not_taken"),
        (refusal(409, "a_word_of_tomorrow"), "file_not_taken"),
        (refusal(404), "no_files"),
        ((413, {}, b"<h1>413</h1>"), "too_large"),
    ],
)
def test_each_refusal_has_a_word_of_its_own_and_is_not_asked_again(
    world: World, answer: tuple[int, dict[str, str], bytes], code: str
) -> None:
    Runtime.answers = [answer, answer]
    with pytest.raises(FunctionFailure) as read:
        world.files.read("file-1")
    with pytest.raises(FunctionFailure) as given:
        world.files.give("letter.txt", b"Dear all")
    assert [(error.value.code, error.value.again, error.value.nothing_happened) for error in (read, given)] == [(code, False, False)] * 2
    assert len(Runtime.asked) == 2
    assert world.interrupted == []


@pytest.mark.parametrize("answer", [refusal(409, "canceled"), refusal(409, "too_late"), refusal(401)])
def test_a_call_that_is_over_ends_the_function(world: World, answer: tuple[int, dict[str, str], bytes]) -> None:
    Runtime.answers = [answer]
    with pytest.raises(CallOver):
        world.files.read("file-1")
    assert [code for code, _ in world.interrupted] == ["canceled"]
    assert KEY not in "".join(world.lines)


def test_a_function_that_was_told_to_end_gets_no_file(world: World) -> None:
    world.over.set()
    with pytest.raises(CallOver):
        world.files.read("file-1")
    assert Runtime.asked == []


def test_bytes_that_do_not_fit_their_digest_are_asked_for_again(world: World) -> None:
    status, headers, content = file("Gr%C3%B6%C3%9Fe%20%E2%80%9E5%E2%80%9C.txt", b"Dear all")
    Runtime.answers = [(status, headers, content[:-1]), (status, headers, content)]
    got = world.files.read("file-1")
    assert (got.name, got.type, got.data, got.size) == ("Größe „5“.txt", "text/plain", content, 8)
    assert [(method, path) for method, path, _ in Runtime.asked] == [("GET", "/agents/api/v1/worker/calls/wkt_1/files/file-1")] * 2


def test_what_the_runtime_did_not_get_as_a_whole_is_given_again(world: World) -> None:
    def said(content: bytes) -> tuple[int, dict[str, str], bytes]:
        return 201, {}, json.dumps({"file": "came:file-1", "size": len(content), "sha256": hashlib.sha256(content).hexdigest()}).encode()

    Runtime.answers = [said(b"Dear"), said(b"Dear all")]
    assert world.files.give("a & b.txt", bytearray(b"Dear all"), type="text/plain") == "came:file-1"
    assert Runtime.asked == [("POST", "/agents/api/v1/worker/calls/wkt_1/files?name=a+%26+b.txt&type=text%2Fplain", b"Dear all")] * 2


def test_what_is_no_file_is_said_in_words(world: World) -> None:
    mistakes: list[tuple[Callable[[], object], str]] = [
        (lambda: world.files.give("large.bin", bytes(100 * 1024 * 1024 + 1)), 'The file "large.bin" is larger than 100 MB'),
        (lambda: world.files.give(" ", b"a"), "name of a file has 1 to 1000 characters"),
        (lambda: world.files.give("a.txt", "text"), "a file is given as bytes, not as str"),  # type: ignore[arg-type]
        (lambda: world.files.read(None), "files.read takes the text"),  # type: ignore[arg-type]
    ]
    for call, words in mistakes:
        with pytest.raises((FunctionFailure, ValueError, TypeError), match=words):
            call()
    assert Runtime.asked == []


def test_a_function_with_files_can_be_tried_without_a_worker() -> None:
    @function("stamp", "1", kind="read", input={"letter": data.file()}, output={"stamped": data.file()})
    def stamp(input: dict[str, Any], call: Call) -> dict[str, Any]:
        letter = call.files.read(input["letter"])
        return {"stamped": call.files.give(f"Stamped {letter.name}", b"RECEIVED\n" + letter.data, type=letter.type)}

    call = Call(key="test")
    output: Any = stamp.run({"letter": call.files.give("letter.txt", b"Dear all", type="text/plain")}, call)
    got = call.files.read(output["stamped"])
    assert (got.name, got.type, got.data) == ("Stamped letter.txt", "text/plain", b"RECEIVED\nDear all")
    assert asyncio.run(call.files.read_async(output["stamped"])) == got
    # another call has files of its own
    with pytest.raises(FunctionFailure, match="no such file"):
        Call(key="other").files.read(output["stamped"])
