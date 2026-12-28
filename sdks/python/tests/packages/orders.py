"""packages/agent-spec/fixtures/v1/orders in Python: a process without a model, which puts the lines of an order and the prices together.

Its step "together" has every way to write a result down.
"""

from __future__ import annotations

from collections.abc import Mapping

from nexgile_adk import (
    Steps,
    Value,
    agent_package,
    business_object,
    call,
    connection,
    data,
    policy,
    read,
    role,
    source,
    start,
    testing,
    workflow,
)
from nexgile_adk.expr import (
    format_date,
    group_sum,
    is_missing,
    join,
    length,
    merge,
    none_of,
    parse_json,
    pick,
    sum_of,
    to_csv,
    where,
)

LEAD, SINCE = role("purchasing-lead"), "2026-12-01"
SHOP = source("service", "shop", place="GET /orders/{orderId}")
BOOK = source("service", "price-book", place="GET /prices")

shop = connection("shop", "http", title="The shop, which has the orders", access="itself")
price_book = connection("price-book", "http", title="The price book", access="itself")

order = business_object(
    "order", title="Order", key=["orderId"], fields={"orderId": data.text(), "customer": data.text()},
    state="approved", source=SHOP, owner=LEAD, valid_from=SINCE,
)  # fmt: skip
price = business_object(
    "price", title="Price of a part", key=["number"],
    fields={"number": data.text(title="Number of the part"), "price": data.decimal(currency_field="currency"), "currency": data.text()},
    state="approved", source=BOOK, owner=LEAD, valid_from=SINCE,
)  # fmt: skip

LINE = {"part": data.text(), "plant": data.text(), "quantity": data.integer(), "delivery": data.moment()}
get_order = read(
    "get-order", title="Read an order with its lines", object=order, connection=shop, call=call.http("GET", "/orders/{orderId}"),
    input={"orderId": data.text(min=1, max=40)},
    output={"orderId": data.text(), "remarks": data.text(max=20_000), "lines": data.list(data.object(LINE))},
    state="approved", source=SHOP, owner=LEAD, valid_from=SINCE,
)  # fmt: skip
list_prices = read(
    "list-prices", title="Read the price book", object=price, connection=price_book, call=call.http("GET", "/prices"), input={},
    output=data.list(data.object({"number": data.text(), "price": data.decimal(currency_field="currency"), "currency": data.text()})),
    state="approved", source=BOOK, owner=LEAD, valid_from=SINCE,
)  # fmt: skip


@workflow(
    "price-order",
    title="Price an order",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.orderId,
    triggers=[start.manual("by-hand"), start.api("from-shop")],
    input={"orderId": data.text(min=1, max=40)},
    deadline="1h",
)
def price_order(w: Steps) -> Mapping[str, Value]:
    order = w.read("order", get_order, {"orderId": w.input.orderId}, title="Read the order", after=[])
    prices = w.read("prices", list_prices, title="Read the price book", after=[])

    together = w.data("together", title="Put lines and prices together", after=[order, prices], on_failure="stop")
    # every line of the order, with its price when the price book has one
    everything = together.result("all", merge(order.output.lines, prices.output, "part = number", "left"))
    marked = together.each("marked", everything, {"has_price": none_of(is_missing(together.item.price))}, only=True)
    together.result("without_price", length(where(marked, "has_price", "==", False)))
    lines = together.each("lines", where(everything, "price"), {
        "total": together.item.quantity * together.item.price,
        "delivery": format_date(together.item.delivery, "dd.MM.yyyy HH:mm", "Europe/Berlin"),
    })  # fmt: skip
    together.result("plants", group_sum(lines, "plant, currency", "quantity, total"))
    together.result(
        "remarks", parse_json(order.output.remarks), holds=data.object({"gift": data.boolean(), "discount": data.decimal(optional=True)})
    )

    columns = "part = Part number, quantity = Pieces, total = Amount, currency = Currency, delivery = Delivery"
    supplier = w.data(
        "supplier-list", {"table": to_csv(together.output.lines, columns, ";", "de")},
        title="Write the list for the supplier",
        description="The supplier opens it in a German table program, so numbers have a comma and columns a semicolon.",
        when=length(together.output.lines) > 0,
    )  # fmt: skip
    w.end("priced", id="done", title="Done")
    results = together.output
    return {
        "lines": results.lines, "plants": results.plants, "without_price": results.without_price, "table": supplier.output.table,
        "gift": results.remarks.gift,
    }  # fmt: skip


def line(part: str, plant: str, quantity: int, delivery: str) -> dict[str, Value]:
    return {"part": part, "plant": plant, "quantity": quantity, "delivery": delivery}


package = agent_package(
    "orders",
    version="1.0.0",
    title="Price an order",
    description="The lines of an order come from one system and the prices from another. The process puts them together, adds up each plant and writes a list for the supplier.",
    owner=LEAD,
    parts=[
        price_order,
        policy(
            "orders",
            """// The process reads the order and the price book. It changes nothing.
permit (
  principal == Workflow::"price-order",
  action in [Action::"get-order", Action::"list-prices"],
  resource
);
""",
        ),
        testing.package_test(
            "two-plants",
            price_order,
            title="Lines get their prices, and each plant its sum",
            start={
                "shop": {
                    "orders": [
                        {
                            "orderId": "ORD-7",
                            "remarks": '{ "gift": true, "discount": 2.50, "colour": "blue" }',
                            "lines": [
                                line("A-1", "North", 2, "2027-03-27T23:30:00Z"),
                                line("B-2", "South", 1, "2027-03-28T01:30:00Z"),
                                line("A-1", "North", 3, "2027-10-31T00:30:00Z"),
                                line("C-3", "South", 5, "2027-10-31T01:30:00Z"),
                            ],
                        }
                    ]
                },
                "price-book": {
                    "prices": [
                        {"number": "A-1", "price": "3.00", "currency": "EUR"},
                        {"number": "B-2", "price": "12.50", "currency": "EUR"},
                        {"number": "Z-9", "price": "1.00", "currency": "EUR"},
                    ]
                },
            },
            input={"orderId": "ORD-7"},
            expect=testing.expect(
                result="priced",
                output=[
                    lambda c: length(c.output.lines) == 3,
                    'sum(where(${output.lines}, "currency", "==", "EUR"), "total") == 27.50',
                    # the first one falls on the next day in Berlin, and the two in October stand in the hour that is there twice
                    lambda c: join(pick(c.output.lines, "delivery"), ", ") == "28.03.2027 00:30, 28.03.2027 03:30, 31.10.2027 02:30",
                    lambda c: sum_of(where(where(c.output.plants, "currency", "==", "EUR"), "plant", "==", "North"), "total") == 15,
                    'sum(where(where(${output.plants}, "currency", "==", "EUR"), "plant", "==", "South"), "total") == 12.50',
                    lambda c: c.output.without_price == 1,
                    "${output.gift}",
                    'not is_missing(${output.table}) and starts_with(${output.table}, "Part number;Pieces;Amount;Currency;Delivery")',
                    'not is_missing(${output.table}) and contains(${output.table}, "B-2;1;12,50;EUR;28.03.2027 03:30")',
                ],
            ),
        ),
    ],
)
