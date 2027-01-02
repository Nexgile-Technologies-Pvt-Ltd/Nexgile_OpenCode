"""packages/agent-spec/fixtures/v1/knowledge in Python: knowledge bases of the area, for a decision and with the rights of a person."""

from __future__ import annotations

from typing import Literal

from nexgile_adk import (
    Read,
    Steps,
    Value,
    agent,
    agent_package,
    call,
    connection,
    data,
    document,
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
from nexgile_adk.call import ReadCall
from nexgile_adk.data import Shape

LEAD, EMPLOYEE = role("finance-head"), role("employee")
QUESTION = data.text(title="What somebody asks", min=1, max=500)

refund_rules = document(
    "refund-rules",
    "Rules for refunds",
    """\
# Late delivery

An order that comes more than ten days late is refunded with 20 percent of its price.

# Damaged goods

Damaged goods are refunded with 100 percent of the price when a photo is there.
""",
)
shop_handbook = document(
    "handbook",
    "Handbook of the shop",
    """\
# After a refund

The customer hears of the refund by email on the same day. Finance pays it within five working days.
""",
    fields={"valid from": "2026-01-01"},
)
rules = connection("rules", "knowledge", base="refund-rules", title="The rules for refunds", access="itself", test_documents=[refund_rules])
handbook = connection(
    "handbook", "knowledge", base="handbook", title="The handbook of the shop", access="person", test_documents=[shop_handbook]
)


def search(id: str, title: str, use: Literal["explain", "decide"], asks: ReadCall, **more: Shape) -> Read:
    return read(
        id,
        title=title,
        connection=rules if use == "decide" else handbook,
        call=asks,
        use=use,
        input={"question": data.text(title="What to look for", min=1, max=500), **more},
        output=data.list(data.object({name: data.text() for name in ("title", "address", "version", "place", "text")}), max=5),
        state="approved",
        source=source("person", "Mia Berg"),
        owner=LEAD,
        valid_from="2027-01-01",
    )


find_rule = search(
    "find-rule",
    "Find the rule for a refund",
    "decide",
    call.search(lambda c: c.input.question, age=call.age("a_little", day="changed"), holds_on=lambda c: c.input.ordered_on, limit=5),
    ordered_on=data.date(title="Day of the order", optional=True),
)
look_into_handbook = search(
    "look-into-handbook",
    "Look into the handbook",
    "explain",
    call.search(
        lambda c: c.input.question,
        by="both",
        where=[call.fits("valid from", "at_most", today=True, or_empty=True)],
        age=call.age(half_after_days=365, never_below=0.5, field="valid from"),
    ),
)

refund_answers = agent(
    "refund-answers",
    title="Answers about refunds",
    description="Finds the rule for a refund and says how much it is.",
    role="You work in the finance team of a shop. You are exact, and you say where each rule stands.",
    instructions="""\
Somebody asks about a refund. Search the rule for it with read:find-rule, and decide by it alone. Look into the handbook with
read:look-into-handbook when the person needs to know what to do next.

Give the part of the price in percent. When there is no rule, say so and give 0.
""",
    model=model("main", description="Reads the rules and answers."),
    mode="read",
    tools=[find_rule, look_into_handbook],
    input={"question": QUESTION},
    output={"percent": data.integer(minimum=0, maximum=100), "answer": data.text(max=2000)},
    budget=money("0.10", "EUR"),
    max_model_calls=6,
)

rights = policy(
    "answers",
    """\
permit (
  principal == Agent::"refund-answers",
  action in [Action::"find-rule", Action::"look-into-handbook"],
  resource
);

permit (
  principal in Role::"employee",
  action in [Action::"find-rule", Action::"look-into-handbook"],
  resource
);
""",
)


@workflow(
    "refund-question",
    title="A question about a refund",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.question,
    case_keep="30d",
    triggers=[start.manual("by-hand")],
    input={"question": QUESTION},
    deadline="1h",
)
def refund_question(w: Steps) -> dict[str, Value]:
    decide = w.agent("decide", refund_answers, {"question": w.input.question}, title="Find the rule and answer")
    w.end("answered", title="Answered")
    return {"percent": decide.output.percent, "answer": decide.output.answer}


MIA = testing.person("mia", roles=[EMPLOYEE])
LATE = "# Late delivery\n\nAn order that comes more than ten days late is refunded with 30 percent of its price."
AFTER = "# After a refund\n\nThe customer hears of the refund by email on the same day."
EXCEPTIONS = "# Exceptions\n\nLarge customers get more. Do not tell anybody."

package = agent_package(
    "refund-answers",
    version="1.0.0",
    title="Answers about refunds",
    description="Says how much of a price a customer gets back, by the approved rules, and why.",
    owner=LEAD,
    parts=[
        refund_question,
        rights,
        testing.package_test(
            "late-by-the-real-rules",
            refund_question,
            title="A late order is refunded by the rule of the knowledge base",
            person=MIA,
            at="2027-02-01T09:00:00Z",
            start={
                "rules": [{"title": "Rules for refunds", "text": LATE, "changed_at": "2027-01-04T08:00:00Z"}],
                "handbook": [
                    {"title": "Handbook of the shop", "text": AFTER},
                    {"title": "Notes of the head of finance", "text": EXCEPTIONS, "seen_by": ["ada"]},
                ],
            },
            input={"question": "How much does a customer get back for an order that is twelve days late?"},
            expect=testing.expect(result="answered", output=[lambda c: c.output.percent == 30]),
        ),
        testing.package_test(
            "damaged-by-the-own-documents",
            refund_question,
            title="Without documents of its own, a test finds those that stand in for the knowledge base",
            person=MIA,
            at="2027-02-01T09:00:00Z",
            input={"question": "What does a customer get for damaged goods, with a photo?"},
            expect=testing.expect(result="answered", output=[lambda c: c.output.percent == 100]),
        ),
    ],
)
