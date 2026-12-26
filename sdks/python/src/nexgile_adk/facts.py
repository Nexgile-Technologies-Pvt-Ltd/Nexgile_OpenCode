"""What a document says about the things of the company, and how they belong together."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import ClassVar, Literal

from nexgile_adk._yaml import Json
from nexgile_adk.entries import BusinessObject, Link
from nexgile_adk.part import Part, Used, checked_id, place_of_caller, written
from nexgile_adk.resources import Document

__all__ = ["DocumentFacts", "Fact", "Thing", "fact", "facts", "thing"]


class DocumentFacts(Part):
    __slots__ = ()
    kind: ClassVar[str] = "list of facts"
    before: ClassVar[str] = "facts/"
    after: ClassVar[str] = ".yaml"


@dataclass(frozen=True, slots=True)
class Thing:
    value: Mapping[str, Json]
    uses: tuple[Part, ...] = field(default=(), repr=False)


@dataclass(frozen=True, slots=True)
class Fact:
    value: Mapping[str, Json]
    uses: tuple[Part, ...] = field(default=(), repr=False)


def thing(kind: BusinessObject | str, name: str, *, also: Sequence[str] | None = None, about: str | None = None) -> Thing:
    """Something that a document speaks of: ``thing(supplier, "Alder GmbH", also=["Alder"], about="The branch in Hamburg")``.

    ``kind`` is an object of the business map. ``also`` are other names of the same thing in this document, and ``about`` tells it from
    another thing with the same name.
    """
    used = Used()
    return Thing(written(kind=used.id(kind), name=name, also=also, about=about), tuple(used.parts))


def fact(id: str, from_: str, link: Link | str, to: str, words: str, *, state: Literal["draft", "approved"] = "draft") -> Fact:
    """How two things belong together: ``fact("alder-valve", "alder", supplies, "valve-7", "Alder GmbH supplies the valve V-7.")``.

    ``words`` are those of the document, exactly as they stand there. Agents only hear of a fact that is ``approved``: a person has compared it
    with the document.
    """
    used = Used()
    return Fact(written(id=id, from_=from_, link=used.id(link), to=to, words=words, state=state), tuple(used.parts))


def facts(document: Document | str, *, things: Mapping[str, Thing], facts: Sequence[Fact]) -> DocumentFacts:
    """What one document says.

    ::

        supply_facts = facts(
            supply_contract,
            things={"alder": thing(supplier, "Alder GmbH"), "valve-7": thing(part, "Valve V-7")},
            facts=[fact("alder-valve", "alder", supplies, "valve-7", "Alder GmbH supplies the valve V-7.", state="approved")],
        )

    A read with ``call.facts`` and a connection of the kind ``documents`` answers out of them. The same name beside another document is the same
    thing. Nothing names them, so they stand in the package itself.
    """
    used = Used()
    id = used.id(document)
    value = written(id=id, things={name: one.value for name, one in things.items()}, facts=[one.value for one in facts])
    uses = [*used.parts, *(part for one in things.values() for part in one.uses), *(part for one in facts for part in one.uses)]
    return DocumentFacts(checked_id(id, "the facts of a document"), value, place_of_caller(), tuple(uses))
