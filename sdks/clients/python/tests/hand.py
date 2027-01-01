"""
Does with the library what each step of `sdks/clients/tests.json` says: one JSON object on each line of the input, one on each line of the output.
The other languages have the same program. `scripts/agent-clients/run.ts` says what comes and looks at what goes back. With `--async` it does the
same with `await`.
"""

from __future__ import annotations

import asyncio
import base64
import contextvars
import hashlib
import json
import os
import sys
import tempfile
import threading
import traceback
from collections.abc import Callable
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from nexgile_runtime import (
    AsyncRuntime,
    FileRefused,
    NexgileError,
    NotReached,
    Refused,
    RunFailed,
    Runtime,
    Stop,
    Stopped,
    TookTooLong,
    WrongSignature,
    check_webhook,
)

IS_ASYNC = "--async" in sys.argv
Values = dict[str, Any]
kept: dict[str, Any] = {}
heard: dict[str, list[str]] = {}
stops: dict[int, Callable[[], object]] = {}
out = threading.Lock()


def native(value: Any) -> Any:
    """`{ "$amount": "1.10" }` and the like, as somebody writes them in this language."""
    if isinstance(value, list):
        return [native(one) for one in value]
    if not isinstance(value, dict):
        return value
    kinds: dict[str, Callable[[str], Any]] = {"$amount": Decimal, "$time": lambda text: datetime.fromisoformat(text.replace("Z", "+00:00")), "$timeWithoutZone": datetime.fromisoformat, "$day": date.fromisoformat, "$file": kept.__getitem__}
    for name, kind in kinds.items():
        if name in value:
            return kind(value[name])
    return {name: native(one) for name, one in value.items()}


def made_up(size: int = 0, text: str | None = None, base64: str | None = None, **_: Any) -> bytes:
    """The bytes of a made-up file, the same in every language."""
    if text is not None:
        return text.encode()
    return decoded(base64) if base64 is not None else bytes((index * 31 + (index >> 8)) % 251 for index in range(size))


decoded = base64.b64decode


def limits(limitMs: int | None = None, **_: Any) -> Values:
    return {} if limitMs is None else {"limit": limitMs / 1000}


def told(event: Any) -> Values:
    return {"name": event.name, "runId": event.run_id, "number": event.number, "id": event.id, "data": event.data}


def task_of(name: str | None, task: Any) -> Values:
    if name is not None:
        kept[name] = task
    return {"id": task.id, "contextId": task.context_id, "state": task.state, "text": task.text, "data": task.data, "question": task.question, "approval": task.approval, "files": task.files}


def wait(value: Any) -> Any:
    """What a method gives, whether it is awaited or not. The loop of `asyncio` is the one of the thread that asks."""
    return loops.get().run_until_complete(value) if IS_ASYNC and hasattr(value, "__await__") else value


def some(lines: Any, most: int | None = None) -> list[Any]:
    found: list[Any] = []
    if IS_ASYNC:

        async def all_of_them() -> None:
            async for one in lines:
                found.append(one)
                if len(found) == most:
                    break

        loops.get().run_until_complete(all_of_them())
        return found
    for one in lines:
        found.append(one)
        if len(found) == most:
            break
    return found


loops: contextvars.ContextVar[asyncio.AbstractEventLoop] = contextvars.ContextVar("loop")


def do_open(values: Values) -> None:
    keys = values.get("keys")
    access_key = values.get("accessKey") if keys is None else lambda: keys.pop(0) if len(keys) > 1 else keys[0]
    ca_file = None
    if "ca" in values:
        with tempfile.NamedTemporaryFile("w", suffix=".pem", delete=False) as file:
            file.write(values["ca"])
        ca_file = file.name
    more = {"patience": values["patienceMs"] / 1000} if "patienceMs" in values else {}
    try:
        kept[values["as"]] = (AsyncRuntime if IS_ASYNC else Runtime)(values.get("address"), access_key, proxy=values.get("proxy"), ca_file=ca_file, headers=values.get("headers"), **more).area(values["area"])
    finally:
        if ca_file is not None:
            os.remove(ca_file)


def do_start(values: Values) -> Values:
    more = {name: values[name] for name in ("key", "package", "trigger", "webhook", "headers", "connections") if name in values}
    run = kept[values["as"]] = wait(kept[values["on"]].start(values["workflow"], native(values["input"]), **more))
    return {"run": run.id, "isNew": run.is_new}


def do_result(values: Values) -> Values:
    result = wait(kept[values["of"]].result(**limits(**values)))
    return {"runId": result.run_id, "output": result.output, "costUsd": result.cost_usd, "values": result.values}


