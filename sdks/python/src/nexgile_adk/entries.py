"""The business map: objects, links, numbers, examples, reads, rules and actions. Each says where it comes from, who is responsible and from when it holds."""

from __future__ import annotations

import builtins
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import ClassVar, Literal, TypeAlias

from nexgile_adk import data
from nexgile_adk._yaml import Json
from nexgile_adk.approval import Approval
from nexgile_adk.asking import Formula, Questions, Rows, RowsAcross
from nexgile_adk.call import ActionCall, AnyCall, ReadCall
from nexgile_adk.data import Fields, Shape, Tax, maybe_shape, object_fields, shape_of
from nexgile_adk.decide import Decision
from nexgile_adk.errors import WrongPackage
from nexgile_adk.limit import Limit, NoLimit
from nexgile_adk.part import (
    Amount,
    Condition,
    Day,
    Duration,
    Found,
    Given,
    Owner,
    Part,
    Person,
    Used,
    Value,
    amount_text,
    checked_id,
    day_text,
    expression_text,
    json_of,
    list_of_values,
    maybe_duration,
    maybe_expression,
    moment_text,
    place_of_caller,
    title_from,
    value_with,
    written,
)  # fmt: skip
from nexgile_adk.resources import Connection, TableFile

__all__ = [
    "Action", "Approved", "BusinessObject", "Check", "Example", "KnownAnswer", "Link", "Number", "Read", "Rule", "SentAs", "Source", "action", "approved", "ask_tables", "business_object", "check", "example", "found_by",
    "known", "link", "number", "read", "rule", "sent_in_field", "sent_in_header", "source",
]  # fmt: skip

State: TypeAlias = Literal["draft", "tested", "approved", "outdated"]
"""Only an entry in the state ``approved`` may lead to an action."""


@dataclass(frozen=True, slots=True)
class Source:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class FoundBy:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class Approved:
    value: Mapping[str, Json]


def source(
    kind: Literal["document", "database", "service", "tool", "code", "person"],
    ref: str,
    *,
    place: str | None = None,
    quote: str | None = None,
    digest: str | None = None,
    read_at: str | datetime | None = None,
    found_by: FoundBy | None = None,
) -> Source:
    """Where an entry comes from: ``source("document", "refund-policy.pdf", place="page 2", quote="Only paid invoices can be refunded.")``.

    ``ref`` is the name of the file, the table, the service or the person. The ``digest`` is that of the text of the source.
    """
    return Source(
        written(
            kind=kind, ref=ref, place=place, quote=quote, digest=digest, read_at=None if read_at is None else moment_text(read_at),
            found_by=None if found_by is None else found_by.value,
        )
    )  # fmt: skip


def found_by(
    method: Literal["key", "match", "description", "model", "person"],
    *,
    share: int | None = None,
    model: str | None = None,
    prompt: str | None = None,
) -> FoundBy:
    """How a machine found it: by a key of the database, by matching values (``share`` in percent), by a description or by a ``model``."""
    return FoundBy(written(method=method, share=share, model=model, prompt=prompt))


def approved(by: Person, at: str | datetime, digest: str, *, tested: bool, note: str | None = None) -> Approved:
    """Who approved exactly this content. The program writes it, when a person approves. Nobody writes it by hand."""
    return Approved(written(by=by, at=moment_text(at), digest=digest, tested=tested, note=note))


def head_of(id: str, what: str, title: str | None, description: str | None) -> dict[str, Json]:
    return written(id=checked_id(id, what), title=title_from(id, title), description=description)


def rest_of(
    state: State,
    source: Source | Sequence[Source],
    owner: Owner,
    valid_from: Day,
    valid_until: Day | None,
    approved: Approved | None,
    company_map: str | None = None,
) -> dict[str, Json]:
    """``company_map``: this is a copy from the company map, and since when its text counted there. Studio writes it, and nobody has to."""
    return {
        **written(company_map=company_map),
        **written(state=state, source=source.value if isinstance(source, Source) else [one.value for one in source], owner=owner),
        "valid": {"from": day_text(valid_from), "until": None if valid_until is None else day_text(valid_until)},
        **written(approved=None if approved is None else approved.value),
    }


