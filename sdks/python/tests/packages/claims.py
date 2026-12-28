"""packages/agent-spec/fixtures/v1/claims in Python: an agent with two skills, one of which is a folder with a table, a program and a picture."""

from __future__ import annotations

from datetime import date
from pathlib import Path

from nexgile_adk import Steps, Value, agent, agent_package, data, model, money, role, skill, start, testing, workflow

FOLDER = Path("../../../../packages/agent-spec/fixtures/v1/claims/skills/claim-letters")

claim_letters = skill(
    "claim-letters",
    "How we answer a claim: tone, order of the letter and the day until which it has to be sent. "
    "Read it before you write to a customer who got damaged goods.",
    """\
# Letters for claims

1. Say sorry in the first sentence, and name the damaged part.
2. Say what happens next, in the words of [the table of answers](references/answers.csv).
3. Name the day until which the customer hears from us. This program says it:

   ```sh
   python scripts/answer_by.py 2027-01-04
   ```

The tone is that of [the examples](references/tone.md). The letter goes on our paper, `assets/paper.png`.
""",
    files={path: FOLDER / path for path in ("assets/paper.png", "references/answers.csv", "references/tone.md", "scripts/answer_by.py")},
    license="Apache-2.0",
    compatibility="The program needs Python 3.",
    metadata={"author": "service team", "version": "3"},
    allowed_tools="Read",
)
house_style = skill(
    "house-style",
    "How we write dates, amounts and names in every letter.",
    "Write a day as 18 January 2027 and an amount as 1,200.00 euros. Use the name of the customer once, at the beginning.\n",
)

claim_writer = agent(
    "claim-writer",
    title="Claim writer",
    description="Writes the answer to a claim, and says until when it has to be sent.",
    role="You write letters for the service team of a company that sells pumps.",
    instructions="""\
Write the answer to the claim below. How such a letter is written stands in the skill "claim-letters", and the day until
which it has to be sent comes from its program. Read both before you write.
""",
    model=model("main"),
    mode="read",
    tools=[],
    skills=[claim_letters, house_style],
    input={"received": data.date(), "claim": data.text(max=4000)},
    output={"letter": data.text(max=4000), "answer_by": data.date()},
    budget=money("0.20", "EUR"),
    max_model_calls=8,
)


@workflow(
    "claim",
    title="Answer a claim",
    description="One letter for one claim. A person sends it.",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.number,
    case_keep="90d",
    triggers=[start.manual("by-hand")],
    input={
        "number": data.text(title="Number of the claim", min=1, max=40),
        "received": data.date(title="Day on which it came"),
        "claim": data.text(title="What the customer wrote", max=4000),
    },
    deadline="1d",
)
def claim(w: Steps) -> dict[str, Value]:
    write = w.agent("write", claim_writer, {"received": w.input.received, "claim": w.input.claim}, title="Write the letter")
    w.end("written", title="The letter is there", message=f"Send it until {write.output.answer_by}.")
    return {"answer_by": write.output.answer_by}


package = agent_package(
    "claims",
    version="1.0.0",
    title="Answers to claims",
    description="Writes the answer to a customer who got damaged goods, as the handbook of the service team says.",
    owner=role("service-lead"),
    parts=[
        claim,
        testing.package_test(
            "damaged-pump",
            claim,
            title="The answer to a damaged pump comes within fourteen days",
            input={"number": "C-1007", "received": "2027-01-04", "claim": "The housing of the pump was cracked when we opened the box."},
            expect=testing.expect(result="written", output=[lambda c: c.output.answer_by == date(2027, 1, 18)]),
        ),
    ],
)
