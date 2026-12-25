"""A customer asks for money back: an agent reads the letter, a rule decides, and the refund is booked.

The same package as packages/agent-spec/fixtures/v1/refund, in Python. A test compares both. To write its files::

    uv run python examples/refund/refund.py dist/refund
"""

import sys
from collections.abc import Mapping
from pathlib import Path

from nexgile_adk import (
    Steps,
    Value,
    action,
    agent,
    agent_package,
    approval,
    build,
    business_object,
    call,
    check,
    connection,
    data,
    decide,
    decides_about,
    form,
    limit,
    model,
    money,
    policy,
    read,
    retry,
    role,
    rule,
    sent_in_header,
    skill,
    source,
    start,
    testing,
    workflow,
)
from nexgile_adk.expr import decimal

FINANCE = role("finance-head")
ledgerly = connection("ledgerly", "http", title="Ledgerly, the finance system", access="itself")

# --- The business map ---------------------------------------------------------------------------------------------------------------------

invoice = business_object(
    "invoice",
    description="What a customer has to pay, or has paid.",
    key=["invoiceId"],
    fields={
        "invoiceId": data.text(title="Number of the invoice"),
        "customerId": data.text(title="Number of the customer"),
        "amount": data.decimal("EUR"),
        "status": data.choice("open", "paid", "refunded"),
    },
    state="approved",
    source=source("service", "ledgerly", place="GET /invoices/{invoiceId}"),
    owner=FINANCE,
    valid_from="2027-01-01",
)

get_invoice = read(
    "get-invoice",
    title="Read an invoice",
    object=invoice,
    connection=ledgerly,
    call=call.http("GET", "/invoices/{invoiceId}"),
    input={"invoiceId": data.text(min=1, max=40)},
    output={
        "invoiceId": data.text(),
        "customerId": data.text(optional=True),
        "amount": data.decimal("EUR"),
        "status": data.choice("open", "paid", "refunded"),
    },
    state="approved",
    source=source("service", "ledgerly", place="GET /invoices/{invoiceId}"),
    owner=FINANCE,
    valid_from="2027-01-01",
)

get_refund = read(
    "get-refund",
    title="Read the refund of an invoice",
    connection=ledgerly,
    call=call.http("GET", "/refunds"),
    input={"invoiceId": data.text(min=1, max=40)},
    output={"refundId": data.text(optional=True), "status": data.choice("none", "booked")},
    state="approved",
    source=source("service", "ledgerly", place="GET /refunds"),
    owner=FINANCE,
    valid_from="2027-01-01",
)

refund_allowed = rule(
    "refund-allowed",
    title="When a refund is allowed",
    description="Only a paid invoice can be refunded, and at most 5,000 euros. Everything else goes to a person in finance.",
    input={"amount": data.decimal("EUR"), "status": data.choice("open", "paid", "refunded")},
    output={"allowed": data.boolean(), "reason": data.text()},
    decided=decide.table(
        [
            decide.row(
                "paid",
                when={"status": "paid", "amount": decide.range_of(at_most="5000.00")},
                then={"allowed": True, "reason": "The invoice is paid."},
            ),
            decide.row(
                "too-much",
                when={"status": "paid", "amount": decide.range_of(more="5000.00")},
                then={"allowed": False, "reason": "Finance decides about more than 5000 euros."},
            ),
            decide.row(
                "not-paid", when={"status": ["open", "refunded"]}, then={"allowed": False, "reason": "There is nothing to give back."}
            ),
        ],
        fits="one",
    ),
    state="approved",
    source=source("document", "refund-policy.pdf", place="page 2", quote="Only paid invoices can be refunded."),
    owner=FINANCE,
    valid_from="2027-01-01",
    valid_until="2027-12-31",
)

book_refund = action(
    "book-refund",
    title="Book a refund",
    object=invoice,
    connection=ledgerly,
    call=call.http("POST", "/refunds"),
    input={"invoiceId": data.text(min=1, max=40), "amount": data.decimal("EUR", minimum="0.01")},
    output={"refundId": data.text()},
    effect="final",
    key=lambda c: [c.run.case_id, c.input.invoiceId],
    key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(get_refund, lambda c: c.output.status == "booked"),
    limit=limit.sum("amount", money("5000.00", "EUR"), per="day", for_="agent"),
    approval=approval.needed(
        when=lambda c: decimal(c.input.amount) > 500, by=role("finance-lead"), deadline="48h", stand_in=role("finance-head")
    ),
    state="approved",
    source=source("document", "refund-policy.pdf", quote="Refunds above 500 euros need a second person."),
    owner=FINANCE,
    valid_from="2027-01-01",
)

# --- The agent ----------------------------------------------------------------------------------------------------------------------------

reserve = model("reserve", description="Used when the main model cannot be reached.")
main = model("main", description="Reads letters and fills in a form.", reserve=reserve)

