"""The line to the Runtime: one request, tried again as long as that is right, through a proxy and with certificates of the company."""

from __future__ import annotations

import base64
import contextlib
import contextvars
import http.client
import json
import random
import socket
import ssl
import threading
import time
from collections.abc import Callable, Iterator, Mapping
from datetime import date, datetime, timezone
from decimal import Decimal
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote, urlencode, urlsplit
from urllib.request import getproxies, proxy_bypass

from .errors import NexgileError, NotReached, Refused, Stopped, TookTooLong

AGAIN = {429, 502, 503, 504}
"""Nobody has done anything with a request that was answered with one of these, or it can be sent again."""


class Stop:
    """Ends what is going on in a `with` block of this object, from another thread: `stop = Stop()`, `with stop: run.result()`, and there `stop()`."""

    def __init__(self) -> None:
        self._is_over = threading.Event()
        self._socket: socket.socket | None = None
        self._before: list[contextvars.Token[Stop | None]] = []

    def __call__(self) -> None:
        self._is_over.set()
        if self._socket is not None:
            shut(self._socket)

    def __enter__(self) -> Stop:
        self._before.append(current_stop.set(self))
        return self

    def __exit__(self, *_: object) -> None:
        current_stop.reset(self._before.pop())

    def check(self) -> None:
        if self._is_over.is_set():
            raise Stopped("It was stopped.")

    def holds(self, open_socket: socket.socket | None) -> None:
        self._socket = open_socket
        self.check()

    def sleep(self, seconds: float) -> None:
        self._is_over.wait(seconds)
        self.check()


current_stop: contextvars.ContextVar[Stop | None] = contextvars.ContextVar("nexgile_stop", default=None)


def shut(one: socket.socket) -> None:
    # it can be closed already
    with contextlib.suppress(OSError):
        one.shutdown(socket.SHUT_RDWR)


class Time:
    """How long the caller wants to wait. None: as long as it takes."""

    def __init__(self, seconds: float | None) -> None:
        self.end = None if seconds is None else time.monotonic() + seconds

    def left(self) -> float:
        return float("inf") if self.end is None else self.end - time.monotonic()

    def sleep(self, seconds: float) -> None:
        if seconds >= self.left():
            raise TookTooLong("It was not done in the time that was given.")
        stop = current_stop.get()
        if stop is None:
            time.sleep(seconds)
        else:
            stop.sleep(seconds)


def as_json(value: Any) -> str:
    """Amounts go as texts, so that no place is lost, and a time only with its zone."""

    def other(one: Any) -> Any:
        if isinstance(one, Decimal):
            return format(one, "f")
        if isinstance(one, datetime):
            if one.tzinfo is None:
                raise ValueError(f"The time {one.isoformat()} has no zone, so nobody can say when that is. Give it one, such as datetime.now(timezone.utc).")
            return one.isoformat()
        if isinstance(one, date):
            return one.isoformat()
        if hasattr(one, "__nexgile_json__"):
            return one.__nexgile_json__()
        raise TypeError(f"{type(one).__name__} cannot be written as JSON.")

    return json.dumps(value, default=other, ensure_ascii=False, allow_nan=False)


def retry_after(said: str | None) -> float | None:
    """The seconds of `Retry-After`, which can also be a day and a time."""
    if said is None:
        return None
    try:
        return max(0.0, float(said))
    except ValueError:
        try:
            return max(0.0, (parsedate_to_datetime(said) - datetime.now(timezone.utc)).total_seconds())
        except (ValueError, TypeError):
            return None


def is_once(method: str, headers: Mapping[str, str]) -> bool:
    return method == "POST" and "idempotency-key" not in {name.lower() for name in headers}


