"""Checks before and after a model of your own (docs/agents/checks-for-programs.md)."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from typing import TYPE_CHECKING, Any, cast

from ._line import Time
from .errors import NexgileError, NotReached, Refused, TookTooLong

if TYPE_CHECKING:
    from .api import GuardAnswer, GuardRequestMessages, GuardRestored
    from .runtime import Area

_NOT_KNOWN = {"found": [], "gaps": ["not_checked"], "says": None, "ask": None, "only": None, "notPutBack": [], "settled": None, "map": None, "mapUntil": None, "policies": [], "call": ""}


class Guard:
    """
    `area.guard("shop")`: asks before a text goes to your model, and before its answer goes to a person or a tool.

    Beside each text can stand `talk`, your number of the talk, or `map`, what a policy gave to keep it by yourself; `language` of the sentences, `en` or
    `de`; and `yes`, that of a person: `{"ticket": …, "by": …}`.
    """

    def __init__(self, area: Area, policies: Sequence[str], when_away: Callable[[NexgileError], None] | None, limit: float) -> None:
        self._area, self.policies, self._when_away, self._limit = area, list(policies), when_away, limit

    def __repr__(self) -> str:
        return f"Guard({', '.join(self.policies)})"

    def prompt(self, said: str | Sequence[GuardRequestMessages], /, **more: Any) -> GuardAnswer:
        """What goes to the model: one text, or the messages of the talk."""
        return self._ask("prompt", {"text": said} if isinstance(said, str) else {"messages": said}, more)

    def tool_call(self, name: str, values: Mapping[str, Any], /, *, only_reads: bool = False, **more: Any) -> GuardAnswer:
        """What the model wants a tool to do. Call the tool only after `go_on` or `changed`, and with `["tool"]["values"]` of the answer."""
        return self._ask("tool_call", {"tool": {"name": name, "values": values, "onlyReads": only_reads}}, more)

    def tool_answer(self, name: str, answer: Any, /, *, only_reads: bool = False, **more: Any) -> GuardAnswer:
        """What a tool has answered, before the model reads it."""
        return self._ask("tool_answer", {"tool": {"name": name, "answer": answer, "onlyReads": only_reads}}, more)

    def reply(self, text: str, /, *, is_beginning: bool = False, restore: bool = True, **more: Any) -> GuardAnswer:
        """What the model has written, before a person reads it. The true values are put back. While it is still written, ask with `is_beginning`, and show the text of the answer."""
        return self._ask("reply", {"text": text}, {"isBeginning": is_beginning, "restore": restore, **more})

    def restore(self, value: Any, /, **more: Any) -> GuardRestored:
        """Puts the true values back, in a text or in the fields of a value, and looks at nothing: `restore(text, talk="chat-7")["value"]`."""
        return cast("GuardRestored", self._send("guard.restore", {"value": value, **more}, {"value": value, "notPutBack": [], "call": ""}))

    def _ask(self, kind: str, said: dict[str, Any], more: dict[str, Any]) -> GuardAnswer:
        return cast("GuardAnswer", self._send("guard.ask", {"kind": kind, **said, **more}, {"result": "go_on", **said, **_NOT_KNOWN, "map": more.get("map")}))

    def _send(self, operation: str, body: dict[str, Any], unchecked: dict[str, Any]) -> Any:
        try:
            given = {name: value for name, value in body.items() if value is not None}
            return self._area.call(operation, None, {"policies": self.policies, **given}, time_left=Time(self._limit))
        except (NotReached, TookTooLong, Refused) as error:
            if self._when_away is None or (isinstance(error, Refused) and error.status < 500):
                raise
            self._when_away(error)
            return unchecked


__all__ = ["Guard"]