# --- Objects and links --------------------------------------------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Rates:
    value: Mapping[str, Json]


def rates(*, currency: str, since: str, rate: str, into: str, where: Condition[Rows] | None = None) -> Rates:
    """An object is a table of rates: ``rates(currency="currency", since="valid_from", rate="rate", into="EUR")``.

    The first three are fields of the object: the currency that is changed, the first day on which the rate holds, and how much one of this
    currency is worth in the currency of ``into``. ``where`` says which rows are the ones that count, when the table has others too.
    """
    return Rates(written(currency=currency, since=since, rate=rate, into=into, where=maybe_expression(where, Rows())))


class BusinessObject(Part):
    __slots__ = ()
    kind: ClassVar[str] = "object"
    before: ClassVar[str] = "ontology/objects/"
    after: ClassVar[str] = ".yaml"


def business_object(
    id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    table: TableFile | str | None = None,
    key: Sequence[str],
    fields: Mapping[str, Shape],
    rates: Rates | None = None,
    questions: Questions | None = None,
    state: State = "draft",
    source: Source | Sequence[Source],
    owner: Owner,
    valid_from: Day,
    valid_until: Day | None = None,
    approved: Approved | None = None,
    company_map: str | None = None,
) -> BusinessObject:
    """A thing the company works with, such as an invoice.

    ::

        invoice = business_object(
            "invoice", key=["invoiceId"], fields={"invoiceId": data.text(), "amount": data.decimal("EUR")},
            source=source("service", "ledgerly"), owner=role("finance-head"), valid_from="2027-01-01",
        )

    ``key`` names the fields that make one of them different from all others, and ``table`` says where it lies in its source: its name there, or
    the ``table_file`` with its rows.
    ``data.field`` adds the column of a field, and whether it says something about a person. ``rates`` says that it is a table of rates. With ``questions``, agents may answer questions
    in plain language out of the table.
    """
    used = Used()
    value = {
        **head_of(id, "an object", title, description),
        **written(table=used.id(table), key=key, fields=object_fields(fields)),
        **written(rates=None if rates is None else rates.value, questions=None if questions is None else questions.value),
        **rest_of(state, source, owner, valid_from, valid_until, approved, company_map),
    }
    if questions is not None and questions.connection is not None:
        used.parts.append(questions.connection)
    return BusinessObject(id, value, place_of_caller(), tuple(used.parts))


class Link(Part):
    __slots__ = ()
    kind: ClassVar[str] = "link"
    before: ClassVar[str] = "ontology/links/"
    after: ClassVar[str] = ".yaml"


@dataclass(frozen=True, slots=True)
class KeyRule:
    """What ``key_rule`` of ``nexgile_adk.things`` gives."""

    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class MissingPartners:
    value: Mapping[str, Json]


class Thing(Part):
    """One thing that lies in several sources (``nexgile_adk.things``)."""

    __slots__ = ()
    kind: ClassVar[str] = "thing"
    before: ClassVar[str] = "ontology/things/"
    after: ClassVar[str] = ".yaml"


Side: TypeAlias = Thing | tuple[BusinessObject | Thing | str, Sequence[str]] | tuple[BusinessObject | Thing | str, Sequence[str], KeyRule]


def _side(side: Side, used: Used) -> dict[str, Json]:
    """One side of a link. A thing alone is meant with its common key."""
    if isinstance(side, Thing):
        return {"thing": used.id(side)}
    named = {"thing" if isinstance(side[0], Thing) else "object": used.id(side[0]), "fields": json_of(side[1])}
    return {**named, "key_rule": dict(side[2].value)} if len(side) == 3 else named


