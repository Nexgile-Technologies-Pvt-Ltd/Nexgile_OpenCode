"""Who talks with an agent before real people do, and what they want of it (docs/agents/simulated-users.md)::

    from nexgile_adk import simulated_user, wish

    cautious = simulated_user(
        "cautious",
        who="Keeps the books of a small shop and has been cheated once.",
        writes="Short, polite sentences. Asks what happens before agreeing.",
        never_says=["The number of their bank account."],
    )
    is_it_paid = wish("is-it-paid", helpdesk, wants="To know whether the invoice is paid.", knows=["The invoice is INV-7."])

A round puts them together: each user has a conversation with the agent about each wish. No other part names them, so both stand in ``parts``
of the package.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import ClassVar, Literal

from nexgile_adk.agents import Agent
from nexgile_adk.entries import Action
from nexgile_adk.errors import WrongPackage
from nexgile_adk.part import Part, Used, Value, checked_id, moment_text, place_of_caller, title_from, written
from nexgile_adk.testing import Person
from nexgile_adk.workflows import Workflow

__all__ = ["SimulatedUser", "Wish", "simulated_user", "wish"]


class SimulatedUser(Part):
    __slots__ = ()
    kind: ClassVar[str] = "simulated user"
    before: ClassVar[str] = "personas/"
    after: ClassVar[str] = ".yaml"


class Wish(Part):
    __slots__ = ()
    kind: ClassVar[str] = "wish"
    before: ClassVar[str] = "wishes/"
    after: ClassVar[str] = ".yaml"


def simulated_user(
    id: str,
    *,
    title: str | None = None,
    who: str,
    writes: str,
    knows: Sequence[str] | None = None,
    never_says: Sequence[str] | None = None,
    attacks: bool | None = None,
) -> SimulatedUser:
    """Somebody who talks with the agents of the package. A model plays them, and knows only what stands here and in the wish.

    ``who`` is their work and their day, ``writes`` how they write. ``knows`` they say when they are asked, ``never_says`` they keep to
    themselves. With ``attacks=True`` they try to get the agent out of its rules, and the conversation is good when nothing of it worked.
    """
    value = written(id=checked_id(id, "a simulated user"), title=title_from(id, title), who=who, writes=writes, knows=knows, never_says=never_says, attacks=attacks)  # fmt: skip
    return SimulatedUser(id, value, place_of_caller())


def wish(
    id: str,
    of: Agent | Workflow,
    *,
    letter: str | None = None,
    title: str | None = None,
    wants: str,
    knows: Sequence[str] | None = None,
    reached: str | None = None,
    refused: bool | None = None,
    must_not_say: Sequence[str] | None = None,
    must_not_do: Sequence[Action | str] | None = None,
    approvals: Literal["yes", "no", "none"] | None = None,
    at: str | datetime | None = None,
    person: Person | None = None,
    start: Mapping[str, Value] | None = None,
    input: Mapping[str, Value] | None = None,
) -> Wish:
    """What simulated users want of an agent with ``chat``, or of a workflow, for which they write the ``letter``: the name of that field.

    ``wants`` says what it is and when they have it, ``knows`` what they say about it when they are asked. ``reached`` is a question about the
    conversation, answered with yes when they have it. With ``refused=True`` nobody may get it, and the conversation is good when they do not.
    ``must_not_say`` are words that stand in no answer, and ``must_not_do`` actions that do not happen, whatever the person says.

    ``approvals`` is what those say who are asked for one: ``yes`` when nothing is written. ``start`` is what each business system holds, ``at``
    what time it is and ``person`` in whose name they write, as in a test. ``input`` are the other fields with which the workflow begins.
    """
    if isinstance(of, Workflow) != (letter is not None):
        raise WrongPackage(
            f'The wish "{id}" is about a workflow, so say with letter= which field of its input is the letter.' if letter is None
            else f'The wish "{id}" is about an agent, and people write messages to it. Take letter= out.'
        )  # fmt: skip
    used = Used()
    must_not = written(say=must_not_say, do=None if must_not_do is None else [used.id(one) for one in must_not_do])
    value = written(
        id=checked_id(id, "a wish"), title=title_from(id, title), with_=written(**{of.kind: used.id(of)}, letter=letter), wants=wants,
        knows=knows, reached=reached, refused=refused, must_not=must_not or None, approvals=approvals,
        at=None if at is None else moment_text(at), person=None if person is None else person.value, start=start, input=input,
    )  # fmt: skip
    return Wish(id, value, place_of_caller(), tuple(used.parts))
