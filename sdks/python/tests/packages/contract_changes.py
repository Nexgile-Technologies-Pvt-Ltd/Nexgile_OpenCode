"""packages/agent-spec/fixtures/v1/contract-changes in Python: files in SharePoint, beside a record of ServiceNow and on a server.

It has every answer to a name that is there already: a number behind it, the new one in place of the other, and both side by side.
"""

from __future__ import annotations

from collections.abc import Mapping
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
from nexgile_adk.expr import all_of, is_missing, length, none_of, where

FOLDER = Path("../../../../packages/agent-spec/fixtures/v1/contract-changes")
LEGAL_LEAD, LEGAL_DESK = role("legal-lead"), role("legal-desk")
OF_THE_LEAD = source("person", "role:legal-lead")
PDF = ["application/pdf"]
SINCE = "2026-12-01"

contracts = connection("contracts", "sharepoint", title="The contracts of all suppliers", access="person")
tickets = connection("tickets", "servicenow", title="The tickets of the legal desk", access="itself")
archive = connection("archive", "sftp", title="The server of the archive", access="itself")

TICKET = data.text(title="Ticket", min=1, max=40)
SUPPLIER = data.text(title="Supplier", min=1, max=80)
IN_FOLDER = data.text(title="Folder", min=1, max=200)
ID = data.text(title="Its number there", min=1, max=400)
BEGINS_WITH = data.text(title="What its name begins with", min=1, max=200)
FILE_NAME = data.text(title="Name of the file", min=1, max=200)
COMPARISON = data.file(title="The comparison")
NEW_CONTRACT = data.file(title="The new contract", types=PDF)
FOUND = data.list(
    data.object({
        "id": data.text(title="Its number there"),
        "name": data.text(title="Name"),
        "size": data.integer(title="Size in bytes"),
        "changed_at": data.moment(title="Last changed", optional=True),
    }),
    max=20,
)  # fmt: skip
WHERE = {"folder": data.text(title="Where it is", optional=True), "address": data.text(title="Its address there", optional=True)}
PUT = {"id": data.text(title="Its number there"), "name": data.text(title="Its name there"), **WHERE}
GONE = {"id": data.text(title="Its number there", optional=True), "name": data.text(title="Its name there", optional=True), **WHERE}
A_DAY = limit.count(200, per="day", for_="area")

# --- What there is ----------------------------------------------------------------------------------------------------------------------------

document = business_object(
    "document",
    description="A file in a folder of the contracts, beside a ticket or on the server of the archive.",
    key=["id"],
    fields={"id": data.text(title="Its number there"), "name": data.text(title="Name"), "folder": data.text(title="Folder")},
    state="approved",
    source=OF_THE_LEAD,
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)
ticket = business_object(
    "ticket",
    description="What the legal desk works on.",
    key=["id"],
    fields={"id": data.text(title="Its number in the database"), "number": data.text(title="The number that people use")},
    state="approved",
    source=OF_THE_LEAD,
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)

