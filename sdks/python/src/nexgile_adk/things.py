"""What lies in several sources: things, the rules that make one common key of the keys that stand there, matches of two lists that have no number in
common, and the words of the company.

::

    from nexgile_adk import things

    customer = things.thing("customer", in_={"crm": things.part(account, "account_no", things.key_rule(strip="C-", zeros="none"))}, ...)
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import ClassVar, Literal, TypeAlias

from nexgile_adk._yaml import Json
from nexgile_adk.entries import (
    Approved,
    BusinessObject,
    KeyRule,
    MissingPartners,
    Number,
    Source,
    State,
    Thing,
    head_of,
    rest_of,
)
from nexgile_adk.part import Day, Owner, Part, Used, place_of_caller, written

__all__ = [
    "BusinessYear",
    "KeyRule",
    "Match",
    "MatchSide",
    "MissingPartners",
    "Thing",
    "ThingPart",
    "Word",
    "WorkingDays",
    "business_year",
    "compared",
    "key_rule",
    "match",
    "missing",
    "part",
    "side",
    "thing",
    "word",
    "working_days",
]

Key: TypeAlias = str | Sequence[str]


def key_rule(
    *,
    capitals: bool = False,
    strip: str | None = None,
    strip_end: str | None = None,
    after: str | None = None,
    before: str | None = None,
    only: Literal["digits", "letters_and_digits"] | None = None,
    zeros: Literal["none"] | int | None = None,
    values: Mapping[str, str] | None = None,
    join: str | None = None,
    by_field: Mapping[str, KeyRule] | None = None,
) -> KeyRule:
    """How a key of a source becomes the common one: ``key_rule(strip="C-", zeros="none")`` makes ``4711`` of ``C-004711``.

    Everything is done in the order in which it stands here, whatever the order in the code. ``zeros`` takes the zeros in front off, or puts
    some there until the key has so many signs. ``values`` is a fixed table: ``{"D": "DE"}``. For a key of several fields, ``join`` stands
    between them, and ``by_field`` has a rule for one of them alone.
    """
    table = None if values is None else [{"from": old, "to": new} for old, new in values.items()]
    each = None if by_field is None else {name: rule.value for name, rule in by_field.items()}
    return KeyRule(
        written(
            capitals=True if capitals else None, strip=strip, strip_end=strip_end, after=after, before=before, only=only, zeros=zeros, values=table,
            join=join, by_field=each,
        )
    )  # fmt: skip


def missing(*, beside: int | None = None, no_number: int | None = None) -> MissingPartners:
    """What an answer does when rows have no partner in the other source, in whole percents of these rows: ``missing(beside=5, no_number=40)``.

    From more than ``beside`` on, which is 2 when nothing is said, it stands beside the number and not only below the answer. From more than
    ``no_number`` on, which is 20 when nothing is said, there is no number. With 100 there is always one.
    """
    return MissingPartners(written(beside=beside, no_number=no_number))


class Match(Part):
    __slots__ = ()
    kind: ClassVar[str] = "match"
    before: ClassVar[str] = "ontology/matches/"
    after: ClassVar[str] = ".yaml"


@dataclass(frozen=True, slots=True)
class ThingPart:
    source: str | None
    object: BusinessObject | str
    value: Mapping[str, Json]
    match: Match | None = None


def part(
    object: BusinessObject | str,
    key: Key,
    rule: KeyRule | None = None,
    *,
    source: str | None = None,
    moved_to: str | None = None,
    first_by: str | None = None,
    match: Match | str | None = None,
    missing: MissingPartners | None = None,
    fields: Mapping[str, str] | None = None,
) -> ThingPart:
    """What a thing is in one source, and the field that holds its key there: ``part(account, "account_no", key_rule(strip="C-"))``.

    ``key`` is a list when the key takes several fields. ``source`` names the connection when the part has another name. ``moved_to``
    is the field with the new number of a row that got another one: such a row belongs to the thing with that number, and is none of its own.
    ``first_by`` is the field with the day or the time by which one of several rows of a thing is the first, and only that one counts. ``match``
    stands in place of a rule where this source has no number of the others: the :func:`match` that finds the same ones by name, address and
    phone. ``missing`` says what an answer does when rows here have no partner in the other sources. ``fields`` is for fields that have another name here than in the thing: ``{"name": "account_name"}``.
    """
    return ThingPart(
        source,
        object,
        {
            **written(key=key),
            **({} if rule is None else rule.value),
            **written(
                moved_to=moved_to,
                first_by=first_by,
                match=match.id if isinstance(match, Match) else match,
                missing=None if missing is None else missing.value,
                fields=fields,
            ),
        },
        match if isinstance(match, Match) else None,
    )


def thing(
    id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    in_: Mapping[str, ThingPart],
    leading: str | None = None,
    leads: Mapping[str, str] | None = None,
    state: State = "draft",
    source: Source | Sequence[Source],
    owner: Owner,
    valid_from: Day,
    valid_until: Day | None = None,
    approved: Approved | None = None,
    company_map: str | None = None,
) -> Thing:
    """One thing that lies in several sources, such as the customer of the CRM and of the ERP.

    ::

        customer = thing(
            "customer",
            in_={
                "crm": part(account, "account_no", key_rule(strip="C-", zeros="none"), fields={"name": "account_name"}),  # C-004711 becomes 4711
                "erp": part(kna1, "kunnr", key_rule(zeros="none")),  # 0000004711 becomes 4711
            },
            leading="crm", leads={"name": "crm", "country": "erp"},
            source=source("person", "The head of sales"), owner=role("sales-head"), valid_from="2027-01-01",
        )

    ``in_`` has a part for each source, by the name of its connection. ``leading`` is the part that says which ones there are, and ``leads`` says
    for a field that several parts have which one of them counts.
    """
    used = Used()
    parts = {name: {**written(source=one.source, object=used.id(one.object)), **one.value} for name, one in in_.items()}
    for one in in_.values():
        used.id(one.match)
    value = {
        **head_of(id, "a thing", title, description),
        **written(in_=parts, leading=leading, leads=leads),
        **rest_of(state, source, owner, valid_from, valid_until, approved, company_map),
    }
    return Thing(id, value, place_of_caller(), tuple(used.parts))


@dataclass(frozen=True, slots=True)
class MatchSide:
    object: BusinessObject | str
    changed: str | None


MatchField: TypeAlias = Literal["name", "street", "postalCode", "town", "country", "phone", "mail", "born", "number"]


def side(object: BusinessObject | str, *, changed: str | None = None) -> MatchSide:
    """One of the two lists of a match. ``changed`` is the field that says when a record was changed last: by it the company map asks each night
    only for what is new, and a Runtime does not need it.
    """
    return MatchSide(object, changed)


def compared(as_: MatchField, from_: Sequence[str], to: Sequence[str]) -> Mapping[str, Json]:
    """What is compared, with the fields of both sides: ``compared("name", ["first_name", "last_name"], ["company"])``.

    Several fields are read as one, in this order.
    """
    return written(as_=as_, from_=list(from_), to=list(to))


def match(
    id: str,
    *,
    title: str,
    description: str | None = None,
    from_: MatchSide,
    to: MatchSide,
    compare: Sequence[Mapping[str, Json]],
    sure: str | None = None,
    look: str | None = None,
    state: State = "draft",
    source: Source | Sequence[Source],
    owner: Owner,
    valid_from: Day,
    valid_until: Day | None = None,
    approved: Approved | None = None,
    company_map: str | None = None,
) -> Match:
    """Two lists whose records have no number in common, such as the callers of the support and the accounts of the CRM.

    ::

        callers = match(
            "callers-and-accounts", title="Callers and accounts", from_=side(caller), to=side(account),
            compare=[compared("name", ["name"], ["company"]), compared("town", ["town"], ["town"])],
            source=source("person", "The head of the support"), owner=role("support-head"), valid_from="2027-01-01",
        )

    What it finds is found for each question, with the rights of whoever asks. At least the name, the phone, the mail address or a number is
    compared. From ``sure`` on, which is ``"0.92"`` when nothing is said, two records are the same thing. From ``look`` on, which is ``"0.6"``,
    somebody should look, and below it they are two things.
    """
    used = Used()
    value = {
        **head_of(id, "a match", title, description),
        **written(
            from_=written(object=used.id(from_.object), changed=from_.changed),
            to=written(object=used.id(to.object), changed=to.changed),
            compare=list(compare),
            sure=sure,
            look=look,
        ),
        **rest_of(state, source, owner, valid_from, valid_until, approved, company_map),
    }
    return Match(id, value, place_of_caller(), tuple(used.parts))


@dataclass(frozen=True, slots=True)
class BusinessYear:
    value: Mapping[str, Json]


def business_year(begins_in: int, *, called_after: Literal["start", "end"] | None = None) -> BusinessYear:
    """The year by which the company counts begins on the first day of this month: ``business_year(10, called_after="end")`` begins in October.

    ``called_after`` says which one people mean by "business year 2026": the one that begins in 2026 (``start``) or the one that ends in it
    (``end``). Without it both years have to be said: 2025/26.
    """
    return BusinessYear(written(begins_in=begins_in, called_after=called_after))


@dataclass(frozen=True, slots=True)
class WorkingDays:
    value: Mapping[str, Json]


def working_days(
    *,
    week: Sequence[Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]] | None = None,
    holidays: str | None = None,
    days_off: Sequence[Day] | None = None,
) -> WorkingDays:
    """The days on which the company works: ``working_days(holidays="de-be", days_off=["2026-12-24", "2026-12-31"])``.

    ``week`` has the days of the week, from Monday to Friday without it. ``holidays`` is a country or a region whose public holidays are left
    out, and ``days_off`` are the days on which the company is closed beside them. ``working_days_between(start, end)`` in a question or in a
    number of the map counts these days.
    """
    return WorkingDays(written(week=week, holidays=holidays, days_off=days_off))


class Word(Part):
    __slots__ = ()
    kind: ClassVar[str] = "word"
    before: ClassVar[str] = "ontology/words/"
    after: ClassVar[str] = ".yaml"


def word(
    id: str,
    *,
    title: str,
    description: str,
    also: Sequence[str] | None = None,
    avoid: Sequence[str] | None = None,
    language: str | None = None,
    stands_for: Thing | Number | None = None,
    year: BusinessYear | None = None,
    days: WorkingDays | None = None,
    state: State = "draft",
    source: Source | Sequence[Source],
    owner: Owner,
    valid_from: Day,
    valid_until: Day | None = None,
    approved: Approved | None = None,
    company_map: str | None = None,
) -> Word:
    """A word of the company: what people say, what they mean by it, and which thing or number it stands for.

    ::

        customers = word(
            "customer", title="Customer", description="A company that has ordered from us at least once.", also=["client"], avoid=["debtor"],
            language="en", stands_for=customer, source=source("person", "The head of sales"), owner=role("sales-head"), valid_from="2027-01-01",
        )

    ``also`` has other words that mean the same, and ``avoid`` has words that people should not use for it. ``year`` is for the word of the
    company for its :func:`business_year`, such as "Fiscal year", and ``days`` for the word for its :func:`working_days`. Such a word stands
    for nothing else.
    """
    used = Used()
    means = None if stands_for is None else {stands_for.kind: used.id(stands_for)}
    value = {
        **head_of(id, "a word", title, description),
        **written(
            also=also,
            avoid=avoid,
            language=language,
            stands_for=means,
            business_year=None if year is None else year.value,
            working_days=None if days is None else days.value,
        ),
        **rest_of(state, source, owner, valid_from, valid_until, approved, company_map),
    }
    return Word(id, value, place_of_caller(), tuple(used.parts))
