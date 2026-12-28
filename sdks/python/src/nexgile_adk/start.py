"""What starts a workflow::

from nexgile_adk import start

triggers=[start.manual("by-hand"), start.schedule("at-night", "30 2 * * *", input={"orderId": "all"})]
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

from nexgile_adk._yaml import Json
from nexgile_adk.part import Answered, Condition, Given, Role, Value, checked_id, maybe_expression, value_with, written
from nexgile_adk.resources import Connection

__all__ = ["Trigger", "api", "app", "event", "manual", "schedule"]


@dataclass(frozen=True, slots=True)
class Trigger:
    value: Mapping[str, Json]


def _trigger(
    id: str, kind: str, title: str | None, case_key: Condition[Given] | None, at_once: int | None, per_hour: int | None, **more: object
) -> Trigger:
    limit = written(at_once=at_once, per_hour=per_hour) or None
    return Trigger(
        written(id=checked_id(id, "a start"), title=title, kind=kind, case_key=maybe_expression(case_key, Given()), limit=limit, **more)
    )


def manual(
    id: str,
    *,
    title: str | None = None,
    open_to: Sequence[Role] | None = None,
    case_key: Condition[Given] | None = None,
    at_once: int | None = None,
    per_hour: int | None = None,
) -> Trigger:
    """A person starts it.

    ``open_to`` says who may use this start beside the operators and builders of the area: ``[role("employee")]``. These people see their own
    runs and no others. ``case_key`` is the key of the case for this start, when it is another one than that of the workflow. Above ``at_once`` runs at the same
    time, or ``per_hour`` starts in an hour, starts wait in line.
    """
    return _trigger(id, "manual", title, case_key, at_once, per_hour, open_to=open_to)


def api(
    id: str, *, title: str | None = None, case_key: Condition[Given] | None = None, at_once: int | None = None, per_hour: int | None = None
) -> Trigger:
    """Another program starts it."""
    return _trigger(id, "api", title, case_key, at_once, per_hour)


def event(
    id: str,
    proof: Literal["signature", "access_key"],
    *,
    title: str | None = None,
    case_key: Condition[Given] | None = None,
    at_once: int | None = None,
    per_hour: int | None = None,
) -> Trigger:
    """An event starts it. ``proof`` is how the sender shows who it is: a signature over time and body, or an access key."""
    return _trigger(id, "event", title, case_key, at_once, per_hour, proof=proof)


def app(
    id: str,
    connection: Connection,
    start: str,
    version: str,
    *,
    title: str | None = None,
    with_: Mapping[str, Value] | None = None,
    input: Mapping[str, Value] | Callable[[Answered], Mapping[str, Value]] | None = None,
    case_key: Condition[Given] | None = None,
    at_once: int | None = None,
    per_hour: int | None = None,
) -> Trigger:
    """Something that has happened at a ready system starts it: ``start.app("task-done", to_do, "task-finished", "1")``.

    The catalogue says which starts a system has, what can be chosen with ``with_`` (fixed values, such as only this project), and what is known of
    what has happened. A field of the input that has the same name there goes in by itself. ``input`` holds the others:
    ``input=lambda c: {"name": c.output.title}``.
    """
    given = None if input is None else value_with(input, Answered())
    return _trigger(
        id, "app", title, case_key, at_once, per_hour, connection=connection.id, start=start, version=version, with_=with_, input=given
    )


def schedule(
    id: str,
    cron: str,
    *,
    title: str | None = None,
    time_zone: str | None = None,
    when_missed: Literal["once", "never"] | None = None,
    input: Mapping[str, Value] | None = None,
    case_key: Condition[Given] | None = None,
    at_once: int | None = None,
    per_hour: int | None = None,
) -> Trigger:
    """It starts by the clock: minute, hour, day of the month, month, day of the week. ``"0 6 * * 1-5"`` is at six on every working day.

    ``input`` is the input of the run, because nobody gives one. ``when_missed`` says what happens when the program was off at that time.
    """
    return _trigger(
        id, "schedule", title, case_key, at_once, per_hour, cron=cron, time_zone=time_zone, when_missed=when_missed, input=input
    )
