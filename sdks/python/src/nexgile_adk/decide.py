"""How a rule decides, in exactly one of three ways::

from nexgile_adk import decide

decided=decide.expressions({"allowed": lambda c: decimal(c.input.amount) <= 500})
decided=decide.table([decide.row("paid", when={"status": "paid"}, then={"allowed": True})], otherwise={"allowed": False})
decided=decide.person(role("finance-lead"))
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Literal, TypeAlias

from nexgile_adk._yaml import Json
from nexgile_adk.expr import Expr
from nexgile_adk.part import Condition, Requested, Role, Value, expression_text, json_of, value_with, written

__all__ = ["Cell", "Decision", "Range", "Row", "expressions", "person", "range_of", "row", "table"]


@dataclass(frozen=True, slots=True)
class Decision:
    value: Mapping[str, Json]


def expressions(outputs: Mapping[str, Condition[Requested]]) -> Decision:
    """For each field of the output an expression: ``decide.expressions({"allowed": lambda c: decimal(c.input.amount) <= 500})``."""
    return Decision(written(expressions={name: expression_text(value, Requested()) for name, value in outputs.items()}))


def person(role: Role) -> Decision:
    """A person decides, because nobody could write the rule down exactly. Its description holds the words of the rule."""
    return Decision(written(decided_by=role))


@dataclass(frozen=True, slots=True)
class Range:
    value: Mapping[str, Json]


Bound: TypeAlias = str | int | Decimal | date


def range_of(*, more: Bound | None = None, at_least: Bound | None = None, less: Bound | None = None, at_most: Bound | None = None) -> Range:
    """From one value to another, for a row of a table: ``decide.range_of(more="500.00", at_most="5000.00")``."""
    return Range(written(more=more, at_least=at_least, less=less, at_most=at_most))


Scalar: TypeAlias = str | bool | int | Decimal | date
Cell: TypeAlias = Scalar | Sequence[Scalar] | Range | Expr | Callable[[Requested], Expr | bool]
"""The condition for one input: a value, a list of values, a range, or an expression."""


@dataclass(frozen=True, slots=True)
class Row:
    value: Mapping[str, Json]


def row(
    id: str, *, when: Mapping[str, Cell], then: Mapping[str, Value] | Callable[[Requested], Mapping[str, Value]], note: str | None = None
) -> Row:
    """One row of a table. An input that ``when`` does not name can be anything."""
    return Row(written(id=id, when={name: _cell(cell) for name, cell in when.items()}, then=value_with(then, Requested()), note=note))


def _cell(cell: Cell) -> Json:
    if isinstance(cell, Range):
        return cell.value
    if isinstance(cell, Expr) or callable(cell):
        return {"expr": expression_text(cell, Requested())}
    return json_of(cell)


def table(
    rows: Sequence[Row],
    *,
    fits: Literal["one", "first"] | None = None,
    otherwise: Mapping[str, Value] | Callable[[Requested], Mapping[str, Value]] | None = None,
) -> Decision:
    """A decision table. Exactly one row has to fit, or with ``fits="first"`` the first one that does.

    ``otherwise`` is the output when no row fits. Without it, that is an error.
    """
    return Decision(
        {
            "table": written(
                fits=fits, rows=[one.value for one in rows], otherwise=None if otherwise is None else value_with(otherwise, Requested())
            )
        }
    )
