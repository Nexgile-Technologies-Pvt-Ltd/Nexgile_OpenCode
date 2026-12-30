"""packages/agent-spec/fixtures/v1/data-delivery in Python: an agent repairs files at a workbench, and another one counts again with a shell of its own."""

from __future__ import annotations

from nexgile_adk import Steps, Value, agent, agent_package, computing, connection, data, model, money, role, start, testing, workflow

TEAM = role("data-team")
FILES = data.integer(title="Files in the delivery", minimum=0)
ARCHIVE = data.file(title="The delivery")

computers = connection("computers", "web", title="What a workbench may reach", sites=["files.example.test"], access="itself")
main = model("main", description="Works with a shell. It reads what a command prints and decides what comes next.")

clerk = agent(
    "data-clerk",
    title="Data clerk",
    description="Works on deliveries of files with a shell and small scripts.",
    role="You work in the data team. You are exact, and you look before you change something.",
    instructions="""\
The delivery is an archive with many tables. Unpack it into a folder of its own and look at a few files first, until you know what a right one looks like.
Then find every file that does not fit: another encoding, another separator, a missing column or a number that is none.
Write one script that repairs all of them, run it, and check every file again afterwards. Change no file by hand.
Hand out a table with one line for each repaired file (file, what was wrong, what the script did), and the script.
When a file cannot be repaired without a guess, leave it as it is and name it in the note.
""",
    model=main,
    mode="act",
    tools=[],
    input={"archive": ARCHIVE},
    output={
        "files": FILES,
        "repaired": data.integer(title="Files that were repaired", minimum=0),
        "table": data.file(title="What was wrong and what was done"),
        "script": data.file(title="The script that repairs"),
        "note": data.text(title="What somebody has to know", max=2000, optional=True),
    },
    budget=money("2.00", "USD"),
    max_model_calls=80,
    max_tool_calls=200,
)

counter = agent(
    "counter",
    title="Counter",
    description="Counts the files of a delivery once more, without knowing what the first one has found.",
    role="You check the work of others. You trust no number that you have not counted yourself.",
    instructions="Count the files in the archive with a command, and say how many there are. Do not repair anything.\n",
    model=main,
    mode="read",
    tools=[],
    # the same as in a step `workbench`, for every step in which this agent works. It begins with the first command
    workbench=computing.workbench("general", keep="1d", commands=20, command_seconds=60, memory_mb=512, disk_mb=512),
    input={"archive": ARCHIVE},
    output={"files": FILES},
    budget=money("0.20", "USD"),
    max_model_calls=15,
)


@workflow(
    "check-delivery",
    title="Check a delivery of files",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.number,
    case_keep="90d",
    triggers=[start.manual("by-hand"), start.api("from-store")],
    input={
        "number": data.text(title="Number of the delivery", min=1, max=60),
        "archive": data.file(title="The delivery", types=["application/zip"]),
    },
    deadline="2d",
)
def check_delivery(w: Steps) -> dict[str, Value]:
    repair = w.workbench(
        "repair",
        clerk,
        {"archive": w.input.archive},
        title="Repair the files",
        goal="Unpack the delivery, find the files that do not fit, repair them with a script, and hand out a table of them and the script.",
        workbench=computing.workbench(
            "python",
            network=computers,
            packages={"pypi": ["charset-normalizer"]},
            commands=200,
            command_seconds=300,
            processors=2,
            memory_mb=2048,
            disk_mb=1024,
            # until then, people can open the folder at the case
            keep="14d",
            # another package than the one above needs a yes, for this one run
            ask=computing.asked(TEAM, "4h", stand_in=role("data-head")),
        ),
        budget=money("2.00", "USD"),
        timeout="30m",
    )
    count = w.agent("count", counter, {"archive": w.input.archive}, title="Count again")
    result = repair.output.result
    same = w.choose("same", title="Is it the same number?")
    with same.when("differs", count.output.files != result.files, title="Another number"):
        w.end(
            "unsure",
            title="Somebody has to look",
            state="failed",
            message=f"One counted {result.files} files and the other one {count.output.files}.",
        )
    with same.otherwise():
        pass
    w.end("ready", title="The delivery fits")
    return {"repaired": result.repaired, "table": result.table, "script": result.script}


package = agent_package(
    "data-delivery",
    version="1.0.0",
    title="Check a delivery of files",
    description="Unpacks a delivery of many files, finds those that do not fit, repairs them with a script, and hands out a table and the script. "
    "A second agent counts again.",
    owner=TEAM,
    parts=[
        check_delivery,
        testing.package_test(
            "one-of-three",
            check_delivery,
            title="One of three files does not fit",
            at="2027-02-01T09:00:00Z",
            input={
                "number": "D-1",
                "archive": {
                    "name": "delivery.zip",
                    "files": [
                        {"name": "delivery/north.csv", "text": "article,place,price\nA-1,North,12.50\nA-2,North,3.10\n"},
                        {"name": "delivery/south.csv", "text": "article;place;price\nA-1;South;12.50\nA-2;South;3.10\n"},
                        {"name": "delivery/west.csv", "text": "article,place,price\nA-1,West,11.90\nA-2,West,2.95\n"},
                    ],
                },
            },
            expect=testing.expect(result="ready", output=[lambda c: c.output.repaired == 1]),
        ),
    ],
)
