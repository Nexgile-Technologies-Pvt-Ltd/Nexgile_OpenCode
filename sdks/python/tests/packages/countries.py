"""packages/agent-spec/fixtures/v1/countries in Python: decision tables with variants for a region and for the plan of a customer."""

from __future__ import annotations

from collections.abc import Mapping

from nexgile_adk import Steps, Value, agent_package, approved, data, decide, person, role, rule, source, start, testing, workflow
from nexgile_adk.expr import all_of, is_missing, none_of

HEAD = role("finance-head")
SINCE = "2028-01-01"
AMOUNT = data.decimal("EUR", title="Amount")
REASON = data.choice("broken", "too late", "changed mind", title="Reason")
PLAN = data.choice("basic", "gold", "platinum", title="Plan")

by_country = rule(
    "refund-by-country",
    title="Which refund needs a person?",
    input={
        "amount": AMOUNT,
        "reason": REASON,
        "customer": data.object({"region": data.text(max=2, title="Region", optional=True)}, title="Customer", optional=True),
    },
    output={"decision": data.choice("pay", "ask", "refuse", title="Decision"), "who": data.text(title="Who is asked", optional=True)},
    decided=decide.table(
        [
            decide.row("small", when={"amount": decide.range_of(at_most="500.00"), "reason": "broken"}, then={"decision": "pay"}),
            decide.row(
                "medium",
                when={"amount": decide.range_of(more="500.00", at_most="2000.00"), "reason": "broken"},
                then={"decision": "ask", "who": "head of finance"},
            ),
            decide.row(
                "large",
                when={"amount": decide.range_of(more="2000.00"), "reason": "broken"},
                then={"decision": "ask", "who": "the board"},
                note="More than one month of the budget.",
            ),
            decide.row("other-reasons", when={"reason": ["too late", "changed mind"]}, then={"decision": "refuse"}),
        ],
        variants=decide.variants(
            "customer.region",
            [
                decide.variant(
                    "austria",
                    values=["AT"],
                    note="The team of Austria is small, so it looks at more of them.",
                    cells={
                        "small": decide.changed(
                            when={"amount": decide.range_of(at_most="300.00")},
                            basis=decide.was(when={"amount": decide.range_of(at_most="500.00")}),
                        ),
                        "medium": decide.changed(
                            when={"amount": decide.range_of(more="300.00", at_most="2000.00")},
                            then={"who": "head of Austria"},
                            note="Austria asks its own people.",
                            basis=decide.was(
                                when={"amount": decide.range_of(more="500.00", at_most="2000.00")}, then={"who": "head of finance"}
                            ),
                        ),
                    },
                    owner=role("austria-head"),
                    source=source("document", "refunds-austria.xlsx", place="sheet 1"),
                    state="approved",
                    approved=approved(
                        person("anna@acme.test"), "2028-02-29T09:00:00Z",
                        "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", tested=False,
                    ),
                ),
                decide.variant(
                    "switzerland",
                    title="Switzerland and Liechtenstein",
                    values=["CH", "LI"],
                    without=["other-reasons"],
                    rows=[
                        decide.row(
                            "late-small",
                            when={"amount": decide.range_of(at_most="50.00"), "reason": "too late"},
                            then={"decision": "pay"},
                            note="Cheaper than a letter.",
                            before="large",
                        ),
                        decide.row(
                            "late-large", when={"amount": decide.range_of(more="50.00"), "reason": "too late"}, then={"decision": "refuse"}
                        ),
                        decide.row("changed-mind", when={"reason": "changed mind"}, then={"decision": "refuse"}),
                    ],
                    state="approved",
                ),
                decide.variant(
                    "france",
                    values=["FR"],
                    without=["other-reasons"],
                    otherwise=decide.changed(then={"decision": "ask", "who": "head of France"}),
                    state="approved",
                ),
            ],
        ),
    ),
    state="approved",
    source=source("document", "refunds.xlsx", place="sheet 1"),
    owner=HEAD,
    valid_from=SINCE,
)  # fmt: skip
days = rule(
    "days-to-answer",
    title="How fast does the customer get an answer?",
    input={"plan": PLAN, "amount": AMOUNT},
    output={"days": data.integer(title="Days")},
    decided=decide.table(
        [decide.row("large", when={"amount": decide.range_of(more="2000.00")}, then={"days": 5})],
        otherwise={"days": 3},
        # a plan that nobody wrote down here is a mistake, and no reason for the usual time
        variants=decide.variants(
            "plan",
            [
                decide.variant("basic", values=["basic"], state="approved"),
                decide.variant(
                    "gold",
                    values=["gold"],
                    cells={"large": decide.changed(then={"days": 2}, basis=decide.was(then={"days": 5}))},
                    otherwise=decide.changed(then={"days": 1}, basis=decide.was(then={"days": 3})),
                    state="approved",
                ),
            ],
            when_none="refuse",
        ),
    ),
    state="approved",
    source=source("document", "refunds.xlsx", place="sheet 2"),
    owner=HEAD,
    valid_from=SINCE,
)


