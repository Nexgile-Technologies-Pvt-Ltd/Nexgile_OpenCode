"""packages/agent-spec/fixtures/v1/service-answers in Python: several knowledge bases that are searched as one, by their names and by a label."""

from __future__ import annotations

from nexgile_adk import (
    Connection,
    Read,
    Steps,
    Value,
    agent,
    agent_package,
    call,
    chat,
    connection,
    data,
    document,
    history,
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

LEAD, EMPLOYEE = role("service-lead"), role("employee")
QUESTION = data.text(title="What somebody wants to know", min=1, max=500)

night_trains = document(
    "night-trains",
    "Rules for journeys",
    "# Night trains\n\nA night train counts as a hotel night. A place in a cabin for one person is paid from a journey of eight hours on.\n",
)
company = connection(
    "company",
    "knowledge",
    bases=["travel", "it-help", "purchasing"],
    title="Rules of the company",
    description="Travel, help with computers, and purchasing.",
    access="person",
    test_documents=[night_trains],
)
service = connection("service", "knowledge", label="service", title="Everything that the service knows", access="itself")


def search_in(id: str, title: str, where: Connection) -> Read:
    return read(
        id,
        title=title,
        connection=where,
        call=call.search(lambda c: c.input.question, limit=5),
        use="explain",
        input={"question": QUESTION},
        output=data.list(
            data.object(
                {
                    "base": data.text(title="In which knowledge base it stands"),
                    **{name: data.text() for name in ("title", "address", "version", "place", "text")},
                }
            ),
            max=5,
        ),
        state="approved",
        source=source("person", "Mia Berg"),
        owner=LEAD,
        valid_from="2027-01-01",
    )


search_company = search_in("search-company", "Search in the rules of the company", company)
search_service = search_in("search-service", "Search in everything of the service", service)
main = model("main", description="Searches and answers.")

rules_of_the_company = agent(
    "rules-of-the-company",
    title="Rules of the company",
    description="Answers questions about travel, computers and purchasing.",
    role="You help the employees of a company with its rules. You are friendly and exact.",
    instructions="""\
Search with read:search-company before you answer, in a few plain words. One search asks the knowledge bases that fit the question.
Say for everything in which document of which knowledge base it stands. When nothing says it, say so.
""",
    model=main,
    mode="read",
    tools=[search_company],
    output={"answer": data.text(max=5000)},
    chat=chat(
        open_to=[EMPLOYEE],
        time_zone="Europe/Berlin",
        keep="30d",
        max_turns=50,
        budget=money("2.00", "EUR"),
        budget_tokens=400_000,
        history=history(last=8, older="summary", model=main),
        examples=["May I take a night train to Vienna?", "Who approves a new screen?"],
    ),
    budget=money("0.20", "EUR"),
    max_model_calls=6,
)

rights = policy(
    "bases",
    """\
permit (
  principal == Agent::"rules-of-the-company",
  action == Action::"search-company",
  resource
);

permit (
  principal == Workflow::"look-up",
  action == Action::"search-service",
  resource
);

permit (
  principal in Role::"employee",
  action in [Action::"search-company", Action::"search-service"],
  resource
);
""",
)


@workflow(
    "look-up",
    title="Look something up",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.question,
    case_keep="30d",
    triggers=[start.manual("by-hand", open_to=[EMPLOYEE])],
    input={"question": QUESTION},
    deadline="1h",
)
def look_up(w: Steps) -> dict[str, Value]:
    found = w.read("found", search_service, {"question": w.input.question}, title="Search in all bases of the service")
    w.end("answered", title="Answered")
    return {"found": found.output}


package = agent_package(
    "service-answers",
    version="1.0.0",
    title="Answers from all knowledge bases of the service",
    description="Answers questions of employees from several knowledge bases at once, and says in which one it stands.",
    owner=LEAD,
    parts=[
        look_up,
        rules_of_the_company,
        rights,
        testing.package_test(
            "two-bases",
            look_up,
            title="Each document stands in a base of its own, and one search finds both",
            at="2027-02-01T09:00:00Z",
            start={
                "service": [
                    {
                        "base": "repairs",
                        "title": "Repairs of printers",
                        "text": "A printer that is offline is switched off for ten seconds.",
                    },
                    {
                        "base": "refund-rules",
                        "title": "Rules for refunds",
                        "text": "A customer gets the money for a broken printer back within 14 days.",
                    },
                ]
            },
            input={"question": "What do we do about a printer?"},
            expect=testing.expect(
                result="answered",
                output=[
                    'contains(pick(${output.found}, "title"), "Repairs of printers")',
                    'contains(pick(${output.found}, "title"), "Rules for refunds")',
                    'contains(pick(${output.found}, "base"), "repairs")',
                ],
            ),
        ),
    ],
)
