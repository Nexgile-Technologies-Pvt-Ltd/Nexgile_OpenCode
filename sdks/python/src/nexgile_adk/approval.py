"""When a person has to say yes before an action happens::

from nexgile_adk import approval, role

approval=approval.needed(
    when=lambda c: decimal(c.input.amount) > 500, by=role("finance-lead"), deadline="48h", stand_in=role("finance-head")
)
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal

from nexgile_adk._yaml import Json
from nexgile_adk.part import Condition, Duration, Given, Money, Role, duration_text, expression_text, maybe_duration, money_fields, written

__all__ = ["Approval", "Together", "needed", "never", "together"]


@dataclass(frozen=True, slots=True)
class Approval:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class Together:
    value: Mapping[str, Json]


def needed(
    *,
    when: Condition[Given] = "always",
    by: Role,
    deadline: Duration,
    stand_in: Role,
    people: Literal[1, 2] | None = None,
    give_up: Duration | None = None,
    own: str | None = None,
    together: Together | None = None,
) -> Approval:
    """A person decides, always or ``when`` this is true.

    After the ``deadline`` the ``stand_in`` is asked too, and after ``give_up`` the step fails: no answer is never a yes. ``people=2`` needs
    two different people. ``own`` is the reason why somebody may approve what they started themselves, and ``together`` lets several equal
    ones be decided at once. Neither is possible without it.
    """
    return Approval(
        written(
            when=expression_text(when, Given()), by=by, people=people, deadline=duration_text(deadline), stand_in=stand_in,
            give_up=maybe_duration(give_up), own=None if own is None else {"reason": own}, together=None if together is None else together.value,
        )
    )  # fmt: skip


def together(max_amount: Money, reason: str) -> Together:
    """Several equal ones, each up to this amount, can be decided at once, for this reason."""
    return Together(written(max_amount=money_fields(max_amount), reason=reason))


def never(reason: str) -> Approval:
    """Nobody has to approve it, and why. A person reads the reason at the release."""
    return Approval(written(when="never", reason=reason))
