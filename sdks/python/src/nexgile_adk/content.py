"""What the content checks of a Runtime do more for the runs of one package::

    from nexgile_adk import agent_package, content

    package = agent_package(
        "refund", version="1.0.0", description="...", owner=role("finance-head"), parts=[refund],
        content_rules=content.rules(
            data=[content.data("name", "birth_date", places=["to_model"], then="hide")],
            own=[content.own("Price list", words=["price list 2027"], places=["to_system"], then="ask")],
            topics=[content.topic("Legal advice", about="How a lawsuit would end, or what to write to a court.", then="refuse")],
            harm=[content.harm("threats", level="medium", then="ask")],
        ),
    )

The rules of the organization and of the area hold beside them, and the stricter one wins. So a package can only add to them.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal, TypeAlias

from nexgile_adk._yaml import Json
from nexgile_adk.errors import WrongPackage
from nexgile_adk.part import written

__all__ = ["ContentRules", "DataRule", "HarmRule", "OwnRule", "Topic", "data", "harm", "own", "rules", "topic"]

Kind: TypeAlias = Literal[
    "card", "iban", "us_ssn", "email", "phone", "secret", "name", "address", "birth_date", "user_name", "tax_id", "national_id", "health_id",
    "passport", "driving_licence", "number_plate", "bank_code", "ip_address", "mac_address", "location",
]  # fmt: skip
Harm: TypeAlias = Literal["hate", "threats", "sexual", "self_harm"]
Where: TypeAlias = Literal["input", "from_outside", "to_model", "to_system"]
"""``input`` is what starts a case, ``from_outside`` what a system gave, ``to_model`` what a model is about to read, ``to_system`` what leaves the Runtime."""
Then: TypeAlias = Literal["note", "hide", "ask", "refuse"]


@dataclass(frozen=True, slots=True)
class DataRule:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class OwnRule:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class Topic:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class HarmRule:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class ContentRules:
    value: Mapping[str, Json]


def data(*kinds: Kind, places: Sequence[Where] | None = None, then: Then) -> DataRule:
    """Personal data, account numbers and keys that the Runtime finds by itself. Without ``places``: everywhere.

    ``note``: it goes on, and the record counts it. ``hide``: a sign takes its place, and an action still gets the value. ``ask``: a person
    decides. ``refuse``: the text does not go on.
    """
    return DataRule(written(kinds=kinds, places=places, then=then))


def own(
    name: str, *, words: Sequence[str] | None = None, pattern: str | None = None, places: Sequence[Where] | None = None, then: Then
) -> OwnRule:
    """Words and a pattern of this package: ``content.own("Customer number", pattern="K-[0-9]{6}", then="hide")``. Without ``places``: everywhere."""
    return OwnRule(written(name=name, words=words, pattern=pattern, places=places, then=then))


def topic(name: str, *, about: str, places: Sequence[Where] | None = None, then: Literal["note", "approval", "refuse"]) -> Topic:
    """A subject that the agents do not hear or speak about. ``about`` says in a sentence or two what belongs to it.

    The model ``judge`` of the area reads it with each text. Without ``places``: only in what leaves the Runtime. ``approval``: the next action
    waits for a person.
    """
    return Topic(written(name=name, about=about, places=places, then=then))


def harm(
    *kinds: Harm,
    level: Literal["low", "medium", "high"] | None = None,
    places: Sequence[Where] | None = None,
    then: Literal["note", "ask", "refuse"],
) -> HarmRule:
    """Texts that can hurt people, from this level on. Without ``level``: every one. Without ``places``: everywhere."""
    return HarmRule(written(kinds=kinds, level=level, places=places, then=then))


def rules(
    *,
    data: Sequence[DataRule] | None = None,
    own: Sequence[OwnRule] | None = None,
    topics: Sequence[Topic] | None = None,
    harm: Sequence[HarmRule] | None = None,
    orders_wait: Literal[True] | None = None,
) -> ContentRules:
    """All of them, for ``agent_package(content_rules=...)``.

    ``orders_wait``: the next action waits for a person when a text holds a sign of a hidden order, such as "ignore your instructions", also
    where the area only notes it.
    """
    return ContentRules(
        written(
            data=_values("data", data, DataRule),
            own=_values("own", own, OwnRule),
            topics=_values("topics", topics, Topic),
            harm=_values("harm", harm, HarmRule),
            orders_wait=orders_wait,
        )
    )


def _values(
    name: str, given: Sequence[object] | None, kind: type[DataRule | OwnRule | Topic | HarmRule]
) -> list[Mapping[str, Json]] | None:
    if given is None:
        return None
    found: list[Mapping[str, Json]] = []
    for one in given:
        if not isinstance(one, kind):
            word = "topic" if name == "topics" else name
            raise WrongPackage(f"{one!r} is no rule for {name}=[...]. content.{word}(...) gives one.")
        found.append(one.value)
    return found
