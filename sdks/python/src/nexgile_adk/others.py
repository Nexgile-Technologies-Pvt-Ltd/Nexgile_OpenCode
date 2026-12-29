"""Flows and agents of other packages, with what this package relies on.

Each one stands beside the package as a constant. A step uses a flow, and a team has an agent as a helper::

    check_customer = other_workflow(
        "credit-check", "check-customer", release="^3.2", changes=True,
        input={"customerId": data.text(), "amount": data.decimal("EUR")}, output={"onAccount": data.boolean()},
    )
    credit_expert = other_agent("credit-check", "credit-expert", release="^3.2", input={"question": data.text()}, output={"why": data.text()})

It runs with its own rights, limits and approvals, and only its result comes back. Its package has to name this one in ``open_to``.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal

from nexgile_adk._yaml import Json
from nexgile_adk.data import Fields, maybe_shape, shape_of
from nexgile_adk.errors import WrongPackage
from nexgile_adk.part import checked_id, written

__all__ = ["OtherAgent", "OtherWorkflow", "other_agent", "other_workflow"]


@dataclass(frozen=True, slots=True)
class OtherWorkflow:
    """A workflow of another package."""

    package: str
    id: str
    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class OtherAgent:
    """An agent of another package."""

    package: str
    id: str
    value: Mapping[str, Json]


def _written(
    kind: Literal["workflow", "agent"], package: str, id: str, release: str, input: Fields, output: Fields | None, changes: bool
) -> dict[str, Json]:
    if not release:
        raise WrongPackage(f'Which releases of "{package}" are taken? Write release="^3.2" for 3.2 and every later one up to 4.0.')
    expects = written(input=shape_of(input), output=maybe_shape(output), changes=True if changes else None)
    where: dict[str, Json] = {"package": checked_id(package, "another package"), "release": release}
    named: dict[str, Json] = {kind: checked_id(id, f"the {kind}")}
    # in the order in which the format has them
    return {**named, **where, "expects": expects} if kind == "agent" else {**where, **named, "expects": expects}


def other_workflow(
    package: str, id: str, *, release: str, input: Fields, output: Fields | None = None, changes: bool = False
) -> OtherWorkflow:
    """A workflow of another package that a step of this one uses: ``w.workflow("check", check_customer, {...})``.

    ``release`` says which releases are taken: "^3.2" is 3.2 and every later one up to 4.0, "~3.2" is 3.2 with its corrections, and "3.2.0" is
    this one alone. ``input`` is what it is given, and ``output`` what has to come back: what else it gives is left out. With ``changes`` it may
    change something in a business system. Without it, a release that changes something is not taken.
    """
    return OtherWorkflow(package, id, _written("workflow", package, id, release, input, output, changes))


def other_agent(package: str, id: str, *, release: str, input: Fields, output: Fields | None = None, changes: bool = False) -> OtherAgent:
    """An agent of another package that an agent of this one asks as a helper: ``team=team(credit_expert)``.

    ``release``, ``input``, ``output`` and ``changes`` are those of `other_workflow`. It works with its own tools, so none of them stands in the
    ``tools`` of the team.
    """
    return OtherAgent(package, id, _written("agent", package, id, release, input, output, changes))
