"""Who says whether what an agent wrote is good, where no business system can show it::

    from nexgile_adk import judge, judging

    complete = judge(
        "refund-letter-complete",
        question="Does the letter say how much money comes back, by when, and what the customer has to do next?",
        scale=judging.points("It says how much money comes back.", "It says by when.", "It says what the customer has to do next."),
        of=lambda c: c.output.letter, for_="every_test",
    )
    in_german = judge("in-german", check=judging.language("de"), of=lambda c: c.output.letter, for_="every_test")

A judge asks a model a question, or a program looks at the answer: ``judging.contains``, ``judging.length`` and the others. The words are
the same in a test itself: ``testing.checked(judging.language("de"))``.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import ClassVar, Literal, TypeAlias

from nexgile_adk._yaml import Json
from nexgile_adk.data import Fields, Shape, shape_of
from nexgile_adk.entries import Action, Read, Rule
from nexgile_adk.part import (
    Amount,
    Condition,
    Found,
    Part,
    Used,
    Value,
    amount_text,
    checked_id,
    maybe_expression,
    place_of_caller,
    title_from,
    written,
)
from nexgile_adk.resources import Model

__all__ = [
    "Check", "Example", "Judge", "Scale", "contains", "equals", "example", "judge", "language", "length", "levels", "number", "order", "pattern", "points", "shape", "tool",
]  # fmt: skip

Tool: TypeAlias = Read | Action | Rule | str
Language: TypeAlias = Literal[
    "ar", "cs", "da", "de", "el", "en", "es", "fi", "fr", "he", "hi", "hu", "it", "ja", "ko", "nl", "no", "pl", "pt", "ro", "ru", "sv", "th", "tr", "uk", "zh"
]  # fmt: skip
Ready: TypeAlias = Literal["follows-instructions", "rests-on-sources", "answers-question", "tone", "same-meaning", "complete", "harmful"]

# --- What a program looks at --------------------------------------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Check:
    """What a program looks at. It costs nothing, and the same answer gives the same result each time."""

    value: Mapping[str, Json]
    uses: tuple[Part, ...] = ()


def contains(*words: str, how: Literal["all", "any", "none"] | None = None) -> Check:
    """Words that have to stand in the answer: all of them, at least one, or none. Small and capital letters are the same."""
    return Check(written(kind="contains", words=words, how=how))


def equals(value: Value) -> Check:
    """The answer is exactly this. For a text, spaces around it do not count."""
    return Check({**written(kind="equals"), "value": written(value=value).get("value")})


def pattern(text: str, *, found: bool | None = None) -> Check:
    """A pattern as in ``matches`` of an expression: ``judging.pattern("^INV-[0-9]{4}$")``. ``found=False``: it must not be there."""
    return Check(written(kind="pattern", pattern=text, found=found))


def shape(of: Fields | Shape) -> Check:
    """The answer has this shape: ``judging.shape({"letter": data.text(min=1)})``. A text is read as JSON first."""
    return Check(written(kind="shape", shape=shape_of(of)))


def length(of: Literal["characters", "words"], *, min: int | None = None, max: int | None = None) -> Check:
    """How long the answer is: ``judging.length("words", max=120)``."""
    return Check(written(kind="length", of=of, min=min, max=max))


def language(name: Language) -> Check:
    """The language in which the answer is written, by its short name: ``judging.language("de")``."""
    return Check(written(kind="language", language=name))


def number(*, min: Amount | None = None, max: Amount | None = None) -> Check:
    """The answer is a number within these two: ``judging.number(min="0", max="500.00")``."""
    return Check(written(kind="number", min=None if min is None else amount_text(min), max=None if max is None else amount_text(max)))


def tool(used: Tool, *, min: int | None = None, max: int | None = None) -> Check:
    """An agent has used this tool: once and more, or as often as ``min`` and ``max`` say. ``max=0``: it must not."""
    parts = Used()
    return Check(written(kind="tool", tool=parts.id(used), min=min, max=max), tuple(parts.parts))


def order(*tools: Tool) -> Check:
    """The tools were used for the first time in this order. Others may stand between them."""
    parts = Used()
    return Check(written(kind="order", tools=[parts.id(one) for one in tools]), tuple(parts.parts))


# --- What a model is asked ----------------------------------------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Scale:
    value: Mapping[str, Json]


def points(*texts: str) -> Scale:
    """One point for each of these that is true: ``judging.points("It names the sum.", "It names the day.")``."""
    return Scale(written(points=texts))


def levels(*texts: str) -> Scale:
    """What each level means, the worst one first. The first one is 1."""
    return Scale(written(levels=texts))


@dataclass(frozen=True, slots=True)
class Example:
    value: Mapping[str, Json]


def example(answer: str, result: int, *, because: str | None = None) -> Example:
    """A made-up answer, and what the judge says to it on its scale."""
    return Example(written(answer=answer, result=result, because=because))


class Judge(Part):
    __slots__ = ()
    kind: ClassVar[str] = "judge"
    before: ClassVar[str] = "judges/"
    after: ClassVar[str] = ".yaml"


def judge(
    id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    version: int | None = None,
    ready: Ready | None = None,
    question: str | None = None,
    check: Check | None = None,
    sees: Sequence[Literal["input", "instructions", "sources"]] | None = None,
    scale: Literal["yes_no", "percent"] | Scale | None = None,
    good_from: int | None = None,
    model: Model | str | None = None,
    judges: Literal[1, 2] | None = None,
    own_model: Literal["allowed"] | None = None,
    examples: Sequence[Example] | None = None,
    of: Condition[Found] | None = None,
    for_: Literal["every_test", "named"] | None = None,
) -> Judge:
    """One judge. Exactly one of ``ready``, ``question`` and ``check`` says how it judges.

    ``ready`` is a judge that comes with the program, with its ``version``. A ``question`` is for a model and needs a ``scale``: ``yes_no``,
    ``percent``, ``judging.points(...)`` or ``judging.levels(...)``. ``good_from`` says from which result on the answer is good. With two
    ``judges``, a third one is asked when they differ. The model that wrote the answer never judges it, unless ``own_model="allowed"``.

    ``of`` is what is judged: ``lambda c: c.output.letter``, or ``"${steps.write.output.letter}"`` for what an agent wrote in the middle of a
    workflow. A test names the judge, or with ``for_="every_test"`` it judges every test in which an agent works.
    """
    used = Used()
    value = written(
        id=checked_id(id, "a judge"), title=title_from(id, title), description=description, version=version, ready=ready, question=question,
        check=None if check is None else check.value, sees=sees, scale=scale.value if isinstance(scale, Scale) else scale, good_from=good_from,
        model=used.id(model), judges=judges, own_model=own_model, examples=None if examples is None else [one.value for one in examples],
        of=maybe_expression(of, Found()), for_=for_,
    )  # fmt: skip
    return Judge(id, value, place_of_caller(), (*used.parts, *(() if check is None else check.uses)))