def link(
    id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    from_: Side,
    to: Side,
    many: Literal["from", "to", "both", "none"],
    when: tuple[str, str | bool | int] | None = None,
    inside: bool = False,
    missing: MissingPartners | None = None,
    state: State = "draft",
    source: Source | Sequence[Source],
    owner: Owner,
    valid_from: Day,
    valid_until: Day | None = None,
    approved: Approved | None = None,
    company_map: str | None = None,
) -> Link:
    """How two objects belong together: ``link("invoice-customer", from_=(invoice, ["customerId"]), to=(customer, ["id"]), many="from", ...)``.

    ``from_`` is the side that holds the reference. ``many`` says which side can have several for one of the other. ``when`` is for a column
    that means two things: ``("type", 1)`` lets the link hold only where the field ``type`` is 1.

    ``inside=True`` is for two sides that are the same object, whose rows lie in each other, as a product group lies in a larger one:
    ``link("group-in-group", from_=(group, ["parentId"]), to=(group, ["groupId"]), many="from", inside=True, ...)``. Then a question can take a group with everything
    below it, and the main group of each row. A Runtime from before refuses a package with it.

    A side can be a thing that lies in several sources: ``from_=(invoice, ["kunnr"], key_rule(zeros="none")), to=customer``. The rule says how
    the fields become the common key of the thing. ``missing=things.missing(beside=5)`` says what an answer does when rows of one side have no partner on
    the other one, where the two lie in different sources.
    """
    used = Used()
    sides = {"from_": _side(from_, used), "to": _side(to, used)}
    value = {
        **head_of(id, "a link", title, description),
        **written(
            **sides,
            many=many,
            when=None if when is None else {"field": when[0], "equals": when[1]},
            inside=True if inside else None,
            missing=None if missing is None else missing.value,
        ),
        **rest_of(state, source, owner, valid_from, valid_until, approved, company_map),
    }
    return Link(id, value, place_of_caller(), tuple(used.parts))


# --- Numbers ------------------------------------------------------------------------------------------------------------------------------


class Number(Part):
    __slots__ = ()
    kind: ClassVar[str] = "number"
    before: ClassVar[str] = "ontology/numbers/"
    after: ClassVar[str] = ".yaml"


@dataclass(frozen=True, slots=True)
class KnownAnswer:
    value: Mapping[str, Json]


def known(answer: Amount, *, from_: Day | None = None, to: Day | None = None, where: Condition[Rows] | None = None) -> KnownAnswer:
    """One answer that somebody knows to be right, of a time that is over: ``known("4812330.10", from_="2025-01-01", to="2025-12-31")``."""
    days = {"from_": None if from_ is None else day_text(from_), "to": None if to is None else day_text(to)}
    return KnownAnswer(written(**days, where=maybe_expression(where, Rows()), is_=amount_text(answer)))


