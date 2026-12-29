"""packages/agent-spec/fixtures/v1/supplier-claims in Python: files that a program writes.

A letter from a template of Word, a table from one of Excel, slides from one of PowerPoint, and two files without a template.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date
from pathlib import Path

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
    kept,
    limit,
    money,
    policy,
    read,
    retry,
    role,
    sent_in_header,
    source,
    start,
    template,
    testing,
    workflow,
)  # fmt: skip
from nexgile_adk.expr import all_of, date_add, is_missing, length, none_of, sum_of, today, where

FOLDER = Path("../../../../packages/agent-spec/fixtures/v1/supplier-claims")
PURCHASING, PURCHASING_LEAD, FINANCE_LEAD = role("purchasing"), role("purchasing-lead"), role("finance-lead")

# --- What the supplier's page can do ----------------------------------------------------------------------------------------------------------

suppliers = connection("suppliers", "http", title="The page on which suppliers take claims", access="itself")
SINCE = "2026-12-01"
PAGE = source("service", "suppliers", place="GET /claims/{order}")
ORDER = data.text(min=1, max=40)

claim = business_object(
    "claim",
    description="What a supplier has to deliver later or to pay back.",
    key=["order"],
    fields={
        "order": data.text(title="Number of the order"),
        "supplierId": data.text(title="Number of the supplier"),
        "total": data.decimal("EUR"),
        "state": data.choice("none", "sent"),
    },
    state="approved",
    source=PAGE,
    owner=PURCHASING_LEAD,
    valid_from=SINCE,
)

get_claim = read(
    "get-claim",
    title="Look whether a claim is out",
    object=claim,
    connection=suppliers,
    call=call.http("GET", "/claims/{order}"),
    input={"order": ORDER},
    output={"order": data.text(), "state": data.choice("none", "sent")},
    state="approved",
    source=PAGE,
    owner=PURCHASING_LEAD,
    valid_from=SINCE,
)

send_claim = action(
    "send-claim",
    title="Send a claim to a supplier",
    object=claim,
    connection=suppliers,
    call=call.http("POST", "/claims"),
    input={
        "supplierId": data.text(min=1, max=40),
        "order": ORDER,
        "total": data.decimal("EUR", minimum="0.01"),
        "letter": data.file(title="The letter", types=["application/pdf"]),
        "table": data.file(title="The table", types=["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]),
    },
    # whoever has read a letter cannot forget it
    effect="final",
    key=lambda c: [c.input.order],
    key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(get_claim, lambda c: c.output.state == "sent", with_=lambda c: {"order": c.input.order}),
    limit=limit.sum("total", money("100000.00", "EUR"), per="day", for_="area"),
    approval=approval.needed(by=FINANCE_LEAD, deadline="5d", stand_in=role("finance-head")),
    state="approved",
    source=source("person", "role:finance-head", quote="Nothing leaves the company before the finance lead has said yes."),
    owner=PURCHASING_LEAD,
    valid_from=SINCE,
)

# --- The letter and its table -----------------------------------------------------------------------------------------------------------------

claim_letter = template("claim.docx", FOLDER / "templates/claim.docx")
differences = template("differences.xlsx", FOLDER / "templates/differences.xlsx")
week_slides = template("week.pptx", FOLDER / "templates/week.pptx")

sentence = kept(
    "sentence", description="What the letter has to say as well, until it is written again.", holds=data.text(max=1000),
    key=lambda c: c.run.case_id, keep="30d",
)  # fmt: skip

NOTE = """\
# Claim for order {{order}}

{{supplier}} was asked for {{total}} euros until {{answer_by}}.

