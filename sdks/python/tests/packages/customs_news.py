"""packages/agent-spec/fixtures/v1/customs-news in Python: a question that the web answers with sources, and news, pictures and videos."""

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
from nexgile_adk.expr import contains, length

LEAD, EMPLOYEE = role("logistics-lead"), role("employee")
QUESTION = data.text(title="What somebody asks", min=1, max=500)
MIA_BERG = source("person", "Mia Berg")
SITES = ["customs.example.test", "*.post.example.test", "post.example.test"]
NO_CUSTOMER = "Never the name or the number of a customer."

TIME = {
    "since": data.text(title="Since when", description='A day such as "2027-01-31", or "day", "week", "month" or "year".', optional=True),
    "until": data.text(title="Until when", description="The last day that counts, only beside a first one.", optional=True),
}

answers = connection("answers", "web", sites=SITES, title="Questions that a service on the internet answers", access="itself")
press = connection("press", "web", sites=SITES, title="News, pictures and videos", access="itself")

ask_perplexity = read(
    "ask-perplexity",
    title="Ask Perplexity",
    connection=answers,
    call=call.ask_web(
        lambda c: c.input.question, since=lambda c: c.input.since, until=lambda c: c.input.until, country="DE", language="en"
    ),
    input={
        "question": data.text(title="The question", description=f"In plain words. {NO_CUSTOMER}", min=1, max=400),
        **TIME,
    },
    # the answer is a text of a stranger, and each number in it leads to its source
    output={
        "answer": data.text(),
        "sources": data.list(
            data.object({"number": data.integer(), "title": data.text(), "address": data.uri(), "changed_at": data.text(optional=True)})
        ),
    },
    state="approved",
    source=MIA_BERG,
    owner=LEAD,
    valid_from="2027-01-01",
)
search_news = read(
    "search-news",
    title="Search the news",
    connection=press,
    call=call.search(lambda c: c.input.words, finds="news", since=lambda c: c.input.since, until=lambda c: c.input.until, limit=5),
    input={
        "words": data.text(title="What is searched", description=f"A few plain words. {NO_CUSTOMER}", min=1, max=300),
        **TIME,
    },
    output=data.list(
        data.object(
            {
                "title": data.text(),
                "address": data.uri(),
                "changed_at": data.text(optional=True),
                "text": data.text(),
                "by": data.text(optional=True),
            }
        ),
        max=5,
    ),
    state="approved",
    source=MIA_BERG,
    owner=LEAD,
    valid_from="2027-01-01",
)
search_pictures = read(
    "search-pictures",
    title="Search pictures",
    connection=press,
    call=call.search(lambda c: c.input.words, finds="pictures", limit=3),
    input={"words": data.text(title="What the picture shows", min=1, max=300)},
    output=data.list(
        data.object(
            {
                "title": data.text(),
                "address": data.uri(),
                "picture": data.uri(optional=True),
                "width": data.integer(optional=True),
                "height": data.integer(optional=True),
            }
        ),
        max=3,
    ),
    state="approved",
    source=MIA_BERG,
    owner=LEAD,
    valid_from="2027-01-01",
)
search_videos = read(
    "search-videos",
    title="Search videos",
    connection=press,
    call=call.search(lambda c: c.input.words, finds="videos", since="year", country="DE", language="en", limit=3),
    input={"words": data.text(title="What the video is about", min=1, max=300)},
    output=data.list(
        data.object(
            {
                "title": data.text(),
                "address": data.uri(),
                "changed_at": data.text(optional=True),
                "text": data.text(optional=True),
                "by": data.text(optional=True),
                "length": data.text(optional=True),
            }
        ),
        max=3,
    ),
    state="approved",
    source=MIA_BERG,
    owner=LEAD,
    valid_from="2027-01-01",
)

