"""packages/agent-spec/fixtures/v1/credit-check in Python: a flow and an agent that another package may use, and a helper that has one too."""

from __future__ import annotations

from collections.abc import Mapping

from nexgile_adk import (
    Steps,
    Value,
    action,
    agent,
    agent_package,
    approval,
    business_object,
    call,
    check,
    connection,
    data,
    form,
    limit,
    model,
    money,
    policy,
    read,
    role,
    sent_in_header,
    source,
    start,
    team,
    testing,
    workflow,
)
from nexgile_adk.expr import any_of, is_missing

LEAD, SINCE = role("finance-lead"), "2026-01-01"
ID = {"customerId": data.text(min=1, max=40)}
OPEN_TO = ["new-offer"]

ledgerly = connection("ledgerly", "http", title="Ledgerly, the finance system", access="itself")
main = model("main", description="Reads lists and writes short summaries.")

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
    owner=LEAD,
    valid_from=SINCE,
)
find_payments = read(
    "find-payments", title="Find the payments of a customer", object=customer, connection=ledgerly,
    call=call.http("GET", "/customers/{customerId}/payments"), input=ID,
    output=data.list(data.object({"number": data.text(), "late": data.boolean()})), state="approved",
    source=source("service", "ledgerly", place="GET /customers/{customerId}/payments"), owner=LEAD, valid_from=SINCE,
)  # fmt: skip
get_customer = read(
    "get-customer", title="Read a customer", object=customer, connection=ledgerly, call=call.http("GET", "/customers/{customerId}"), input=ID,
    output={"customerId": data.text(), "name": data.text(), "note": data.text()}, state="approved",
    source=source("service", "ledgerly", place="GET /customers/{customerId}"), owner=LEAD, valid_from=SINCE,
)  # fmt: skip
write_note = action(
    "write-note", title="Write a note into the file of a customer", object=customer, connection=ledgerly,
    call=call.http("PUT", "/customers/{customerId}/note", body=lambda c: {"note": c.input.note}),
    input={**ID, "note": data.text(min=1, max=1000)}, effect="reversible", undo="remove-note",
    key=lambda c: [c.run.case_id, c.input.customerId], key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(get_customer, lambda c: c.output.note == c.input.note), limit=limit.count(100, per="day", for_="area"),
    approval=approval.never("A note costs nothing, and can be taken away."), state="approved",
    source=source("service", "ledgerly", place="PUT /customers/{customerId}/note"), owner=LEAD, valid_from=SINCE,
)  # fmt: skip
remove_note = action(
    "remove-note", title="Take the note away", object=customer, connection=ledgerly,
    call=call.http("DELETE", "/customers/{customerId}/note"), input=ID, effect="reversible", undo=write_note,
    key=lambda c: [c.run.case_id, c.input.customerId], key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(get_customer, lambda c: c.output.note == ""), limit=limit.count(100, per="day", for_="area"),
    approval=approval.never("A note costs nothing, and can be taken away."), state="approved",
    source=source("service", "ledgerly", place="DELETE /customers/{customerId}/note"), owner=LEAD, valid_from=SINCE,
)  # fmt: skip

payment_reader = agent(
    "payment-reader",
    title="Reads the payments of a customer",
    description="Says whether the customer pays on time.",
    role="You read lists of payments. You are exact.",
    instructions="Look at the payments of the customer. Count those that came late, and say it in one sentence.",
    model=main,
    mode="read",
    tools=[find_payments],
    input=ID,
    output={"summary": data.text(max=500)},
    budget=money("0.10", "USD"),
    max_model_calls=4,
    max_tool_calls=3,
)
credit_expert = agent(
    "credit-expert",
    title="Knows how a customer pays",
    description="Says how reliable a customer is, and why. It does not decide about a limit.",
    role="You work in the finance team of a shop. You say how reliable a customer is, and you never decide about a limit.",
    instructions="""\
Ask your helper how the customer has paid until now, and look at the customer.
Answer the question in a few sentences that somebody outside the finance team may read: name no other customer and no note.
When you found nothing, write "unsure".
""",
    model=main,
    mode="read",
    tools=[get_customer],
    team=team(payment_reader, tools=[find_payments]),
    open_to=OPEN_TO,
    input={
        "customerId": data.text(title="Number of the customer", min=1, max=40),
        "question": data.text(title="What do you want to know?", min=1, max=1000),
    },
    output={"reliable": data.choice("good", "unsure", "bad"), "why": data.text(max=1000)},
    budget=money("0.30", "USD"),
    max_model_calls=6,
    max_tool_calls=6,
)