class Answer:
    """An answer whose body is not read yet. It is closed with `with`."""

    def __init__(self, connection: http.client.HTTPConnection, response: http.client.HTTPResponse) -> None:
        self._connection = connection
        self.response = response
        self.status = response.status
        self.kind = (response.headers.get("Content-Type") or "").split(";")[0].strip()

    def __enter__(self) -> Answer:
        return self

    def __exit__(self, *_: object) -> None:
        stop = current_stop.get()
        if stop is not None:
            stop._socket = None
        self.response.close()
        self._connection.close()

    def json(self) -> Any:
        return json.loads(self.response.read() or b"null")

    def events(self) -> Iterator[tuple[str | None, str, str]]:
        """The id, the name and the data of each event of a `text/event-stream`."""
        number: str | None = None
        name, data = "message", list[str]()
        while line := self.response.readline():
            text = line.decode().rstrip("\r\n")
            if text == "":
                if data:
                    yield number, name, "\n".join(data)
                name, data = "message", []
                continue
            field, _, value = text.partition(":")
            value = value[1:] if value.startswith(" ") else value
            if field == "id":
                number = value
            elif field == "event":
                name = value
            elif field == "data":
                data.append(value)


BROKEN = (OSError, http.client.HTTPException, EOFError)
"""What a line does that breaks: at the beginning, or in the middle of an answer."""