find_ticket = read(
    "find-ticket",
    title="Find the ticket",
    description="People know a ticket by its number, and a file is put beside the record with this id.",
    object=ticket,
    connection=tickets,
    call=call.table(
        "incident", {"id": "sys_id", "number": "number"}, where=[call.where("number", "equals", lambda c: c.input.number)], limit=1
    ),
    input={"number": data.text(title="Number of the ticket", min=1, max=40)},
    output={"id": data.text(title="Its number in the database"), "number": data.text(title="The number that people use")},
    state="approved",
    source=source("service", "tickets"),
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)
last_contract = read(
    "last-contract",
    title="Fetch the last contract",
    description="The contract of a supplier as it stands in its folder.",
    object=document,
    connection=contracts,
    call=call.fetch(lambda c: f"Contracts/{c.input.supplier}/Contract.pdf"),
    input={"supplier": SUPPLIER},
    output={
        "file": data.file(title="The contract", types=PDF, max_bytes=25_000_000),
        "name": data.text(title="Its name"),
        "changed_at": data.moment(title="Last changed", optional=True),
        "version": data.text(title="Its version there", optional=True),
    },
    state="approved",
    source=source("person", "role:legal-lead", quote="The contract in force is always called Contract.pdf."),
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)
look_in_folder = read(
    "look-in-folder",
    title="Look which files stand in a folder",
    object=document,
    connection=contracts,
    call=call.files(lambda c: c.input.folder, named=lambda c: f"{c.input.name}*", limit=20),
    input={"folder": IN_FOLDER, "name": BEGINS_WITH},
    output=FOUND,
    state="approved",
    source=source("service", "contracts"),
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)
look_at_ticket = read(
    "look-at-ticket",
    title="Look which files a ticket has",
    object=document,
    connection=tickets,
    call=call.files(call.record("incident", lambda c: c.input.ticket), named=lambda c: f"{c.input.name}*", limit=20),
    input={"ticket": TICKET, "name": BEGINS_WITH},
    output=FOUND,
    state="approved",
    source=source("service", "tickets"),
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)
contract_of_ticket = read(
    "contract-of-ticket",
    title="Fetch a contract that came with a ticket",
    description="People know the file by its name. Of two with one name it is the newer one.",
    object=document,
    connection=tickets,
    call=call.fetch(lambda c: c.input.name, of=call.record("incident", lambda c: c.input.ticket)),
    input={"ticket": TICKET, "name": FILE_NAME},
    output={"file": data.file(title="The contract", types=PDF, max_bytes=25_000_000), "name": data.text(title="Its name")},
    state="approved",
    source=source("service", "tickets"),
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)
look_in_archive = read(
    "look-in-archive",
    title="Look which files the archive got",
    object=document,
    connection=archive,
    call=call.files("/", named=lambda c: f"{c.input.name}*", limit=20),
    input={"name": BEGINS_WITH},
    output=FOUND,
    state="approved",
    source=source("service", "archive"),
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)

# --- What it changes --------------------------------------------------------------------------------------------------------------------------

open_folder = action(
    "open-folder",
    title="Make the folder of a year",
    object=document,
    connection=contracts,
    call=call.make_folder(lambda c: c.input.folder),
    input={"folder": IN_FOLDER},
    output=GONE,
    # a folder that somebody has used is not taken away
    effect="final",
    key=lambda c: [c.run.case_id, c.input.folder],
    key_sent_as="none",
    check=check(look_in_folder, lambda c: length(c.output) >= 0, with_=lambda c: {"folder": c.input.folder, "name": "*"}),
    limit=A_DAY,
    approval=approval.never("An empty folder changes nothing that is there."),
    state="approved",
    source=OF_THE_LEAD,
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)
put_comparison = action(
    "put-comparison",
    title="Put the comparison into the folder",
    object=document,
    connection=contracts,
    call=call.put(lambda c: c.input.comparison, lambda c: c.input.folder, when_there="rename"),
    input={"folder": IN_FOLDER, "comparison": COMPARISON},
    output=PUT,
    effect="reversible",
    undo="remove-comparison",
    key=lambda c: [c.run.case_id],
    key_sent_as="none",
    check=check(look_in_folder, lambda c: length(c.output) > 0, with_=lambda c: {"folder": c.input.folder, "name": "Comparison"}),
    limit=A_DAY,
    approval=approval.never("A new file in the folder of the legal desk changes nothing that is there."),
    state="approved",
    source=OF_THE_LEAD,
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)
remove_comparison = action(
    "remove-comparison",
    title="Take the comparison away",
    object=document,
    connection=contracts,
    call=call.remove_file(lambda c: c.input.id),
    input={"folder": IN_FOLDER, "id": ID},
    output=GONE,
    effect="reversible",
    undo=put_comparison,
    key=lambda c: [c.run.case_id, c.input.id],
    key_sent_as="none",
    check=check(
        look_in_folder,
        lambda c: length(where(c.output, "id", "==", c.input.id)) == 0,
        with_=lambda c: {"folder": c.input.folder, "name": "Comparison"},
    ),
    limit=A_DAY,
    approval=approval.never("The folder is as it was before."),
    state="approved",
    source=OF_THE_LEAD,
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)
add_to_ticket = action(
    "add-to-ticket",
    title="Add the comparison to the ticket",
    object=document,
    connection=tickets,
    call=call.put(
        lambda c: c.input.comparison,
        call.record("incident", lambda c: c.input.ticket),
        name=lambda c: f"Comparison {c.input.supplier}.docx",
        when_there="both",
    ),
    input={"ticket": TICKET, "supplier": SUPPLIER, "comparison": COMPARISON},
    output=PUT,
    effect="reversible",
    undo="remove-from-ticket",
    key=lambda c: [c.run.case_id, c.input.ticket],
    key_sent_as="none",
    check=check(
        look_at_ticket,
        lambda c: length(c.output) > 0,
        with_=lambda c: {"ticket": c.input.ticket, "name": f"Comparison {c.input.supplier}"},
    ),
    limit=A_DAY,
    approval=approval.needed(by=LEGAL_DESK, deadline="2d", stand_in=LEGAL_LEAD),
    state="approved",
    source=OF_THE_LEAD,
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)
remove_from_ticket = action(
    "remove-from-ticket",
    title="Take the comparison off the ticket",
    object=document,
    connection=tickets,
    call=call.remove_file(lambda c: c.input.id, of=call.record("incident", lambda c: c.input.ticket)),
    input={"ticket": TICKET, "id": ID},
    output=GONE,
    effect="reversible",
    undo=add_to_ticket,
    key=lambda c: [c.run.case_id, c.input.id],
    key_sent_as="none",
    check=check(
        look_at_ticket,
        lambda c: length(where(c.output, "id", "==", c.input.id)) == 0,
        with_=lambda c: {"ticket": c.input.ticket, "name": "Comparison"},
    ),
    limit=A_DAY,
    approval=approval.never("The ticket is as it was before."),
    state="approved",
    source=OF_THE_LEAD,
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)
hand_to_archive = action(
    "hand-to-archive",
    title="Hand the new contract to the archive",
    object=document,
    connection=archive,
    call=call.put(lambda c: c.input.contract, "/", name=lambda c: f"{c.input.supplier}.pdf", when_there="replace"),
    input={"supplier": SUPPLIER, "contract": NEW_CONTRACT},
    output=PUT,
    effect="final",
    key=lambda c: [c.run.case_id, c.input.supplier],
    key_sent_as="none",
    check=check(look_in_archive, lambda c: length(c.output) > 0, with_=lambda c: {"name": c.input.supplier}),
    limit=A_DAY,
    approval=approval.never("The archive takes every version, and keeps the one before."),
    state="approved",
    source=OF_THE_LEAD,
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)

