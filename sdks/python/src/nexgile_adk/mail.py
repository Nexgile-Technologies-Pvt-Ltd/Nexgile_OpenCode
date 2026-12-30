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
from nexgile_adk.expr import DeadlineReference, Reference
from nexgile_adk.part import written

__all__ = ["Fact", "FieldWords", "Kind", "Mail", "Words", "deadline", "fact", "field", "texts", "words"]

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
class Fact:
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class FieldWords:
    value: Mapping[str, Json]


def texts(*, en: Words | None = None, de: Words | None = None, allow: Sequence[Kind] | None = None, design: str | None = None) -> Mail:
    """The email in English, in German or in both. People of the area get the first one.

    ``allow`` names kinds of values that may stand in it: ``amount``, ``person`` for what is personal, ``text`` for any other text. The area
    has to allow them too. Days, whole numbers, choices and the number of a thing need no word.

    ``design`` is the design of the organization for this email and the page behind it, by its name. Without it: the one that the area has chosen.
    """
    languages = {name: words.value for name, words in (("en", en), ("de", de)) if words is not None}
    return Mail(written(texts=languages, allow=allow, design=design))


def words(
    subject: str,
    text: str,
    *,
    facts: Sequence[Fact] | None = None,
    button: str | None = None,
    no: str | None = None,
    page: str | None = None,
    fields: Mapping[str, FieldWords] | None = None,
) -> Words:
    """The email in one language, without a greeting and without a link: the Runtime writes both.

    ``facts`` say what the question is about, one line for each, below the text and on the page. ``button`` is what stands on the button, such as
    "Yes, it is right", and ``no`` the link below it, for whoever says no. Both open the page.

    ``page`` is what somebody outside reads on the page, above the answer. Every value may stand there, because a code by email opens the page.
    ``fields`` are the words of the form in this language, by the id of the field. An approval has no form.
    """
    return Words(
        written(
            subject=subject,
            text=text,
            facts=None if facts is None else [one.value for one in facts],
            button=button,
            no=no,
            page=page,
            fields=None if fields is None else {id: one.value for id, one in fields.items()},
        )
    )


def fact(label: str, value: str | Reference) -> Fact:
    """One line that says what the question is about: ``mail.fact("Price", offer.output.total)``. Without a value it is left out."""
    return Fact(written(label=label, value=value))


def field(label: str | None = None, *, help: str | None = None, options: Mapping[str, str] | None = None) -> FieldWords:
    """What stands around one field of the form: ``mail.field("Ihre Antwort", options={"yes": "Ja", "no": "Nein"})``."""
    return FieldWords(written(label=label, help=help, options=options))
