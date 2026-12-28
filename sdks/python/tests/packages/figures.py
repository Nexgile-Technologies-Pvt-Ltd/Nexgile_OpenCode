"""packages/agent-spec/fixtures/v1/figures in Python: six tables that people ask about in plain language, and the agent that answers."""

from __future__ import annotations

from pathlib import Path

from nexgile_adk import (
    BusinessObject,
    agent,
    agent_package,
    all_rows,
    ask_tables,
    business_object,
    chat,
    connection,
    data,
    expr,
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
)

FINANCE, SALES, CARE = role("finance-head"), role("sales-head"), role("care-head")
GERMANY, AUSTRIA, SALES_PERSON = role("sales-de"), role("sales-at"), role("sales-person")
FINANCE_LEAD, CARE_TEAM = role("finance-lead"), role("care")
SINCE = "2027-01-01"
EVERYBODY = [all_rows(GERMANY), all_rows(AUSTRIA), all_rows(SALES_PERSON), all_rows(FINANCE_LEAD)]
SHOW: list[data.ColumnRight] = ["show"]
JOIN: list[data.ColumnRight] = ["show", "join"]
GROUP: list[data.ColumnRight] = ["show", "group"]
ADD_UP: list[data.ColumnRight] = ["show", "add_up"]

warehouse = connection("warehouse", "sql", title="The data warehouse", access="itself")

customer = business_object(
    "customer",
    title="Customers",
    description="The companies that buy from us.",
    table="trade.customers",
    key=["customer_no"],
    fields={
        "customer_no": data.field(data.text(title="Customer number"), column="cust_id", agents_may=JOIN),
        "name": data.field(data.text(title="Company", description="The name of the company."), column="name1", agents_may=GROUP),
        "segment": data.field(
            data.choice("key", "trade", "web", title="Segment"),
            column="seg",
            also=["kind of customer"],
            agents_may=GROUP,
            value_words={"key accounts": ["key"]},
        ),
        "city": data.field(data.text(nullable=True, title="City"), column="ort01", agents_may=GROUP),
        "since": data.field(data.date(title="Customer since"), column="crea_dt", agents_may=GROUP),
        "blocked": data.field(
            data.boolean(title="Blocked", description="We send nothing to this customer."),
            column="blkd",
            also=["on the black list"],
            agents_may=GROUP,
        ),
        "contact": data.field(
            data.email(title="Contact", description="The address of a person at the customer."),
            column="mail",
            personal=True,
            agents_may="never",
        ),
    },
    questions=questions(warehouse, EVERYBODY, also=["clients"]),
    state="approved",
    source=source("database", "warehouse", place="trade.customers"),
    owner=SALES,
    valid_from=SINCE,
)

product = business_object(
    "product",
    title="Products",
    description="What we sell.",
    table="trade.products",
    key=["product_no"],
    fields={
        "product_no": data.field(data.text(title="Product number"), column="prod_id", agents_may=JOIN),
        "name": data.field(data.text(title="Product name"), column="descr", agents_may=GROUP),
        "group": data.field(
            data.choice("pumps", "valves", "seals", "tools", title="Product group"), column="grp", also=["category"], agents_may=GROUP
        ),
        "list_price": data.field(data.decimal("EUR", title="List price"), column="lprice", agents_may=SHOW),
        "weight": data.field(data.decimal(nullable=True, title="Weight in kg"), column="wgt", agents_may=SHOW),
    },
    questions=questions(warehouse, EVERYBODY, also=["articles"]),
    state="approved",
    source=source("database", "warehouse", place="trade.products"),
    owner=SALES,
    valid_from=SINCE,
)

