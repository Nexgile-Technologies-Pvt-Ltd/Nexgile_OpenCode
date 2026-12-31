"""packages/agent-spec/fixtures/v1/small-repair in Python: from an issue to a pull request, with a copy of the repository on a workbench."""

from __future__ import annotations

from pathlib import Path

from nexgile_adk import (
    Steps,
    Value,
    action,
    agent,
    agent_package,
    approval,
    business_object,
    call,
    check,
    computing,
    connection,
    data,
    limit,
    model,
    money,
    policy,
    read,
    role,
    source,
    start,
    testing,
    workflow,
)  # fmt: skip
from nexgile_adk.expr import length

FOLDER = Path("../../../../packages/agent-spec/fixtures/v1/small-repair")
TEAM, HEAD = role("shop-team"), role("shop-head")
OF_THE_TEAM = source("person", "role:shop-team")
SINCE = "2026-01-01"

code = connection("code", "git", title="The Git server", access="itself")
computers = connection("computers", "web", title="Where packages come from", access="itself")
main = model("main", description="Reads code, changes it, and decides with the output of the tests what comes next.")

REPOSITORY = data.text(title="Repository")
BRANCH = data.text(title="Branch")
PULL_REQUEST = data.text(title="Pull request")
LAST_COMMIT = data.text(title="Last commit")
# what the Runtime fills in from what lies on the workbench
SIZE = {
    "files": data.integer(title="Files", minimum=1),
    "added": data.integer(title="New lines", minimum=0),
    "removed": data.integer(title="Lines taken out", minimum=0),
}

repair = business_object(
    "repair",
    title="Repair in a repository",
    description="A branch of an agent, with its pull request.",
    key=["branch"],
    fields={"repository": REPOSITORY, "branch": BRANCH},
    state="approved",
    source=OF_THE_TEAM,
    owner=TEAM,
    valid_from=SINCE,
)

get_issue = read(
    "get-issue",
    title="Read an issue",
    connection=code,
    call=call.git_read("issue"),
    input={"repository": REPOSITORY, "issue": data.text(title="Address or number of the issue")},
    output=data.object({"number": data.text(), "title": data.text(), "text": data.text(), "address": data.text()}),
    state="approved",
    source=OF_THE_TEAM,
    owner=TEAM,
    valid_from=SINCE,
)
get_branch = read(
    "get-branch",
    title="Where a branch stands",
    object=repair,
    connection=code,
    call=call.git_read("branch"),
    input={"repository": REPOSITORY, "branch": BRANCH, "commit": data.text(title="A commit that may be in it", optional=True)},
    output=data.object({"is_there": data.boolean(), "commit": data.text(), "has_commit": data.boolean()}),
    state="approved",
    source=OF_THE_TEAM,
    owner=TEAM,
    valid_from=SINCE,
)
open_pull_requests = read(
    "open-pull-requests",
    title="Pull requests of a branch",
    object=repair,
    connection=code,
    call=call.git_read("pull_requests", limit=20),
    input={"repository": REPOSITORY, "branch": BRANCH},
    output=data.list(
        data.object(
            {
                "number": data.text(),
                "title": data.text(optional=True),
                "address": data.text(),
                "into": data.text(optional=True),
                "commit": data.text(optional=True),
            }
        ),
        max=20,
    ),
    state="approved",
    source=OF_THE_TEAM,
    owner=TEAM,
    valid_from=SINCE,
)
get_comments = read(
    "get-comments",
    title="Comments in a pull request",
    connection=code,
    call=call.git_read("comments", limit=200),
    input={"repository": REPOSITORY, "pull_request": PULL_REQUEST},
    output=data.list(
        data.object(
            {
                "id": data.text(),
                "author": data.text(optional=True),
                "text": data.text(),
                "file": data.text(optional=True),
                "line": data.integer(optional=True, nullable=True),
            }
        ),
        max=200,
    ),
    state="approved",
    source=OF_THE_TEAM,
    owner=TEAM,
    valid_from=SINCE,
)

