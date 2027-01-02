"""packages/agent-spec/fixtures/v1/one-customer in Python: a customer that lies in three systems, with the rule for each key, and the words of the company."""

from __future__ import annotations

from nexgile_adk import (
    agent_package,
    all_rows,
    approved,
    ask_tables,
    business_object,
    connection,
    data,
    known,
    link,
    number,
    person,
    questions,
    rates,
    role,
    rows,
    source,
    things,
)

SALES, FINANCE = role("sales-head"), role("finance-head")
SINCE = "2027-01-01"
COUNTED = "2027-01-04T09:00:00Z"
EVERYBODY = [rows(role("sales-de"), lambda c: c.row.country == "DE"), all_rows(role("finance-lead"))]
SHOW: list[data.ColumnRight] = ["show"]
JOIN: list[data.ColumnRight] = ["show", "join"]
GROUP: list[data.ColumnRight] = ["show", "group"]
ADD_UP: list[data.ColumnRight] = ["show", "add_up"]
GROUP_JOIN: list[data.ColumnRight] = ["show", "group", "join"]
APPROVED = approved(person("mia@acme.test"), "2027-01-04T09:00:00Z", f"sha256:{'0123456789abcdef' * 4}", tested=True)
WAREHOUSE = source("person", "The head of the warehouse")

crm = connection("crm", "sql", title="The CRM", access="itself")
erp = connection("erp", "sql", title="The ERP", access="itself")
support = connection("support", "sql", title="The support system", access="itself")
freight = connection("freight", "sql", title="The system of the freight company", access="itself")

