"""packages/agent-spec/fixtures/v1/product-pages in Python: files for a shop and for programs, as HTML, JSON and XML."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path

from nexgile_adk import (
    Steps,
    Value,
    agent,
    agent_package,
    blocks,
    data,
    data_file,
    form,
    kept,
    model,
    money,
    role,
    start,
    template,
    testing,
    workflow,
    write_files,
)
from nexgile_adk.expr import all_of, is_missing, length, none_of

TEMPLATES = Path("../../../../packages/agent-spec/fixtures/v1/product-pages/templates")
HEAD = role("shop-lead")
main = model("main", description="Writes about products, and sorts the sales of a month.")

product_page = template("product.html", TEMPLATES / "product.html")
feed = template("feed.xml", TEMPLATES / "feed.xml")


def picture(title: str) -> data.Shape:
    return data.file(title=title, types=["image/png", "image/jpeg"])


SIZES = data.list(data.object({"size": data.text(), "pieces": data.integer()}))

writer = agent(
    "shop-writer",
    description="Writes what stands on the page of a product, and nothing that the data do not say.",
    role="You write for a shop. You are clear and friendly, and you never promise what the data do not say.",
    instructions="""\
Write two or three short paragraphs about the product for its page in the shop. Use only what the input says about it.
Do not write its price or its sizes: a program puts them on the page.
""",
    model=main,
    mode="read",
    tools=[],
    input={"name": data.text(title="Name"), "facts": data.text(title="What is known about it")},
    output={"story": data.text(title="Text for the page", min=1, max=4000)},
    budget=money("0.10", "EUR"),
    max_model_calls=4,
)


price_now = kept(
    "price",
    description="The price that stands on the page. The shop lead can change it until the page is right.",
    holds=data.decimal(),
    begin="0.00",
    key="${run.caseId}",
    keep="7d",
)


@workflow(
    "publish-product",
    title="Page of a product",
    description="An agent writes the text, and the shop lead looks at the page before it goes on. Programs make the page, the data for the "
    "shop, the lines for the store and the feed for a price comparison.",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.sku,
    case_keep="365d",
    triggers=[start.manual("by-hand"), start.api("from-the-shop")],
    input={
        "sku": data.text(title="Number of the article", min=1, max=40),
        "name": data.text(title="Name", min=1, max=200),
        "facts": data.text(title="What is known about it", max=4000),
        "price": data.decimal("EUR", title="Price"),
        "before": data.decimal("EUR", title="Price before", optional=True),
        "new": data.boolean(title="It is new"),
        "front": picture("Picture from the front"),
        "side": picture("Picture from the side"),
        "sole": picture("Picture of the sole"),
        "sizes": data.list(
            data.object({"size": data.text(title="Size", max=20), "pieces": data.integer(title="Pieces in the store", minimum=0)}),
            title="Sizes",
            max=100,
        ),
    },
    kept=[price_now],
    deadline="7d",
)
def publish_product(w: Steps) -> Mapping[str, Value]:
    product = w.input
    story = w.agent("text", writer, {"name": product.name, "facts": product.facts}, title="Write about the product").output.story
    w.remember("first-price", price_now, set=product.price, title="Begin with the price that came")
    with w.repeat("until-it-is-right", max=5, title="Make the page until it is right") as right:
        now = w.remember("price", price_now, look=True, title="Which price counts now?").output.value
        page = w.write_file(
            "page",
            product.name,
            title="Make the page",
            description="The pictures stand in the file, so it can be opened anywhere. With another price it is the next version of the same file.",
            template=product_page,
            language="en",
            input={
                "sku": product.sku,
                "name": product.name,
                "price": now,
                "before": product.before,
                "new": product.new,
                "front": product.front,
                "side": product.side,
                "sole": product.sole,
                "sizes": product.sizes,
                "story": story,
            },
        ).output
        look = w.ask(
            "look",
            title="Is the page right?",
            to=HEAD,
            question=f"Version {page.version} of the page for {product.name} says {now} euros. Is it right? The page is {page.file}.",
            form=[
                form.choice(
                    "answer",
                    {"right": "Yes, it can go to the shop", "price": "No, it needs another price"},
                    label="Is it right?",
                    required=True,
                ),
                form.number("price", label="The other price in euros", min="0.01"),
            ],
            deadline="2d",
        ).output
        w.remember("new-price", price_now, set=look.price, title="Take the other price", when=none_of(is_missing(look.price)))
        right.until(look.answer == "right")
        right.gives({"page": page.file, "version": page.version, "price": now})
    price = right.output.price
    same = w.write_file(
        "data",
        product.sku,
        title="Write the same for the shop",
        description="The shop takes the names in this order, and refuses a file with others.",
        value={
            "sku": product.sku,
            "name": product.name,
            "price": {"amount": price, "currency": "EUR"},
            "text": story,
            "sizes": product.sizes,
        },
        shape={
            "sku": data.text(min=1),
            "name": data.text(min=1),
            "price": data.object({"amount": data.decimal(minimum="0.01", currency_field="currency"), "currency": data.choice("EUR")}),
            "text": data.text(),
            "sizes": SIZES,
        },
    )
    lines = w.write_file("lines", f"{product.sku}-sizes", title="Write a line for each size", value=product.sizes, shape=SIZES, as_="jsonl")
    xml = w.write_file(
        "feed",
        product.sku,
        title="Write the feed",
        template=feed,
        input={"sku": product.sku, "name": product.name, "price": price, "before": product.before, "sizes": product.sizes},
    )
    return {
        "page": right.output.page,
        "version": right.output.version,
        "data": same.output.file,
        "lines": lines.output.file,
        "feed": xml.output.file,
    }


MONTH = data.date(title="First day of the month")
SALES = data.text(title="What was sold", max=100_000)
CURRENCY = data.choice("EUR", "GBP", "USD", title="Currency")

bookkeeper = agent(
    "bookkeeper",
    title="Bookkeeper of the shop",
    description="Reads the sales of a month as somebody has typed them, and writes them as a file for the books.",
    role="You keep the books of a shop. You are exact, and you never guess a number.",
    instructions="""\
