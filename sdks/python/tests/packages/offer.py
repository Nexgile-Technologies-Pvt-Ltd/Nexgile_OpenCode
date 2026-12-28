"""packages/agent-spec/fixtures/v1/offer in Python: a customer and an auditor answer, and neither of them has an account."""

from __future__ import annotations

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

SALES, FINANCE, SINCE = role("sales-lead"), role("finance-lead"), "2026-01-01"
NUMBER, MONTH = data.text(min=1, max=40), data.text(min=7, max=7)
PDF = ["application/pdf"]

sales = connection("sales", "http", title="The sales system", access="itself")

offer = business_object(
    "offer",
    description="What we want to deliver to a customer, when, and for how much.",
    key=["number"],
    fields={
        "number": data.text(title="Number of the offer"),
        "contact": data.field(data.email(title="Address of the contact"), personal=True),
        "contact_name": data.field(data.text(title="Name of the contact"), personal=True),
        "language": data.choice("en", "de", title="Language of the contact"),
        "first_count": data.integer(title="Pumps in the first part"),
        "first_day": data.date(title="Day of the first part"),
        "second_count": data.integer(title="Pumps in the second part"),
        "second_day": data.date(title="Day of the second part"),
        "total": data.decimal("EUR"),
        "state": data.choice("sent", "accepted", "declined"),
    },
    state="approved",
    source=source("service", "sales", place="GET /offers/{number}"),
    owner=SALES,
    valid_from=SINCE,
)
report = business_object(
    "report",
    title="Report of a month",
    description="What was approved in one month, as a file and with its numbers.",
    key=["month"],
    fields={
        "month": data.text(title="Month"),
        "approvals": data.integer(title="Approvals in this month"),
        "total": data.decimal("EUR"),
        "state": data.choice("draft", "published"),
    },
    state="approved",
    source=source("service", "sales", place="GET /reports/{month}"),
    owner=FINANCE,
    valid_from=SINCE,
)

get_offer = read(
    "get-offer", title="Read an offer", object=offer, connection=sales, call=call.http("GET", "/offers/{number}"), input={"number": NUMBER},
    output={
        "number": data.text(), "contact": data.email(), "contact_name": data.text(optional=True), "language": data.choice("en", "de", optional=True),
        "first_count": data.integer(), "first_day": data.date(), "second_count": data.integer(), "second_day": data.date(),
        "total": data.decimal("EUR"), "state": data.choice("sent", "accepted", "declined"),
    },
    state="approved", source=source("service", "sales", place="GET /offers/{number}"), owner=SALES, valid_from=SINCE,
)  # fmt: skip
get_report = read(
    "get-report", title="Read the report of a month", object=report, connection=sales, call=call.http("GET", "/reports/{month}"), input={"month": MONTH},
    output={"month": data.text(), "approvals": data.integer(), "total": data.decimal("EUR"), "state": data.choice("draft", "published")},
    state="approved", source=source("service", "sales", place="GET /reports/{month}"), owner=FINANCE, valid_from=SINCE,
)  # fmt: skip

