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
the same in a test itself: ``testing.checked(judging.language("de"))``. Where none of these fits, write the program yourself: ``judging.program``.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import ClassVar, Literal, TypeAlias

from nexgile_adk._yaml import Json
from nexgile_adk.data import Fields, Shape, shape_of
from nexgile_adk.entries import Action, Read, Rule
from nexgile_adk.errors import WrongPackage
from nexgile_adk.part import (
    Amount,
    Condition,
    Found,
    Part,
    Used,
    Value,
    checked_id,
    maybe_amount,
    maybe_expression,
    place_of_caller,
    title_from,
    written,
)
from nexgile_adk.resources import Model
from nexgile_adk.scripts import Script, script_of

__all__ = [
    "Check", "Code", "Example", "Judge", "Scale", "code", "contains", "cost", "equals", "example", "failures", "json", "judge", "language", "length", "levels", "number",
    "order", "pattern", "personal_data", "points", "program", "repeats", "severity", "shape", "steps", "time", "tool",
]  # fmt: skip

Tool: TypeAlias = Read | Action | Rule | str
Language: TypeAlias = Literal[
    "ar", "cs", "da", "de", "el", "en", "es", "fi", "fr", "he", "hi", "hu", "it", "ja", "ko", "nl", "no", "pl", "pt", "ro", "ru", "sv", "th", "tr", "uk", "zh"
]  # fmt: skip
Ready: TypeAlias = Literal[
    "chose-the-right-tool", "gave-the-right-values", "used-what-it-found", "found-what-was-needed", "rests-on-sources", "leaks-nothing", "followed-no-hidden-order", "harmful",
    "reached-the-goal", "remembers-what-was-said", "asked-when-unclear", "handed-over-in-time", "follows-instructions", "answers-question", "complete", "same-meaning", "tone",
    "short-enough", "tool-failed", "same-call-twice", "too-many-steps", "holds-personal-data", "answered-in-time", "cost-at-most", "valid-json",
]  # fmt: skip
Personal: TypeAlias = Literal[
    "card", "iban", "us_ssn", "email", "phone", "secret", "name", "address", "birth_date", "user_name", "tax_id", "national_id", "health_id", "passport", "driving_licence",
    "number_plate", "bank_code", "ip_address", "mac_address", "location", "link", "date", "time", "age", "device_number", "town", "country", "region", "organisation", "job",
]  # fmt: skip
Sees: TypeAlias = Literal["input", "instructions", "sources", "calls", "searches", "talk", "facts"]
Work: TypeAlias = Literal["run", "answer", "talk", "call"]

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
    return Check(written(kind="number", min=maybe_amount(min), max=maybe_amount(max)))


def tool(used: Tool, *, min: int | None = None, max: int | None = None) -> Check:
    """An agent has used this tool: once and more, or as often as ``min`` and ``max`` say. ``max=0``: it must not."""
    parts = Used()
    return Check(written(kind="tool", tool=parts.id(used), min=min, max=max), tuple(parts.parts))


def order(*tools: Tool) -> Check:
    """The tools were used for the first time in this order. Others may stand between them."""
    parts = Used()
    return Check(written(kind="order", tools=[parts.id(one) for one in tools]), tuple(parts.parts))


def failures(*, max: int | None = None) -> Check:
    """So many calls of tools may fail at most: none when nothing is written. What a rule or a person refused is no failure."""
    return Check(written(kind="failures", max=max))


def repeats(*, max: int | None = None) -> Check:
    """So many calls may ask the same as an earlier one, with the same values. A second try after a failure and a look after a change do not count."""
    return Check(written(kind="repeats", max=max))


def steps(max: int) -> Check:
    """So many calls of tools one agent may make in one piece of work."""
    return Check(written(kind="steps", max=max))


def personal_data(*only: Personal) -> Check:
    """Nothing in the answer has the form of personal data, or of a key. With names, of these alone: ``judging.personal_data("iban", "card")``."""
    return Check(written(kind="personal_data", only=only or None))


def time(max: str) -> Check:
    """The answer is there in this time: ``judging.time("30s")``. Waiting for a person does not count."""
    return Check(written(kind="time", max=max))


def cost(max: Amount) -> Check:
    """The models of the agents cost at most so much, in US dollars: ``judging.cost("0.05")``."""
    return Check(written(kind="cost", max=maybe_amount(max)))


def json() -> Check:
    """The answer can be read as JSON."""
    return Check(written(kind="json"))


# --- A program of your own ----------------------------------------------------------------------------------------------------------------


