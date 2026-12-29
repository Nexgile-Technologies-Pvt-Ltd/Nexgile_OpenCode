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


Fits: TypeAlias = Literal[
    "one", "any", "first", "priority", "list", "list_by_row", "list_by_priority", "sum", "count", "smallest", "largest"
]
"""What happens when several rows of a table fit."""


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
    fits: Fits | None = None,
    order: Mapping[str, Sequence[str | int | bool]] | None = None,
    otherwise: Mapping[str, Value] | Callable[[Requested], Mapping[str, Value]] | None = None,
) -> Decision:
    """A decision table. Exactly one row has to fit, or ``fits`` says what happens when several do.

    ``any``: all of them give the same. ``first``: the first one counts. ``priority``: the one with the most important result. ``list``: a list of
    what they give, ``list_by_row`` in the order of the rows and ``list_by_priority`` the most important first. A row then gives one item: the
    fields of an object, or a plain value under the name of the list. ``sum``, ``smallest`` and ``largest``: one number out of theirs. ``count``:
    how many they are, and a row gives nothing.

    ``order`` says for ``priority`` and ``list_by_priority`` what is more important: the values of a result, the most important first.
    ``otherwise`` is what a row would give when no row fits. Without it, that is an error, an empty list, or 0.
    """
    return Decision(
        {
            "table": written(
                fits=fits,
                order=None if order is None else {name: list(values) for name, values in order.items()},
                rows=[one.value for one in rows],
                otherwise=None if otherwise is None else value_with(otherwise, Requested()),
            )
        }
    )
