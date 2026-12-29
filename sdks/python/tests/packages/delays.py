"""packages/agent-spec/fixtures/v1/delays in Python: decision tables in which several rows may fit."""

from __future__ import annotations

from collections.abc import Mapping

from nexgile_adk import Steps, Value, agent_package, data, decide, role, rule, source, start, testing, workflow
from nexgile_adk.expr import join, length, pick

LEAD = role("dispatch-lead")
SINCE = "2028-01-01"
DAYS_LATE = data.integer(title="Days late", minimum=0)
ORDERS = data.integer(title="Orders that wait", minimum=0)
KEY_ACCOUNT = data.boolean(title="Key account")
DELAY = {"days_late": DAYS_LATE, "orders": ORDERS, "key_account": KEY_ACCOUNT}

points = rule(
    "delay-points",
    title="How bad the delay is",
    description="Each thing that makes a delay worse gives points. All of them count together.",
    input=DELAY,
    output={"points": data.integer(title="Points")},
    decided=decide.table(
        [
            decide.row("late", when={"days_late": decide.range_of(at_least=3)}, then={"points": 10}),
            decide.row(
                "very-late",
                when={"days_late": decide.range_of(at_least=10)},
                then={"points": 30},
                note="With the points of the row above, 40.",
            ),
            decide.row("many-orders", when={"orders": decide.range_of(at_least=5)}, then={"points": 20}),
            decide.row("key-account", when={"key_account": True}, then={"points": 25}),
        ],
        fits="sum",
    ),
    state="approved",
    source=source("document", "delays.xlsx", place="sheet 1"),
    owner=LEAD,
    valid_from=SINCE,
)
level = rule(
    "delay-level",
    title="How fast somebody has to look at it",
    input={"points": data.integer(title="Points", minimum=0), "key_account": KEY_ACCOUNT},
    output={"level": data.choice("later", "today", "now", title="Level")},
    decided=decide.table(
        [
            decide.row("many-points", when={"points": decide.range_of(at_least=60)}, then={"level": "now"}),
            decide.row("key-account", when={"key_account": True}, then={"level": "today"}),
            decide.row("some-points", when={"points": decide.range_of(at_least=20)}, then={"level": "today"}),
            decide.row("everything-else", when={}, then={"level": "later"}),
        ],
        fits="priority",
        order={"level": ["now", "today", "later"]},
    ),
    state="approved",
    source=source("document", "delays.xlsx", place="sheet 2"),
    owner=LEAD,
    valid_from=SINCE,
)
reasons = rule(
    "delay-reasons",
    title="Why it matters, the most important reason first",
    input=DELAY,
    output={
        "reasons": data.list(
            data.object({"weight": data.choice("high", "middle", "low", title="Weight"), "reason": data.text(title="Reason")}),
            title="Reasons",
        )
    },
    decided=decide.table(
        [
            decide.row(
                "many-orders",
                when={"orders": decide.range_of(at_least=5)},
                then=lambda c: {"weight": "middle", "reason": f"{c.input.orders} orders wait for it."},
            ),
            decide.row("late", when={"days_late": decide.range_of(at_least=1, less=10)}, then={"weight": "low", "reason": "It is late."}),
            decide.row(
                "very-late",
                when={"days_late": decide.range_of(at_least=10)},
                then={"weight": "high", "reason": "It is ten days late or more."},
            ),
            decide.row("key-account", when={"key_account": True}, then={"weight": "high", "reason": "The customer is a key account."}),
        ],
        fits="list_by_priority",
        order={"weight": ["high", "middle", "low"]},
    ),
    state="approved",
    source=source("document", "delays.xlsx", place="sheet 3"),
    owner=LEAD,
    valid_from=SINCE,
)
people = rule(
    "delay-people",
    title="Who hears of a delay",
    input=DELAY,
    output={"people": data.list(data.text(), title="People")},
    decided=decide.table(
        [
            decide.row("dispatch", when={}, then={"people": "The dispatch"}),
            decide.row("sales", when={"key_account": True}, then={"people": "The sales person of the customer"}),
            decide.row("planning", when={"orders": decide.range_of(at_least=5)}, then={"people": "The planning"}),
        ],
        fits="list_by_row",
    ),
    version=2,
    state="approved",
    source=source("document", "delays.xlsx", place="sheet 4"),
    owner=LEAD,
    valid_from=SINCE,
)
credit = rule(
    "delay-credit",
    title="How much the customer gets back",
    input=DELAY,
    output={"credit": data.decimal(currency_field="currency", title="Credit"), "currency": data.text(title="Currency")},
    decided=decide.table(
        [
            decide.row("late", when={"days_late": decide.range_of(at_least=3)}, then={"credit": "20.00", "currency": "EUR"}),
            decide.row("very-late", when={"days_late": decide.range_of(at_least=10)}, then={"credit": "50.00", "currency": "EUR"}),
            decide.row(
                "key-account",
                when={"days_late": decide.range_of(at_least=3), "key_account": True},
                then={"credit": "75.00", "currency": "EUR"},
            ),
        ],
        fits="largest",
        otherwise={"credit": "0.00", "currency": "EUR"},
    ),
    state="approved",
    source=source("document", "delays.xlsx", place="sheet 5"),
    owner=LEAD,
    valid_from=SINCE,
)
signs = rule(
    "delay-signs",
    title="How many signs of a serious delay there are",
    input=DELAY,
    output={"signs": data.integer(title="Signs", minimum=0)},
    decided=decide.table(
        [
            decide.row("very-late", when={"days_late": decide.range_of(at_least=10)}, then={}),
            decide.row("many-orders", when={"orders": decide.range_of(at_least=5)}, then={}),
            decide.row("key-account", when={"key_account": True}, then={}),
        ],
        fits="count",
    ),
    state="approved",
    source=source("document", "delays.xlsx", place="sheet 6"),
    owner=LEAD,
    valid_from=SINCE,
)