account = business_object(
    "account",
    title="Accounts of the CRM",
    description="The companies with which the sales people talk.",
    table="accounts",
    key=["account_no"],
    fields={
        "account_no": data.field(data.text(title="Account number", description="Such as C-004711."), agents_may=JOIN),
        "account_name": data.field(data.text(title="Name"), agents_may=GROUP),
        "country": data.field(data.text(title="Country"), agents_may=GROUP),
        "key_account": data.field(data.boolean(title="Key account"), agents_may=GROUP),
        "account_manager": data.field(data.text(title="Person in charge"), personal=True, agents_may=SHOW),
    },
    questions=questions(crm, rows=EVERYBODY),
    state="approved",
    source=source("database", "crm", place="accounts"),
    owner=SALES,
    valid_from=SINCE,
)
kna1 = business_object(
    "kna1",
    title="Customers of the ERP",
    description="The companies to which we send invoices.",
    table="dbo.KNA1",
    key=["kunnr"],
    fields={
        "kunnr": data.field(
            data.text(title="Customer number", description="Ten digits, such as 0000004711."), column="KUNNR", agents_may=JOIN
        ),
        "name": data.field(data.text(title="Name"), column="NAME1", agents_may=GROUP),
        "country": data.field(data.text(title="Country"), column="LAND1", agents_may=GROUP),
        "credit_limit": data.field(data.decimal("EUR", title="Credit limit"), column="KLIMK", agents_may=ADD_UP),
        "delivering_plant": data.field(
            data.integer(title="Plant that delivers", description="A whole number here, such as 1000."),
            column="VWERK",
            agents_may=GROUP_JOIN,
        ),
        "account_manager": data.field(data.text(title="Person in charge"), column="VKBUR", personal=True, agents_may=SHOW),
    },
    questions=questions(erp, rows=EVERYBODY),
    state="approved",
    source=source("database", "erp", place="dbo.KNA1"),
    owner=SALES,
    valid_from=SINCE,
)
client = business_object(
    "client",
    title="Clients of the support",
    description="The companies that have asked for help at least once.",
    table="support.clients",
    key=["ref"],
    fields={
        "ref": data.field(data.text(title="Number of the client", description="Typed by hand, such as c4711 or C 4711."), agents_may=JOIN),
        "new_ref": data.field(
            data.text(nullable=True, title="New number", description="Only of a client who was typed in twice."), agents_may=JOIN
        ),
        "since": data.field(data.date(title="First asked"), agents_may=GROUP),
        "name": data.field(data.text(title="Name"), agents_may=GROUP),
        "country": data.field(data.text(title="Country"), agents_may=GROUP),
        "happy": data.field(data.integer(title="How happy they are", description="From 1 to 5."), agents_may=GROUP),
    },
    questions=questions(support, rows=EVERYBODY),
    state="approved",
    source=source("database", "support", place="support.clients"),
    owner=SALES,
    valid_from=SINCE,
    company_map=COUNTED,
)
invoice = business_object(
    "invoice",
    title="Invoices",
    description="One row for each invoice that went out.",
    table="dbo.INVOICES",
    key=["invoice_no"],
    fields={
        "invoice_no": data.field(data.integer(title="Invoice number"), column="INVNO", agents_may=SHOW),
        "customer_no": data.field(
            data.integer(title="Customer number", description="A whole number here, such as 4711."), column="CUSTNO", agents_may=JOIN
        ),
        "order_ref": data.field(
            data.text(title="Order", description="With the year behind it, such as so-0045000123/26."), column="XBLNR", agents_may=JOIN
        ),
        "line_ref": data.field(
            data.text(title="Line of the order", description='Such as "10.0", or "all" for the first line of a short order.'),
            column="POSREF",
            agents_may=JOIN,
        ),
        "country": data.field(data.text(title="Country"), column="LAND1", agents_may=GROUP),
        "net_amount": data.field(data.decimal("EUR", title="Net amount"), column="NETWR", agents_may=ADD_UP),
        "state": data.field(data.choice("open", "paid", "cancelled", title="State"), column="STATE", agents_may=GROUP),
        "day": data.field(data.date(title="Day of the invoice"), column="FKDAT", agents_may=GROUP),
    },
    questions=questions(erp, rows=EVERYBODY),
    state="approved",
    source=source("database", "erp", place="dbo.INVOICES"),
    owner=SALES,
    valid_from=SINCE,
)
order_line = business_object(
    "order-line",
    title="Lines of the orders",
    description="One row for each line of an order in the ERP.",
    table="dbo.VBAP",
    key=["order_no", "line_no"],
    fields={
        "order_no": data.field(data.text(title="Order number"), column="VBELN", agents_may=JOIN),
        "line_no": data.field(
            data.text(title="Number of the line", description="Six digits, such as 000010."), column="POSNR", agents_may=JOIN
        ),
        "country": data.field(data.text(title="Country"), column="LAND1", agents_may=GROUP),
        "plant": data.field(data.text(title="Plant"), column="WERKS", agents_may=GROUP),
        "customs_duty": data.field(
            data.decimal(
                currency_field="parcel.currency", title="Customs duty", description="In the currency in which its parcel is paid."
            ),
            column="ZOLLB",
            agents_may=ADD_UP,
        ),
    },
    questions=questions(erp, rows=EVERYBODY),
    state="approved",
    source=source("database", "erp", place="dbo.VBAP"),
    owner=SALES,
    valid_from=SINCE,
)
parcel = business_object(
    "parcel",
    title="Parcels",
    description="One row for each line of an order that the freight company brings to the customer.",
    table="parcels",
    key=["ref"],
    fields={
        "ref": data.field(
            data.text(title="Line of the order", description="Typed by hand, such as de/45000123-10 (urgent)."), agents_may=JOIN
        ),
        "country": data.field(data.text(title="Country"), agents_may=GROUP),
        "depot": data.field(
            data.text(
                title="Depot",
                description="The depot from which it is sent, with its country, such as Depot DE/Hamburg (hall 3)*. The star means by night.",
            ),
            agents_may=GROUP_JOIN,
        ),
        "cost": data.field(
            data.decimal(currency_field="currency", title="Cost", description="What the freight company gets for it."), agents_may=ADD_UP
        ),
        "currency": data.field(data.choice("EUR", "CHF", title="Currency"), agents_may=GROUP),
        "sent_on": data.field(data.date(title="Sent on"), agents_may=GROUP),
    },
    questions=questions(freight, rows=EVERYBODY),
    state="approved",
    source=source("database", "freight", place="parcels"),
    owner=SALES,
    valid_from=SINCE,
)
depot = business_object(
    "depot",
    title="Depots",
    description="The towns from which the freight company fetches our goods.",
    table="depots",
    key=["town"],
    fields={
        "town": data.field(data.text(title="Town"), agents_may=JOIN),
        "country": data.field(data.text(title="Country"), agents_may=GROUP),
        "open_until": data.field(data.text(title="Open until", description="As a time of the day, such as 18:00."), agents_may=SHOW),
    },
    questions=questions(freight, rows=EVERYBODY),
    state="approved",
    source=source("database", "freight", place="depots"),
    owner=SALES,
    valid_from=SINCE,
)
plant_of_erp = business_object(
    "plant",
    title="Plants",
    description="The places in which we make our goods.",
    table="dbo.T001W",
    key=["werks"],
    fields={
        "werks": data.field(
            data.text(title="Number of the plant", description="Four signs, such as 1000."), column="WERKS", agents_may=JOIN
        ),
        "name": data.field(data.text(title="Name"), column="NAME1", agents_may=GROUP),
        "country": data.field(data.text(title="Country"), column="LAND1", agents_may=GROUP),
    },
    questions=questions(erp, rows=EVERYBODY),
    state="approved",
    source=source("database", "erp", place="dbo.T001W"),
    owner=SALES,
    valid_from=SINCE,
)

