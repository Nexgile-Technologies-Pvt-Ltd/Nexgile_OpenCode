"""
The same with `async`: `await finance.start(…)`, `await run.result()`, `async for event in run.events()`.

Each call and each open line has a thread of its own, because Python has no HTTP client of its own that works without one. When a task is canceled,
its line is cut at once.
"""

from __future__ import annotations

import asyncio
import contextlib
import contextvars
import threading
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator, Mapping
from pathlib import Path
from typing import Any, Concatenate, ParamSpec, TypeVar

from ._line import Stop
from .agents import Agent, Pieces, Talk, Task
from .api import GuardAnswer, GuardRestored
from .errors import NexgileError
from .guard import Guard
from .memory import Memory
from .runtime import Area, File, Result, Run, Runtime

P = ParamSpec("P")
T = TypeVar("T")
Self = TypeVar("Self", bound="_Around")
_END = object()


async def _in_thread(work: Callable[[], T]) -> T:
    """The answer of `work`, which runs in a thread of its own. When nobody waits for it any more, its line is cut."""
    loop, stop = asyncio.get_running_loop(), Stop()
    answer: asyncio.Future[T] = loop.create_future()

    def tell(value: T | None, error: BaseException | None) -> None:
        if answer.done():
            return
        if error is None:
            answer.set_result(value)  # type: ignore[arg-type]
        else:
            answer.set_exception(error)

    def go() -> None:
        value, failed = None, None
        try:
            with stop:
                value = work()
        except BaseException as error:
            # a generator says with this one that it is over, and a future does not take it
            failed = RuntimeError("over") if isinstance(error, StopIteration) else error
        # a loop that is closed has nobody who waits
        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(tell, value, failed)

    threading.Thread(target=contextvars.copy_context().run, args=(go,), name="nexgile", daemon=True).start()
    try:
        return await answer
    except asyncio.CancelledError:
        stop()
        raise


class _Around:
    """Something of the client without `async`, whose methods are awaited here."""

    def __init__(self, one: Any) -> None:
        self._one = one

    def __repr__(self) -> str:
        return f"Async{self._one!r}"


def _around(value: Any) -> Any:
    for kind, wrapped in ((Run, AsyncRun), (Task, AsyncTask), (Talk, AsyncTalk), (Agent, AsyncAgent)):
        if isinstance(value, kind):
            return wrapped(value)
    return value


def _awaited(method: Callable[Concatenate[Any, P], Any], _: type[T] | None = None) -> Callable[Concatenate[Any, P], Awaitable[T]]:
    async def call(self: Any, /, *args: P.args, **kwargs: P.kwargs) -> T:
        found: T = _around(await _in_thread(lambda: method(self._one, *args, **kwargs)))
        return found

    call.__doc__, call.__name__ = method.__doc__, method.__name__
    return call


def _each(method: Callable[Concatenate[Any, P], Iterator[T]]) -> Callable[Concatenate[Any, P], AsyncIterator[T]]:
    async def lines(self: Any, /, *args: P.args, **kwargs: P.kwargs) -> AsyncIterator[T]:
        found = method(self._one, *args, **kwargs)
        while (one := await _in_thread(lambda: next(found, _END))) is not _END:
            yield one  # type: ignore[misc]

    lines.__doc__, lines.__name__ = method.__doc__, method.__name__
    return lines


class AsyncRun(_Around):
    @property
    def id(self) -> str:
        return str(self._one.id)

    @property
    def is_new(self) -> bool:
        return bool(self._one.is_new)

    info = _awaited(Run.info, dict[str, Any])
    files = _awaited(Run.files, list[dict[str, Any]])
    result = _awaited(Run.result, Result)
    events = _each(Run.events)


class AsyncTask(_Around):
    def __getattr__(self, name: str) -> Any:
        return getattr(self._one, name)

    answer: Callable[..., Awaitable[AsyncTask]] = _awaited(Task.answer)
    approve: Callable[..., Awaitable[AsyncTask]] = _awaited(Task.approve)
    refuse: Callable[..., Awaitable[AsyncTask]] = _awaited(Task.refuse)
    cancel: Callable[..., Awaitable[AsyncTask]] = _awaited(Task.cancel)
    wait: Callable[..., Awaitable[AsyncTask]] = _awaited(Task.wait)


