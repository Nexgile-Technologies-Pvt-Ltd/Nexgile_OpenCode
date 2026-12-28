"""What the type check finds before anything runs: twenty mistakes, each with the sentence that mypy says about it."""

from __future__ import annotations

import re
from pathlib import Path

from mypy import api

BEFORE = """
from collections.abc import Mapping
from decimal import Decimal
from nexgile_adk import *
from nexgile_adk.expr import decimal, matches
lead, head = role("lead"), role("head")
shop = connection("shop", "http", access="itself")
main = model("main")
order = business_object("order", key=["id"], fields={"id": data.text()}, source=source("person", "Mia"), owner=lead, valid_from="2027-01-01")
get = read("get", connection=shop, call=call.http("GET", "/o"), input={}, output={}, source=source("person", "Mia"), owner=lead, valid_from="2027-01-01")
"""

ACTION = """action(
    "book", object=order, connection=shop, call=call.http("POST", "/refunds"), input={"amount": data.decimal("EUR")}, effect="final",
    key=lambda c: [c.run.case_id], key_sent_as="none", check=check(get, lambda c: c.output.status == "booked"),
    limit=limit.sum("amount", money("5000.00", "EUR"), per="day", for_="agent"),
    approval=approval.needed(when=lambda c: decimal(c.input.amount) > 500, by=lead, deadline="48h", stand_in=head),
    source=source("person", "Mia"), owner=lead, valid_from="2027-01-01",
)"""


def without(words: str) -> str:
    assert words in ACTION
    return ACTION.replace(words, "")


def but(words: str, others: str) -> str:
    assert words in ACTION
    return ACTION.replace(words, others)


AGENT = 'agent("a", role="r", instructions="i", model=main, mode="read", output={{}}, budget=money("1", "EUR"), max_model_calls=1{})'
WRONG = [
    (without('limit=limit.sum("amount", money("5000.00", "EUR"), per="day", for_="agent"),'), 'Missing named argument "limit" for "action"'),
    (without('key=lambda c: [c.run.case_id], '), 'Missing named argument "key" for "action"'),
    (without('check=check(get, lambda c: c.output.status == "booked"),'), 'Missing named argument "check" for "action"'),
    (
        without('approval=approval.needed(when=lambda c: decimal(c.input.amount) > 500, by=lead, deadline="48h", stand_in=head),'),
        'Missing named argument "approval" for "action"',
    ),
    (without(', stand_in=head'), 'Missing named argument "stand_in" for "needed"'),
    (without('per="day", '), 'Missing named argument "per" for "sum"'),
    (without('for_="agent"'), 'Missing named argument "for_" for "sum"'),
    (without('source=source("person", "Mia"), '), 'Missing named argument "source" for "action"'),
    (but('per="day"', 'per="year"'), 'Argument "per" to "sum" has incompatible type "Literal[\'year\']"'),
    (but('money("5000.00", "EUR")', 'money(5000.00, "EUR")'), 'Argument 1 to "money" has incompatible type "float"; expected "str | int | Decimal"'),
    (but('money("5000.00", "EUR")', '"5000.00"'), 'Argument 2 to "sum" has incompatible type "str"; expected "Money"'),
    (but('call.http("POST"', 'call.http("GET"'), 'Argument "call" to "action" has incompatible type "ReadCall"; expected "ActionCall | AnyCall"'),
    (
        but('"/refunds")', '"/refunds", xml="<R/>", answer=call.as_csv(limit=5))'),
        'Argument "call" to "action" has incompatible type "ReadCall"; expected "ActionCall | AnyCall"',
    ),
    (but('"/refunds")', '"/refunds", soap="<R/>")'), 'No overload variant of "http" matches argument types "str", "str", "str"'),
    (but('by=lead', 'by="lead"'), 'Argument "by" to "needed" has incompatible type "str"; expected "Role"'),
    (but('c.output.status', 'c.result.status'), '"Found" has no attribute "result"'),
    (but('c.input.amount) > 500', 'c.input.amount) > 500.0'), 'Unsupported operand types for > ("Expr" and "float")'),
    (but('object=order', 'object=shop'), 'Argument "object" to "action" has incompatible type "Connection"; expected "BusinessObject | str"'),
    (AGENT.format(', tools=[main]'), 'List item 0 has incompatible type "Model"; expected "Read | Action | Rule | str"'),
    (AGENT.format(', max_tokens=5'), 'Unexpected keyword argument "max_tokens" for "agent"'),
    ('data.text(minimum=5)', 'Unexpected keyword argument "minimum" for "text"'),
    ('retry(3)', 'Missing positional argument "wait" in call to "retry"'),
    ('matches(get, "a")', 'Argument 1 to "matches" has incompatible type "Read"'),
    ('Steps().end("over", state="ended")', 'Argument "state" to "end" of "Steps" has incompatible type "Literal[\'ended\']"'),
    ('Steps().read("get", get, {"a": 0.5})', 'Dict entry 0 has incompatible type "str": "float"'),
    ('Steps().wait_for_event("paid", "invoice-paid", deadline="1d")', 'Missing named argument "key" for "wait_for_event" of "Steps"'),
    ('Steps().read("get", main)', 'Argument 2 to "read" of "Steps" has incompatible type "Model"; expected "Read | str"'),
]  # fmt: skip


def test_mistakes_that_the_type_check_finds(tmp_path: Path) -> None:
    code = BEFORE + f"right = {ACTION}\n"
    lines: list[range] = []
    for number, (wrong, _) in enumerate(WRONG):
        first = code.count("\n") + 1
        code += f"wrong_{number} = {wrong}\n"
        lines.append(range(first, code.count("\n") + 1))
    file = tmp_path / "wrong.py"
    file.write_text(code, encoding="utf-8")
    root = Path(__file__).parents[1]
    said, problems, _ = api.run(
        ["--config-file", str(root / "pyproject.toml"), "--no-incremental", "--disable-error-code=func-returns-value", str(file)]
    )
    assert problems == ""
    found: dict[int, list[str]] = {}
    for line, message in re.findall(r"wrong\.py:(\d+): error: (.*)", said):
        found.setdefault(int(line), []).append(message)
    for (_, expected), places in zip(WRONG, lines, strict=True):
        messages = [message for line in places for message in found.pop(line, [])]
        assert any(expected in message for message in messages), f"{expected}\n{messages}"
    # the right one, and everything before it
    assert found == {}