letter_reader = agent(
    "letter-reader",
    title="Reads the letter of the customer",
    role="You work in the finance team of a shop. You prepare refunds, and you never decide about them.",
    instructions="""\
Read the letter of the customer.

1. Find the invoice with the tool read:get-invoice. Use the number from the letter.
2. Write down the amount that the customer wants back, and the reason in one word.
3. When the letter names no amount, take the whole amount of the invoice.

Do not promise anything to the customer.
""",
    model=main,
    mode="read",
    tools=[get_invoice],
    knows=[invoice],
    skills=[
        skill(
            "refund-letters",
            "How customers write about refunds. Read it before you decide what a letter asks for.",
            Path("refund_letters.md"),
        )
    ],
    input={"invoiceId": data.text(max=40), "letter": data.text(max=20_000)},
    output={"amount": data.decimal("EUR", minimum="0.01"), "reason": data.choice("broken", "late", "wrong-item", "other")},
    budget=money("0.20", "EUR"),
    max_model_calls=8,
    max_tool_calls=5,
    timeout="5m",
)

# --- The workflow -------------------------------------------------------------------------------------------------------------------------


@workflow(
    "refund",
    title="Refund a customer",
    time_zone="Europe/Berlin",
    # Two letters about one invoice are one case.
    case_key=lambda c: c.input.invoiceId,
    case_keep="30d",
    triggers=[start.manual("by-hand"), start.api("from-mailbox", at_once=10)],
    input={"invoiceId": data.text(min=1, max=40), "letter": data.text(max=20_000)},
    deadline="10d",
    decides_about=decides_about(
        "the customer who wrote the letter",
        review_by=role("finance-head"),
        how="Write to the finance department of the shop within 30 days. Say why you think that the decision is wrong.",
    ),
)
def refund(w: Steps) -> Mapping[str, Value]:
    letter = w.agent(
        "read-letter",
        letter_reader,
        {"invoiceId": w.input.invoiceId, "letter": w.input.letter},
        title="Read the letter",
        retry=retry(2, "10s", errors="any_error"),
    )
    found = w.read("invoice", get_invoice, {"invoiceId": w.input.invoiceId}, title="Look at the invoice")
    verdict = w.rule(
        "decide", refund_allowed, {"amount": letter.output.amount, "status": found.output.status}, title="Is the refund allowed?"
    )
    allowed = w.choose("allowed", title="Allowed or not")
    with allowed.when("yes-book", verdict.output.allowed, title="The refund is allowed"):
        booked = w.action("book", book_refund, {"invoiceId": w.input.invoiceId, "amount": letter.output.amount}, title="Book the refund")
        with booked.on_failure(then="stop"):
            w.ask(
                "ask-finance",
                title="Ask finance what to do",
                to=role("finance-lead"),
                question=f"The refund for invoice {w.input.invoiceId} was not booked. What happens now?",
                form=[form.text("note", label="What happens now?", required=True, max_length=1000)],
                deadline="48h",
                stand_in=role("finance-head"),
            )
        w.end("booked", title="The refund is booked", message=f"You get {letter.output.amount} euros back.")
    with allowed.otherwise():
        w.end("refused", title="No refund", message=f"You do not get the money back. {verdict.output.reason}")
    return {"refundId": booked.output.refundId}


# --- The tests ----------------------------------------------------------------------------------------------------------------------------


def one_invoice(number: str, amount: str) -> Mapping[str, Value]:
    return {"ledgerly": {"invoices": [{"invoiceId": number, "customerId": "C-1", "amount": amount, "status": "paid"}]}}


small_refund = testing.package_test(
    "small-refund",
    refund,
    title="A small refund is booked without a person",
    start=one_invoice("INV-1", "120.00"),
    input={"invoiceId": "INV-1", "letter": "The lamp arrived broken. I want my money back."},
    expect=testing.expect(
        result="booked",
        actions=[testing.happened(book_refund, 1)],
        systems=[testing.shows(get_refund, lambda c: c.output.status == "booked", with_={"invoiceId": "INV-1"})],
    ),
)

large_refund_refused = testing.package_test(
    "large-refund-refused",
    refund,
    title="Above 500 euros a person decides, and a no is a no",
    start=one_invoice("INV-2", "900.00"),
    input={"invoiceId": "INV-2", "letter": "The sofa arrived three weeks late. I want my money back."},
    answers=[
        testing.answer("book", "no", by=role("finance-lead"), reason="The delay was agreed."),
        testing.filled("ask-finance", {"note": "We told the customer why."}, by=role("finance-lead")),
    ],
    expect=testing.expect(state="failed", actions=[testing.happened(book_refund, 0)]),
)

package = agent_package(
    "refund",
    version="1.0.0",
    title="Refund a customer",
    description="A customer asks for money back. An agent reads the letter, a rule decides, and the refund is booked.",
    owner=FINANCE,
    parts=[refund, policy("refund", Path("refund.cedar")), small_refund, large_refund_refused],
)

if __name__ == "__main__":
    built = build(package)
    built.write(sys.argv[1])
    print(built.digest)
