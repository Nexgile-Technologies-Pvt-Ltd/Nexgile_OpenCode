"""packages/agent-spec/fixtures/v1/targets in Python: tables that came as files, an agent that answers out of them, and a test with its own rows."""

from __future__ import annotations

from pathlib import Path

from nexgile_adk import (
    agent,
    agent_package,
    all_rows,
    ask_tables,
    business_object,
    chat,
    connection,
    data,
    example,
    known,
    link,
    model,
    money,
    number,
    policy,
    questions,
    role,
    rows,
    source,
    table_file,
    testing,
)

FOLDER = Path("../../../../packages/agent-spec/fixtures/v1/targets")
GERMANY, FINANCE_LEAD, HEAD = role("sales-de"), role("finance-lead"), role("sales-head")
SINCE = "2026-01-01"
SHOW_AND_GROUP: list[data.ColumnRight] = ["show", "group"]
ADD_UP: list[data.ColumnRight] = ["show", "add_up"]
HEAD_SAYS = source("person", "sales-head")

our_files = connection("our-files", "tables", title="Tables from files", access="itself")

target = business_object(
    "target",
    title="Sales targets",
    description="What the management has agreed with each country for a quarter, in turnover without tax.",
    table=table_file("targets-2026", FOLDER / "tables/targets-2026.csv"),
    key=["country", "quarter"],
    fields={
        "country": data.field(
            data.text(title="Country"),
            column="Country",
            agents_may=["show", "group", "join"],
            examples=["DE", "AT", "CH"],
            value_words={"Germany": ["DE"], "Austria": ["AT"], "Switzerland": ["CH"]},
        ),
        "quarter": data.field(data.text(title="Quarter", description="Such as 2026-Q1."), column="Quarter", agents_may=SHOW_AND_GROUP),
        "amount": data.field(data.decimal("EUR", nullable=True, title="Target amount"), column="Target (EUR)", agents_may=ADD_UP),
        "new_customers": data.field(
            data.integer(nullable=True, title="New customers", description="How many new customers were agreed."),
            column="New customers",
            agents_may=ADD_UP,
        ),
        "agreed_on": data.field(data.date(title="Agreed on"), column="Agreed on", agents_may=SHOW_AND_GROUP),
        "is_final": data.field(
            data.boolean(title="Is final", description="The management has signed it."), column="Final", agents_may=SHOW_AND_GROUP
        ),
    },
    questions=questions(our_files, [rows(GERMANY, lambda c: c.row.country == "DE"), all_rows(FINANCE_LEAD)], also=["goals"]),
    state="approved",
    source=source("document", "Targets 2026.xlsx", place='sheet "Targets"'),
    owner=HEAD,
    valid_from=SINCE,
)

# a table can be named by its id too: then the file stands among the parts of the package
office = business_object(
    "office",
    title="Offices",
    description="The offices that look after a country.",
    table="offices",
    key=["country"],
    fields={
        "country": data.field(data.text(title="Country of the office"), column="country", agents_may=["show", "join"]),
        "city": data.field(data.text(title="City"), column="city", agents_may=SHOW_AND_GROUP),
        "people": data.field(data.integer(title="People", description="How many people work there."), column="people", agents_may=ADD_UP),
        "head": data.field(data.text(title="Head of the office"), column="head", personal=True, agents_may="never"),
    },
    questions=questions(our_files, [all_rows(GERMANY), all_rows(FINANCE_LEAD)]),
    state="approved",
    source=source("document", "offices.csv"),
    owner=HEAD,
    valid_from=SINCE,
)

agreed_target = number(
    "agreed-target",
    title="Agreed target",
    description="The turnover that has to be reached.",
    object=target,
    formula=lambda c: c.sum(c.row.amount),
    unit="EUR",
    day="agreed_on",
    known=known("2435000.50", from_="2025-12-01", to="2025-12-31"),
    state="approved",
    source=source("person", "The head of sales"),
    owner=HEAD,
    valid_from=SINCE,
)

target_office = link(
    "target-office",
    title="has to be reached by",
    from_=(target, ["country"]),
    to=(office, ["country"]),
    many="from",
    state="approved",
    source=HEAD_SAYS,
    owner=HEAD,
    valid_from=SINCE,
)

by_country = example(
    "target-by-country",
    title="Target by country",
    question="What is the target of each country for the first quarter?",
    query="SELECT country, agreed_target FROM target WHERE quarter = '2026-Q1' GROUP BY country ORDER BY country",
    state="approved",
    source=HEAD_SAYS,
    owner=HEAD,
    valid_from=SINCE,
)

ask_targets = ask_tables(
    "ask-targets",
    title="Ask about targets and offices",
    description="Works out figures of the sales targets, and lists targets and offices.",
    connection=our_files,
    about=[target, office],
    given_tables=True,
    limit=1000,
    state="approved",
    source=source("person", "sales-head", place="What agents are asked about"),
    owner=HEAD,
    valid_from=SINCE,
)

targets = agent(
    "targets",
    title="Sales targets",
    description="Answers questions about the sales targets and the offices that have to reach them.",
    role="You work for the sales team of a trading company. You answer with figures, and you never guess one.",
    instructions="""\
Answer questions about sales targets and offices. Every figure in your answer comes from read:ask-targets.
Begin with the answer in one sentence, with the figure, its unit and the time that it is about.
When the tables do not hold what is asked, say so in the language of the person, and what is missing.
""",
    model=model("main", description="Puts questions of people into queries, and says what came out."),
    mode="read",
    tools=[ask_targets],
    output={"answer": data.text(max=3000)},
    chat=chat(open_to=[GERMANY, FINANCE_LEAD], time_zone="Europe/Berlin", keep="90d", max_turns=50, budget=money("2.00", "EUR")),
    budget=money("0.30", "EUR"),
    max_model_calls=8,
    max_tool_calls=6,
)

of_each_country = testing.package_test(
    "target-of-each-country",
    targets,
    title="The target of each country, over the rows of the test",
    description="A question, and the rows that have to come back. The offices are those of the package.",
    person=testing.person("mia", roles=[FINANCE_LEAD]),
    start={
        "our-files": {
            "target": [
                {"country": "DE", "quarter": "2026-Q1", "amount": "100.50", "agreed_on": "2025-12-04"},
                {"country": "DE", "quarter": "2026-Q2", "amount": 200, "agreed_on": "2025-12-04"},
                {"country": "AT", "quarter": "2026-Q1", "amount": 50, "agreed_on": "2025-12-04"},
            ]
        }
    },
    talk=[
        testing.said(
            "What is the target of each country? The highest one first, please.",
            rows=[["DE", "300.50"], ["AT", 50]],
            in_order=True,
            sources=[ask_targets],
        )
    ],
    expect=testing.expect(state="done"),
)

package = agent_package(
    "targets",
    version="1.0.0",
    title="Sales targets",
    description="Answers questions about the sales targets that the management has agreed, out of the file in which they stand.",
    owner=HEAD,
    parts=[
        targets,
        of_each_country,
        table_file("offices", FOLDER / "tables/offices.csv"),
        target_office,
        agreed_target,
        by_country,
        policy("targets", FOLDER / "policies/targets.cedar"),
    ],
)