rate = business_object(
    "rate",
    title="Rates of currencies",
    description="How much one of a currency is worth in euros, from a day on.",
    table="dbo.TCURR",
    key=["valid_from", "currency", "kind"],
    fields={
        "valid_from": data.field(data.date(title="Valid from"), column="GDATU", agents_may=SHOW),
        "currency": data.field(data.text(title="Currency"), column="FCURR", agents_may=SHOW),
        "rate": data.field(data.decimal(title="Rate"), column="UKURS", agents_may=SHOW),
        "kind": data.field(
            data.choice("M", "B", title="Kind", description="M is the rate in the middle, and B the one of the bank."),
            column="KURST",
            agents_may=SHOW,
        ),
    },
    rates=rates(currency="currency", since="valid_from", rate="rate", into="EUR", where=lambda c: c.row.kind == "M"),
    questions=questions(erp, rows=[all_rows(role("sales-de")), all_rows(role("finance-lead"))]),
    state="approved",
    source=source("database", "erp", place="dbo.TCURR"),
    owner=SALES,
    valid_from=SINCE,
)

PLANT_OF_TOWN = {"HAMBURG": "1000", "LINZ": "2000"}
TOWNS = things.key_rule(capitals=True, only="letters_and_digits", values=PLANT_OF_TOWN)
DEPOTS = things.key_rule(
    capitals=True, strip="DEPOT", strip_end="*", after="/", before="(", only="letters_and_digits", values=PLANT_OF_TOWN
)

