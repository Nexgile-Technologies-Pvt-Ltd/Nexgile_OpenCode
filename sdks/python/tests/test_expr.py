from __future__ import annotations

import copy
import json
import pickle
from collections.abc import Callable
from datetime import UTC, date, datetime, time, timedelta, timezone
from decimal import Decimal
from enum import Enum
from pathlib import Path
from typing import Any

import pytest

from expression_cases import NOT_IN_PYTHON, OTHERWISE, WRITTEN
from nexgile_adk import expr
from nexgile_adk.expr import (
    Expr,
    Reference,
    WrongExpression,
    all_of,
    any_of,
    contains,
    decimal,
    is_missing,
    literal,
    matches,
    none_of,
    one_of,
)

LIST = Path(__file__).parents[3] / "packages/agent-spec/src/expr/__tests__/cases.json"
input = Reference("input")


@pytest.mark.parametrize(("text", "written"), WRITTEN, ids=[text for text, _ in WRITTEN])
def test_gives_the_same_text_as_the_shared_list(text: str, written: Expr) -> None:
    assert str(literal(written)) == text


def test_every_case_of_the_shared_list_is_here() -> None:
    # a new case over there has to find its place in expression_cases.py
    theirs = {case["text"] for case in json.loads(LIST.read_text("utf-8"))["cases"]}
    ours = [text for text, _ in WRITTEN] + [text for text, _ in OTHERWISE] + [text for texts in NOT_IN_PYTHON.values() for text in texts]
    assert (set(ours), len(ours)) == (theirs, len(theirs))


# for what the type check refuses before
anything: Any = input


def text_of(make: Callable[[], Any]) -> str:
    """The text of an expression, or what the kit says about it."""
    try:
        return str(make())
    except WrongExpression as error:
        return f"refused: {error}"


@pytest.mark.parametrize(
    "make",
    [
        lambda: bool(anything.amount > 500),
        lambda: 1 if anything.amount > 500 else 2,
        lambda: anything.amount > 500 and anything.country == "DE",
        lambda: anything.amount > 500 or anything.country == "DE",
        lambda: not anything.flag,
        lambda: 1 < anything.amount < 5,
        lambda: anything.country in ("DE", "AT"),
        lambda: anything.country in ["DE", "AT"],
        lambda: (anything.amount > 5) & (anything.amount < 9),
        lambda: (anything.amount > 5) | (anything.amount < 9),
        lambda: True & (anything.amount < 9),
        lambda: ~anything.flag,
        lambda: max(anything.a, anything.b),
        lambda: sorted([anything.a, anything.b]),
        lambda: any([anything.a, anything.b]),
    ],
)
def test_what_python_would_decide_at_once_names_the_words_for_it(make: Callable[[], Any]) -> None:
    said = text_of(make)
    assert said.startswith("refused: An expression has no value while Python runs")
    assert all(word in said for word in ("all_of(a, b)", "any_of(a, b)", "none_of(a)"))