class AsyncPieces(_Around):
    def __init__(self, one: Pieces) -> None:
        super().__init__(one)

    @property
    def text(self) -> str:
        return str(self._one.text)

    @property
    def task(self) -> AsyncTask | None:
        return None if self._one.task is None else AsyncTask(self._one.task)

    def __aiter__(self) -> AsyncIterator[str]:
        return _each(Pieces.__iter__)(self)


class AsyncTalk(_Around):
    say = _awaited(Talk.say, AsyncTask)

    def stream(self, text: str, files: Mapping[str, str | Path] | None = None, *, message_id: str | None = None, limit: float | None = None) -> AsyncPieces:
        """As `stream` without `async`: `async for piece in talk.stream("Where is my parcel?")`."""
        return AsyncPieces(self._one.stream(text, files, message_id=message_id, limit=limit))


class AsyncAgent(_Around):
    send = _awaited(Agent.send, AsyncTask)
    begin = _awaited(Agent.begin, AsyncTask)
    task = _awaited(Agent.task, AsyncTask)
    fetch_file = _awaited(Agent.fetch_file, bytes)

    def talk(self, context_id: str | None = None) -> AsyncTalk:
        return AsyncTalk(self._one.talk(context_id))


class AsyncMemory(_Around):
    put: Callable[..., Awaitable[Any]] = _awaited(Memory.put)
    put_all: Callable[..., Awaitable[list[Any]]] = _awaited(Memory.put_all)
    find: Callable[..., Awaitable[Any]] = _awaited(Memory.find)
    get: Callable[..., Awaitable[Any]] = _awaited(Memory.get)
    change: Callable[..., Awaitable[Any]] = _awaited(Memory.change)
    delete: Callable[..., Awaitable[None]] = _awaited(Memory.delete)
    entries = _each(Memory.entries)


class AsyncGuard(_Around):
    prompt = _awaited(Guard.prompt, GuardAnswer)
    tool_call = _awaited(Guard.tool_call, GuardAnswer)
    tool_answer = _awaited(Guard.tool_answer, GuardAnswer)
    reply = _awaited(Guard.reply, GuardAnswer)
    restore = _awaited(Guard.restore, GuardRestored)


class AsyncArea(_Around):
    call: Callable[..., Awaitable[Any]] = _awaited(Area.call)
    start = _awaited(Area.start, AsyncRun)
    starts: Callable[[Any], Awaitable[Any]] = _awaited(Area.starts)
    tell = _awaited(Area.tell, int)
    send_file = _awaited(Area.send_file, File)
    link_file = _awaited(Area.link_file, File)
    fetch_file = _awaited(Area.fetch_file, bytes)
    runs = _each(Area.runs)
    follow = _each(Area.follow)

    def run(self, run_id: str) -> AsyncRun:
        return AsyncRun(self._one.run(run_id))

    def agent(self, name: str, *, connections: Mapping[str, str] | None = None) -> AsyncAgent:
        return AsyncAgent(self._one.agent(name, connections=connections))

    @property
    def memory(self) -> AsyncMemory:
        return AsyncMemory(self._one.memory)

    def guard(self, *policies: str, when_away: Callable[[NexgileError], None] | None = None, limit: float = 10) -> AsyncGuard:
        """As `guard` of the area without `async`. `when_away` is called in another thread."""
        return AsyncGuard(self._one.guard(*policies, when_away=when_away, limit=limit))


class AsyncRuntime(_Around):
    """`Runtime` for a program with `async`. It takes the same."""

    def __init__(self, address: str | None = None, access_key: str | Callable[[], str] | None = None, *, proxy: str | None = None, ca_file: str | Path | None = None, patience: float = 120, headers: Mapping[str, str] | None = None) -> None:
        super().__init__(Runtime(address, access_key, proxy=proxy, ca_file=ca_file, patience=patience, headers=headers))

    def area(self, name: str) -> AsyncArea:
        return AsyncArea(self._one.area(name))


__all__ = ["AsyncAgent", "AsyncArea", "AsyncGuard", "AsyncMemory", "AsyncPieces", "AsyncRun", "AsyncRuntime", "AsyncTalk", "AsyncTask"]
