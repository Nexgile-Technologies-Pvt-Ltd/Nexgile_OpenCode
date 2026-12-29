"""packages/agent-spec/fixtures/v1/supplier-portal in Python: an agent works in the portal of a supplier, on a computer of its own."""

from __future__ import annotations

from nexgile_adk import (
    Steps,
    Value,
    agent,
    agent_package,
    calculate,
    computing,
    connection,
    data,
    model,
    money,
    role,
    start,
    testing,
    workflow,
)
from nexgile_adk.expr import length

PURCHASING = role("purchasing")
PRICES = "https://portal.example.test/prices"
ORDER = data.object(
    {"article": data.text(title="Number of the article", max=40), "pieces": data.integer(title="Pieces", minimum=1, maximum=10_000)},
    title="What to order",
    optional=True,
)

portal = connection("portal", "web", title="The portal of the supplier", sites=["portal.example.test"], access="itself")

buyer = agent(
    "buyer",
    title="Buyer",
    description="Works in the portal of a supplier. It reads prices and orders what somebody asked for.",
    role="You work in the purchasing team. You are exact, and you never guess a price.",
    instructions="""\
The price list of the portal has several pages. Read every page to the last one, and take each article once, with its number and its price in euros.
Write the list into the file "prices.csv", with the columns "article" and "price", when you have all of them.
Order only when the input says what to order: open the page for orders, fill in the article and the number of pieces, and order once.
Give the number of the order as the page shows it. When something does not work, say so in the note, and do not try the order a second time.
""",
    model=model("main", description="Reads the pages of the portal and decides what to press next."),
    mode="act",
    tools=[],
    input={"order": ORDER},
    output={
        "prices": data.list(data.object({"article": data.text(max=40), "price": data.decimal("EUR")}), max=1000),
        "order": data.text(title="Number of the order", max=80, optional=True),
        "note": data.text(title="What somebody has to know", max=2000, optional=True),
    },
    budget=money("1.00", "USD"),
    max_model_calls=60,
)


@workflow(
    "prices",
    title="Fetch the prices of a supplier",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.number,
    case_keep="30d",
    triggers=[start.manual("by-hand"), start.api("from-shop")],
    input={"number": data.text(title="Number of the case", min=1, max=60), "order": ORDER},
    deadline="2d",
)
def prices(w: Steps) -> dict[str, Value]:
    fetched = w.computer(
        "fetch",
        buyer,
        {"order": w.input.order},
        title="Fetch prices from the portal",
        goal="Fetch the price of every article from the price list and write them into prices.csv. Then order what the input asks for, if it does.",
        # the search of the portal is a form, and it changes nothing
        browser=computing.browser(portal, sites=["portal.example.test"], start=PRICES, sign_in="vault", without_asking=["Search"]),
        files=True,
        commands=calculate(seconds=30),
        ask=computing.asked(PURCHASING, "4h", stand_in=role("purchasing-head")),
        budget=money("1.00", "USD"),
        timeout="15m",
    )
    w.end("ready", title="The prices are here")
    return {"prices": fetched.output.result.prices, "files": fetched.output.files, "order": fetched.output.result.order}


package = agent_package(
    "supplier-portal",
    version="1.0.0",
    title="Prices from the portal of a supplier",
    description="Fetches all prices from the portal of a supplier, writes them into a list, and orders an article when somebody asked for it. "
    "A person sees each order before it is sent.",
    owner=PURCHASING,
    parts=[
        prices,
        testing.package_test(
            "two-pages",
            prices,
            title="The prices of two pages, each of them once",
            at="2027-02-01T09:00:00Z",
            start={
                "portal": [
                    {
                        "address": PRICES,
                        "title": "Prices, page 1 of 2",
                        "text": "# Prices\n\nNW-1001 Screw M8x40, box of 100: EUR 12.40\n\nNW-1002 Washer M8, box of 200: EUR 6.10\n\n"
                        f"[Next page]({PRICES}?page=2)\n",
                    },
                    {
                        "address": f"{PRICES}?page=2",
                        "title": "Prices, page 2 of 2",
                        "text": "# Prices\n\nNW-1003 Drill 8 mm: EUR 4.50\n\nThis is the last page.\n",
                    },
                ]
            },
            input={"number": "P-1"},
            expect=testing.expect(result="ready", output=[lambda c: length(c.output.prices) == 3, lambda c: length(c.output.files) == 1]),
        ),
    ],
)