order = business_object(
    "order",
    title="Orders",
    description="What a customer has ordered from us, one row for each order.",
    table="trade.orders",
    key=["order_no"],
    fields={
        "order_no": data.field(data.text(title="Order number"), column="ord_no", agents_may=JOIN),
        "order_day": data.field(
            data.moment(title="Order day", description="When the order came in. It counts by the clock of Hamburg."),
            column="ord_ts",
            also=["date of the order"],
            agents_may=GROUP,
        ),
        "customer": data.field(
            data.text(title="Customer", description="The number of the customer who ordered."), column="cust_id", agents_may=JOIN
        ),
        "sales_person": data.field(
            data.text(title="Sales person", description="The address of the one who looks after the customer."),
            column="rep_mail",
            personal=True,
            agents_may="never",
        ),
        "region": data.field(
            data.text(title="Region", description="The country to which we deliver."),
            column="ctry_cd",
            also=["country", "market"],
            agents_may=GROUP,
            examples=["DE", "AT", "CH", "FR", "IT", "NL"],
            value_words={
                "DACH": ["DE", "AT", "CH"],
                "Germany": ["DE"],
                "Austria": ["AT"],
                "Switzerland": ["CH"],
                "France": ["FR"],
                "Italy": ["IT"],
                "the Netherlands": ["NL"],
            },
        ),
        "net_amount": data.field(
            data.decimal("EUR", title="Net amount", description="What the customer pays without tax."), column="net_amt", agents_may=ADD_UP
        ),
        "state": data.field(data.choice("open", "shipped", "cancelled", title="State"), column="st", agents_may=GROUP),
        "promised_day": data.field(
            data.date(title="Promised day", description="The day on which we promised to deliver."), column="prom_dt", agents_may=GROUP
        ),
        "shipped_day": data.field(
            data.date(nullable=True, title="Shipped day", description="Empty while the goods are still here."),
            column="ship_dt",
            agents_may=GROUP,
        ),
        "bank_account": data.field(data.text(nullable=True, title="Bank account"), column="iban", personal=True, agents_may="never"),
    },
    questions=questions(
        warehouse,
        [
            rows(GERMANY, lambda c: c.row.region == "DE"),
            rows(AUSTRIA, lambda c: c.row.region == "AT"),
            rows(SALES_PERSON, lambda c: c.row.sales_person == c.person.email),
            all_rows(FINANCE_LEAD),
        ],
        also=["sales orders"],
        time_zone="Europe/Berlin",
    ),
    state="approved",
    source=source("database", "warehouse", place="trade.orders"),
    owner=SALES,
    valid_from=SINCE,
)

order_line = business_object(
    "order-line",
    title="Order lines",
    description="The products of an order, one row for each of them.",
    table="trade.order_lines",
    key=["order_no", "line_no"],
    fields={
        "order_no": data.field(data.text(title="Order number"), column="ord_no", agents_may=JOIN),
        "line_no": data.field(data.integer(title="Line"), column="pos", agents_may=SHOW),
        "product": data.field(data.text(title="Product", description="The number of the product."), column="prod_id", agents_may=JOIN),
        "pieces": data.field(data.integer(title="Pieces"), column="qty", also=["quantity"], agents_may=ADD_UP),
        "line_amount": data.field(
            data.decimal("EUR", title="Line amount", description="What the customer pays for this line without tax."),
            column="amt",
            agents_may=ADD_UP,
        ),
    },
    questions=questions(warehouse, [all_rows(FINANCE_LEAD)], also=["items"]),
    state="approved",
    source=source("database", "warehouse", place="trade.order_lines"),
    owner=SALES,
    valid_from=SINCE,
)

invoice = business_object(
    "invoice",
    title="Invoices",
    description="What we have asked a customer to pay, in the currency of the customer.",
    table="trade.invoices",
    key=["invoice_no"],
    fields={
        "invoice_no": data.field(data.text(title="Invoice number"), column="inv_no", agents_may=JOIN),
        "customer": data.field(
            data.text(title="Customer", description="The number of the customer who pays."), column="cust_id", agents_may=JOIN
        ),
        "amount": data.field(data.decimal(currency_field="currency", title="Invoice amount"), column="tot", agents_may=ADD_UP),
        "currency": data.field(data.choice("EUR", "CHF", title="Currency"), column="waers", agents_may=GROUP),
        "due_day": data.field(data.date(title="Due day"), column="due_dt", agents_may=GROUP),
        "paid_day": data.field(
            data.date(nullable=True, title="Paid day", description="Empty while nobody has paid."), column="paid_dt", agents_may=GROUP
        ),
    },
    questions=questions(warehouse, [all_rows(FINANCE_LEAD)], also=["bills"]),
    state="approved",
    source=source("database", "warehouse", place="trade.invoices"),
    owner=FINANCE,
    valid_from=SINCE,
)