accept_offer = action(
    "accept-offer", title="Plan the delivery of an offer", object=offer, connection=sales, call=call.http("POST", "/offers/{number}/acceptance"),
    input={"number": NUMBER, "note": data.text(max=1000, optional=True)}, effect="final",
    key=lambda c: [c.input.number], key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(get_offer, lambda c: c.output.state == "accepted", with_=lambda c: {"number": c.input.number}),
    limit=limit.count(50, per="day", for_="area"), approval=approval.never("The customer has said yes in the step before."),
    state="approved", source=source("person", SALES, quote="We plan a delivery as soon as the customer has said yes."), owner=SALES, valid_from=SINCE,
)  # fmt: skip
publish_report = action(
    "publish-report", title="Publish the report of a month", object=report, connection=sales, call=call.http("POST", "/reports/{month}/publication"),
    input={"month": MONTH, "approvals": data.integer(), "total": data.decimal("EUR"), "report": data.file(types=PDF)}, effect="final",
    key=lambda c: [c.input.month], key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(get_report, lambda c: c.output.state == "published", with_=lambda c: {"month": c.input.month}),
    limit=limit.count(2, per="day", for_="area"),
    approval=approval.needed(
        by=FINANCE, people=2, deadline="5d", stand_in=role("finance-head"),
        mail=lambda c: mail.texts(
            en=mail.words(
                f"The report of {c.input.month} waits for you until {mail.deadline.day}",
                f"the report of {c.input.month} is ready, with {c.input.approvals} approvals.\nPlease read it, and say whether it may be published.",
                page=f"This is the report of {c.input.month}, with {c.input.approvals} approvals and {c.input.total}. With your yes and that of our finance lead it is published.",
            ),
            de=mail.words(
                f"Der Bericht für {c.input.month} wartet bis {mail.deadline.day} auf Sie",
                f"der Bericht für {c.input.month} ist fertig: {c.input.approvals} Freigaben, zusammen {c.input.total}.\nBitte lesen Sie ihn und sagen Sie, ob er veröffentlicht werden darf.",
                page=f"Das ist der Bericht für {c.input.month}, mit {c.input.approvals} Freigaben und {c.input.total}. Mit Ihrem Ja und dem unserer Finanzleitung wird er veröffentlicht.",
            ),
            allow=["amount"],
        ),
        outside=lambda c: outside.people(outside.person("audit@auditor.test", name="Audit Office", language="de"), files=[c.input.report]),
    ),
    state="approved", source=source("person", FINANCE, quote="The auditor and one of us look at every report."), owner=FINANCE, valid_from=SINCE,
)  # fmt: skip


@workflow(
    "offer",
    title="Ask the customer about a delivery in parts",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.number,
    case_keep="90d",
    triggers=[start.manual("by-hand")],
    input={"number": data.text(title="Number of the offer", min=1, max=40)},
    deadline="10d",
)
def ask_the_customer(w: Steps) -> None:
    found = w.read("offer", get_offer, {"number": w.input.number}, title="Look at the offer").output
    parts = f"{found.first_count} pumps on {found.first_day}, {found.second_count} pumps on {found.second_day}"
    teile = f"{found.first_count} Pumpen am {found.first_day}, {found.second_count} Pumpen am {found.second_day}"
    customer = w.ask(
        "ask-customer",
        title="Is a delivery in two parts all right?",
        to=SALES,
        question=f"Is it all right for the customer when offer {found.number} comes in two parts?",
        form=[
            form.choice("answer", {"yes": "Yes, that is all right", "no": "No"}, label="Your answer", required=True),
            form.text("note", label="What do you want to tell us?", max_length=1000),
        ],
        deadline="48h",
        mail=mail.texts(
            en=mail.words(
                f"Please look at our offer {found.number} until {mail.deadline.day}",
                f"we want to deliver order {found.number} in two parts: {parts}.\nIs that all right for you?",
                page=f"We want to deliver order {found.number} in two parts:\n{parts}.\nThe price stays {found.total}. Is that all right for you?",
            ),
            de=mail.words(
                f"Bitte sehen Sie sich unser Angebot {found.number} bis {mail.deadline.day} an",
                f"wir möchten den Auftrag {found.number} in zwei Teilen liefern: {teile}.\nIst das für Sie in Ordnung?",
                page=f"Wir möchten den Auftrag {found.number} in zwei Teilen liefern:\n{teile}.\nDer Preis bleibt {found.total}. Ist das für Sie in Ordnung?",
                fields={
                    "answer": mail.field("Ihre Antwort", options={"yes": "Ja, das ist in Ordnung", "no": "Nein"}),
                    "note": mail.field("Was möchten Sie uns sagen?", help="Zum Beispiel ein anderer Tag."),
                },
            ),
        ),
        outside=outside.people(outside.person(found.contact, name=found.contact_name, language=found.language)),
    )
    said = w.choose("what-now", title="What the customer said")
    with said.when("accepted", customer.output.answer == "yes", title="The customer agrees"):
        w.action("plan", accept_offer, {"number": found.number, "note": customer.output.note}, title="Plan the delivery", on_failure="stop")
        w.end("planned", title="The delivery is planned")
    with said.otherwise():
        w.end("declined", title="The customer does not agree")


