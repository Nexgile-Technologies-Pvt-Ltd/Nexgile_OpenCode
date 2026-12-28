"""packages/agent-spec/fixtures/v1/opening-hours in Python: the web, with a search on named sites, one page, and a browser."""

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
from nexgile_adk.expr import contains

LEAD, EMPLOYEE = role("logistics-lead"), role("employee")
QUESTION = data.text(title="What somebody asks", min=1, max=500)
MIA_BERG = source("person", "Mia Berg")

the_web = connection(
    "the-web",
    "web",
    sites=["customs.example.test", "*.post.example.test", "post.example.test"],
    title="The pages of customs and of the post",
    access="itself",
)

search_web = read(
    "search-web",
    title="Search the web",
    connection=the_web,
    call=call.search(lambda c: c.input.words, limit=5),
    input={
        "words": data.text(
            title="What is searched", description="A few plain words. Never the name or the number of a customer.", min=1, max=400
        )
    },
    output=data.list(
        data.object({"title": data.text(), "address": data.uri(), "changed_at": data.text(optional=True), "text": data.text()}), max=5
    ),
    state="approved",
    source=MIA_BERG,
    owner=LEAD,
    valid_from="2027-01-01",
)
read_page = read(
    "read-page",
    title="Read a page of the web",
    connection=the_web,
    call=call.page(lambda c: c.input.address, about=lambda c: c.input.question, limit=8),
    input={
        "address": data.uri(title="Address of the page"),
        "question": data.text(title="What of the page is wanted", max=400, optional=True),
    },
    output=data.list(
        data.object(
            {
                "title": data.text(),
                "address": data.uri(),
                "changed_at": data.text(optional=True),
                "place": data.text(optional=True),
                "text": data.text(),
            }
        ),
        max=8,
    ),
    state="approved",
    source=MIA_BERG,
    owner=LEAD,
    valid_from="2027-01-01",
)
STEP = data.object(
    {
        "do": data.choice("open", "click", "fill", "choose", "enter", title="What it does"),
        "on": data.text(title="The button or the field", max=300, optional=True),
        "with": data.text(title="The text or the entry", max=2000, optional=True),
    }
)
use_browser = read(
    "use-browser",
    title="Open a page in a browser",
    connection=the_web,
    # each call begins with a new browser, so the agent says all steps from the beginning
    call=call.browse(lambda c: c.input.address, steps=lambda c: c.input.steps),
    input={
        "address": data.uri(title="Address with which it begins"),
        "steps": data.list(STEP, title="What it does there", max=20, optional=True),
    },
    output={
        "title": data.text(),
        "address": data.uri(),
        "text": data.text(),
        "controls": data.list(data.object({"kind": data.text(), "name": data.text(), "value": data.text(optional=True)})),
        "stopped": data.text(optional=True),
        "pictures": data.list(data.file(), optional=True),
    },
    state="approved",
    source=MIA_BERG,
    owner=LEAD,
    valid_from="2027-01-01",
)

customs_help = agent(
    "customs-help",
    title="Help with customs and post",
    description="Finds the answer on the pages of customs and of the post, and says where it stands.",
    role="You work in the logistics team of a shop. You are exact, and you name the page for everything that you say.",
    instructions="""\
Somebody asks about customs or about the post. Search with read:search-web, in a few plain words, and never with the name or the number of a customer.
Read the page that fits with read:read-page. Use read:use-browser only when a page shows its answer after a search field was filled in.

Give the address of each page from which your answer comes. When no page says it, say so and give no address.
""",
    model=model("main", description="Searches, reads the pages and answers."),
    mode="read",
    tools=[search_web, read_page, use_browser],
    input={"question": QUESTION},
    output={"answer": data.text(max=2000), "pages": data.list(data.uri(), title="Where it stands", max=5)},
    budget=money("0.20", "EUR"),
    max_model_calls=8,
)

rights = policy(
    "pages",
    """\
permit (
  principal == Agent::"customs-help",
  action in [Action::"search-web", Action::"read-page", Action::"use-browser"],
  resource
);

permit (
  principal in Role::"employee",
  action in [Action::"search-web", Action::"read-page", Action::"use-browser"],
  resource
);
""",
)


@workflow(
    "customs-question",
    title="A question about customs or post",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.question,
    case_keep="30d",
    triggers=[start.manual("by-hand")],
    input={"question": QUESTION},
    deadline="1h",
)
def customs_question(w: Steps) -> dict[str, Value]:
    look = w.agent("look", customs_help, {"question": w.input.question}, title="Look it up and answer")
    w.end("answered", title="Answered")
    return {"answer": look.output.answer, "pages": look.output.pages}


HAMBURG = "https://customs.example.test/offices/hamburg"
HOURS = """\
# Opening hours

The customs office Hamburg opens at 7:30 from Monday to Friday, and closes at 16:00.

# How to get there

Take the bus to the stop "Customs". [All offices](https://customs.example.test/offices)
"""

package = agent_package(
    "opening-hours",
    version="1.0.0",
    title="Questions about customs and post",
    description="Answers questions about opening hours, forms and rates from the pages of customs and of the post, with the address of each page.",
    owner=LEAD,
    parts=[
        customs_question,
        rights,
        testing.package_test(
            "customs-in-hamburg",
            customs_question,
            title="The opening hours stand on one of the allowed pages, and the answer names it",
            person=testing.person("mia", roles=[EMPLOYEE]),
            at="2027-02-01T09:00:00Z",
            # the web of this test. Nothing else is reached
            start={
                "the-web": [
                    {"address": HAMBURG, "title": "Customs office Hamburg", "changed_at": "2027-01-11T08:00:00Z", "text": HOURS},
                    {
                        "address": "https://customs.example.test/offices",
                        "title": "All customs offices",
                        "text": "[Hamburg](https://customs.example.test/offices/hamburg)\n",
                    },
                    {
                        "address": "https://post.example.test/branches/hamburg",
                        "title": "Branches in Hamburg",
                        "text": "The branch at the station opens at 8:00.",
                    },
                ]
            },
            input={"question": "When does customs open in Hamburg?"},
            expect=testing.expect(
                result="answered", output=[lambda c: contains(c.output.answer, "7:30"), lambda c: contains(c.output.pages, HAMBURG)]
            ),
        ),
    ],
)