{{#lines}}
- {{missing}} of {{part}}, {{name}}{{#note}}: {{note}}{{/note}}
{{/lines}}

Please put the parts that still come on the shelf **"Claims"**, and not with the others.
"""


@workflow(
    "claim-delivery",
    title="Claim a short delivery",
    description="What came is compared with what was ordered. The supplier gets a letter as a PDF, with a table for their own program.",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.order,
    case_keep="365d",
    triggers=[start.manual("by-hand"), start.api("from-the-goods-desk")],
    input={
        "order": data.text(title="Number of the order", min=1, max=40),
        "delivered": data.date(title="Day of the delivery"),
        "supplier": data.object({
            "id": data.text(title="Number of the supplier", min=1, max=40),
            "name": data.text(title="Name", min=1, max=200),
            "street": data.text(title="Street", max=200, optional=True),
            "city": data.text(title="Town", min=1, max=200),
            "contact": data.text(title="Who the letter speaks to", max=200, optional=True),
        }),
        "lines": data.list(data.object({
            "part": data.text(title="Number of the part", min=1, max=40),
            "name": data.text(title="Name", max=200),
            "ordered": data.integer(title="Ordered", minimum=0),
            "came": data.integer(title="Came", minimum=0),
            "price": data.decimal("EUR", title="Price of one"),
            "note": data.text(title="What the goods desk wrote", max=500, optional=True),
        }), title="The parts of the delivery", max=5000),
    },
    kept=[sentence],
    deadline="30d",
)  # fmt: skip
def claim_delivery(w: Steps) -> Mapping[str, Value]:
    compare = w.data("compare", title="Compare what came with the order")
    missing = compare.item.ordered - compare.item.came
    counted = compare.each("counted", w.input.lines, {"missing": missing, "value": missing * compare.item.price})
    short = compare.result("short", where(counted, "missing", ">", 0))
    total = compare.result("total", sum_of(short, "value"))
    day = compare.result("today", today())
    answer_by = compare.result("answer_by", date_add(day, 10, "working_days"))
    w.end("complete", title="Nothing is missing", when=length(short) == 0, message=f"All parts of the order {w.input.order} came.")

    table = w.write_file(
        "table",
        f"Differences {w.input.order}",
        title="Write the table for the supplier",
        description="The workbook calculates by itself, so the supplier can change a number and see what comes out.",
        template=differences,
        input={"order": w.input.order, "supplier": w.input.supplier.name, "delivered": w.input.delivered, "lines": short},
    )

    with w.repeat("until-it-is-right", max=5, title="Write the letter until it is right") as right:
        wish = w.remember("sentence", sentence, look=True, title="Does the letter have to say something as well?")
        letter = w.write_file(
            "letter",
            f"Letter to {w.input.supplier.name}",
            title="Write the letter",
            description="In the second round it is version 2 of the same file.",
            template=claim_letter,
            as_="pdf",
            language="en",
            retry=retry(3, "30s"),
            input={
                "order": w.input.order,
                "day": day,
                "delivered": w.input.delivered,
                "supplier": w.input.supplier,
                "lines": short,
                "total": total,
                "answer_by": answer_by,
                "wish": wish.output.value,
            },
        )
        look = w.ask(
            "look",
            title="Is the letter right?",
            to=PURCHASING,
            question=f"Letter {letter.output.version} for the order {w.input.order} claims {total}. Is it right? "
            f"The letter is {letter.output.file} and its table is {table.output.file}.",
            form=[
                form.choice(
                    "answer", {"send": "Yes, it can go to the finance lead", "again": "No, it has to say something as well"},
                    label="Is it right?", required=True,
                ),
                form.text(
                    "sentence", label="What it has to say as well", help="The supplier reads this sentence as you write it.", max_length=1000
                ),
            ],
            deadline="2d",
            stand_in=PURCHASING_LEAD,
        )  # fmt: skip
        w.remember(
            "keep-sentence", sentence, set=look.output.sentence,
            title="Keep the sentence for the next letter", when=none_of(is_missing(look.output.sentence)),
        )  # fmt: skip
        right.until(look.output.answer == "send")
        right.gives({"letter": letter.output.file, "version": letter.output.version})

    w.action(
        "send",
        send_claim,
        {
            "supplierId": w.input.supplier.id,
            "order": w.input.order,
            "total": total,
            "letter": right.output.letter,
            "table": table.output.file,
        },
        title="Send the claim to the supplier",
        on_failure="stop",
    )
    note = w.write_file(
        "note",
        f"Note {w.input.order}",
        title="Write a note for the goods desk",
        content=NOTE,
        as_="md",
        input={"order": w.input.order, "supplier": w.input.supplier.name, "total": total, "answer_by": answer_by, "lines": short},
    )
    w.end("claimed", title="The claim is out", message=f"{w.input.supplier.name} has the claim.")
    return {"total": total, "letter": right.output.letter, "table": table.output.file, "note": note.output.file}


# --- The slides for the meeting -----------------------------------------------------------------------------------------------------------------


@workflow(
    "claims-of-the-week",
    title="Claims of a week",
    description="Slides for the meeting on Monday, and the same numbers for the accounting program.",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input["from"],
    case_keep="365d",
    triggers=[start.manual("by-hand")],
    input={
        "from": data.date(title="First day"),
        "until": data.date(title="Last day"),
        "claims": data.list(data.object({
            "order": data.text(title="Number of the order", max=40),
            "supplier": data.text(title="Supplier", max=200),
            "missing": data.integer(title="Missing parts"),
            "value": data.decimal("EUR", title="Value"),
        }), title="The claims of the week", max=200),
        "plan": data.text(title="What we do next", max=4000),
    },
    deadline="1h",
)  # fmt: skip
def claims_of_the_week(w: Steps) -> Mapping[str, Value]:
    first = w.input["from"]
    sums = w.data("sums", title="Add up the claims")
    count = sums.result("count", length(w.input.claims))
    total = sums.result("total", sum_of(w.input.claims, "value"))
    slides = w.write_file(
        "slides",
        f"Claims from {first}",
        title="Write the slides for the meeting",
        template=week_slides,
        language="en",
        input={"from": first, "until": w.input.until, "claims": w.input.claims, "plan": w.input.plan, "count": count, "total": total},
    )
    table = w.write_file(
        "list",
        f"Claims from {first}",
        title="Write the list for the accounting program",
        description="It reads numbers with a comma, and columns with a semicolon between them.",
        rows=w.input.claims,
        columns={"order": "Order", "supplier": "Supplier", "value": "Amount in euros"},
        as_="csv",
        language="de",
    )
    w.end("written", title="Both files are there")
    return {"slides": slides.output.file, "list": table.output.file}


# --- The tests ----------------------------------------------------------------------------------------------------------------------------------

MONDAY = date(2027, 3, 1)
NORDWIND = {"id": "S-7", "name": "Nordwind Parts", "city": "20095 Test Town"}


def line(part: str, name: str, ordered: int, came: int, price: str, **note: str) -> dict[str, Value]:
    return {"part": part, "name": name, "ordered": ordered, "came": came, "price": price, **note}


a_sentence_more = testing.package_test(
    "a-sentence-more",
    claim_delivery,
    title="The purchasing lead wants a sentence more, and the second letter goes out",
    input={
        "order": "O-4711",
        "delivered": MONDAY,
        "supplier": {**NORDWIND, "contact": "Ms Jansen"},
        "lines": [
            line("P-1", "Seal ring", 10, 8, "2.50"),
            line("P-2", "Impeller", 4, 4, "80.00"),
            line("P-3", "Housing", 2, 1, "210.00", note="The box was open."),
        ],
    },
    answers=[
        testing.filled("look", {"answer": "again", "sentence": "Please close the boxes with tape."}, by=PURCHASING),
        testing.filled("look", {"answer": "send"}, by=PURCHASING),
        testing.answer("send", "yes", by=FINANCE_LEAD),
    ],
    expect=testing.expect(
        result="claimed",
        output=["${output.total} == 215.00", lambda c: all_of(none_of(is_missing(c.output.letter)), none_of(is_missing(c.output.table)))],
        kept=[testing.kept(sentence, "Please close the boxes with tape.", key="${run.caseId}")],
        actions=[testing.happened(send_claim, 1, with_={"order": "O-4711", "total": "215.00"})],
    ),
)
nothing_is_missing = testing.package_test(
    "nothing-is-missing",
    claim_delivery,
    title="When all parts came, no letter is written",
    input={"order": "O-4712", "delivered": MONDAY, "supplier": NORDWIND, "lines": [line("P-1", "Seal ring", 10, 10, "2.50")]},
    expect=testing.expect(result="complete", actions=[testing.happened(send_claim, 0)]),
)
slides_and_list = testing.package_test(
    "slides-and-list",
    claims_of_the_week,
    title="Slides and a list for a week with one claim",
    input={
        "from": MONDAY,
        "until": date(2027, 3, 7),
        "claims": [{"order": "O-4711", "supplier": "Nordwind Parts", "missing": 3, "value": "215.00"}],
        "plan": "We ask **Nordwind Parts** to close the boxes.",
    },
    expect=testing.expect(
        result="written", output=[lambda c: all_of(none_of(is_missing(c.output.slides)), none_of(is_missing(c.output["list"])))]
    ),
)

package = agent_package(
    "supplier-claims",
    version="1.0.0",
    title="Claim a short delivery",
    description="A delivery is compared with its order. A letter and a table say what is missing, a person reads them, and nothing leaves the company before the finance lead has said yes.",
    owner=PURCHASING_LEAD,
    parts=[
        claim_delivery, claims_of_the_week, a_sentence_more, nothing_is_missing, slides_and_list,
        policy("claims", FOLDER / "policies/claims.cedar"),
    ],
)  # fmt: skip
