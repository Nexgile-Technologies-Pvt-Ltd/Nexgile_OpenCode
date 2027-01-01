"""packages/agent-spec/fixtures/v1/bulk-order in Python: a process that takes its data out of an Excel file.

No agent reads the file, and no model can get a number wrong.
"""

from __future__ import annotations

from collections.abc import Mapping

from nexgile_adk import Steps, Value, agent_package, column, data, role, start, testing, workflow
from nexgile_adk.expr import join, length, merge, pick, sum_of


@workflow(
    "take-order",
    title="Take an order",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.number,
    triggers=[start.manual("by-hand"), start.api("from-shop")],
    input={"number": data.text(min=1, max=40, title="Order number"), "file": data.file(title="The order as an Excel file")},
    deadline="1h",
)
def take_order(w: Steps) -> Mapping[str, Value]:
    order = w.data("order", title="Take the rows of the order", on_failure="stop")
    # The first row that has these headings. A title and an address may stand above it.
    lines = order.rows("lines", w.input.file, {
        "part": column("Part number"),
        "pieces": column("Pieces", type="whole"),
        "needed": column("Needed by", type="date", optional=True),
        "remark": column("Remark", optional=True),
    }, sheet="Order", language="de")  # fmt: skip # some customers write numbers as text, and they do it as in German
    # This sheet has two rows with headings, and no name above the numbers of the parts. Of all prices, only those of this order are taken.
    prices = order.rows("prices", w.input.file, {
        "number": column(letter="A"),
        "price": column("Price, net", type="decimal"),
    }, sheet=2, header=2, where={"number": pick(lines, "part")})  # fmt: skip
    priced = order.each("priced", merge(lines, prices, "part = number", "both"), {"total": order.item.pieces * order.item.price})
    order.result("total", sum_of(priced, "total"))
    order.result("without_price", length(lines) - length(priced))
    w.end("taken", id="done", title="Done")
    return {"lines": order.output.priced, "total": order.output.total, "without_price": order.output.without_price}


# Of a workbook, a test writes each sheet as CSV below a line with its name.
SHEETS = """## Order
Order of Example Works
Delivery;Dock 4

Pieces;Part number;Needed by;Remark
1.200;00471;2027-03-31;"Call first; then deliver"
3;P-20;;
5;P-99;2027-04-02;

## Prices
;Agreed;Agreed
;Price, net;Price, gross
00471;0.05;0.06
P-20;12.50;14.88
"""

package = agent_package(
    "bulk-order",
    version="1.0.0",
    title="Take an order as an Excel file",
    description="A customer sends an order as an Excel file with the parts on one sheet and the agreed prices on another. The process takes the rows of both, puts them together and adds them up.",
    owner=role("purchasing-lead"),
    parts=[
        take_order,
        testing.package_test(
            "two-sheets",
            take_order,
            title="The rows of two sheets become lines with their amounts",
            input={"number": "ORD-7", "file": {"name": "order.xlsx", "text": SHEETS}},
            expect=testing.expect(
                result="taken",
                output=[
                    lambda c: length(c.output.lines) == 2,
                    "${output.total} == 97.50",
                    lambda c: c.output.without_price == 1,
                    lambda c: join(pick(c.output.lines, "part"), ", ") == "00471, P-20",
                    'contains(pick(where(${output.lines}, "remark"), "remark"), "Call first; then deliver")',
                ],
            ),
        ),
    ],
)
