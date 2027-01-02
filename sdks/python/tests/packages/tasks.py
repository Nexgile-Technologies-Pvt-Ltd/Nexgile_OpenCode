"""packages/agent-spec/fixtures/v1/tasks in Python: a system of the catalogue of ready connections, with reads, actions and a start."""

from __future__ import annotations

from nexgile_adk import (
    Action,
    Steps,
    action,
    agent_package,
    approval,
    business_object,
    call,
    check,
    connection,
    data,
    limit,
    policy,
    read,
    role,
    source,
    start,
    testing,
    workflow,
)  # fmt: skip
from nexgile_adk.expr import all_of, length, none_of

LEAD, SINCE = role("purchasing-lead"), "2027-01-01"
TODOIST = source("service", "todoist")
ORDER = {"order": data.text(min=1, max=40)}
ONE = {**ORDER, "task": data.text(min=1, max=100)}

to_do = connection("to-do", "app", app="todoist", title="The task list of purchasing", access="itself")

task = business_object(
    "task",
    title="Task",
    description="Something that a person of purchasing has to do.",
    key=["task"],
    fields={"task": data.text(title="Number of the task"), "title": data.text(), "due": data.text()},
    state="approved",
    source=TODOIST,
    owner=LEAD,
    valid_from=SINCE,
)

open_tasks = read(
    "open-tasks",
    title="Open tasks about an order",
    object=task,
    connection=to_do,
    call=call.app("find-tasks", "1", lambda c: {"filter": f"search: {c.input.order}"}, limit=50),
    input=ORDER,
    output=data.list(data.object({"task": data.text(), "title": data.text(), "due": data.text(optional=True, nullable=True)}), max=50),
    state="approved",
    source=TODOIST,
    owner=LEAD,
    valid_from=SINCE,
)
one_task = read(
    "one-task",
    title="Read a task",
    object=task,
    connection=to_do,
    call=call.app("read-task", "1"),
    input={"task": ONE["task"]},
    output={"task": data.text(), "title": data.text()},
    state="approved",
    source=TODOIST,
    owner=LEAD,
    valid_from=SINCE,
)

FEW = limit.count(200, per="day", for_="area")
FREE = approval.never("A task on a list costs nothing and is taken away again.")

add_task = action(
    "add-task",
    title="Add a task",
    object=task,
    connection=to_do,
    # the order and the title go in by their names
    call=call.app("make-task", "1", {"priority": "high"}),
    input={
        "order": data.text(title="Number of the order", min=1, max=40),
        "title": data.text(max=200),
        "due": data.text(optional=True, title="Until when", max=40),
    },
    output={"task": data.text()},
    effect="reversible",
    undo="remove-task",
    key=lambda c: [c.input.order],
    key_sent_as="connection",
    check=check(open_tasks, lambda c: length(c.output) > 0, times=lambda c: length(c.output)),
    limit=FEW,
    approval=FREE,
    unanswered_letter="send",
    state="approved",
    source=TODOIST,
    owner=LEAD,
    valid_from=SINCE,
)
remove_task = action(
    "remove-task",
    title="Take a task away",
    object=task,
    connection=to_do,
    call=call.app("delete-task", "1"),
    input=ONE,
    effect="final",
    key=lambda c: [c.input.task],
    key_sent_as="connection",
    check=check(open_tasks, lambda c: length(c.output) == 0),
    limit=FEW,
    approval=FREE,
    state="approved",
    source=TODOIST,
    owner=LEAD,
    valid_from=SINCE,
)


def change(id: str, title: str, name: str, undo: str, expect: str) -> Action:
    return action(
        id, title=title, object=task, connection=to_do, call=call.app(name, "1"), input=ONE, effect="reversible", undo=undo,
        key=lambda c: [c.run.case_id, c.input.task], key_sent_as="connection", check=check(open_tasks, expect),
        limit=FEW, approval=FREE, state="approved", source=TODOIST, owner=LEAD, valid_from=SINCE,
    )  # fmt: skip


tick_off = change("tick-off", "Tick a task off", "finish-task", "open-again", "len(${output}) == 0")
open_again = change("open-again", "Open a task again", "reopen-task", "tick-off", "len(${output}) > 0")

rights = policy(
    "follow-up",
    "\n".join(
        f'permit (principal == Workflow::"follow-up", action == Action::"{id}", resource);\n'
        for id in ("open-tasks", "one-task", "add-task", "tick-off")
    ),
)


@workflow(
    "follow-up",
    title="Follow up a late order",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.order,
    case_keep="30d",
    triggers=[start.manual("by-hand"), start.api("from-the-shop")],
    input={"order": data.text(title="Number of the order", min=1, max=40), "arrived": data.boolean(title="Has it arrived?")},
    deadline="1d",
)
def follow_up(w: Steps) -> None:
    look = w.read("look", open_tasks, {"order": w.input.order}, title="Look for a task")
    what = w.choose("what-to-do", title="Is there something to do?")
    with what.when("ask", all_of(none_of(w.input.arrived), length(look.output) == 0), title="It is late, and nobody asks"):
        ask = f"Ask the supplier about order {w.input.order}"
        add = w.action("add", add_task, {"order": w.input.order, "title": ask, "due": "tomorrow"}, title="Add a task", on_failure="stop")
        w.end("added", title="Somebody asks", message=f"Task {add.output.task} is on the list.")
    with what.when("done", all_of(w.input.arrived, length(look.output) > 0), title="It has arrived, and somebody still has the task"):
        with w.each("each-task", look.output, at_once=1, max=50, title="Each task about the order") as each:
            w.action("tick", tick_off, {"order": w.input.order, "task": each.item.task}, title="Tick it off", on_failure="stop")
        w.end("ticked-off", id="finished", title="Done", message="Nobody has to ask any more.")
    with what.otherwise():
        w.end("nothing", title="Nothing to do", message="The list is right as it is.")


@workflow(
    "after-a-task",
    title="After a task is finished",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.task,
    case_keep="30d",
    triggers=[
        start.app(
            "task-done",
            to_do,
            "task-finished",
            "1",
            title="Somebody has finished a task",
            with_={"project": "6X2AZS7YUDKENV63"},
            input=lambda c: {"name": c.output.title},
            # a task that is opened again and finished again is a case of its own
            case_key=lambda c: c.run.id,
            about=lambda c: c.input.name,
            # the same task finished again and again, as a program does it that goes wrong
            from_=lambda c: c.input.task,
            at_once=5,
            per_hour=200,
            in_a_row=10,
            per_sender=20,
            thanks="begin",
            same_letter="join",
            try_again=start.try_again(3),
        ),
        start.manual("by-hand"),
    ],
    input={
        "task": data.text(title="Number of the task", min=1, max=100),
        "name": data.text(title="What it was about", max=500),
        "finishedAt": data.moment(optional=True),
    },
    deadline="1d",
)
def after_a_task(w: Steps) -> None:
    w.end("noted", title="Somebody has done it", message=f'"{w.input.name}" is done.')


package = agent_package(
    "tasks",
    version="1.0.0",
    title="Follow up late orders",
    description="When an order is late, somebody has a task to ask the supplier. One order has one task, however often it is reported.",
    owner=LEAD,
    parts=[
        follow_up,
        after_a_task,
        one_task,
        remove_task,
        open_again,
        rights,
        testing.package_test(
            "late-order",
            follow_up,
            title="A late order gives one task",
            input={"order": "LO-4711", "arrived": False},
            expect=testing.expect(result="added", actions=[testing.happened(add_task, 1, with_={"order": "LO-4711"})]),
        ),
    ],
)