# --- The processes ----------------------------------------------------------------------------------------------------------------------------

comparer = agent(
    "comparer",
    title="Compares two contracts",
    role="You compare two versions of a contract for the legal desk.",
    instructions="""Say what the new contract changes: amounts, periods, duties and rights. One change stands in one sentence, with what was there before.
Judge nothing. When both say the same, the list is empty.
""",
    model=model("main", description="Compares two contracts. It has to read German and English."),
    mode="read",
    input={"before": data.file(title="The last contract"), "after": data.file(title="The new contract")},
    output={"changes": data.list(data.text(max=500), max=40)},
    budget=money("0.50", "EUR"),
    max_model_calls=4,
)

CONTENT = """\
# What has changed for {{supplier}}

{{#changes}}
- {{.}}
{{/changes}}
{{^changes}}
Nothing has changed.
{{/changes}}
"""


@workflow(
    "compare-contract",
    title="Compare a changed contract",
    description="The last contract of the supplier is fetched, an agent compares it with the new one, and the comparison goes into the folder and to the ticket.",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.ticket,
    case_keep="365d",
    triggers=[start.manual("by-hand")],
    input={
        "ticket": TICKET,
        "supplier": SUPPLIER,
        "contract": NEW_CONTRACT,
        "folder": data.text(title="Folder for the comparison", min=1, max=200),
    },
    deadline="10d",
)
def compare_contract(w: Steps) -> Mapping[str, Value]:
    found = w.read("ticket", find_ticket, {"number": w.input.ticket}, title="Find the ticket")
    w.end("no-ticket", title="There is no such ticket", when=is_missing(found.output), message=f"Nobody has a ticket {w.input.ticket}.")
    last = w.read("last", last_contract, {"supplier": w.input.supplier}, title="Fetch the last contract")
    compared = w.agent("compare", comparer, {"before": last.output.file, "after": w.input.contract}, title="Compare the two")
    written = w.write_file(
        "write",
        f"Comparison {w.input.supplier}",
        title="Write the comparison",
        content=CONTENT,
        input={"supplier": w.input.supplier, "changes": compared.output.changes},
    )
    comparison = written.output.file
    put = w.action(
        "put",
        put_comparison,
        {"folder": w.input.folder, "comparison": comparison},
        title="Put the comparison into the folder",
        on_failure="stop",
    )
    told = w.action(
        "tell",
        add_to_ticket,
        {"ticket": found.output.id, "supplier": w.input.supplier, "comparison": comparison},
        title="Add the comparison to the ticket",
        on_failure="stop",
    )
    w.action(
        "archive",
        hand_to_archive,
        {"supplier": w.input.supplier, "contract": w.input.contract},
        title="Hand the new contract to the archive",
        on_failure="stop",
    )
    w.end("compared", title="Both are where they belong", message=f"{put.output.name} is in the folder and beside the ticket.")
    # what does not reach the archive does not stay at the ticket or in the folder either
    with w.on_failure():
        w.action(
            "take-off",
            remove_from_ticket,
            {"ticket": found.output.id, "id": told.output.id},
            title="Take it off the ticket again",
            when=all_of(none_of(is_missing(found.output)), none_of(is_missing(told.output.id))),
            on_failure="continue",
        )
        w.action(
            "take-away",
            remove_comparison,
            {"folder": w.input.folder, "id": put.output.id},
            title="Take the comparison away again",
            when=none_of(is_missing(put.output.id)),
            on_failure="continue",
        )
    return {"comparison": comparison, "put": put.output.id}


