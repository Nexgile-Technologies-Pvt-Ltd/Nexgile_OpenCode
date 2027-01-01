"""Start runs, wait for them, follow them, tell them something, and hand files in and out."""

from __future__ import annotations

import hashlib
import io
import json
import os
import re
import uuid
from collections.abc import Callable, Iterable, Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any, BinaryIO, cast
from urllib.parse import quote

from ._line import BROKEN, Line, Time
from .api import ROUTES
from .errors import FileRefused, NexgileError, NotReached, Refused, RunFailed
from .memory import Memory

if TYPE_CHECKING:
    from .agents import Agent
    from .api import FileInfo, RunInfo, Starts
    from .guard import Guard

PIECE = 1024 * 1024
"""So many bytes of a file go in one request."""


@dataclass(frozen=True)
class Event:
    """Something that happened in a run: `run.done`, `run.failed`, `run.waits`, `step.done`, … New names can come, so leave out what you do not know."""

    name: str
    run_id: str
    number: int
    at: str
    data: dict[str, Any]
    id: str
    """Where to go on after it: `events(after=…)` of its run, or `follow(after=…)`."""


@dataclass(frozen=True)
class Result:
    """What a run has brought out."""

    run_id: str
    output: Any
    cost_usd: str
    values: str
    """`shown`, or why `output` is empty: `hidden`, `other_person`, `conversation`, `deleted`, `too_large`."""


@dataclass(frozen=True)
class FileOnItsWay:
    """How far a file is that is being handed in."""

    file: str
    """Its number, with which a program goes on that has ended meanwhile (`goes_on_with`)."""
    sent: int
    """So many bytes the Runtime has, of `size`."""
    size: int


@dataclass(frozen=True)
class File:
    """A file that was handed in. It stands in the input of a start as it is."""

    id: str
    info: FileInfo

    def __nexgile_json__(self) -> str:
        return self.id


