"""packages/agent-spec/fixtures/v1/open-invoices in Python: an agent that reads a long list, and answers with one."""

from __future__ import annotations

from nexgile_adk import (
    Steps,
    Value,
    agent,
    agent_package,
    call,
    connection,
    data,
    decide,
    model,
    money,
    policy,
    read,
    role,
    rule,
    short_lists,
    source,
    start,
    testing,
    workflow,
)
from nexgile_adk.expr import join, pick, to_short_table

HEAD, SINCE = role("finance-head"), "2026-01-01"

ledgerly = connection("ledgerly", "http", title="Ledgerly, the finance system", access="itself")
main = model("main", description="Reads long lists of invoices.")

list_invoices = read(
    "list-invoices",
    title="Read the open invoices",
    connection=ledgerly,
    call=call.http("GET", "/invoices", query={"status": "open"}),
    input={},
    output=data.list(
        data.object({"invoiceId": data.text(), "supplier": data.text(), "due": data.date(), "total": data.decimal("EUR")}),
        max=500,
    ),
    state="approved",
    source=source("service", "ledgerly", place="GET /invoices"),
    owner=HEAD,
    valid_from=SINCE,
)
early_days = rule(
    "early-days",
    title="How early an invoice is paid",
    description="Some suppliers give a discount for an early payment.",
    input={"supplier": data.text()},
    output={"days": data.integer()},
    decided=decide.table(
        [
            decide.row("lamps", when={"supplier": "Lamps and more"}, then={"days": 10}),
            decide.row("paper", when={"supplier": "Paper, pens and ink"}, then={"days": 5}),
        ],
        fits="one",
        otherwise={"days": 0},
    ),
    state="approved",
    source=source("document", "suppliers.pdf", place="page 3"),
    owner=HEAD,
    valid_from=SINCE,
)

payment_planner = agent(
    "payment-planner",
    title="Says which invoices are paid today",
    role="You work in the finance team of a shop. You prepare the payments of a day, and you never pay anything.",
    instructions="""\
Find out which open invoices are paid today.

1. Read all open invoices with read:list-invoices.
2. Take those that are due today or were due before.
3. Take those too that are due within the days of the rule for their supplier, because an early payment has a discount.

Say of each one that you take why, in a few words.
""",
    model=main,
    mode="read",
    tools=[list_invoices],
    knows=[early_days],
    # the names of the fields stand once in a long list, and in the answer
    lists=short_lists("itself", input="json", tools="itself", knowledge="json", answer="table"),
    input={"day": data.date()},
    output={
        "payments": data.list(
            data.object({"invoiceId": data.text(), "total": data.decimal("EUR"), "why": data.text(max=100)}),
            max=200,
        )
    },
    budget=money("0.50", "EUR"),
    max_model_calls=6,
)

rights = policy(
    "invoices",
    """\
// The agent may look at the open invoices, and nobody may change one here.
permit (
  principal == Agent::"payment-planner",
  action == Action::"list-invoices",
  resource
);
""",
)


@workflow(
    "payments-of-today",
    title="The payments of today",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.day,
    case_keep="30d",
    triggers=[start.manual("by-hand")],
    input={"day": data.date()},
    deadline="1d",
)
def payments_of_today(w: Steps) -> dict[str, Value]:
    plan = w.agent("plan", payment_planner, {"day": w.input.day}, title="Which invoices are paid today")
    # another program reads the same list in the short form
    bank = w.data("list", {"table": to_short_table(plan.output.payments)}, title="The list for the bank program")
    return {"payments": plan.output.payments, "table": bank.output.table}


SUPPLIERS = ["Lamps and more", "Paper, pens and ink", "North Freight"]
DUE = ["01", "04", "07", "10", "13", "16", "19", "22", "25", "01", "04", "07"]


def invoice(at: int) -> dict[str, Value]:
    return {
        "invoiceId": f"2026-{4401 + at}",
        "supplier": SUPPLIERS[at % 3],
        "due": f"2027-03-{DUE[at]}",
        "total": f"{(at + 1) * 12.5:.2f}",
        "status": "open",
    }


package = agent_package(
    "open-invoices",
    version="1.0.0",
    title="Decide which invoices are paid today",
    description="An agent looks at all open invoices, and says which of them are paid today, and why.",
    owner=HEAD,
    parts=[
        payments_of_today,
        rights,
        testing.package_test(
            "two-weeks-in-march",
            payments_of_today,
            title="What is due and what has a discount is paid",
            start={"ledgerly": {"invoices": [invoice(at) for at in range(12)]}},
            input={"day": "2027-03-04"},
            expect=testing.expect(
                output=[
                    # four are due, and 2026-4404 has a discount until ten days before it is due
                    lambda c: join(pick(c.output.payments, "invoiceId"), " ") == "2026-4401 2026-4402 2026-4404 2026-4410 2026-4411",
                    'not is_missing(${output.table}) and starts_with(${output.table}, "[5]{invoiceId,total,why}:")',
                ]
            ),
        ),
    ],
)
