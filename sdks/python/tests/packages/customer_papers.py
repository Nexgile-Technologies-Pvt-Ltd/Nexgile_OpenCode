"""packages/agent-spec/fixtures/v1/customer-papers in Python: contracts whose customers lie in the CRM, and a search that knows them."""

from __future__ import annotations

from pathlib import Path

from nexgile_adk import (
    agent,
    agent_package,
    all_rows,
    ask_tables,
    business_object,
    call,
    chat,
    connection,
    data,
    link,
    model,
    money,
    policy,
    questions,
    read,
    role,
    rows,
    source,
    things,
)

SALES, FINANCE, GERMANY, CARE = role("sales-head"), role("finance-lead"), role("sales-de"), role("care")
SINCE = "2027-01-01"
HEAD = source("person", "The head of sales")
EVERYBODY = [rows(GERMANY, lambda c: c.row.country == "DE"), all_rows(FINANCE)]
SHOW: list[data.ColumnRight] = ["show"]
JOIN: list[data.ColumnRight] = ["show", "join"]
GROUP: list[data.ColumnRight] = ["show", "group"]
ADD_UP: list[data.ColumnRight] = ["show", "add_up"]

crm = connection("crm", "sql", title="The CRM", access="itself")
erp = connection("erp", "sql", title="The ERP", access="itself")
contracts = connection("contracts", "knowledge", base="contracts", title="Contracts and notes", access="person")

account = business_object(
    "account",
    title="Accounts of the CRM",
    description="The companies that buy from us, with their addresses.",
    table="accounts",
    key=["account_no"],
    fields={
        "account_no": data.field(data.text(title="Customer number", description="Such as C-004711."), agents_may=JOIN),
        "account_name": data.field(data.text(title="Name"), agents_may=GROUP),
        "street": data.field(data.text(title="Street"), agents_may=SHOW),
        "town": data.field(data.text(title="Town"), agents_may=GROUP),
        "country": data.field(data.text(title="Country"), agents_may=GROUP),
        "credit_limit": data.field(data.decimal("EUR", title="Credit limit"), agents_may=ADD_UP),
    },
    questions=questions(crm, rows=EVERYBODY),
    state="approved",
    source=source("database", "crm", place="accounts"),
    owner=SALES,
    valid_from=SINCE,
)
invoice = business_object(
    "invoice",
    title="Invoices",
    description="One row for each invoice that went out.",
    table="invoices",
    key=["invoice_no"],
    fields={
        "invoice_no": data.field(data.integer(title="Invoice number"), agents_may=SHOW),
        "customer_no": data.field(
            data.integer(title="Customer number", description="A whole number here, such as 4711."), agents_may=JOIN
        ),
        "country": data.field(data.text(title="Country"), agents_may=GROUP),
        "net_amount": data.field(data.decimal("EUR", title="Net amount"), agents_may=ADD_UP),
        "state": data.field(data.choice("open", "paid", "cancelled", title="State"), agents_may=GROUP),
        "due": data.field(data.date(title="Day by which it has to be paid"), agents_may=GROUP),
    },
    questions=questions(erp, rows=EVERYBODY),
    state="approved",
    source=source("database", "erp", place="invoices"),
    owner=SALES,
    valid_from=SINCE,
)
customer = things.thing(
    "customer",
    title="Customer",
    description="A company that buys from us.",
    in_={"crm": things.part(account, "account_no", things.key_rule(strip="C-", zeros="none"), fields={"name": "account_name"})},
    leading="crm",
    state="approved",
    source=HEAD,
    owner=SALES,
    valid_from=SINCE,
)
invoice_customer = link(
    "invoice-customer",
    title="went to",
    from_=(invoice, ["customer_no"]),
    to=customer,
    many="from",
    state="approved",
    source=source("database", "erp", place="invoices"),
    owner=SALES,
    valid_from=SINCE,
)

find_papers = read(
    "find-papers",
    title="Search the contracts and notes",
    description='The documents about one customer, when "customer" has its number or its name, and else all of them. '
    "Beside each part stands which customer the document names.",
    connection=contracts,
    call=call.search(lambda c: c.input.question, limit=8, things=[customer], across=[crm], about=lambda c: c.input.customer),
    input={"question": data.text(max=500), "customer": data.text(max=100, optional=True)},
    output=data.list(
        data.object(
            {
                "title": data.text(),
                "place": data.text(),
                "address": data.text(),
                "text": data.text(),
                "about": data.list(
                    data.object(
                        {
                            "title": data.text(),
                            "key": data.text(nullable=True),
                            "name": data.text(nullable=True),
                            "in": data.text(),
                            "place": data.text(),
                            "is_asked": data.boolean(),
                            "may_be": data.list(
                                data.object({"key": data.text(nullable=True), "name": data.text(nullable=True)}), optional=True
                            ),
                        }
                    )
                ),
            }
        )
    ),
    state="approved",
    source=HEAD,
    owner=SALES,
    valid_from=SINCE,
)
ask_customers = ask_tables(
    "ask-customers",
    title="Ask about customers and their invoices",
    description="Answers one question out of the CRM and the ERP.",
    connection=crm,
    about=[account, invoice],
    things=[customer],
    across=[erp],
    limit=200,
    state="approved",
    source=HEAD,
    owner=SALES,
    valid_from=SINCE,
)

papers = agent(
    "papers",
    title="Papers of our customers",
    description="Answers what was agreed with a customer, and what the customer has to pay.",
    role="You work for the sales team of a trading company. You say what is written, and where.",
    instructions="""\
Answer what was agreed with a customer out of read:find-papers, and what stands in the systems out of read:ask-customers.
Many questions need both: take the number of the customer that stands beside a document into the second question, or the
other way round.

Say behind each fact in words where it stands: the title and the place of the document, or the title of the table, such as
"Accounts of the CRM", and the number of the record.

When a name can be several customers ("may_be"), or when no customer stands beside a document, say so and ask. Never
guess a number or a name.
""",
    model=model("main", description="Looks into documents and tables, and says what stands there."),
    mode="read",
    tools=[find_papers, ask_customers],
    output={"answer": data.text(max=3000)},
    chat=chat(
        open_to=[GERMANY, FINANCE, CARE],
        time_zone="Europe/Berlin",
        keep="90d",
        max_turns=50,
        budget=money("2.00", "EUR"),
        budget_tokens=400_000,
        examples=["When does Nordwerk have to pay, and which of their invoices are late?"],
    ),
    budget=money("0.30", "EUR"),
    max_model_calls=10,
    max_tool_calls=8,
)

package = agent_package(
    "customer-papers",
    version="1.0.0",
    title="Papers of our customers",
    description="Finds what was agreed with a customer in contracts and notes, together with the invoices of the same customer.",
    owner=SALES,
    parts=[
        papers,
        customer,
        invoice_customer,
        policy("papers", Path("../../../../packages/agent-spec/fixtures/v1/customer-papers/policies/papers.cedar")),
    ],
)
