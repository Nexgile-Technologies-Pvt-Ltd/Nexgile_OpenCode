"""An agent that plans its own work: it writes a list of jobs, several workers do them side by side, and it puts the results together::

    from nexgile_adk import money, planning, role

    offer = w.plan(
        "offer", offer_writer, {"request": w.input.request}, goal="One offer with a line for each part of the request.",
        tools=[get_part, get_stock], at_once=8, max=40, budget=money("2.00", "EUR"),
        worker=planning.one_worker(model=small, max_model_calls=8, timeout="3m"),
        approval=planning.looked_at(by=role("sales-lead"), deadline="4h", stand_in=role("sales-head")),
    )

docs/agents/plans.md says what such a step is for, and what holds it.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass

from nexgile_adk._yaml import Json
from nexgile_adk.part import AnswerClock, Duration, Money, Part, Role, Used, duration_text, maybe_duration, money_fields, written
from nexgile_adk.resources import Model

__all__ = ["LookedAt", "OneWorker", "looked_at", "one_worker"]


@dataclass(frozen=True, slots=True)
class OneWorker:
    value: Mapping[str, Json]
    uses: tuple[Part, ...] = ()


def one_worker(
    *,
    model: Model | str | None = None,
    max_model_calls: int | None = None,
    timeout: Duration | None = None,
    budget: Money | None = None,
    budget_tokens: int | None = None,
) -> OneWorker:
    """What one worker of a step ``plan`` has at most. What you leave out is as the agent has it.

    A small and fast ``model`` is often enough for a worker, because its job is small.
    """
    used = Used()
    cost = None if budget is None else written(money=money_fields(budget), tokens=budget_tokens)
    return OneWorker(
        written(model=used.id(model), max_model_calls=max_model_calls, timeout=maybe_duration(timeout), budget=cost), tuple(used.parts)
    )


@dataclass(frozen=True, slots=True)
class LookedAt:
    value: Mapping[str, Json]


def looked_at(
    by: Role, deadline: Duration, *, stand_in: Role | None = None, give_up: Duration | None = None, clock: AnswerClock | None = None
) -> LookedAt:
    """A person looks at the first plan of a step ``plan`` before anybody begins: they start it, want it otherwise, or stop it.

    After the ``deadline`` the ``stand_in`` is asked too, and after ``give_up`` the step fails.
    ``clock`` says which part of the time counts for them: all of it, or only ``"working_days"`` or ``"working_hours"`` of the area.
    """
    return LookedAt(
        written(to=by, deadline=duration_text(deadline, clock), stand_in=stand_in, give_up=maybe_duration(give_up, clock), clock=clock)
    )