customer = things.thing(
    "customer",
    description="A company that buys from us. Each system has its own number for it, and all of them mean the same one.",
    in_={
        "crm": things.part(
            account, "account_no", things.key_rule(strip="C-", zeros="none"), fields={"name": "account_name"}
        ),  # C-004711 becomes 4711
        "erp": things.part(kna1, "kunnr", things.key_rule(zeros="none")),  # 0000004711 becomes 4711
        "support": things.part(
            client,
            "ref",
            things.key_rule(only="digits", zeros="none"),
            moved_to="new_ref",
            first_by="since",
            missing=things.missing(beside=10, no_number=30),
        ),  # c4711 becomes 4711
    },
    leading="crm",
    leads={"name": "crm", "country": "erp", "account_manager": "crm"},
    state="approved",
    source=source("person", "The head of sales", quote="The CRM says who our customers are."),
    owner=SALES,
    valid_from=SINCE,
    approved=APPROVED,
    company_map=COUNTED,
)
line_of_order = things.thing(
    "order-line",
    title="Line of an order",
    description="One line of an order, from the order to the parcel.",
    in_={
        "erp": things.part(
            order_line,
            ["order_no", "line_no"],
            things.key_rule(zeros="none", join="-", by_field={"order_no": things.key_rule(strip="00", zeros="none")}),
        ),
        "parcels": things.part(parcel, "ref", things.key_rule(strip_end="!", after="/", before="("), source="freight"),
    },
    leading="erp",
    leads={"country": "erp"},
    state="approved",
    source=WAREHOUSE,
    owner=SALES,
    valid_from=SINCE,
)
plant = things.thing(
    "plant",
    description="A place in which we make our goods, and from which the freight company fetches them.",
    in_={"erp": things.part(plant_of_erp, "werks", things.key_rule(zeros=4)), "freight": things.part(depot, "town", TOWNS)},
    leading="erp",
    leads={"country": "erp"},
    state="approved",
    source=WAREHOUSE,
    owner=SALES,
    valid_from=SINCE,
)

turnover = number(
    "turnover",
    description="What we have invoiced without tax. An invoice that was cancelled does not count.",
    object=invoice,
    formula=lambda c: c.sum(c.row.net_amount),
    where=lambda c: c.row.state != "cancelled",
    unit="EUR",
    tax="excluded",
    day="day",
    known=known("1240000.00", from_="2026-10-01", to="2026-12-31"),
    state="approved",
    source=source("person", "The head of finance"),
    owner=FINANCE,
    valid_from=SINCE,
    company_map=COUNTED,
)
credit_given = number(
    "credit-given",
    description="The credit limits of all customers that the sales people talk with.",
    thing=customer,
    formula=lambda c: c.sum(c.row.credit_limit),
    where=lambda c: c.row.key_account == True,  # noqa: E712
    unit="EUR",
    known=known("3600000.00"),
    state="approved",
    source=source("person", "The head of finance"),
    owner=FINANCE,
    valid_from=SINCE,
)

freight_cost = number(
    "freight-cost",
    description="What the freight company gets for our parcels. An amount in francs is changed with the rate of the day on which the parcel was sent.",
    thing=line_of_order,
    formula=lambda c: c.sum(c.row.cost),
    unit="EUR",
    tax="excluded",
    rates=(rate, "sent_on"),
    day="sent_on",
    known=known("31000.00", from_="2026-10-01", to="2026-12-31"),
    state="approved",
    source=WAREHOUSE,
    owner=FINANCE,
    valid_from=SINCE,
)
freight_share = number(
    "freight-share",
    title="Share of the freight",
    description="Freight cost out of the turnover. Each of the two is worked out in its own system first.",
    thing=customer,
    formula=lambda c: c.of(freight_cost) * 100 / c.of(turnover),
    unit="%",
    also=["freight ratio"],
    known=known("2.5", from_="2026-10-01", to="2026-12-31"),
    state="approved",
    source=source("person", "The head of finance"),
    owner=FINANCE,
    valid_from=SINCE,
)
depots_in_use = number(
    "depots-in-use",
    description="The depots from which something was sent in the 30 days up to the one that somebody asks about.",
    thing=line_of_order,
    formula=lambda c: c.count_different(c.row.depot),
    unit="depots",
    day="sent_on",
    looks_back="30 days",
    known=known("3", from_="2026-12-02", to="2026-12-31"),
    state="approved",
    source=WAREHOUSE,
    owner=FINANCE,
    valid_from=SINCE,
)