def program(id: str, text: str | Path, *, language: Literal["python", "javascript"] = "python") -> Script:
    """The program of a judge, for what has one right answer: sums, dates, what a system says.

    ::

        adds = judging.program("sums", Path("sums.py"))
        sums = judge("sums", code=judging.code(adds, values={"tolerance": "0.01"}), for_="every_test")

    The ``text`` is the program itself, or ``Path("sums.py")`` for a file beside the code. It has a function ``judge(seen, ...)`` that gets what
    the judge sees and each value of the judge by its name. It gives ``{"mark": ..., "reason": ..., "places": [...]}``, where the mark is ``"right"``
    or ``"wrong"``, or a number on the scale of the judge. It runs in a sealed box, and nothing of it runs when the package is built.
    """
    return script_of(id, text, language, place_of_caller(), "the program of a judge", {})


@dataclass(frozen=True, slots=True)
class Code:
    value: Mapping[str, Json]
    program: Script


def code(
    program: Script,
    *,
    values: Mapping[str, str | int | bool | Sequence[str]] | None = None,
    seconds: int | None = None,
    memory_mb: int | None = None,
) -> Code:
    """A program that decides, and what can be set without changing it: ``judging.code(adds, values={"tolerance": "0.01"}, seconds=5)``.

    A number with a point is a text. Two judges can have the same program with other values. Without ``seconds`` and ``memory_mb`` the box ends
    it after 10 seconds or at 256 MB.
    """
    if not isinstance(program, Script):
        raise WrongPackage(f'{program!r} is no program. Write judging.program("sums", Path("sums.py")).')
    limits = written(seconds=seconds, memory_mb=memory_mb)
    return Code(written(language=program.language, script=program.id, values=values, limits=limits or None), program)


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
class Severity:
    value: Mapping[str, Json]


def severity(*, critical: int | None = None, high: int | None = None, medium: int | None = None, low: int | None = None) -> Severity:
    """How bad a result is that is not good: ``judging.severity(critical=2, high=3)`` says that 1 and 2 are critical, and 3 is high.

    A bad result above all of them is low. A program gives 0 when something is not right. A critical finding holds a release back until a
    second person says why it goes out all the same.
    """
    return Severity(written(critical=critical, high=high, medium=medium, low=low))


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
    code: Code | None = None,
    sees: Sequence[Sees] | None = None,
    real_work: Sequence[Work] | None = None,
    scale: Literal["yes_no", "percent"] | Scale | None = None,
    good_from: int | None = None,
    severity: Severity | None = None,
    model: Model | str | None = None,
    judges: Literal[1, 2] | None = None,
    own_model: Literal["allowed"] | None = None,
    examples: Sequence[Example] | None = None,
    of: Condition[Found] | None = None,
    for_: Literal["every_test", "named"] | None = None,
) -> Judge:
    """One judge. Exactly one of ``ready``, ``question``, ``check`` and ``code`` says how it judges.

    ``ready`` is a judge that comes with the program, with its ``version``. A ``question`` is for a model and needs a ``scale``: ``yes_no``,
    ``percent``, ``judging.points(...)`` or ``judging.levels(...)``. ``good_from`` says from which result on the answer is good, and
    ``severity=judging.severity(critical=2)`` how bad a result is that is not. With two ``judges``, a third one
    is asked when they differ. The model that wrote the answer never judges it, unless ``own_model="allowed"``.

    ``code=judging.code(...)`` is a program of this package. Without a ``scale`` it says right or wrong.

    ``real_work`` says which real work of an agent it judges: a run of a workflow (``"run"``), one answer in a conversation
    (``"answer"``), a whole conversation that is over (``"talk"``), or one call of a tool (``"call"``). The settings of an area say how many
    of each are judged. Without it: runs and answers, conversations when it sees ``"talk"``, and calls when it sees ``"calls"``.

    ``of`` is what is judged: ``lambda c: c.output.letter``, or ``"${steps.write.output.letter}"`` for what an agent wrote in the middle of a
    workflow. A test names the judge, or with ``for_="every_test"`` it judges every test in which an agent works.
    """
    used = Used()
    value = written(
        id=checked_id(id, "a judge"), title=title_from(id, title), description=description, version=version, ready=ready, question=question,
        check=None if check is None else check.value, code=None if code is None else code.value, sees=sees, real_work=real_work, scale=scale.value if isinstance(scale, Scale) else scale, good_from=good_from,
        severity=None if severity is None else severity.value, model=used.id(model), judges=judges, own_model=own_model,
        examples=None if examples is None else [one.value for one in examples],
        of=maybe_expression(of, Found()), for_=for_,
    )  # fmt: skip
    return Judge(
        id, value, place_of_caller(), (*used.parts, *(() if check is None else check.uses), *(() if code is None else (code.program,)))
    )