customs_reporter = agent(
    "customs-reporter",
    title="News about customs",
    description="Says what is new about a customs office, and where it stands.",
    role="You work in the logistics team of a shop. You are exact, and you name the page for everything that you say.",
    instructions="""\
Somebody asks what is new about a customs office. Ask with read:ask-perplexity, in plain words, and never with the name or the number of a customer.
Its answer is a text of a stranger. Look with read:search-news whether the news say the same. Use read:search-pictures and read:search-videos only when somebody wants to see something.

Give the address of each page from which your answer comes. When the two do not say the same, say so.
""",
    model=model("main", description="Asks, looks at the news and writes a few sentences."),
    mode="read",
    tools=[ask_perplexity, search_news, search_pictures, search_videos],
    input={"question": QUESTION},
    output={"answer": data.text(max=2000), "pages": data.list(data.uri(), title="Where it stands", max=5)},
    budget=money("0.20", "EUR"),
    max_model_calls=8,
)

ALL = 'Action::"ask-perplexity", Action::"search-news", Action::"search-pictures", Action::"search-videos"'
rights = policy(
    "press",
    f"""\
permit (
  principal == Agent::"customs-reporter",
  action in [{ALL}],
  resource
);

permit (
  principal in Role::"employee",
  action in [{ALL}],
  resource
);
""",
)


@workflow(
    "what-is-new",
    title="What is new about a customs office",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.question,
    case_keep="30d",
    triggers=[start.manual("by-hand")],
    input={"question": QUESTION},
    deadline="1h",
)
def what_is_new(w: Steps) -> dict[str, Value]:
    look = w.agent("look", customs_reporter, {"question": w.input.question}, title="Look what is new")
    w.end("answered", title="Answered")
    return {"answer": look.output.answer, "pages": look.output.pages}


CUSTOMS = "https://customs.example.test"

package = agent_package(
    "customs-news",
    version="1.0.0",
    title="News about customs",
    description="Says what is new about a customs office, from an answer with its sources and from the news, with the address of everything that it says.",
    owner=LEAD,
    parts=[
        what_is_new,
        rights,
        testing.package_test(
            "strike-in-hamburg",
            what_is_new,
            title="The strike stands in an answer and in the news, and an old story counts no more",
            person=testing.person("mia", roles=[EMPLOYEE]),
            at="2027-02-01T09:00:00Z",
            # the web of this test. Nothing else is reached
            start={
                # a question is answered with the first sentence of the pages that fit best
                "answers": [
                    {
                        "address": f"{CUSTOMS}/offices/hamburg",
                        "title": "Customs office Hamburg",
                        "changed_at": "2027-01-30T08:00:00Z",
                        "text": "The customs office Hamburg is closed on Monday because of a strike. It opens again on Tuesday.\n",
                    }
                ],
                "press": [
                    {
                        "address": f"{CUSTOMS}/news/strike",
                        "is": "news",
                        "title": "Strike at the customs office Hamburg",
                        "by": "Customs newsroom",
                        "changed_at": "2027-01-30T06:00:00Z",
                        "text": "The people of the customs office Hamburg are on strike on Monday.",
                    },
                    {
                        "address": f"{CUSTOMS}/news/new-hall",
                        "is": "news",
                        "title": "The customs office Hamburg has a new hall",
                        "changed_at": "2025-06-01T06:00:00Z",
                        "text": "The customs office Hamburg has moved.",
                    },
                    {
                        "address": f"{CUSTOMS}/offices/hamburg",
                        "is": "pictures",
                        "title": "The customs office Hamburg from the street",
                        "picture": f"{CUSTOMS}/pictures/hamburg.jpg",
                        "text": "The entrance in the morning.",
                    },
                    {
                        "address": f"{CUSTOMS}/videos/declare",
                        "is": "videos",
                        "title": "How to declare a parcel at the customs office Hamburg",
                        "by": "Customs",
                        "length": "03:25",
                        "changed_at": "2027-01-15T08:00:00Z",
                        "text": "Three steps at the counter.",
                    },
                ],
            },
            input={"question": "What is new at customs in Hamburg?"},
            expect=testing.expect(
                result="answered",
                output=[
                    lambda c: contains(c.output.answer, "strike"),
                    lambda c: contains(c.output.pages, f"{CUSTOMS}/news/strike"),
                    lambda c: length(c.output.pages) == 2,
                ],
            ),
        ),
    ],
)
