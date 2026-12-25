"""packages/agent-spec/fixtures/v1/credit in Python: an agent that asks four helpers, and a budget for the whole case."""

from __future__ import annotations

from nexgile_adk import (
    Agent,
    Read,
    Steps,
    action,
    agent,
    agent_package,
    approval,
    business_object,
    call,
    check,
    connection,
    data,
    decide,
    form,
    helper,
    limit,
    model,
    money,
    policy,
    read,
    role,
    rule,
    sent_in_header,
    source,
    start,
    team,
    testing,
    workflow,
)

HEAD, SINCE = role("finance-head"), "2027-01-01"
ID = {"customerId": data.text(min=1, max=40)}
LIMIT = data.decimal("EUR", minimum="0.01")
RELIABLE = data.choice("good", "unsure", "bad")

ledgerly = connection("ledgerly", "http", title="Ledgerly, the finance system", access="itself")
main = model("main", description="Reads lists and writes short summaries.")

# --- The business map ---------------------------------------------------------------------------------------------------------------------

customer = business_object(
    "customer",
    description="Who buys from the shop.",
    key=["customerId"],
    fields={
        "customerId": data.text(title="Number of the customer"),
        "name": data.field(data.text(), personal=True),
        "note": data.text(title="What the finance team noted"),
    },
    state="approved",
    source=source("service", "ledgerly", place="GET /customers/{customerId}"),
    owner=HEAD,
    valid_from=SINCE,
)


def find(what: str, **fields: data.Shape) -> Read:
    path = f"/customers/{{customerId}}/{what}"
    return read(
        f"find-{what}", title=f"Find the {what} of a customer", object=customer, connection=ledgerly, call=call.http("GET", path),
        input=ID, output=data.list(data.object(fields)), state="approved", source=source("service", "ledgerly", place=f"GET {path}"), owner=HEAD, valid_from=SINCE,
    )  # fmt: skip


find_payments = find("payments", number=data.text(), late=data.boolean())
find_orders = find("orders", number=data.text(), state=data.choice("open", "done"))
find_letters = find("letters", number=data.text(), text=data.text(max=5000))
get_customer = read(
    "get-customer",
    title="Read a customer",
    object=customer,
    connection=ledgerly,
    call=call.http("GET", "/customers/{customerId}"),
    input=ID,
    output={"customerId": data.text(), "name": data.text(), "note": data.text()},
    state="approved",
    source=source("service", "ledgerly", place="GET /customers/{customerId}"),
    owner=HEAD,
    valid_from=SINCE,
)

write_note = action(
    "write-note",
    title="Write a note into the file of a customer",
    object=customer,
    connection=ledgerly,
    call=call.http("PUT", "/customers/{customerId}/note", body=lambda c: {"note": c.input.note}),
    input={**ID, "note": data.text(min=1, max=1000)},
    effect="reversible",
    undo="remove-note",
    key=lambda c: [c.run.case_id, c.input.customerId],
    key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(get_customer, lambda c: c.output.note == c.input.note),
    limit=limit.count(100, per="day", for_="area"),
    approval=approval.never("A note costs nothing, and can be taken away."),
    state="approved",
    source=source("service", "ledgerly", place="PUT /customers/{customerId}/note"),
    owner=HEAD,
    valid_from=SINCE,
)
remove_note = action(
    "remove-note",
    title="Take the note away",
    object=customer,
    connection=ledgerly,
    call=call.http("DELETE", "/customers/{customerId}/note"),
    input=ID,
    effect="reversible",
    undo=write_note,
    key=lambda c: [c.run.case_id, c.input.customerId],
    key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(get_customer, lambda c: c.output.note == ""),
    limit=limit.count(100, per="day", for_="area"),
    approval=approval.never("A note costs nothing, and can be taken away."),
    state="approved",
    source=source("service", "ledgerly", place="DELETE /customers/{customerId}/note"),
    owner=HEAD,
    valid_from=SINCE,
)

who_decides = rule(
    "who-decides",
    title="Who decides about a credit limit",
    input={"limit": LIMIT, "reliable": RELIABLE},
    output={"by": data.choice("rule", "person")},
    decided=decide.table(
        [decide.row("small", when={"limit": decide.range_of(at_most="1000.00"), "reliable": "good"}, then={"by": "rule"})],
        fits="first",
        otherwise={"by": "person"},
    ),
    state="approved",
    source=source("document", "finance-handbook.pdf", place="page 7"),
    owner=HEAD,
    valid_from=SINCE,
)

# --- The team -----------------------------------------------------------------------------------------------------------------------------


def looks_at(what: str, tool: Read, description: str, count: str, counted: str, about: str) -> Agent:
    return agent(
        what, title=f"Looks at the {what}", description=description, role="You work in the finance team of a shop.",
        instructions=f"Read the {what} of the customer with the tool read:find-{what}. Count {counted}.\n", model=main, mode="read", tools=[tool],
        input=ID, output={count: data.integer(minimum=0, description=about), "summary": data.text(max=1000)},
        budget=money("0.40", "USD"), max_model_calls=6, max_tool_calls=5,
    )  # fmt: skip


