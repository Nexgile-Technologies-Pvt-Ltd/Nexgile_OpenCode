"""packages/agent-spec/fixtures/v1/client-by-name in Python: one customer in two sources that have no number in common, and the match that finds which one is which."""

from __future__ import annotations

from nexgile_adk import agent_package, all_rows, approved, business_object, connection, data, person, questions, role, source, things

SALES = role("sales-head")
SINCE = "2027-01-01"
COUNTED = "2027-01-04T09:00:00Z"
SHOW: list[data.ColumnRight] = ["show"]
JOIN: list[data.ColumnRight] = ["show", "join"]
GROUP_JOIN: list[data.ColumnRight] = ["show", "group", "join"]

crm = connection("crm", "sql", title="The CRM", access="itself")
support = connection("support", "sql", title="The support system", access="itself")

account = business_object(
    "account",
    title="Accounts of the CRM",
    description="The companies with which the sales people talk.",
    table="accounts",
    key=["account_no"],
    fields={
        "account_no": data.field(data.text(title="Account number", description="Such as C-004711."), agents_may=JOIN),
        "company": data.field(data.text(title="Company"), agents_may=JOIN),
        "town": data.field(data.text(title="Town"), agents_may=GROUP_JOIN),
        "updated_on": data.field(data.date(title="Changed on"), agents_may=SHOW),
    },
    questions=questions(crm, rows=[all_rows(SALES)]),
    state="approved",
    source=source("database", "crm", place="accounts"),
    owner=SALES,
    valid_from=SINCE,
)
caller = business_object(
    "caller",
    title="Callers of the support",
    description="The companies that have called at least once, as the support wrote them down.",
    table="support.callers",
    key=["id"],
    fields={
        "id": data.field(data.integer(title="Number of the caller", description="A number of the support alone."), agents_may=JOIN),
        "name": data.field(data.text(title="Name"), agents_may=JOIN),
        "town": data.field(data.text(title="Town"), agents_may=GROUP_JOIN),
        "changed_on": data.field(data.date(title="Changed on"), agents_may=SHOW),
    },
    questions=questions(support, rows=[all_rows(SALES)]),
    state="approved",
    source=source("database", "support", place="support.callers"),
    owner=SALES,
    valid_from=SINCE,
)
callers_and_accounts = things.match(
    "callers-and-accounts",
    title="Callers and accounts",
    description="The same company writes its name in two ways when it calls and when it buys. "
    "Nobody typed the number of its account into the support system.",
    from_=things.side(caller, changed="changed_on"),
    to=things.side(account, changed="updated_on"),
    compare=[things.compared("name", ["name"], ["company"]), things.compared("town", ["town"], ["town"])],
    sure="0.9",
    look="0.55",
    state="approved",
    source=source("person", "The head of the support", quote="We look them up by their name and their town."),
    owner=SALES,
    valid_from=SINCE,
    company_map=COUNTED,
    approved=approved(person("mia@acme.test"), COUNTED, f"sha256:{'0123456789abcdef' * 4}", tested=True),
)
customer = things.thing(
    "customer",
    title="Customer",
    description="A company with which the sales people have talked. Support knows some of them too, without their number.",
    in_={
        "crm": things.part(account, "account_no", fields={"name": "company"}),
        "support": things.part(caller, "id", match=callers_and_accounts),
    },
    leading="crm",
    leads={"name": "crm", "town": "crm"},
    state="approved",
    source=source("person", "The head of the support"),
    owner=SALES,
    valid_from=SINCE,
)

package = agent_package(
    "client-by-name",
    version="1.0.0",
    title="A client whom only the name tells",
    description="How a client of the support becomes a customer of the CRM, although the two systems have no number in common.",
    owner=SALES,
    parts=[customer],
)
