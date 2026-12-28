"""People outside the company who may answer, without an account::

    from nexgile_adk import outside

    outside=outside.people(outside.person(offer.output.contact, name=offer.output.contact_name))

They get an email, so they need ``mail`` too. The area says which domains are possible. What cannot be taken back they never approve alone.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from nexgile_adk._yaml import Json
from nexgile_adk.expr import Reference
from nexgile_adk.part import written

__all__ = ["Outside", "OutsidePerson", "people", "person"]


@dataclass(frozen=True, slots=True)
class Outside:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class OutsidePerson:
    value: Mapping[str, Json]


def people(*asked: OutsidePerson, files: Sequence[str | Reference] | None = None) -> Outside:
    """Who is asked. The answer of one of them is enough. ``files`` of the case they may open on the page, and no others."""
    return Outside(written(people=[one.value for one in asked], files=files))


def person(email: str | Reference, *, name: str | Reference | None = None, language: str | Reference | None = None) -> OutsidePerson:
    """One of them. ``language`` is ``en`` or ``de``, fixed or from the case. Without it, the first language of the email."""
    return OutsidePerson(written(email=email, name=name, language=language))