class Line:
    def __init__(self, address: str, access_key: str | Callable[[], str] | None, proxy: str | None, ca_file: str | Path | None, patience: float, headers: Mapping[str, str]) -> None:
        self.address = address.rstrip("/")
        parts = urlsplit(self.address)
        if parts.scheme not in ("http", "https") or not parts.hostname or parts.username is not None:
            raise ValueError("The address of the Runtime begins with https:// and has no name and password in it.")
        self._host, self._is_tls = parts.hostname, parts.scheme == "https"
        self._port = parts.port or (443 if self._is_tls else 80)
        self._path = parts.path
        self._access_key, self._patience, self._headers = access_key, patience, dict(headers)
        self._tls = ssl.create_default_context() if self._is_tls else None
        if self._tls is not None and ca_file is not None:
            self._tls.load_verify_locations(cafile=str(ca_file))
        if proxy is None and not proxy_bypass(f"{self._host}:{self._port}"):
            proxy = getproxies().get(parts.scheme)
        self._proxy = urlsplit(proxy if "://" in proxy else f"http://{proxy}") if proxy else None

    def _signed_in(self) -> dict[str, str]:
        key = self._access_key() if callable(self._access_key) else self._access_key
        if key is None:
            return {}
        # the library below would put the whole header into its error
        if not (key := key.strip()) or not key.isascii() or not key.isprintable() or " " in key:
            raise ValueError("The access key is empty, or holds a sign that no key has.")
        return {"Authorization": f"Bearer {key}"}

    def _connect(self, seconds: float) -> tuple[http.client.HTTPConnection, str, dict[str, str]]:
        """A connection, what stands before the path in its requests, and the headers for a proxy that reads them."""
        to = (self._proxy.hostname or "", self._proxy.port or 80) if self._proxy else (self._host, self._port)
        connection = http.client.HTTPSConnection(*to, timeout=seconds, context=self._tls) if self._is_tls else http.client.HTTPConnection(*to, timeout=seconds)
        if self._proxy is None:
            return connection, "", {}
        name = f"{unquote(self._proxy.username)}:{unquote(self._proxy.password or '')}" if self._proxy.username else None
        proof = {} if name is None else {"Proxy-Authorization": f"Basic {base64.b64encode(name.encode()).decode()}"}
        if self._is_tls:
            connection.set_tunnel(self._host, self._port, proof)
            return connection, "", {}
        return connection, f"http://{self._host}:{self._port}", proof

    def _once(self, method: str, path: str, body: bytes | None, headers: dict[str, str], seconds: float) -> Answer:
        connection, before, proof = self._connect(seconds)
        stop = current_stop.get()
        try:
            connection.connect()
            if stop is not None:
                stop.holds(connection.sock)
            connection.request(method, f"{before}{self._path}{path}", body, {**self._headers, **headers, **self._signed_in(), **proof})
            answer = Answer(connection, connection.getresponse())
            if answer.status == 407:
                raise http.client.HTTPException("The proxy has answered 407")
            return answer
        except BaseException:
            connection.close()
            raise

    def open(self, method: str, path: str, query: Mapping[str, Any] | None = None, body: Any = None, headers: Mapping[str, str] | None = None, *, time_left: Time | None = None, seconds: float = 60, may_be_done: bool = False) -> Answer:
        """The answer to a request, when it is a yes. `may_be_done`: the Runtime may have done it, and nobody has heard."""
        asked = {name: ("yes" if value is True else str(value)) for name, value in (query or {}).items() if value is not None}
        path = path + (f"?{urlencode(asked, quote_via=quote)}" if asked else "")
        given = {"Accept": "application/json", **(headers or {})}
        if body is not None and not isinstance(body, bytes):
            body = as_json(body).encode()
            given["Content-Type"] = "application/json"
        # a second one could do something twice: it goes again only when nobody has taken the first
        once = is_once(method, given)
        patience, limit, tries = Time(self._patience), time_left or Time(None), 0
        while True:
            pause = min(16.0, 0.5 * 2**tries) * random.uniform(0.75, 1.25)
            tries += 1
            stop = current_stop.get()
            try:
                if stop is not None:
                    stop.check()
                if limit.left() <= 0:
                    raise TookTooLong("It was not done in the time that was given.")
                answer = self._once(method, path, body, given, max(0.05, min(seconds, limit.left())))
            except ssl.SSLCertVerificationError as error:
                raise NotReached(f"The certificate of {self.address} is not one that is trusted here: {error.verify_message}. Name the authority of your company with ca_file.") from None
            except BROKEN as error:
                self.broke(limit)
                is_taken = not isinstance(error, ConnectionRefusedError)
                if (once and is_taken) or pause >= patience.left() or "407" in str(error):
                    raise NotReached(f"{self.address} did not answer: {str(error) or type(error).__name__}") from None
                may_be_done = may_be_done or is_taken
                limit.sleep(pause)
                continue
            if answer.status < 300:
                return answer
            refused = self._refusal(answer)
            refused._may_be_done = may_be_done
            may_be_done = may_be_done or refused.status in (502, 504)
            # a budget that is used up says when it is there again, and that can be next month
            wait = pause if refused.retry_after is None else max(refused.retry_after, 0.05)
            if refused.status not in AGAIN or (once and refused.status != 429) or wait >= min(patience.left(), limit.left()):
                raise refused
            limit.sleep(wait)

    def broke(self, limit: Time) -> None:
        """Why a line broke that was cut by the caller."""
        stop = current_stop.get()
        if stop is not None:
            stop.check()
        if limit.left() <= 0:
            raise TookTooLong("It was not done in the time that was given.") from None

    def _refusal(self, answer: Answer) -> Refused:
        with answer:
            if 300 <= answer.status < 400:
                return Refused(answer.status, {"code": "moved", "message": f"This is not the address of the Runtime: it leads on to {answer.response.headers.get('Location')}. Nobody follows that with a key."})
            try:
                said = json.loads(answer.response.read(1_000_000) or b"null")
            except (*BROKEN, ValueError):
                said = None
            error = said.get("error") if isinstance(said, dict) else None
            error = error if isinstance(error, dict) else {}
            # over A2A the word stands one level deeper
            details = error.get("details")
            deeper = details[0] if isinstance(details, list) and details and isinstance(details[0], dict) else {}
            return Refused(answer.status, {"reason": deeper.get("reason"), **error}, retry_after(answer.response.headers.get("Retry-After")))

    def ask(self, method: str, path: str, query: Mapping[str, Any] | None = None, body: Any = None, headers: Mapping[str, str] | None = None, *, time_left: Time | None = None) -> Any:
        """The JSON of an answer. One that breaks in the middle is asked for once more."""
        for tries in range(5):
            try:
                answer = self.open(method, path, query, body, headers, time_left=time_left, may_be_done=tries > 0)
            except Refused as refused:
                # what is not there any more after such a try is what this one wanted
                if method == "DELETE" and refused.status == 404 and refused._may_be_done:
                    return None
                raise
            try:
                with answer:
                    return answer.json()
            except BROKEN as error:
                self.broke(time_left or Time(None))
                if is_once(method, headers or {}) or tries == 4:
                    raise NotReached(f"The answer of {self.address} broke off: {type(error).__name__}") from None
            except ValueError:
                raise NexgileError(f"What stands at {self.address} is no Runtime: its answer is no JSON.") from None
        raise AssertionError
