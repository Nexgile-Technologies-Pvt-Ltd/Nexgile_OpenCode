"""packages/agent-spec/fixtures/v1/incoming-letters in Python: decides with a score, ranks a list, and lets an agent write until it is good enough."""

from __future__ import annotations

from decimal import Decimal

from nexgile_adk import Steps, agent, agent_package, data, form, judge, judging, model, money, role, scoring, start, testing, workflow
from nexgile_adk.part import Value

SMALL = model("small", description="Decides and ranks. A small and fast one is enough.")

writer = agent(
    "writer",
    title="Writes the answer",
    role="You answer the customers of a shop.",
    instructions="""Answer the letter in the language in which it is written, in at most eight sentences.
Go by the earlier answer that you get. Promise nothing that does not stand in it.
""",
    model=model("main", description="Writes the answers."),
    mode="read",
    input={"letter": data.text(max=20_000), "earlier": data.text(max=5000, optional=True)},
    output={"answer": data.text(max=5000)},
    budget=money("0.20", "EUR"),
    max_model_calls=4,
)

good_answer = judge(
    "good-answer",
    title="A good answer",
    question="How good is the answer to this letter?",
    scale=judging.points(
        "It answers every question of the letter.",
        "It promises nothing that the earlier answer does not say.",
        "It speaks to the customer with respect.",
        "It is easy to read.",
        "It says what happens next.",
    ),
    model=model("judge", description="Scores the answers. Another model than the one that writes them."),
    of=lambda c: c.output.answer,
)


@workflow(
    "letter",
    title="Answer a letter",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.number,
    case_keep="90d",
    triggers=[start.manual("by-hand")],
    input={
        "number": data.text(title="Number of the letter", min=1, max=40),
        "letter": data.text(title="The letter", min=1, max=20_000),
        "earlier": data.list(data.object({"id": data.text(max=40), "text": data.text(max=5000)}), title="Earlier answers", max=100),
    },
    deadline="5d",
)
def letter(w: Steps) -> dict[str, Value]:
    about = w.classify(
        "about",
        w.input.letter,
        title="What is it about?",
        classes={
            "order": scoring.one_class("Order", "The customer wants to buy something.", examples=["Please send us 200 pieces of M8x40."]),
            "question": scoring.one_class("Question", "The customer wants to know something.", examples=["Do you deliver on Saturdays?"]),
            "complaint": scoring.one_class("Complaint", "Something went wrong for the customer.", examples=["The lamp came broken."]),
            "invoice": scoring.one_class("Invoice", "An invoice or a reminder that we should pay."),
            "other": scoring.one_class("Something else", "Everything else, such as advertising."),
        },
        model=SMALL,
        budget=money("0.02", "EUR"),
    )
    sure = w.choose("sure", title="Is it sure enough?")
    with sure.when("not-sure", about.output.score < Decimal("0.8"), title="A person says it"):
        said = w.ask(
            "who-says",
            title="A person says what it is about",
            to=role("service-clerk"),
            question=f'What is this letter about? The model says "{about.output["class"]}", but it is not sure.\n\n{w.input.letter}\n',
            form=[
                form.choice("about", {"answer": "It needs an answer", "none": "It needs none"}, label="What is it about?", required=True)
            ],
            deadline="2d",
        )
        needs = w.choose("none", title="Does it need an answer?")
        with needs.when("needs-none", said.output.about == "none", title="It needs none"):
            w.end("no-answer", id="laid-down", title="Laid down")
        with needs.otherwise():
            pass
    with sure.otherwise():
        pass
    best = w.rank(
        "best",
        w.input.earlier,
        title="The best earlier answer first",
        by="The earlier answer that fits best to this letter stands first. What counts is that it answers the same question.",
        max=100,
        model=SMALL,
        budget=money("0.10", "EUR"),
    )
    answer = w.improve(
        "write",
        writer,
        {"letter": w.input.letter, "earlier": best.output.best.text},
        title="Write the answer",
        score=scoring.by_judges(good_answer),
        good_from="4.5",
        at_once=2,
        max=6,
        budget=money("0.60", "EUR"),
    )
    w.end("written", id="done", title="Written")
    return {"about": about.output["class"], "answer": answer.output.best.answer, "score": answer.output.score}


package = agent_package(
    "incoming-letters",
    version="1.0.0",
    title="Letters that come in",
    description="Says what a letter is about and how sure it is, finds the best of the earlier answers, and writes an answer until it is good enough.",
    owner=role("service-lead"),
    parts=[
        letter,
        testing.package_test(
            "an-order",
            letter,
            title="An order is answered with the earlier answer about orders",
            input={
                "number": "L-1",
                "letter": "Please send us 200 pieces of the screw M8x40 by Friday. Can you do that?",
                "earlier": [
                    {"id": "A-1", "text": "Thank you for your order. We send screws within two working days."},
                    {"id": "A-2", "text": "We are sorry that the lamp came broken. We send you a new one."},
                ],
            },
            expect=testing.expect(
                result="written",
                output=[lambda c: c.output.about == "order"],
                judges=[testing.judged(good_answer, of=lambda c: c.output.answer)],
            ),
        ),
    ],
)