@workflow(
    "month-report",
    title="Publish the report of a month",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.month,
    case_keep="1825d",
    triggers=[start.manual("by-hand")],
    input={"month": data.text(title="Month", min=7, max=7), "report": data.file(title="The report", types=PDF)},
    deadline="30d",
)
def month_report(w: Steps) -> None:
    month = w.input.month
    numbers = w.read("report", get_report, {"month": month}, title="Look at the numbers").output
    w.ask(
        "ready",
        title="Is the report ready for the auditor?",
        to=FINANCE,
        question=f"The report of {month} names {numbers.approvals} approvals. Is it ready for the auditor?",
        form=[form.choice("sure", {"ready": "I have compared it with the approvals"}, label="Is it ready?", required=True)],
        deadline="5d",
        mail=mail.texts(
            en=mail.words(
                f"Please compare the report of {month} until {mail.deadline.day}",
                f"The report names {numbers.approvals} approvals with {numbers.total}. Is it ready for the auditor?",
            ),
            allow=["amount"],
        ),
    )
    w.action(
        "publish",
        publish_report,
        {"month": month, "approvals": numbers.approvals, "total": numbers.total, "report": w.input.report},
        title="Publish the report",
        on_failure="stop",
    )


OFFER: Value = {
    "number": "4711", "contact": "j.weber@partner.test", "contact_name": "Jonas Weber", "language": "de", "first_count": 10,
    "first_day": "2027-01-05", "second_count": 2, "second_day": "2027-01-19", "total": "8400.00", "state": "sent",
}  # fmt: skip
WITH_OFFER: dict[str, Value] = {"sales": {"offers": [OFFER]}}
NOTE = "The second part may come later."

package = agent_package(
    "offer",
    version="1.0.0",
    title="Offer for a large order",
    description=(
        "A large order is delivered in parts. The customer says by email whether that is all right. At the end of the month an auditor looks at"
        " the report."
    ),
    owner=SALES,
    parts=[
        ask_the_customer,
        month_report,
        policy(
            "offer",
            """\
// The workflow "offer" looks at an offer, and plans it when the customer has said yes.
permit (
  principal == Workflow::"offer",
  action in [Action::"get-offer", Action::"accept-offer"],
  resource
);

// The workflow "month-report" reads the numbers of a month and publishes its report.
permit (
  principal == Workflow::"month-report",
  action in [Action::"get-report", Action::"publish-report"],
  resource
);
""",
        ),
        testing.package_test(
            "customer-says-yes",
            ask_the_customer,
            title="The customer says yes, and the delivery is planned once",
            start=WITH_OFFER,
            input={"number": "4711"},
            answers=[testing.filled("ask-customer", {"answer": "yes", "note": NOTE}, by="outside")],
            expect=testing.expect(
                result="planned",
                systems=[testing.shows(get_offer, lambda c: c.output.state == "accepted", with_={"number": "4711"})],
                actions=[testing.happened(accept_offer, 1, with_={"number": "4711", "note": NOTE})],
            ),
        ),
        testing.package_test(
            "customer-says-no",
            ask_the_customer,
            title="After a no nothing is planned",
            start=WITH_OFFER,
            input={"number": "4711"},
            answers=[testing.filled("ask-customer", {"answer": "no"}, by="outside")],
            expect=testing.expect(result="declined", actions=[testing.happened(accept_offer, 0)]),
        ),
        testing.package_test(
            "sales-answers-for-the-customer",
            ask_the_customer,
            title="After a call with the customer, the sales lead answers in their place",
            start=WITH_OFFER,
            input={"number": "4711"},
            answers=[testing.filled("ask-customer", {"answer": "yes", "note": "Said on the phone."}, by=SALES)],
            expect=testing.expect(result="planned", actions=[testing.happened(accept_offer, 1)]),
        ),
        testing.package_test(
            "auditor-says-no",
            month_report,
            title="A no of the auditor is enough",
            start={"sales": {"reports": [{"month": "2026-12", "approvals": 41, "total": "18200.00", "state": "draft"}]}},
            input={"month": "2026-12", "report": {"name": "report.pdf", "text": "The approvals of December."}},
            answers=[
                testing.filled("ready", {"sure": "ready"}, by=FINANCE),
                testing.answer("publish", "no", by="outside", reason="Two approvals have no reason."),
            ],
            expect=testing.expect(state="failed", actions=[testing.happened(publish_report, 0)]),
        ),
    ],
)
