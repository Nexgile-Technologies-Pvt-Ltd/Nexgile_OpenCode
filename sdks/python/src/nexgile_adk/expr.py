"""The expressions of an agent package, written with the operators of Python.

An expression is a text such as ``decimal(${input.amount}) > 500``. It is calculated when a case runs, by the Runtime, and never by Python::

    from nexgile_adk.expr import decimal

    when=lambda c: decimal(c.input.amount) > 500

docs/agents/expressions.md explains what the language can do. Python gives it its operators, but not ``and``, ``or``, ``not`` and
``if``: those ask at once whether something is true. Write ``all_of(a, b)``, ``any_of(a, b)`` and ``none_of(a, b)``.
"""

from __future__ import annotations

import unicodedata
from collections.abc import Iterator
from datetime import UTC, date, datetime, time
from decimal import Decimal
from typing import ClassVar, Final, NoReturn, TypeAlias

from nexgile_adk.errors import WrongExpression

__all__ = [
    "Expr", "Operand", "Reference", "RunReference", "StepReference", "WrongExpression", "all_of", "any_of", "contains", "days_between",
    "decimal", "ends_with", "first", "is_missing", "join", "length", "literal", "lower", "matches", "max_of", "min_of", "none_of", "number",
    "one_of", "pick", "round_to", "sort", "starts_with", "sum_of", "today", "trim", "unique", "where",
]  # fmt: skip


Operand: TypeAlias = "Expr | str | int | Decimal | date"
"""What can stand in an expression. ``bool`` is an ``int`` and ``datetime`` is a ``date``, for the type check."""

# How strongly the parts of an expression hold together, from the weakest to the strongest.
_OR, _AND, _NOT, _COMPARE, _SUM, _PRODUCT, _MINUS, _SINGLE = range(8)

_NOT_YET: Final = (
    'An expression has no value while Python runs: it is calculated for each case. So Python cannot take "and", "or", "not", "if", "in" and '
    'a chain such as a < b < c. Write all_of(a, b), any_of(a, b) or none_of(a), and for a decision between steps a "choose".'
)


