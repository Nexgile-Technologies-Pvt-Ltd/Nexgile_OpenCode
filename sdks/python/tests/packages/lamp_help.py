"""packages/agent-spec/fixtures/v1/lamp-help in Python: an agent for people without an account, on the website of a shop."""

from __future__ import annotations

from nexgile_adk import (
    Steps,
    agent,
    agent_package,
    business_object,
    call,
    chat,
    connection,
    data,
    decide,
    document,
    form,
    history,
    model,
    money,
    policy,
    read,
    role,
    rule,
    source,
    start,
    testing,
    visitors,
    workflow,
)

HEAD, SERVICE, VISITOR, SINCE = role("service-head"), role("service"), role("visitor"), "2026-01-01"
WHERE = data.choice("packed", "sent", "arrived")
ORDERS, PARCELS = source("service", "shop", place="GET /orders/{orderId}"), source("service", "shop", place="GET /parcels/{parcelId}")

shop = connection("shop", "http", title="The shop system", access="itself")
handbook = connection("handbook", "documents", title="The help pages of the shop", access="itself")
main = model("main", description="Talks with visitors, and looks up what they ask for.")

order = business_object(
    "order", description="What a customer has bought in the shop, and where it is now.", key=["orderId"],
    fields={
        "orderId": data.text(title="Number of the order"), "status": WHERE, "arrives": data.date(title="Day on which it arrives"),
        "email": data.field(data.text(title="Address of the customer"), personal=True),
    },
    state="approved", source=ORDERS, owner=HEAD, valid_from=SINCE,
)  # fmt: skip
parcel = business_object(
    "parcel", description="One box of an order, and who has it now.", key=["parcelId"],
    fields={
        "parcelId": data.text(title="Number of the parcel"), "place": data.text(title="Where it was seen last"),
        "customerNumber": data.field(data.text(title="Number of the customer"), personal=True),
    },
    state="approved", source=PARCELS, owner=HEAD, valid_from=SINCE,
)  # fmt: skip

PAGE = {"title": data.text(), "address": data.text(), "version": data.text(), "place": data.text(), "text": data.text()}
search_help = read(
    "search-help", title="Look into the help pages", connection=handbook, call=call.search(lambda c: c.input.question, limit=5),
    use="explain", input={"question": data.text(title="What to look for", min=1, max=500)}, output=data.list(data.object(PAGE), max=5),
    state="approved", source=source("document", "help.md"), owner=HEAD, valid_from=SINCE,
)  # fmt: skip
get_order = read(
    "get-order", title="Look at an order", object=order, connection=shop, call=call.http("GET", "/orders/{orderId}"),
    input={"orderId": data.text(title="Number of the order", min=1, max=40)},
    output={"orderId": data.text(), "status": WHERE, "arrives": data.date(optional=True), "email": data.text()},
    state="approved", source=ORDERS, owner=HEAD, valid_from=SINCE,
)  # fmt: skip
get_parcel = read(
    "get-parcel", title="Look for a parcel", object=parcel, connection=shop, call=call.http("GET", "/parcels/{parcelId}"),
    input={"parcelId": data.text(title="Number of the parcel", min=1, max=40)},
    output={"parcelId": data.text(), "place": data.text(), "customerNumber": data.text()},
    state="approved", source=PARCELS, owner=HEAD, valid_from=SINCE,
)  # fmt: skip
sending_costs = rule(
    "sending-costs", title="What sending costs", input={"country": data.choice("DE", "AT", "other")}, output={"costs": data.decimal("EUR")},
    decided=decide.table(
        [decide.row("at-home", when={"country": "DE"}, then={"costs": "4.90"}), decide.row("austria", when={"country": "AT"}, then={"costs": "9.90"})],
        fits="first", otherwise={"costs": "19.90"},
    ),
    state="approved", source=source("document", "help.md"), owner=HEAD, valid_from=SINCE,
)  # fmt: skip


@workflow(
    "service",
    description="Somebody on the website wants a person. One of the help desk answers.",
    time_zone="Europe/Berlin",
    case_key="${run.id}",
    case_keep="90d",
    triggers=[start.manual("by-hand")],
    input={
        "contact": data.text(title="How we reach them", min=1, max=200),
        "message": data.text(title="What they write", min=1, max=5000),
        "talk": data.text(title="What was said before", max=100_000),
    },
    deadline="7d",
)
def service(w: Steps) -> None:
    done = {"answered": "I have answered", "spam": "It was no real question"}
    w.ask(
        "answer",
        title="Answer them",
        to=SERVICE,
        question=f"Somebody on the website wants a person. You reach them here: {w.input.contact}\n\n{w.input.message}\n\nWhat was said before:\n\n{w.input.talk}\n",
        form=[form.choice("what", done, label="What did you do?", required=True)],
        deadline="2d",
        stand_in=HEAD,
    )
    w.end("answered", id="done", title="Done")