@workflow(
    "late-delivery",
    title="A delivery is late",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.delivery,
    case_keep="90d",
    triggers=[start.manual("by-hand")],
    input={"delivery": data.text(title="Number of the delivery", min=1, max=40), **DELAY},
    deadline="1d",
)
def late_delivery(w: Steps) -> Mapping[str, Value]:
    given: dict[str, Value] = {"days_late": w.input.days_late, "orders": w.input.orders, "key_account": w.input.key_account}
    how_bad = w.rule("points", points, given, title="How bad is it?")
    how_fast = w.rule(
        "level", level, {"points": how_bad.output.points, "key_account": w.input.key_account}, title="How fast does somebody look at it?"
    )
    why = w.rule("reasons", reasons, given, title="Why does it matter?")
    who = w.rule("people", people, given, title="Who hears of it?")
    back = w.rule("credit", credit, given, title="How much does the customer get back?")
    count = w.rule("signs", signs, given, title="How many signs are there?")
    return {
        "points": how_bad.output.points,
        "level": how_fast.output.level,
        "reasons": why.output.reasons,
        "people": who.output.people,
        "credit": back.output.credit,
        "currency": back.output.currency,
        "signs": count.output.signs,
    }


package = agent_package(
    "delays",
    version="1.0.0",
    title="What to do about a late delivery",
    description="A delivery is late. Tables say how bad that is, who hears of it, why, and how much the customer gets back.",
    owner=LEAD,
    parts=[
        late_delivery,
        testing.package_test(
            "late-key-account",
            late_delivery,
            title="Twelve days late, six orders wait, and it is a key account",
            input={"delivery": "D-1001", "days_late": 12, "orders": 6, "key_account": True},
            expect=testing.expect(
                state="done",
                output=[
                    lambda c: c.output.points == 85,
                    lambda c: c.output.level == "now",
                    lambda c: length(c.output.people) == 3,
                    '${output.currency} == "EUR" and decimal(${output.credit}) == 75.00',
                    lambda c: join(pick(c.output.reasons, "weight"), " ") == "high high middle",
                    lambda c: c.output.signs == 3,
                ],
            ),
        ),
        testing.package_test(
            "one-day",
            late_delivery,
            title="One day late, and nobody else waits",
            input={"delivery": "D-1002", "days_late": 1, "orders": 0, "key_account": False},
            expect=testing.expect(
                state="done",
                output=[
                    lambda c: c.output.points == 0,
                    lambda c: c.output.level == "later",
                    lambda c: join(pick(c.output.reasons, "reason"), " ") == "It is late.",
                    '${output.currency} == "EUR" and decimal(${output.credit}) == 0.00',
                    lambda c: c.output.signs == 0,
                ],
            ),
        ),
        testing.package_test(
            "points-of-a-key-account",
            points,
            title="All four rows fit, and their points are added up",
            input={"days_late": 12, "orders": 6, "key_account": True},
            expect=testing.expect(output=[lambda c: c.output.points == 85]),
        ),
    ],
)