The input holds the sales of a month, as the shop has written them down. Write them with the tool write-turnover: one entry
for each article, with the pieces and the total of all its lines. When the tool says that something does not fit, correct
that place and write the file again. When a number is missing or cannot be read, name the article under "open" and leave it
out of the file.
""",
    model=main,
    mode="read",
    tools=[],
    write_files=write_files(
        data=[
            data_file(
                "turnover",
                lambda c: f"turnover-{c.input.month}",
                {
                    "month": MONTH,
                    "currency": CURRENCY,
                    "articles": data.list(
                        data.object(
                            {
                                "sku": data.text(title="Number of the article", min=1, max=40),
                                "pieces": data.integer(title="Pieces", minimum=0),
                                "total": data.decimal(title="Total", currency_field="currency"),
                                "currency": CURRENCY,
                            }
                        ),
                        title="Articles",
                        max=5000,
                    ),
                },
                lambda c: {"month": c.input.month, "currency": "EUR"},
                description="The turnover of a month for the books, with one entry for each article.",
                amounts="number",
            )
        ]
    ),
    input={"month": MONTH, "sales": SALES},
    output={"open": data.list(data.text(max=300), title="What is open", max=100)},
    budget=money("0.30", "EUR"),
    max_model_calls=12,
    max_tool_calls=10,
)


@workflow(
    "turnover",
    title="Turnover of a month",
    description="An agent writes the file for the books. The shop lead gets a page that says what is open.",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.month,
    case_keep="365d",
    triggers=[start.manual("by-hand")],
    input={
        "month": MONTH,
        "sales": SALES,
        "chart": picture("Picture of the turnover"),
        "days": data.list(
            data.object({"day": data.date(title="Day"), "sales": data.integer(title="Sales")}), title="Days with the most sales", max=31
        ),
    },
    deadline="1d",
)
def turnover(w: Steps) -> Mapping[str, Value]:
    month = w.input.month
    books = w.agent("books", bookkeeper, {"month": month, "sales": w.input.sales}, title="Write the turnover for the books")
    count = w.data("count", title="Count what is open")
    how_many = count.result("open", length(books.output.open), holds=data.integer())
    has_open = count.result("has_open", length(books.output.open) > 0, holds=data.boolean())
    report = w.write_file(
        "report",
        f"Turnover {month}",
        title="Write the page for the shop lead",
        blocks=[
            blocks.heading("Turnover of {{month}}"),
            blocks.text("""\
The file for the books is written. {{#has_open}}Somebody has to look at **what is open**.{{/has_open}}

{{#open}}
- {{.}}
{{/open}}
"""),
            blocks.figures({"Articles that are open": "{{count}}", "Month": "{{month}}"}),
            blocks.heading("Days with the most sales", level=2),
            blocks.table("days", {"day": "Day", "sales": "Sales"}),
            blocks.picture("chart", "Turnover of {{month}}, day by day"),
        ],
        language="en",
        input={
            "month": month,
            "has_open": has_open,
            "open": books.output.open,
            "count": how_many,
            "days": w.input.days,
            "chart": w.input.chart,
        },
    )
    return {"report": report.output.file}


shoe = testing.package_test(
    "a-shoe-with-three-pictures",
    publish_product,
    title="The shop lead wants another price, and the page, the data and the feed have it",
    input={
        "sku": "S-0815",
        "name": "Trail shoe Fjord",
        "facts": "Light, firm on wet stone, made of recycled yarn.",
        "price": "89.90",
        "new": True,
        "front": {"name": "front.png"},
        "side": {"name": "side.png"},
        "sole": {"name": "sole.png"},
        "sizes": [{"size": "42", "pieces": 3}, {"size": "43", "pieces": 0}],
    },
    answers=[
        testing.filled("look", {"answer": "price", "price": "79.90"}, by=HEAD),
        testing.filled("look", {"answer": "right"}, by=HEAD),
    ],
    expect=testing.expect(
        output=[
            lambda c: c.output.version == 2,
            lambda c: all_of(*(none_of(is_missing(one)) for one in (c.output.page, c.output.data, c.output.lines, c.output.feed))),
        ],
        kept=[testing.kept(price_now, "79.90", key="${run.caseId}")],
    ),
)

december = testing.package_test(
    "december",
    turnover,
    title="The turnover of December is written for the books and for the shop lead",
    input={
        "month": "2026-12-01",
        "sales": "S-0815 3 pieces 269.70 EUR\nS-0816 1 piece 45.00 EUR\nS-0815 1 piece 89.90 EUR\n",
        "chart": {"name": "december.png"},
        "days": [{"day": "2026-12-19", "sales": 3}, {"day": "2026-12-23", "sales": 2}],
    },
    expect=testing.expect(output=[lambda c: none_of(is_missing(c.output.report))]),
)

package = agent_package(
    "product-pages",
    version="1.0.0",
    title="Products for the shop",
    description="A product becomes a page for the shop, with its pictures in it, and the same data for the programs behind the shop. An agent "
    "writes the turnover of a month in the shape that the books expect.",
    owner=HEAD,
    parts=[publish_product, turnover, shoe, december],
)