open_pull_request = action(
    "open-pull-request",
    title="Open a pull request",
    description="Pushes the branch of the agent and opens a pull request for it. Nothing is merged.",
    object=repair,
    connection=code,
    call=call.git("open_pull_request"),
    # the Runtime fills in everything but the title and the text, from what lies on the workbench
    input={
        "repository": REPOSITORY,
        "branch": BRANCH,
        "into": data.text(title="It goes to"),
        "commit": LAST_COMMIT,
        "title": data.text(title="Title", min=1, max=200),
        "text": data.text(title="What it does and why", max=20000),
        **SIZE,
    },
    output={"number": data.text(), "address": data.text()},
    # everybody who sees the repository has seen it then
    effect="final",
    key=lambda c: [c.run.case_id, c.input.repository, c.input.branch],
    key_sent_as="none",
    check=check(open_pull_requests, lambda c: length(c.output) > 0, times=lambda c: length(c.output)),
    limit=limit.count(20, per="day", for_="area"),
    approval=approval.needed(by=TEAM, deadline="24h", stand_in=HEAD),
    state="approved",
    source=OF_THE_TEAM,
    owner=TEAM,
    valid_from=SINCE,
)
push_repair = action(
    "push-repair",
    title="Push another repair",
    description="Sends more commits to a pull request that people have approved, after a red check or a comment.",
    object=repair,
    connection=code,
    call=call.git("push"),
    input={"repository": REPOSITORY, "branch": BRANCH, "commit": LAST_COMMIT, **SIZE},
    output={"commit": data.text()},
    effect="final",
    key=lambda c: [c.input.repository, c.input.branch, c.input.commit],
    key_sent_as="none",
    check=check(get_branch, lambda c: c.output.has_commit),
    limit=limit.count(60, per="day", for_="area"),
    # a small repair of what is open already goes by itself, and a large one is a new question
    approval=approval.needed(when=lambda c: c.input.files > 20, by=TEAM, deadline="24h", stand_in=HEAD),
    state="approved",
    source=OF_THE_TEAM,
    owner=TEAM,
    valid_from=SINCE,
)
answer_review = action(
    "answer-review",
    title="Answer in a pull request",
    description="Writes a comment under a pull request of the agent.",
    object=repair,
    connection=code,
    call=call.git("answer_review"),
    input={
        "repository": REPOSITORY,
        "pull_request": PULL_REQUEST,
        "comment": data.text(title="The comment that it answers", optional=True),
        "text": data.text(title="Answer", min=1, max=10000),
    },
    output={"address": data.text()},
    effect="final",
    key=lambda c: [c.input.repository, c.input.pull_request, c.input.text],
    key_sent_as="none",
    check=check(get_comments, lambda c: length(c.output) > 0),
    limit=limit.count(20, per="case", for_="agent"),
    approval=approval.never("It answers people who have asked the agent something, in a pull request that is its own."),
    state="approved",
    source=OF_THE_TEAM,
    owner=TEAM,
    valid_from=SINCE,
)

repairer = agent(
    "repairer",
    title="Repairer",
    description="Repairs small mistakes in a repository, and shows with tests that they are gone.",
    role="You are a careful developer. You change as little as possible, and you prove what you say with tests.",
    instructions="""\
Read the issue and find the place in the code. Look at the tests that are there and run them before you change anything.
First write a test that fails because of the mistake. Then repair the mistake, and run all tests again. Leave alone what has nothing to do with the issue.
Commit with a title that says what is different for a person, and open a pull request. Its text says what was wrong, why, and how you have tested it.
Then read the checks. When one is red because of your change, repair it and push again. When it is red for another reason, say so and stop.
When you cannot find the mistake, or the issue asks for more than a small repair, change nothing and say what somebody has to decide.
""",
    model=main,
    mode="act",
    tools=[open_pull_request, push_repair, answer_review],
    input={"title": data.text(title="Title of the issue"), "text": data.text(title="Text of the issue")},
    output={
        "is_repaired": data.boolean(title="The mistake is gone"),
        "note": data.text(title="What was wrong and what somebody has to know", max=4000),
    },
    budget=money("3.00", "USD"),
    max_model_calls=120,
    max_tool_calls=300,
)


