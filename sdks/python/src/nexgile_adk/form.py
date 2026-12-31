"""The fields that a person fills in, for a step that asks::

    from nexgile_adk import form

    form=[form.choice("answer", {"yes": "Yes, book it", "no": "No"}, required=True), form.text("note", max_length=1000)]

The answers are the output of the step: ``step.output.note``. A number is given back as the text of an exact number.
"""

from __future__ import annotations

import datetime
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

from nexgile_adk._yaml import Json
from nexgile_adk.errors import WrongPackage
from nexgile_adk.part import Amount, day_text, maybe_amount, written

__all__ = ["FormField", "choice", "date", "file", "number", "text"]


@dataclass(frozen=True, slots=True)
class FormField:
    value: Mapping[str, Json]


def _field(id: str, kind: str, label: str | None, help: str | None, required: bool | None, **more: object) -> FormField:
    if not isinstance(id, str):
        raise WrongPackage(f'{id!r} is no id of a field. An id is a text, such as "note".')
    words = id.replace("_", " ").strip()
    return FormField(
        written(id=id, label=words[:1].upper() + words[1:] if label is None else label, kind=kind, help=help, required=required, **more)
    )


def choice(
    id: str, options: Mapping[str, str], *, label: str | None = None, help: str | None = None, required: bool | None = None
) -> FormField:
    """One of a few: ``form.choice("answer", {"yes": "Yes, book it", "no": "No"})``. The output says ``yes``, and the person reads the rest."""
    return _field(id, "choice", label, help, required, options=[{"value": value, "label": text} for value, text in options.items()])


def number(
    id: str,
    *,
    label: str | None = None,
    help: str | None = None,
    required: bool | None = None,
    min: Amount | None = None,
    max: Amount | None = None,
) -> FormField:
    """An exact number."""
    return _field(id, "number", label, help, required, min=maybe_amount(min), max=maybe_amount(max))


def date(
    id: str,
    *,
    label: str | None = None,
    help: str | None = None,
    required: bool | None = None,
    min: str | datetime.date | None = None,
    max: str | datetime.date | None = None,
) -> FormField:
    """A day."""
    return _field(id, "date", label, help, required, min=None if min is None else day_text(min), max=None if max is None else day_text(max))


def text(
    id: str, *, label: str | None = None, help: str | None = None, required: bool | None = None, max_length: int | None = None
) -> FormField:
    """A text."""
    return _field(id, "text", label, help, required, max_length=max_length)


def file(
    id: str,
    *,
    label: str | None = None,
    help: str | None = None,
    required: bool | None = None,
    max_bytes: int | None = None,
    types: Sequence[str] | None = None,
    reading: Literal["text", "everything", "itself"] | None = None,
) -> FormField:
    """A file, of these ``types``: ``["application/pdf", "image/*"]``. ``reading``: how much is read on pages that are pictures."""
    return _field(id, "file", label, help, required, max_bytes=max_bytes, types=types, reading=reading)
