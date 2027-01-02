"""What all words of the kit share: the parts of a package, who wrote them where, and how a value of Python is written in a file."""

from __future__ import annotations

import re
import sys
from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import ClassVar, Literal, NewType, TypeAlias, TypeVar

from nexgile_adk._yaml import Json
from nexgile_adk.errors import WrongExpression, WrongPackage
from nexgile_adk.expr import Expr, Reference, RunReference, literal

__all__ = [
    "Amount", "AnswerClock", "Answered", "Condition", "Day", "Duration", "Found", "Given", "Money", "Owner", "Part", "Person", "Place", "Requested", "Role", "Value", "money",
    "person", "role",
]  # fmt: skip

# --- Where something stands in the code ---------------------------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Place:
    """The file and the line of the code that wrote something."""

    file: str
    line: int

    def __str__(self) -> str:
        return f"{self.file}:{self.line}"


def place_of_caller() -> Place:
    """The first line outside of the kit, going up from here."""
    frame = sys._getframe(1)
    while frame.f_back is not None and frame.f_globals.get("__name__", "").partition(".")[0] == __package__:
        frame = frame.f_back
    return Place(frame.f_code.co_filename, frame.f_lineno)


# --- Values -------------------------------------------------------------------------------------------------------------------------------

Value: TypeAlias = "bool | int | str | Decimal | date | Reference | Mapping[str, Value] | Sequence[Value] | None"
"""What a field can be given: a fixed value, or a reference to one that is there when a case runs. A text may hold ``${…}``."""

Duration: TypeAlias = str | timedelta
"""``"48h"``, ``"10d"``, or a ``timedelta``."""

AnswerClock: TypeAlias = Literal["working_days", "working_hours"]
"""Which part of the time counts for an answer: ``"working_days"`` leaves out the days on which nobody works in the area, and ``"working_hours"`` the
nights too, so ``"16h"`` are two days of eight hours. The area says when people work."""

Day: TypeAlias = str | date
Amount: TypeAlias = str | int | Decimal

_LARGEST = 2**53 - 1
_UNITS = ((86_400, "d"), (3_600, "h"), (60, "m"), (1, "s"))


def amount_text(value: Amount) -> str:
    """An exact number as a text."""
    if isinstance(value, bool) or not isinstance(value, str | int | Decimal):
        literal(value)  # says for a float and for everything else what to write
        raise WrongPackage(f'{value!r} is no amount. Write a text such as "5000.00", a Decimal or a whole number.')
    return value if isinstance(value, str) else str(literal(value))


def maybe_amount(value: Amount | None) -> str | None:
    return None if value is None else amount_text(value)


def duration_text(value: Duration, clock: AnswerClock | None = None) -> str:
    if isinstance(value, str):
        return value
    if not isinstance(value, timedelta):
        raise WrongPackage(f'{value!r} is no duration. Write a number with its unit, such as "48h" or "10d", or a timedelta.')
    seconds, rest = divmod(value, timedelta(seconds=1))
    if rest or seconds <= 0:
        raise WrongPackage(f"{value!r} is no duration for a package. It has whole seconds, and at least one.")
    # a day of work has not 24 hours, so a package that counts them writes no days
    units = _UNITS[1:] if clock == "working_hours" else _UNITS
    return next(f"{seconds // size}{unit}" for size, unit in units if seconds % size == 0)


def maybe_duration(value: Duration | None, clock: AnswerClock | None = None) -> str | None:
    return None if value is None else duration_text(value, clock)


def day_text(value: Day) -> str:
    if isinstance(value, datetime):
        raise WrongPackage(f"{value!r} is a moment, and here stands a day: value.date().")
    if not isinstance(value, str | date):
        raise WrongPackage(f'{value!r} is no day. Write a text such as "2027-01-31", or a date.')
    return value if isinstance(value, str) else value.isoformat()


def moment_text(value: str | datetime) -> str:
    return value if isinstance(value, str) else str(literal(value))


class Share(float):
    """A share that stands in the package as a number, such as 0.3. Nobody calculates with it, so it may be a float."""

    __slots__ = ()


def share(value: float, name: str) -> Share:
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise WrongPackage(f"{value!r} is no share. Write a number, such as {name}=0.3.")
    return Share(value)


