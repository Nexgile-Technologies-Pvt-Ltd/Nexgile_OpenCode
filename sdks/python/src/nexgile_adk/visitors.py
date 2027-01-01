"""What people without an account may have of an agent, and what they read in its window on a website.

A search for everybody, and an order for whoever proves that it is theirs::

    from nexgile_adk import agent, chat, money, role, visitors

    for_visitors = visitors.public(
        tools=[search_help, visitors.tool(get_order, email="email")],
        texts={"en": visitors.words(name="Help for the shop", greeting="Hello.", data="We delete what you write after 30 days.")},
        hand_over=visitors.hand_over(service, contact="contact", message="message"),
    )
    help_desk = agent(
        "help", ..., mode="read", tools=[search_help, get_order],
        chat=chat(open_to=[role("visitor")], ..., public=for_visitors),
    )

An administrator of the area opens such an agent, with a reason. docs/agents/public-agents.md says where, and what holds it.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Literal

from nexgile_adk._yaml import Json
from nexgile_adk.entries import Read, Rule
from nexgile_adk.part import Part, Used, written

if TYPE_CHECKING:
    from nexgile_adk.workflows import Workflow

__all__ = ["HandOver", "Language", "Public", "PublicTool", "Words", "hand_over", "public", "tool", "words"]

Language = Literal["en", "de"]
"""The languages in which the window has words of its own."""


@dataclass(frozen=True, slots=True)
class PublicTool:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def tool(
    use: Read | Rule | str, *, email: str | None = None, number: str | None = None, asks: Mapping[Language, str] | None = None
) -> PublicTool:
    """A tool that visitors may have, and how they prove first that the result is theirs: ``visitors.tool(get_order, email="email")``.

    ``email`` is the field of the result with the address of the person: a code goes to it, and only who types it in sees the result. ``number``
    is the field with a number that only this person and the system know, and ``asks`` what stands above its field in the window:
    ``visitors.tool(get_parcel, number="customerNumber", asks={"en": "Your customer number"})``. Without both, everybody sees the result.
    """
    used = Used()
    proof = (
        None
        if email is None and number is None and asks is None
        else written(email=email, number=number, asks=None if asks is None else dict(asks))
    )
    return PublicTool(written(use=used.ref(use), proof=proof), tuple(used.parts))


@dataclass(frozen=True, slots=True)
class Words:
    value: Mapping[str, Json]


def words(
    *,
    name: str,
    greeting: str,
    data: str,
    questions: Sequence[str] | None = None,
    closed: str | None = None,
    other_way: str | None = None,
) -> Words:
    """What a visitor reads in one language.

    ``name`` stands on top of the window, ``greeting`` are its first words, and ``data`` says before the first word what becomes of it.
    ``questions`` are up to four with which somebody can begin. ``closed`` is said when the budget of the day is used up, and ``other_way`` is
    how people reach the company when the agent does not answer.
    """
    return Words(written(name=name, greeting=greeting, data=data, questions=questions, closed=closed, other_way=other_way))


@dataclass(frozen=True, slots=True)
class HandOver:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def hand_over(workflow: Workflow | str, *, contact: str, message: str, talk: str | None = None) -> HandOver:
    """How a visitor reaches a person: one case of ``workflow`` begins with their message.

    ``contact``, ``message`` and ``talk`` are fields of its input: the way to answer, what the person writes, and the talk so far.
    """
    used = Used()
    return HandOver(written(workflow=used.id(workflow), contact=contact, message=message, talk=talk), tuple(used.parts))


@dataclass(frozen=True, slots=True)
class Public:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def public(
    *,
    tools: Sequence[Read | Rule | PublicTool | str],
    texts: Mapping[Language, Words],
    color: str | None = None,
    sign: str | None = None,
    privacy: str | None = None,
    hand_over: HandOver | None = None,
) -> Public:
    """An agent for people without an account, for ``chat(open_to=[role("visitor")], ..., public=...)``.

    ``tools`` names every tool of the agent again, each with the word that everybody may have it. ``color``, such as ``"#0f3a66"``, is that of the
    top of the window, and ``sign`` a sign or a word on the button that opens it. ``privacy`` is the page of the company about data.
    """
    named = [one if isinstance(one, PublicTool) else tool(one) for one in tools]
    look = None if color is None and sign is None else written(color=color, sign=sign)
    value = written(
        tools=[one.value for one in named], texts={language: one.value for language, one in texts.items()}, look=look, privacy=privacy,
        hand_over=None if hand_over is None else hand_over.value,
    )  # fmt: skip
    return Public(value, (*(part for one in named for part in one.uses), *(() if hand_over is None else hand_over.uses)))