def number(
    id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    object: BusinessObject | str | None = None,
    thing: Thing | None = None,
    formula: Condition[Formula],
    where: Condition[RowsAcross] | None = None,
    unit: str | None = None,
    tax: Tax | None = None,
    rates: BusinessObject | tuple[BusinessObject, str] | None = None,
    day: str | None = None,
    looks_back: str | None = None,
    also: Sequence[str] | None = None,
    known: KnownAnswer | None = None,
    state: State = "draft",
    source: Source | Sequence[Source],
    owner: Owner,
    valid_from: Day,
    valid_until: Day | None = None,
    approved: Approved | None = None,
    company_map: str | None = None,
) -> Number:
    """A number that means one thing for the whole company, such as turnover.

    ::

        turnover = number(
            "turnover", object=order, formula=lambda c: c.sum(c.row.net_amount), where=lambda c: c.row.state != "cancelled",
            unit="EUR", day="order_day", also=["sales"], known=known("4812330.10", from_="2025-01-01", to="2025-12-31"),
            source=source("person", "The head of finance"), owner=role("finance-head"), valid_from="2027-01-01",
        )

    ``thing`` in place of ``object`` is for a number over a thing, whose rows lie in several sources. Other numbers can stand in its formula:
    ``lambda c: 1000 * c.of(claims) / c.of(orders)``. A column of another table that a row leads to has this table in front:
    ``lambda c: c.sum(c.row_of(order_line).pieces)``. ``rates`` is the table of rates with which its amounts are changed into one currency, alone
    or with the field of the day whose rate counts: ``rates=(rate, "sent_on")``. Without that field it is ``day``.
    ``where`` says which rows count, always. ``day`` is the field that says on which day a row counts, for "in 2025" or "last month".
    ``tax`` says whether the tax is in this amount. It is only needed where the fields in the formula do not say it, or where the formula adds the tax.
    ``looks_back`` is for a number that counts over the time up to the day somebody asks for, such as ``"90 days"`` or ``"12 months"`` for the
    customers who have ordered in them. The checks of the map work the number out and compare it with the ``known`` answer.
    """
    if (object is None) == (thing is None):
        raise WrongPackage(f'The number "{id}" goes over the rows of one object or over one thing: give "object" or "thing", and not both.')
    if rates is not None and thing is None:
        raise WrongPackage(
            f'The number "{id}" changes amounts with a table of rates, and only a number over a thing does that: give "thing".'
        )
    if looks_back is not None and thing is None:
        raise WrongPackage(f'The number "{id}" looks back from a day, and only a number over a thing does that: give "thing".')
    used = Used()
    words, rows_across = Formula(), RowsAcross()
    table, day_of_rate = rates if isinstance(rates, tuple) else (rates, None)
    value = {
        **head_of(id, "a number", title, description),
        **written(
            object=used.id(object),
            thing=used.id(thing),
            formula=expression_text(formula, words),
            where=maybe_expression(where, rows_across),
        ),
        **written(unit=unit, tax=tax, rates=None if table is None else written(object=used.id(table), day=day_of_rate)),
        **written(day=day, looks_back=looks_back, also=also, known=None if known is None else known.value),
        **rest_of(state, source, owner, valid_from, valid_until, approved, company_map),
    }
    return Number(id, value, place_of_caller(), (*used.parts, *words._parts, *rows_across._parts))


# --- Examples -----------------------------------------------------------------------------------------------------------------------------


class Example(Part):
    __slots__ = ()
    kind: ClassVar[str] = "example"
    before: ClassVar[str] = "ontology/examples/"
    after: ClassVar[str] = ".yaml"


def example(
    id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    question: str,
    also: Sequence[str] | None = None,
    query: str,
    state: State = "draft",
    source: Source | Sequence[Source],
    owner: Owner,
    valid_from: Day,
    valid_until: Day | None = None,
    approved: Approved | None = None,
) -> Example:
    """A question whose answer was right, with its query. An agent that is asked something like it gets the query as a pattern.

    ::

        by_region = example(
            "turnover-by-region", question="Which countries brought us the most turnover last quarter?",
            query="SELECT region, turnover FROM order WHERE during('last quarter') GROUP BY region ORDER BY turnover DESC",
            source=source("person", "Olivia Owner"), owner=role("finance-head"), valid_from="2027-01-01",
        )

    ``also`` has the same question in other words. Each of them helps to find the example.
    """
    value = {
        **head_of(id, "an example", title, description),
        **written(question=question, also=also, query=query),
        **rest_of(state, source, owner, valid_from, valid_until, approved),
    }
    return Example(id, value, place_of_caller(), ())


# --- Reads and rules ----------------------------------------------------------------------------------------------------------------------


class Read(Part):
    __slots__ = ()
    kind: ClassVar[str] = "read"
    before: ClassVar[str] = "ontology/reads/"
    after: ClassVar[str] = ".yaml"


