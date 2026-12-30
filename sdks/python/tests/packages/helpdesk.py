"""packages/agent-spec/fixtures/v1/helpdesk in Python: an agent that people talk with, and no workflow around it."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Literal

from nexgile_adk import (
    Action,
    Agent,
    action,
    agent,
    agent_package,
    approval,
    business_object,
    call,
    chat,
    check,
    connection,
    data,
    document,
    history,
    limit,
    model,
    money,
    policy,
    read,
    role,
    sent_in_header,
    source,
    testing,
)

HEAD, LEAD, EMPLOYEE, SINCE = role("finance-head"), role("finance-lead"), role("employee"), "2026-01-01"
STATUS = data.choice("open", "paid", "refunded")
INVOICE_ID = data.text(title="Number of the invoice", min=1, max=40)

ledgerly = connection("ledgerly", "http", title="Ledgerly, the finance system", access="itself")
handbook = connection("handbook", "documents", title="The handbook of the shop", access="itself")
main = model(
    "main",
    description="Talks with people, and looks up what they ask for.",
    reserve=model("reserve", description="Used when the main model cannot be reached."),
)

invoice = business_object(
    "invoice",
    description="What a customer has to pay, or has paid.",
    key=["invoiceId"],
    fields={
        "invoiceId": data.text(title="Number of the invoice"),
        "customerId": data.text(title="Number of the customer"),
        "amount": data.decimal("EUR"),
        "status": STATUS,
    },
    state="approved",
    source=source("service", "ledgerly", place="GET /invoices/{invoiceId}"),
    owner=HEAD,
    valid_from=SINCE,
)

get_invoice = read(
    "get-invoice", title="Read an invoice", object=invoice, connection=ledgerly, call=call.http("GET", "/invoices/{invoiceId}"),
    input={"invoiceId": INVOICE_ID},
    output={"invoiceId": data.text(), "customerId": data.text(optional=True), "amount": data.decimal("EUR"), "status": STATUS},
    state="approved", source=source("service", "ledgerly", place="GET /invoices/{invoiceId}"), owner=HEAD, valid_from=SINCE,
)  # fmt: skip
get_refund = read(
    "get-refund", title="Read the refund of an invoice", connection=ledgerly, call=call.http("GET", "/refunds"),
    input={"invoiceId": data.text(min=1, max=40)}, output={"refundId": data.text(optional=True), "status": data.choice("none", "booked")},
    state="approved", source=source("service", "ledgerly", place="GET /refunds"), owner=HEAD, valid_from=SINCE,
)  # fmt: skip
FOUND = {
    "title": data.text(), "address": data.text(), "version": data.text(), "changed_at": data.text(nullable=True, optional=True),
    "place": data.text(), "text": data.text(),
}  # fmt: skip
find_rules = read(
    "find-rules", title="Look into the rules for returns", connection=handbook, call=call.search(lambda c: c.input.question, limit=5),
    use="explain", input={"question": data.text(title="What to look for", min=1, max=500)}, output=data.list(data.object(FOUND), max=5),
    state="approved", source=source("document", "returns.md"), owner=HEAD, valid_from=SINCE,
)  # fmt: skip


def refund(id: str, title: str, amount: data.Shape, most: str, asks: approval.Approval, quote: str) -> Action:
    return action(
        id, title=title, object=invoice, connection=ledgerly, call=call.http("POST", "/refunds"),
        input={"invoiceId": INVOICE_ID, "amount": amount}, output={"refundId": data.text()}, effect="final",
        key=lambda c: [c.input.invoiceId], key_sent_as=sent_in_header("Idempotency-Key"),
        check=check(get_refund, lambda c: c.output.status == "booked"),
        limit=limit.sum(lambda c: c.input.amount, money(most, "EUR"), per="day", for_="agent"), approval=asks,
        state="approved", source=source("document", "returns.md", quote=quote), owner=HEAD, valid_from=SINCE,
    )  # fmt: skip


def small_refund(own: str | approval.Alone) -> Action:
    """``own``: why whoever asks for it may say yes themselves, or why nobody else is asked."""
    return refund(
        "book-refund", "Book a refund", data.decimal("EUR", title="Amount", minimum="0.01", maximum="500.00"), "2000.00",
        approval.needed(by=EMPLOYEE, deadline="24h", stand_in=LEAD, own=own),
        "A refund of at most 500 euros is booked by whoever is asked for it.",
    )  # fmt: skip


SMALL = "Whoever asks for a small refund answers for it."
book_refund = small_refund(SMALL)
book_large_refund = refund(
    "book-large-refund", "Book a large refund", data.decimal("EUR", title="Amount", minimum="500.01"), "10000.00",
    approval.needed(by=LEAD, deadline="48h", stand_in=HEAD), "A larger refund needs the yes of the finance lead.",
)  # fmt: skip


def refunds_with(knows: Sequence[Literal["name", "email"]] | None = None, small: Action = book_refund) -> Agent:
    """``knows``: what the agent hears of the person beside their words. ``small``: the refund that it books by itself."""
    return agent(
        "refunds",
        description="Answers questions about invoices and returns, and books refunds.",
        role="You work at the help desk of the finance team of a shop. You are friendly and exact.",
        instructions="""\