for_visitors = visitors.public(
    tools=[
        search_help,
        visitors.tool(get_order, email="email"),
        visitors.tool(get_parcel, number="customerNumber", asks={"en": "Your customer number", "de": "Ihre Kundennummer"}),
        sending_costs,
    ],
    texts={
        "en": visitors.words(
            name="Help for the shop",
            greeting="Hello. I answer questions about lamps, sending and your order.",
            data="What you write is read by this program and by our help desk. We delete it after 30 days, or at once when you say so.",
            questions=["Where is my order?", "How do I change a bulb?", "How do I send a lamp back?", "What does sending cost?"],
            closed="We have answered many questions today. Tomorrow we are here again.",
            other_way="Write to help@shop.test, or call 030 1234567 from Monday to Friday.",
        ),
        "de": visitors.words(
            name="Hilfe im Laden",
            greeting="Hallo. Ich beantworte Fragen zu Lampen, zum Versand und zu Ihrer Bestellung.",
            data="Was Sie schreiben, lesen dieses Programm und unsere Hilfe. Wir löschen es nach 30 Tagen, oder sofort, wenn Sie es sagen.",
            questions=[
                "Wo ist meine Bestellung?",
                "Wie wechsle ich eine Birne?",
                "Wie schicke ich eine Lampe zurück?",
                "Was kostet der Versand?",
            ],
            closed="Wir haben heute viele Fragen beantwortet. Morgen sind wir wieder da.",
            other_way="Schreiben Sie an help@shop.test, oder rufen Sie von Montag bis Freitag an: 030 1234567.",
        ),
    },
    color="#0f3a66",
    sign="?",
    privacy="https://shop.example/privacy",
    hand_over=visitors.hand_over(service, contact="contact", message="message", talk="talk"),
)

help_desk = agent(
    "help",
    title="Help for the shop",
    description="Answers visitors of the website about lamps, sending and orders.",
    role="You work at the help desk of a shop for lamps. You are friendly, and you write short sentences.",
    instructions="""\
Help the visitor with questions about lamps, sending and orders. Look things up before you answer: how something is done
with read:search-help, an order with read:get-order, a parcel with read:get-parcel, and what sending costs with
rule:sending-costs. Answer in the language in which the visitor writes.

You see an order or a parcel only when the visitor has proven that it is theirs. The window asks for it. Never ask for a
code, a password or a number of a card yourself.

When somebody wants something changed, money back, or a person, say that they can press "Talk with a person".
""",
    model=main,
    mode="read",
    tools=[search_help, get_order, get_parcel, sending_costs],
    output={"answer": data.text(max=3000)},
    chat=chat(
        open_to=[VISITOR],
        time_zone="Europe/Berlin",
        keep="30d",
        max_turns=40,
        budget=money("0.50", "EUR"),
        history=history(last=8, older="left_out"),
        public=for_visitors,
    ),
    budget=money("0.10", "EUR"),
    max_model_calls=8,
)

POLICY = """\
// The help desk looks things up.
permit (
  principal == Agent::"help",
  action in [Action::"search-help", Action::"get-order", Action::"get-parcel"],
  resource
);

// In a talk it works for the visitor, so everybody without an account needs the same rights. Whose order it is, the window asks first.
permit (
  principal in Role::"visitor",
  action in [Action::"search-help", Action::"get-order", Action::"get-parcel"],
  resource
);
"""
HELP = """\
# Help for lamps and orders

## How to change a bulb

Switch the lamp off and wait ten minutes. Turn the old bulb out to the left, and the new one in to the right. No bulb of
more than 10 watts belongs into our lamps.

## Sending something back

A lamp can be returned within 30 days. Put it into its box, and write the number of the order on it.

## When it arrives

An order leaves our house within two working days, and arrives after one to three more.
"""

package = agent_package(
    "lamp-help",
    version="1.0.0",
    title="Help for the shop",
    description="Visitors of the website ask about lamps, about what sending costs and about their order. Who asks about an order proves first that it is theirs.",
    owner=HEAD,
    parts=[
        help_desk,
        policy("lamp-help", POLICY),
        document("help", "Help for lamps and orders", HELP),
        testing.package_test(
            "how-to-change-a-bulb",
            help_desk,
            title="Looks into the help pages before it answers",
            person=testing.person("somebody", roles=[VISITOR]),
            input={},
            talk=["How do I change a bulb?"],
            expect=testing.expect(state="done", judge=["Does the answer say that the lamp has to be switched off first?"]),
        ),
    ],
)
