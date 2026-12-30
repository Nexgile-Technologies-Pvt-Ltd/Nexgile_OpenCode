"""People outside the company who may answer, without an account::

    from nexgile_adk import outside

    outside=outside.people(outside.person(offer.output.contact, name=offer.output.contact_name))

They get an email, so they need ``mail`` too. The area says which domains are possible. What cannot be taken back they never approve alone.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

from nexgile_adk._yaml import Json
from nexgile_adk.expr import Reference
from nexgile_adk.part import Duration, maybe_duration, written

__all__ = ["Enough", "Outside", "OutsidePerson", "people", "person"]

Enough = Literal["one", "all", "each_group"] | int


@dataclass(frozen=True, slots=True)
class Outside:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class OutsidePerson:
    value: Mapping[str, Json]


def people(
    *asked: OutsidePerson,
    enough: Enough | None = None,
    yes: tuple[str, str] | None = None,
    remind: Duration | None = None,
    end: Duration | None = None,
    files: Sequence[str | Reference] | None = None,
) -> Outside:
    """Who is asked. ``files`` of the case they may open on the page, and no others.

    ``enough`` says how many of them have to say yes: ``one``, a number, ``all``, or ``each_group`` for one of each group. Without it, the
    first answer counts, a no too. For a question, ``yes`` is the field of the form and its choice that is a yes: ``("answer", "yes")``.

    ``remind`` is when whoever has not answered is reminded, and ``end`` when their link ends, both counted from the email.
    """
    return Outside(
        written(
            people=[one.value for one in asked],
            enough=enough,
            yes=None if yes is None else {"field": yes[0], "is": yes[1]},
            remind=maybe_duration(remind),
            end=maybe_duration(end),
            files=files,
        )
    )


def person(
    email: str | Reference, *, name: str | Reference | None = None, language: str | Reference | None = None, group: str | None = None
) -> OutsidePerson:
    """One of them. ``language`` is ``en`` or ``de``, fixed or from the case. Without it, the first language of the email.

    ``group`` is the group to which they belong, such as "Purchasing".
    """
    return OutsidePerson(written(email=email, name=name, language=language, group=group))