def json_of(value: object) -> Json:
    """A value of Python as it stands in a file."""
    match value:
        case None | bool():
            return value
        case int():
            if abs(value) > _LARGEST:
                raise WrongPackage(f'{value} has more than 15 digits, and not every program keeps them all. Write it as a text: "{value}".')
            return int(value)
        case Share():
            return value
        case str():
            return str.__str__(value)
        case Reference():
            return str(value)
        case Expr():
            return format(value)  # says that nothing is calculated here
        case Decimal() | date():
            return str(literal(value))
        case Mapping():
            for name in value:
                if not isinstance(name, str):
                    raise WrongPackage(f"The name of a field is a text. This one is {name!r}.")
            return {str.__str__(name): json_of(item) for name, item in value.items()}
        case list() | tuple():
            return [json_of(item) for item in value]
        case set() | frozenset():
            raise WrongPackage(
                "A set has no order, so the package would be another one after each start of Python. Write a list, or sorted(the_set)."
            )
        case Iterator():
            raise WrongPackage("This can be gone through only once. Write a list: list(...).")
        case Part():
            raise WrongPackage(f'{value} is a part of the package and no value. Use what a step gives: step.output["name"].')
        case _:
            try:
                literal(value)  # type: ignore[arg-type]
            except WrongExpression as error:
                raise WrongPackage(str(error)) from None
            raise WrongPackage(f"A value of the type {type(value).__name__} cannot stand in a file.")


def written(**values: object) -> dict[str, Json]:
    """The fields that are given, in this order. ``_`` at the end of a name is for the words that Python keeps for itself: ``for_``."""
    return {name.removesuffix("_"): json_of(value) for name, value in values.items() if value is not None}


def title_from(id: str, title: str | None) -> str:
    """A title for people. Without one, the words of the id: ``read-letter`` is ``Read letter``."""
    if title is not None:
        return title
    if not isinstance(id, str):
        raise WrongPackage(f'{id!r} is no id. An id is a text, such as "read-letter".')
    words = id.replace("-", " ").strip()
    return words[:1].upper() + words[1:]


_ID = re.compile(r"[a-z0-9][a-z0-9-]*")


def checked_id(id: object, what: str) -> str:
    """An id that can be the name of a file. All else about it says the check of the package."""
    if isinstance(id, str) and _ID.fullmatch(id) and len(id) <= 64:
        return str.__str__(id)
    raise WrongPackage(
        f"{id!r} cannot be the id of {what}. An id has at most 64 small letters a to z, digits and hyphens, and does not begin with a hyphen. "
        'For example "book-refund".'
    )


# --- People, roles and money --------------------------------------------------------------------------------------------------------------

Role = NewType("Role", str)
Person = NewType("Person", str)
Owner: TypeAlias = Role | Person


def role(id: str) -> Role:
    """A role of the area in which the package runs. The settings of the area say who has it.

    >>> role("finance-lead")
    'role:finance-lead'
    """
    return Role(f"role:{checked_id(id, 'a role')}")


def person(name: str) -> Person:
    """One person, by the name with which they sign in.

    >>> person("mia@acme.test")
    'person:mia@acme.test'
    """
    if not isinstance(name, str) or not name.strip():
        raise WrongPackage(f'{name!r} cannot be a person. Write the name with which this person signs in: person("mia@acme.test").')
    return Person(f"person:{name}")


@dataclass(frozen=True, slots=True)
class Money:
    amount: str
    currency: str


def money(amount: Amount, currency: str) -> Money:
    """An amount of money. The amount is a text or a ``Decimal``, so that no digit is lost: ``money("5000.00", "EUR")``."""
    return Money(amount_text(amount), currency)


def money_fields(value: Money) -> dict[str, Json]:
    if not isinstance(value, Money):
        raise WrongPackage(f'{value!r} is no money. Write money("5000.00", "EUR").')
    return {"amount": value.amount, "currency": value.currency}


# --- What an expression can use -----------------------------------------------------------------------------------------------------------


class Requested:
    """In a call: the input."""

    __slots__ = ()

    @property
    def input(self) -> Reference:
        """What the case, the read or the action was given: ``c.input.amount``."""
        return Reference("input")


class Given(Requested):
    """Before something happens: the input, and the run."""

    __slots__ = ()

    @property
    def run(self) -> RunReference:
        """The run: ``c.run.case_id``."""
        return RunReference()


