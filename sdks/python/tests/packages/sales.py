"""packages/agent-spec/fixtures/v1/sales in Python: what three tables mean, three numbers that have one meaning, and a question that was answered right."""

from __future__ import annotations

from nexgile_adk import (
    agent_package,
    all_rows,
    approved,
    business_object,
    connection,
    data,
    example,
    found_by,
    known,
    link,
    number,
    person,
    questions,
    role,
    rows,
    source,
)

HEAD, SINCE = role("sales-head"), "2027-01-01"
APPROVED = approved(person("mia@acme.test"), "2027-01-04T09:00:00Z", f"sha256:{'0123456789abcdef' * 4}", tested=True)
EVERYBODY = [all_rows(role("sales-de")), all_rows(role("sales-person")), all_rows(role("finance-lead"))]
YEAR = {"from_": "2025-01-01", "to": "2025-12-31"}

warehouse = connection("warehouse", "sql", title="The data warehouse", access="itself")

customer = business_object(
    "customer",
    title="Customers",
    description="The companies that buy from us.",
    table="sales.customers",
    key=["customer_no"],
    fields={
        "customer_no": data.field(data.text(title="Customer number"), column="cust_id", agents_may=["show", "join"]),
        "name": data.field(data.text(title="Name", description="The name of the company."), column="name1", agents_may=["show"]),
        "segment": data.field(
            data.choice("key", "trade", "web", title="Segment"), column="seg", also=["kind of customer"], agents_may=["show", "group"]
        ),
        "since": data.field(data.date(title="Customer since"), column="crea_dt", agents_may=["show", "group"]),
        "blocked": data.field(
            data.boolean(title="Blocked", description="We send nothing to this customer."),
            column="blkd",
            also=["on the black list"],
            agents_may=["show", "group"],
        ),
        "address": data.field(
            data.object({"street": data.text(), "city": data.text()}, title="Address"), column="addr", also=["seat"], agents_may=["show"]
        ),
        "labels": data.field(data.list(data.text(), title="Labels"), column="tags", also=["tags"], agents_may=["show"]),
        "contact": data.field(
            data.email(title="Contact", description="The address of a person at the customer."),
            column="mail",
            personal=True,
            agents_may="never",
        ),
    },
    questions=questions(warehouse, EVERYBODY, also=["clients"]),
    state="approved",
    source=source("database", "warehouse", place="sales.customers"),
    owner=HEAD,
    valid_from=SINCE,
)

product = business_object(
    "product",
    title="Products",
    description="What we sell.",
    table="sales.products",
    key=["product_no"],
    fields={
        "product_no": data.field(data.text(title="Product number"), column="prod_id", agents_may=["show", "join"]),
        "name": data.field(data.text(title="Name"), column="descr", agents_may=["show", "group"]),
        "group": data.field(data.text(title="Product group"), column="grp", also=["category"], agents_may=["show", "group"]),
        "list_price": data.field(
            data.decimal(
                currency_field="price_currency", title="List price", description="The price of one piece. A sum of it means nothing."
            ),
            column="lst_prc",
            agents_may=["show"],
        ),
        "price_currency": data.field(data.text(title="Currency of the list price"), column="waers", agents_may=["show", "group"]),
    },
    questions=questions(warehouse, EVERYBODY, also=["articles", "goods"]),
    state="approved",
    source=source("database", "warehouse", place="sales.products"),
    owner=HEAD,
    valid_from=SINCE,
)