class Expr:
    """A part of an expression. Every operator gives a new one, and nothing is calculated."""

    __slots__ = ("_level", "_text")
    _text: str
    _level: int

    def __init__(self, text: str, level: int = _SINGLE) -> None:
        object.__setattr__(self, "_text", text)
        object.__setattr__(self, "_level", level)

    def __str__(self) -> str:
        """The expression as it stands in a file of the package."""
        return self._text

    def __repr__(self) -> str:
        return f"<Expr {self._text}>"

    def __reduce__(self) -> tuple[object, ...]:
        return type(self), (self._text, self._level)

    def __format__(self, spec: str) -> str:
        raise WrongExpression(
            f'Nothing is calculated inside a text, so "{self._text}" cannot stand in one. Calculate it in a rule or a step before, and put its result here.'
        )

    def __setattr__(self, name: str, value: object) -> None:
        raise WrongExpression("An expression cannot be changed.")

    # --- What Python would decide at once -----------------------------------------------------------------------------------------------

    def __bool__(self) -> NoReturn:
        raise WrongExpression(_NOT_YET)

    def __contains__(self, item: object) -> NoReturn:
        raise WrongExpression('Python cannot take "in" for an expression. Write contains(the_list, value), or one_of(value, "DE", "AT").')

    def __iter__(self) -> Iterator[Expr]:
        raise WrongExpression('Nobody knows yet what is in this list. Go through it with a step "each".')

    def __len__(self) -> int:
        raise WrongExpression("Write length(value) in place of len(value): how long it is, is known only when a case runs.")

    def __and__(self, other: object) -> NoReturn:
        raise WrongExpression(_NOT_YET)

    __rand__ = __or__ = __ror__ = __xor__ = __rxor__ = __and__

    def __invert__(self) -> NoReturn:
        raise WrongExpression(_NOT_YET)

    def __mod__(self, other: object) -> NoReturn:
        raise WrongExpression(
            'An expression has "+", "-", "*" and "/". There is no rest of a division and no power. Write 19% as Decimal("0.19").'
        )

    __rmod__ = __floordiv__ = __rfloordiv__ = __pow__ = __rpow__ = __mod__

    # an expression that is equal to everything would be a trap in a set or as a key
    __hash__: ClassVar[None]  # type: ignore[assignment]

    # --- Comparisons --------------------------------------------------------------------------------------------------------------------

    def __eq__(self, other: object) -> Expr:  # type: ignore[override]
        return _join(self, "==", other, _COMPARE)

    def __ne__(self, other: object) -> Expr:  # type: ignore[override]
        return _join(self, "!=", other, _COMPARE)

    def __lt__(self, other: Operand) -> Expr:
        return _join(self, "<", other, _COMPARE)

    def __le__(self, other: Operand) -> Expr:
        return _join(self, "<=", other, _COMPARE)

    def __gt__(self, other: Operand) -> Expr:
        return _join(self, ">", other, _COMPARE)

    def __ge__(self, other: Operand) -> Expr:
        return _join(self, ">=", other, _COMPARE)

    # --- Calculating --------------------------------------------------------------------------------------------------------------------

    def __add__(self, other: Operand) -> Expr:
        return _join(self, "+", other, _SUM)

    def __radd__(self, other: Operand) -> Expr:
        return _join(other, "+", self, _SUM)

    def __sub__(self, other: Operand) -> Expr:
        return _join(self, "-", other, _SUM)

    def __rsub__(self, other: Operand) -> Expr:
        return _join(other, "-", self, _SUM)

    def __mul__(self, other: Operand) -> Expr:
        return _join(self, "*", other, _PRODUCT)

    def __rmul__(self, other: Operand) -> Expr:
        return _join(other, "*", self, _PRODUCT)

    def __truediv__(self, other: Operand) -> Expr:
        return _join(self, "/", other, _PRODUCT)

    def __rtruediv__(self, other: Operand) -> Expr:
        return _join(other, "/", self, _PRODUCT)

    def __neg__(self) -> Expr:
        return _Made(f"-{_within(self, _SINGLE)}", _MINUS)

    def __pos__(self) -> Expr:
        return self

    def __round__(self, digits: Operand | None = None) -> Expr:
        return round_to(self, digits)


class _Made(Expr):
    """What an operator or a function gives.

    Not `Expr` itself: when the right side of a comparison is of a class below the one of the left side, Python asks the right side first,
    and `a * 2 > b` would become `b < a * 2`.
    """

    __slots__ = ()


class Reference(Expr):
    """A value that is there when a case runs: ``c.input.amount`` is ``${input.amount}``.

    A field is an attribute. A name that Python does not take as one stands in brackets: ``c.input["unit-price"]``.
    """

    __slots__ = ("_path",)
    _path: tuple[str, ...]

    def __init__(self, *path: str) -> None:
        super().__init__(f"${{{'.'.join(path)}}}")
        object.__setattr__(self, "_path", path)

    def __reduce__(self) -> tuple[object, ...]:
        return Reference, self._path

    def __getattr__(self, name: str) -> Reference:
        # Python and its tools ask every object for names like these
        if name.startswith("_"):
            raise AttributeError(f'"{name}" is no field that can stand behind a point. Write ["{name}"].')
        return self[name]

    def __getitem__(self, name: str) -> Reference:
        if not isinstance(name, str):
            raise WrongExpression('A list has no numbers here. Go through it with a step "each", or ask with contains(the_list, value).')
        if problem := _field_problem(name):
            raise WrongExpression(problem)
        return Reference(*self._path, unicodedata.normalize("NFC", name))

    def __format__(self, spec: str) -> str:
        """In an f-string, the value stands in the text when the case runs: ``f"Refund for {c.input.invoiceId}"``."""
        if spec:
            raise WrongExpression(f'"{self._text}" is written into the text as it is, so ":{spec}" has no meaning here.')
        return self._text


