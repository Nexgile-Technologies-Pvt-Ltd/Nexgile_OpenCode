"""packages/agent-spec/fixtures/v1/waiting-orders in Python: questions over the facts of a knowledge base."""

from __future__ import annotations

from nexgile_adk import (
    Steps,
    Value,
    agent,
    agent_package,
    call,
    connection,
    data,
    model,
    money,
    policy,
    read,
    role,
    source,
    start,
    testing,
    workflow,
)
from nexgile_adk.expr import contains, none_of

LEAD, EMPLOYEE = role("planning-lead"), role("employee")
QUESTION = data.text(title="What somebody asks", min=1, max=500)

plant = connection("plant", "knowledge", base="plant-documents", title="The documents of the plant", access="person")

ask_plant = read(
    "ask-plant",
    title="Ask the facts of the plant",
    description="Which parts, units and orders belong together, over several documents. Each fact comes with its document and its words.",
    connection=plant,
    call=call.ask_facts(lambda c: c.input.question, limit=50),
    input={
        "question": data.text(
            title="The question",
            description="Name one part, unit or order as people write it, and say what you want to know of it.",
            min=1,
            max=500,
        )
    },
    output=data.list(
        data.object(
            {
                "from": data.text(),
                "from_kind": data.text(optional=True),
                "relation": data.text(),
                "to": data.text(),
                "to_kind": data.text(optional=True),
                "words": data.text(),
                "title": data.text(),
                "address": data.text(),
                "version": data.text(optional=True),
                "place": data.text(),
                "contradicts": data.boolean(),
                "step": data.integer(optional=True, nullable=True),
                "answer": data.text(nullable=True, description="A thing that answers the question, when this fact leads to one."),
            }
        )
    ),
    state="approved",
    source=source("person", "Mia Berg"),
    owner=LEAD,
    valid_from="2026-01-01",
)

who_waits = agent(
    "who-waits",
    title="Who waits",
    description="Finds the orders that wait because of a part.",
    role="You work in the planning of a plant. You are exact, and you name the document for everything that you say.",
    instructions="""\
Somebody asks about a part, a unit or an order. Ask with read:ask-plant, with the name as the person has written it. What answers the question
stands in "answer", and the other facts lead there.

Give the orders and the titles of the documents. When facts contradict each other, name both. When nothing is found, say that you do not know, and
give no order.
""",
    model=model("main", description="Asks the facts and answers."),
    mode="read",
    tools=[ask_plant],
    input={"question": QUESTION},
    output={"answer": data.text(max=2000), "orders": data.list(data.text(), title="The orders", max=50)},
    budget=money("0.10", "EUR"),
    max_model_calls=5,
)

rights = policy(
    "facts",
    """\
permit (
  principal == Agent::"who-waits",
  action == Action::"ask-plant",
  resource
);

permit (
  principal in Role::"employee",
  action == Action::"ask-plant",
  resource
);
""",
)


@workflow(
    "part-question",
    title="A question about a part",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.question,
    case_keep="30d",
    triggers=[start.manual("by-hand")],
    input={"question": QUESTION},
    deadline="1h",
)
def part_question(w: Steps) -> dict[str, Value]:
    look = w.agent("look", who_waits, {"question": w.input.question}, title="Look it up and answer")
    w.end("answered", title="Answered")
    return {"answer": look.output.answer, "orders": look.output.orders}


def fact(one: str, kind: str, relation: str, unit: str, words: str) -> dict[str, str]:
    return {"from": one, "from_kind": kind, "relation": relation, "to": unit, "to_kind": "Unit", "words": words}


package = agent_package(
    "waiting-orders",
    version="1.0.0",
    title="Questions about parts and orders",
    description="Says which orders wait because of a part, and which document says so.",
    owner=LEAD,
    parts=[
        part_question,
        rights,
        testing.package_test(
            "order-behind-a-part",
            part_question,
            title="An order waits because of a part, over two documents",
            person=testing.person("mia", roles=[EMPLOYEE]),
            at="2027-02-01T09:00:00Z",
            # what stands in the knowledge base of this test, with the facts that a person has approved
            start={
                "plant": [
                    {
                        "title": "Parts list of unit U-1",
                        "text": "# Page 3\n\nPart P-20 is built into unit U-1.\n",
                        "facts": [fact("P-20", "Part", "is built into", "U-1", "Part P-20 is built into unit U-1.")],
                    },
                    {
                        "title": "Order book",
                        "text": "# June\n\nOrder 4711 waits for unit U-1. Order 4712 waits for unit U-2.\n",
                        "facts": [
                            fact("4711", "Order", "waits for", "U-1", "Order 4711 waits for unit U-1."),
                            fact("4712", "Order", "waits for", "U-2", "Order 4712 waits for unit U-2."),
                        ],
                    },
                ]
            },
            input={"question": "Which orders wait because of part P-20?"},
            expect=testing.expect(
                result="answered",
                output=[lambda c: contains(c.output.orders, "4711"), lambda c: none_of(contains(c.output.orders, "4712"))],
            ),
        ),
    ],
)