complaint = business_object(
    "complaint",
    title="Complaints",
    description="What customers were not happy with, about an order or about a product.",
    table="care.complaints",
    key=["complaint_no"],
    fields={
        "complaint_no": data.field(data.text(title="Complaint number"), column="id", agents_may=SHOW),
        "about": data.field(data.choice("order", "product", title="About"), column="ref_kind", agents_may=GROUP),
        "about_no": data.field(data.text(title="Number of what it is about"), column="ref_no", agents_may=JOIN),
        "opened": data.field(data.moment(title="Opened"), column="opened_at", agents_may=GROUP),
        "closed": data.field(
            data.moment(nullable=True, title="Closed", description="Empty while somebody works on it."),
            column="closed_at",
            agents_may=GROUP,
        ),
        "reason": data.field(data.choice("late", "broken", "wrong", "other", title="Reason"), column="why", agents_may=GROUP),
        "words": data.field(data.text(title="What the customer wrote"), column="txt", personal=True, agents_may="never"),
    },
    questions=questions(warehouse, [all_rows(FINANCE_LEAD), all_rows(CARE_TEAM)], also=["cases"], time_zone="Europe/Berlin"),
    state="approved",
    source=source("database", "warehouse", place="care.complaints"),
    owner=CARE,
    valid_from=SINCE,
)

HEAD_OF_FINANCE = source("person", "The head of finance")
turnover = number(
    "turnover",
    title="Turnover",
    description="What customers pay for their orders, without tax. An order that was cancelled does not count.",
    object=order,
    formula=lambda c: c.sum(c.row.net_amount),
    where=lambda c: c.row.state != "cancelled",
    unit="EUR",
    day="order_day",
    also=["sales", "revenue"],
    known=known("683736.19", from_="2026-01-01", to="2026-12-31"),
    state="approved",
    source=HEAD_OF_FINANCE,
    owner=FINANCE,
    valid_from=SINCE,
)
average_order = number(
    "average-order",
    title="Average order",
    description="What an order is worth on average. An order that was cancelled does not count.",
    object=order,
    formula=lambda c: c.average(c.row.net_amount),
    where=lambda c: c.row.state != "cancelled",
    unit="EUR",
    day="order_day",
    known=known("1486.38", from_="2026-01-01", to="2026-12-31"),
    state="approved",
    source=HEAD_OF_FINANCE,
    owner=FINANCE,
    valid_from=SINCE,
)
on_time = number(
    "orders-on-time",
    title="Orders on time",
    description="Of a hundred orders that have left the house, how many left it on the promised day or before.",
    object=order,
    formula=lambda c: 100 * c.count(c.row.shipped_day <= c.row.promised_day) / c.count(),
    where=lambda c: c.row.state == "shipped",
    unit="%",
    day="shipped_day",
    also=["delivery on time"],
    known=known("79.1762", from_="2026-01-01", to="2026-12-31"),
    state="approved",
    source=HEAD_OF_FINANCE,
    owner=FINANCE,
    valid_from=SINCE,
)
days_to_answer = number(
    "days-to-answer",
    title="Days to an answer",
    description="How long a complaint stays open on average, in days.",
    object=complaint,
    formula=lambda c: c.average(expr.days_between(c.row.opened, c.row.closed)),
    unit="days",
    day="closed",
    known=known("4.1358", from_="2026-01-01", to="2026-12-31"),
    state="approved",
    source=HEAD_OF_FINANCE,
    owner=FINANCE,
    valid_from=SINCE,
)
new_customers = number(
    "new-customers",
    title="New customers",
    description="The companies that became a customer in that time.",
    object=customer,
    formula=lambda c: c.count(),
    unit="customers",
    day="since",
    known=known("15", from_="2026-01-01", to="2026-12-31"),
    state="approved",
    source=HEAD_OF_FINANCE,
    owner=FINANCE,
    valid_from=SINCE,
)
pieces_sold = number(
    "pieces-sold",
    title="Pieces sold",
    description="How many pieces were ordered.",
    object=order_line,
    formula=lambda c: c.sum(c.row.pieces),
    unit="pieces",
    state="approved",
    source=HEAD_OF_FINANCE,
    owner=FINANCE,
    valid_from=SINCE,
)

