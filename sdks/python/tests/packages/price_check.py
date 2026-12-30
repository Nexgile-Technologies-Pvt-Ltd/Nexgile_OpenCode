"""packages/agent-spec/fixtures/v1/price-check in Python: three of eight suppliers have to say yes, and one of each group at the customer."""

from __future__ import annotations

from typing import Literal

from nexgile_adk import (
    Steps,
    Value,
    action,
    agent_package,
    approval,
    business_object,
    call,
    check,
    connection,
    data,
    form,
    limit,
    mail,
    outside,
    policy,
    read,
    role,
    sent_in_header,
    source,
    start,
    testing,
    workflow,
)

BUYER, SINCE = role("buyer"), "2026-01-01"
NUMBER, EUR = data.text(min=1, max=40), data.decimal("EUR")
STATES = data.choice("open", "priced", "released")
AT_SOURCE = source("service", "purchasing", place="GET /orders/{number}")

purchasing = connection("purchasing", "http", title="The purchasing system", access="itself")

order = business_object(
    "order",
    title="Order",
    description="What we order from a supplier, and at which price.",
    key=["number"],
    fields={"number": data.text(title="Number of the order"), "part": data.text(title="The part"), "price": EUR, "state": STATES},
    state="approved",
    source=AT_SOURCE,
    owner=BUYER,
    valid_from=SINCE,
)
get_order = read(
    "get-order", title="Read an order", object=order, connection=purchasing, call=call.http("GET", "/orders/{number}"),
    input={"number": NUMBER}, output={"number": data.text(), "part": data.text(), "price": EUR, "state": STATES},
    state="approved", source=AT_SOURCE, owner=BUYER, valid_from=SINCE,
)  # fmt: skip

set_price = action(
    "set-price", title="Put a price into an order", object=order, connection=purchasing, call=call.http("POST", "/orders/{number}/price"),
    input={"number": NUMBER, "price": EUR}, effect="compensated", undo="clear-price",
    key=lambda c: [c.input.number], key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(get_order, lambda c: c.output.state == "priced", with_=lambda c: {"number": c.input.number}),
    limit=limit.count(50, per="day", for_="area"),
    approval=approval.never("Three suppliers have said in the step before that the price is right."),
    state="approved", source=source("person", BUYER, quote="A price holds when three suppliers say that it is right."), owner=BUYER, valid_from=SINCE,
)  # fmt: skip
clear_price = action(
    "clear-price", title="Take a price out of an order", object=order, connection=purchasing, call=call.http("DELETE", "/orders/{number}/price"),
    input={"number": NUMBER}, effect="reversible", undo="set-price",
    key=lambda c: [c.input.number], key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(get_order, lambda c: c.output.state == "open", with_=lambda c: {"number": c.input.number}),
    limit=limit.count(50, per="day", for_="area"), approval=approval.never("It only takes back what this package has written."),
    state="approved", source=source("person", BUYER, quote="A wrong price is taken out again."), owner=BUYER, valid_from=SINCE,
)  # fmt: skip
release_drawing = action(
    "release-drawing", title="Release the drawing of an order", object=order, connection=purchasing, call=call.http("POST", "/orders/{number}/release"),
    input={"number": NUMBER, "part": data.text(min=1, max=200)}, effect="compensated", undo="clear-price",
    key=lambda c: [c.input.number], key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(get_order, lambda c: c.output.state == "released", with_=lambda c: {"number": c.input.number}),
    limit=limit.count(50, per="day", for_="area"),
    approval=approval.needed(
        by=BUYER, deadline="5d", stand_in=role("head-of-purchasing"),
        mail=lambda c: mail.texts(
            en=mail.words(
                f"Is the drawing for order {c.input.number} right?",
                "Please check it, so that we can begin.",
                facts=[mail.fact("Order", c.input.number), mail.fact("Part", c.input.part)],
                button="Yes, it is right",
                no="No, something is wrong",
            ),
            de=mail.words(
                f"Stimmt die Zeichnung für den Auftrag {c.input.number}?",
                "Bitte prüfen Sie sie, damit wir anfangen können.",
                facts=[mail.fact("Auftrag", c.input.number), mail.fact("Teil", c.input.part)],
                button="Ja, sie stimmt",
                no="Nein, etwas ist falsch",
            ),
            allow=["text"],
            design="customers",
        ),
        outside=outside.people(
            outside.person("a.ruiz@supplier.test", name="Ana Ruiz", group="Purchasing"),
            outside.person("k.berg@supplier.test", name="Kai Berg", group="Purchasing"),
            outside.person("l.moreau@supplier.test", name="Lea Moreau", language="de", group="Quality"),
            enough="each_group",
            remind="2d",
            end="5d",
        ),
    ),
    state="approved", source=source("person", BUYER, quote="Purchasing and quality of the customer look at every drawing."), owner=BUYER,
    valid_from=SINCE,
)  # fmt: skip


