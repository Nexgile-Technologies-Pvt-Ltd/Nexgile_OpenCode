"""An agent that works on a computer of its own: a browser for named sites, a folder, and small programs for its files::

    from nexgile_adk import calculate, computing, money, role

    prices = w.computer(
        "prices", buyer, {"supplier": "Nordwind Parts"}, goal="Fetch the price of every article and write them into prices.csv.",
        browser=computing.browser(portal, sites=["portal.example.com"], start="https://portal.example.com/prices", sign_in="vault"),
        files=True, ask=computing.asked(role("purchasing"), "4h"), budget=money("1.00", "EUR"), timeout="15m",
    )

It is a sealed box. docs/agents/computer.md says what such a step is for, and what holds it.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

from nexgile_adk._yaml import Json
from nexgile_adk.part import Duration, Part, Role, Used, Value, duration_text, json_of, maybe_duration, written
from nexgile_adk.resources import Connection

__all__ = ["Asked", "Browser", "asked", "browser"]


@dataclass(frozen=True, slots=True)
class Browser:
    value: Mapping[str, Json]
    uses: tuple[Part, ...] = ()


def browser(
    connection: Connection | str,
    *,
    sites: Sequence[str],
    start: Value | None = None,
    sign_in: Literal["person", "vault"] | None = None,
    without_asking: Sequence[str] | None = None,
) -> Browser:
    """Where the browser of a step ``computer`` may go: the ``sites`` and nothing else, also no picture and no file from elsewhere.

    ``start`` is the address with which it begins. ``sign_in="person"``: somebody signs in once, in this browser. ``sign_in="vault"``: the area
    keeps the sign-in of the site, and the agent never sees it. ``without_asking`` names buttons that send something and need no question, such as
    ``["Search"]``. One that buys, deletes or accepts terms is always asked about.
    """
    used = Used()
    return Browser(
        written(
            connection=used.id(connection), sites=list(sites), start=None if start is None else json_of(start), sign_in=sign_in,
            without_asking=None if without_asking is None else list(without_asking),
        ),
        tuple(used.parts),
    )  # fmt: skip


@dataclass(frozen=True, slots=True)
class Asked:
    value: Mapping[str, Json]


def asked(by: Role, deadline: Duration, *, stand_in: Role | None = None, give_up: Duration | None = None) -> Asked:
    """Who sees the page and says yes, each time before a step ``computer`` sends, buys, deletes or accepts something.

    After the ``deadline`` the ``stand_in`` is asked too, and after ``give_up`` the step fails.
    """
    return Asked(written(to=by, deadline=duration_text(deadline), stand_in=stand_in, give_up=maybe_duration(give_up)))
