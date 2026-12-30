"""packages/agent-spec/fixtures/v1/turnover in Python: an agent that puts a chart beside the chat."""

from __future__ import annotations

from pathlib import Path

from nexgile_adk import (
    agent,
    agent_package,
    business_object,
    call,
    chat,
    connection,
    data,
    model,
    money,
    policy,
    read,
    role,
    source,
    testing,
)

FOLDER = Path("../../../../packages/agent-spec/fixtures/v1/turnover")
HEAD, EMPLOYEE = role("finance-head"), role("employee")
SINCE = "2026-01-01"
LEDGERLY = source("service", "ledgerly", place="GET /turnover")

ledgerly = connection("ledgerly", "http", title="Ledgerly, the finance system", access="itself")

sold = business_object(
    "turnover",
    title="Turnover",
    description="What was sold of one product in one month, before taxes.",
    key=["month", "product"],
    fields={"month": data.text(title="Month"), "product": data.text(title="Product"), "amount": data.decimal(currency="EUR")},
    state="approved",
    source=LEDGERLY,
    owner=HEAD,
    valid_from=SINCE,
)

list_turnover = read(
    "list-turnover",
    title="List the turnover",
    object=sold,
    connection=ledgerly,
    call=call.http("GET", "/turnover", query=lambda c: {"from": c.input.first, "to": c.input.last}),
    input={"first": data.text(title="The first month", min=7, max=7), "last": data.text(title="The last month", min=7, max=7)},
    output=data.list(data.object({"month": data.text(), "product": data.text(), "amount": data.decimal(currency="EUR")}), max=5000),
    state="approved",
    source=LEDGERLY,
    owner=HEAD,
    valid_from=SINCE,
)

turnover = agent(
    "turnover",
    title="Turnover",
    description="Shows what the shop has sold, by month and by product.",
    role="You work in the finance team of a shop. You are friendly and exact.",
    instructions="""\
Answer questions about the turnover. Look it up with read:list-turnover before you answer, for the whole time that is
asked for.

When numbers for several months or products are asked for, show them beside the chat: a chart for how something
develops, a table for looking things up, a document for a report. Say in one or two sentences what is to be seen.
""",
    model=model("main", description="Talks with people, and says what is to be shown."),
    mode="read",
    tools=[list_turnover],
    knows=[sold],
    output={"answer": data.text(max=5000)},
    chat=chat(
        open_to=[EMPLOYEE],
        time_zone="Europe/Berlin",
        keep="30d",
        max_turns=100,
        budget=money("2.00", "EUR"),
        examples=["Make me a chart of the turnover by month."],
        sheets=["page", "chart", "table", "document", "diagram", "picture", "code"],
    ),
    budget=money("0.40", "EUR"),
    max_model_calls=12,
)

by_month = testing.package_test(
    "a-chart-by-month",
    turnover,
    title="A chart by month, and one more month",
    person=testing.person("mia", roles=[EMPLOYEE]),
    start={
        "ledgerly": {
            "turnover": [
                {"month": "2026-01", "product": "Lamps", "amount": "42100.00"},
                {"month": "2026-02", "product": "Lamps", "amount": "48300.00"},
                {"month": "2026-01", "product": "Bulbs", "amount": "31050.00"},
                {"month": "2026-02", "product": "Bulbs", "amount": "33200.00"},
            ]
        }
    },
    talk=["Make me a chart of the turnover from January to February 2026, by product.", "Make the bars of the lamps blue."],
    expect=testing.expect(state="done", judge=["Does the agent say that a chart stands beside the chat?"]),
)

package = agent_package(
    "turnover",
    version="1.0.0",
    title="Turnover beside the chat",
    description="Shows the turnover of a shop as a chart, a table or a report beside the chat. The numbers come out of the finance system, "
    "and no model writes one down.",
    owner=HEAD,
    parts=[turnover, by_month, policy("turnover", FOLDER / "policies/turnover.cedar")],
)
