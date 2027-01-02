"""When a person has to say yes before an action happens::

from nexgile_adk import approval, role

approval=approval.needed(
    when=lambda c: decimal(c.input.amount) > 500, by=role("finance-lead"), deadline="48h", stand_in=role("finance-head")
)
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

from nexgile_adk._yaml import Json
from nexgile_adk.mail import Mail
from nexgile_adk.outside import Outside
from nexgile_adk.part import (
    NEVER_BY,
    AnswerClock,
    Condition,
    Duration,
    Given,
    Money,
    Role,
    Value,
    duration_text,
    expression_text,
    list_of_values,
    maybe_duration,
    money_fields,
    sum_text,
    written,
)

__all__ = ["Alone", "Approval", "InParts", "Together", "added_up", "alone", "each_alone", "needed", "never", "together"]


@dataclass(frozen=True, slots=True)
class Approval:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class InParts:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class Together:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class Alone:
    value: Mapping[str, Json]


def needed(
    *,
    when: Condition[Given] = "always",
    by: Role,
    deadline: Duration,
    stand_in: Role,
    people: Literal[1, 2] | None = None,
    give_up: Duration | None = None,
    clock: AnswerClock | None = None,
    in_parts: InParts | None = None,
    own: str | Alone | None = None,
    never_by: Callable[[Given], Sequence[Value]] | Sequence[str] | None = None,
    together: Together | None = None,
    mail: Mail | Callable[[Given], Mail] | None = None,
    outside: Outside | Callable[[Given], Outside] | None = None,
) -> Approval:
    """A person decides, always or ``when`` this is true.

    After the ``deadline`` the ``stand_in`` is asked too, and after ``give_up`` the step fails: no answer is never a yes. ``people=2`` needs
    two different people. ``own`` is the reason why somebody may approve what they started themselves, and ``together`` lets several equal
    ones be decided at once. Neither is possible without it. ``own=approval.alone("...")`` asks nobody else about what is their own.

    ``clock`` says which part of the time counts for these times: all of it, or only ``"working_days"`` or ``"working_hours"`` of the area.

    ``in_parts`` asks also when several small ones are a large one together: ``in_parts=approval.added_up("amount", money("500.00", "EUR"),
    within="30d", same=["customerId"])``. With ``when``, each action is looked at alone: five refunds of 499 euros go out where one of 501
    waits. When that is fine, say why: ``in_parts=approval.each_alone("...")``.

    ``never_by`` are those who must not decide, because it is about them: ``never_by=lambda c: [c.input.employee]``. They are known by their
    email address, or a list of addresses. They are not asked, cannot say yes, and read nothing of it. When nobody can tell who it is, nobody
    is asked, and the action is refused.

    ``mail`` is the email in your own words: ``mail=lambda c: mail.texts(en=mail.words(f"The report of {c.input.month} waits", "..."))``.
    ``outside`` are people outside the company who may answer. For an action with the effect ``final`` one yes has to come from inside.
    """
    words = mail(Given()) if callable(mail) else mail
    others = outside(Given()) if callable(outside) else outside
    theirs = own.value if isinstance(own, Alone) else None if own is None else {"reason": own}
    return Approval(
        written(
            when=expression_text(when, Given()), by=by, people=people, deadline=duration_text(deadline, clock), stand_in=stand_in,
            give_up=maybe_duration(give_up, clock), clock=clock, never_by=None if never_by is None else list_of_values(never_by, NEVER_BY), in_parts=None if in_parts is None else in_parts.value, own=theirs, together=None if together is None else together.value,
            mail=None if words is None else words.value, outside=None if others is None else others.value,
        )
    )  # fmt: skip


def added_up(
    of: Condition[Given],
    over: Money | str,
    *,
    within: Duration,
    same: Callable[[Given], Sequence[Value]] | Sequence[str],
    name: str | None = None,
) -> InParts:
    """What went out without a yes ``within`` this time is added up with this one, and when it is more than ``over``, a person is asked.

    ``of`` is the name of a field of the input, or an expression. ``same`` says what belongs together, such as the number of the customer, and
    counts over all cases. Actions of the package with the same ``name`` are added up with each other, such as a refund and a voucher. For what
    is no money, such as pieces, ``over`` is a number as a text: ``"20"``.
    """
    most = {"amount": over} if isinstance(over, str) else money_fields(over)
    return InParts(
        written(
            sum_of=sum_text(of), currency=most.get("currency"), over=most["amount"], within=duration_text(within),
            same=list_of_values(same, "What belongs together is a list: same=lambda c: [c.input.customerId]."), name=name,
        )
    )  # fmt: skip


def each_alone(reason: str) -> InParts:
    """Several small ones are never added up, and why. A person reads the reason at the release."""
    return InParts(written(over="none", reason=reason))


def together(max_amount: Money, reason: str) -> Together:
    """Several equal ones, each up to this amount, can be decided at once, for this reason."""
    return Together(written(max_amount=money_fields(max_amount), reason=reason))


def alone(reason: str) -> Alone:
    """Whoever asks for something of their own is the only one who is asked, and the only one who reads it, for this reason. The stand-in is
    asked after the deadline, as always. It does not go together with ``people=2``."""
    return Alone(written(reason=reason, only=True))


def never(reason: str) -> Approval:
    """Nobody has to approve it, and why. A person reads the reason at the release."""
    return Approval(written(when="never", reason=reason))
