"""Questions, approvals and conversations, over the open protocol A2A. In the name of a person, the `access_key` is a token of the sign-in service."""

from __future__ import annotations

import base64
import json
import uuid
from collections.abc import Mapping
from pathlib import Path
from typing import TYPE_CHECKING, Any
from urllib.parse import quote, urlsplit

from ._line import BROKEN, Time
from .errors import Refused

if TYPE_CHECKING:
    from .runtime import Area

SETTLED = ("input-required", "completed", "failed", "canceled", "rejected")
_VERSION = {"A2A-Version": "1.0"}


class Task:
    """Something that an agent was asked, as it was when it was read last. `answer`, `approve`, `refuse` and `wait` give it as it is then."""

    def __init__(self, agent: Agent, raw: dict[str, Any]) -> None:
        self._agent = agent
        self.raw = raw
        self.id: str = raw["id"]
        self.context_id: str = raw["contextId"]
        self.state: str = raw["status"]["state"].removeprefix("TASK_STATE_").lower().replace("_", "-")
        """`submitted`, `working`, `input-required`, `completed`, `failed` or `canceled`."""
        said = [*(part for made in raw.get("artifacts", []) for part in made["parts"])] or raw["status"].get("message", {}).get("parts", [])
        self.text = "\n\n".join(part["text"] for part in said if "text" in part)
        """What it answers, asks, or says about its end."""
        self.data: dict[str, Any] = {}
        for part in said:
            self.data.update(part.get("data") or {})
        self.question: dict[str, Any] | None = self.data if "question" in self.data and self.state == "input-required" else None
        """What the person is asked: `title` and the fields as `form`."""
        self.approval: dict[str, Any] | None = self.data if "approval" in self.data and self.state == "input-required" else None
        """What waits for a yes: `title`, `action`, `amount`, `input`."""
        self.files = [{"name": part.get("filename") or "file", "type": part.get("mediaType"), "url": part["url"]} for part in said if "url" in part]

    def __repr__(self) -> str:
        return f"Task({self.id!r}, state={self.state!r})"

    def answer(self, data: Mapping[str, Any]) -> Task:
        """Answers the question with its fields."""
        return self._agent.send(data, task=self)

    def approve(self) -> Task:
        return self._decide({"answer": "yes"})

    def refuse(self, reason: str) -> Task:
        return self._decide({"answer": "no", "reason": reason})

    def _decide(self, said: dict[str, str]) -> Task:
        if self.approval is None:
            raise ValueError("Nothing waits for a yes here.")
        return self._agent.send({"approval": self.approval["approval"], **said}, task=self)

    def cancel(self) -> Task:
        return Task(self._agent, self._agent.ask("POST", f"/tasks/{quote(self.id)}:cancel", {}))

    def wait(self, limit: float | None = None) -> Task:
        """The task when it is over, or asks the person something."""
        time_left = Time(limit)
        while True:
            now = Task(self._agent, self._agent.ask("GET", f"/tasks/{quote(self.id)}", time_left=time_left))
            if now.state in SETTLED:
                return now
            try:
                with self._agent.open("POST", f"/tasks/{quote(self.id)}:subscribe", {}, {"Accept": "text/event-stream"}, time_left) as answer:
                    for _, _, text in answer.events():
                        # it begins with the task as it is now, and that can be another one than what we know
                        if json.loads(text).get("task", {}).get("status", {}).get("state") != now.raw["status"]["state"] or time_left.left() <= 0:
                            break
            except BROKEN:
                pass
            except Refused as refused:
                # it was over before the line was there
                if refused.status not in (400, 409):
                    raise
            self._agent.area.line.broke(time_left)
            time_left.sleep(0.2)


class Agent:
    """What stands under "They ask ours" in the Console. It wants the key of a platform that asks our agents, or a token of the sign-in service."""

    def __init__(self, area: Area, name: str) -> None:
        self.area, self.name = area, name

    def __repr__(self) -> str:
        return f"Agent({self.name!r})"

    def send(self, said: str | Mapping[str, Any], files: Mapping[str, str | Path] | None = None, *, message_id: str | None = None, task: Task | None = None, context_id: str | None = None, limit: float | None = None) -> Task:
        """Hands words or the fields of the input to the agent, and waits until it is done or asks something. The same `message_id` is the same request."""
        parts: list[dict[str, Any]] = [{"text": said} if isinstance(said, str) else {"data": dict(said)}]
        for field, file in (files or {}).items():
            parts.append({"raw": base64.b64encode(Path(file).read_bytes()).decode(), "filename": Path(file).name, "metadata": {"field": field}})
        message = {"messageId": message_id or str(uuid.uuid4()), "role": "ROLE_USER", "parts": parts}
        if task is not None:
            message["taskId"] = task.id
        if context_id is not None:
            message["contextId"] = context_id
        time_left = Time(limit)
        sent = self.ask("POST", "/message:send", {"message": message, "configuration": {"returnImmediately": True}}, time_left=time_left)
        now = Task(self, sent["task"])
        return now if now.state in SETTLED else now.wait(None if limit is None else max(0.0, time_left.left()))

    def task(self, task_id: str) -> Task:
        """A task that was begun before."""
        return Task(self, self.ask("GET", f"/tasks/{quote(task_id)}"))

    def talk(self, context_id: str | None = None) -> Talk:
        """A conversation. The agent knows what was said in it."""
        return Talk(self, context_id)

    def fetch_file(self, file: Mapping[str, Any], to: str | Path | None = None) -> bytes:
        """The bytes of one of the `files` of a task."""
        address = urlsplit(str(file["url"]))
        path = f"{address.path}{'?' + address.query if address.query else ''}"
        before, below = urlsplit(self.area.line.address), f"/a2a/{quote(self.area.name)}/"
        if address.hostname != before.hostname or below not in path:
            raise ValueError("This file does not lie at the Runtime that is asked here, so nobody shows it the key.")
        return self.area.fetch_path(path[path.index(below) :], None, to)

    def open(self, method: str, below: str, body: Any = None, headers: Mapping[str, str] | None = None, time_left: Time | None = None) -> Any:
        path = f"/a2a/{quote(self.area.name, safe='')}/{quote(self.name, safe='')}{below}"
        return self.area.line.open(method, path, None, body, {**_VERSION, "Idempotency-Key": str(uuid.uuid4()), **(headers or {})}, time_left=time_left)

    def ask(self, method: str, below: str, body: Any = None, *, time_left: Time | None = None) -> Any:
        path = f"/a2a/{quote(self.area.name, safe='')}/{quote(self.name, safe='')}{below}"
        return self.area.line.ask(method, path, None, body, {**_VERSION, "Idempotency-Key": str(uuid.uuid4())}, time_left=time_left)


class Talk:
    """A conversation with an agent, in the name of a person."""

    def __init__(self, agent: Agent, context_id: str | None) -> None:
        self._agent = agent
        self.context_id = context_id

    def say(self, text: str, limit: float | None = None) -> Task:
        """What the agent answers: `print(talk.say("Where is my parcel?").text)`."""
        answered = self._agent.send(text, context_id=self.context_id, limit=limit)
        self.context_id = answered.context_id
        return answered


__all__ = ["Agent", "Talk", "Task"]
