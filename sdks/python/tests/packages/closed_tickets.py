"""packages/agent-spec/fixtures/v1/closed-tickets in Python: what a case has learned comes into a knowledge base, where the next case finds it.

Its steps `keep_in_knowledge` bring a document, look whether one is there, and take some out.
"""

from __future__ import annotations

from collections.abc import Mapping

from nexgile_adk import Steps, Value, agent_package, call, connection, data, document, policy, read, role, source, start, testing, workflow

LEAD = role("support-lead")

printer_offline = document(
    "printer-offline",
    "Solution of ticket 1007",
    "# The printer is offline\n\n## What helped\n\nSwitch the printer off for ten seconds. It then asks for its address again.\n",
    fields={"product": "Printer"},
)
solutions = connection(
    "solutions", "knowledge", base="solutions", title="Solutions of the help desk", access="itself", test_documents=[printer_offline]
)

find_solution = read(
    "find-solution",
    title="Find a solution",
    connection=solutions,
    call=call.search(lambda c: c.input.problem, limit=3),
    use="explain",
    input={"problem": data.text(title="What does not work", min=1, max=2000)},
    output=data.list(data.object({name: data.text() for name in ("title", "address", "version", "place", "text")}), max=3),
    state="approved",
    source=source("person", "Mia Berg"),
    owner=LEAD,
    valid_from="2027-01-01",
)


@workflow(
    "close-ticket",
    title="Close a ticket",
    description="Whoever closes a ticket writes what has helped. The next ticket finds it.",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.number,
    case_keep="90d",
    triggers=[start.manual("by-hand"), start.api("from-the-desk")],
    input={
        "number": data.integer(title="Number of the ticket"),
        "product": data.text(title="Product", min=1, max=100),
        "subject": data.text(title="Subject", min=1, max=200),
        "problem": data.text(title="What did not work", min=1, max=2000),
        "solution": data.text(title="What helped", min=1, max=5000),
    },
    deadline="10d",
)
def close_ticket(w: Steps) -> Mapping[str, Value]:
    ticket = f"ticket-{w.input.number}"
    known = w.keep_in_knowledge("known", solutions, key=ticket, look=True, title="Is there a solution under this ticket?")
    keep = w.keep_in_knowledge(
        "keep",
        solutions,
        key=ticket,
        name=f"Solution of ticket {w.input.number}",
        text=f"# {w.input.subject}\n\n## What did not work\n\n{w.input.problem}\n\n## What helped\n\n{w.input.solution}",
        fields={"product": w.input.product},
        hide=["name", "email", "phone"],
        then="wait",
        deadline="5d",
        title="Keep the solution",
        description="The names of the customer stay out of the base, because everybody at the desk searches in it.",
    )
    with keep.on_failure("stop"):
        message = f"Ticket {w.input.number} is closed. Its solution did not come into the base."
        w.end("not-kept", title="The solution is not in the base", message=message)
    found = w.read("found", find_solution, {"problem": w.input.problem}, title="Does the next one find it?")
    w.end("closed", title="Closed")
    return {"key": keep.output.key, "wasKnown": known.output.isThere, "found": found.output}


@workflow(
    "tidy-up",
    title="Take old solutions out",
    description="What does not help any more is not found any more.",
    time_zone="Europe/Berlin",
    case_key="${run.id}",
    case_keep="30d",
    triggers=[start.manual("by-hand")],
    input={"tickets": data.list(data.integer(), title="Numbers of the tickets", min=1, max=200)},
    deadline="1h",
)
def tidy_up(w: Steps) -> Mapping[str, Value]:
    gone = w.keep_in_knowledge(
        "gone", solutions, items=w.input.tickets, key=lambda c: f"ticket-{c.item}", take_out=True, then="go_on", title="Take them out"
    )
    w.end("done", title="Done")
    return {"tickets": gone.output.documents}


rights = policy(
    "solutions",
    """\
// The process looks for a solution that somebody has found before.
permit (
  principal == Workflow::"close-ticket",
  action == Action::"find-solution",
  resource
);
permit (
  principal in Role::"employee",
  action == Action::"find-solution",
  resource
);
""",
)

SCANNER: dict[str, Value] = {
    "number": 2091,
    "product": "Scanner",
    "subject": "The scanner makes stripes",
    "problem": "Each page from the scanner has a grey stripe on the left side.",
    "solution": "Clean the narrow glass beside the large one with a dry cloth.",
}
SIGNATURE: dict[str, Value] = {
    "number": 2092,
    "product": "Mail",
    "subject": "The signature is missing",
    "problem": "The customer sees no signature below new letters. Please answer to jo.vale@example.test today.",
    "solution": "Choose the signature again in the settings.",
}

package = agent_package(
    "closed-tickets",
    version="1.0.0",
    title="Close a ticket and keep the solution",
    description="Closes a ticket of the help desk, and keeps what has helped where the next ticket finds it.",
    owner=LEAD,
    parts=[
        close_ticket,
        tidy_up,
        rights,
        testing.package_test(
            "the-next-one-finds-it",
            close_ticket,
            title="The solution of a closed ticket is found",
            at="2027-02-01T09:00:00Z",
            input=SCANNER,
            expect=testing.expect(
                result="closed",
                output=[
                    'not is_missing(${output.key}) and ${output.key} == "ticket-2091"',
                    "not ${output.wasKnown}",
                    'not is_missing(${output.found}) and contains(join(pick(${output.found}, "text"), " "), "grey stripe")',
                    'not is_missing(${output.found}) and contains(pick(${output.found}, "title"), "Solution of ticket 2091")',
                ],
            ),
        ),
        testing.package_test(
            "names-stay-out",
            close_ticket,
            title="The address of the customer does not come into the base",
            at="2027-02-01T09:00:00Z",
            input=SIGNATURE,
            expect=testing.expect(
                result="closed",
                output=[
                    'not is_missing(${output.found}) and contains(join(pick(${output.found}, "text"), " "), "sees no signature")',
                    'not is_missing(${output.found}) and not contains(join(pick(${output.found}, "text"), " "), "jo.vale@example.test")',
                ],
            ),
        ),
        testing.package_test(
            "old-ones-go",
            tidy_up,
            title="What was never there is no mistake",
            at="2027-02-01T09:00:00Z",
            input={"tickets": [1, 2]},
            expect=testing.expect(
                result="done", output=["len(${output.tickets}) == 2", 'len(where(${output.tickets}, "wasThere", "==", true)) == 0']
            ),
        ),
    ],
)
