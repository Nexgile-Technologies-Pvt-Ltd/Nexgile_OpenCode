"""packages/agent-spec/fixtures/v1/servers in Python: a tool, the texts and a prompt of an MCP server."""

from __future__ import annotations

from typing import Any

from nexgile_adk import (
    Steps,
    agent,
    agent_package,
    call,
    connection,
    data,
    model,
    money,
    policy,
    prompt,
    read,
    role,
    source,
    start,
    testing,
    workflow,
)

LEAD = role("people-lead")
QUESTION = data.text(min=1, max=2000)
LANGUAGE = data.text(min=2, max=40)

handbook = connection("handbook", "mcp", title="The handbook of the shop", access="itself")
main = model("main", description="Looks into the handbook and writes the answer.")


def of_handbook(place: str) -> dict[str, Any]:
    return {
        "connection": handbook,
        "state": "approved",
        "source": source("tool", "handbook", place=place),
        "owner": LEAD,
        "valid_from": "2026-01-01",
    }


search_pages = read(
    "search-pages",
    title="Find pages of the handbook",
    call=call.tool("search_pages", "sha256:6700505403258668c871da3cca5d0e150adb2fa508964bf9c4fd31ea6af345aa"),
    input={"words": data.text(title="What to look for", min=1, max=200)},
    output={"pages": data.list(data.object({"topic": data.text(), "title": data.text()}), max=20)},
    **of_handbook("search_pages"),
)
handbook_page = read(
    "handbook-page",
    title="Read a page of the handbook",
    call=call.resource("docs://handbook/{topic}"),
    input={"topic": data.text(title="Topic of the page", min=1, max=80)},
    output={"text": data.text()},
    **of_handbook("docs://handbook/{topic}"),
)
house_style = read(
    "house-style",
    title="How the shop answers",
    call=call.prompt(
        "answer_in_house_style",
        "sha256:a8c72b8ad6f3fe8c3e3caab7b263b40a471a8c711010da236c8602572b6e7025",
        values=lambda c: {"tone": "friendly", "language": c.input.language},
    ),
    input={"language": data.text(title="Language of the answer")},
    output={"text": data.text()},
    **of_handbook("answer_in_house_style"),
)

answers = agent(
    "answers",
    title="Answers from the handbook",
    role="You answer questions of the employees of a shop.",
    instructions=(
        "Find the pages that fit the question with read:search-pages, and read them with read:handbook-page. Answer only with what\n"
        "stands there.\n"
    ),
    prompts=[prompt(house_style, lambda c: {"language": c.input.language})],
    model=main,
    mode="read",
    tools=[search_pages, handbook_page],
    input={"question": QUESTION, "language": LANGUAGE},
    output={"answer": data.text(max=5000)},
    budget=money("0.10", "EUR"),
    max_model_calls=8,
)

handbook_policy = policy(
    "handbook",
    """// The agent looks into the handbook, and answers in the way the shop writes.
permit (
  principal == Agent::"answers",
  action in [Action::"search-pages", Action::"handbook-page", Action::"house-style"],
  resource
);
""",
)


@workflow(
    "question",
    title="Answer a question of an employee",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.questionId,
    case_keep="30d",
    triggers=[start.manual("by-hand")],
    input={"questionId": data.text(min=1, max=40), "question": QUESTION, "language": LANGUAGE},
    deadline="1h",
)
def question(w: Steps) -> None:
    w.agent("answer", answers, {"question": w.input.question, "language": w.input.language}, title="Look into the handbook and answer")
    w.end("answered")


package = agent_package(
    "servers",
    version="1.0.0",
    title="Questions about the handbook",
    description="Answers questions of employees with the pages of the handbook, in their language and in the way the shop writes.",
    owner=LEAD,
    parts=[
        question,
        handbook_policy,
        testing.package_test(
            "answered",
            question,
            title="A question about returns gets an answer from the handbook",
            input={"questionId": "Q-1", "question": "How long can a lamp be returned?", "language": "English"},
            expect=testing.expect(result="answered"),
        ),
    ],
)
