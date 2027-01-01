"""What the content checks of a Runtime do more for the runs of one package::

    from nexgile_adk import agent_package, content

    package = agent_package(
        "refund", version="1.0.0", description="...", owner=role("finance-head"), parts=[refund],
        content_rules=content.rules(
            data=[content.data("name", "birth_date", places=["to_model"], then="hide")],
            hidden_as=content.hidden_as(date="moved"),
            own=[content.own("Price list", words=["price list 2027"], places=["to_system"], then="ask")],
            topics=[content.topic("Legal advice", about="How a lawsuit would end, or what to write to a court.", then="refuse")],
            harm=[content.harm("threats", level="medium", then="ask")],
            only_topics=content.only_topics([content.allowed("Refunds", about="Money back, returns and what is still open")]),
            sense=content.sense(),
            severity=content.severity(medium="ask", of={"card": "critical"}),
            judged=content.judged(
                sets={"gdpr": ["asks-health-data"]},
                own=[content.in_words("Discounts", rule="No discount above 10 percent is promised.", severity="high")],
            ),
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

__all__ = [
    "AllowedTopic", "ContentRules", "DataRule", "HarmRule", "HiddenAs", "Judged", "JudgedRule", "OnlyTopics", "OwnRule", "Sense", "SeverityRules", "Topic", "allowed",
    "data", "harm", "hidden_as", "in_words", "judged", "only_topics", "own", "rules", "sense", "severity", "topic",
]  # fmt: skip

Kind: TypeAlias = Literal[
    "card", "iban", "us_ssn", "email", "phone", "secret", "name", "address", "birth_date", "user_name", "tax_id", "national_id", "health_id",
    "passport", "driving_licence", "number_plate", "bank_code", "ip_address", "mac_address", "location",
    "link", "date", "time", "age", "device_number", "town", "country", "region", "organisation", "job",
]  # fmt: skip
Harm: TypeAlias = Literal["hate", "threats", "sexual", "self_harm"]
Where: TypeAlias = Literal["input", "from_outside", "to_model", "to_system"]
"""``input`` is what starts a case, ``from_outside`` what a system gave, ``to_model`` what a model is about to read, ``to_system`` what leaves the Runtime."""
Then: TypeAlias = Literal["note", "hide", "ask", "refuse"]
Fits: TypeAlias = Literal["note", "say", "ask_again", "refuse"]
"""``say`` and ``ask_again``: the person reads a friendly sentence, and the agent hears nothing. ``note``: the agent answers, and the record says it.
``refuse``: the text does not go on. In a flow the step ends with all but ``note``."""
Severity: TypeAlias = Literal["low", "medium", "high", "critical"]
Follow: TypeAlias = Literal["note", "warn", "ask", "refuse"]
"""``note``: the record says it. ``warn``: it stands on the page Problems too. ``ask``: a person decides. ``refuse``: the text does not go on."""
Says: TypeAlias = str | Mapping[str, str]
"""What the person reads: a text, or one for each language with ``any`` for all others."""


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
class AllowedTopic:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class HiddenAs:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class OnlyTopics:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class Sense:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class SeverityRules:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class JudgedRule:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class Judged:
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
    name: str,
    *,
    words: Sequence[str] | None = None,
    pattern: str | None = None,
    places: Sequence[Where] | None = None,
    then: Then | Literal["by_severity"],
    severity: Severity | None = None,
) -> OwnRule:
    """Words and a pattern of this package: ``content.own("Customer number", pattern="K-[0-9]{6}", then="hide")``. Without ``places``: everywhere.

    ``severity`` says how bad a find is, and with ``then="by_severity"`` the table of ``content.severity(...)`` says what follows.
    """
    return OwnRule(written(name=name, words=words, pattern=pattern, places=places, then=then, severity=severity))


def topic(
    name: str,
    *,
    about: str,
    places: Sequence[Where] | None = None,
    then: Literal["note", "approval", "refuse", "by_severity"],
    severity: Severity | None = None,
) -> Topic:
    """A subject that the agents do not hear or speak about. ``about`` says in a sentence or two what belongs to it.

    The model ``judge`` of the area reads it with each text. Without ``places``: only in what leaves the Runtime. ``approval``: the next action
    waits for a person. ``severity`` and ``by_severity``: as for ``content.own``.
    """
    return Topic(written(name=name, about=about, places=places, then=then, severity=severity))


def harm(
    *kinds: Harm,
    level: Literal["low", "medium", "high"] | None = None,
    places: Sequence[Where] | None = None,
    then: Literal["note", "ask", "refuse"],
) -> HarmRule:
    """Texts that can hurt people, from this level on. Without ``level``: every one. Without ``places``: everywhere."""
    return HarmRule(written(kinds=kinds, level=level, places=places, then=then))


def allowed(name: str, *, about: str, examples: Sequence[str] | None = None) -> AllowedTopic:
    """A topic that the agents speak about: ``content.allowed("Computers", about="Laptops, screens and printers", examples=["My screen stays black"])``."""
    return AllowedTopic(written(name=name, about=about, examples=examples))


def hidden_as(*, date: Literal["moved", "year", "whole"] | None = None, link: Literal["person", "whole"] | None = None) -> HiddenAs:
    """What is left to read of a hidden date or link. Without a word, nothing of it.

    ``date="moved"``: a model reads other days, all of a case moved by the same number of weeks, so seven days stay seven days, and a system gets the
    true ones. ``date="year"``: the year alone. ``link="person"``: only the part of a link that names somebody goes.
    """
    return HiddenAs(written(date=date, link=link))


def only_topics(
    topics: Sequence[AllowedTopic],
    *,
    sure: Literal["loose", "usual", "strict"] | None = None,
    several: Literal["allowed_part", "refuse"] | None = None,
    then: Fits | None = None,
    says: Says | None = None,
    away: Literal["go_on", "wait"] | None = None,
) -> OnlyTopics:
    """The agents speak about these topics alone. Greetings, thanks and answers to a question of the agent always go through.

    The model ``judge`` of the area reads each text, or the search by meaning when there is none. ``sure``: how sure it must be that a text belongs to
    one of them. ``several``: a text about two topics, one of them allowed, is answered for that part, or not at all. Without ``then``: ``say``. Without
    ``says``: a sentence that names the topics. ``away="wait"``: while nobody can say what a text is about, it waits.
    """
    return OnlyTopics(
        written(topics=_values("only_topics", topics, AllowedTopic), sure=sure, several=several, then=then, says=says, away=away)
    )


def sense(*, least: str | None = None, then: Fits | None = None, says: Says | None = None) -> Sense:
    """Texts by which nobody means anything: random letters, the same again and again, broken letters, rows of signs.

    ``least``: from which chance on, from ``"0.5"`` (strict) to ``"0.99"`` (careful); without it ``"0.8"``. Without ``then``: ``ask_again``.
    """
    return Sense(written(least=least, then=then, says=says))


def severity(
    *,
    low: Follow | None = None,
    medium: Follow | None = None,
    high: Follow | None = None,
    critical: Follow | None = None,
    of: Mapping[str, Severity] | None = None,
) -> SeverityRules:
    """What follows from a find of each severity. Without a word: low ``note``, medium ``warn``, high ``ask``, critical ``refuse``.

    ``of``: another severity than the usual one for a kind of value, a sign of a hidden order or a ready question, such as ``{"card": "critical"}``. It
    can only be raised here.
    """
    then = written(low=low, medium=medium, high=high, critical=critical)
    return SeverityRules(written(then=then or None, of=of))


def in_words(
    name: str,
    *,
    rule: str,
    against: Sequence[str] | None = None,
    fine: Sequence[str] | None = None,
    severity: Severity,
    places: Sequence[Where] | None = None,
) -> JudgedRule:
    """A rule that a model reads: ``content.in_words("Discounts", rule="No discount above 10 percent is promised.", severity="high")``.

    ``against``: texts that are against it. The model reads the first three, and how often it is right is measured with all. ``fine``: texts that look
    like it and are fine. Without ``places``: those of ``content.judged(...)``.
    """
    return JudgedRule(written(name=name, rule=rule, against=against, fine=fine, severity=severity, places=places))


def judged(
    *,
    sets: Mapping[str, Sequence[str]] | None = None,
    own: Sequence[JudgedRule] | None = None,
    places: Sequence[Where] | None = None,
    model: str | None = None,
    away: Literal["ask", "go_on"] | None = None,
    most_usd: str | None = None,
    most_seconds: int | None = None,
) -> Judged:
    """What the model ``judge`` of the area looks for in each text. It needs a model, and each text costs a call.

    ``sets``: ready questions of laws and standards, each law with those that are asked, such as ``{"gdpr": ["asks-health-data"]}``. ``own``: rules of
    this package in words. Without ``places``: ``input`` and ``to_system``. ``model``: another role of the models of the area. ``away``: while the model
    is away, too slow, too dear or answers something else, a person decides (also without this), or the text goes on and the record says it.
    ``most_usd`` and ``most_seconds``: for one text at most; without them ``"0.01"`` and 10.
    """
    most = written(usd=most_usd, seconds=most_seconds)
    return Judged(written(sets=sets, own=_values("judged.own", own, JudgedRule), places=places, model=model, away=away, most=most or None))


def rules(
    *,
    data: Sequence[DataRule] | None = None,
    hidden_as: HiddenAs | None = None,
    own: Sequence[OwnRule] | None = None,
    topics: Sequence[Topic] | None = None,
    harm: Sequence[HarmRule] | None = None,
    orders_wait: Literal[True] | None = None,
    only_topics: OnlyTopics | None = None,
    sense: Sense | None = None,
    severity: SeverityRules | None = None,
    judged: Judged | None = None,
) -> ContentRules:
    """All of them, for ``agent_package(content_rules=...)``.

    ``orders_wait``: the next action waits for a person when a text holds a sign of a hidden order, such as "ignore your instructions", also
    where the area only notes it.
    """
    return ContentRules(
        written(
            data=_values("data", data, DataRule),
            hidden_as=_value("hidden_as", hidden_as, HiddenAs),
            own=_values("own", own, OwnRule),
            topics=_values("topics", topics, Topic),
            harm=_values("harm", harm, HarmRule),
            orders_wait=orders_wait,
            only_topics=_value("only_topics", only_topics, OnlyTopics),
            sense=_value("sense", sense, Sense),
            severity=_value("severity", severity, SeverityRules),
            judged=_value("judged", judged, Judged),
        )
    )


def _value(name: str, given: object, kind: type[HiddenAs | OnlyTopics | Sense | SeverityRules | Judged]) -> Mapping[str, Json] | None:
    if given is None:
        return None
    if not isinstance(given, kind):
        raise WrongPackage(f"{given!r} is no rule for {name}=.... content.{name}(...) gives one.")
    return given.value


def _values(
    name: str, given: Sequence[object] | None, kind: type[DataRule | OwnRule | Topic | HarmRule | AllowedTopic | JudgedRule]
) -> list[Mapping[str, Json]] | None:
    if given is None:
        return None
    found: list[Mapping[str, Json]] = []
    for one in given:
        if not isinstance(one, kind):
            word = {"topics": "topic", "only_topics": "allowed", "judged.own": "in_words"}.get(name, name)
            raise WrongPackage(f"{one!r} is no rule for {name}=[...]. content.{word}(...) gives one.")
        found.append(one.value)
    return found
