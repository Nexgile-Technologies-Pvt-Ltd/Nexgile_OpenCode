"""Steps that give an answer with a score: which class something belongs to, and which of several answers is the best::

    from nexgile_adk import money, scoring

    about = w.classify(
        "about", w.input.letter, model=small, budget=money("0.02", "EUR"),
        classes={
            "order": scoring.one_class("Order", "The customer wants to buy something.", examples=["Please send us 200 pieces."]),
            "other": scoring.one_class("Something else", "Everything else."),
        },
    )
    reply = w.improve(
        "reply", writer, {"letter": w.input.letter}, score=scoring.by_judges(good_letter), good_from="4.5", at_once=2, max=6,
        budget=money("0.60", "EUR"),
    )

docs/agents/scores.md says how far a score can be trusted.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass

from nexgile_adk._yaml import Json
from nexgile_adk.entries import Rule
from nexgile_adk.errors import WrongPackage
from nexgile_adk.judging import Judge
from nexgile_adk.part import Found, Part, Used, Value, value_with, written

__all__ = ["OneClass", "Score", "SetRight", "by_judges", "by_rule", "one_class", "set_right"]


@dataclass(frozen=True, slots=True)
class OneClass:
    value: Mapping[str, Json]


def one_class(title: str, description: str, *, examples: Sequence[str] | None = None) -> OneClass:
    """One of the classes of a step ``classify``. The ``title`` is for people.

    The ``description`` says what belongs to it, and what does not: ``"The customer wants to buy something. A question about a price is no
    order."`` The ``examples`` are made up.
    """
    return OneClass(written(title=title, description=description, examples=None if examples is None else [*examples]))


@dataclass(frozen=True, slots=True)
class SetRight:
    value: Mapping[str, Json]


def set_right(cases: int, of: str, points: Mapping[int, int]) -> SetRight:
    """What the scores of a step are worth, as it was measured with cases that people have marked: ``set_right(200, "sha256:...", {60: 41, 95: 88})``.

    Of the answers with 95 percent, 88 in 100 were right. Studio measures it, and here it is copied as it stands there.
    """
    return SetRight({"cases": cases, "of": of, "points": [{"said": said, "right": right} for said, right in points.items()]})


@dataclass(frozen=True, slots=True)
class Score:
    """Who scores the answers of a step ``improve``."""

    value: Mapping[str, Json]
    uses: tuple[Part, ...] = ()


def by_judges(*judges: Judge | str) -> Score:
    """Judges score the answers, and the mean of them counts. Judges with different scales are counted in percent."""
    if not judges:
        raise WrongPackage("Name at least one judge: scoring.by_judges(good_letter).")
    used = Used()
    return Score({"judges": [used.id(one) for one in judges]}, tuple(used.parts))


def by_rule(rule: Rule | str, input: Mapping[str, Value] | Callable[[Found], Mapping[str, Value]] | None = None, *, field: str) -> Score:
    """A rule gives the number: ``by_rule(letter_points, lambda c: {"letter": c.output.text}, field="points")``. ``c.output`` is the answer.

    More is better. The rule must not ask a person.
    """
    used = Used()
    with_ = None if input is None else value_with(input, Found())
    return Score(written(rule=used.id(rule), with_=with_, field=field), tuple(used.parts))