class StepReference:
    """The result of a step: ``step.output.amount``."""

    __slots__ = ("id",)

    def __init__(self, id: str) -> None:
        self.id = id

    @property
    def output(self) -> Reference:
        return Reference("steps", self.id, "output")


class RunReference:
    """The run itself."""

    __slots__ = ()

    @property
    def id(self) -> Reference:
        return Reference("run", "id")

    @property
    def case_id(self) -> Reference:
        return Reference("run", "caseId")

    @property
    def started_at(self) -> Reference:
        return Reference("run", "startedAt")


def _field_problem(name: str) -> str | None:
    kinds = [unicodedata.category(sign)[0] for sign in name]
    if (
        name
        and len(name) <= 100
        and (name[0] == "_" or kinds[0] in "LN")
        and all(sign in "_-" or kind in "LMN" for sign, kind in zip(name, kinds, strict=True))
    ):
        return None
    return f'"{name[:60]}" is not the name of a field. It has letters, digits, "_" and "-", and at most 100 of them.'


# --- Values ---------------------------------------------------------------------------------------------------------------------------------


def _quoted(value: str) -> str:
    if "${" in value:
        raise WrongExpression(
            "A reference inside quotes stays as it is written and gets no value. Compare with the reference itself: c.input.name == c.input.other."
        )
    return '"' + value.translate({ord("\\"): "\\\\", ord('"'): '\\"', ord("\n"): "\\n", ord("\t"): "\\t", ord("\r"): "\\r"}) + '"'


def _moment(value: datetime) -> str:
    offset = value.utcoffset()
    if offset is None:
        raise WrongExpression(
            f"{value.isoformat()} has no time zone, so nobody knows which moment it is. Write datetime(..., tzinfo=UTC), or a date."
        )
    if offset.total_seconds() % 60:
        raise WrongExpression("The time zone of this moment has seconds. Write the moment in UTC.")
    return value.astimezone(UTC).replace(tzinfo=None).isoformat() + "Z" if not offset else value.isoformat()


def _written(value: object) -> str:
    """A value of Python as it stands in an expression."""
    match value:
        case bool():
            return "true" if value else "false"
        case int():
            return str(int(value))
        case Decimal():
            if not value.is_finite():
                raise WrongExpression(f"{value} is no number that an expression can have.")
            return f"{value:f}"
        case str():
            return _quoted(str.__str__(value))
        case datetime():
            return _moment(value)
        case date():
            return value.isoformat()
        case float():
            raise WrongExpression(
                f'A float loses digits: 0.1 + 0.2 is not 0.3. Write Decimal("{value!r}"), with the number in quotes, or a whole number.'
            )
        case None:
            raise WrongExpression("Nothing is equal to None in an expression. Ask is_missing(value), or none_of(is_missing(value)).")
        case set() | frozenset():
            raise WrongExpression(
                'A set has no order, so the package would be another one after each start of Python. Write the values one by one: one_of(value, "DE", "AT").'
            )
        case list() | tuple():
            raise WrongExpression('A list cannot stand in an expression. Write its values one by one: one_of(value, "DE", "AT").')
        case time():
            raise WrongExpression("A time of day cannot be compared. Use a moment: datetime(..., tzinfo=UTC).")
        case _ if callable(value):
            raise WrongExpression(
                f'"{getattr(value, "__name__", type(value).__name__)}" is a function of Python, and it does not run for a case. An expression can use only what is in nexgile_adk.expr.'
            )
        case _:
            raise WrongExpression(
                f"A value of the type {type(value).__name__} cannot stand in an expression. Texts, whole numbers, Decimal, True, False, date and datetime can."
            )


def literal(value: Operand) -> Expr:
    """A value of Python as an expression. Needed only when nothing around it is an expression: ``literal(1) / 3``."""
    if isinstance(value, Expr):
        return value
    text = _written(value)
    return _Made(text, _MINUS if text.startswith("-") else _SINGLE)


