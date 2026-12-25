"""The worker: what a function gets and gives, what is refused at the start, and the log.

What a worker says to the Runtime is looked at from outside, by the tests that the one in TypeScript has too: scripts/__tests__/python-worker.test.ts.
"""

from __future__ import annotations

import asyncio
import enum
import itertools
import json
import os
import signal
import socket
import ssl
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager, suppress
from datetime import UTC, date, datetime, timedelta, timezone
from datetime import time as day_time
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from nexgile_adk import data
from nexgile_adk.data import shape_of
from nexgile_adk.worker import Call, CallOver, FunctionFailure, Logger, Worker, WorkerFunction, function
from nexgile_adk.worker._check import Misfit, taken_in, to_give
from nexgile_adk.worker._log import hiding
from nexgile_adk.worker._wire import Wire, in_bytes, why_no_answer
from nexgile_adk.worker._work import Given, Hand, Work

# made up, in the form of one
KEY = "nxr_" + "k" * 43


def told(make: Callable[[], object], kind: type[BaseException] = ValueError) -> str:
    with pytest.raises(kind) as caught:
        make()
    return str(caught.value)


# --- What goes in and what comes out ------------------------------------------------------------------------------------------------------

EVERYTHING = shape_of(
    {
        "text": data.text(min=1, max=3, optional=True),
        "kind": data.choice("a", "b", optional=True),
        "amount": data.decimal("EUR", minimum="0.01", maximum="100", optional=True),
        "count": data.integer(minimum=1, maximum=9, optional=True),
        "one_of": data.integer(1, 2, optional=True),
        "ready": data.boolean(optional=True),
        "day": data.date(optional=True),
        "at": data.moment(optional=True),
        "time": data.time(optional=True),
        "mail": data.email(optional=True),
        "address": data.uri(optional=True),
        "lines": data.list(
            data.object({"total": data.decimal(), "note": data.text(optional=True, nullable=True)}), min=1, max=2, optional=True
        ),
        "nothing": data.text(nullable=True, optional=True),
    }
)


def test_an_amount_comes_in_as_a_decimal_and_nothing_else_is_changed() -> None:
    given = {
        "text": "ab",
        "amount": "10.00",
        "count": 3,
        "ready": False,
        "day": "2028-02-29",
        "lines": [{"total": "0.10", "note": None}],
        "nothing": None,
    }
    got = taken_in(EVERYTHING, given)
    assert got == {**given, "amount": Decimal("10.00"), "lines": [{"total": Decimal("0.10"), "note": None}]}
    # the digits stay as they were written, and a sum is a sum
    assert str(got["amount"]) == "10.00"
    assert got["amount"] * 2 == 20
    # JSON knows one kind of number
    assert repr(taken_in(EVERYTHING, {"count": 3.0})) == "{'count': 3}"


@pytest.mark.parametrize(
    ("given", "says"),
    [
        ({"other": 1}, 'other: There is no field "other" here.'),
        ({"text": 5}, "text: Here has to be a text, not a number."),
        ({"text": None}, "text: Here has to be a text, not nothing (None)."),
        ({"text": ""}, "This text has 0 characters. At least 1 are needed."),
        ({"text": "🧾🧾🧾🧾"}, "This text has 4 characters. At most 3 are possible."),
        ({"kind": "c"}, 'This is not one of the possible values: "a", "b".'),
        ({"amount": 10}, "An amount is a text, so that no digit is lost."),
        ({"amount": "1e3"}, "Write a decimal number"),
        ({"amount": "1.00\n"}, "Write a decimal number"),
        ({"amount": "0.001"}, "This is less than 0.01."),
        ({"amount": "100.01"}, "This is more than 100."),
        ({"count": True}, "Here has to be a whole number, not true or false."),
        ({"count": 1.5}, "Here has to be a whole number of at most 15 digits, not 1.5."),
        ({"count": "1"}, "Here has to be a whole number, not a text."),
        ({"count": 0}, "This is less than 1."),
        ({"count": 10}, "This is more than 9."),
        ({"count": 2**60}, "of at most 15 digits"),
        ({"one_of": 3}, "This is not one of the possible values: 1, 2."),
        ({"ready": 1}, "Here has to be true or false, not a number."),
        ({"day": "2027-02-29"}, "There is no day 2027-02-29 in the calendar."),
        ({"day": "29.2.2028"}, "Write a day as year, month and day."),
        ({"at": "2027-01-31T14:30"}, 'Say the time zone too: "2027-01-31T14:30Z" for UTC'),
        ({"at": "2027-01-31 14:30Z"}, "Write a moment as day, time and time zone."),
        ({"at": "2027-02-31T14:30Z"}, "There is no day 2027-02-31 in the calendar."),
        ({"time": "24:00"}, "Write a time of day with hours and minutes."),
        ({"mail": "ada"}, "This is not an email address."),
        ({"address": "acme.test/a"}, "This is not a full address"),
        ({"address": "https://"}, "This is not a full address"),
        ({"lines": []}, "This list has 0 items. At least 1 are needed."),
        ({"lines": [{"total": "1"}] * 3}, "This list has 3 items. At most 2 are possible."),
        ({"lines": {"total": "1"}}, "Here has to be a list, not a group of fields."),
        ({"lines": [{"total": "1"}, {"note": "x"}]}, 'lines.1.total: The field "total" is missing.'),
        ([], "Here has to be a group of fields, not a list."),
    ],
)
def test_what_does_not_fit_in(given: Any, says: str) -> None:
    assert says in told(lambda: taken_in(EVERYTHING, given), Misfit)