LINKS: list[tuple[str, str, tuple[BusinessObject, list[str]], tuple[BusinessObject, list[str]], tuple[str, str] | None]] = [
    ("complaint-order", "is about the order", (complaint, ["about_no"]), (order, ["order_no"]), ("about", "order")),
    ("complaint-product", "is about the product", (complaint, ["about_no"]), (product, ["product_no"]), ("about", "product")),
    ("invoice-customer", "is paid by", (invoice, ["customer"]), (customer, ["customer_no"]), None),
    ("order-customer", "was ordered by", (order, ["customer"]), (customer, ["customer_no"]), None),
    ("order-line-order", "belongs to", (order_line, ["order_no"]), (order, ["order_no"]), None),
    ("order-line-product", "is a line for", (order_line, ["product"]), (product, ["product_no"]), None),
]
links = [
    link(
        id,
        title=title,
        from_=one,
        to=other,
        many="from",
        when=when,
        state="approved",
        source=source("database", "warehouse"),
        owner=SALES,
        valid_from=SINCE,
    )
    for id, title, one, other, when in LINKS
]

ask_figures = ask_tables(
    "ask-figures",
    title="Ask about sales, deliveries, invoices and complaints",
    description="Works out figures of the company from its tables, and lists single orders, invoices and complaints.",
    connection=warehouse,
    about=[order, order_line, customer, product, invoice, complaint],
    limit=1000,
    state="approved",
    source=source("person", "finance-head", place="What agents are asked about"),
    owner=FINANCE,
    valid_from=SINCE,
)

figures = agent(
    "figures",
    title="Figures of the company",
    description="Answers questions about sales, deliveries, invoices and complaints with figures out of the data warehouse.",
    role="You work for the finance team of a trading company. You answer with figures, and you never guess one.",
    instructions="""\
Answer questions about sales, deliveries, invoices and complaints. Every figure in your answer comes from read:ask-figures,
also one that you gave before, when the question is about other rows or other days now.

Begin with the answer in one sentence, with the figure, its unit and the days that it is about. Then say what stands out,
in one or two sentences. The person sees the table and the chart beside your answer, so do not write them again.

When a word can mean two figures, ask which one is meant, and name them. When the tables do not hold what is asked, say
"I cannot answer this from these tables", in the language of the person, and what is missing.
""",
    model=model("main", description="Puts questions of people into queries, and says what came out."),
    mode="read",
    tools=[ask_figures],
    output={"answer": data.text(max=3000)},
    chat=chat(
        open_to=[GERMANY, AUSTRIA, SALES_PERSON, FINANCE_LEAD, CARE_TEAM],
        time_zone="Europe/Berlin",
        keep="90d",
        max_turns=50,
        budget=money("2.00", "EUR"),
        budget_tokens=400_000,
        examples=[
            "How did turnover in DACH change by month this year, compared with last year?",
            "Which ten customers bought the most last quarter?",
            "How long do complaints about damaged goods stay open?",
        ],
    ),
    budget=money("0.30", "EUR"),
    max_model_calls=8,
    max_tool_calls=6,
)

package = agent_package(
    "figures",
    version="1.0.0",
    title="Figures of the company",
    description="Answers questions about sales, deliveries, invoices and complaints out of the data warehouse.",
    owner=FINANCE,
    parts=[
        figures,
        *links,
        turnover,
        average_order,
        on_time,
        days_to_answer,
        new_customers,
        pieces_sold,
        policy("figures", Path("../../../../packages/agent-spec/fixtures/v1/figures/policies/figures.cedar")),
    ],
)