def do_events(values: Values) -> list[Values]:
    after = {"after": values["after"]} if "after" in values else {}
    return [told(one) for one in some(kept[values["of"]].events(**after, **limits(**values)), values.get("most"))]


def do_follow(values: Values) -> list[Values]:
    more = {name: values[name] for name in ("events", "after", "workflow", "package", "everybody") if name in values}
    return [told(one) for one in some(kept[values["on"]].follow(**more, **limits(**values)), values.get("most"))]


def do_send_file(values: Values) -> Values:
    far: list[int] = []
    sent = kept[values["as"]] = wait(kept[values["on"]].send_file(made_up(**values), values["name"], on_piece=lambda one: far.append(one.sent), goes_on_with=values.get("goesOnWith")))
    return {"id": sent.id, "name": sent.info["name"], "state": sent.info["state"], "far": far}


def do_link_file(values: Values) -> Values:
    sent = kept[values["as"]] = wait(kept[values["on"]].link_file(values["place"], values["path"], **limits(**values)))
    return {"id": sent.id, "name": sent.info["name"], "size": sent.info["size"], "state": sent.info["state"], "linked": sent.info["linked"]}


def do_fetch_file(values: Values) -> Values:
    data = wait(kept[values["on"]].fetch_file(values.get("id") or kept[values["file"]]))
    return {"size": len(data), "digest": hashlib.sha256(data).hexdigest()}


def do_send(values: Values) -> Values:
    with tempfile.TemporaryDirectory() as folder:
        files = {}
        for field, file in values.get("files", {}).items():
            files[field] = Path(folder, file["name"])
            files[field].write_bytes(made_up(**file))
        said = values["text"] if "text" in values else native(values["data"])
        agent = kept[values["on"]].agent(values["agent"], connections=values.get("connections"))
        return task_of(values.get("as"), wait(agent.send(said, files, message_id=values.get("messageId"), context_id=values.get("contextId"), **limits(**values))))


def do_stream(values: Values) -> Values:
    """An answer in pieces: how many came, what they are together, and what counts at the end."""
    answer = kept[values["of"]].stream(values["text"], **limits(**values))
    pieces = some(answer)
    return {"count": len(pieces), "together": "".join(pieces), "text": answer.text, "task": task_of(values.get("as"), answer.task)}


def do_task_file(values: Values) -> str:
    file = {"url": values["url"]} if "url" in values else kept[values["of"]].files[0]
    return bytes(wait(kept[values["on"]].agent(values["agent"]).fetch_file(file))).decode()


def do_guard(values: Values) -> None:
    """Checks for a model of one's own. With `goesOn` the program goes on without them, and what it heard then is kept."""
    said = heard[values["as"]] = list[str]()
    more = {"when_away": lambda error: said.append(type(error).__name__)} if values.get("goesOn") else {}
    kept[values["as"]] = kept[values["on"]].guard(*values["policies"], **more, **limits(**values))


def do_check(values: Values) -> Any:
    guard, what = kept[values["of"]], values["what"]
    names = {"isBeginning": "is_beginning", "onlyReads": "only_reads"}
    more = {names.get(name, name): value for name, value in values.get("more", {}).items()}
    if what == "toolCall":
        return wait(guard.tool_call(values["name"], native(values["values"]), **more))
    if what == "toolAnswer":
        return wait(guard.tool_answer(values["name"], values["answer"], **more))
    if what == "prompt":
        return wait(guard.prompt(values.get("messages") or values["text"], **more))
    return wait(guard.reply(values["text"], **more) if what == "reply" else guard.restore(values["value"], **more))


def do_show(values: Values) -> str:
    """Everything that somebody could write into a log."""
    return "\n".join(f"{one!r}\n{one!s}" for one in (kept[name] for name in values["of"]))