def test_many_problems_are_five_and_a_number() -> None:
    message = told(lambda: taken_in(shape_of({}), {str(at): at for at in range(200)}), Misfit)
    assert message.count("There is no field") == 5
    assert message.endswith("And 45 more.")


class Word(enum.StrEnum):
    A = "a"


class Number:
    """Like a whole number of numpy: no `int`, and it can be one."""

    def __index__(self) -> int:
        return 7


def test_values_of_python_become_what_the_format_has() -> None:
    summer = timezone(timedelta(hours=2))
    given = {
        "text": "ab", "kind": Word.A, "amount": Decimal("1E+1"), "count": Number(), "day": date(2028, 2, 29), "at": datetime(2027, 1, 31, 14, 30, tzinfo=summer),
        "time": day_time(14, 30), "lines": ({"total": 5, "extra": "left out"},), "other": object(), "nothing": None, "ready": None,
    }  # fmt: skip
    text = json.dumps(to_give(EVERYTHING, given))
    # what may be missing may be None, and a field that nobody described stays here
    assert json.loads(text) == {
        "text": "ab", "kind": "a", "amount": "10", "count": 7, "day": "2028-02-29", "at": "2027-01-31T14:30:00+02:00", "time": "14:30:00",
        "lines": [{"total": "5"}], "nothing": None,
    }  # fmt: skip
    assert to_give(EVERYTHING, {"at": datetime(2027, 1, 31, tzinfo=UTC)}) == {"at": "2027-01-31T00:00:00+00:00"}
    # a function that has nothing to say
    assert to_give(EVERYTHING, None) == {}
    assert "Here has to be a group of fields, not a value of the type set." in told(lambda: to_give(EVERYTHING, {"lines"}), Misfit)


@pytest.mark.parametrize(
    ("given", "says"),
    [
        ({"amount": 0.1}, 'An amount is a text or a Decimal, so that no digit is lost: Decimal("0.1"), and not a float.'),
        ({"amount": float("nan")}, "a Decimal, and not a float."),
        ({"amount": Decimal("NaN")}, "NaN is no amount."),
        ({"amount": Decimal(1) / 3}, 'has more than 6 digits after the point. Say how to round it: value.quantize(Decimal("0.01")).'),
        ({"amount": Decimal("1E+20")}, "Write a decimal number, with at most 18 digits"),
        ({"amount": True}, "Here has to be a text, not true or false."),
        ({"at": datetime(2027, 1, 31)}, "This moment has no time zone."),
        ({"day": datetime(2027, 1, 31, tzinfo=UTC)}, "This is a moment, and here stands a day: value.date()."),
        ({"text": date(2027, 1, 31)}, "Here has to be a text, not a value of the type date."),
        ({"lines": {1, 2}}, "Here has to be a list, not a value of the type set."),
        ({"count": 2.0}, "not 2.0."),
        ({"lines": [{"total": None}]}, "lines.0.total: Here has to be a text, not nothing (None)."),
    ],
)
def test_what_does_not_fit_out(given: Any, says: str) -> None:
    assert says in told(lambda: to_give(EVERYTHING, given), Misfit)