customer_plant = link(
    "customer-plant",
    title="gets its goods from",
    from_=(customer, ["delivering_plant"], things.key_rule(zeros=4)),
    to=plant,
    many="from",
    missing=things.missing(beside=5, no_number=40),
    state="approved",
    source=WAREHOUSE,
    owner=SALES,
    valid_from=SINCE,
)
invoice_customer = link(
    "invoice-customer",
    title="went to",
    description="The invoice has the number of the customer as a whole number, which is the common one already.",
    from_=(invoice, ["customer_no"]),
    to=customer,
    many="from",
    state="approved",
    source=source("database", "erp", place="dbo.INVOICES.CUSTNO"),
    owner=SALES,
    valid_from=SINCE,
    company_map=COUNTED,
)
invoice_order_line = link(
    "invoice-order-line",
    title="is for",
    description="so-0045000123/26 and 10.0 become 45000123-10.",
    from_=(
        invoice,
        ["order_ref", "line_ref"],
        things.key_rule(
            join="-",
            by_field={
                "order_ref": things.key_rule(capitals=True, strip="SO", after="-", before="/", zeros="none"),
                "line_ref": things.key_rule(strip_end=".0", only="letters_and_digits", values={"all": "10"}),
            },
        ),
    ),
    to=line_of_order,
    many="from",
    state="approved",
    source=WAREHOUSE,
    owner=SALES,
    valid_from=SINCE,
)
plant_parcel = link(
    "plant-parcel",
    title="sent",
    description="Depot DE/Hamburg (hall 3)* becomes HAMBURG, and that is the plant 1000.",
    from_=plant,
    to=(parcel, ["depot"], DEPOTS),
    many="to",
    state="approved",
    source=WAREHOUSE,
    owner=SALES,
    valid_from=SINCE,
)

words = [
    things.word(
        "customer",
        title="Customer",
        description="A company that has ordered from us at least once. Somebody who only asked for an offer is none.",
        also=["client", "buyer"],
        avoid=["account", "debtor"],
        language="en",
        stands_for=customer,
        state="approved",
        source=source("person", "The head of sales"),
        owner=SALES,
        valid_from=SINCE,
        approved=APPROVED,
        company_map=COUNTED,
    ),
    things.word(
        "key-account",
        title="Key account",
        description="A customer with one person in charge at our side who knows them by name.",
        state="approved",
        source=source("person", "The head of sales"),
        owner=SALES,
        valid_from=SINCE,
    ),
    things.word(
        "turnover",
        title="Turnover",
        description="What we have invoiced without tax. An invoice that was cancelled does not count.",
        also=["revenue", "sales"],
        stands_for=turnover,
        state="approved",
        source=source("person", "The head of finance"),
        owner=FINANCE,
        valid_from=SINCE,
    ),
    things.word(
        "fiscal-year",
        title="Fiscal year",
        description="The twelve months by which we count, from the first of October to the end of September.",
        also=["business year", "FY"],
        year=things.business_year(10, called_after="end"),
        state="approved",
        source=source("person", "The head of finance"),
        owner=FINANCE,
        valid_from=SINCE,
    ),
    things.word(
        "working-day",
        title="Working day",
        description="A day on which our warehouse in Berlin sends goods out.",
        also=["business day"],
        days=things.working_days(week=["mon", "tue", "wed", "thu", "fri"], holidays="de-be", days_off=["2026-12-24", "2026-12-31"]),
        state="approved",
        source=source("person", "The head of finance"),
        owner=FINANCE,
        valid_from=SINCE,
    ),
]

ask_company = ask_tables(
    "ask-company",
    title="Ask about customers and their invoices",
    description="Answers one question out of the CRM, the ERP and the support. The freight company is not asked.",
    connection=crm,
    about=[invoice],
    things=[customer],
    across=[erp, support],
    limit=200,
    state="approved",
    source=source("person", "The head of sales"),
    owner=SALES,
    valid_from=SINCE,
)

package = agent_package(
    "one-customer",
    version="1.0.0",
    title="One customer in three systems",
    description="How the numbers of three systems become one customer, which system counts for which field, and the words that the company uses.",
    owner=SALES,
    parts=[
        customer,
        line_of_order,
        plant,
        turnover,
        credit_given,
        ask_company,
        freight_share,
        depots_in_use,
        customer_plant,
        invoice_customer,
        invoice_order_line,
        plant_parcel,
        *words,
    ],
)
