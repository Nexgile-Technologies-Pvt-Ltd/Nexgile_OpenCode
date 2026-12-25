"""Compares a value with a shape of ``nexgile_adk.data``, as the Runtime does it: what a function gets, and what it gives.

An amount comes in as a ``Decimal``. As a text it would be a trap: ``"1.00" * 2`` is ``"1.001.00"`` in Python, without an error.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, time
from decimal import Decimal
from typing import Any, Literal, SupportsIndex, TypeAlias, cast

from nexgile_adk._yaml import Json

__all__ = ["Misfit", "Problem", "taken_in", "to_give"]

Shape: TypeAlias = Mapping[str, Any]
Path: TypeAlias = tuple[str | int, ...]

_WANTED = {"string": "a text", "integer": "a whole number", "boolean": "true or false", "array": "a list", "object": "a group of fields"}
_LARGEST = 2**53 - 1
_MOST_PROBLEMS = 50

_DECIMAL = re.compile(r"-?(0|[1-9][0-9]{0,17})(\.[0-9]{1,6})?")
_DATE = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})")
_TIME = re.compile(r"([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,9})?)?")
_ZONE = re.compile(r"(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])\Z")
_EMAIL = re.compile(r"[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+")
_URI = re.compile(r"(?!https?:)[A-Za-z][A-Za-z0-9+.-]*:.*|https?:/*[^\s/?#]+.*", re.IGNORECASE | re.DOTALL)


@dataclass(frozen=True, slots=True)
class Problem:
    path: Path
    message: str

    def __str__(self) -> str:
        return f"{'.'.join(map(str, self.path))}: {self.message}" if self.path else self.message


class Misfit(Exception):
    """A value has another shape. The message names the first five places."""

    def __init__(self, problems: Sequence[Problem]) -> None:
        more = f" And {len(problems) - 5} more." if len(problems) > 5 else ""
        super().__init__(" ".join(str(problem) for problem in problems[:5]) + more)
        self.problems = tuple(problems)


def taken_in(shape: Shape, value: object) -> Any:
    """What a function gets: every field is named by the shape, and amounts are ``Decimal``."""
    return _Look("in").all(shape, value)


def to_give(shape: Shape, value: object) -> Json:
    """What a function gave, as JSON: fields that the shape does not name are left out, and an amount, a day and a moment are texts."""
    # a function that has nothing to say ends without `return`
    return cast(Json, _Look("out").all(shape, {} if value is None and shape["type"] == "object" and not shape.get("nullable") else value))


def _kind_of(value: object) -> str:
    match value:
        case None:
            return "nothing (None)"
        case bool():
            return "true or false"
        case int() | float() | Decimal():
            return "a number"
        case str():
            return "a text"
        case Mapping():
            return "a group of fields"
        case list() | tuple():
            return "a list"
        case _:
            return f"a value of the type {type(value).__name__}"


@dataclass
class _Look:
    way: Literal["in", "out"]
    problems: list[Problem] = field(default_factory=list)

    def all(self, shape: Shape, value: object) -> Any:
        result = self.look(shape, value, ())
        if self.problems:
            raise Misfit(self.problems)
        return result

    def wrong(self, path: Path, message: str) -> None:
        if len(self.problems) < _MOST_PROBLEMS:
            self.problems.append(Problem(path, message))

    def look(self, shape: Shape, value: object, path: Path) -> Any:
        if value is None and shape.get("nullable"):
            return None
        match shape["type"]:
            case "string":
                return self.text(shape, value, path)
            case "integer":
                return self.integer(shape, value, path)
            case "boolean" if isinstance(value, bool):
                return value
            case "array" if isinstance(value, list | tuple):
                least, most = shape.get("minItems"), shape.get("maxItems")
                if least is not None and len(value) < least:
                    self.wrong(path, f"This list has {len(value)} items. At least {least} are needed.")
                    return None
                if most is not None and len(value) > most:
                    self.wrong(path, f"This list has {len(value)} items. At most {most} are possible.")
                    return None
                return [self.look(shape["items"], item, (*path, at)) for at, item in enumerate(value)]
            case "object" if isinstance(value, Mapping):
                return self.group(shape, value, path)
        self.other_type(shape, value, path)
        return None

    def other_type(self, shape: Shape, value: object, path: Path) -> None:
        self.wrong(path, f"Here has to be {_WANTED[shape['type']]}, not {_kind_of(value)}.")

    def group(self, shape: Shape, value: Mapping[Any, object], path: Path) -> dict[str, Any]:
        required = shape.get("required") or ()
        result: dict[str, Any] = {}
        for name, inside in shape["properties"].items():
            # Python has one word for nothing: a field that may be missing can be given as None
            is_there = name in value and not (
                self.way == "out" and value[name] is None and name not in required and not inside.get("nullable")
            )
            if is_there:
                result[name] = self.look(inside, value[name], (*path, name))
            elif name in required:
                self.wrong((*path, name), f'The field "{name}" is missing.')
        if self.way == "in":
            for name in value:
                if name not in shape["properties"]:
                    self.wrong((*path, name), f'There is no field "{name[:60]}" here.')
        return result

    def integer(self, shape: Shape, value: object, path: Path) -> int | None:
        if self.way == "in" and isinstance(value, float) and value.is_integer():
            value = int(value)  # JSON has one kind of number: 3.0 is a whole one
        # also the whole numbers of numpy, which are no `int`
        if isinstance(value, bool | float | str) or not isinstance(value, SupportsIndex):
            if isinstance(value, float):
                self.wrong(path, f"Here has to be a whole number of at most 15 digits, not {value}.")
                return None
            self.other_type(shape, value, path)
            return None
        number = value.__index__()
        if abs(number) > _LARGEST:
            self.wrong(path, f"Here has to be a whole number of at most 15 digits, not {number}.")
            return None
        if "enum" in shape and number not in shape["enum"]:
            self.wrong(path, f"This is not one of the possible values: {', '.join(map(str, shape['enum'][:20]))}.")
            return None
        if "minimum" in shape and number < shape["minimum"]:
            self.wrong(path, f"This is less than {shape['minimum']}.")
            return None
        if "maximum" in shape and number > shape["maximum"]:
            self.wrong(path, f"This is more than {shape['maximum']}.")
            return None
        return number

    def text(self, shape: Shape, value: object, path: Path) -> str | Decimal | None:
        format = shape.get("format")
        is_number = isinstance(value, int | float) and not isinstance(value, bool)
        written: str | Problem | None = None
        if is_number and format == "decimal" and shape.get("sent_as") == "number":
            # the package says so for a system that wants it and gives it like that
            written = str(value) if isinstance(value, int) else _digits_of(cast(float, value))
        elif self.way == "out":
            written = _written(shape, value)
        if isinstance(written, Problem):
            self.wrong(path, written.message)
            return None
        if written is None:
            if not isinstance(value, str):
                if format == "decimal" and is_number:
                    self.wrong(path, "An amount is a text, so that no digit is lost.")
                    return None
                self.other_type(shape, value, path)
                return None
            written = str.__str__(value)
        problem = _text_problem(shape, written)
        if problem is not None:
            self.wrong(path, problem)
            return None
        return Decimal(written) if self.way == "in" and format == "decimal" else written


def _digits_of(value: float) -> str:
    """The digits of a JSON number, as it was written."""
    return format(Decimal(repr(float(value))), "f").removesuffix(".0")


def _written(shape: Shape, value: object) -> str | Problem | None:
    """A value of Python as the text that the format has for it. None: it is a text already, or nothing that fits."""
    match shape.get("format"), value:
        case "decimal", bool():
            return None
        case "decimal", int():
            return str(int(value))
        case "decimal", Decimal():
            if not value.is_finite():
                return Problem((), f"{value} is no amount.")
            text = format(value, "f")
            if not _DECIMAL.fullmatch(text) and _DECIMAL.fullmatch(text.partition(".")[0]):
                return Problem((), f'{text} has more than 6 digits after the point. Say how to round it: value.quantize(Decimal("0.01")).')
            return text
        case "decimal", float():
            exact = f'Decimal("{value}")' if value == value and abs(value) < 1e15 else "a Decimal"
            return Problem((), f"An amount is a text or a Decimal, so that no digit is lost: {exact}, and not a float.")
        case "date-time", datetime():
            if value.utcoffset() is None:
                return Problem((), "This moment has no time zone. Say which one it is in: datetime.now(timezone.utc).")
            return value.isoformat()
        case "date", datetime():
            return Problem((), "This is a moment, and here stands a day: value.date().")
        case "date", date():
            return value.isoformat()
        case "time", time() if value.tzinfo is None:
            return value.isoformat()
    return None


def _text_problem(shape: Shape, value: str) -> str | None:
    if "enum" in shape and value not in shape["enum"]:
        choices = ", ".join(json.dumps(one, ensure_ascii=False) for one in shape["enum"][:20])
        return f"This is not one of the possible values: {choices}{' and more' if len(shape['enum']) > 20 else ''}."
    if "minLength" in shape and len(value) < shape["minLength"]:
        return f"This text has {len(value)} characters. At least {shape['minLength']} are needed."
    if "maxLength" in shape and len(value) > shape["maxLength"]:
        return f"This text has {len(value)} characters. At most {shape['maxLength']} are possible."
    match shape.get("format"):
        case "decimal":
            if not _DECIMAL.fullmatch(value):
                return 'Write a decimal number, with at most 18 digits before the point and 6 after it. For example "5000.00".'
            if "minimum" in shape and Decimal(value) < Decimal(shape["minimum"]):
                return f"This is less than {shape['minimum']}."
            if "maximum" in shape and Decimal(value) > Decimal(shape["maximum"]):
                return f"This is more than {shape['maximum']}."
        case "date":
            return _date_problem(value)
        case "date-time":
            return _moment_problem(value)
        case "time":
            return None if _TIME.fullmatch(value) else 'Write a time of day with hours and minutes. For example "14:30".'
        case "email":
            return None if len(value) <= 254 and _EMAIL.fullmatch(value) else "This is not an email address."
        case "uri":
            return None if _URI.fullmatch(value) else 'This is not a full address, such as "https://acme.test/a".'
    return None


def _date_problem(value: str) -> str | None:
    parts = _DATE.fullmatch(value)
    if parts is None:
        return "Write a day as year, month and day. For example 2027-01-31."
    try:
        date(int(parts[1]), int(parts[2]), int(parts[3]))
    except ValueError:
        return f"There is no day {value} in the calendar."
    return None


def _moment_problem(value: str) -> str | None:
    day, rest = value[:10], value[10:]
    zone = _ZONE.search(rest)
    if rest.startswith("T") and zone is None and _TIME.fullmatch(rest[1:]):
        return f'Say the time zone too: "{value}Z" for UTC, or "{value}+01:00".'
    if zone is None or not rest.startswith("T") or not _TIME.fullmatch(rest[1 : zone.start()]):
        return 'Write a moment as day, time and time zone. For example "2027-01-31T14:30:00Z".'
    return _date_problem(day)