def test_an_amount_that_is_sent_as_a_number() -> None:
    shape = shape_of({"amount": data.decimal(sent_as_number=True, minimum="0.10")})
    assert repr(taken_in(shape, {"amount": 0.1})) == "{'amount': Decimal('0.1')}"
    assert repr(taken_in(shape, {"amount": 5})) == "{'amount': Decimal('5')}"
    assert to_give(shape, {"amount": 12.5}) == {"amount": "12.5"}
    assert to_give(shape, {"amount": 5.0}) == {"amount": "5"}
    for wrong in (0.05, 1e-7, 1e30, float("nan"), True):
        assert told(lambda wrong=wrong: taken_in(shape, {"amount": wrong}), Misfit)  # type: ignore[misc]


def test_half_of_a_character_is_still_json() -> None:
    assert in_bytes({"a": "Größe"}) == '{"a":"Größe"}'.encode()
    assert in_bytes({"a": "\ud83d"}) == b'{"a":"\\ud83d"}'


# --- A function ---------------------------------------------------------------------------------------------------------------------------


def test_a_function_can_be_tried_without_a_worker() -> None:
    @function("double", "1", kind="read", input={"amount": data.decimal()}, output={"twice": data.decimal()})
    def double(input: dict[str, Any], call: Call) -> dict[str, Any]:
        call.check()
        call.sleep(0)
        assert call.seconds_left == float("inf")
        return {"twice": input["amount"] * 2}

    assert double.run({"amount": Decimal("1.50")}, Call(key="test")) == {"twice": Decimal("3.00")}
    assert (double.kind, double.is_async) == ("read", False)

    async def later(input: dict[str, Any], call: Call) -> None: ...

    class Later:
        async def __call__(self, input: dict[str, Any], call: Call) -> None: ...

    for run in (later, Later()):
        assert function("later", "1", kind="read", input={}, output={})(run).is_async


@pytest.mark.parametrize(
    ("make", "says"),
    [
        (lambda: described(name=""), 'The name of a function is one line of 1 to 200 characters: "computeTax".'),
        (lambda: described(version=1.1), 'The version of a function is one line of 1 to 200 characters: in quotes, "1.2".'),
        (lambda: described(kind="write"), 'add: say kind="read" when it changes nothing, or kind="action" when it changes something.'),
        (lambda: described(input=data.list(data.text())), 'add: the input has fields: input={"amount": data.decimal()}.'),
        (lambda: described(run=lambda input: None), "add: the function takes its input and the call: def <lambda>(input, call)."),
        (lambda: described(run=5), "add: @function(...) stands above the function that does the work."),
        (lambda: FunctionFailure("No", code="No such account"), "The code of a failure is a short word"),
    ],
)
def test_a_wrong_description_is_refused_at_the_start_of_the_program(make: Callable[[], object], says: str) -> None:
    assert says in told(make)


def described(
    *, name: Any = "add", version: Any = "1", kind: Any = "read", input: Any = None, run: Any = lambda input, call: None
) -> WorkerFunction:
    return function(name, version, kind=kind, input=input or {}, output={})(run)


def result_of(
    run: Any, *, input: Any = None, output: Any = None, timeout: float = 5, kind: Any = "read", secrets: Any = None, lines: Any = None, interrupted: bool = False
) -> dict[str, Any]:  # fmt: skip
    """What the Runtime would get from this function."""
    one = function("one", "1", kind=kind, input={"a": data.integer(optional=True)}, output=output or {})(run)
    given = Given("wkt_1", "one", "1", kind, input or {}, secrets or {}, "key", 1, timeout, "run-1", "step-1", None)
    work = Work(one, given, worker="w", write=(lines if lines is not None else []).append)
    if interrupted:
        threading.Timer(0.2, lambda: work.interrupt("canceled", "Nobody waits for the result any longer.")).start()
    loop = asyncio.new_event_loop()
    thread = threading.Thread(target=loop.run_forever)
    thread.start()
    hand = Hand()
    try:
        return dict(json.loads(work.result(hand, loop)))
    finally:
        hand.let_go()
        loop.call_soon_threadsafe(loop.stop)
        thread.join()
        loop.close()


def raises(error: BaseException) -> Callable[[dict[str, Any], Call], None]:
    def run(input: dict[str, Any], call: Call) -> None:
        raise error

    return run