@workflow(
    "repair-issue",
    title="Repair the mistake of an issue",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.issue,
    case_keep="90d",
    triggers=[start.manual("by-hand"), start.api("from-issue")],
    input={"repository": data.text(title="Repository", min=1, max=200), "issue": data.text(title="Address of the issue", min=1, max=500)},
    deadline="7d",
)
def repair_issue(w: Steps) -> dict[str, Value]:
    issue = w.read("issue", get_issue, {"repository": w.input.repository, "issue": w.input.issue}, title="Read the issue")
    repaired = w.workbench(
        "repair",
        repairer,
        {"title": issue.output.title, "text": issue.output.text},
        title="Repair and open a pull request",
        goal="Repair the mistake that the issue describes, prove it with a test, open a pull request, and see that its checks are green.",
        workbench=computing.workbench(
            "node",
            # only by the gateway of the Runtime: the key of the server never comes onto the workbench
            repositories=[computing.repository(code, w.input.repository, branch=f"agent/issue-{issue.output.number}")],
            # the workbench is closed while the server tests
            checks=computing.checks("2h", tries=3),
            network=computers,
            packages={"npm": ["*"]},
            keep="14d",
        ),
        budget=money("3.00", "USD"),
        timeout="3d",
    ).output
    w.end("ready", title="Done")
    return {"is_repaired": repaired.result.is_repaired, "note": repaired.result.note, "repositories": repaired.repositories}


PRICE_TEST = """\
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { priceOf } from '../src/price.js'

test('nothing costs nothing', () => assert.equal(priceOf(0), 0))
"""

package = agent_package(
    "small-repair",
    version="1.0.0",
    title="Repair a small mistake",
    description="Reads an issue, repairs the mistake on a branch of its own, runs the tests, and opens a pull request after a yes. "
    "When a check of the server is red, it repairs again, at most three times.",
    owner=TEAM,
    parts=[
        repair_issue,
        testing.package_test(
            "one-line",
            repair_issue,
            title="A price is wrong by a factor",
            at="2027-02-01T09:00:00Z",
            input={"repository": "acme/shop", "issue": "214"},
            # the server of this test: what is in the repository, its issue, and what its checks say
            start={
                "code": {
                    "repositories": [
                        {
                            "name": "acme/shop",
                            "files": {
                                "package.json": '{ "name": "shop", "type": "module", "scripts": { "test": "node --test" } }\n',
                                "src/price.js": "/** The price of a lamp with the tax, in cents. */\nexport const priceOf = (net) => Math.round(net * 1.9)\n",
                                "test/price.test.js": PRICE_TEST,
                            },
                            "issues": [
                                {
                                    "number": "214",
                                    "title": "The price of a lamp is far too high",
                                    "text": "A lamp for 100.00 net costs 190.00 in the shop. With 19 percent tax it has to be 119.00.",
                                }
                            ],
                            "checks": [
                                {"name": "tests", "red_first": 1, "words": "test/price.test.js: a lamp for 100.00 net costs 119.00"}
                            ],
                        }
                    ]
                }
            },
            answers=[testing.answer("repair", "yes", by=TEAM, after="20m")],
            expect=testing.expect(
                result="ready",
                actions=[testing.happened(open_pull_request, 1), testing.happened(push_repair, 1)],
                systems=[
                    testing.shows(
                        get_branch, "${output.is_there}", with_={"repository": "acme/shop", "branch": "agent/issue-214"}
                    )
                ],
                output=[
                    lambda c: c.output.is_repaired == True,  # noqa: E712
                    lambda c: length(c.output.repositories) == 1,
                ],
            ),
        ),
        policy("repair", FOLDER / "policies/repair.cedar"),
    ],
)