@pytest.mark.parametrize(
    ("make", "says"),
    [
        (lambda: "DE" in anything.tags, "Write contains(the_list, value)"),
        (lambda: list(anything.lines), 'Go through it with a step "each"'),
        (lambda: len(anything.name), "Write length(value) in place of len(value)"),
        (lambda: anything.lines[0], 'Go through it with a step "each"'),
        (lambda: anything.rate % 2, "There is no rest of a division"),
        (lambda: 2**anything.rate, "There is no rest of a division"),
        (lambda: anything.amount // 2, "There is no rest of a division"),
        (lambda: anything.amount > 0.1, 'Write Decimal("0.1"), with the number in quotes'),
        (lambda: 1.5 * anything.amount, 'Write Decimal("1.5")'),
        (lambda: decimal(5000.00), "A float loses digits"),  # type: ignore[arg-type]
        (lambda: anything.amount == Decimal("NaN"), "NaN is no number"),
        (lambda: anything.limit == None, "Ask is_missing(value)"),  # noqa: E711
        (lambda: anything.tags == {"DE", "AT"}, "A set has no order"),
        (lambda: anything.tags == ["DE"], "A list cannot stand in an expression"),
        (lambda: anything.at > datetime(2027, 1, 1), "has no time zone"),
        (lambda: anything.at > datetime(2027, 1, 1, tzinfo=timezone(timedelta(seconds=30))), "The time zone of this moment has seconds"),
        (lambda: anything.at > time(9), "A time of day cannot be compared"),
        (lambda: anything.at > datetime.now, '"now" is a function of Python'),
        (lambda: anything.x == object(), "A value of the type object"),
        (lambda: anything.name == f"{anything.other}", "Compare with the reference itself"),
        (lambda: matches(anything.x, "a${2}"), "A reference inside quotes"),
        (lambda: matches(anything.x, anything.y), "A pattern is written in the package"),
        (lambda: all_of(), "Give at least one condition"),
        (lambda: any_of(anything.a, 1), "1 is neither true nor false"),  # type: ignore[arg-type]
        (lambda: is_missing(anything.a + 1), "Only a reference can be missing"),
        (lambda: one_of(anything.a), "Name the values too"),
        (lambda: anything["a.b"], '"a.b" is not the name of a field'),
        (lambda: anything[""], '"" is not the name of a field'),
        (lambda: anything["x" * 101], "at most 100"),
        (lambda: f"{anything.a + 1}", "Nothing is calculated inside a text"),
        (lambda: f"{anything.a:.2f}", '":.2f" has no meaning here'),
        (lambda: setattr(anything, "a", 1), "cannot be changed"),
    ],
)
def test_what_is_no_expression_is_refused_with_what_to_write(make: Callable[[], Any], says: str) -> None:
    said = text_of(make)
    assert said.startswith("refused: ")
    assert says in said


class Country(str, Enum):  # noqa: UP042
    DE = "DE"


@pytest.mark.parametrize(
    ("made", "text"),
    [
        # brackets only where the meaning needs them, or the language asks for them
        (all_of(input.a, input.b, all_of(input.c, True)), "${input.a} and ${input.b} and ${input.c} and true"),
        (all_of(any_of(input.a, input.b), input.c), "(${input.a} or ${input.b}) and ${input.c}"),
        (any_of(all_of(input.a, input.b), input.c), "(${input.a} and ${input.b}) or ${input.c}"),
        (all_of(any_of(input.a), input.b), "${input.a} and ${input.b}"),
        (none_of(input.a, input.b == 1), "not (${input.a} or ${input.b} == 1)"),
        (none_of(all_of(input.a, input.b)), "not (${input.a} and ${input.b})"),
        (none_of(input.a) == False, "(not ${input.a}) == false"),  # noqa: E712
        ((input.a == input.b) == input.c, "(${input.a} == ${input.b}) == ${input.c}"),
        # the sides stay where they are
        (input.a * 2 > input.b, "${input.a} * 2 > ${input.b}"),
        (input.a * 2 != input.b, "${input.a} * 2 != ${input.b}"),
        (input.a - (input.b - 1), "${input.a} - (${input.b} - 1)"),
        (1 - (input.a + 1) * 2, "1 - (${input.a} + 1) * 2"),
        (2 / (input.a / 3), "2 / (${input.a} / 3)"),
        (-(-input.a), "-(-${input.a})"),  # noqa: B002
        (-(input.a * 2), "-(${input.a} * 2)"),
        (input.a - -5, "${input.a} - -5"),
        (+input.a, "${input.a}"),
        (round(input.a), "round(${input.a})"),
        # Python asks the right side when the left one is a value of its own, and turns the sign
        (500 < input.amount, "${input.amount} > 500"),  # noqa: SIM300
        (10 - input.a, "10 - ${input.a}"),
        # values of Python
        (input.a == Decimal("1E+3"), "${input.a} == 1000"),
        (input.a == Decimal("-0.10"), "${input.a} == -0.10"),
        (input.a == 10**30, "${input.a} == 1" + "0" * 30),
        (input.a == Country.DE, '${input.a} == "DE"'),
        (input.a == date(2027, 3, 31), "${input.a} == 2027-03-31"),
        (input.a == datetime(2027, 3, 31, 9, tzinfo=UTC), "${input.a} == 2027-03-31T09:00:00Z"),
        (input.a == datetime(2027, 3, 31, 9, tzinfo=timezone(timedelta(hours=-5))), "${input.a} == 2027-03-31T09:00:00-05:00"),
        (input.a == 'a "quote"\\\n\t\r', r'${input.a} == "a \"quote\"\\\n\t\r"'),
        (input.a == "Größe ✓ سعر", '${input.a} == "Größe ✓ سعر"'),
        # names
        (input["unit-price"].Größe["if"]["_x"], "${input.unit-price.Größe.if._x}"),
        (input["Gro\u0308ße"], "${input.Größe}"),
        # patterns: what a person writes is what stands there, and one backslash more only where the language needs it
        (matches(input.a, r"^\d+\.\w$"), r'matches(${input.a}, "^\d+\.\w$")'),
        (matches(input.a, r'\\ \n \" "'), r'matches(${input.a}, "\\\\ \\n \\\" \"")'),
        (contains(input.a, r"\d"), r'contains(${input.a}, "\\d")'),
    ],
)
def test_the_text(made: Expr, text: str) -> None:
    assert str(made) == text


def test_references() -> None:
    step = expr.StepReference("read-letter")
    assert str(step.output.amount) == "${steps.read-letter.output.amount}"
    assert [str(value) for value in (expr.RunReference().id, expr.RunReference().case_id, expr.RunReference().started_at)] == [
        "${run.id}",
        "${run.caseId}",
        "${run.startedAt}",
    ]
    person = expr.RunReference().person
    assert [str(value) for value in (person.id, person.name, person.email)] == [
        "${run.person.id}",
        "${run.person.name}",
        "${run.person.email}",
    ]
    assert (
        f"Refund of {step.output.amount} for {input.invoiceId}." == "Refund of ${steps.read-letter.output.amount} for ${input.invoiceId}."
    )


def test_the_tools_of_python_can_look_at_one() -> None:
    assert repr(input.amount > 5) == "<Expr ${input.amount} > 5>"
    assert not hasattr(input, "_repr_html_")
    with pytest.raises(TypeError, match="unhashable"):
        {input.a}  # noqa: B018
    for same in (copy.deepcopy(input.a.b), pickle.loads(pickle.dumps(input.a.b))):
        assert str(same.c) == "${input.a.b.c}"