DOES: dict[str, Callable[[Values], Any]] = {
    "open": do_open,
    "start": do_start,
    "run": lambda w: kept.__setitem__(w["as"], kept[w["on"]].run(w["id"])),
    "info": lambda w: wait(kept[w["of"]].info()),
    "result": do_result,
    "events": do_events,
    "files": lambda w: wait(kept[w["of"]].files()),
    "follow": do_follow,
    "tell": lambda w: wait(kept[w["on"]].tell(w["event"], w["key"], w.get("value"))),
    "runs": lambda w: some(kept[w["on"]].runs(**w.get("filters", {})), w.get("most")),
    "starts": lambda w: wait(kept[w["on"]].starts()),
    "call": lambda w: wait(kept[w["on"]].call(w["operation"], w.get("values"), native(w.get("body")), w.get("headers"))),
    "sendFile": do_send_file,
    "linkFile": do_link_file,
    "fetchFile": do_fetch_file,
    "digest": lambda w: hashlib.sha256(made_up(**w)).hexdigest(),
    "send": do_send,
    "begin": lambda w: task_of(w.get("as"), wait(kept[w["on"]].agent(w["agent"]).begin(w["text"] if "text" in w else native(w["data"]), webhook=w.get("webhook"), context_id=w.get("contextId"), **limits(**w)))),
    "task": lambda w: task_of(w.get("as"), wait(kept[w["on"]].agent(w["agent"]).task(w["id"]))),
    "answer": lambda w: task_of(w.get("as"), wait(kept[w["of"]].answer(w["data"]))),
    "approve": lambda w: task_of(w.get("as"), wait(kept[w["of"]].approve())),
    "refuse": lambda w: task_of(w.get("as"), wait(kept[w["of"]].refuse(w["reason"]))),
    "cancel": lambda w: task_of(w.get("as"), wait(kept[w["of"]].cancel())),
    "wait": lambda w: task_of(w.get("as"), wait(kept[w["of"]].wait(**limits(**w)))),
    "taskFile": do_task_file,
    "talk": lambda w: kept.__setitem__(w["as"], kept[w["on"]].agent(w["agent"]).talk(w.get("contextId"))),
    "say": lambda w: task_of(w.get("as"), wait(kept[w["of"]].say(w["text"], **limits(**w)))),
    "stream": do_stream,
    "remember": lambda w: wait(kept[w["on"]].memory.put(**native(w["entry"]))),
    "rememberAll": lambda w: wait(kept[w["on"]].memory.put_all(native(w["entries"]))),
    "entries": lambda w: some(kept[w["on"]].memory.entries(w.get("owner"), **w.get("filters", {})), w.get("most")),
    "find": lambda w: wait(kept[w["on"]].memory.find(w["search"], w.get("owner"), **w.get("filters", {}))),
    "entry": lambda w: wait(kept[w["on"]].memory.get(w["id"])),
    "change": lambda w: wait(kept[w["on"]].memory.change(w["entry"], **native(w["to"]))),
    "forget": lambda w: wait(kept[w["on"]].memory.delete(w["id"])),
    "webhook": lambda w: check_webhook(w["body"].encode(), w["headers"], w["secrets"], now=w["now"]),
    "guard": do_guard,
    "check": do_check,
    "heard": lambda w: heard[w["of"]],
    "show": do_show,
    "stop": lambda w: stops[w["number"]]() and None,
}
KINDS = (Refused, NotReached, TookTooLong, Stopped, RunFailed, FileRefused, WrongSignature, NexgileError)


def failed(error: BaseException) -> Values:
    kind = next((one.__name__ for one in KINDS if isinstance(error, one)), "Stopped" if isinstance(error, asyncio.CancelledError) else "WrongUse" if isinstance(error, (ValueError, TypeError)) else "Unknown")
    names = {"status": "status", "reason": "reason", "code": "code", "fields": "fields", "say": "say", "requestId": "request_id", "state": "state", "runId": "run_id"}
    after = getattr(error, "retry_after", None)
    text = "".join(traceback.format_exception(type(error), error, error.__traceback__)) + repr(error) + repr(vars(error))
    return {"kind": kind, **{name: getattr(error, mine, None) for name, mine in names.items()}, "retryAfterMs": None if after is None else round(after * 1000), "message": str(error), "text": text}


def answer(n: int, what: str, values: Values) -> None:
    def say(said: Values) -> None:
        line = json.dumps({"n": n, **said}, ensure_ascii=False)
        with out:
            sys.stdout.write(line + "\n")
            sys.stdout.flush()

    try:
        if IS_ASYNC:
            loop = asyncio.new_event_loop()
            loops.set(loop)
            stops[n] = lambda: loop.call_soon_threadsafe(lambda: [task.cancel() for task in asyncio.all_tasks(loop)])
            try:
                gives = DOES[what](values)
            finally:
                loop.run_until_complete(loop.shutdown_asyncgens())
                loop.close()
        else:
            stop = stops[n] = Stop()
            with stop:
                gives = DOES[what](values)
        say({"gives": gives})
    except BaseException as error:
        say({"fails": failed(error)})


def main() -> None:
    sys.stdin.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    for line in sys.stdin:
        step = json.loads(line)
        threading.Thread(target=contextvars.Context().run, args=(answer, step["n"], step["do"], step.get("with", {})), daemon=True).start()


main()