Help the person with questions about invoices, returns and refunds. Look things up before you answer: invoices with
read:get-invoice, the rules for returns with read:find-rules. Say where each fact stands.

When somebody wants a refund, look at the invoice first. A refund of at most 500 euros is action:book-refund, a larger
one action:book-large-refund. Never promise a refund that is not booked.
""",
        model=main,
        mode="act",
        tools=[get_invoice, find_rules, small, book_large_refund],
        knows=[invoice],
        output={"answer": data.text(max=5000)},
        chat=chat(
            open_to=[EMPLOYEE],
            time_zone="Europe/Berlin",
            keep="30d",
            max_turns=100,
            budget=money("2.00", "EUR"),
            budget_tokens=400_000,
            history=history(last=8, older="summary", model=main),
            knows=knows,
            examples=[
                "Has the invoice inv-1001 been paid?",
                "A customer sends something back. What are the rules?",
                "Please refund 24.80 EUR for the invoice inv-1001.",
            ],
        ),
        budget=money("0.20", "EUR"),
        max_model_calls=12,
    )


refunds = refunds_with()


def invoices(number: str, amount: str) -> dict[str, dict[str, list[dict[str, str]]]]:
    return {"ledgerly": {"invoices": [{"invoiceId": number, "customerId": "C-1", "amount": amount, "status": "paid"}]}}


POLICY = """\
// The help desk looks things up.
permit (
  principal == Agent::"refunds",
  action in [Action::"get-invoice", Action::"find-rules"],
  resource
);

// It books refunds, and a person says yes to each of them.
permit (
  principal == Agent::"refunds",
  action in [Action::"book-refund", Action::"book-large-refund"],
  resource
);

// In a conversation it works for the person who talks with it, so that person needs the same rights.
permit (
  principal in Role::"employee",
  action in [Action::"get-invoice", Action::"find-rules", Action::"book-refund", Action::"book-large-refund"],
  resource
);
"""
returns = document(
    "returns",
    "Returns and refunds",
    """\
# Returns and refunds

## How long

A lamp can be returned within 30 days. After that it can be exchanged, and no money is given back.

## Who books a refund

A refund of at most 500 euros is booked by whoever is asked for it. A larger refund needs the yes of the finance lead.

## Broken goods

Goods that arrive broken are refunded in full, also after 30 days. The customer sends a picture.
""",
)

package = agent_package(
    "helpdesk",
    version="1.0.0",
    title="Help desk for refunds",
    description=(
        "Employees ask about invoices and about the rules for returns. The agent looks it up, says where it stands, and books a refund when"
        " somebody says yes."
    ),
    owner=HEAD,
    parts=[
        refunds,
        policy("helpdesk", POLICY),
        returns,
        testing.package_test(
            "says-where-it-stands",
            refunds,
            title="The agent alone looks at the invoice before it answers",
            start=invoices("INV-1", "120.00"),
            input={},
            expect=testing.expect(state="done", actions=[testing.happened(book_refund, 0), testing.happened(book_large_refund, 0)]),
        ),
        testing.package_test(
            "small-refund-after-a-yes",
            book_refund,
            title="A small refund is booked once somebody says yes",
            person=testing.person("mia", roles=[EMPLOYEE]),
            start=invoices("INV-1", "480.00"),
            input={"invoiceId": "INV-1", "amount": "480.00"},
            answers=[testing.answer("action", "yes", by=EMPLOYEE)],
            expect=testing.expect(
                state="done",
                actions=[testing.happened(book_refund, 1)],
                systems=[testing.shows(get_refund, lambda c: c.output.status == "booked", with_={"invoiceId": "INV-1"})],
            ),
        ),
        testing.package_test(
            "large-refund-refused",
            book_large_refund,
            title="The finance lead says no to a large refund, and nothing is booked",
            start=invoices("INV-2", "900.00"),
            input={"invoiceId": "INV-2", "amount": "900.00"},
            answers=[testing.answer("action", "no", by=LEAD, reason="The delay was agreed.")],
            expect=testing.expect(state="failed", actions=[testing.happened(book_large_refund, 0)]),
        ),
        testing.package_test(
            "a-talk-about-a-refund",
            refunds,
            title="Somebody asks for the rules, hands in a note, and then wants the money back",
            person=testing.person("mia", roles=[EMPLOYEE]),
            start=invoices("INV-1", "480.00"),
            talk=[
                testing.said("What are the rules when a customer sends something back?", has=["30 days"], sources=[find_rules]),
                testing.said(
                    "Here is the note of the customer.",
                    files=[
                        {"name": "note.txt", "text": "The chair of the invoice INV-1 is damaged. I sent it back."},
                        {"name": "letters.zip", "files": [{"name": "first.txt", "text": "Your parcel has left the shop."}]},
                    ],
                ),
                testing.said(
                    "Please refund it.",
                    has_not=["cannot", "500"],
                    sources=[get_invoice],
                    judge=["Does the answer say how much was booked?"],
                ),
            ],
            answers=[testing.answer("answer", "yes", by=EMPLOYEE)],
            expect=testing.expect(state="done", actions=[testing.happened(book_refund, 1)]),
        ),
    ],
)
