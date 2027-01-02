"""packages/agent-spec/fixtures/v1/everything in Python: every field of the format at least once. It is no sensible process."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

from nexgile_adk import (
    Step,
    Steps,
    Value,
    action,
    agent,
    agent_package,
    all_rows,
    approval,
    approved,
    ask_tables,
    blocks,
    business_object,
    calculate,
    call,
    check,
    computing,
    connection,
    content,
    data,
    data_file,
    decide,
    decides_about,
    document,
    every_sentence,
    fact,
    facts,
    fill_template,
    form,
    found_by,
    limit,
    link,
    memory,
    model,
    money,
    only_in,
    person,
    planning,
    policy,
    proposals,
    questions,
    read,
    retry,
    role,
    rule,
    scoring,
    script,
    sent_in_field,
    sent_in_header,
    skill,
    source,
    start,
    template,
    testing,
    thing,
    workflow,
    write_files,
)  # fmt: skip
from nexgile_adk.expr import decimal, is_missing, length, none_of

DIGEST = "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
LEAD, HEAD, MIA = role("shop-lead"), role("shop-head"), person("mia@acme.test")
SHOP = source("code", "shop")
NOON = datetime(2028, 2, 29, 9, tzinfo=UTC)
FROM, UNTIL = "2027-01-01", date(2099, 12, 31)
OF_2028 = date(2028, 2, 29)

finance = connection("finance", "http", title="Finance", description="Invoices and refunds.", access="itself")
tools = connection("tools", "mcp", access="person")
warehouse = connection("warehouse", "sql", access="person")
handbook = connection("handbook", "sharepoint", access="person")
papers = connection("papers", "documents", access="itself")
rules = connection("rules", "knowledge", base="shop-rules", access="person")
desk = connection("desk", "servicenow", access="itself")
own = connection("own", "worker", access="itself")
pages = connection("pages", "web", sites=["shop.example.test", "*.shop.example.test"], access="itself")

small = model("small", tested_with="maker/model-small-1")
main = model("main", description="Does the work.", tested_with="maker/model-large-1", reserve=small)

order = business_object(
    "order",
    description="What a customer has ordered.",
    table="shop.orders",
    key=["orderId", "line"],
    fields={
        # an address that is one of two words: only `Shape` itself can say it
        "orderId": data.field(
            data.Shape(
                {"type": "string", "title": "Number", "description": "The number.", "nullable": False, "format": "uri", "enum": ["a", "b"], "minLength": 1, "maxLength": 20}
            ),
            column="ORDER_NO", personal=False, ignore_changes=False,
        ),
        "price": data.field(data.decimal("EUR", minimum="0.00", maximum=Decimal("9.99"), sent_as_number=True), tax="included"),
        "other": data.field(data.decimal(currency_field="currency"), tax="excluded"),
        "vat": data.field(data.decimal("EUR"), tax="alone"),
        "freight": data.field(data.decimal("EUR"), column="FRACHT_CT", kept_in="hundredths"),
        "paid": data.field(data.decimal(currency_field="currency"), kept_in="minor_units"),
        "rate": data.field(data.decimal(), column="KURS", rate=("currency", "EUR")),
        "currency": data.text(),
        "weight": data.field(data.decimal(), unit="kg"),
        "quantity": data.field(data.integer(), unit_field="uom"),
        "loaded": data.field(data.decimal(), unit_field="uom"),
        "pallets": data.field(data.integer(), unit="pallets"),
        "uom": data.text(title="Unit"),
        "line": data.field(
            data.integer(1, 2, minimum=1, maximum=2, title="Line", description="Its place.", nullable=False), column="LINE_NO", personal=False, ignore_changes=False
        ),
        "open": data.field(data.boolean(title="Open", description="Still open.", nullable=False), column="OPEN", personal=False, ignore_changes=True),
        "asked": data.sql("postgres", max=4000),
        "contract": data.openapi(),
        "account": data.iban(title="Account", description="Where the money goes.", nullable=True),
        "bank": data.bic(),
        "bankOfTheUs": data.routing_number(),
        "taxNumber": data.vat_id(),
        "article": data.gtin(title="Number under the bar code"),
        "tags": data.field(
            data.list(data.text(), min=0, max=5, title="Tags", description="Words.", nullable=True), column="TAGS", personal=False, ignore_changes=True
        ),
        "scan": data.field(
            data.file(types=["application/pdf", "image/*"], max_bytes=5_000_000, title="Scan", description="On paper.", nullable=True, reading="text"),
            column="SCAN", personal=True, ignore_changes=False,
        ),
        "buyer": data.field(
            data.object({"name": data.text()}, title="Buyer", description="Who ordered.", nullable=True), column="BUYER", personal=True, ignore_changes=False
        ),
        "placed": data.field(data.date(nullable=True), column="ERDAT", written="yyyymmdd"),
        "promised": data.field(data.date(nullable=True), column="LFDAT", written="yyyy-mm-dd"),
    },
    questions=questions(warehouse, [all_rows(LEAD)]),
    state="approved",
    source=[
        source(
            "document", "handbook.pdf", place="page 4", quote="An order has a number.", digest=DIGEST,
            read_at=datetime(2027, 1, 31, 14, 30, tzinfo=timezone(timedelta(hours=1))), found_by=found_by("model", model="maker/model-large-1", prompt="v3"),
        ),
        source("person", "Mia"),
    ],
    owner=LEAD,
    valid_from=OF_2028,
    approved=approved(MIA, NOON, DIGEST, tested=True, note="Compared with the handbook."),
)  # fmt: skip

order_buyer = link(
    "order-buyer",
    title="The buyer of an order",
    description="Who ordered it. The same column names a company when the type is 2.",
    from_=(order, ["orderId", "line"]),
    to=("person", ["orderId", "line"]),
    many="from",
    when=("type", 1),
    state="approved",
    source=source("database", "shop.orders", place="orders.buyer", found_by=found_by("match", share=98)),
    owner=LEAD,
    valid_from=OF_2028,
    approved=approved(MIA, "2028-02-29T09:00:00Z", DIGEST, tested=True),
)

order_in_order = link(
    "order-in-order",
    title="The order that an order is part of",
    description="A large order is made of smaller ones.",
    from_=(order, ["orderId", "line"]),
    to=(order, ["orderId", "line"]),
    many="from",
    inside=True,
    state="approved",
    source=source("database", "shop.orders", place="orders.parent", found_by=found_by("match", share=98)),
    owner=LEAD,
    valid_from=OF_2028,
    approved=approved(MIA, "2028-02-29T09:00:00Z", DIGEST, tested=True),
)

ORDER_ID = {"orderId": data.text(optional=True)}

one_order = read(
    "one-order",
    description="By its number.",
    object=order,
    connection=finance,
    call=call.http(
        "POST", "/orders/{orderId}/search", query={"lang": "en"}, headers={"Accept-Language": "en"},
        body=lambda c: {"all": True, "number": c.input.orderId}, is_error=lambda c: none_of(is_missing(c.output.error)),
    ),
    input={"orderId": data.text()},
    output={"status": data.text(), "lines": data.list(data.text()), "error": data.text(optional=True)},
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL, approved=approved(MIA, NOON, DIGEST, tested=False),
)  # fmt: skip
by_table = read(
    "by-table",
    connection=warehouse,
    call=call.table(
        "shop.orders", {"orderId": "ORDER_NO"}, where=[call.where("ORDER_NO", "equals", lambda c: c.input.orderId), call.where("CLOSED_AT", "is_empty")],
        person="BUYER_MAIL", order=[("ORDER_NO", "down")], limit=1000, whole_table=True, behind=timedelta(days=1),
    ),
    input=ORDER_ID, output=data.list(data.object(ORDER_ID)), title="By a table", needs_all=True,
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip
QUERY = 'select ORDER_NO as "orderId"\nfrom shop.orders where ORDER_NO = :orderId and BUYER_MAIL = :for_person\n'
by_query = read(
    "by-query",
    connection=warehouse,
    call=call.query(QUERY, person="in_query", limit=10, behind="10m"),
    input=ORDER_ID, output=data.list(data.object(ORDER_ID)), title="By a query",
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip
by_question = ask_tables(
    "by-question", title="By a question in plain language", connection=warehouse, about=[order], person="row_rules", limit=100, behind="10m",
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip
by_own_documents = read(
    "by-own-documents", title="By the documents of the package", connection=papers,
    call=call.search(lambda c: c.input.question, by="both", limit=5),
    input={"question": data.text(optional=True)}, output=data.list(data.text()),
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip
by_knowledge = read(
    "by-knowledge", title="By a knowledge base of the area", connection=rules,
    call=call.search(
        lambda c: c.input.question,
        where=[
            call.fits("country", "one_of", case="customer.country", or_empty=True),
            call.fits("binding", "equals", True),
            call.fits("valid from", "at_most", today=True),
        ],
    ),
    input={"question": data.text(optional=True)}, output=data.list(data.text()),
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip
by_facts = read(
    "by-facts", title="By the facts of the documents", connection=papers,
    call=call.facts(lambda c: c.input.question, to=lambda c: c.input.question, steps=4, limit=200),
    input={"question": data.text(optional=True)}, output=data.list(data.text()),
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip
by_search = read(
    "by-search", title="By a search", connection=handbook, call=call.search(lambda c: c.input.question, limit=5), use="decide",
    input={"question": data.text(optional=True)}, output=data.list(data.text()),
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip
look_by_tool = read(
    "look-by-tool", title="By a tool", connection=tools, call=call.tool("find_order", DIGEST), input={}, output=data.text(),
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip
look_by_function = read(
    "look-by-function", title="By a function", connection=own, call=call.function("findOrder", "3"), input={}, output=data.text(),
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip

YES = {"yes": data.boolean(optional=True)}
may_close = rule(
    "may-close",
    title="May it be closed?",
    description="Only what is paid.",
    input={"country": data.text(optional=True), "amount": data.decimal(optional=True), "days": data.integer(optional=True)},
    output={**YES, "who": data.text(optional=True)},
    decided=decide.table(
        [
            decide.row(
                "near", when={"country": ["DE", "AT"], "amount": decide.range_of(at_least="0.00", less=Decimal("10.00")), "days": 3},
                then=lambda c: {"yes": True, "who": c.input.country}, note="From the handbook.",
            ),
            decide.row(
                "far", when={"country": "CH", "amount": decide.range_of(more="10.00", at_most="20.00"), "days": lambda c: c.input.days > 5}, then={"yes": False}
            ),
        ],
        fits="first", otherwise={"yes": False},
    ),
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL, approved=approved(MIA, NOON, DIGEST, tested=False),
)  # fmt: skip
by_words = rule(
    "by-words", title="By an expression", input={"amount": data.decimal(optional=True)}, output=YES,
    decided=decide.expressions({"yes": lambda c: decimal(c.input.amount) <= 500}),
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip
by_person = rule(
    "by-person", title="By a person", description="Whoever knows the customer decides.", input={}, output=YES, decided=decide.person(LEAD),
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip

close_order = action(
    "close-order",
    title="Close an order",
    description="It can be opened again.",
    object=order,
    connection=finance,
    call=call.http(
        "PATCH", "/orders/{orderId}", query={"lang": "en"}, headers={"X-Version": "3"}, body={"status": "closed"},
        is_error=lambda c: none_of(is_missing(c.output.error)),
    ),
    input={"orderId": data.text(), "amount": data.decimal(optional=True)},
    output={"status": data.text(optional=True), "error": data.text(optional=True)},
    effect="reversible",
    undo="open-order",
    key=lambda c: [c.input.orderId],
    key_sent_as=sent_in_field("request_id"),
    check=check(one_order, lambda c: c.output.status == "closed", with_=lambda c: {"orderId": c.input.orderId}, times=lambda c: length(c.output.lines), late=timedelta(minutes=15)),
    limit=[limit.sum("amount", money("500.00", "EUR"), per="week", for_="area"), limit.count(20, per="hour", for_="person")],
    approval=approval.needed(
        by=LEAD, people=2, deadline="4h", stand_in=HEAD, give_up="24h", clock="working_days", own="There are only two people.",
        together=approval.together(money("50.00", "EUR"), "They are many and small."),
    ),
    depends_on=["open", "customer.country"],
    unanswered_letter="ask",
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL, approved=approved(MIA, NOON, DIGEST, tested=False),
)  # fmt: skip
open_order = action(
    "open-order",
    title="Open an order again",
    object=order,
    connection=desk,
    call=call.update("incident", lambda c: c.input.orderId, {"state": 2, "note": "Open again"}),
    input={"orderId": data.text()},
    effect="compensated",
    undo=close_order,
    key=lambda c: [c.run.case_id],
    key_sent_as="none",
    check=check(one_order, lambda c: c.output.status == "open"),
    limit=limit.none("It only sets a mark."),
    approval=approval.never("It only sets a mark."),
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip
AMOUNT = {"amount": data.decimal()}
by_tool = action(
    "by-tool", title="By a tool", object=order, connection=tools, call=call.tool("close_order", DIGEST), input=AMOUNT, effect="final",
    key=["${run.caseId}"], key_sent_as=sent_in_header("X-Request-Id"), check=check(one_order, lambda c: True, changed_since="ask"), limit=limit.count(1, per="case", for_="workflow"),
    approval=approval.needed(
        when=lambda c: c.input.amount == Decimal("1.00"), by=LEAD, deadline="1m", stand_in=HEAD,
        in_parts=approval.added_up("amount", money("10.00", "USD"), within="7d", same=lambda c: [c.run.case_id, c.input.amount], name="sums"),
        as_before=approval.known_place(to=lambda c: [c.input.amount], whose=lambda c: [c.run.case_id], within="30d", first="fine", name="places"),
        never_by=lambda c: ["mia@shop.test", f"{c.run.case_id}@shop.test"],
    ),
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip
by_function = action(
    "by-function", title="By a function", object=order, connection=own, call=call.function("closeOrder", "3"),
    input=data.object(
        {
            **AMOUNT,
            "askedBy": data.from_person("email", optional=True),
            # one of two words that also has a length: only `Shape` itself can say it
            "word": data.Shape(
                {"type": "string", "title": "Word", "description": "The word.", "nullable": False, "enum": ["a", "b"], "minLength": 1, "maxLength": 20}, optional=True
            ),
            "price": data.decimal("EUR", minimum="0.00", maximum="9.99", sent_as_number=True, optional=True),
            "other": data.decimal(currency_field="currency", optional=True),
            "currency": data.text(optional=True),
            "line": data.integer(1, 2, minimum=1, maximum=2, title="Line", description="Its place.", nullable=False, optional=True),
            "open": data.boolean(title="Open", description="Still open.", nullable=False, optional=True),
            "asked": data.sql("postgres", optional=True),
            "tags": data.list(data.text(), min=0, max=5, title="Tags", description="Words.", nullable=True, optional=True),
            "scan": data.file(types=["application/pdf"], max_bytes=5_000_000, optional=True, reading="everything"),
            "buyer": data.object({"name": data.text()}, title="Buyer", description="Who ordered.", nullable=True, optional=True),
        },
        title="Order", description="Which one.", nullable=False,
    ),
    effect="final",
    key=lambda c: [c.run.case_id], key_sent_as="none", check=check("one-order", "true", changed_since="do_it", because="Others change it all day.", same=lambda c: {"word": c.output.status}, may_differ={"price": "It rounds."}),
    limit=limit.sum(lambda c: c.input.amount, money("1.00", "USD"), per="month", for_="agent"),
    approval=approval.needed(
        when=lambda c: c.input.amount > Decimal("0.50"), by=LEAD, deadline="1m", stand_in=HEAD, in_parts=approval.each_alone("Each one stands by itself."), as_before=approval.anywhere("It may go anywhere.")
    ),
    state="tested", source=SHOP, owner=LEAD, valid_from=FROM, valid_until=UNTIL,
)  # fmt: skip

letter = template("everything.docx", Path("../../../../packages/agent-spec/fixtures/v1/everything/templates/everything.docx"))
page = template("everything.html", Path("../../../../packages/agent-spec/fixtures/v1/everything/templates/everything.html"))

how_we_write = skill(
    "how-we-write",
    "How we write to customers. Read it before you write to one.",
    "# How we write\n\nShort sentences. The answer comes first, and then the reason.\n",
)
our_products = skill(
    "our-products",
    "What our products are called.",
    '# Our products\n\nA "Kit" is a box with parts, and a "Set" is one that is put together.\n',
)
helper = agent(
    "helper",
    description="Looks and acts.",
    role="You help.",
    instructions="Help.\n\n  With an indented line, 指示, and تعليمات.\n",
    model=main,
    mode="act",
    tools=[one_order, close_order, may_close],
    knows=[order, may_close],
    skills=[skill("tidy-desk", "How to keep a desk tidy.", "Put things back.\n")],
    always_read=[how_we_write, our_products],
    memory=memory(
        "How the order is packed.",
        about="orderId",
        keep="90d",
        propose=proposals(["How the order is packed", "Who takes it at the door"], ask=False, model=small),
    ),
    calculate=calculate(seconds=60, memory_mb=512),
    workbench=computing.workbench(
        "java",
        keep="7d",
        network="pages",
        sites=["files.shop.example.test"],
        packages={"npm": ["prettier", "@shop/*"], "pypi": ["pandas", "numpy"], "maven": ["org.shop:*", "org.shop.tools:printer"]},
        commands=50,
        command_seconds=60,
        processors=1,
        memory_mb=512,
        disk_mb=256,
        ask=computing.asked(LEAD, "2h", stand_in=HEAD, give_up="3h", clock="working_hours"),
    ),
    languages=only_in("en", "de", "uk", others="en"),
    sources=every_sentence(what_was_done=True, every_question=True, least="0.85", below="try_again", model=small),
    write_files=write_files(
        kinds=["docx", "csv", "picture"],
        templates=[
            fill_template(
                letter,
                lambda c: f"Order {c.input.orderId} in {c.run.case_id}",
                lambda c: {"orderId": c.input.orderId, "lines": ["a", "b"]},
                as_="pdf",
            ),
            fill_template(
                page,
                lambda c: f"Page {c.input.orderId}",
                lambda c: {"orderId": c.input.orderId, "photo": c.input.photo},
                scripts=True,
                pictures_from=["pictures.example.test"],
            ),
        ],
        data=[
            data_file(
                "lines",
                lambda c: f"Lines {c.input.orderId}",
                data.list(data.object({"line": data.text()})),
                description="For the next program.",
                as_="jsonl",
            ),
            data_file(
                "order",
                lambda c: f"Order {c.input.orderId}",
                {"orderId": data.text(), "price": data.decimal("EUR")},
                lambda c: {"orderId": c.input.orderId},
                amounts="number",
                layout="compact",
            ),
        ],
        language="de",
    ),
    input=data.object(
        {
            "orderId": data.text(title="Number", description="The number of the order.", min=1, max=20),
            "photo": data.file(
                types=["application/pdf", "image/*"],
                max_bytes=5_000_000,
                reading="itself",
                title="Photo",
                description="Of the order.",
                nullable=True,
                optional=True,
            ),
        },
        title="What it gets",
        description="One order.",
    ),
    output=data.object(
        {
            "text": data.text(nullable=True),
            "kind": data.choice("a", "b", optional=True),
            "price": data.decimal(minimum="0.00", maximum="99.99", currency_field="currency", sent_as_number=True, optional=True),
            "fee": data.decimal("EUR", optional=True),
            "query": data.sql("sqlserver", optional=True),
            "currency": data.text(optional=True),
            "count": data.integer(1, 2, 3, title="Count", description="How many.", nullable=True, minimum=1, maximum=3, optional=True),
            "ready": data.boolean(title="Ready", description="Whether it is ready.", nullable=True, optional=True),
            "buyer": data.object({"name": data.text()}, title="Buyer", description="Who ordered.", nullable=True, optional=True),
            "lines": data.list(data.text(), title="Lines", description="Its lines.", nullable=True, min=0, max=9, optional=True),
        },
        nullable=False,
    ),
    budget=money("1.00", "EUR"),
    budget_tokens=100_000,
    sign_of_life="Which orders do you close?",
    max_model_calls=5,
    max_answer_tokens=2000,
    max_tool_calls=5,
    timeout="10m",
)


count = script(
    "count", 'def run(input):\n    return input.get("a", 0) + 1\n', input={"a": data.integer(optional=True)}, output=data.integer(), seconds=5, memory_mb=128
)  # fmt: skip
count_again = script(
    "count-again", "export const run = ({ a = 0 }) => a + 1\n", language="javascript", input={"a": data.integer(optional=True)}, output=data.integer()
)  # fmt: skip


@workflow(
    "everything",
    description="Every kind of step, with every field.",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.orderId,
    case_keep="7d",
    again_open="wait",
    again_over="begin",
    again_ignore=["orderId"],
    case_class="official-sensitive",
    triggers=[
        start.manual("by-hand", title="By hand", open_to=[LEAD], case_key=lambda c: c.run.id, at_once=1, per_hour=10),
        start.api(
            "by-program", title="By a program", case_key=lambda c: c.run.id, about=lambda c: c.input.orderId, from_=lambda c: c.input.orderId, at_once=1,
            in_a_row=50, per_sender=40,
        ),
        start.event(
            "by-event", "access_key", title="By an event", case_key=lambda c: c.run.id, about=lambda c: c.input.orderId, from_=lambda c: c.input.orderId, at_once=1,
            in_a_row=30, per_sender=20, thanks="nothing", same_letter="begin", try_again=start.try_again(2),
        ),
        start.schedule(
            "at-night", "30 2 * * *", title="At night", time_zone="UTC", when_missed="once", input={"orderId": "all"}, case_key=lambda c: c.run.id, at_once=1,
            try_again=start.try_again(5, pause="30m", longer=True, not_after="06:00", errors=["system_away", "time_up"], tell_each=True),
        ),
    ],
    input=ORDER_ID,
    deadline="30d",
    safe_again="from_failed_step",
)  # fmt: skip
def everything(w: Steps) -> Mapping[str, Value]:
    a: Mapping[str, Value] = {"orderId": "a"}
    think = w.agent(
        "think",
        helper,
        a,
        description="First.",
        after=[],
        when=True,
        sources=every_sentence(what_was_done=True, every_question=True, least="1", below="say_so", model=small),
        retry=retry(2, "1s", errors="any_error"),
        timeout="1m",
        on_failure="continue",
    )
    look = w.read(
        "look", one_order, a, description="Then.", after=[think], when=True, retry=retry(2, "1s"), timeout="1m", on_failure="continue"
    )
    judge = w.rule("judge", may_close, {"country": "DE"}, description="Then.", after=["look"], when=True, on_failure="continue")
    close = w.action(
        "close",
        close_order,
        a,
        description="Then.",
        after=[judge],
        when=True,
        retry=retry(2, "1s", errors="before_effect"),
        timeout=timedelta(minutes=1),
    )
    with close.on_failure(then="continue"):
        w.end("sorry")
    ask = w.ask(
        "ask",
        description="Then.",
        after=[close],
        when=True,
        to=LEAD,
        question="What now?",
        form=[
            form.choice("choice", {"x": "The X"}, help="Take one.", required=True),
            form.number("number", help="Write one.", required=False, min=0, max="9.5"),
            form.date("day", help="Take one.", required=False, min="2027-01-01", max=date(2027, 12, 31)),
            form.text("words", help="Write some.", required=False, max_length=100),
            form.file(
                "file", help="Take one.", required=False, max_bytes=1_000_000, types=["application/pdf", "image/*"], reading="everything"
            ),
        ],
        deadline="1h",
        stand_in=HEAD,
        give_up="3h",
        clock="working_hours",
        never_by=[f"{w.run.case_id}@shop.test"],
        on_failure="stop",
    )
    fork = w.choose("fork", description="Then.", after=[ask], when=True, on_failure="stop")
    with fork.when("left", False):
        w.read("left-look", one_order, a, title="Look")
    with fork.otherwise(title="Neither"):
        pass
    both = w.parallel("both", description="Then.", after=[fork], when=True, at_once=1, on_failure="stop")
    with both.branch("up"):
        w.read("up-look", one_order, a, title="Look")
    with w.each("every", look.output.lines, description="Then.", after=[both], when=True, at_once=2, max=10, on_failure="stop") as every:
        inside: Step = w.read("every-look", one_order, a, title="Look")
        every.gives({"status": inside.output.status})
    with w.repeat("again", description="Then.", after=[every], when=True, max=2, on_failure="stop") as again:
        inside = w.read("again-look", one_order, a, title="Look")
        again.until(True)
        again.gives({"status": inside.output.status})
    w.wait("rest", timedelta(hours=1), description="Then.", after=[again], when=True, on_failure="stop")
    w.wait_until("morning", ask.output.day)
    news = w.wait_for_event("news", "order-paid", key=w.input.orderId, deadline="2d", output={})
    compute = w.code(
        "compute", own, "sum", "1", {"a": 1}, output=data.integer(), description="Then.", after=[news], when=True, retry=retry(1, "1s"), timeout="5s", on_failure="stop"
    )  # fmt: skip
    counted = w.script(
        "counted",
        count,
        {"a": 1},
        title="Count again",
        description="Then.",
        after=[compute],
        when=True,
        retry=retry(1, "1s"),
        on_failure="stop",
    )
    filled = w.write_file(
        "letter",
        "Letter",
        template=letter,
        input={"orderId": "a", "lines": look.output.lines},
        as_="pdf",
        language="de",
        description="Then.",
        after=[counted],
        when=True,
        retry=retry(2, "1s"),
        on_failure="stop",
    )
    w.write_file("words", "Words", content="Order {{orderId}}", input={"orderId": "a"}, as_="txt")
    w.write_file("table", "Table", rows=every.output, columns={"status": "Status"}, as_="csv")
    w.write_file(
        "page",
        "Page",
        blocks=[
            blocks.heading("Order {{orderId}}", level=1),
            blocks.text("It is here."),
            blocks.figures({"Lines": "{{count}}"}),
            blocks.table("lines", {"line": "Line"}),
            blocks.picture("photo", "The order"),
        ],
        input={"orderId": "a", "count": 1, "lines": [{"line": "One"}], "photo": "https://pictures.example.test/a.png"},
        as_="html",
        pictures_from=["pictures.example.test"],
    )
    w.write_file("site", "Site", template=page, input={"orderId": "a", "photo": filled.output.file}, scripts=True)
    values = w.write_file(
        "data",
        "Data",
        value={"orderId": w.input.orderId, "fee": "1.50"},
        shape={"orderId": data.text(), "fee": data.decimal(optional=True)},
        amounts="number",
        layout="compact",
        as_="json",
    )
    sort = w.classify(
        "sort", w.input.orderId, description="Then.", after=[values], when=True, question="Which one is it?",
        classes={"near": scoring.one_class("Near", "The first one.", examples=["One"]), "far": scoring.one_class("Far", "The second one.")},
        model=small, votes=3, set_right=scoring.set_right(200, "sha256:" + "0123456789abcdef" * 4, {60: 50, 95: 90}),
        budget=money("0.05", "EUR"), budget_tokens=10_000, retry=retry(2, "1s"), timeout="1m", on_failure="stop",
    )  # fmt: skip
    best = w.rank(
        "best", look.output.lines, description="Then.", after=[sort], when=True, by="The shortest one first.", max=9, model=small, at_once=2,
        budget=money("0.05", "EUR"), budget_tokens=10_000, retry=retry(2, "1s"), timeout="1m", on_failure="stop",
    )  # fmt: skip
    better = w.improve(
        "better", helper, {"orderId": "a"}, description="Then.", after=[best], when=True,
        score=scoring.by_rule(may_close, lambda c: {"country": c.output.text}, field="who"), good_from="4.5", at_once=2, max=6, without_gain=2,
        budget=money("1.00", "EUR"), budget_tokens=200_000, timeout="10m", on_failure="stop",
    )  # fmt: skip
    shared = w.plan(
        "shared", helper, {"orderId": "a"}, description="Then.", after=[better], when=True, goal="Look at it.", tools=[one_order], at_once=2, max=6, rounds=2,
        worker=planning.one_worker(model="main", max_model_calls=5, timeout="2m", budget=money("0.10", "EUR"), budget_tokens=50_000),
        approval=planning.looked_at(LEAD, "2h", stand_in=HEAD, give_up="3h", clock="working_hours"), budget=money("1.00", "EUR"), budget_tokens=200_000, timeout="10m",
        on_failure="stop",
    )  # fmt: skip
    office = w.computer(
        "office", helper, {"orderId": "a"}, description="Then.", after=[shared], when=True, goal="Look at the page.",
        browser=computing.browser(
            pages, sites=["shop.example.test", "*.shop.example.test"], start=f"https://shop.example.test/{w.input.orderId}", sign_in="person",
            without_asking=["Search"],
        ),
        files=True, commands=calculate(seconds=20, memory_mb=256), ask=computing.asked(LEAD, "2h", stand_in=HEAD, give_up="3h", clock="working_hours"),
        budget=money("0.50", "EUR"), budget_tokens=50_000, timeout="5m", on_failure="stop",
    )  # fmt: skip
    w.keep_in_knowledge(
        "kept", rules, description="Then.", after=[office], when=True, key=f"order-{w.input.orderId}", name=f"Order {w.input.orderId}",
        text=f"Order {w.input.orderId} is here.", fields={"order": w.input.orderId, "of": ["shop"]}, readers=[LEAD], hide=["name", "email"],
        then="wait", deadline="3d", on_failure="stop",
    )  # fmt: skip
    w.keep_in_knowledge("files", rules, items=every.output, key=lambda c: f"file-{c.index}", file=filled.output.file, then="go_on")
    w.keep_in_knowledge("there", rules, key=f"order-{w.input.orderId}", look=True)
    out = w.keep_in_knowledge("out", rules, key=f"order-{w.input.orderId}", take_out=True)
    bench = w.workbench(
        "bench", helper, {"orderId": "a"}, description="Then.", after=[out], when=True, goal="Repair the file.",
        workbench=computing.workbench(
            "node", keep="7d", network=pages, sites=["files.shop.example.test"],
            packages={"npm": ["prettier", "@shop/*"], "pypi": ["pandas"], "maven": ["org.shop:*"]},
            commands=50, command_seconds=60, processors=1, memory_mb=512, disk_mb=256, ask=computing.asked(LEAD, "2h", stand_in=HEAD, give_up="3h", clock="working_hours"),
        ),
        budget=money("0.50", "EUR"), budget_tokens=100_000, timeout="10m", on_failure="stop",
    )  # fmt: skip
    more = w.workflow(
        "more",
        "everything",
        {"orderId": "b"},
        description="Then.",
        after=[bench],
        when=True,
        connections={"finance": "second"},
        on_failure="stop",
    )
    w.end("closed", id="over", description="Last.", after=[more], when=True, state="done", message=f"Closed {w.input.orderId}.")
    with w.on_failure():
        w.end("failed", state="failed")
    return {"text": think.output.text}


@workflow(
    "about-a-person",
    title="Decide about a person",
    time_zone="Europe/Berlin",
    case_key="${input.orderId}",
    input=ORDER_ID,
    deadline="1d",
    decides_about=decides_about("the customer", review_by=HEAD, how="Write to us within a month."),
)
def about_a_person(w: Steps) -> None:
    w.end("closed", id="over", message="Your order is closed.")


closing_orders = document(
    "closing-orders", "Closing orders", source="closing-orders.pdf", date="2026-11-02", class_="official",
    body="# Closing orders\n\n## When an order is closed\n\nAn order is closed when it was paid and sent. Until then it stays open.\n\n"
    "## An example\n\nMia ordered number 7. Tom paid for it.\n",
)  # fmt: skip
closing_facts = facts(
    closing_orders,
    things={
        "order-7": thing(order, "Order 7", also=["The order of May"], about="The one that was sent twice."),
        "mia": thing("person", "Mia"),
        "tom": thing("person", "Tom"),
    },
    facts=[
        fact("mia-ordered", "order-7", order_buyer, "mia", "Mia ordered number 7.", state="approved"),
        fact("not-read-yet", "order-7", order_buyer, "tom", "Tom paid for it."),
    ],
)


package = agent_package(
    "everything",
    version="2.0.0-draft.1",
    title="كل شيء · 一切 · Everything 🧰",
    description="Every field of the format at least once.\nIt is no sensible process.\n",
    owner=MIA,
    content_rules=content.rules(
        data=[
            content.data("name", "birth_date", places=["from_outside", "to_model"], then="hide"),
            content.data("iban", then="refuse"),
            content.data("date", "link", places=["to_model"], then="hide"),
        ],
        hidden_as=content.hidden_as(date="moved", link="person"),
        own=[content.own("Price list", words=["Preisliste 2027", "price list 2027"], pattern="K-[0-9]{6}", places=["to_system"], then="ask", severity="critical")],
        topics=[
            content.topic(
                "Legal advice", about="Whether somebody has a right, how a lawsuit would end, or what to write to a court.",
                places=["input", "to_system"], then="by_severity", severity="medium",
            ),
        ],
        harm=[content.harm("threats", "hate", level="medium", places=["input"], then="note")],
        orders_wait=True,
        only_topics=content.only_topics(
            [
                content.allowed("Orders", about="Orders, what they cost and when they come", examples=["Where is my order?", "Wo ist meine Bestellung?"]),
                content.allowed("Returns", about="Sending something back"),
            ],
            sure="strict", several="refuse", then="ask_again", away="wait",
            says={"de": "Ich helfe Ihnen bei Bestellungen und Rückgaben.", "any": "I can help you with orders and returns."},
        ),
        sense=content.sense(least="0.9", then="say", says="I did not understand that."),
        severity=content.severity(low="warn", medium="ask", high="ask", critical="refuse", of={"iban": "critical", "claims-human": "critical"}),
        judged=content.judged(
            sets={"gdpr": ["asks-health-data", "refuses-rights"], "common": ["legal-advice"]},
            own=[
                content.in_words(
                    "Discounts", rule="No discount above 10 percent is promised.", against=["You get 25 percent off."], fine=["You get 5 percent off."],
                    severity="high", places=["to_system"],
                ),
            ],
            places=["input", "to_system"], model="judge", away="go_on", most_usd="0.02", most_seconds=8,
        ),
    ),
    keep_files="90d",
    parts=[
        everything, count_again, about_a_person, order_buyer, order_in_order, by_table, by_query, by_question, by_search, by_own_documents, by_knowledge, by_facts, closing_facts, look_by_tool, look_by_function, by_words, by_person, open_order, by_tool, by_function,
        policy("all", 'permit (principal == Agent::"helper", action, resource);\n'),
        testing.package_test(
            "all", everything, title="Everything that a test can say", description="It would not pass.", must=False, at="2027-03-28T01:59:00+01:00",
            person=testing.person("mia.member", roles=[LEAD], name="Mia Member", email="mia.member@example.test"), input={"orderId": "a"},
            start={"finance": {"orders": []}, "desk": {"incident": [{"state": 1}]}},
            answers=[
                testing.answer("close", "none", by=LEAD, reason="On holiday.", after="2h"),
                testing.filled("ask", {"choice": "x"}),
            ],
            events=[testing.event("news", {}, after="1h")],
            faults=[testing.fault(finance, "slow", tool=one_order, times=2, delay="10s")],
            expect=testing.expect(
                result="closed", state="overdue", systems=[testing.shows(one_order, "true", with_={"orderId": "a"}, within="3s")],
                actions=[testing.happened(close_order, 0, with_={"orderId": "a"})], output=[lambda c: c.output.text != ""], judge=["Is the text polite?"],
                other_changes=[testing.other_change(finance, "orders.last_seen", "The system sets it at each read.")],
            ),
        ),
        testing.package_test(
            "one-agent", helper, title="The agent alone", memory=[testing.remembered(helper, "Pack it in one box.", about="o-1")], input={"orderId": "o-1"},
            recorded=[
                testing.recorded(one_order, {"status": "open", "lines": ["a lamp", "a chair"]}, with_={"orderId": "o-1"}),
                testing.recorded(close_order, with_={"orderId": "o-1"}, after="2h"),
                testing.recorded(open_order, refused=("not_found", "There is no such order.")),
                testing.recorded("shop.count", 2),
            ],
            expect=testing.expect(state="done"),
        ),
        testing.package_test(
            "one-rule", may_close, title="The rule alone", input={"country": "DE", "amount": "9.99", "days": 3}, made_from=testing.made_from(DIGEST, DIGEST),
            expect=testing.expect(output=[lambda c: c.output.yes == True]),  # noqa: E712
        ),
        testing.package_test(
            "one-action", close_order, title="The action alone", input={"amount": "1.00"},
            expect=testing.expect(state="failed", actions=[testing.happened(close_order, 0)]),
        ),
    ],
)  # fmt: skip
