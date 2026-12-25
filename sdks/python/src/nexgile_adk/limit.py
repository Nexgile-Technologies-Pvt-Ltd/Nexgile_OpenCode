"""How much an action may do::

from nexgile_adk import limit, money

limit=limit.sum("amount", money("5000.00", "EUR"), per="day", for_="agent")
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal, TypeAlias

from nexgile_adk._yaml import Json
from nexgile_adk.expr import Reference
from nexgile_adk.part import Condition, Given, Money, expression_text, money_fields, written

__all__ = ["Limit", "NoLimit", "Scope", "Window", "count", "none", "sum"]

Window: TypeAlias = Literal["hour", "day", "week", "month", "case"]
"""After this time the count begins again, in the time zone of the area. ``case`` is the whole life of a case."""

Scope: TypeAlias = Literal["agent", "workflow", "person", "area"]
"""Who has this limit: each agent, each workflow, each person, or the whole area together."""


@dataclass(frozen=True, slots=True)
class Limit:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class NoLimit:
    value: Mapping[str, Json]


def sum(of: Condition[Given], max: Money, *, per: Window, for_: Scope) -> Limit:
    """All amounts together. ``of`` is the name of a field of the input, or an expression: ``lambda c: c.input.net + c.input.tax``."""
    amount = str(Reference("input")[of]) if isinstance(of, str) and of.isidentifier() else expression_text(of, Given())
    most = money_fields(max)
    return Limit(written(sum_of=amount, currency=most["currency"], max=most["amount"], per=per, for_=for_))


def count(max: int, *, per: Window, for_: Scope) -> Limit:
    """How often it happens: ``limit.count(20, per="hour", for_="person")``."""
    return Limit(written(count_of="actions", max=max, per=per, for_=for_))


def none(reason: str) -> NoLimit:
    """No limit, and why. A person reads the reason at the release."""
    return NoLimit(written(max="none", reason=reason))