def _within(value: object, level: int) -> str:
    """The text of a part, in brackets when the part around it would tear it apart."""
    part = value if isinstance(value, Expr) else literal(value)  # type: ignore[arg-type]
    return part._text if part._level >= level else f"({part._text})"


def _join(left: object, sign: str, right: object, level: int) -> Expr:
    # from left to right: 10 - (3 - 2) is something else than 10 - 3 - 2, and a comparison has two sides
    first = level + 1 if level == _COMPARE else level
    return _Made(f"{_within(left, first)} {sign} {_within(right, level + 1)}", level)


def _call(name: str, *values: object) -> Expr:
    return _Made(f"{name}({', '.join(_within(value, _OR) for value in values)})")


def _pattern(text: str) -> str:
    r"""A pattern between quotes. ``\d`` and ``\.`` stay as a person knows them, although a text of the language begins a sign of its own there."""
    _quoted(text)
    written = ""
    signs = iter(text)
    for sign in signs:
        if sign != "\\":
            written += _quoted(sign)[1:-1]
            continue
        after = next(signs, "")
        written += ("\\" if after.isprintable() and after not in "ntr\\\"'" else "\\\\") + _quoted(after)[1:-1]
    return written


# --- and, or, not ---------------------------------------------------------------------------------------------------------------------------


def _all(sign: str, level: int, parts: tuple[Expr | bool, ...]) -> Expr:
    for part in parts:
        if not isinstance(part, Expr | bool):
            raise WrongExpression(f"{_written(part)} is neither true nor false. Compare it with something.")
    if not parts:
        raise WrongExpression("Give at least one condition.")
    if len(parts) == 1:
        return literal(parts[0])

    def side(part: Expr | bool) -> str:
        # "a and b and c" needs no brackets. "and" beside "or" does: nobody has to know which one comes first
        return _within(part, level if isinstance(part, Expr) and part._level == level else _NOT)

    return _Made(f" {sign} ".join(map(side, parts)), level)


def all_of(*conditions: Expr | bool) -> Expr:
    """True when every condition is: ``a and b``. The next one is looked at only when the one before is true."""
    return _all("and", _AND, conditions)


def any_of(*conditions: Expr | bool) -> Expr:
    """True when at least one condition is: ``a or b``. The next one is looked at only when the one before is not true."""
    return _all("or", _OR, conditions)


def none_of(*conditions: Expr | bool) -> Expr:
    """True when no condition is: ``not a``, or ``not (a or b)``."""
    return _Made(f"not {_within(_all('or', _OR, conditions), _NOT)}", _NOT)


# --- The functions of the language ----------------------------------------------------------------------------------------------------------


def contains(value: Operand, part: Operand) -> Expr:
    """True when the text holds the part, or the list holds the value. Capital letters count: write ``lower`` around both when they should not."""
    return _call("contains", value, part)


def starts_with(value: Operand, part: Operand) -> Expr:
    """True when the text begins with the part."""
    return _call("starts_with", value, part)


def ends_with(value: Operand, part: Operand) -> Expr:
    """True when the text ends with the part."""
    return _call("ends_with", value, part)


def matches(value: Operand, pattern: str) -> Expr:
    r"""True when the pattern is found in the text: ``matches(c.input.iban, r"^[A-Z]{2}\d{2}")``. ``^`` and ``$`` stand for its start and end.

    It is no pattern of the module ``re``: it cannot look around, and it cannot point back to a bracket.
    """
    if not isinstance(pattern, str):
        raise WrongExpression('A pattern is written in the package, and never taken from a value: matches(value, r"^[A-Z]{2}").')
    return _Made(f'matches({_within(value, _OR)}, "{_pattern(pattern)}")')


def lower(value: Operand) -> Expr:
    """The text in small letters, the same in every language."""
    return _call("lower", value)


def trim(value: Operand) -> Expr:
    """The text without spaces and line ends at its start and its end."""
    return _call("trim", value)