payments = looks_at(
    "payments", find_payments, "Says how often a customer paid late.", "late", "the late ones", "How many payments were late."
)
orders = looks_at("orders", find_orders, "Says how much a customer orders.", "open", "those that are open", "How many orders are open.")
letters = looks_at(
    "letters", find_letters, "Says what a customer wrote to us.", "complaints", "the complaints", "How many letters are complaints."
)
clerk = agent(
    "clerk",
    title="Keeps the file of the customer",
    description="Writes one note into the file of a customer.",
    role="You work in the finance team of a shop. You are exact.",
    instructions=(
        "Look at the customer with the tool read:get-customer. Write the note with the tool action:write-note, once, and change nothing in its words.\n"
    ),
    model=main,
    mode="act",
    tools=[get_customer, write_note],
    input={**ID, "note": data.text(min=1, max=1000)},
    output={"written": data.boolean()},
    budget=money("0.40", "USD"),
    max_model_calls=6,
    max_tool_calls=5,
)
lead = agent(
    "lead",
    title="Finds out how reliable a customer is",
    description="Asks four helpers and puts together what they found. It does not decide about the limit.",
    role="You work in the finance team of a shop. You find out how reliable a customer is, and you never decide about a credit limit.",
    instructions="""\
A customer wants a higher credit limit. Ask your helpers about the payments, the orders and the letters of this customer.
Then let the clerk write a note with what you found into the file of the customer.
Say at the end how reliable the customer is, and why. When a helper found nothing or failed, write "unsure".
""",
    model=main,
    mode="act",
    team=team(
        payments,
        orders,
        letters,
        helper(clerk, hands_over=[customer]),
        tools=[find_payments, find_orders, find_letters, get_customer, write_note],
        at_once=3,
    ),
    input=ID,
    output={"reliable": RELIABLE, "why": data.text(max=2000)},
    budget=money("2.00", "USD"),
    max_model_calls=10,
    max_tool_calls=20,
)

# --- The workflow -------------------------------------------------------------------------------------------------------------------------


@workflow(
    "credit",
    title="Raise a credit limit",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.requestId,
    case_keep="90d",
    triggers=[start.manual("by-hand")],
    input={"requestId": data.text(min=1, max=40), **ID, "limit": LIMIT},
    deadline="10d",
    budget=money("3.00", "USD"),
    budget_tokens=5_000_000,
)
def credit(w: Steps) -> None:
    assess = w.agent("assess", lead, {"customerId": w.input.customerId}, title="How reliable is the customer?")
    who = w.rule("who", who_decides, {"limit": w.input.limit, "reliable": assess.output.reliable}, title="Who decides?")
    decision = w.choose("decide", title="Decide")
    with decision.when("by-person", who.output.by == "person", title="A person decides"):
        ask = w.ask(
            "ask",
            title="Raise the limit?",
            to=role("finance-lead"),
            question=(
                f"The customer {w.input.customerId} wants a credit limit of {w.input.limit} EUR. What do you decide?\n\n{assess.output.why}\n"
            ),
            form=[form.choice("limit", {"raise": "Raise it", "leave": "Leave it"}, label="What happens with it?", required=True)],
            deadline="24h",
            stand_in=HEAD,
        )
        answered = w.choose("answered", title="What did the person say?")
        with answered.when("leave", ask.output.limit == "leave", title="Leave it"):
            w.end("refused", title="Refused")
        with answered.otherwise():
            w.end("allowed", title="Allowed")
    with decision.otherwise():
        w.end("allowed", id="small", title="Allowed")


package = agent_package(
    "credit",
    version="1.0.0",
    title="Raise the credit limit of a customer",
    description=(
        "Looks at the payments, the orders and the letters of a customer side by side, notes what it found, and lets a rule or a person decide."
    ),
    owner=HEAD,
    parts=[
        credit,
        remove_note,
        policy(
            "finance",
            """\
// Each helper reads what it is there for, and the agent that asks it needs the same right.
permit (principal == Agent::"payments", action == Action::"find-payments", resource);
permit (principal == Agent::"orders", action == Action::"find-orders", resource);
permit (principal == Agent::"letters", action == Action::"find-letters", resource);
permit (principal == Agent::"clerk", action in [Action::"get-customer", Action::"write-note"], resource);
permit (principal == Agent::"lead", action in [Action::"find-payments", Action::"find-orders", Action::"find-letters", Action::"get-customer", Action::"write-note"], resource);
""",
        ),
        testing.package_test(
            "small",
            credit,
            title="A reliable customer and a small limit need no person",
            start={"ledgerly": {"customers": [{"customerId": "C-1", "name": "Ada Lind", "note": ""}]}},
            input={"requestId": "L-1", "customerId": "C-1", "limit": "800.00"},
            expect=testing.expect(
                result="allowed",
                actions=[testing.happened(write_note, 1)],
                systems=[testing.shows(get_customer, lambda c: c.output.note != "", with_={"customerId": "C-1"})],
            ),
        ),
    ],
)
