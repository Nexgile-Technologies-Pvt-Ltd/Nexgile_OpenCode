"""An agent that works on a computer of its own: in a browser that opens named sites, or at a shell with files and named packages.

A browser for named sites, a folder, and small programs for its files::

    from nexgile_adk import calculate, computing, money, role

    prices = w.computer(
        "prices", buyer, {"supplier": "Nordwind Parts"}, goal="Fetch the price of every article and write them into prices.csv.",
        browser=computing.browser(portal, sites=["portal.example.com"], start="https://portal.example.com/prices", sign_in="vault"),
        files=True, ask=computing.asked(role("purchasing"), "4h"), budget=money("1.00", "EUR"), timeout="15m",
    )

A shell, a folder, and packages that are named::

    repaired = w.workbench(
        "repaired", clerk, {"delivery": w.input.delivery}, goal="Repair the files that do not fit with a script, and hand out a table of them.",
        workbench=computing.workbench("python", keep="14d", network=computers, packages={"pypi": ["pandas"]}, ask=computing.asked(role("data-team"), "4h")),
        budget=money("2.00", "EUR"), timeout="30m",
    )

Both are sealed boxes. docs/agents/computer.md and docs/agents/workbench.md say what such a step is for, and what holds it.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

from nexgile_adk._yaml import Json
from nexgile_adk.errors import WrongPackage
from nexgile_adk.part import AnswerClock, Duration, Part, Role, Used, Value, duration_text, json_of, maybe_duration, written
from nexgile_adk.resources import Connection

__all__ = ["Asked", "Browser", "Checks", "Repository", "Workbench", "asked", "browser", "checks", "repository", "workbench"]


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


def asked(
    by: Role, deadline: Duration, *, stand_in: Role | None = None, give_up: Duration | None = None, clock: AnswerClock | None = None
) -> Asked:
    """Who sees the page and says yes, each time before a step ``computer`` sends, buys, deletes or accepts something.

    After the ``deadline`` the ``stand_in`` is asked too, and after ``give_up`` the step fails. At a `workbench` they say yes to a package that is
    not named, and can take the workbench over. After ``give_up`` the agent goes on without the package.

    ``clock`` says which part of the time counts for them: all of it, or only ``"working_days"`` or ``"working_hours"`` of the area.
    """
    return Asked(
        written(to=by, deadline=duration_text(deadline, clock), stand_in=stand_in, give_up=maybe_duration(give_up, clock), clock=clock)
    )


@dataclass(frozen=True, slots=True)
class Repository:
    value: Mapping[str, Json]
    uses: tuple[Part, ...] = ()


def repository(connection: Connection | str, name: Value, *, from_: Value | None = None, branch: Value | None = None) -> Repository:
    """A Git repository that lies in ``/work`` when the agent begins, in a folder with its name: ``computing.repository(code, "acme/shop")``.

    ``connection`` is one of the kind "git", whose settings in the area say which server it is, which repositories agents may work in, and how their
    branches begin. The ``name`` can be a field of the run, and a list there gives several. ``from_`` is the branch from which the agent begins and
    into which its pull request goes: the main one when nothing is said. ``branch`` is how the branch of the agent is called:
    ``f"agent/issue-{issue.output.number}"``. What the agent makes goes out only by the actions ``call.git("push")`` and
    ``call.git("open_pull_request")`` that it has as tools, and the key of the server is never on the workbench.
    """
    used = Used()
    value = written(connection=used.id(connection), repository=json_of(name), from_=None if from_ is None else json_of(from_), branch=None if branch is None else json_of(branch))  # fmt: skip
    return Repository(value, tuple(used.parts))


@dataclass(frozen=True, slots=True)
class Checks:
    value: Mapping[str, Json]


def checks(within: Duration, *, tries: int | None = None) -> Checks:
    """What happens after a push while the server tests it: how long the agent waits, with its workbench closed, and how often it repairs (3)."""
    return Checks(written(within=duration_text(within), tries=tries))


@dataclass(frozen=True, slots=True)
class Workbench:
    value: Mapping[str, Json]
    uses: tuple[Part, ...] = ()


def workbench(
    image: Literal["general", "python", "node", "java"],
    *,
    keep: Duration,
    network: Connection | str | None = None,
    sites: Sequence[str] | None = None,
    packages: Mapping[Literal["npm", "pypi", "maven"], Sequence[str]] | None = None,
    repositories: Sequence[Repository] | None = None,
    checks: Checks | None = None,
    commands: int | None = None,
    command_seconds: int | None = None,
    processors: int | None = None,
    memory_mb: int | None = None,
    disk_mb: int | None = None,
    ask: Asked | None = None,
) -> Workbench:
    """What the computer with a shell is like: what is installed, what it may reach, how much it may use, and how long its folder is kept.

    ``image``: ``"general"`` has a shell with the usual tools, git, unzip and jq. ``"python"``, ``"node"`` and ``"java"`` have the language and its
    tools beside them. ``network`` is a connection of the kind "web", whose settings in the area say what programs may reach. Of it the commands
    reach the ``sites`` by https, and load the ``packages`` with what those need themselves: ``{"pypi": ["pandas"]}``. Without ``network`` they
    reach nothing. A command can also send something to a site, so an agent with ``sites`` needs ``mode="act"``. ``commands`` is the most of one
    step (200 when nothing is said), ``command_seconds`` the longest time of one (600). Until ``keep`` is over, people can open the folder at the
    case. ``ask=asked(role("platform-team"), "4h")``: who says yes to one more package. Without it, such a package is refused.
    ``repositories=[computing.repository(code, "acme/shop")]`` puts Git repositories into its folder, and ``checks=computing.checks("2h", tries=3)`` says
    how long the agent waits for the checks of the server after a push, and how often it repairs.
    """
    if repositories is not None and not (isinstance(repositories, Sequence) and all(isinstance(one, Repository) for one in repositories)):
        raise WrongPackage('`repositories` of a workbench is a list of repositories: [computing.repository(code, "acme/shop")].')
    if checks is not None and not isinstance(checks, Checks):
        raise WrongPackage(
            '`checks` of a workbench says how long the agent waits for the checks after a push: computing.checks("2h", tries=3).'
        )
    if ask is not None and not isinstance(ask, Asked):
        raise WrongPackage('`ask` of a workbench says who allows one more package: computing.asked(role("platform-team"), "4h").')
    if network is None and (sites is not None or packages is not None):
        raise WrongPackage(
            '`network` of a workbench is missing: the connection of the kind "web" to which its `sites` and `packages` belong.'
        )
    used = Used()
    reaches = None
    if network is not None:
        named = None if packages is None else {one: list(names) for one, names in packages.items()}
        reaches = written(connection=used.id(network), sites=None if sites is None else list(sites), packages=named)
    return Workbench(
        written(
            image=image, network=reaches, repositories=None if repositories is None else [one.value for one in repositories],
            checks=None if checks is None else checks.value, commands=commands, command_seconds=command_seconds, processors=processors, memory_mb=memory_mb,
            disk_mb=disk_mb, keep=duration_text(keep), ask=None if ask is None else ask.value,
        ),
        (*used.parts, *(part for one in repositories or () for part in one.uses)),
    )  # fmt: skip
