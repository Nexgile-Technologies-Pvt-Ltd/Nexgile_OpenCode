"""The protocol of docs/agents/worker-protocol.md, as a worker speaks it: three requests and two for files, asked again while the
Runtime is away.

Nothing here looks at the clock of the machine, only at lengths of time.
"""

from __future__ import annotations

import base64
import hashlib
import http.client
import json
import random
import re
import socket
import ssl
import threading
import time
from collections.abc import Callable, Mapping
from contextlib import suppress
from dataclasses import dataclass
from importlib import metadata
from typing import Any, TypeVar
from urllib.parse import SplitResult, quote, unquote, urlencode, urlsplit
from urllib.request import getproxies, proxy_bypass

from nexgile_adk.worker._files import File
from nexgile_adk.worker._log import Logger, json_text

__all__ = [
    "ALIVE_SECONDS",
    "FILE_BYTES",
    "MOST_MESSAGE",
    "RESULT_BYTES",
    "GaveUp",
    "Line",
    "NotTaken",
    "Stopped",
    "Wire",
    "WorkerRefused",
    "failure",
    "in_bytes",
]

WAIT_SECONDS = 25
ALIVE_SECONDS = 10
RESULT_BYTES = 10_000_000
MOST_MESSAGE = 2_000
FILE_BYTES = 100 * 1024 * 1024
RESULT_SECONDS = 600
"""So long a result is sent again while the Runtime is away."""

# nothing came for so long
_QUIET = 60
_LONGEST_PAUSE = 30.0
# the Runtime takes a worker that is silent for 30 seconds for lost, also when it was away itself
_LONGEST_PAUSE_ALIVE = 5.0
# more than any answer of the Runtime has: the input of a call is the largest thing in one
_MOST_BYTES = 64 * 1024 * 1024
_KEY = re.compile(r"nxr_[A-Za-z0-9_-]{43}")


