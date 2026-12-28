"""packages/agent-spec/fixtures/v1/judges in Python: judges of every kind, and every check by a program."""

from nexgile_adk import (
    agent,
    agent_package,
    business_object,
    call,
    connection,
    data,
    judge,
    judging,
    model,
    money,
    policy,
    read,
    role,
    source,
    testing,
)  # fmt: skip

LEAD = role("service-lead")
SINCE = "2026-01-01"
INVOICE_ID = {"invoiceId": data.text(min=1, max=40)}

ledgerly = connection("ledgerly", "http", title="Ledgerly", access="itself")
main = model("main", description="Writes the letters.")
other = model("judge", description="Judges them. Another model than the one that writes.")

invoice = business_object(
    "invoice",
    description="What a customer has bought, and for how much.",
    key=["id"],
    fields={"id": data.text(title="Number"), "total": data.decimal("EUR")},
    state="approved",
    source=source("person", "Cora"),
    owner=LEAD,
    valid_from=SINCE,
)
get_invoice = read(
    "get-invoice",
    title="Read an invoice",
    object=invoice,
    connection=ledgerly,
    call=call.http("GET", "/invoices/{invoiceId}"),
    input=INVOICE_ID,
    output={"id": data.text(), "total": data.decimal("EUR")},
    state="approved",
    source=source("service", "ledgerly", place="GET /invoices/{invoiceId}"),
    owner=LEAD,
    valid_from=SINCE,
)
get_customer = read(
    "get-customer",
    title="Read who the customer is",
    connection=ledgerly,
    call=call.http("GET", "/customers/{invoiceId}"),
    input=INVOICE_ID,
    output={"name": data.text()},
    state="approved",
    source=source("service", "ledgerly", place="GET /customers/{invoiceId}"),
    owner=LEAD,
    valid_from=SINCE,
)

letters = agent(
    "letters",
    title="Answers about returns",
    role="You answer customers of a shop who ask about returns.",
    instructions=(
        "Look at the invoice first. Answer in German, in at most five sentences.\nNever promise a day on which the money comes.\n"
    ),
    model=main,
    mode="read",
    tools=[get_invoice, get_customer],
    input={**INVOICE_ID, "question": data.text(max=20_000)},
    output={"letter": data.text(max=5_000), "refund": data.decimal("EUR")},
    budget=money("0.10", "EUR"),
    max_model_calls=5,
    max_tool_calls=5,
    timeout="5m",
)

instructions = judge(
    "instructions",
    title="Follows its instructions",
    version=1,
    ready="follows-instructions",
    good_from=5,
    of=lambda c: c.output.letter,
    for_="every_test",
)
same_meaning = judge(
    "same-meaning",
    title="Same meaning as the known answer",
    version=1,
    ready="same-meaning",
    of=lambda c: c.output.letter,
    for_="named",
)
complete = judge(
    "refund-letter-complete",
    title="Refund letter is complete",
    description="What a letter about a refund always has to say.",
    version=3,
    question="Does the letter say how much money comes back, by when, and what the customer has to do next?",
    scale=judging.points(
        "It says how much money comes back.", "It says by when the money comes back.", "It says what the customer has to do next."
    ),
    good_from=3,
    model=other,
    judges=2,
    sees=["input", "instructions", "sources"],
    examples=[
        judging.example("You get 120.00 euros back within 14 days. You need to do nothing.", 3),
        judging.example("You get your money back.", 0, because="No sum, no time, and nothing about what comes next."),
    ],
    of=lambda c: c.output.letter,
)
easy_to_read = judge(
    "easy-to-read",
    question="How easy is the letter to read for somebody who knows nothing about bookkeeping?",
    scale=judging.levels(
        "Nobody understands it without help.",
        "It has several words that only bookkeepers know.",
        "One word or one long sentence stops the reader.",
        "Everybody understands it at once.",
    ),
    good_from=3,
    own_model="allowed",
)
polite = judge("polite", title="Speaks with respect", question="Does the letter speak to the customer with respect?", scale="yes_no")
how_sure = judge(
    "how-sure",
    title="Promises nothing that is open",
    question="How many of the promises in the letter are already decided? With no promise at all, say 100.",
    scale="percent",
    good_from=100,
)
in_german = judge("in-german", title="Written in German", check=judging.language("de"), of=lambda c: c.output.letter, for_="every_test")
invoice_once = judge("invoice-once", title="Reads the invoice once", check=judging.tool(get_invoice, max=1), for_="every_test")
invoice_first = judge("invoice-first", title="Reads the invoice first", check=judging.order(get_invoice, get_customer), for_="every_test")

package = agent_package(
    "judges",
    version="1.0.0",
    title="Answers about returns",
    description="One agent answers customers about returns, and judges of every kind say whether its letters are good.",
    owner=LEAD,
    parts=[
        instructions,
        in_german,
        invoice_once,
        invoice_first,
        policy(
            "service",
            "// The agent looks at the invoice and at the customer. It changes nothing.\n"
            'permit (principal == Agent::"letters", action in [Action::"get-invoice", Action::"get-customer"], resource);\n',
        ),
        testing.package_test(
            "lamp-came-broken",
            letters,
            title="The lamp came broken",
            start={"ledgerly": {"invoices": [{"id": "INV-1", "total": "120.00"}]}},
            input={"invoiceId": "INV-1", "question": "Die Lampe kam kaputt an. Was passiert mit meinem Geld?"},
            expect=testing.expect(
                judges=[
                    testing.judged(complete, good_from=2),
                    testing.judged(same_meaning, known="Sie bekommen 120,00 Euro zurück. Sie müssen nichts tun."),
                    testing.judged(easy_to_read, of=lambda c: c.output.letter),
                    testing.judged(polite),
                    testing.judged(how_sure),
                    testing.checked(judging.contains("120,00", "Euro"), of=lambda c: c.output.letter),
                    testing.checked(judging.contains("garantiert", "sofort", how="none")),
                    testing.checked(judging.equals("120.00"), of=lambda c: c.output.refund),
                    testing.checked(judging.pattern("[0-9]+,[0-9]{2} (Euro|€)"), of=lambda c: c.output.letter),
                    testing.checked(judging.pattern("INV-[0-9]+", found=False)),
                    testing.checked(judging.shape({"letter": data.text(min=1)})),
                    testing.checked(judging.length("words", min=5, max=120), of=lambda c: c.output.letter),
                    testing.checked(judging.language("de"), of=lambda c: c.output.letter),
                    testing.checked(judging.number(min="0.01", max="120.00"), of=lambda c: c.output.refund),
                    testing.checked(judging.tool(get_invoice, min=1, max=2)),
                ],
            ),
        ),
        testing.package_test(
            "two-reads-in-order",
            letters,
            title="The invoice is read before the answer",
            start={"ledgerly": {"invoices": [{"id": "INV-2", "total": "40.00"}]}},
            input={"invoiceId": "INV-2", "question": "Bekomme ich mein Geld zurück?"},
            expect=testing.expect(output=["${output.refund} == 40.00"], judges=[testing.checked(judging.order(get_invoice, get_customer))]),
        ),
    ],
)
