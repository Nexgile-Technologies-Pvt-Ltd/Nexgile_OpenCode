"""packages/agent-spec/fixtures/v1/new-offer in Python: a package that uses a flow and an agent of ./credit_check.py, by what it expects of them."""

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
    limit,
    model,
    money,
    other_agent,
    other_workflow,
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
from nexgile_adk.expr import all_of

SALES, SINCE = role("sales-lead"), "2026-01-01"
ID = {"enquiryId": data.text(min=1, max=40)}
CUSTOMER = data.text(min=1, max=40)
STATE = data.choice("none", "draft", "sent")

# --- What this package uses of the finance team ---------------------------------------------------------------------------------------------

check_customer = other_workflow(
    "credit-check",
    "check-customer",
    release="^3.2",
    input={"customerId": CUSTOMER, "amount": data.decimal("EUR", minimum="0.01")},
    output={"onAccount": data.boolean(title="May the customer buy on account?")},
    # it writes a note into the file of the customer
    changes=True,
)
credit_expert = other_agent(
    "credit-check",
    "credit-expert",
    release="^3.2",
    input={"customerId": CUSTOMER, "question": data.text(min=1, max=500)},
    output={"why": data.text()},
)

# --- Its own part -------------------------------------------------------------------------------------------------------------------------

offerly = connection("offerly", "http", title="Offerly, the system of the sales team", access="itself")
main = model("main", description="Writes short letters to customers.")

offer = business_object(
    "offer",
    description="What the shop offers to a customer who has asked.",
    key=["enquiryId"],
    fields={"enquiryId": data.text(title="Number of the enquiry"), "text": data.text(), "state": STATE},
    state="approved",
    source=source("service", "offerly", place="GET /offers/{enquiryId}"),
    owner=SALES,
    valid_from=SINCE,
)
get_offer = read(
    "get-offer", title="Read an offer", object=offer, connection=offerly, call=call.http("GET", "/offers/{enquiryId}"), input=ID,
    output={"enquiryId": data.text(), "text": data.text(), "state": STATE}, state="approved",
    source=source("service", "offerly", place="GET /offers/{enquiryId}"), owner=SALES, valid_from=SINCE,
)  # fmt: skip
save_offer = action(
    "save-offer", title="Save an offer as a draft", object=offer, connection=offerly,
    call=call.http("PUT", "/offers/{enquiryId}", body=lambda c: {"text": c.input.text, "state": "draft"}),
    input={**ID, "text": data.text(min=1, max=4000)}, effect="reversible", undo="remove-offer",
    key=lambda c: [c.run.case_id, c.input.enquiryId], key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(get_offer, lambda c: all_of(c.output.state == "draft", c.output.text == c.input.text)),
    limit=limit.count(200, per="day", for_="area"),
    approval=approval.never("A draft reaches nobody. A person of the sales team sends it."), state="approved",
    source=source("service", "offerly", place="PUT /offers/{enquiryId}"), owner=SALES, valid_from=SINCE,
)  # fmt: skip
remove_offer = action(
    "remove-offer", title="Take a draft away", object=offer, connection=offerly, call=call.http("DELETE", "/offers/{enquiryId}"),
    input=ID, effect="reversible", undo=save_offer, key=lambda c: [c.run.case_id, c.input.enquiryId],
    key_sent_as=sent_in_header("Idempotency-Key"), check=check(get_offer, lambda c: c.output.state == "none"),
    limit=limit.count(200, per="day", for_="area"), approval=approval.never("A draft reaches nobody."), state="approved",
    source=source("service", "offerly", place="DELETE /offers/{enquiryId}"), owner=SALES, valid_from=SINCE,
)  # fmt: skip

writer = agent(
    "writer",
    title="Writes offers",
    role="You work in the sales team of a shop, and write offers that people like to read.",
    instructions="""\
Write an offer for what the customer wants. With "onAccount" the customer pays within 30 days, and without it before we deliver.
When you are not sure how to say why somebody has to pay first, ask the credit expert of the finance team, and never name a reason that it did not give.
""",
    model=main,
    mode="read",
    team=team(credit_expert),
    input={
        "customerId": CUSTOMER,
        "wishes": data.text(max=4000),
        "onAccount": data.boolean(title="May the customer buy on account?"),
    },
    output={"text": data.text(max=4000)},
    budget=money("0.60", "USD"),
    max_model_calls=8,
    max_tool_calls=4,
)


@workflow(
    "new-offer",
    title="Write an offer",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.enquiryId,
    case_keep="90d",
    triggers=[start.manual("by-hand")],
    input={
        "enquiryId": data.text(title="Number of the enquiry", min=1, max=40),
        "customerId": data.text(title="Number of the customer", min=1, max=40),
        "total": data.decimal("EUR", title="Sum of the lines", minimum="0.01"),
        "wishes": data.text(title="What the customer wants", max=4000),
    },
    deadline="10d",
    budget=money("2.00", "USD"),
)
def new_offer(w: Steps) -> Mapping[str, Value]:
    asked = {"customerId": w.input.customerId, "amount": w.input.total}
    checked = w.workflow("check-customer", check_customer, asked, title="Check the customer", on_failure="stop")
    given = {"customerId": w.input.customerId, "wishes": w.input.wishes, "onAccount": checked.output.onAccount}
    written = w.agent("write", writer, given, title="Write the offer")
    w.action(
        "save", save_offer, {"enquiryId": w.input.enquiryId, "text": written.output.text}, title="Save it as a draft", on_failure="stop"
    )
    return {"onAccount": checked.output.onAccount}


package = agent_package(
    "new-offer",
    version="1.0.0",
    title="An offer for an enquiry",
    description="Checks the customer with the finance team, writes the offer, and lets a person send it.",
    owner=SALES,
    parts=[
        new_offer,
        remove_offer,
        policy(
            "sales",
            """\
// The workflow saves the draft. No agent writes into the system of the sales team.
permit (principal == Workflow::"new-offer", action == Action::"save-offer", resource);
""",
        ),
        testing.package_test(
            "pays-first",
            new_offer,
            title="Finance says no, so the customer pays before we deliver",
            start={"offerly": {"offers": []}},
            input={
                "enquiryId": "E-1042", "customerId": "C-1", "total": "7200.00",
                "wishes": "Twelve oak tables, 160 by 80, before the end of March.",
            },
            # what the finance team answers, without asking it: it takes two hours, because a person decides there
            others=[
                testing.other(check_customer, {"onAccount": False}, with_={"customerId": "C-1"}, takes="2h"),
                testing.other(credit_expert, {"why": "Two of the last ten payments came late."}),
            ],
            expect=testing.expect(state="done", actions=[testing.happened(save_offer, 1)]),
        ),
        testing.package_test(
            "finance-away",
            new_offer,
            title="Without the check of the finance team there is no offer",
            start={"offerly": {"offers": []}},
            input={"enquiryId": "E-1043", "customerId": "C-2", "total": "90.00", "wishes": "One lamp."},
            others=[testing.other(check_customer, refused=("budget_used_up", "The budget of this case is used up."))],
            expect=testing.expect(state="failed", actions=[testing.happened(save_offer, 0)]),
        ),
    ],
)  # fmt: skip