@pytest.mark.parametrize(
    ("error", "says"),
    [
        (KeyError("country"), "KeyError: 'country'"),
        (ZeroDivisionError("division by zero"), "division by zero"),
        (AssertionError(), "The function failed with AssertionError and did not say why."),
        (KeyboardInterrupt(), "The function failed with KeyboardInterrupt and did not say why."),
        (SystemExit(3), "3"),
        (asyncio.CancelledError(), "The function failed with CancelledError and did not say why."),
    ],
)
def test_whatever_a_function_raises_is_told_with_its_words(error: BaseException, says: str) -> None:
    async def later(input: dict[str, Any], call: Call) -> None:
        raise error

    for run in (raises(error), later):
        assert result_of(run) == {"error": {"code": "failed", "message": says}}


def test_an_error_whose_text_fails_too() -> None:
    class Odd(Exception):
        def __str__(self) -> str:
            raise RuntimeError("no text either")

    assert result_of(raises(Odd()))["error"]["message"] == "The function failed with Odd and did not say why."


def test_a_failure_says_what_happened_only_for_an_action() -> None:
    failure = FunctionFailure("Not today.", again=False, nothing_happened=True)
    assert result_of(raises(failure)) == {"error": {"code": "failed", "message": "Not today.", "again": False}}
    assert result_of(raises(failure), kind="action")["error"]["nothingHappened"] is True


def test_a_function_that_forgets_async_gives_no_coroutine() -> None:
    async def later() -> dict[str, Any]:
        return {}

    pending = later()
    message = result_of(lambda input, call: pending)["error"]["message"]
    assert "Here has to be a group of fields, not a value of the type coroutine." in message
    pending.close()


def test_the_time_of_a_function() -> None:
    seen: dict[str, Any] = {}

    def listens(input: dict[str, Any], call: Call) -> None:
        seen["left"] = call.seconds_left
        try:
            while True:
                try:
                    call.sleep(0.01)
                except Exception:
                    seen["swallowed"] = True
        except CallOver:
            seen["over"] = (call.over.is_set(), call.seconds_left)
            raise

    assert result_of(listens, timeout=0.3) == {"error": {"code": "timeout", "message": "The function took longer than 0.3 seconds."}}
    assert 0.2 < seen["left"] <= 0.3
    assert seen["over"] == (True, 0.1)
    assert "swallowed" not in seen
    assert result_of(listens, interrupted=True)["error"]["code"] == "canceled"

    def is_exact(input: dict[str, Any], call: Call) -> None:
        call.over.wait()
        raise FunctionFailure("The bank did not answer.", code="no_answer")

    # what the function says itself is more exact
    assert result_of(is_exact, timeout=0.1)["error"] == {"code": "no_answer", "message": "The bank did not answer.", "again": True}


def test_an_async_function_is_cancelled_when_its_time_is_over() -> None:
    seen: list[object] = []

    async def waits(input: dict[str, Any], call: Call) -> None:
        try:
            await asyncio.sleep(60)
        except asyncio.CancelledError:
            seen.append(call.over.is_set())
            raise

    began = time.monotonic()
    assert result_of(waits, timeout=0.1)["error"]["code"] == "timeout"
    assert result_of(waits, interrupted=True)["error"]["code"] == "canceled"
    assert seen == [True, True]
    assert time.monotonic() - began < 1.5


def test_a_library_that_keeps_something_for_each_thread_finds_it_again() -> None:
    hand, seen = Hand(), []
    done = threading.Event()
    for _ in range(3):
        hand.do(lambda: seen.append(threading.get_ident()))
    hand.do(done.set)
    assert done.wait(5)
    hand.let_go()
    assert len(seen) == 3
    assert len(set(seen)) == 1


# --- A worker -----------------------------------------------------------------------------------------------------------------------------

ADD = described()