class Entry(Given):
    """For each entry of a list: the input, the run, the entry and its place."""

    __slots__ = ()

    @property
    def item(self) -> Reference:
        """The entry: ``c.item.number``, or ``c.item`` when the list holds texts or numbers."""
        return Reference("item")

    @property
    def index(self) -> Reference:
        """Its place in the list, from 0."""
        return Reference("index")


class Found(Given):
    """After something was read: the input, the run, and what was found."""

    __slots__ = ()

    @property
    def output(self) -> Reference:
        """What came back: ``c.output.status``."""
        return Reference("output")


class Answered:
    """In an answer of a business system: the answer alone."""

    __slots__ = ()

    @property
    def output(self) -> Reference:
        """What came back: ``c.output.error``."""
        return Reference("output")


C = TypeVar("C", contravariant=True)
Condition: TypeAlias = "Expr | bool | str | Callable[[C], Expr | bool]"
"""An expression: ``lambda c: c.input.amount > 500``, a value that is one already, or its text ``"${input.amount} > 500"``."""


def expression_text(value: Condition[C], c: C) -> str:
    """The text of an expression. A text is taken as it is: it is written in the language of the package."""
    made = value(c) if callable(value) else value
    if isinstance(made, str) and not callable(value):
        return made
    return str(literal(made))


def sum_text(of: Condition[Given]) -> str:
    """What is added up of each one: the name of a field of the input, or an expression."""
    return str(Reference("input")[of]) if isinstance(of, str) and of.isidentifier() else expression_text(of, Given())


NEVER_BY = "Who must not decide is a list: never_by=lambda c: [c.input.employee]."


def list_of_values(parts: Callable[[Given], Sequence[Value]] | Sequence[Value], wrong: str) -> list[Json]:
    """What makes two of them the same: a list, or what gives it."""
    made = parts(Given()) if callable(parts) else parts
    if isinstance(made, str) or not isinstance(made, Sequence):
        raise WrongPackage(wrong)
    return [json_of(part) for part in made]


def maybe_expression(value: Condition[C] | None, c: C) -> str | None:
    return None if value is None else expression_text(value, c)


def value_with(value: Value | Callable[[C], Value], c: C) -> Json:
    """A value that may need the input: ``lambda c: {"number": c.input.orderId}``."""
    return json_of(value(c) if callable(value) else value)


# --- The parts of a package ---------------------------------------------------------------------------------------------------------------


@dataclass(frozen=True, eq=False, repr=False, slots=True)
class Part:
    """One file of a package, or one line of the files that name the connections and the models."""

    id: str
    value: Mapping[str, Json]
    place: Place
    uses: tuple[Part, ...] = ()
    # the lines of what is inside, by its path in the file
    inside: Mapping[tuple[str | int, ...], Place] = field(default_factory=dict)
    # those beside the file, by their path in its folder: only a skill has some. A template is a file itself, with the path ""
    files: Mapping[str, bytes] = field(default_factory=dict)

    kind: ClassVar[str] = "part"
    before: ClassVar[str] = ""
    after: ClassVar[str] = ""

    def __repr__(self) -> str:
        return f'<{self.kind} "{self.id}" of {self.place}>'

    @property
    def path(self) -> str:
        """The file in the package."""
        return f"{self.before}{self.id}{self.after}"


class Used:
    """Collects the parts that a part names, so that a package holds them without being told."""

    def __init__(self) -> None:
        self.parts: list[Part] = []

    def id(self, part: Part | str | None) -> str | None:
        if isinstance(part, Part):
            self.parts.append(part)
            return part.id
        return part

    def ref(self, part: Part | str) -> str:
        """``read:get-invoice``."""
        if isinstance(part, str):
            return part
        self.parts.append(part)
        return f"{part.kind}:{part.id}"


def text_or_file(text: str | Path, place: Place) -> str:
    """A text, or what is in a file beside the code. Every line ends as in a package, also when Windows wrote the file."""
    if isinstance(text, Path):
        path = Path(place.file).parent / text
        try:
            text = path.read_bytes().decode("utf-8-sig")
        except UnicodeDecodeError:
            raise WrongPackage(f"{path} is no text in UTF-8.") from None
    if not isinstance(text, str):
        raise WrongPackage(f'{text!r} is no text. Write the text itself, or the path of its file: Path("refund.cedar").')
    return text.replace("\r\n", "\n")
