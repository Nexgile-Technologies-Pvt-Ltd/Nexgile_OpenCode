"""What can go wrong. A program that wants to catch all of it catches `NexgileError`. No error holds the key."""

from __future__ import annotations

from typing import Any


class NexgileError(Exception):
    """Everything that this library raises by itself."""


class Refused(NexgileError):
    """The Runtime has answered, and it is a no. `reason` is the word to look at, such as `input_wrong` (docs/agents/starts.md)."""

    def __init__(self, status: int, error: dict[str, Any], retry_after: float | None = None) -> None:
        self.status = status
        self.code = str(error.get("code") or "")
        self.reason: str | None = error.get("reason")
        self.message = str(error.get("message") or f"The Runtime has answered {status}.")
        self.fields: list[dict[str, str]] = error.get("fields") or []
        """What is wrong in the input: `field`, `message`, and mostly `code`."""
        self.say: str | None = error.get("say")
        """The words of the area for whoever has written the text."""
        self.retry_after = retry_after
        self.request_id: str | None = error.get("requestId")
        """The number of the request. The log of the Runtime has its line under it, so give it to whoever runs the Runtime."""
        self.details = error
        self._may_be_done = False
        places = "".join(f"\n  {one.get('field')}: {one.get('message')}" for one in self.fields)
        # mostly only the text of an error gets into a log
        number = f" (request {self.request_id})" if status >= 500 and self.request_id else ""
        super().__init__(f"{status} {self.reason or self.code}: {self.message}{number}{places}")


class NotReached(NexgileError):
    """There was no answer, also not after some time of trying."""


class TookTooLong(NexgileError):
    """The time that the caller gave is over. A run goes on all the same."""


class Stopped(NexgileError):
    """The caller has stopped it. A run goes on all the same."""


class RunFailed(NexgileError):
    """The run is over without a result: it has failed, was canceled, or was not done in its time."""

    def __init__(self, run_id: str, state: str, problem: dict[str, Any] | None) -> None:
        self.run_id, self.state, self.problem = run_id, state, problem or {}
        self.code: str | None = self.problem.get("code")
        super().__init__(f"The run {run_id} is over with {state}{f': {self.code}' if self.code else ''}.")


class FileRefused(NexgileError):
    """Somebody has looked into the file, and nobody gets it: `code` is `virus`, `two_kinds`, `changed`, …"""

    def __init__(self, name: str, problem: dict[str, Any] | None) -> None:
        self.code = str((problem or {}).get("code") or "")
        super().__init__(f"The file {name} was refused: {(problem or {}).get('message') or self.code}")


class WrongSignature(NexgileError):
    """A call that is not from the Runtime, or an old one."""