def _named(event: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """The name of an event and what stands in front, for an area whose Runtime gives the plain record (docs/agents/programs.md)."""
    said, kind = event["event"], event["event"]["type"]
    if kind == "run.finished":
        is_done = said["result"] == "done"
        return ("run.done", {"result": "done"}) if is_done else ("run.failed", {"result": said["result"], "code": (said.get("problem") or {}).get("code")})
    if kind in ("approval.asked", "question.asked"):
        what = kind.partition(".")[0]
        return "run.waits", {"for": what, "id": said[f"{what}Id"], "until": said.get("deadline")}
    if kind == "approval.decided":
        return kind, {"id": said["approvalId"], "result": said["result"]}
    if kind == "step.finished":
        return f"step.{said['result']}", {"step": said["step"]}
    return kind, {"step": said["step"]} if "step" in said else {}


class Run:
    """A run that was started. Nothing is asked before a method is called."""

    def __init__(self, area: Area, run_id: str, started: dict[str, Any] | None = None) -> None:
        self._area, self.id = area, run_id
        self.started = started or {}
        """What the start has answered: `isNew`, and `waitsFor` when a budget lets it wait."""

    def __repr__(self) -> str:
        return f"Run({self.id!r})"

    @property
    def is_new(self) -> bool:
        """False: this case, or this `key`, had its run before."""
        return bool(self.started.get("isNew"))

    def info(self) -> RunInfo:
        return cast("RunInfo", self._area.call("runs.get", {"run": self.id}))

    def files(self) -> list[dict[str, Any]]:
        return cast("list[dict[str, Any]]", self._area.call("runs.files", {"run": self.id})["files"])

    def events(self, after: int | str = 0, limit: float | None = None) -> Iterator[Event]:
        """Each event once and in its order, also over a line that breaks, until the run is over. `limit`: so many seconds at most."""
        for number, name, data in self._area.lines("runs.events", {"run": self.id}, str(after), Time(limit)):
            yield Event(name, self.id, data["number"], data["at"], data, number)

    def result(self, limit: float | None = None) -> Result:
        """Waits until the run is over and gives what it has brought out. It raises `RunFailed` when there is nothing, and `TookTooLong` after `limit` seconds."""
        time_left, info = Time(limit), self.info()
        # the end of a run stands behind all that has happened until now. Of one that is over it is among the last
        first = max(0, info["events"] - (100 if info["endedAt"] else 1))
        for after in dict.fromkeys((first, 0)):
            for event in self.events(after, None if limit is None else max(0.0, time_left.left())):
                said = event.data["event"]
                if said["type"] != "run.finished":
                    continue
                if said["result"] != "done":
                    raise RunFailed(self.id, said["result"], said.get("problem"))
                return Result(self.id, said.get("output"), said.get("costUsd", "0"), event.data.get("values", "shown"))
        raise RunFailed(self.id, info["state"], {"code": "record_deleted"})


class Runtime:
    """
    The Agent Runtime of a company.

        finance = Runtime().area("finance")
        run = finance.start("refund", {"letterId": "letter-104"}, key="letter-104")
        print(run.result().output)

    Without `address` and `access_key` it takes the variables NEXGILE_RUNTIME and NEXGILE_ACCESS_KEY. `access_key` can be a function that gives
    it each time. `proxy` is `http://name:password@host:port`; without it, HTTPS_PROXY and NO_PROXY hold. `ca_file` names certificates (PEM) that
    are trusted besides those of the machine. `patience`: so many seconds a request is tried again when nobody answers, or the answer is "later".
    """

    def __init__(self, address: str | None = None, access_key: str | Callable[[], str] | None = None, *, proxy: str | None = None, ca_file: str | Path | None = None, patience: float = 120, headers: Mapping[str, str] | None = None) -> None:
        address = address or os.environ.get("NEXGILE_RUNTIME")
        if not address:
            raise ValueError("Where is the Runtime? Give its address, or put it into the variable NEXGILE_RUNTIME.")
        self._line = Line(address, access_key or os.environ.get("NEXGILE_ACCESS_KEY"), proxy, ca_file, patience, headers or {})

    def __repr__(self) -> str:
        return f"Runtime({self._line.address!r})"

    def area(self, name: str) -> Area:
        """What stands under this name in the settings, such as `finance`. An access key belongs to one area."""
        return Area(self._line, name)


_ROUTES = {name: (method, path) for name, method, path in (line.split(" ") for line in ROUTES.strip().split("\n"))}


class Area:
    """One area of a Runtime, for whoever holds a key of it."""

    def __init__(self, line: Line, name: str) -> None:
        self.line, self.name = line, name
        self.memory = Memory(self)
        """What agents remember about a customer, a person, a case or the area."""

    def __repr__(self) -> str:
        return f"Area({self.name!r} of {self.line.address!r})"

    def route(self, operation: str, values: Mapping[str, Any]) -> tuple[str, str, dict[str, Any]]:
        """The method and the path of a route, and what of the values stands in its query."""
        if operation not in _ROUTES:
            raise ValueError(f"There is no route {operation} that a program may call.")
        method, path = _ROUTES[operation]
        query = dict(values)
        for name in re.findall(r"\{(\w+)\}", path):
            value = self.name if name == "area" else query.pop(name, None)
            if value in (None, ""):
                raise ValueError(f"{operation} needs {name}.")
            path = path.replace(f"{{{name}}}", quote(str(value), safe=""))
        return method, path, query

    def call(self, operation: str, values: Mapping[str, Any] | None = None, body: Any = None, headers: Mapping[str, str] | None = None, *, time_left: Time | None = None) -> Any:
        """
        Any route that a program may call (docs/agents/runtime-openapi.json): `call("schedules.list", {"search": "month"})`. A POST is sent again after
        a line that broke only when it has the header `Idempotency-Key`.
        """
        method, path, query = self.route(operation, values or {})
        return self.line.ask(method, path, query, body, headers, time_left=time_left)

    # ── runs ─────────────────────────────────────────────────────────────

    def start(self, workflow: str, input: Mapping[str, Any] | None = None, *, key: str | None = None, package: str | None = None, trigger: str | None = None, webhook: Mapping[str, Any] | None = None, headers: Mapping[str, str] | None = None, connections: Mapping[str, str] | None = None) -> Run:
        """
        Starts a run. The same `key` is the same start for 30 days, such as the number of the letter. Without one the library makes one, so that a
        line that breaks makes no second run. `headers` go on to the systems (docs/agents/starts.md). `connections` says which one to work with, where
        an administrator has set up several under one name: `{"supplier": "south"}` (docs/agents/connection-choices.md).
        """
        body = {"input": input or {}, "package": package, "trigger": trigger, "webhook": webhook, "connections": None if connections is None else dict(connections)}
        name = {"Idempotency-Key": key or str(uuid.uuid4())}
        started = self.call("runs.start", {"workflow": workflow}, {k: v for k, v in body.items() if v is not None}, {**(headers or {}), **name})
        return Run(self, started["runId"], started)

    def run(self, run_id: str) -> Run:
        """A run that was started before."""
        return Run(self, run_id)

    def runs(self, /, **filters: Any) -> Iterator[dict[str, Any]]:
        """The runs of the area, the newest first: `runs(state="failed", workflow="refund")`."""
        while True:
            page = self.call("runs.list", filters)
            yield from page["runs"]
            if page.get("next") is None:
                return
            filters = {**filters, "before": page["next"]}

    def starts(self) -> Starts:
        """What can be started in the area."""
        return cast("Starts", self.call("starts.list"))

    def follow(self, events: Iterable[str] = ("run.done", "run.failed"), *, after: str | None = None, workflow: str | None = None, package: str | None = None, everybody: bool = False, limit: float | None = None) -> Iterator[Event]:
        """What happens in all runs that this key has started, or `everybody`. It does not end by itself. Keep the `id` of the last event, and give it as `after`."""
        query = {"events": ",".join(events) or None, "workflow": workflow, "package": package, "of": "all" if everybody else None}
        for number, name, data in self.lines("events.follow", query, after, Time(limit)):
            yield Event(name, data["run"], data["number"], data["at"], data, number)

    def lines(self, operation: str, values: Mapping[str, Any], after: str | None, time_left: Time) -> Iterator[tuple[str, str, dict[str, Any]]]:
        """The events of an open line, or of pages where the Runtime opens none. After a break it goes on behind the last one."""
        (method, path, query), broken = self.route(operation, values), 0
        while True:
            headers = {"Accept": "text/event-stream", **({} if after is None else {"Last-Event-ID": after})}
            asked = {**query, "after": after}
            pause = 1.0
            try:
                with self.line.open(method, path, asked, None, headers, time_left=time_left) as answer:
                    if answer.status == 204:
                        return
                    if answer.kind == "text/event-stream":
                        for number, name, text in answer.events():
                            broken, after = 0, number if number is not None else after
                            if name != "alive" and text:
                                yield after or "", name, json.loads(text)
                            if time_left.left() <= 0:
                                break
                    else:
                        page, broken = answer.json(), 0
                        for event in page["events"]:
                            after = str(event.get("id") or event["number"])
                            name, words = (event["type"], {}) if "id" in event else _named(event)
                            yield after, name, {**event, **words}
                        if not page["more"] and page.get("state") in ("done", "failed", "canceled", "overdue"):
                            return
                        after = page.get("last") or after
                        pause = 0.0 if page["more"] else 2.0
            except BROKEN as error:
                broken += 1
                if broken > 20:
                    raise NotReached(f"The line to {self.line.address} breaks again and again: {type(error).__name__}") from None
            self.line.broke(time_left)
            time_left.sleep(pause)

    def tell(self, event: str, key: str, value: Mapping[str, Any] | None = None, *, idempotency_key: str | None = None) -> int:
        """Brings an event to the runs that wait for it, and says how many did. 0: nobody keeps it, so bring it again later."""
        body = {"event": event, "key": key, "value": value or {}}
        return int(self.call("events.tell", None, body, {"Idempotency-Key": idempotency_key or str(uuid.uuid4())})["heard"])

    # ── files ────────────────────────────────────────────────────────────

    def send_file(self, source: str | Path | bytes | BinaryIO, name: str | None = None, *, limit: float = 600, on_piece: Callable[[FileOnItsWay], object] | None = None, goes_on_with: str | None = None) -> File:
        """Hands in a file in pieces, goes on after a break, and waits until somebody has looked into it. `FileRefused` when nobody gets it.

        `on_piece` is called as soon as the Runtime knows the file, and after each piece: for a bar that shows how far it is. `goes_on_with` is the number of a file that
        an earlier program has begun to hand in: it goes on behind what is there. After a day the Runtime has deleted it.
        """
        if isinstance(source, (str, Path)):
            with open(source, "rb") as opened:
                return self.send_file(opened, name or os.path.basename(source), limit=limit, on_piece=on_piece, goes_on_with=goes_on_with)
        if isinstance(source, bytes):
            source = io.BytesIO(source)
        name, time_left = name or "file", Time(limit)
        begins = source.tell()
        if goes_on_with is None:
            digest = hashlib.sha256()
            while piece := source.read(PIECE):
                digest.update(piece)
            size = source.tell() - begins
            info = self.call("files.begin", {"name": name, "size": size, "digest": digest.hexdigest()}, b"", {**_BYTES, "Idempotency-Key": str(uuid.uuid4())}, time_left=time_left)
        else:
            size = source.seek(0, os.SEEK_END) - begins
            info = self.call("files.get", {"file": goes_on_with}, time_left=time_left)
            if info["size"] != size:
                raise ValueError(f"The file {goes_on_with} has {info['size']} bytes, and this one {size}: it is another one.")
        file = {"file": info["id"]}
        tell = on_piece or (lambda _: None)
        tell(FileOnItsWay(info["id"], info["received"], size))
        while info["state"] == "coming" and info["received"] < size:
            source.seek(begins + info["received"])
            piece = source.read(PIECE)
            try:
                info = self.call("files.go_on", {**file, "from": info["received"]}, piece, _BYTES, time_left=time_left)
            except Refused as error:
                # more of it is there than we have heard
                if error.reason != "other_place":
                    raise
                info = self.call("files.get", file, time_left=time_left)
            tell(FileOnItsWay(info["id"], info["received"], size))
        return self._looked_at(name, info, time_left)

    def link_file(self, place: str, path: str, *, limit: float = 600) -> File:
        """Hands in a file by the way to it in a system that the area knows.

        `place` is the name that the area has for the system, and `path` is the way to the file below that place, or its whole address. One that is larger than the
        area takes stays there, and a run reads only the parts that it needs. While the system is away, it is asked again.
        """
        time_left = Time(limit)
        # asked twice, there is one link more, and no run begins with it
        info = self.call("files.link", {}, {"place": place, "path": path}, {"Idempotency-Key": str(uuid.uuid4())}, time_left=time_left)
        return self._looked_at(info["name"], info, time_left)

    def _looked_at(self, name: str, info: dict[str, Any], time_left: Time) -> File:
        while info["state"] in ("coming", "waiting"):
            time_left.sleep(1)
            info = self.call("files.get", {"file": info["id"]}, time_left=time_left)
        if info["state"] == "refused":
            raise FileRefused(name, info["problem"])
        return File(info["id"], info)

    def fetch_file(self, file: str | File, to: str | Path | None = None) -> bytes:
        """The bytes of a file. With `to` they are written there, when all of them have come, and the answer is empty."""
        values = {"file": file if isinstance(file, str) else file.id}
        return self.fetch_path(self.route("files.content", values)[1], self.call("files.get", values)["digest"], to)

    def fetch_path(self, path: str, digest: str | None, to: str | Path | None) -> bytes:
        for _ in range(8):
            part = io.BytesIO() if to is None else open(f"{to}.part", "wb")  # noqa: SIM115
            found = hashlib.sha256()
            try:
                with part, self.line.open("GET", path, headers={"Accept": "*/*"}) as answer:
                    while piece := answer.response.read(PIECE):
                        found.update(piece)
                        part.write(piece)
                    if digest is None or found.hexdigest() == digest:
                        if isinstance(part, io.BytesIO):
                            return part.getvalue()
                        part.close()
                        os.replace(f"{to}.part", to or "")
                        return b""
            except BROKEN:
                self.line.broke(Time(None))
            finally:
                if to is not None and os.path.exists(f"{to}.part"):
                    os.remove(f"{to}.part")
        raise NotReached(f"The file did not come whole from {self.line.address}.")

    def agent(self, name: str, *, connections: Mapping[str, str] | None = None) -> Agent:
        """
        A workflow or an agent that an administrator has opened for other platforms (docs/agents/asked-by-others.md): for questions, approvals and
        conversations. `connections` holds for everything that is begun with it, as with `start`.
        """
        from .agents import Agent

        return Agent(self, name, connections)

    def guard(self, *policies: str, when_away: Callable[[NexgileError], None] | None = None, limit: float = 10) -> Guard:
        """
        Checks for a program with a model of its own (docs/agents/checks-for-programs.md), by one or several policies of the area: `finance.guard("shop").prompt(text)`.

        So many seconds an answer is waited for. When the Runtime does not answer in time, or with a 500, the call raises, and nothing goes on
        unchecked. With `when_away` what was given goes on as it is, with `not_checked` among its `gaps`, and this function hears why, so that somebody
        can note it. A no of the Runtime always raises.
        """
        from .guard import Guard

        return Guard(self, policies, when_away, limit)


_BYTES = {"Content-Type": "application/octet-stream"}

__all__ = ["Area", "Event", "File", "Result", "Run", "Runtime"]