@workflow(
    "refund-request",
    title="A customer wants money back",
    time_zone="Europe/Vienna",
    case_key=lambda c: c.input.order,
    case_keep="90d",
    triggers=[start.manual("by-hand")],
    input={
        "order": data.text(min=1, max=40, title="Number of the order"),
        "amount": AMOUNT,
        "reason": REASON,
        "region": data.text(max=2, title="Region"),
        "plan": PLAN,
    },
    deadline="1d",
)
def request(w: Steps) -> Mapping[str, Value]:
    who = w.rule(
        "person",
        by_country,
        {"amount": w.input.amount, "reason": w.input.reason, "customer": {"region": w.input.region}},
        title="Does a person decide?",
    )
    fast = w.rule("days", days, {"plan": w.input.plan, "amount": w.input.amount}, title="How fast do we answer?")
    return {"decision": who.output.decision, "days": fast.output.days}


package = agent_package(
    "countries",
    version="1.0.0",
    title="Refunds in several countries",
    description="One table says which refund needs a person. Austria, Switzerland and France differ from it in a few cells and rows.",
    owner=HEAD,
    parts=[
        request,
        testing.package_test(
            "from-austria",
            request,
            title="A customer in Austria with the plan gold",
            input={"order": "O-2001", "amount": "450.00", "reason": "broken", "region": "at", "plan": "gold"},
            expect=testing.expect(state="done", output=[lambda c: c.output.decision == "ask", lambda c: c.output.days == 1]),
        ),
        testing.package_test(
            "a-plan-without-a-variant",
            request,
            title="Nobody said how fast the plan platinum is",
            input={"order": "O-2002", "amount": "450.00", "reason": "broken", "region": "US", "plan": "platinum"},
            expect=testing.expect(state="failed"),
        ),
        testing.package_test(
            "four-hundred-everywhere",
            by_country,
            title="400 euros for something broken, in every country",
            input={"amount": "400.00", "reason": "broken"},
            variants=testing.in_variants(
                "all",
                but={
                    "austria": testing.in_variant(
                        output=[
                            lambda c: c.output.decision == "ask",
                            lambda c: all_of(none_of(is_missing(c.output.who)), c.output.who == "head of Austria"),
                        ]
                    )
                },
            ),
            expect=testing.expect(output=[lambda c: c.output.decision == "pay"]),
        ),
        testing.package_test(
            "late-in-two-countries",
            by_country,
            title="A small amount, too late",
            input={"amount": "40.00", "reason": "too late"},
            variants=testing.in_variants(
                ["basis", "switzerland"], but={"switzerland": testing.in_variant(output=[lambda c: c.output.decision == "pay"])}
            ),
            expect=testing.expect(output=[lambda c: c.output.decision == "refuse"]),
        ),
        testing.package_test(
            "fast-for-gold",
            days,
            title="A small amount, for a plan that has a variant and for one that has none",
            input={"plan": "basic", "amount": "100.00"},
            variants=testing.in_variants(
                ["basic", "gold", "basis"],
                # nobody wrote down what holds for the other plans
                but={"gold": testing.in_variant(output=[lambda c: c.output.days == 1]), "basis": testing.in_variant(state="failed")},
            ),
            expect=testing.expect(output=[lambda c: c.output.days == 3]),
        ),
    ],
)
