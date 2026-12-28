"""packages/agent-spec/fixtures/v1/freight in Python: a system that speaks SOAP, answers in XML, and gives tables and notes as texts."""

from __future__ import annotations

from nexgile_adk import (
    action,
    agent_package,
    approval,
    business_object,
    call,
    check,
    connection,
    data,
    limit,
    policy,
    read,
    role,
    sent_in_field,
    sent_in_header,
    source,
    start,
    testing,
    workflow,
)
from nexgile_adk.expr import all_of, is_missing, length, none_of
from nexgile_adk.workflows import Steps

LEAD, SINCE = role("dispatch-lead"), "2026-01-01"
NUMBER = data.text(min=1, max=40)
DELIVERY_NUMBER = data.text(title="Number of the delivery", min=1, max=40)
FREIGHT = 'xmlns:f="http://freight.example/2009"'
MESSAGE_ID = '<a:MessageID xmlns:a="http://www.w3.org/2005/08/addressing"/>\n'

yard = connection("yard", "http", title="The system of the freight company", access="itself")

delivery = business_object(
    "delivery",
    title="Delivery",
    description="What one lorry brings to one address.",
    key=["number"],
    fields={"number": data.text(title="Number of the delivery"), "day": data.date(), "state": data.text(), "note": data.text()},
    state="approved",
    source=source("service", "delivery-service.wsdl"),
    owner=LEAD,
    valid_from=SINCE,
)

get_delivery = read(
    "delivery",
    title="Read a delivery",
    object=delivery,
    connection=yard,
    call=call.http(
        "POST",
        "/services/delivery",
        soap=call.soap(
            "1.1",
            lambda c: f"<f:GetDelivery {FREIGHT}>\n  <f:Number>{c.input.number}</f:Number>\n</f:GetDelivery>\n",
            action="http://freight.example/GetDelivery",
        ),
        is_error=lambda c: c.output.State == "UNKNOWN",
    ),
    input={"number": NUMBER},
    output={
        "Number": data.text(),
        "Day": data.date(),
        "State": data.text(),
        "Weight": data.object({"_unit": data.text(optional=True), "_text": data.decimal()}, optional=True),
        "Item": data.list(data.object({"Article": data.text(), "Pieces": data.integer()})),
    },
    state="approved",
    source=source("service", "delivery-service.wsdl"),
    owner=LEAD,
    valid_from=SINCE,
)
prices_of_day = read(
    "prices-of-day",
    title="Read what a day costs",
    connection=yard,
    call=call.http(
        "GET",
        "/export/prices.csv",
        query=lambda c: {"day": c.input.day},
        answer=call.as_csv(
            50, separator=";", columns={"day": "Liefertag", "price": "Preis (EUR)", "room": "Freie Plätze"}, decimal_sign=","
        ),
    ),
    input={"day": data.date()},
    output=data.list(data.object({"day": data.date(), "price": data.decimal("EUR"), "room": data.integer()}), max=50),
    state="approved",
    source=source("service", "prices.csv"),
    owner=LEAD,
    valid_from=SINCE,
)
stops_of_day = read(
    "stops-of-day",
    title="Read the stops of a day",
    connection=yard,
    call=call.http(
        "POST",
        "/export/stops",
        xml=lambda c: f"<Stops><Day>{c.input.day}</Day></Stops>\n",
        answer=call.as_csv(200, separator="tab", columns=["number", "town", "pieces"]),
    ),
    input={"day": data.date()},
    output=data.list(data.object({"number": data.text(), "town": data.text(), "pieces": data.integer(optional=True)}), max=200),
    state="approved",
    source=source("service", "stops.txt"),
    owner=LEAD,
    valid_from=SINCE,
)
note_of_driver = read(
    "note-of-driver",
    title="Read what the driver has written",
    connection=yard,
    call=call.http("GET", "/notes/{number}.txt", answer=call.as_text(4000)),
    input={"number": NUMBER},
    output=data.text(max=4000),
    state="approved",
    source=source("service", "notes"),
    owner=LEAD,
    valid_from=SINCE,
)
note = read(
    "note",
    title="Read the note of the customer",
    object=delivery,
    connection=yard,
    call=call.http("GET", "/deliveries/{number}", answer=call.as_xml({"customer": "http://freight.example/customers"})),
    input={"number": NUMBER},
    output={"Id": data.text(), "customer_Id": data.text(optional=True), "Note": data.text(optional=True)},
    state="approved",
    source=source("service", "deliveries.xsd"),
    owner=LEAD,
    valid_from=SINCE,
)

FEW = limit.count(40, per="day", for_="area")