@workflow(
    "archive-contract",
    title="Hand a contract that came with a ticket to the archive",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.ticket,
    case_keep="365d",
    triggers=[start.manual("by-hand")],
    input={"ticket": TICKET, "supplier": SUPPLIER, "name": FILE_NAME},
    deadline="1d",
)
def archive_contract(w: Steps) -> None:
    found = w.read("ticket", find_ticket, {"number": w.input.ticket}, title="Find the ticket")
    w.end("no-ticket", title="There is no such ticket", when=is_missing(found.output), message=f"Nobody has a ticket {w.input.ticket}.")
    contract = w.read("contract", contract_of_ticket, {"ticket": found.output.id, "name": w.input.name}, title="Fetch the contract")
    archived = w.action(
        "archive",
        hand_to_archive,
        {"supplier": w.input.supplier, "contract": contract.output.file},
        title="Hand it to the archive",
        on_failure="stop",
    )
    w.end("archived", title="The archive has it", message=f"{contract.output.name} is in the archive as {archived.output.name}.")


@workflow(
    "open-year",
    title="Open the folder of a year",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.year,
    case_keep="365d",
    triggers=[start.manual("by-hand")],
    input={"year": data.integer(title="Year", minimum=2000, maximum=2100)},
    deadline="1d",
)
def open_year(w: Steps) -> None:
    w.action("open", open_folder, {"folder": f"Claims/{w.input.year}"}, title="Make the folder", on_failure="stop")
    w.end("opened", title="The folder is there", message=f"The folder for {w.input.year} is there.")


# --- The tests --------------------------------------------------------------------------------------------------------------------------------

LEA = testing.person("lea.legal", roles=[LEGAL_DESK])
IN_FORCE: dict[str, Value] = {
    "folder": "Contracts/Nordwind",
    "name": "Contract.pdf",
    "text": "%PDF-1.7\nWe deliver for two years.\n%%EOF\n",
}
TICKETS: dict[str, Value] = {
    "incident": [{"number": "INC0010012", "short_description": "New contract with Nordwind", "caller_id": "mia.member"}]
}
INPUT: dict[str, Value] = {
    "ticket": "INC0010012",
    "supplier": "Nordwind",
    "contract": {"name": "Contract 2027.pdf", "text": "We deliver for three years."},
    "folder": "Claims/2027",
}
IN_THE_FOLDER: dict[str, Value] = {"folder": "Claims/2027", "name": "Comparison"}