class WorkerRefused(Exception):
    """The Runtime takes no work from this worker, and asking again does not help: the key, the functions or the address have to change."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        """What the Runtime calls it: ``not_signed_in``, ``forbidden``."""


class Stopped(Exception):
    """Nobody needs the answer to this request any longer."""


class GaveUp(Exception):
    """The Runtime was away for too long."""


class NotTaken(Exception):
    """The Runtime does not do what one request asks for, and does not do it later either."""

    def __init__(self, status: int, message: str, reason: str | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.reason = reason
        """A word of the Runtime for programs: ``held``."""


@dataclass(frozen=True, slots=True)
class _Request:
    path: str
    body: bytes = b""
    method: str = "POST"
    type: str = "application/json"
    is_of_file: bool = False
    """With one about a file, "not found" and "not now" are an answer."""


@dataclass(frozen=True, slots=True)
class _Answer:
    status: int
    headers: http.client.HTTPMessage
    data: bytes
    json: dict[str, Any] | None
    """What the Runtime says of itself. None when something else answered, or a file."""


T = TypeVar("T")


def in_bytes(value: object) -> bytes:
    """JSON in UTF-8."""
    try:
        return json_text(value).encode()
    except UnicodeEncodeError:  # half of a character, which only a number can say
        return json.dumps(value, separators=(",", ":"), allow_nan=False).encode()


def failure(code: str, message: str, *, again: bool | None = None, nothing_happened: bool | None = None) -> bytes:
    """The body of a result that says what went wrong."""
    error: dict[str, object] = {"code": code, "message": message[:MOST_MESSAGE]}
    if again is not None:
        error["again"] = again
    if nothing_happened is not None:
        error["nothingHappened"] = nothing_happened
    return in_bytes({"error": error})


GIVEN_BACK = in_bytes({"givenBack": True})
"""The body of a worker that has to stop: another one shall do it."""


def _version() -> str:
    try:
        return metadata.version("nexgile-adk")
    except metadata.PackageNotFoundError:
        return "unknown"


def _is_this_machine(host: str) -> bool:
    return host in ("localhost", "::1") or re.fullmatch(r"127(\.\d{1,3}){3}", host) is not None


def _address(text: object) -> tuple[SplitResult, str, int]:
    """The address in its parts. No message repeats one that is wrong: it may have a password in it."""
    example = "https://tools.example.com/agents"
    try:
        parts = urlsplit(text if isinstance(text, str) else "")
        host, port = parts.hostname, parts.port
    except ValueError:
        parts, host, port = SplitResult("", "", "", "", ""), None, None
    if parts.scheme not in ("http", "https") or not host or re.search(r"[\s\x00-\x1f]", parts.geturl()):
        raise ValueError(f"The address is no address. Write it as {example}.")
    if parts.username is not None or parts.password is not None or parts.query or parts.fragment:
        raise ValueError(f'The address has more than an address in it. Write it as {example}, and give the access key as "key".')
    if parts.scheme == "http" and not _is_this_machine(host):
        raise ValueError(
            "The address begins with http://, and others in the network could read the access key. Use https://. "
            "Only a Runtime on this machine may do without."
        )
    return parts, host, port or (443 if parts.scheme == "https" else 80)


def why_no_answer(error: BaseException) -> str:
    """Why nothing answered, in words a person can do something with. Neither an address nor the login of a proxy is in them."""
    match error:
        case ssl.SSLCertVerificationError():
            match error.verify_code:
                case 18 | 19 | 20 | 21:
                    words = (
                        "its certificate comes from an authority that this machine does not trust. "
                        "If it is the one of your company, set SSL_CERT_FILE to its PEM file"
                    )
                case 10:
                    words = "its certificate has ended"
                case 9:
                    words = "its certificate does not hold yet. Is the clock of this machine right?"
                case 62:
                    words = "its certificate is for another name"
                case code if 80 <= code <= 94:
                    # the authorities of many companies are older than these rules, and Node.js and curl do not look at them
                    words = (
                        f"its certificate is not in order: {error.verify_message}. "
                        "Python looks at this from 3.13 on. If the authority is the one of your company, it needs a new certificate, "
                        "or the worker Python 3.12"
                    )
                case _:
                    words = f"its certificate is not in order: {error.verify_message}"
        case ssl.SSLError():
            words = "it does not speak HTTPS as this machine does"
        case ConnectionRefusedError():
            words = "nothing listens there"
        case socket.gaierror():
            words = "this name is not known in this network, or the name service does not answer"
        case TimeoutError():
            words = "no answer came in time"
        case ConnectionError() | http.client.IncompleteRead():
            words = "the connection was closed before the answer"
        case OSError() if str(error).startswith("Tunnel connection failed: "):
            words = f"the proxy refused the connection with the status {str(error).split()[3]}"
        case _:
            words = "the connection failed"
    return f"{words} ({type(error).__name__})"


class Wire:
    """Where the Runtime is and how it is reached. Each thread asks through a ``line`` of its own."""

    def __init__(self, address: str, key: str, log: Logger) -> None:
        parts, self.host, self.port = _address(address)
        if not isinstance(key, str) or not _KEY.fullmatch(key):
            raise ValueError('"key" has no access key in it. One begins with nxr_ and has 47 characters.')
        self.path = quote(parts.path.rstrip("/"), safe="/%:@!$&'()*+,;=~-._")
        self.shown = f"{parts.scheme}://{parts.netloc}{parts.path.rstrip('/')}"
        self.headers = {
            "Authorization": f"Bearer {key}", "Accept": "*/*", "User-Agent": f"nexgile-worker-python/{_version()}"
        }  # fmt: skip
        self.context = ssl.create_default_context() if parts.scheme == "https" else None
        # a key for this machine never goes to a proxy
        self.proxy = None if self.context is None or _is_this_machine(self.host) or proxy_bypass(self.host) else _proxy()
        self._log = log
        self._lock = threading.Lock()
        self._is_away = False
        self.was_there = False
        """Whether a Runtime has ever answered here: then a 404 is a proxy that has nobody to ask at the moment."""

    def line(self) -> Line:
        return Line(self, self._log)

    def connection(self) -> http.client.HTTPConnection:
        if self.context is None:
            return http.client.HTTPConnection(self.host, self.port, timeout=_QUIET)
        if self.proxy is None:
            return http.client.HTTPSConnection(self.host, self.port, timeout=_QUIET, context=self.context)
        host, port, headers = self.proxy
        connection = http.client.HTTPSConnection(host, port, timeout=_QUIET, context=self.context)
        connection.set_tunnel(self.host, self.port, headers)
        return connection

    def is_there(self) -> None:
        with self._lock:
            was_away, self._is_away, self.was_there = self._is_away, False, True
        if was_away:
            self._log.info("The Runtime answers again.", address=self.shown)

    def is_away(self, why: str) -> None:
        with self._lock:
            was_away, self._is_away = self._is_away, True
        if not was_away:
            self._log.warning("The Runtime does not answer. The worker asks again until it does.", address=self.shown, why=why)


def _proxy() -> tuple[str, int, dict[str, str]] | None:
    """The proxy of the company: from ``HTTPS_PROXY``, or from the settings of Windows and macOS."""
    address = getproxies().get("https")
    if not address:
        return None
    try:
        parts = urlsplit(address if "://" in address else f"http://{address}")
        host, port = parts.hostname, parts.port or 80
    except ValueError:
        host, port = None, 0
    if host is None or parts.scheme != "http":
        raise ValueError("HTTPS_PROXY is no address of a proxy. Write it as http://proxy.example.com:8080.")
    if parts.username is None:
        return host, port, {}
    login = f"{unquote(parts.username)}:{unquote(parts.password or '')}"
    return host, port, {"Proxy-Authorization": f"Basic {base64.b64encode(login.encode()).decode()}"}


class Line:
    """One connection to the Runtime, for one thread. It stays open between two requests."""

    def __init__(self, wire: Wire, log: Logger) -> None:
        self._wire = wire
        self._log = log
        self._connection: http.client.HTTPConnection | None = None

    def next(self, offer: Mapping[str, object], stop: threading.Event) -> dict[str, Any] | None:
        """Waits for work, at most as long as the Runtime does."""
        try:
            call = self._ask("next", in_bytes({**offer, "waitSeconds": WAIT_SECONDS}), stop).get("call")
        except NotTaken as error:
            raise WorkerRefused("bad_request", f"The Runtime does not take the offer of this worker: {error}") from None
        return call if isinstance(call, dict) else None

    def alive(self, ticket: str, stop: threading.Event) -> tuple[bool, object]:
        """Says that the function begins, or still runs. Gives whether it may go on, and why not."""
        answer = self._ask(f"calls/{quote(ticket, safe='')}/alive", b"{}", stop, longest=_LONGEST_PAUSE_ALIVE)
        return answer.get("goOn") is True, answer.get("why")

    def result(self, ticket: str, result: bytes, stop: threading.Event) -> tuple[bool, object]:
        """Gives whether the Runtime took it, and why not."""
        path = f"calls/{quote(ticket, safe='')}/result"
        try:
            answer = self._ask(path, result, stop, for_seconds=RESULT_SECONDS)
        except NotTaken as error:
            if result == GIVEN_BACK:
                # a Runtime that is older than this worker takes no call back
                answer = self._ask(path, failure("stopped", "The worker was stopped."), stop, for_seconds=RESULT_SECONDS)
                return answer.get("taken") is True, answer.get("why")
            # the step must not wait for a result that never fits through
            self._log.error("The Runtime does not take the result.", why=str(error))
            if error.status == 413:
                instead = failure("too_large", "The result is too large for the Runtime, or for a proxy in front of it.")
            else:
                instead = failure("output", f"The Runtime could not read the result: {error}")
            answer = self._ask(path, instead, stop, for_seconds=RESULT_SECONDS)
        return answer.get("taken") is True, answer.get("why")

    def read_file(self, ticket: str, file: str, stop: threading.Event) -> File:
        """A file whose number stands in the input of the call. Raises ``NotTaken`` when the call has none of this number, or may not have it."""

        def whole(answer: _Answer) -> File | None:
            digest = hashlib.sha256(answer.data)
            # one that was cut on the way is asked for again
            if answer.status != 200 or answer.headers.get("Repr-Digest") != f"sha-256=:{base64.b64encode(digest.digest()).decode()}:":
                return None
            name = _name_in(answer.headers.get("Content-Disposition", ""))
            return File(name, answer.headers.get("Content-Type", "application/octet-stream"), answer.data, digest.hexdigest())

        path = f"calls/{quote(ticket, safe='')}/files/{quote(file, safe='')}"
        return self._asked(_Request(path, method="GET", is_of_file=True), whole, stop)

    def give_file(self, ticket: str, name: str, data: bytes, type: str | None, stop: threading.Event) -> str:
        """Hands over a file, and gives the text that stands for it in the output. Raises ``NotTaken`` when the Runtime does not want it."""
        sha256 = hashlib.sha256(data).hexdigest()

        def taken(answer: _Answer) -> str | None:
            said = answer.json if answer.status == 201 else None
            return said["file"] if said and said.get("sha256") == sha256 and isinstance(said.get("file"), str) else None

        about = urlencode({"name": name, **({} if type is None else {"type": type})}, errors="replace")
        request = _Request(f"calls/{quote(ticket, safe='')}/files?{about}", data, type="application/octet-stream", is_of_file=True)
        return self._asked(request, taken, stop)

    def cut(self) -> None:
        """Ends a request that waits, from another thread. The request sees a closed connection."""
        connection = self._connection
        sock = connection.sock if connection else None
        if sock is not None:
            with suppress(OSError):
                # not `sock.shutdown`: for TLS it also takes away what the other thread reads with
                socket.socket.shutdown(sock, socket.SHUT_RDWR)

    def close(self) -> None:
        connection, self._connection = self._connection, None
        if connection is not None:
            connection.close()

    def _ask(
        self, path: str, body: bytes, stop: threading.Event, *, longest: float = _LONGEST_PAUSE, for_seconds: float = float("inf")
    ) -> dict[str, Any]:
        def said(answer: _Answer) -> dict[str, Any] | None:
            return answer.json if answer.status == 200 and answer.json is not None and answer.json.get("error") is None else None

        return self._asked(_Request(path, body), said, stop, longest=longest, for_seconds=for_seconds)

    def _asked(
        self,
        request: _Request,
        take: Callable[[_Answer], T | None],
        stop: threading.Event,
        *,
        longest: float = _LONGEST_PAUSE,
        for_seconds: float = float("inf"),
    ) -> T:
        """Asks until the Runtime answers. ``take`` gives what the answer says, or None when it is none of the Runtime.

        Raises ``WorkerRefused``, ``NotTaken``, ``GaveUp``, or ``Stopped`` when the event is set."""
        end, pause = time.monotonic() + for_seconds, 1.0
        while True:
            if stop.is_set():
                raise Stopped
            try:
                answer = self._send(request, stop)
            except (OSError, http.client.HTTPException) as error:
                if stop.is_set():
                    raise Stopped from None
                why = why_no_answer(error)
            else:
                taken = take(answer)
                if taken is not None:
                    self._wire.is_there()
                    return taken
                status = answer.status
                error_ = answer.json.get("error") if answer.json else None
                message = (
                    error_["message"] if isinstance(error_, dict) and isinstance(error_.get("message"), str) else f"The status is {status}."
                )
                # a proxy in front of the Runtime may ask for a login of its own: only the Runtime's own word ends the worker
                if status in (401, 403) and isinstance(error_, dict) and isinstance(error_.get("code"), str):
                    raise WorkerRefused(error_["code"], message)
                if status == 404 and not self._wire.was_there:
                    raise WorkerRefused(
                        "no_runtime",
                        f"What answers at {self._wire.shown} knows nothing of workers. Is the address right, with its path, "
                        "and is the Runtime new enough?",
                    )
                is_its_word = status == 400 or (request.is_of_file and status in (404, 409))
                if status == 413 or (is_its_word and error_ is not None):
                    reason = error_.get("reason") if isinstance(error_, dict) else None
                    raise NotTaken(status, message, reason if isinstance(reason, str) else None)
                if error_ is not None:
                    why = message
                elif status in (200, 201):
                    why = "what came is not what the Runtime sent"
                else:
                    why = f"something else than the Runtime answers, with the status {status}"
            self._wire.is_away(why)
            # a random part more, so that not all workers come at once
            wait = pause + random.random() * pause
            if time.monotonic() + wait > end:
                raise GaveUp(why)
            if stop.wait(wait):
                raise Stopped
            pause = min(pause * 2, longest)

    def _send(self, request: _Request, stop: threading.Event) -> _Answer:
        was_open = self._connection is not None
        try:
            return self._try(request)
        except (OSError, http.client.HTTPException) as error:
            # The other side may close a connection that was quiet. Each request of this protocol can come twice, so it goes out at once on a
            # new one.
            if not was_open or stop.is_set() or isinstance(error, TimeoutError):
                raise
        return self._try(request)

    def _try(self, request: _Request) -> _Answer:
        try:
            if self._connection is None:
                self._connection = self._wire.connection()
            headers = self._wire.headers if request.method == "GET" else {**self._wire.headers, "Content-Type": request.type}
            self._connection.request(request.method, f"{self._wire.path}/api/v1/worker/{request.path}", request.body or None, headers)
            response = self._connection.getresponse()
            text = response.read(_MOST_BYTES + 1)
            if len(text) > _MOST_BYTES:
                raise OSError("too much for an answer")
        except BaseException:
            self.close()
            raise
        return _Answer(response.status, response.headers, text, None if response.headers.get("Repr-Digest") else _read(text))


def _read(text: bytes) -> dict[str, Any] | None:
    """What the Runtime says as JSON. None when something else answered."""
    try:
        value = json.loads(text)
    except (ValueError, RecursionError):
        return None
    return value if isinstance(value, dict) else None


def _name_in(header: str) -> str:
    """The name out of ``Content-Disposition``, in the form that keeps every letter (RFC 8187)."""
    found = re.search(r"filename\*=UTF-8''([^;]*)", header, re.IGNORECASE)
    return unquote(found.group(1)) if found else ""