@workflow(
    "price-check",
    title="Ask eight suppliers about a price",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.number,
    case_keep="90d",
    triggers=[start.manual("by-hand")],
    input={
        "number": data.text(title="Number of the order", min=1, max=40),
        "drawing": data.file(title="The drawing of the part", types=["application/pdf"], optional=True),
    },
    deadline="20d",
)
def price_check(w: Steps) -> None:
    found = w.read("order", get_order, {"number": w.input.number}, title="Look at the order").output
    suppliers = w.ask(
        "ask-suppliers",
        title="Is the new price right?",
        to=BUYER,
        question=f"Is the price of order {found.number} right for a supplier of this part?",
        form=[
            form.choice("answer", {"yes": "Yes, it is right", "no": "No, something is wrong"}, label="Your answer", required=True),
            form.text("note", label="What do you want to tell us?", max_length=1000),
        ],
        deadline="7d",
        mail=mail.texts(
            en=mail.words(
                "Is this price right?",
                "Please check the new price, so that we can order.",
                facts=[mail.fact("Price", found.price), mail.fact("Order", found.number)],
                button="Yes, it is right",
                no="No, something is wrong",
                page=f"Please check the new price for order {found.number}, so that we can order.",
            ),
            de=mail.words(
                "Stimmt dieser Preis?",
                "Bitte prüfen Sie den neuen Preis, damit wir bestellen können.",
                facts=[mail.fact("Preis", found.price), mail.fact("Auftrag", found.number)],
                button="Ja, er stimmt",
                no="Nein, etwas ist falsch",
                page=f"Bitte prüfen Sie den neuen Preis für den Auftrag {found.number}, damit wir bestellen können.",
                fields={
                    "answer": mail.field("Ihre Antwort", options={"yes": "Ja, er stimmt", "no": "Nein, etwas ist falsch"}),
                    "note": mail.field("Was möchten Sie uns sagen?"),
                },
            ),
            allow=["amount"],
            design="suppliers",
        ),
        outside=outside.people(
            *(outside.person(f"offers@supplier-{one}.test", name=f"Supplier {one}") for one in range(1, 9)),
            enough=3,
            yes=("answer", "yes"),
            remind="2d",
            end="5d",
            files=[w.input.drawing],
        ),
    )
    said = w.choose("what-now", title="What the suppliers said")
    with said.when("right", suppliers.output.reached, title="Three say that it is right"):
        w.action(
            "put-in", set_price, {"number": found.number, "price": found.price}, title="Put the price into the order", on_failure="stop"
        )
        w.end("priced", title="The price holds", message=f"The price of order {found.number} holds.")
    with said.otherwise():
        w.end("wrong", title="Too many say that it is wrong")


@workflow(
    "drawing",
    title="Ask the customer about a drawing",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.number,
    case_keep="90d",
    triggers=[start.manual("by-hand")],
    input={"number": data.text(title="Number of the order", min=1, max=40)},
    deadline="20d",
)
def drawing(w: Steps) -> None:
    found = w.read("order", get_order, {"number": w.input.number}, title="Look at the order").output
    w.action("release", release_drawing, {"number": found.number, "part": found.part}, title="Release the drawing", on_failure="stop")


def with_order(state: str) -> dict[str, Value]:
    return {"purchasing": {"orders": [{"number": "PO-2291", "part": "Pump housing", "price": "4200.00", "state": state}]}}


def supplier(answer: Literal["yes", "no"], note: str | None = None) -> testing.Answer:
    return testing.filled("ask-suppliers", {"answer": answer} if note is None else {"answer": answer, "note": note}, by="outside")


package = agent_package(
    "price-check",
    version="1.0.0",
    title="Check of a new price",
    description=(
        "A new price for an order holds when three of the eight suppliers of the part say that it is right. A new drawing holds when purchasing"
        " and quality of the customer say yes."
    ),
    owner=BUYER,
    parts=[
        price_check,
        drawing,
        clear_price,
        policy(
            "price-check",
            """\
// The workflow "price-check" asks the suppliers, and puts the price into the order when three of them have said yes.
permit (
  principal == Workflow::"price-check",
  action in [Action::"get-order", Action::"set-price", Action::"clear-price"],
  resource
);

// The workflow "drawing" releases the drawing of an order when the customer has said yes.
permit (
  principal == Workflow::"drawing",
  action in [Action::"get-order", Action::"release-drawing", Action::"clear-price"],
  resource
);
""",
        ),
        testing.package_test(
            "three-say-yes",
            price_check,
            title="The third yes ends the question, and the price is put in once",
            start=with_order("open"),
            input={"number": "PO-2291"},
            answers=[supplier("yes"), supplier("no", "The price is from last year."), supplier("yes"), supplier("yes", "Until June.")],
            expect=testing.expect(
                result="priced", actions=[testing.happened(set_price, 1, with_={"number": "PO-2291", "price": "4200.00"})]
            ),
        ),
        testing.package_test(
            "six-say-no",
            price_check,
            title="When six of eight say no, three cannot say yes any more",
            start=with_order("open"),
            input={"number": "PO-2291"},
            answers=[supplier("no")] * 6,
            expect=testing.expect(result="wrong", actions=[testing.happened(set_price, 0)]),
        ),
        testing.package_test(
            "one-of-each-group",
            drawing,
            title="Purchasing and quality say yes, and the drawing is released",
            start=with_order("priced"),
            input={"number": "PO-2291"},
            answers=[testing.answer("release", "yes", by="outside"), testing.answer("release", "yes", by="outside")],
            expect=testing.expect(actions=[testing.happened(release_drawing, 1, with_={"number": "PO-2291", "part": "Pump housing"})]),
        ),
        testing.package_test(
            "quality-says-no",
            drawing,
            title="Nobody else is of quality, so its no ends the question",
            start=with_order("priced"),
            input={"number": "PO-2291"},
            answers=[
                testing.answer("release", "yes", by="outside"),
                testing.answer("release", "no", by="outside", reason="The hole on the left is too small."),
            ],
            expect=testing.expect(state="failed", actions=[testing.happened(release_drawing, 0)]),
        ),
    ],
)