def read(
    id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    object: BusinessObject | str | None = None,
    connection: Connection | str,
    call: ReadCall | AnyCall,
    use: Literal["explain", "decide"] | None = None,
    needs_all: Literal[True] | None = None,
    input: Fields,
    output: Fields | Shape,
    state: State = "draft",
    source: Source | Sequence[Source],
    owner: Owner,
    valid_from: Day,
    valid_until: Day | None = None,
    approved: Approved | None = None,
) -> Read:
    """One way to read from a business system. It changes nothing there.

    ::

        get_invoice = read(
            "get-invoice", object=invoice, connection=ledgerly, call=call.http("GET", "/invoices/{invoiceId}"),
            input={"invoiceId": data.text(max=40)}, output={"amount": data.decimal("EUR"), "status": data.choice("open", "paid")},
            source=source("service", "ledgerly"), owner=role("finance-head"), valid_from="2027-01-01",
        )

    ``use`` is only for ``call.search``: ``"explain"`` gives every document that the person may read, for an answer that a person reads, and
    ``"decide"`` only pages that their owner has approved, in exactly this version. ``"explain"`` when nothing is written.
    ``needs_all`` says that only the whole list is right here, as for a sum: when there is more than the limit lets through, the read is refused,
    and nothing goes on with a part of it.
    """
    used = Used()
    value = {
        **head_of(id, "a read", title, description),
        **written(
            object=used.id(object),
            connection=used.id(connection),
            call=call.value,
            use=use,
            needs_all=needs_all,
            input=shape_of(input),
            output=shape_of(output),
        ),
        **rest_of(state, source, owner, valid_from, valid_until, approved),
    }
    if isinstance(call, ReadCall):
        used.parts.extend(call.parts)
    return Read(id, value, place_of_caller(), tuple(used.parts))


def ask_tables(
    id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    connection: Connection | str,
    about: Sequence[BusinessObject | str],
    things: Sequence[Thing | str] | None = None,
    across: Sequence[Connection | str] | None = None,
    given_tables: Literal[True] | None = None,
    limit: int,
    person: Literal["row_rules"] | None = None,
    behind: Duration | None = None,
    state: State = "draft",
    source: Source | Sequence[Source],
    owner: Owner,
    valid_from: Day,
    valid_until: Day | None = None,
    approved: Approved | None = None,
) -> Read:
    """Questions about tables in plain language.

    ::

        ask_sales = ask_tables(
            "ask-sales", title="Ask about sales", description="Works out figures about orders and customers.",
            connection=warehouse, about=[order, customer], limit=1000,
            source=source("person", "sales-head"), owner=role("sales-head"), valid_from="2027-01-01",
        )

    The model writes a query over the names of the business map. A program checks it, puts the rows of the person and the limit in, and writes the
    SQL of the database. Each object of ``about`` says in ``questions`` which rows a role sees, and at its columns what agents may do with them.
    ``limit`` is the most lines of an answer. With ``given_tables`` and a connection of the kind ``tables``, the CSV and Excel files that somebody
    adds to a conversation can be asked too, by that person alone: ``about`` may then be ``[]``.

    With ``across`` one question may ask several sources: these connections beside ``connection``. ``things`` are those of
    ``nexgile_adk.things`` that it can be about, with the numbers over them, and of each one the parts come along that lie in
    these connections. A thing can lie in ``connection`` alone: then ``across`` is not needed.
    """
    used = Used()
    asked: Json = written(
        question=[used.id(one) for one in about],
        across=None if across is None else [used.id(one) for one in across],
        things=None if things is None else [used.id(one) for one in things],
        given_tables=given_tables,
        person=person,
        limit=limit,
        behind=maybe_duration(behind),
    )
    value = {
        **head_of(id, "questions about tables", title, description),
        **written(connection=used.id(connection), call=asked, input=shape_of(_QUERY), output=shape_of(_ANSWER)),
        **rest_of(state, source, owner, valid_from, valid_until, approved),
    }
    return Read(id, value, place_of_caller(), tuple(used.parts))


# What a question about tables gets and gives. It is the same in every package.
_QUERY = {"query": data.text(min=1, max=10_000)}
_ANSWER = {
    "columns": data.list(
        data.object(
            {
                "title": data.text(),
                "kind": data.text(),
                "unit": data.text(optional=True),
                "number": data.text(optional=True),
                "how": data.text(optional=True),
            }
        )
    ),
    "rows": data.list(data.list(data.text(nullable=True))),
    "more": data.boolean(optional=True),
    "facts": data.list(data.text(), optional=True),
}