cancel_move = action(
    "cancel-move",
    title="Put a delivery back on its old day",
    object=delivery,
    connection=yard,
    call=call.http(
        "POST",
        "/services/planning",
        soap=call.soap(
            "1.2",
            lambda c: f"<f:CancelMove {FREIGHT}>\n  <f:Number>{c.input.number}</f:Number>\n</f:CancelMove>\n",
            action="http://freight.example/CancelMove",
            header=MESSAGE_ID,
        ),
    ),
    input={"number": DELIVERY_NUMBER},
    effect="final",
    key=lambda c: [c.run.case_id, c.input.number],
    key_sent_as=sent_in_field("MessageID"),
    check=check(get_delivery, lambda c: c.output.State == "planned", with_=lambda c: {"number": c.input.number}),
    limit=FEW,
    approval=approval.never("It only takes back what this package has done."),
    state="approved",
    source=source("service", "planning-service.wsdl"),
    owner=LEAD,
    valid_from=SINCE,
)
move_delivery = action(
    "move-delivery",
    title="Move a delivery to another day",
    object=delivery,
    connection=yard,
    call=call.http(
        "POST",
        "/services/planning",
        soap=call.soap(
            "1.2",
            lambda c: (
                f"<f:MoveDelivery {FREIGHT}>\n  <f:Number>{c.input.number}</f:Number>\n  <f:Day>{c.input.day}</f:Day>\n</f:MoveDelivery>\n"
            ),
            action="http://freight.example/MoveDelivery",
            header=MESSAGE_ID,
        ),
    ),
    input={"number": DELIVERY_NUMBER, "day": data.date(title="New day")},
    output={"Day": data.date()},
    effect="reversible",
    undo=cancel_move,
    key=lambda c: [c.run.case_id, c.input.number, c.input.day],
    key_sent_as=sent_in_field("MessageID"),
    check=check(get_delivery, lambda c: c.output.Day == c.input.day, with_=lambda c: {"number": c.input.number}),
    limit=FEW,
    approval=approval.never("The day has room, and the customer has asked for it."),
    state="approved",
    source=source("service", "planning-service.wsdl"),
    owner=LEAD,
    valid_from=SINCE,
)
write_note = action(
    "write-note",
    title="Write a note for the driver",
    object=delivery,
    connection=yard,
    call=call.http(
        "PUT",
        "/deliveries/{number}/note",
        headers={"Content-Type": "text/xml; charset=utf-8"},
        xml=lambda c: (
            f'<Note language="{c.input.language}">\n  <Text>{c.input.text}</Text>\n'
            "  <!-- without a phone number, this element is not sent -->\n"
            f"  <Phone>{c.input.phone}</Phone>\n</Note>\n"
        ),
        answer=call.as_json(),
    ),
    input={
        "number": NUMBER,
        "text": data.text(title="Note", max=500),
        "phone": data.text(max=40, optional=True),
        "language": data.text(max=5, optional=True),
    },
    effect="final",
    key=lambda c: [c.run.case_id, c.input.number],
    key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(
        note,
        lambda c: all_of(none_of(is_missing(c.output.Note)), c.output.Note == c.input.text),
        with_=lambda c: {"number": c.input.number},
    ),
    limit=limit.count(200, per="day", for_="area"),
    approval=approval.never("The customer has written it, and only the driver reads it."),
    state="approved",
    source=source("service", "deliveries.xsd"),
    owner=LEAD,
    valid_from=SINCE,
)


@workflow(
    "move-delivery",
    title="Move a delivery to another day",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.number,
    case_keep="30d",
    triggers=[start.manual("by-hand")],
    input={
        "number": DELIVERY_NUMBER,
        "day": data.date(title="New day"),
        "note": data.text(title="For the driver", max=500, optional=True),
    },
    deadline="1d",
)
def moving(w: Steps) -> None:
    number, day = w.input.number, w.input.day
    look = w.read("look", get_delivery, {"number": number}, title="Read the delivery")
    prices = w.read("prices", prices_of_day, {"day": day}, title="Read what the day costs")
    stops = w.read("stops", stops_of_day, {"day": day}, title="Read the stops of the day")
    possible = w.choose("is-possible", title="Has the day room?")
    room = all_of(look.output.State == "planned", length(prices.output) > 0, length(stops.output) < 40)
    with possible.when("room", room, title="There is room"):
        w.action("move", move_delivery, {"number": number, "day": day}, title="Move it", on_failure="stop")
        # the program has changed the delivery itself, so what comes next is decided with what stands there now
        again = w.read("again", get_delivery, {"number": number}, title="Read the delivery again")
        w.action(
            "tell",
            write_note,
            {"number": number, "text": w.input.note, "language": "en"},
            title="Tell the driver",
            when=all_of(none_of(is_missing(w.input.note)), again.output.State == "planned"),
            on_failure="stop",
        )
        w.end("moved", title="Moved", message=f"Delivery {number} comes on {day}.")
    with possible.otherwise():
        remark = w.read("remark", note_of_driver, {"number": number}, title="Read what the driver has written")
        w.end(
            "not-possible", id="full", title="Not possible", message=f"This day has no room. The driver writes: {remark.output}"
        )  # fmt: skip


move = policy(
    "move",
    "\n".join(
        f'permit (principal == Workflow::"move-delivery", action == Action::"{id}", resource);\n'
        for id in ("delivery", "prices-of-day", "stops-of-day", "note-of-driver", "move-delivery", "write-note", "cancel-move")
    ),
)
another_day = testing.package_test(
    "another-day",
    moving,
    title="A day with room gets the delivery",
    input={"number": "D-4711", "day": "2027-03-05", "note": "The gate is behind the house."},
    expect=testing.expect(
        result="moved",
        actions=[testing.happened(move_delivery, 1, with_={"number": "D-4711"}), testing.happened(write_note, 1)],
    ),
)

package = agent_package(
    "freight",
    version="1.0.0",
    title="Move a delivery to another day",
    description=(
        "A customer asks for another day. The delivery is moved when the day has room, and the driver reads the note of the customer."
    ),
    owner=LEAD,
    parts=[moving, move, another_day],
)