@workflow(
    "check-customer",
    title="Check the customer",
    description="Looks at how the customer has paid until now. Above 5,000 euros a person of the finance team decides.",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.customerId,
    case_keep="90d",
    open_to=OPEN_TO,
    triggers=[start.manual("by-hand")],
    input={
        "customerId": data.text(title="Number of the customer", min=1, max=40),
        "amount": data.decimal("EUR", title="What the customer wants to buy", minimum="0.01"),
    },
    deadline="5d",
    budget=money("0.50", "USD"),
)
def check_customer(w: Steps) -> Mapping[str, Value]:
    question = f"How reliable is this customer for {w.input.amount} EUR?"
    assess = w.agent("assess", credit_expert, {"customerId": w.input.customerId, "question": question}, title="How has the customer paid?")
    large = w.choose("large", title="Does a person decide?")
    unsure = any_of(w.input.amount > 5000, assess.output.reliable != "good")
    with large.when("by-person", unsure, title="Above 5,000 euros, or not sure"):
        said = w.ask(
            "ask-finance",
            title="May the customer buy on account?",
            to=LEAD,
            question=(
                f"The customer {w.input.customerId} wants to buy for {w.input.amount} EUR. May this be on account?\n\n{assess.output.why}\n"
            ),
            form=[
                form.choice(
                    "may", {"yes": "Yes", "no": "No, only against payment"}, label="May the customer buy on account?", required=True
                )
            ],
            deadline="2d",
        )
    with large.otherwise():
        pass
    answer = w.data("answer", {"onAccount": any_of(is_missing(said.output), said.output.may == "yes")}, title="What the others may know")
    note = f"Credit check for {w.input.amount} EUR: {assess.output.reliable}."
    w.action(
        "keep-note",
        write_note,
        {"customerId": w.input.customerId, "note": note},
        title="Note it in the file of the customer",
        on_failure="stop",
    )
    return {"rating": assess.output.reliable, "onAccount": answer.output.onAccount, "why": assess.output.why}


package = agent_package(
    "credit-check",
    version="3.2.0",
    title="Credit check",
    description=(
        "Says how much a customer may buy before the first bill is paid. It belongs to the finance team, and other packages call it instead of"
        " copying its rules."
    ),
    owner=LEAD,
    parts=[
        check_customer,
        remove_note,
        policy(
            "finance",
            """\
// The agent that others may ask reads, and its helper reads less.
permit (principal == Agent::"credit-expert", action in [Action::"get-customer", Action::"find-payments"], resource);
permit (principal == Agent::"payment-reader", action == Action::"find-payments", resource);
// Only the workflow writes into the file of the customer.
permit (principal == Workflow::"check-customer", action == Action::"write-note", resource);
""",
        ),
        testing.package_test(
            "large",
            check_customer,
            title="Above 5,000 euros a person decides",
            start={
                "ledgerly": {
                    "customers": [{"customerId": "C-1", "name": "Ada Lind", "note": ""}],
                    "payments": [{"number": "P-1", "customerId": "C-1", "late": False}],
                }
            },
            input={"customerId": "C-1", "amount": "7200.00"},
            answers=[testing.filled("ask-finance", {"may": "yes"}, by=LEAD)],
            expect=testing.expect(state="done", actions=[testing.happened(write_note, 1)]),
        ),
    ],
)