class Rule(Part):
    __slots__ = ()
    kind: ClassVar[str] = "rule"
    before: ClassVar[str] = "ontology/rules/"
    after: ClassVar[str] = ".yaml"


def rule(
    id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    input: Fields,
    output: Fields,
    decided: Decision,
    version: int | None = None,
    state: State = "draft",
    source: Source | Sequence[Source],
    owner: Owner,
    valid_from: Day,
    valid_until: Day | None = None,
    approved: Approved | None = None,
) -> Rule:
    """A rule of the company, ``decided`` by expressions, by a table or by a person. See `nexgile_adk.decide`.

    ``version`` says which version of a table in the library of the organisation this is. The rule has the same id there. Without it, the rule
    is one of this package alone.

    ::

        may_refund = rule(
            "may-refund", input={"amount": data.decimal("EUR")}, output={"allowed": data.boolean()},
            decided=decide.expressions({"allowed": lambda c: decimal(c.input.amount) <= 500}),
            source=source("document", "refund-policy.pdf"), owner=role("finance-head"), valid_from="2027-01-01",
        )
    """
    value = {
        **head_of(id, "a rule", title, description),
        **written(input=shape_of(input), output=shape_of(output)),
        **decided.value,
        **written(version=version),
        **rest_of(state, source, owner, valid_from, valid_until, approved),
    }
    return Rule(id, value, place_of_caller())


# --- Actions ------------------------------------------------------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Check:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def check(
    read: Read | str,
    expect: Condition[Found],
    *,
    with_: Mapping[str, Value] | Callable[[Given], Mapping[str, Value]] | None = None,
    times: Condition[Found] | None = None,
    late: Duration | None = None,
    changed_since: Literal["ask", "do_it"] | None = None,
    because: str | None = None,
    same: Mapping[str, Condition[Found]] | Callable[[Found], Mapping[str, Condition[Found]]] | None = None,
    may_differ: Mapping[str, str] | None = None,
) -> Check:
    """How the program sees afterwards that an action has happened: ``check(get_refund, lambda c: c.output.status == "booked")``.

    ``with_`` is the input of the read, from the input of the action. Without it, fields of the same name are taken. ``times`` says how often
    the read shows it: ``lambda c: length(c.output.items)``. Above 1 the system did it more than once, and the operators hear of it. ``late``
    says how long the system may need until the read shows the change.

    ``changed_since`` says what happens when somebody has changed in the other system what this action left there before, and it would change
    that back: ``"ask"`` asks a person, and ``"do_it"`` does it without a word, for the reason in ``because``. Without it a person is asked
    about a value and about money, and an agent alone decides about a mere state, such as a ticket that is open again.

    ``same`` names what has to stand there afterwards as it was sent: ``lambda c: {"customerName": c.output.display_name}``. Fields of the
    same name are compared without it, and then only clear signs count, such as a text that was cut. ``may_differ`` names fields that the
    system may keep otherwise, each with the reason: ``{"amount": "The read shows the whole invoice."}``. Nobody hears of them.
    """
    if changed_since is None and because is not None:
        raise WrongPackage('"because" is the reason of "changed_since", and that is not said here. Write changed_since="do_it" too.')
    used = Used()
    return Check(
        written(
            read=used.id(read), with_=None if with_ is None else value_with(with_, Given()), expect=expression_text(expect, Found()),
            times=maybe_expression(times, Found()), late=maybe_duration(late),
            changed_since=None if changed_since is None else written(then=changed_since, reason=because),
            same=None if same is None else {name: expression_text(value, Found()) for name, value in (same(Found()) if callable(same) else same).items()},
            may_differ=None if may_differ is None else dict(may_differ),
        ),
        tuple(used.parts),
    )  # fmt: skip


@dataclass(frozen=True, slots=True)
class SentAs:
    value: Mapping[str, Json]


