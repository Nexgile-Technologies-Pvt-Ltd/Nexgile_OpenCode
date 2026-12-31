"""What agents remember about a customer, a person, a case or the area. A program adds to it, finds, changes and deletes."""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Iterator, Mapping
from datetime import datetime
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from .api import MemoryEntry, MemoryFound, MemoryHistory, MemoryResult
    from .runtime import Area

MOST = 100
"""So many entries go in one request."""


def _about(owner: Mapping[str, Any] | None) -> dict[str, Any]:
    if not owner:
        return {}
    if len(owner) > 1:
        raise ValueError('An owner has one name and its value, such as {"customer": "cus-1001"}.')
    ((kind, value),) = owner.items()
    return {"ownerKind": kind, "owner": None if value is True else value}


class Memory:
    """`finance.memory`, for an access key of the kind "Program for the memory" (docs/agents/memory.md)."""

    def __init__(self, area: Area) -> None:
        self._area = area

    def __repr__(self) -> str:
        return f"Memory(of {self._area!r})"

    def put(self, *, owner: Mapping[str, str | bool], kind: str, text: str, key: str, source: str, at: datetime | str | None = None, until: datetime | str | None = None) -> MemoryResult:
        """
        Adds an entry. The same `key` of the same `source` is the same entry: sent again it changes nothing, and with another text it has its next version.
        `is` of the answer says what became of it: `kept`, `changed`, `known`, `waits` for a person, or `refused`, with `why` and a `message`.
        """
        return self.put_all([{"owner": owner, "kind": kind, "text": text, "key": key, "source": source, "at": at, "until": until}])[0]

    def put_all(self, entries: Iterable[Mapping[str, Any]]) -> list[MemoryResult]:
        """Many entries, each with what `put` takes, and what became of each in the same order. When it fails in between, send all of them again: what is there already stays as it is."""
        all_of_them, results = list(entries), []
        for begin in range(0, len(all_of_them), MOST):
            some = [{name: value for name, value in entry.items() if value is not None} for entry in all_of_them[begin : begin + MOST]]
            # each has a key of its own, so the whole request may go twice
            results += self._area.call("memory_entries.put", {}, {"entries": some}, {"Idempotency-Key": str(uuid.uuid4())})["entries"]
        return results

    def entries(self, /, owner: Mapping[str, str | bool] | None = None, **filters: Any) -> Iterator[MemoryEntry]:
        """What this key may read, what was written last first: `entries({"customer": "cus-1001"}, source="CRM")`. `{"customer": True}` is every customer."""
        after: str | None = None
        while True:
            page = self._area.call("memory_entries.list", {**_about(owner), **filters, "after": after})
            yield from page["entries"]
            after = page["next"]
            if after is None:
                return

    def find(self, search: str, owner: Mapping[str, str | bool] | None = None, **filters: Any) -> MemoryFound:
        """The entries that say this, in the same words or in others, the best one first."""
        found: MemoryFound = self._area.call("memory_entries.find", {"search": search, **_about(owner), **filters})
        return found

    def get(self, entry_id: str) -> MemoryHistory:
        """An entry with all its versions."""
        found: MemoryHistory = self._area.call("memory_entries.get", {"entry": entry_id})
        return found

    def change(self, entry: Mapping[str, Any], *, text: str | None = None, kind: str | None = None, at: datetime | str | None = None) -> MemoryResult:
        """Changes an entry as it was read: its `id` and its `version`. `Refused` with the reason `changed` when somebody was faster."""
        to = {name: value for name, value in {"text": text, "kind": kind, "at": at}.items() if value is not None}
        result: MemoryResult = self._area.call("memory_entries.change", {"entry": entry["id"]}, {"version": entry["version"], **to})
        return result

    def delete(self, entry_id: str) -> None:
        """Deletes an entry with all its versions. Its key is free again."""
        self._area.call("memory_entries.delete", {"entry": entry_id})