order = business_object(
    "order",
    title="Orders",
    description="What a customer has ordered from us, one row for each order.",
    table="sales.orders",
    key=["order_no"],
    fields={
        "order_no": data.field(data.text(title="Order number"), column="ord_no", agents_may=["show"]),
        "order_day": data.field(
            data.moment(title="Order day", description="When the order came in. It counts by the clock of Hamburg."),
            column="ord_ts",
            also=["date of the order"],
            agents_may=["show", "group"],
        ),
        "customer": data.field(
            data.text(title="Customer", description="The number of the customer who ordered."),
            column="cust_id",
            agents_may=["show", "join"],
        ),
        "product": data.field(
            data.text(title="Product", description="The number of the product."), column="prod_id", agents_may=["show", "join"]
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
            agents_may=["show", "group"],
            examples=["DE", "AT", "CH", "FR"],
            value_words={"DACH": ["DE", "AT", "CH"], "Germany": ["DE"]},
        ),
        "net_amount": data.field(
            data.decimal("EUR", title="Net amount", description="What the customer pays without tax."),
            column="net_amt",
            agents_may=["show", "add_up"],
        ),
        "pieces": data.field(
            data.integer(title="Pieces"),
            column="qty",
            also=["quantity"],
            agents_may=["show", "add_up"],
            examples=[1, 12],
            value_words={"a dozen": [12]},
        ),
        "state": data.field(data.choice("open", "shipped", "cancelled", title="State"), column="st", agents_may=["show", "group"]),
        "promised_day": data.field(
            data.date(title="Promised day", description="The day on which we promised to deliver."),
            column="prom_dt",
            agents_may=["show", "group"],
        ),
        "shipped_day": data.field(
            data.date(nullable=True, title="Shipped day", description="Empty while the goods are still here."),
            column="ship_dt",
            agents_may=["show", "group"],
        ),
        "bank_account": data.field(data.text(title="Bank account"), column="iban", personal=True, agents_may="never"),
    },
    questions=questions(
        warehouse,
        [
            rows(role("sales-de"), lambda c: c.row.region == "DE"),
            rows(role("sales-person"), lambda c: c.row.sales_person == c.person.email),
            all_rows(role("finance-lead")),
        ],
        also=["sales orders"],
        time_zone="Europe/Berlin",
    ),
    state="approved",
    source=source("database", "warehouse", place="sales.orders"),
    owner=HEAD,
    valid_from=SINCE,
)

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
    known=known("4812330.10", **YEAR),
    state="approved",
    source=source("person", "The head of finance", quote="Cancelled orders are no turnover."),
    owner=role("finance-head"),
    valid_from=SINCE,
    approved=APPROVED,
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
    known=known("94.2", **YEAR),
    state="approved",
    source=source("person", "The head of the warehouse"),
    owner=HEAD,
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
    known=known("17", where=lambda c: c.row.segment == "key", **YEAR),
    state="approved",
    source=source("person", "The head of sales"),
    owner=HEAD,
    valid_from=SINCE,
)

ordered_by = link(
    "order-customer",
    title="was ordered by",
    from_=(order, ["customer"]),
    to=(customer, ["customer_no"]),
    many="from",
    state="approved",
    source=source("database", "warehouse", place="sales.orders.cust_id", found_by=found_by("key")),
    owner=HEAD,
    valid_from=SINCE,
)
order_for = link(
    "order-product",
    title="is an order for",
    from_=(order, ["product"]),
    to=(product, ["product_no"]),
    many="from",
    state="approved",
    source=source("database", "warehouse", place="sales.orders.prod_id", found_by=found_by("key")),
    owner=HEAD,
    valid_from=SINCE,
)

by_region = example(
    "turnover-by-region",
    title="Turnover by region",
    description="The regions with the most turnover come first.",
    question="Which countries brought us the most turnover last quarter?",
    also=["Where did we sell the most in the last three months?"],
    query="SELECT region, turnover FROM order WHERE during('last quarter') GROUP BY region ORDER BY turnover DESC",
    state="approved",
    source=source("person", "Olivia Owner", quote="This answer was right."),
    owner=role("finance-head"),
    valid_from=SINCE,
    approved=APPROVED,
)

package = agent_package(
    "sales",
    version="1.0.0",
    title="Questions about sales",
    description="Which tables agents may be asked about, what their columns mean, and which rows each role sees.",
    owner=HEAD,
    parts=[turnover, on_time, new_customers, by_region, ordered_by, order_for],
)
