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
from typing import TYPE_CHECKING, Literal, TypeAlias

from nexgile_adk._yaml import Json
from nexgile_adk.expr import Expr
from nexgile_adk.part import Condition, Requested, Role, Value, expression_text, json_of, title_from, value_with, written

if TYPE_CHECKING:
    from nexgile_adk.entries import Approved, Source, State
    from nexgile_adk.part import Owner

__all__ = [
    "Cell", "Changed", "Decision", "Range", "Row", "Variant", "Variants", "Was", "changed", "expressions", "person", "range_of", "row", "table",
    "variant", "variants", "was",
]  # fmt: skip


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


Results: TypeAlias = Mapping[str, Value] | Callable[[Requested], Mapping[str, Value]]
"""What a row gives: for each field of the output its value."""


def row(id: str, *, when: Mapping[str, Cell], then: Results, note: str | None = None, before: str | None = None) -> Row:
    """One row of a table. An input that ``when`` does not name can be anything.

    ``before`` is only for a row that one variant has of its own: the row of the basis above which it stands. Without it, it stands at the end.
    """
    return Row(written(id=id, when=_cells(when), then=value_with(then, Requested()), note=note, before=before))


def _cells(cells: Mapping[str, Cell | None]) -> dict[str, Json]:
    return {name: _cell(cell) for name, cell in cells.items()}


def _cell(cell: Cell | None) -> Json:
    if isinstance(cell, Range):
        return cell.value
    if isinstance(cell, Expr) or callable(cell):
        return {"expr": expression_text(cell, Requested())}
    return json_of(cell)


@dataclass(frozen=True, slots=True)
class Was:
    value: Mapping[str, Json]


def was(*, when: Mapping[str, Cell | None] | None = None, then: Results | None = None) -> Was:
    """What the basis said when a variant got values of its own. When it says something else now, the check names the cell, so that somebody looks."""
    return Was(written(when=None if when is None else _cells(when), then=None if then is None else value_with(then, Requested())))


@dataclass(frozen=True, slots=True)
class Changed:
    value: Mapping[str, Json]


def changed(
    *, when: Mapping[str, Cell | None] | None = None, then: Results | None = None, note: str | None = None, basis: Was | None = None
) -> Changed:
    """What is different in one row of the basis, or in its ``otherwise``: ``decide.changed(then={"who": "head of Austria"})``.

    ``None`` as a condition says that it can be anything here, and ``None`` as a result that the row does not give it here. ``basis`` is what
    stood there, with ``decide.was``.
    """
    return Changed(
        written(
            when=None if when is None else _cells(when), then=None if then is None else value_with(then, Requested()), note=note,
            basis=None if basis is None else basis.value,
        )
    )  # fmt: skip


@dataclass(frozen=True, slots=True)
class Variant:
    value: Mapping[str, Json]


class _Same:
    """Tells a variant that says nothing about ``otherwise`` from one that has none: ``None``."""


_SAME = _Same()


def variant(
    id: str,
    *,
    title: str | None = None,
    values: Sequence[str | int | bool],
    note: str | None = None,
    cells: Mapping[str, Changed] | None = None,
    rows: Sequence[Row] | None = None,
    without: Sequence[str] | None = None,
    otherwise: Changed | _Same | None = _SAME,
    owner: Owner | None = None,
    source: Source | None = None,
    state: State = "draft",
    approved: Approved | None = None,
) -> Variant:
    """One variant of a table. It says only what is different from the basis::

        decide.variant("austria", values=["AT"], cells={"small": decide.changed(when={"amount": decide.range_of(at_most="300.00")})})

    It holds when the field of ``variants`` has one of its ``values``; large and small letters are the same. ``cells`` says by the id of a row what
    is different in it, ``rows`` are those that only this variant has, and ``without`` names those that it does not have. ``otherwise=None``: this
    variant has none, so a case without a row is an error. ``owner`` approves this variant. Without one, the owner of the rule does.
    """
    value = written(
        id=id, title=title_from(id, title), values=values, note=note, cells=None if cells is None else {row: one.value for row, one in cells.items()},
        rows=None if rows is None else [one.value for one in rows], without=without,
    )  # fmt: skip
    if not isinstance(otherwise, _Same):
        value["otherwise"] = None if otherwise is None else otherwise.value
    rest = written(
        owner=owner, source=None if source is None else source.value, state=state, approved=None if approved is None else approved.value
    )
    return Variant({**value, **rest})


@dataclass(frozen=True, slots=True)
class Variants:
    value: Mapping[str, Json]


def variants(by: str, of: Sequence[Variant], *, when_none: Literal["basis", "refuse"] | None = None) -> Variants:
    """What is different for a region, a customer or a plan: ``decide.variants("customer.region", [decide.variant(...), ...])``.

    ``by`` is the field of the input that chooses the variant, or a field inside another one. When no variant has its value, or it is missing, the
    basis decides. With ``when_none="refuse"`` the table then decides nothing, and the run says why.
    """
    return Variants(written(by=by, when_none=when_none, of=[one.value for one in of]))


def table(
    rows: Sequence[Row],
    *,
    fits: Fits | None = None,
    order: Mapping[str, Sequence[str | int | bool]] | None = None,
    otherwise: Results | None = None,
    variants: Variants | None = None,
) -> Decision:
    """A decision table. Exactly one row has to fit, or ``fits`` says what happens when several do.

    ``any``: all of them give the same. ``first``: the first one counts. ``priority``: the one with the most important result. ``list``: a list of
    what they give, ``list_by_row`` in the order of the rows and ``list_by_priority`` the most important first. A row then gives one item: the
    fields of an object, or a plain value under the name of the list. ``sum``, ``smallest`` and ``largest``: one number out of theirs. ``count``:
    how many they are, and a row gives nothing.

    ``order`` says for ``priority`` and ``list_by_priority`` what is more important: the values of a result, the most important first.
    ``otherwise`` is what a row would give when no row fits. Without it, that is an error, an empty list, or 0. ``variants`` says what is different
    for a region, a customer or a plan; the rows here are the basis of all of them.
    """
    return Decision(
        {
            "table": written(
                fits=fits,
                order=None if order is None else {name: list(values) for name, values in order.items()},
                rows=[one.value for one in rows],
                otherwise=None if otherwise is None else value_with(otherwise, Requested()),
                variants=None if variants is None else variants.value,
            )
        }
    )