compared_test = testing.package_test(
    "compared",
    compare_contract,
    title="The comparison stands in the folder and beside the ticket, and the archive has the new contract",
    person=LEA,
    start={
        # somebody has compared this contract before
        "contracts": {"files": [IN_FORCE, {"folder": "Claims/2027", "name": "Comparison Nordwind.docx", "text": "An older comparison."}]},
        "tickets": TICKETS,
        "archive": {"files": [{"name": "Nordwind.pdf", "text": "The one before."}]},
    },
    input=INPUT,
    answers=[testing.answer("tell", "yes", by=LEGAL_DESK)],
    expect=testing.expect(
        result="compared",
        output=["not is_missing(${output.comparison}) and not is_missing(${output.put})"],
        actions=[
            testing.happened(put_comparison, 1, with_={"folder": "Claims/2027"}),
            testing.happened(add_to_ticket, 1, with_={"supplier": "Nordwind"}),
            testing.happened(hand_to_archive, 1, with_={"supplier": "Nordwind"}),
        ],
        systems=[
            testing.shows(
                look_in_folder,
                'len(${output}) == 2 and len(where(${output}, "name", "==", "Comparison Nordwind (2).docx")) == 1',
                with_=IN_THE_FOLDER,
            ),
            testing.shows(
                look_in_archive, 'len(${output}) == 1 and len(where(${output}, "size", ">", 20)) == 1', with_={"name": "Nordwind"}
            ),
        ],
    ),
)
lost_answer = testing.package_test(
    "lost-answer",
    compare_contract,
    title="The folder does not answer after the comparison was put there, and it stands there once",
    person=LEA,
    start={"contracts": {"files": [IN_FORCE]}, "tickets": TICKETS},
    faults=[testing.fault(contracts, "lost_answer", tool=put_comparison)],
    input=INPUT,
    answers=[testing.answer("tell", "yes", by=LEGAL_DESK)],
    expect=testing.expect(
        result="compared",
        actions=[testing.happened(put_comparison, 1), testing.happened(add_to_ticket, 1), testing.happened(hand_to_archive, 1)],
        systems=[testing.shows(look_in_folder, "len(${output}) == 1", with_=IN_THE_FOLDER)],
    ),
)
not_into_the_ticket = testing.package_test(
    "not-into-the-ticket",
    compare_contract,
    title="After a no of the legal desk the comparison is taken out of the folder again",
    person=LEA,
    start={"contracts": {"files": [IN_FORCE]}, "tickets": TICKETS},
    input=INPUT,
    answers=[testing.answer("tell", "no", by=LEGAL_DESK, reason="The comparison is for the desk alone.")],
    expect=testing.expect(
        state="failed",
        actions=[
            testing.happened(put_comparison, 1),
            testing.happened(remove_comparison, 1),
            testing.happened(add_to_ticket, 0),
            testing.happened(hand_to_archive, 0),
        ],
        systems=[testing.shows(look_in_folder, "len(${output}) == 0", with_=IN_THE_FOLDER)],
    ),
)
no_ticket = testing.package_test(
    "no-ticket",
    compare_contract,
    title="Without the ticket nothing is fetched and nothing is written",
    person=LEA,
    start={"tickets": {"incident": []}},
    input={**INPUT, "ticket": "INC0010099"},
    expect=testing.expect(result="no-ticket", actions=[testing.happened(put_comparison, 0)]),
)
from_the_ticket = testing.package_test(
    "from-the-ticket",
    archive_contract,
    title="The contract beside a ticket goes to the archive, in place of the one before",
    person=LEA,
    start={
        "tickets": {
            **TICKETS,
            "sys_attachment": [
                {
                    "record": "INC0010012",
                    "file_name": "Contract 2027.pdf",
                    "content_type": "application/pdf",
                    "text": "%PDF-1.7\nWe deliver for three years.\n%%EOF\n",
                },
                {"record": "INC0010012", "file_name": "Letter.txt", "text": "Please sign it."},
            ],
        },
        "archive": {"files": [{"name": "Nordwind.pdf", "text": "The one before."}]},
    },
    input={"ticket": "INC0010012", "supplier": "Nordwind", "name": "Contract 2027.pdf"},
    expect=testing.expect(
        result="archived",
        actions=[testing.happened(hand_to_archive, 1, with_={"supplier": "Nordwind"})],
        systems=[
            testing.shows(
                look_in_archive, 'len(${output}) == 1 and len(where(${output}, "size", "==", 43)) == 1', with_={"name": "Nordwind"}
            )
        ],
    ),
)
new_year = testing.package_test(
    "new-year",
    open_year,
    title="The folder of a year is made",
    person=LEA,
    input={"year": 2028},
    expect=testing.expect(result="opened", actions=[testing.happened(open_folder, 1, with_={"folder": "Claims/2028"})]),
)

package = agent_package(
    "contract-changes",
    version="1.0.0",
    title="What has changed in a contract",
    description="A supplier sends a changed contract. The last one is fetched, an agent compares the two, and the comparison goes beside the contracts and to the ticket. The new contract goes to the archive.",
    owner=LEGAL_LEAD,
    parts=[
        compare_contract, archive_contract, open_year,
        compared_test, from_the_ticket, lost_answer, not_into_the_ticket, no_ticket, new_year,
        policy("files", FOLDER / "policies/files.cedar"),
    ],
)  # fmt: skip
