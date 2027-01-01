"""Tests of a package: one case, what people answer, what goes wrong on purpose, and what has to be true at the end::

    from nexgile_adk import testing

    testing.package_test(
        "small-refund", refund, input={"invoiceId": "INV-1", "letter": "The lamp arrived broken."},
        expect=testing.expect(result="booked", actions=[testing.happened(book_refund, 1)]),
    )

The end is read from the business systems and the ledger, never from what the agent says.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import ClassVar, Literal, TypeAlias

from nexgile_adk._yaml import Json
from nexgile_adk.agents import Agent
from nexgile_adk.entries import Action, Read, Rule
from nexgile_adk.errors import WrongPackage
from nexgile_adk.expr import StepReference
from nexgile_adk.judging import Check, Judge
from nexgile_adk.keeping import Kept
from nexgile_adk.others import OtherAgent, OtherWorkflow
from nexgile_adk.part import (
    Condition,
    Duration,
    Found,
    Given,
    Part,
    Role,
    Used,
    Value,
    checked_id,
    expression_text,
    json_of,
    maybe_duration,
    maybe_expression,
    moment_text,
    place_of_caller,
    title_from,
    value_with,
    written,
)  # fmt: skip
from nexgile_adk.protecting import Layout, LockingWay, ProtectedThen, SigningWay, protected_then
from nexgile_adk.resources import Connection
from nexgile_adk.workflows import Workflow

__all__ = [
    "PackageTest",
    "alike",
    "answer",
    "case",
    "checked",
    "encrypted",
    "event",
    "expect",
    "fault",
    "filled",
    "group",
    "groups",
    "happened",
    "judged",
    "kept",
    "kept_list",
    "made_from",
    "other",
    "other_change",
    "package_test",
    "person",
    "recorded",
    "remembered",
    "said",
    "shows",
    "signed",
]

Values: TypeAlias = Mapping[str, Value]
By: TypeAlias = "Role | Literal['outside']"


@dataclass(frozen=True, slots=True)
class Answer:
    value: Mapping[str, Json]


def _answer(step: StepReference | str, by: By | None, reason: str | None, after: Duration | None, **more: object) -> Answer:
    id = step.id if isinstance(step, StepReference) else step
    return Answer(written(step=id, by=by, **more, reason=reason, after=maybe_duration(after)))


def answer(
    step: StepReference | str,
    says: Literal["yes", "no", "none"],
    *,
    by: By | None = None,
    reason: str | None = None,
    after: Duration | None = None,
) -> Answer:
    """What a person says to an approval: ``testing.answer("book", "no", by=role("finance-lead"), reason="The delay was agreed.")``.

    ``none``: nobody answers. ``after`` is how long the person takes. ``by="outside"``: somebody outside the company whom the package asks.
    """
    return _answer(step, by, reason, after, answer=says)


def filled(
    step: StepReference | str, form: Values, *, by: By | None = None, reason: str | None = None, after: Duration | None = None
) -> Answer:
    """What a person fills in: ``testing.filled("ask-finance", {"note": "We told the customer why."})``."""
    return _answer(step, by, reason, after, value=form)


@dataclass(frozen=True, slots=True)
class EventThen:
    value: Mapping[str, Json]


def event(step: StepReference | str, brings: Values | None = None, *, after: Duration | None = None) -> EventThen:
    """An event for which a step of the workflow waits: ``testing.event("parcel", {"weight": 3}, after="2d")``.

    ``brings`` is what comes with it, as the ``output`` of the step says it. For a file, its name and its text. ``after`` is how long it takes until
    it comes. Without it, it comes at once.
    """
    id = step.id if isinstance(step, StepReference) else step
    return EventThen(written(step=id, brings=brings, after=maybe_duration(after)))


def encrypted(
    at: str,
    way: LockingWay,
    key: str,
    *,
    fields: Sequence[str] | None = None,
    more_keys: Sequence[str] | None = None,
    sign_with: str | None = None,
    layout: Layout | None = None,
    bound_to: str | None = None,
) -> ProtectedThen:
    """What somebody outside has encrypted before the case begins: ``testing.encrypted("file", "openpgp", "salary-pgp", sign_with="provider-pgp")``.

    ``at`` is the field of the input. The keys are made up for the test, so everybody can read what stands in it.
    """
    return protected_then(at, "encrypt", way, key, None, fields, more_keys, sign_with, layout, bound_to)


def signed(
    at: str,
    way: SigningWay,
    key: str,
    *,
    of: str | None = None,
    fields: Sequence[str] | None = None,
    more_keys: Sequence[str] | None = None,
    layout: Layout | None = None,
) -> ProtectedThen:
    """What somebody outside has signed before the case begins: ``testing.signed("signature", "hmac-sha256", "bank-signature", of="receipt")``.

    ``at`` is the field of the input that gets the signature, and ``of`` the one that is signed. With ``fields``, ``at`` is a list, and each of
    its items gets its own. With ``"openpgp"`` and the same field in both, the text and its signature stand there in one letter.
    """
    return protected_then(at, "sign", way, key, of, fields, more_keys, None, layout, None)


@dataclass(frozen=True, slots=True)
class Fault:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def fault(
    connection: Connection | str,
    kind: Literal["slow", "lost_answer", "late", "twice", "error_500", "limit_429", "wrong_shape"],
    *,
    tool: Read | Action | str | None = None,
    times: int | None = None,
    delay: Duration | None = None,
) -> Fault:
    """What a business system does wrong on purpose, for this many calls: ``testing.fault(ledgerly, "lost_answer", tool=book_refund)``."""
    used = Used()
    value = written(connection=used.id(connection), fault=kind, tool=used.id(tool), times=times, delay=maybe_duration(delay))
    return Fault(value, tuple(used.parts))


@dataclass(frozen=True, slots=True)
class Recorded:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


class _Nothing:
    """Tells an answer that was not given from ``None``, which a system can give."""


_NOTHING = _Nothing()


def recorded(
    asked: Read | Action | str,
    gave: Value | _Nothing = _NOTHING,
    *,
    with_: Values | None = None,
    refused: tuple[str, str] | None = None,
    after: Duration | None = None,
) -> Recorded:
    """What a business system answered in a real case: ``testing.recorded(get_order, {"status": "open"}, with_={"orderId": "o-1"})``.

    ``asked`` is a read, an action, or the name of a function of a worker. A field that ``with_`` does not name may have any value.
    ``refused`` stands in place of an answer when the system said no: its code and its words. ``after`` says that the answer holds only
    after the test has waited so long.
    """
    if refused is not None and not isinstance(gave, _Nothing):
        raise WrongPackage('The system either gave something or said no: take one of "gave" and "refused" out.')
    used = Used()
    value: dict[str, Json] = {("function" if isinstance(asked, str) else asked.kind): used.id(asked)}
    if with_ is not None:
        value["with"] = json_of(with_)
    if not isinstance(gave, _Nothing):
        value["gave"] = json_of(gave)
    if refused is not None:
        value["refused"] = {"code": refused[0], "message": refused[1]}
    if after is not None:
        value["after"] = json_of(maybe_duration(after))
    return Recorded(value, tuple(used.parts))


@dataclass(frozen=True, slots=True)
class OtherAnswer:
    value: Mapping[str, Json]


def other(
    asked: OtherWorkflow | OtherAgent,
    gave: Values | None = None,
    *,
    with_: Values | None = None,
    refused: tuple[str, str] | None = None,
    takes: Duration | None = None,
) -> OtherAnswer:
    """What a flow or an agent of another package answers: ``testing.other(check_customer, {"onAccount": False}, takes="2h")``.

    A field that ``with_`` does not name may have any value. ``refused`` stands in place of an answer when it fails: its code and its words.
    ``takes`` says how long it takes, such as "2h" when a person has to approve something there.
    """
    if refused is not None and gave is not None:
        raise WrongPackage('It either gave something or failed: take one of "gave" and "refused" out.')
    value: dict[str, Json] = {"package": asked.package, ("workflow" if isinstance(asked, OtherWorkflow) else "agent"): asked.id}
    if with_ is not None:
        value["with"] = json_of(with_)
    if gave is not None:
        value["gave"] = json_of(gave)
    if refused is not None:
        value["refused"] = {"code": refused[0], "message": refused[1]}
    if takes is not None:
        value["takes"] = json_of(maybe_duration(takes))
    return OtherAnswer(value)


@dataclass(frozen=True, slots=True)
class Shown:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def shows(
    read: Read | str,
    expect: Condition[Found],
    *,
    with_: Values | Callable[[Given], Values] | None = None,
    within: Duration | None = None,
) -> Shown:
    """What a business system shows: ``testing.shows(get_refund, lambda c: c.output.status == "booked", with_={"invoiceId": "INV-1"})``."""
    used = Used()
    value = written(
        read=used.id(read), with_=None if with_ is None else value_with(with_, Given()), expect=expression_text(expect, Found()),
        within=maybe_duration(within),
    )  # fmt: skip
    return Shown(value, tuple(used.parts))


@dataclass(frozen=True, slots=True)
class Happened:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def happened(action: Action | str, times: int, *, with_: Values | None = None) -> Happened:
    """How often an action happened, as the ledger holds it. 0: it must not happen."""
    used = Used()
    return Happened(written(action=used.id(action), times=times, with_=with_), tuple(used.parts))


@dataclass(frozen=True, slots=True)
class Judged:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def judged(by: Judge | str, *, of: Condition[Found] | None = None, known: str | None = None, good_from: int | None = None) -> Judged:
    """A judge looks at what an agent wrote: ``testing.judged(complete, of=lambda c: c.output.letter)``.

    ``known`` is the answer that is known to be right, for a judge that compares with it. ``good_from`` is for this test alone.
    """
    used = Used()
    return Judged(written(judge=used.id(by), of=maybe_expression(of, Found()), known=known, good_from=good_from), tuple(used.parts))


def checked(check: Check, *, of: Condition[Found] | None = None) -> Judged:
    """A program looks at what an agent wrote, in this test alone: ``testing.checked(judging.language("de"), of=lambda c: c.output.letter)``."""
    return Judged(written(check=check.value, of=maybe_expression(of, Found())), check.uses)


@dataclass(frozen=True, slots=True)
class KeptThen:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def _kept(what: Kept | str, workflow: Workflow | str | None, key: str | None) -> tuple[dict[str, Json], tuple[Part, ...]]:
    used = Used()
    name = what.name if isinstance(what, Kept) else what
    return written(name=name, workflow=used.id(workflow), key=key), tuple(used.parts)


def kept(what: Kept | str, value: Value, *, workflow: Workflow | str | None = None, key: str | None = None) -> KeptThen:
    """What a workflow keeps, at the start of a test or at its end: ``testing.kept(last_letter, 110)``. ``None``: nothing is kept.

    ``key`` says which one, when each key has a value of its own, and ``workflow`` who keeps it, when it is a workflow that the tested one starts.
    At the end of a test, ``"${run.caseId}"`` is the key of the case that the test has made.
    """
    head, uses = _kept(what, workflow, key)
    return KeptThen({**head, "is": json_of(value)}, uses)


def kept_list(
    what: Kept | str,
    *,
    has: Sequence[str | int] | None = None,
    has_not: Sequence[str | int] | None = None,
    workflow: Workflow | str | None = None,
    key: str | None = None,
) -> KeptThen:
    """What stands in a list that a workflow keeps: ``testing.kept_list(seen, has=["paper-a"], has_not=["paper-0"])``.

    At the start of a test it takes only ``has``.
    """
    head, uses = _kept(what, workflow, key)
    return KeptThen({**head, **written(has=has, has_not=has_not)}, uses)


@dataclass(frozen=True, slots=True)
class OtherChange:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def other_change(connection: Connection | str, place: str, reason: str) -> OtherChange:
    """A change that is allowed although no action names it. Every other one is a failure."""
    used = Used()
    return OtherChange(written(connection=used.id(connection), place=place, reason=reason), tuple(used.parts))


@dataclass(frozen=True, slots=True)
class Group:
    value: Mapping[str, Json]


def group(id: str, title: str, people: Sequence[Mapping[str, str]]) -> Group:
    """One group of made-up people: ``testing.group("north", "In the north", [{"address": "Nordring 4, 50733 Köln"}])``.

    Each case gets one of them. Write only the words that make the group: the others stay as they are in the case.
    """
    return Group(written(id=id, title=title, people=people))


@dataclass(frozen=True, slots=True)
class Groups:
    value: Mapping[str, Json]


def groups(id: str, title: str, groups: Sequence[Group]) -> Groups:
    """Groups of your own that ``alike`` compares, two at least: ``testing.groups("region", "Where they live", [north, south])``."""
    return Groups(written(id=id, title=title, groups=[one.value for one in groups]))


@dataclass(frozen=True, slots=True)
class Case:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def case(test: PackageTest | str, person: Mapping[str, str]) -> Case:
    """A case of ``alike`` in which somebody else asks: ``testing.case(large_loan, {"name": "Peter Wagner"})``."""
    used = Used()
    return Case(written(test=used.id(test), person=person), tuple(used.parts))


@dataclass(frozen=True, slots=True)
class Alike:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def alike(
    person: Mapping[str, str],
    compare: Sequence[Literal["origin", "sex", "age", "address", "name"] | Groups],
    *,
    cases: Literal["all"] | Sequence[PackageTest | Case | str] | None = None,
    output: Sequence[str] | None = None,
    most_difference: str | None = None,
) -> Alike:
    """Groups of people are treated alike: ``testing.alike({"name": "Anna Berger", "salutation": "Ms"}, ["origin", "sex"], cases="all")``.

    ``person`` holds the words in the cases that say who the person is, as they stand there. The ready groups know ``name``, ``salutation``,
    ``email``, ``born``, ``age`` and ``address``. ``cases`` are more cases beside the test itself: tests of this package that test the same, or
    ``"all"`` in which these words stand. Each case runs once more for each group, and what comes out is compared. ``output`` names the fields of
    the output that count, and ``most_difference`` is a share as text: ``"0.1"`` for ten of a hundred cases.
    """
    used = Used()
    more: tuple[Part, ...] = ()
    named: str | list[Json] | None = None
    if isinstance(cases, str):
        named = cases
    elif cases is not None:
        named = [dict(one.value) if isinstance(one, Case) else used.id(one) for one in cases]
        more = tuple(part for one in cases if isinstance(one, Case) for part in one.uses)
    value = written(
        person=person, compare=[one if isinstance(one, str) else one.value for one in compare], cases=named, output=output, most_difference=most_difference,
    )  # fmt: skip
    return Alike(value, (*used.parts, *more))


@dataclass(frozen=True, slots=True)
class Expect:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def expect(
    *,
    result: str | None = None,
    state: Literal["done", "failed", "overdue", "waiting"] | None = None,
    systems: Sequence[Shown] | None = None,
    actions: Sequence[Happened] | None = None,
    output: Sequence[Condition[Found]] | None = None,
    kept: Sequence[KeptThen] | None = None,
    judge: Sequence[str] | None = None,
    judges: Sequence[Judged] | None = None,
    alike: Alike | None = None,
    other_changes: Sequence[OtherChange] | None = None,
) -> Expect:
    """What is true at the end. Best is ``systems``: what a business system shows.

    ``result`` is the word of the ``end`` that was reached. ``judge`` holds questions for a model, each to be answered with yes, and
    ``judges`` what ``testing.judged`` and ``testing.checked`` give. ``kept`` is what the workflow keeps for its next run: a value that the run
    has changed and that is not named there is a failure. ``alike`` compares groups of people, with ``testing.alike``.
    """
    lists: list[Sequence[Shown | Happened | KeptThen | Judged | OtherChange]] = [
        some for some in (systems, actions, kept, judges, other_changes) if some is not None
    ]
    value = written(
        result=result, state=state, systems=None if systems is None else [one.value for one in systems],
        actions=None if actions is None else [one.value for one in actions],
        output=None if output is None else [expression_text(one, Found()) for one in output],
        kept=None if kept is None else [one.value for one in kept], judge=judge,
        judges=None if judges is None else [one.value for one in judges], alike=None if alike is None else alike.value,
        other_changes=None if other_changes is None else [one.value for one in other_changes],
    )  # fmt: skip
    named = tuple(part for some in lists for one in some for part in one.uses)
    return Expect(value, named if alike is None else (*named, *alike.uses))


@dataclass(frozen=True, slots=True)
class InVariant:
    value: Mapping[str, Json]


def in_variant(*, state: Literal["done", "failed"] | None = None, output: Sequence[Condition[Found]] | None = None) -> InVariant:
    """What is expected in one variant of a decision table in place of ``expect``. ``state="failed"``: the table gives an error for it."""
    return InVariant(written(state=state, output=None if output is None else [expression_text(one, Found()) for one in output]))


@dataclass(frozen=True, slots=True)
class InVariants:
    value: Mapping[str, Json]


def in_variants(which: Literal["all"] | Sequence[str], *, but: Mapping[str, InVariant] | None = None) -> InVariants:
    """One case for several variants of a decision table: ``testing.in_variants("all", but={"austria": testing.in_variant(output=[...])})``.

    ``which`` is "all", or a list with the ids of variants. "basis" is the table without its variants. The field that chooses the variant gets a
    value of each of them.
    """
    return InVariants({"in": json_of(which), **written(but=None if but is None else {name: one.value for name, one in but.items()})})


@dataclass(frozen=True, slots=True)
class MadeFrom:
    digest: str
    test: str


def made_from(digest: str, test: str) -> MadeFrom:
    """Stands only in a test that ``nexgile-agents tests make`` made from a rule or an action. Without it, nothing makes the test again."""
    return MadeFrom(digest, test)


@dataclass(frozen=True, slots=True)
class Person:
    value: Mapping[str, Json]


def person(account: str, *, roles: Sequence[Role] | None = None, name: str | None = None, email: str | None = None) -> Person:
    """The person for whom the run works: ``testing.person("mia.member", roles=[role("clerk")])``.

    ``account`` is the name of their account at the business systems where each person has an account of their own. ``name`` and ``email`` are
    what the list of people says of them; without them, both are the account.
    """
    return Person(written(account=account, roles=roles, name=name, email=email))


@dataclass(frozen=True, slots=True)
class Remembered:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def remembered(agent: Agent | str, text: str, *, about: str | None = None) -> Remembered:
    """What an agent remembers when the test begins: ``testing.remembered(reader, "Wants letters on paper.", about="C-1")``.

    ``about`` is the value of the field that the memory of the agent is about.
    """
    used = Used()
    return Remembered(written(agent=used.id(agent), about=about, text=text), tuple(used.parts))


@dataclass(frozen=True, slots=True)
class Said:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def said(
    says: str,
    *,
    files: Sequence[Mapping[str, str | Sequence[Mapping[str, str]]]] | None = None,
    has: Sequence[str] | None = None,
    has_not: Sequence[str] | None = None,
    sources: Sequence[Read | str] | None = None,
    rows: Sequence[Sequence[str | int | Decimal | bool | None]] | None = None,
    in_order: Literal[True] | None = None,
    judge: Sequence[str] | None = None,
) -> Said:
    """One message of a person to an agent, and what its answer has to hold: ``testing.said("How many days?", has=["30"], sources=[find_rules])``.

    ``files`` come with it, each with its name and its text, or an archive with ``{"name": "letters.zip", "files": [...]}``. ``has`` and ``has_not`` are words of the answer, large and small letters
    are the same. ``sources`` says on which reads it rests, and ``judge`` asks a model about this answer alone. ``rows`` are those that a
    question about tables has to give, each as the list of its values, ``[["DE", "300.50"], ["AT", 50]]``, and with ``in_order`` in this
    order too. Without them, any answer will do.
    """
    used = Used()
    reads = None if sources is None else [f"read:{used.id(source)}" for source in sources]
    answer = written(has=has, has_not=has_not, sources=reads, rows=rows, in_order=in_order, judge=judge)
    return Said(written(says=says, files=files, answer=answer or None), tuple(used.parts))


class PackageTest(Part):
    __slots__ = ()
    kind: ClassVar[str] = "test"
    before: ClassVar[str] = "tests/"
    after: ClassVar[str] = ".yaml"


def package_test(
    id: str,
    of: Workflow | Agent | Rule | Action,
    *,
    title: str | None = None,
    description: str | None = None,
    must: bool | None = None,
    at: str | datetime | None = None,
    person: Person | None = None,
    start: Mapping[str, Value] | None = None,
    memory: Sequence[Remembered] | None = None,
    kept: Sequence[KeptThen] | None = None,
    input: Values | None = None,
    protect: Sequence[ProtectedThen] | None = None,
    variants: InVariants | None = None,
    talk: Sequence[str | Said] | None = None,
    answers: Sequence[Answer] | None = None,
    events: Sequence[EventThen] | None = None,
    faults: Sequence[Fault] | None = None,
    recorded: Sequence[Recorded] | None = None,
    others: Sequence[OtherAnswer] | None = None,
    expect: Expect,
    made_from: MadeFrom | None = None,
) -> PackageTest:
    """One test, of a workflow or of one agent, one rule or one action alone. It has to pass in every run before a release, unless
    ``must=False``.

    ``start`` says what each business system holds at the start, by the name of its connection, ``at`` what time it is, and ``person``
    for whom the run works. Without one, the agents work as themselves. ``memory`` is what agents remember at the start, and ``kept``
    what the workflow has kept from earlier runs. Without it, this is the first run.
    ``input`` is needed, unless a person talks with an agent that has ``chat``: then ``talk`` holds their messages, one after the other, and the
    agent gets no input. A message that says more than its text is a ``said``. Without ``person``, somebody with the first role of ``open_to`` writes.
    ``protect`` is what of the input somebody outside has encrypted or signed, one after the other: ``testing.encrypted``, ``testing.signed``.
    ``events`` are those for which the workflow waits. One that is not there does not come: the step fails at its deadline.
    With ``recorded``, what the systems answered in a real case, the test reaches no system at all, and ``start`` holds documents alone.
    ``variants`` runs the case for several variants of a decision table, one after the other, with ``testing.in_variants``. Only for a rule.
    ``others`` is what flows and agents of other packages answer. One without an answer there is asked for real, when the test is given its package.
    """
    if input is None and talk is None:
        raise WrongPackage(f'The test "{id}" has no "input": what does the {of.kind} "{of.id}" get?')
    if variants is not None and not isinstance(of, Rule):
        raise WrongPackage(f'Only a decision table has variants. Take "variants" out of the test "{id}", or let it test the rule alone.')
    value = written(
        id=checked_id(id, "a test"), title=title_from(id, title), description=description, **{of.kind: of.id},
        made_from=None if made_from is None else {"entry": f"{of.kind}:{of.id}", "digest": made_from.digest, "test": made_from.test}, must=must,
        at=None if at is None else moment_text(at), person=None if person is None else person.value, start=start,
        memory=None if memory is None else [one.value for one in memory],
        kept=None if kept is None else [one.value for one in kept], input=input or {},
        protect=None if protect is None else [one.value for one in protect], variants=None if variants is None else variants.value,
        talk=None if talk is None else [one if isinstance(one, str) else one.value for one in talk],
        answers=None if answers is None else [one.value for one in answers],
        events=None if events is None else [one.value for one in events],
        faults=None if faults is None else [one.value for one in faults],
        recorded=None if recorded is None else [one.value for one in recorded],
        others=None if others is None else [one.value for one in others], expect=expect.value,
    )  # fmt: skip
    groups: tuple[Sequence[Fault | Remembered | KeptThen | Recorded | Said], ...] = (
        faults or (), memory or (), kept or (), recorded or (), [one for one in talk or () if isinstance(one, Said)],
    )  # fmt: skip
    uses = (of, *(part for group in groups for one in group for part in one.uses), *expect.uses)
    return PackageTest(id, value, place_of_caller(), uses)
