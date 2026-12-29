"""packages/agent-spec/fixtures/v1/parts-offer in Python: an agent plans its own work, and several workers look up the parts side by side."""

from __future__ import annotations

from typing import Any

from nexgile_adk import (
    Steps,
    Value,
    agent,
    agent_package,
    business_object,
    call,
    connection,
    data,
    form,
    model,
    money,
    planning,
    policy,
    read,
    role,
    source,
    start,
    testing,
    workflow,
)
from nexgile_adk.expr import none_of, sum_of

LEAD = role("sales-lead")
NUMBER = data.text(min=1, max=40)
MAIN = model("main", description="Plans the work and puts the offer together.")
SMALL = model("small", description="Looks up a few parts. Many of them work side by side.")

stock = connection("stock", "http", title="The system of the warehouse, with parts, prices and stock", access="itself")


def of_stock(place: str) -> dict[str, Any]:
    return {"state": "approved", "source": source("service", "stock", place=place), "owner": LEAD, "valid_from": "2026-12-01"}


part = business_object(
    "part",
    title="Part",
    key=["number"],
    fields={"number": data.text(), "name": data.text(), "price": data.decimal("EUR")},
    **of_stock("GET /parts/{number}"),
)
get_part = read(
    "get-part",
    title="Read a part and its price",
    object=part,
    connection=stock,
    call=call.http("GET", "/parts/{number}"),
    input={"number": NUMBER},
    output={"number": data.text(), "name": data.text(), "price": data.decimal("EUR")},
    **of_stock("GET /parts/{number}"),
)
get_stock = read(
    "get-stock",
    title="Read how many pieces are there",
    object=part,
    connection=stock,
    call=call.http("GET", "/stock/{number}"),
    input={"number": NUMBER},
    output={
        "number": data.text(),
        "pieces": data.integer(minimum=0),
        "more_in_days": data.integer(minimum=0, optional=True, description="When more pieces come."),
    },
    **of_stock("GET /stock/{number}"),
)

offer_writer = agent(
    "offer-writer",
    title="Offer writer",
    description="Finds the parts of a request with their prices and their stock, and writes the lines of the offer.",
    role="You work in the sales team of a wholesaler for tools and small parts. You are exact, and you never guess a price.",
    instructions="""\
Each line of the offer is one part of the request: its number, how many pieces, the price of one piece, and in how many days it can be sent.
Read the price with read:get-part and the stock with read:get-stock. When enough pieces are there, it is sent in 1 day.
When a part cannot be found, leave it out of the lines and say so in the note.
""",
    model=MAIN,
    mode="read",
    tools=[get_part, get_stock],
    input={"request": data.text(title="What the customer asks for", max=20_000)},
    output={
        "lines": data.list(
            data.object(
                {"number": data.text(), "pieces": data.integer(minimum=1), "price": data.decimal("EUR"), "days": data.integer(minimum=1)}
            ),
            max=200,
        ),
        "note": data.text(title="What the customer has to know", max=2000, optional=True),
    },
    budget=money("0.50", "EUR"),
    max_model_calls=12,
)


@workflow(
    "offer",
    title="Work out an offer",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.number,
    case_keep="30d",
    triggers=[start.manual("by-hand"), start.api("from-shop")],
    input={
        "number": data.text(title="Number of the request", min=1, max=40),
        "request": data.text(title="What the customer asks for", min=1, max=20_000),
    },
    deadline="2d",
)
def offer(w: Steps) -> dict[str, Value]:
    work = w.plan(
        "work-out",
        offer_writer,
        {"request": w.input.request},
        title="Work out the offer",
        goal="Work out one offer with a line for each part of the request. Give a worker about five parts at once.",
        # the workers may only read, whatever a plan says
        tools=[get_part, get_stock],
        at_once=8,
        max=40,
        rounds=3,
        worker=planning.one_worker(model=SMALL, max_model_calls=8, timeout="3m", budget=money("0.10", "EUR")),
        approval=planning.looked_at(LEAD, "4h", stand_in=role("sales-head")),
        budget=money("2.00", "EUR"),
        timeout="30m",
    )
    # a program adds up, no model
    added = w.data("sum", title="Add it up")
    lines = added.each("lines", work.output.result.lines, {"total": added.item.pieces * added.item.price})
    total = added.result("total", sum_of(lines, "total"))
    whole = w.choose("whole", title="Is something missing?")
    with whole.when("part-of-it", none_of(work.output.complete), title="Something is missing"):
        w.ask(
            "look",
            title="Look at what is missing",
            to=LEAD,
            question=f'The offer for {w.input.number} is not complete. The step "Work out the offer" says what is missing. '
            "Please look at it before it goes out.",
            form=[form.text("note", label="What did you do about it?", required=True)],
            deadline="8h",
        )
    with whole.otherwise():
        pass
    w.end("ready", title="The offer is ready")
    return {"lines": added.output.lines, "total": total, "complete": work.output.complete}


sales = policy(
    "sales",
    """\
// The agent and its workers read parts and stock. They change nothing.
permit (
  principal == Agent::"offer-writer",
  action in [Action::"get-part", Action::"get-stock"],
  resource
);
""",
)

package = agent_package(
    "parts-offer",
    version="1.0.0",
    title="Work out an offer for many parts",
    description="A customer asks for the prices of many parts at once. One agent plans the work, several workers look up the parts "
    "side by side, and the results become one offer.",
    owner=LEAD,
    parts=[
        offer,
        sales,
        testing.package_test(
            "three-parts",
            offer,
            title="An offer for three parts, one of them after five days",
            start={
                "stock": {
                    "parts": [
                        {"number": "P-1", "name": "Screw M8x40", "price": "0.12"},
                        {"number": "P-2", "name": "Washer M8", "price": "0.03"},
                        {"number": "P-3", "name": "Drill 8 mm", "price": "4.50"},
                    ],
                    "stock": [
                        {"number": "P-1", "pieces": 5000},
                        {"number": "P-2", "pieces": 100, "more_in_days": 5},
                        {"number": "P-3", "pieces": 12},
                    ],
                }
            },
            input={"number": "R-1", "request": "We need 200 pieces of P-1, 200 pieces of P-2 and 2 pieces of P-3."},
            answers=[testing.filled("work-out", {"answer": "start"}, by=LEAD)],
            expect=testing.expect(result="ready", output=[lambda c: c.output.complete, lambda c: c.output.total == 39]),
        ),
    ],
)
