"""The expressions of an agent package, written with the operators of Python.

An expression is a text such as ``decimal(${input.amount}) > 500``. It is calculated when a case runs, by the Runtime, and never by Python::

    from nexgile_adk.expr import decimal

    when=lambda c: decimal(c.input.amount) > 500

docs/agents/expressions.md explains what the language can do. Python gives it its operators, but not ``and``, ``or``, ``not`` and
``if``: those ask at once whether something is true. Write ``all_of(a, b)``, ``any_of(a, b)`` and ``none_of(a, b)``.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterator
from datetime import UTC, date, datetime, time
from decimal import Decimal
from typing import ClassVar, Final, Literal, NoReturn, TypeAlias

from nexgile_adk.errors import WrongExpression

__all__ = [
    "Column", "DateUnit", "DeadlineReference", "Expr", "Language", "Operand", "Reference", "RunReference", "Separator", "StepReference", "WrongExpression", "all_of", "any_of",
    "base64_decode", "base64_encode", "chunk", "contains", "date_add", "days_between", "decimal", "ends_with", "first", "flatten", "format_date",
    "format_number", "group", "group_sum", "hash_of", "in_parts", "is_missing", "is_right_number", "join", "keys", "length", "literal", "lower", "matches", "max_of", "merge",
    "min_of", "minutes_between", "month_end", "month_start", "none_of", "number", "one_of", "parse_csv", "parse_date", "parse_json", "parse_number", "parse_short_table",
    "pick", "round_to",
    "share_out", "sort", "starts_with", "sum_of", "to_csv", "to_short_table", "today", "trim", "unique", "url_decode", "url_encode", "values", "where", "working_days_between", "write_as",
]  # fmt: skip


Operand: TypeAlias = "Expr | str | int | Decimal | date"
"""What can stand in an expression. ``bool`` is an ``int`` and ``datetime`` is a ``date``, for the type check."""

DateUnit: TypeAlias = Literal["years", "months", "weeks", "days", "working_days", "hours", "minutes"]
"""What can be added to a date or a time."""

Language: TypeAlias = Literal[
    "en", "de", "de-AT", "de-CH", "fr", "es", "it", "nl", "pl", "pt", "cs", "hu", "ro", "da", "sv", "nb", "fi", "tr"
]
"""The languages whose numbers, months and days are known."""

Separator: TypeAlias = Literal[",", ";", "|", "\t"]
"""What stands between the cells of a table."""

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


_KEPT: Final = frozenset({"and", "or", "not", "true", "false", "null", "none", "nil", "undefined", "if", "in"})


class Column(Reference):
    """A column of a row, in a condition or a formula about a table. It stands there with its name alone: ``region == "DE"``."""

    __slots__ = ()

    def __init__(self, name: str, table: str | None = None) -> None:
        if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name) or len(name) > 100:
            raise WrongExpression(
                f'{name!r} is no field of an object. It has at most 100 letters a to z, digits and "_", and does not begin with a digit.'
            )
        super().__init__(name)
        # a word of the language needs the sign that it is a column
        text = f"${{row.{name}}}" if name.lower() in _KEPT else name
        # a column of another table stands behind the name of this table, in a number over a thing
        object.__setattr__(self, "_text", text if table is None else f"{table}.{name}")
        object.__setattr__(self, "_path", (name,) if table is None else (name, table))

    def __reduce__(self) -> tuple[object, ...]:
        return Column, self._path

    def __getitem__(self, name: str) -> Reference:
        raise WrongExpression(f'"{self._text}" is one value of a row, and "{name}" is nothing in it.')


class StepReference:
    """The result of a step: ``step.output.amount``."""

    __slots__ = ("id",)

    def __init__(self, id: str) -> None:
        self.id = id

    @property
    def output(self) -> Reference:
        return Reference("steps", self.id, "output")


class PersonReference:
    """For whom a run works: whoever talks with the agent, or started the run in their own name. Null in a run for nobody."""

    __slots__ = ()

    @property
    def id(self) -> Reference:
        return Reference("run", "person", "id")

    @property
    def name(self) -> Reference:
        return Reference("run", "person", "name")

    @property
    def email(self) -> Reference:
        return Reference("run", "person", "email")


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

    @property
    def person(self) -> PersonReference:
        return PersonReference()


class DeadlineReference:
    """Until when an answer counts, in the words of an email."""

    __slots__ = ()

    @property
    def day(self) -> Reference:
        return Reference("deadline", "day")

    @property
    def time(self) -> Reference:
        return Reference("deadline", "time")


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


def is_right_number(value: Operand, kind: Literal["iban", "bic", "routing-number", "vat-id", "gtin"]) -> Expr:
    """True when it is such a number and its check digits fit: ``is_right_number(c.input.account, "iban")``.

    Spaces, dots and small letters do not matter. Whose number it is, nobody can see in it.
    """
    return _call("is_right_number", value, kind)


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


def minutes_between(start: Operand, end: Operand) -> Expr:
    """How many minutes the end is after the start, each of them without its seconds: below zero when it is before. Hours are this ``/ 60``."""
    return _call("minutes_between", start, end)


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


def about_rows(function: str, *given: Expr | None) -> Expr:
    """A function of a formula, over all rows that count: ``sum(net_amount)``."""
    for value in given:
        if value is not None and not isinstance(value, Expr):
            raise WrongExpression(
                f"{function}() goes over the rows, and {value!r} is the same in each of them. Name a column: c.{function}(c.row.net_amount)."
            )
    return _call(function, *(value for value in given if value is not None))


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


# --- The functions that give a list another shape -----------------------------------------------------------------------------------------------


def merge(items: Operand, other: Operand, key: str, keep: Literal["all", "both", "left"] | None = None) -> Expr:
    """Two lists as one: items with the same key become one item with the fields of both.

    ``"all"`` keeps every item, also without a partner, and holds when nothing is written. ``"both"`` keeps only pairs, ``"left"`` every item
    of the first list. The key is a field, ``"part = number"`` where the second list names it otherwise, or several with a comma between them.
    """
    _named("merge", key, keep)
    return _call("merge", items, other, key) if keep is None else _call("merge", items, other, key, keep)


def group(items: Operand, key: str) -> Expr:
    """The items with the same value in a field together: one item for each value, with this field and with the list ``items``."""
    _named("group", key)
    return _call("group", items, key)


def group_sum(items: Operand, key: str, field: str) -> Expr:
    """The sum of a field for each value of another one, exactly: ``group_sum(c.input.lines, "plant", "amount")``."""
    _named("group_sum", key, field)
    return _call("group_sum", items, key, field)


def share_out(
    items: Operand, amount: Operand, name: str, by: str | None = None, digits: Literal[0, 1, 2, 3, 4, 5, 6] | None = None
) -> Expr:
    """The items, each with its part of an amount in a new field: ``share_out(c.input.centres, c.input.total, "amount", "share")``.

    All parts together are exactly the amount, to the last cent. ``by`` names the field that says how large each part is beside the others.
    ``digits`` says how many a part has after the point, 0 for pieces. Without it, they are those of the currency, or 2.
    """
    _named("share_out", name, by)
    given: list[Operand] = [name] if by is None else [name, by]
    return _call("share_out", items, amount, *given) if digits is None else _call("share_out", items, amount, *given, digits)


def in_parts(amount: Operand, count: Operand, digits: Literal[0, 1, 2, 3, 4, 5, 6] | None = None) -> Expr:
    """An amount in so many equal parts, as a list: ``in_parts(c.input.total, 3)``. Together they are exactly the amount."""
    return _call("in_parts", amount, count) if digits is None else _call("in_parts", amount, count, digits)


def chunk(items: Operand, count: Operand) -> Expr:
    """The list cut into lists with at most so many items, for a system that takes 100 at a time."""
    return _call("chunk", items, count)


def flatten(items: Operand, field: str | None = None) -> Expr:
    """A list of lists as one list, or all items of the lists that stand in a field: ``flatten(c.input.orders, "lines")``."""
    _named("flatten", field)
    return _call("flatten", items) if field is None else _call("flatten", items, field)


def keys(value: Operand) -> Expr:
    """The names of the fields of an object that have a value, in the order of the alphabet."""
    return _call("keys", value)


def values(value: Operand) -> Expr:
    """What stands in the fields of an object, in the same order as ``keys`` has their names."""
    return _call("values", value)


# --- The functions of dates and times -----------------------------------------------------------------------------------------------------------


def date_add(value: Operand, count: Operand, unit: DateUnit, holidays: Operand | None = None) -> Expr:
    """The date or time so much later, or earlier with a count below zero: ``date_add(c.input.due, 1, "months")``.

    Where a month is shorter, it is its last day. Working days are Monday to Friday without the dates of the list of holidays.
    """
    return _call("date_add", value, count, unit) if holidays is None else _call("date_add", value, count, unit, holidays)


def working_days_between(start: Operand, end: Operand, holidays: Operand | None = None) -> Expr:
    """How many working days the end is after the start: from Friday to Monday it is 1. Below zero when the end is before.

    In a number of the company the words of its map say which days count, and no list of holidays stands there. Where the map has more than one
    kind, name the title of the word: ``working_days_between(c.row.ordered_on, c.row.shipped_on, "Working day")``.
    """
    return _call("working_days_between", start, end) if holidays is None else _call("working_days_between", start, end, holidays)


def month_start(value: Operand) -> Expr:
    """The first day of the month in which this date is."""
    return _call("month_start", value)


def month_end(value: Operand) -> Expr:
    """The last day of the month in which this date is."""
    return _call("month_end", value)


def _with_place(function: str, value: Operand, pattern: str, zone: Operand | None, language: Operand | None) -> Expr:
    if not isinstance(pattern, str):
        raise WrongExpression(f'A pattern is written in the package, and never taken from a value: {function}(value, "dd.MM.yyyy").')
    return _call(function, value, pattern, *(place for place in (zone, language) if place is not None))


def format_date(value: Operand, pattern: str, zone: Operand | None = None, language: Language | Expr | None = None) -> Expr:
    """The date or time as a text: ``format_date(c.input.sentAt, "dd.MM.yyyy HH:mm", "Europe/Berlin")``.

    Without a zone it is the one of the workflow, and without a language the names of months and days are English.
    """
    return _with_place("format_date", value, pattern, zone, language)


def parse_date(value: Operand, pattern: str, zone: Operand | None = None, language: Language | Expr | None = None) -> Expr:
    """The date that the text holds, written with this pattern. With hours in the pattern it is a time. Everything else is an error."""
    return _with_place("parse_date", value, pattern, zone, language)


# --- The functions that read and write the texts of other programs ------------------------------------------------------------------------------


def hash_of(value: Operand, key: str | None = None, form: Literal["hex", "base64"] | None = None) -> Expr:
    """``hash`` of the language: the SHA-256 of the text, or its HMAC with a hash key of the area. Only a step ``data`` can use a key."""
    if key is not None and not isinstance(key, str):
        raise WrongExpression('The name of a hash key is written in the package, and never taken from a value: hash_of(value, "partner").')
    if form is not None and key is None:
        raise WrongExpression('Only the hash with a key can be written as base64: hash_of(value, "partner", "base64").')
    return _call("hash", value, *(part for part in (key, form) if part is not None))


def base64_encode(value: Operand) -> Expr:
    """The text in base64."""
    return _call("base64_encode", value)


def base64_decode(value: Operand) -> Expr:
    """The text that stands in base64. Something that is no base64 or no text is an error."""
    return _call("base64_decode", value)


def url_encode(value: Operand) -> Expr:
    """The text as it can stand in an address."""
    return _call("url_encode", value)


def url_decode(value: Operand) -> Expr:
    """The text that stands in a part of an address."""
    return _call("url_decode", value)


def parse_json(value: Operand) -> Expr:
    """The value that stands in a text of JSON. A number with digits after the point becomes a text such as ``"12.50"``, as amounts are."""
    return _call("parse_json", value)


def parse_short_table(value: Operand) -> Expr:
    """The value that stands in a text of the short form that ``to_short_table`` writes. Say its shape in a step ``data``."""
    return _call("parse_short_table", value)


def to_short_table(items: Operand) -> Expr:
    """A list in a short form for a model: the names of the fields once, and each entry in one line. An agent gets it without this, with ``lists``."""
    return _call("to_short_table", items)


def _table(function: str, value: Operand, columns: str, separator: Separator | None, language: Language | Expr | None) -> Expr:
    if not isinstance(columns, str):
        raise WrongExpression(f'The columns are written in the package, and never taken from a value: {function}(value, "part, price").')
    if separator is None and language is None:
        return _call(function, value, columns)
    more = () if language is None else (language,)
    return _call(function, value, columns, separator or ",", *more)


def parse_csv(value: Operand, columns: str, separator: Separator | None = None, language: Language | Expr | None = None) -> Expr:
    """The rows of a table that is written as CSV: ``parse_csv(c.input.file, "part, price = Unit price: decimal", ";", "de")``.

    A type is text, whole, decimal, date, time or boolean, with ``?`` where a cell may be empty.
    """
    return _table("parse_csv", value, columns, separator, language)


def to_csv(items: Operand, columns: str, separator: Separator | None = None, language: Language | Expr | None = None) -> Expr:
    """The items of a list as a table in CSV, with these fields as columns: ``to_csv(c.input.lines, "part = Part number, price", ";", "de")``."""
    return _table("to_csv", items, columns, separator, language)


def format_number(value: Operand, language: Language | Expr, digits: Literal[0, 1, 2, 3, 4, 5, 6] | None = None) -> Expr:
    """The number or amount as people write it in this language: ``format_number(c.input.total, "de", 2)``."""
    return _call("format_number", value, language) if digits is None else _call("format_number", value, language, digits)


def parse_number(value: Operand, language: Language | Expr) -> Expr:
    """The exact number that people wrote in this language. Everything else is an error, and never another number."""
    return _call("parse_number", value, language)


def write_as(value: Operand, pattern: str) -> Expr:
    """The number of a customer or an order as a system writes it: ``write_as(c.input.order_number, "K-0000000")`` is ``"K-0004711"`` for ``"k 4711"``.

    Each ``0`` of the pattern is the place of a digit. Other letters or too many digits are an error, and never another number.
    """
    return _call("write_as", value, pattern)
