"""An agent: what it is told, what it may use and how much it may cost."""

from __future__ import annotations

from collections.abc import Sequence
from typing import ClassVar, Literal

from nexgile_adk.data import Fields, maybe_shape, shape_of
from nexgile_adk.entries import Action, BusinessObject, Read, Rule
from nexgile_adk.part import Duration, Money, Part, Used, checked_id, maybe_duration, money_fields, place_of_caller, title_from, written
from nexgile_adk.resources import Model, Skill

__all__ = ["Agent", "agent"]


class Agent(Part):
    __slots__ = ()
    kind: ClassVar[str] = "agent"
    before: ClassVar[str] = "agents/"
    after: ClassVar[str] = ".yaml"


def agent(
    id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    role: str,
    instructions: str,
    model: Model | str,
    mode: Literal["read", "act"],
    tools: Sequence[Read | Action | Rule | str] = (),
    knows: Sequence[BusinessObject | Rule | str] | None = None,
    skills: Sequence[Skill | str] | None = None,
    input: Fields | None = None,
    output: Fields,
    budget: Money,
    budget_tokens: int | None = None,
    max_model_calls: int,
    max_answer_tokens: int | None = None,
    max_tool_calls: int | None = None,
    timeout: Duration | None = None,
) -> Agent:
    """One agent.

    ::

        reader = agent(
            "letter-reader", role="You prepare refunds, and you never decide about them.", instructions="Read the letter of the customer. ...",
            model=main, mode="read", tools=[get_invoice],
            input={"letter": data.text(max=20_000)}, output={"amount": data.decimal("EUR")},
            budget=money("0.20", "EUR"), max_model_calls=8,
        )

    With the ``mode`` ``read`` it can only look, with ``act`` it may also use the actions in its ``tools``. It is told about the objects and
    rules that it ``knows``. An answer of another shape than ``output`` is refused. ``budget``, ``max_model_calls`` and ``timeout`` are for one
    step; the step ends before the call that would pass the budget.
    """
    used = Used()
    value = written(
        id=checked_id(id, "an agent"), title=title_from(id, title), description=description, role=role, instructions=instructions, model=used.id(model),
        mode=mode, tools=[used.ref(tool) for tool in tools], knows=None if knows is None else [used.ref(entry) for entry in knows],
        skills=None if skills is None else [used.id(one) for one in skills], input=maybe_shape(input), output=shape_of(output),
        budget=written(money=money_fields(budget), tokens=budget_tokens), max_model_calls=max_model_calls, max_answer_tokens=max_answer_tokens,
        max_tool_calls=max_tool_calls, timeout=maybe_duration(timeout),
    )  # fmt: skip
    return Agent(id, value, place_of_caller(), tuple(used.parts))
