"""What starts a workflow::

from nexgile_adk import start

triggers=[start.manual("by-hand"), start.schedule("at-night", "30 2 * * *", input={"orderId": "all"})]
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

from nexgile_adk._yaml import Json
from nexgile_adk.part import (
    Answered,
    Condition,
    Duration,
    Given,
    Role,
    Value,
    checked_id,
    maybe_duration,
    maybe_expression,
    value_with,
    written,
)
from nexgile_adk.resources import Connection

__all__ = ["Trigger", "TryAgain", "api", "app", "event", "manual", "schedule", "try_again"]


@dataclass(frozen=True, slots=True)
class Trigger:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class TryAgain:
    value: Mapping[str, Json]


def try_again(
    times: int,
    *,
    pause: Duration | None = None,
    longer: bool | None = None,
    not_after: str | None = None,
    errors: Sequence[Literal["system_away", "time_up", "any"]] | None = None,
    tell_each: bool | None = None,
) -> TryAgain:
    """When a run fails, it is tried again as a whole: ``try_again=start.try_again(5, pause="30m", longer=True, not_after="06:00")``.

    ``times`` counts after the first run, up to 10. ``pause`` is between the end of a run that failed and the next one: 30 minutes when nothing is
    written, and with ``longer`` each is twice as long as the one before. No try begins after ``not_after``, a time of the day or a duration such as
    ``"4h"``. ``errors`` says which failures: a system that was away and a time that was up when nothing is written. What a rule or a person has
    refused is never tried again. With ``tell_each`` the operators hear of each try that failed, and not only after the last one. Nothing is done
    twice: when that is not sure, a person is asked.
    """
    return TryAgain(
        written(times=times, pause=maybe_duration(pause), longer=longer, not_after=not_after, errors=errors, tell_each=tell_each)
    )


def _trigger(
    id: str,
    kind: str,
    title: str | None,
    case_key: Condition[Given] | None,
    at_once: int | None,
    per_hour: int | None,
    again: TryAgain | None = None,
    about: Condition[Given] | None = None,
    in_a_row: int | None = None,
    from_: Condition[Given] | None = None,
    per_sender: int | None = None,
    /,
    *,
    thanks: str | None = None,
    same_letter: str | None = None,
    **more: object,
) -> Trigger:
    limit = written(at_once=at_once, per_hour=per_hour, in_a_row=in_a_row, per_sender=per_sender) or None
    return Trigger(
        written(
            id=checked_id(id, "a start"),
            title=title,
            kind=kind,
            case_key=maybe_expression(case_key, Given()),
            limit=limit,
            about=maybe_expression(about, Given()),
            from_=maybe_expression(from_, Given()),
            thanks=thanks,
            same_letter=same_letter,
            try_again=None if again is None else again.value,
            **more,
        )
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
    id: str,
    *,
    title: str | None = None,
    case_key: Condition[Given] | None = None,
    about: Condition[Given] | None = None,
    from_: Condition[Given] | None = None,
    at_once: int | None = None,
    per_hour: int | None = None,
    in_a_row: int | None = None,
    per_sender: int | None = None,
) -> Trigger:
    """Another program starts it.

    ``about`` says what a start is about, such as the number of the order: ``about=lambda c: c.input.order``. With it the Runtime sees when a run
    begins because of the work of the run before. After ``in_a_row`` of them, 20 when nothing is written, the next one waits until a person has looked.

    ``from_`` says who has sent it: ``from_=lambda c: c.input.email``. Runs that wait in line take turns by it. After ``per_sender`` starts in an hour
    from the same sender, the next ones are held until a person has looked.
    """
    return _trigger(id, "api", title, case_key, at_once, per_hour, None, about, in_a_row, from_, per_sender)


def event(
    id: str,
    proof: Literal["signature", "access_key"],
    *,
    title: str | None = None,
    case_key: Condition[Given] | None = None,
    about: Condition[Given] | None = None,
    from_: Condition[Given] | None = None,
    at_once: int | None = None,
    per_hour: int | None = None,
    in_a_row: int | None = None,
    per_sender: int | None = None,
    thanks: Literal["begin", "nothing"] | None = None,
    same_letter: Literal["join", "begin"] | None = None,
    try_again: TryAgain | None = None,
) -> Trigger:
    """An event starts it. ``proof`` is how the sender shows who it is: a signature over time and body, or an access key.

    ``about``, ``in_a_row``, ``from_`` and ``per_sender`` are as for `api`. ``thanks="nothing"``: a letter that says nothing but "Thank you!" begins no
    run, and the page Starts counts it. A letter that came over another way within the last two hours, such as to another address of the company, stands
    with the run that has it. ``same_letter="begin"``: each one begins a run all the same.
    """
    return _trigger(
        id,
        "event",
        title,
        case_key,
        at_once,
        per_hour,
        try_again,
        about,
        in_a_row,
        from_,
        per_sender,
        proof=proof,
        thanks=thanks,
        same_letter=same_letter,
    )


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
    about: Condition[Given] | None = None,
    from_: Condition[Given] | None = None,
    at_once: int | None = None,
    per_hour: int | None = None,
    in_a_row: int | None = None,
    per_sender: int | None = None,
    thanks: Literal["begin", "nothing"] | None = None,
    same_letter: Literal["join", "begin"] | None = None,
    try_again: TryAgain | None = None,
) -> Trigger:
    """Something that has happened at a ready system starts it: ``start.app("task-done", to_do, "task-finished", "1")``.

    The catalogue says which starts a system has, what can be chosen with ``with_`` (fixed values, such as only this project), and what is known of
    what has happened. A field of the input that has the same name there goes in by itself. ``input`` holds the others:
    ``input=lambda c: {"name": c.output.title}``.

    The connection says by itself what it is about. ``about`` says more, and ``in_a_row`` is as for `api`. For an email the Runtime knows who has sent it, so
    ``per_sender`` needs no ``from_`` there. ``thanks`` and
    ``same_letter`` are as for `event`.
    """
    given = None if input is None else value_with(input, Answered())
    return _trigger(
        id,
        "app",
        title,
        case_key,
        at_once,
        per_hour,
        try_again,
        about,
        in_a_row,
        from_,
        per_sender,
        connection=connection.id,
        start=start,
        version=version,
        with_=with_,
        input=given,
        thanks=thanks,
        same_letter=same_letter,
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
    try_again: TryAgain | None = None,
) -> Trigger:
    """It starts by the clock: minute, hour, day of the month, month, day of the week. ``"0 6 * * 1-5"`` is at six on every working day.

    ``input`` is the input of the run, because nobody gives one. ``when_missed`` says what happens when the program was off at that time, and
    ``try_again`` what happens when the run fails, see `try_again`.
    """
    return _trigger(
        id,
        "schedule",
        title,
        case_key,
        at_once,
        per_hour,
        try_again,
        cron=cron,
        time_zone=time_zone,
        when_missed=when_missed,
        input=input,
    )