def sent_in_header(name: str) -> SentAs:
    """The system gets the key of an action in this header: ``sent_in_header("Idempotency-Key")``."""
    return SentAs(written(header=name))


def sent_in_field(name: str) -> SentAs:
    """The system gets the key of an action in this field of what is sent: ``sent_in_field("correlation_id")``."""
    return SentAs(written(field=name))


class Action(Part):
    __slots__ = ()
    kind: ClassVar[str] = "action"
    before: ClassVar[str] = "ontology/actions/"
    after: ClassVar[str] = ".yaml"


def action(
    id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    object: BusinessObject | str,
    connection: Connection | str,
    call: ActionCall | AnyCall,
    input: Fields,
    output: Fields | None = None,
    effect: Literal["reversible", "compensated", "final"],
    undo: Action | str | None = None,
    key: Callable[[Given], Sequence[Value]] | Sequence[str],
    key_sent_as: SentAs | Literal["none", "connection"],
    check: Check,
    limit: Limit | NoLimit | Sequence[Limit],
    approval: Approval,
    depends_on: Sequence[str] | None = None,
    unanswered_letter: Literal["ask", "send"] | None = None,
    state: State = "draft",
    source: Source | Sequence[Source],
    owner: Owner,
    valid_from: Day,
    valid_until: Day | None = None,
    approved: Approved | None = None,
) -> Action:
    """One change in a business system, with everything that has to be known before it happens. Nothing of it can be left out.

    ::

        book_refund = action(
            "book-refund", object=invoice, connection=ledgerly, call=call.http("POST", "/refunds"),
            input={"invoiceId": data.text(), "amount": data.decimal("EUR", minimum="0.01")},
            effect="final",
            key=lambda c: [c.run.case_id, c.input.invoiceId], key_sent_as=sent_in_header("Idempotency-Key"),
            check=check(get_refund, lambda c: c.output.status == "booked"),
            limit=limit.sum("amount", money("5000.00", "EUR"), per="day", for_="agent"),
            approval=approval.needed(
                when=lambda c: decimal(c.input.amount) > 500, by=role("finance-lead"), deadline="48h", stand_in=role("finance-head")
            ),
            source=source("document", "refund-policy.pdf"), owner=role("finance-head"), valid_from="2027-01-01",
        )

    - ``effect``: ``reversible`` when the action ``undo`` takes it back, ``compensated`` when ``undo`` makes up for it, ``final`` when nothing does.
      Two actions that take each other back name one another by the id.
    - ``key``: what makes this order the same as another one. The same key is done only once.
    - ``key_sent_as``: how the system gets the key. For a ready connection ``"connection"``: the catalogue knows how that system takes a key.
    - ``depends_on``: the fields that have to be the same as when they were read. Without it, all fields of the object.
    - ``unanswered_letter``: what happens when whoever gets this has written to you, and nobody has answered yet. ``"ask"``: a person is asked each
      time. ``"send"``: it goes out all the same. Without it, a person is asked when its text wants something from them, such as a reminder to pay.
    """
    used = Used()
    limits: builtins.object = [one.value for one in limit] if isinstance(limit, Sequence) else limit.value
    value = {
        **head_of(id, "an action", title, description),
        **written(object=used.id(object), connection=used.id(connection), call=call.value, input=shape_of(input), output=maybe_shape(output)),
        "effect": effect,
        "undo": used.id(undo),
        **written(
            key=list_of_values(key, "A key is a list: key=lambda c: [c.run.case_id, c.input.invoiceId]."), key_sent_as=key_sent_as.value if isinstance(key_sent_as, SentAs) else key_sent_as, check=check.value, limit=limits,
            approval=approval.value, depends_on=depends_on, unanswered_letter=unanswered_letter,
        ),
        **rest_of(state, source, owner, valid_from, valid_until, approved),
    }  # fmt: skip
    used.parts.extend(check.uses)
    return Action(id, value, place_of_caller(), tuple(used.parts))