@pytest.mark.parametrize(
    ("change", "says"),
    [
        ({"address": "tools.example.com"}, "The address is no address. Write it as https://tools.example.com/agents."),
        ({"address": None}, "The address is no address."),
        ({"address": "https://tools.example.com:port"}, "The address is no address."),
        ({"address": "https://tools.example.com/a b"}, "The address is no address."),
        ({"address": "http://tools.example.com"}, "The address begins with http://, and others in the network could read the access key."),
        ({"address": "http://127.0.0.1.example.com"}, "The address begins with http://"),
        ({"address": f"https://ada:{KEY}@tools.example.com"}, "The address has more than an address in it."),
        ({"address": f"https://tools.example.com?key={KEY}"}, "The address has more than an address in it."),
        ({"key": f"{KEY}x"}, '"key" has no access key in it.'),
        ({"key": f"{KEY}\n"}, '"key" has no access key in it.'),
        ({"key": None}, '"key" has no access key in it.'),
        ({"functions": []}, '"functions" has 1 to 200 functions.'),
        ({"functions": [ADD, ADD]}, "Two functions have the same name and the same version."),
        ({"functions": [raises]}, "'raises' is no function for a worker. Write @function(...) above it."),
        ({"connection": ""}, '"connection" is the name'),
        ({"at_once": 0}, '"at_once" is a whole number from 1 to 100.'),
        ({"name": "x" * 101}, '"name" has 1 to 100 characters.'),
    ],
)
def test_a_wrong_worker_is_refused_before_anything_is_sent_and_no_message_has_the_key(change: dict[str, Any], says: str) -> None:
    good: dict[str, Any] = {"address": "http://127.0.0.1:1", "key": KEY, "connection": "prices", "functions": [ADD]}
    message = told(lambda: Worker(**{**good, **change}))
    assert message.startswith(says)
    assert KEY not in message