def length(value: Operand) -> Expr:
    """``len`` of the language: the number of characters of a text, or of items of a list."""
    return _call("len", value)


def number(value: Operand) -> Expr:
    """The whole number that the text holds. Everything else is an error, never 0."""
    return _call("number", value)


def decimal(value: Operand) -> Expr:
    """The number that the text holds, exactly. Everything else is an error, never 0."""
    return _call("decimal", value)


def round_to(value: Operand, digits: Operand | None = None) -> Expr:
    """``round`` of the language, to a whole number or to 0 to 6 digits after the point. A half goes away from zero. ``round(value, 2)`` does the same."""
    return _call("round", value) if digits is None else _call("round", value, digits)


def min_of(*values: Operand) -> Expr:
    """``min`` of the language: the smallest of several numbers, amounts, days or moments, or of one list."""
    return _call("min", *values)


def max_of(*values: Operand) -> Expr:
    """``max`` of the language: the largest of several numbers, amounts, days or moments, or of one list."""
    return _call("max", *values)


def days_between(start: Operand, end: Operand) -> Expr:
    """How many days the end is after the start, by the calendar: below zero when it is before."""
    return _call("days_between", start, end)


def today() -> Expr:
    """The day on which the run started, in the time zone of the workflow. It is not the day on which Python runs."""
    return _call("today")


def one_of(value: Operand, *values: Operand) -> Expr:
    """True when the value is one of those that follow: ``one_of(c.input.country, "DE", "AT")``."""
    if not values:
        raise WrongExpression('Name the values too: one_of(c.input.country, "DE", "AT").')
    return _call("one_of", value, *values)


def is_missing(value: Expr) -> Expr:
    """True when there is no value: the field is not there or is null, or its step was skipped. An empty text is a value."""
    if not isinstance(value, Reference):
        raise WrongExpression("Only a reference can be missing, such as c.input.limit.")
    return _call("is_missing", value)


# --- The functions that go through a list. The name of a field stands in quotes, as a path: "amount", "customer.country" --------------------


def _named(function: str, *names: object) -> None:
    for name in names:
        if name is not None and not isinstance(name, str):
            raise WrongExpression(
                f'{function} takes names that are written in the package and never taken from a value: {function}(c.input.lines, "amount").'
            )


def where(items: Operand, *condition: Operand) -> Expr:
    """The items that fit, in their order: ``where(c.input.lines, "amount", ">", 100)``, and for simple items ``where(c.input.tags, "!=", "new")``.

    With a field alone, ``where(c.input.lines, "discount")``, those that have it. An item without the field never fits.
    """
    if not 1 <= len(condition) <= 3:
        raise WrongExpression('Write the condition in parts: where(c.input.lines, "amount", ">", 100).')
    _named("where", condition[0], condition[1] if len(condition) == 3 else None)
    return _call("where", items, *condition)


def sort(items: Operand, *by: str) -> Expr:
    """The items in order, the smallest first: ``sort(c.input.lines, "amount")``. With ``"down"`` at the end the largest comes first."""
    _named("sort", *by)
    return _call("sort", items, *by)


def first(items: Operand, count: Operand) -> Expr:
    """The first items of the list, at most so many."""
    return _call("first", items, count)


def unique(items: Operand, field: str | None = None) -> Expr:
    """Each value only once, or of the items with the same value in a field only the first one."""
    _named("unique", field)
    return _call("unique", items) if field is None else _call("unique", items, field)


def pick(items: Operand, field: str) -> Expr:
    """What stands in this field of each item, as a list."""
    _named("pick", field)
    return _call("pick", items, field)


def sum_of(items: Operand, field: str | None = None) -> Expr:
    """``sum`` of the language: all numbers or amounts of a list together, exactly. Amounts have to be in one currency."""
    _named("sum_of", field)
    return _call("sum", items) if field is None else _call("sum", items, field)


def join(items: Operand, between: str) -> Expr:
    """The texts of a list as one text, with this between them."""
    _named("join", between)
    return _call("join", items, between)
