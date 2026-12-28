"""The email that says something waits, in your own words::

    from nexgile_adk import mail

    mail=mail.texts(
        en=mail.words(f"Please look at our offer {offer.output.number} until {mail.deadline.day}", "Is a delivery in two parts all right for you?"),
    )

Without it, the email says only that something waits, and where. docs/agents/outside-answers.md explains what may stand in it.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final, Literal

from nexgile_adk._yaml import Json
from nexgile_adk.expr import DeadlineReference
from nexgile_adk.part import written

__all__ = ["FieldWords", "Kind", "Mail", "Words", "deadline", "field", "texts", "words"]

Kind = Literal["amount", "person", "text"]

deadline: Final = DeadlineReference()
"""Until when an answer counts, as the reader says it. ``mail.deadline.day`` is "Wednesday, 30 December 2026", and ``.time`` has the hour too."""


@dataclass(frozen=True, slots=True)
class Mail:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class Words:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class FieldWords:
    value: Mapping[str, Json]


def texts(*, en: Words | None = None, de: Words | None = None, allow: Sequence[Kind] | None = None) -> Mail:
    """The email in English, in German or in both. People of the area get the first one.

    ``allow`` names kinds of values that may stand in it: ``amount``, ``person`` for what is personal, ``text`` for any other text. The area
    has to allow them too. Days, whole numbers, choices and the number of a thing need no word.
    """
    languages = {name: words.value for name, words in (("en", en), ("de", de)) if words is not None}
    return Mail(written(texts=languages, allow=allow))


def words(subject: str, text: str, *, page: str | None = None, fields: Mapping[str, FieldWords] | None = None) -> Words:
    """The email in one language, without a greeting and without a link: the Runtime writes both.

    ``page`` is what somebody outside reads on the page, above the answer. Every value may stand there, because a code by email opens the page.
    ``fields`` are the words of the form in this language, by the id of the field. An approval has no form.
    """
    return Words(
        written(subject=subject, text=text, page=page, fields=None if fields is None else {id: one.value for id, one in fields.items()})
    )


def field(label: str | None = None, *, help: str | None = None, options: Mapping[str, str] | None = None) -> FieldWords:
    """What stands around one field of the form: ``mail.field("Ihre Antwort", options={"yes": "Ja", "no": "Nein"})``."""
    return FieldWords(written(label=label, help=help, options=options))