def test_where_the_requests_go(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy"):
        monkeypatch.delenv(name, raising=False)
    wire = Wire("https://tools.example.com/ägents/", KEY, Logger({}))
    assert (wire.host, wire.port, wire.path, wire.proxy) == ("tools.example.com", 443, "/%C3%A4gents", None)
    assert Wire("http://[::1]:8080", KEY, Logger({})).host == "::1"
    monkeypatch.setenv("https_proxy", "http://ada:p%40ss@proxy.example.com:3128")
    assert Wire("https://tools.example.com", KEY, Logger({})).proxy == (
        "proxy.example.com", 3128, {"Proxy-Authorization": "Basic YWRhOnBAc3M="}
    )  # fmt: skip
    # a key for this machine never goes to a proxy
    assert Wire("https://localhost:4443", KEY, Logger({})).proxy is None
    monkeypatch.setenv("no_proxy", "example.com")
    assert Wire("https://tools.example.com", KEY, Logger({})).proxy is None
    monkeypatch.setenv("no_proxy", "")
    monkeypatch.setenv("https_proxy", "socks5://ada:secret-word@proxy.example.com")
    message = told(lambda: Wire("https://tools.example.com", KEY, Logger({})))
    assert message == "HTTPS_PROXY is no address of a proxy. Write it as http://proxy.example.com:8080."


def test_a_worker_that_is_stopped_while_the_runtime_is_away_ends_at_once_and_without_an_error() -> None:
    lines: list[str] = []
    before = signal.getsignal(signal.SIGTERM)
    worker = Worker(address="http://127.0.0.1:1", key=KEY, connection="prices", functions=[ADD], write=lines.append)
    threading.Timer(0.3, worker.stop).start()
    began = time.monotonic()
    worker.run()
    assert time.monotonic() - began < 1
    messages = [json.loads(line)["message"] for line in lines]
    assert messages == ["The worker begins.", "The Runtime does not answer. The worker asks again until it does.", "The worker has ended."]
    assert "nothing listens there" in json.loads(lines[1])["why"]
    assert signal.getsignal(signal.SIGTERM) is before
    assert "This worker has run already" in told(worker.run, RuntimeError)


@contextmanager
def answering(answer: Callable[[socket.socket, int], None]) -> Iterator[str]:
    """A server that gives each connection to this function, with its number."""
    with socket.create_server(("127.0.0.1", 0)) as server:

        def serve() -> None:
            with suppress(OSError):
                for number in itertools.count(1):
                    connection, _ = server.accept()
                    with connection, suppress(OSError):
                        answer(connection, number)

        threading.Thread(target=serve, daemon=True).start()
        yield f"http://127.0.0.1:{server.getsockname()[1]}"
        # wakes the thread that waits for the next connection
        with suppress(OSError):
            server.shutdown(socket.SHUT_RDWR)


def request_on(connection: socket.socket) -> bytes:
    text = b""
    while b"\r\n\r\n" not in text:
        part = connection.recv(65536)
        if not part:
            raise ConnectionResetError
        text += part
    return text


def test_a_stop_cuts_a_request_that_waits_so_that_nothing_is_left_of_the_worker() -> None:
    asked = threading.Event()

    def waits(connection: socket.socket, number: int) -> None:
        request_on(connection)
        asked.set()
        connection.recv(65536)
        connection.recv(65536)

    with answering(waits) as address:
        worker = Worker(address=address, key=KEY, connection="prices", functions=[ADD], at_once=1, write=lambda line: None)
        stopped_when(asked.is_set, worker)
        worker.run()
        time.sleep(0.3)
        assert [thread.name for thread in threading.enumerate() if thread.name.startswith("nexgile-")] == []


def test_a_connection_that_was_closed_while_it_was_quiet_is_no_runtime_that_is_away() -> None:
    lines: list[str] = []
    count = 0

    def one_answer(connection: socket.socket, number: int) -> None:
        nonlocal count
        count = number
        request_on(connection)
        # it does not say that it closes, as a proxy in front of the Runtime does it
        connection.sendall(b'HTTP/1.1 200 OK\r\nContent-Length: 13\r\n\r\n{"call":null}')
        if number == 3:
            worker.stop()

    with answering(one_answer) as address:
        worker = Worker(address=address, key=KEY, connection="prices", functions=[ADD], at_once=1, write=lines.append)
        worker.run()
    assert count == 3
    assert [json.loads(line)["message"] for line in lines] == ["The worker begins.", "The worker has ended."]


def test_no_answer_is_read_without_an_end() -> None:
    lines: list[str] = []

    def floods(connection: socket.socket, number: int) -> None:
        request_on(connection)
        connection.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 99999999999\r\n\r\n")
        while True:
            connection.sendall(b" " * 1_000_000)

    with answering(floods) as address:
        worker = Worker(address=address, key=KEY, connection="prices", functions=[ADD], at_once=1, write=lines.append)
        stopped_when(lambda: len(lines) == 2, worker)
        worker.run()
    assert json.loads(lines[1])["message"] == "The Runtime does not answer. The worker asks again until it does."


def stopped_when(holds: Callable[[], bool], worker: Worker) -> None:
    def wait() -> None:
        end = time.monotonic() + 10
        while not holds() and time.monotonic() < end:
            time.sleep(0.02)
        worker.stop()

    threading.Thread(target=wait).start()


def test_the_program_around_it_can_end_a_worker_in_its_loop() -> None:
    lines: list[str] = []

    async def main() -> None:
        worker = Worker(address="http://127.0.0.1:1", key=KEY, connection="prices", functions=[ADD], write=lines.append)
        running = asyncio.ensure_future(worker.run_async())
        await asyncio.sleep(0.3)
        running.cancel()
        with pytest.raises(asyncio.CancelledError):
            await running

    asyncio.run(main())
    assert json.loads(lines[-1])["message"] == "The worker has ended."


def test_a_worker_outside_of_the_main_thread_leaves_the_signals_alone() -> None:
    worker = Worker(address="http://127.0.0.1:1", key=KEY, connection="prices", functions=[ADD], write=lambda line: None)
    before = signal.getsignal(signal.SIGINT)
    thread = threading.Thread(target=worker.run)
    thread.start()
    time.sleep(0.2)
    assert signal.getsignal(signal.SIGINT) is before
    worker.stop()
    thread.join(5)
    assert not thread.is_alive()


@pytest.mark.skipif(sys.platform != "win32", reason="Ctrl+C reaches a program in another way on Windows")
def test_control_break_on_windows_ends_the_worker_in_order() -> None:
    # Ctrl+C cannot be sent to one program alone there. Ctrl+Break can, and it comes the same way.
    probe = Path(__file__).parent / "probe_worker.py"
    environment = {**os.environ, "NEXGILE_RUNTIME": "http://127.0.0.1:1", "NEXGILE_ACCESS_KEY": KEY}
    flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    with subprocess.Popen([sys.executable, str(probe)], env=environment, stdout=subprocess.PIPE, text=True, creationflags=flags) as child:
        assert child.stdout is not None
        while "does not answer" not in child.stdout.readline():
            pass
        child.send_signal(getattr(signal, "CTRL_BREAK_EVENT", signal.SIGTERM))
        rest = child.stdout.read()
    assert "The worker has ended." in rest


def test_why_nothing_answered_has_no_address_and_no_login() -> None:
    assert why_no_answer(ConnectionRefusedError()) == "nothing listens there (ConnectionRefusedError)"
    assert why_no_answer(OSError("Tunnel connection failed: 407 Proxy Authentication Required")).startswith(
        "the proxy refused the connection with the status 407"
    )
    assert why_no_answer(OSError("http://ada:secret@proxy")) == "the connection failed (OSError)"


def test_a_certificate_that_only_newer_versions_of_python_refuse_says_so() -> None:
    def why(code: int, message: str) -> str:
        error = ssl.SSLCertVerificationError(1, "certificate verify failed")
        error.verify_code, error.verify_message = code, message
        return why_no_answer(error)

    assert why(92, "CA cert does not include key usage extension") == (
        "its certificate is not in order: CA cert does not include key usage extension. Python looks at this from 3.13 on. If the authority "
        "is the one of your company, it needs a new certificate, or the worker Python 3.12 (SSLCertVerificationError)"
    )
    assert (
        why(7, "certificate signature failure")
        == "its certificate is not in order: certificate signature failure (SSLCertVerificationError)"
    )
    assert "SSL_CERT_FILE" in why(19, "self-signed certificate in certificate chain")


# --- The log ------------------------------------------------------------------------------------------------------------------------------


def written(secrets: list[str], write: Callable[[Logger], None]) -> list[dict[str, Any]]:
    lines: list[str] = []
    write(Logger({"worker": "w"}, write=lines.append, hide=hiding(secrets)))
    assert all("\n" not in line for line in lines)
    return [json.loads(line) for line in lines]


def test_the_log_is_one_json_object_in_each_line_with_everything_that_can_be_written() -> None:
    circle: dict[str, Any] = {}
    circle["self"] = circle

    def write(log: Logger) -> None:
        log.info("two\nlines", amount=Decimal("1.10"), day=date(2027, 1, 31), error=TypeError("why"), kinds={"b", "a"})
        log.warning("a circle", circle=circle)
        log.error("no number", share=float("nan"))
        log.info("its own words", message="another one")

    first, second, third, fourth = written([], write)
    assert first["error"] == {"name": "TypeError", "message": "why", "stack": "TypeError: why\n"}
    assert {name: first[name] for name in ("level", "message", "worker", "amount", "day", "kinds")} == {
        "level": "info", "message": "two\nlines", "worker": "w", "amount": "1.10", "day": "2027-01-31", "kinds": ["a", "b"]
    }  # fmt: skip
    assert datetime.fromisoformat(first["time"]).tzinfo is not None
    assert (second["level"], second["message"], second["details"]) == ("warn", "a circle", "cannot be written")
    assert third["details"] == "cannot be written"
    assert fourth["message"] == "another one"


def test_the_log_has_no_secret_however_it_is_written() -> None:
    odd, address, umlaut = 'a"b\\c\nd', "p@ss/w ord", "Schlüssel"
    [line] = written(
        ["pass", "password-1", odd, address, umlaut],
        lambda log: log.info(
            "password-1 and pass", odd=odd, shown=repr({"odd": odd}), url="https://x.test/?key=p%40ss%2Fw%20ord", form="p%40ss%2Fw+ord", inside={"password-1": 1},
            ascii="Schl\\u00fcssel", error=ValueError(odd),
        ),
    )  # fmt: skip
    assert line["message"] == "[hidden] and [hidden]"
    assert (line["odd"], line["shown"], line["inside"]) == ("[hidden]", "{'odd': '[hidden]'}", {"[hidden]": 1})
    assert (line["url"], line["form"]) == ("https://x.test/?key=[hidden]", "[hidden]")
    assert (line["ascii"], line["error"]["message"], line["error"]["stack"]) == ("[hidden]", "[hidden]", "ValueError: [hidden]\n")
    # taking out a secret of three letters would make every line unreadable
    assert written(["the"], lambda log: log.info("the end"))[0]["message"] == "the end"


def test_the_standard_output_of_an_old_console() -> None:
    script = 'from nexgile_adk.worker import Logger; Logger({}).info("Größe 漢字 🧾")'
    for encoding in ("cp1252", "utf-8"):
        out = subprocess.run(
            [sys.executable, "-c", script],
            env={"PYTHONIOENCODING": encoding, "PYTHONPATH": SOURCE, **ROOT},
            capture_output=True,
            check=True,
        )
        assert json.loads(out.stdout.decode(encoding))["message"] == "Größe 漢字 🧾"


SOURCE = str(Path(__file__).parents[1] / "src")
# Python on Windows does not start without it
ROOT = {name: value for name, value in os.environ.items() if name.upper() == "SYSTEMROOT"}
