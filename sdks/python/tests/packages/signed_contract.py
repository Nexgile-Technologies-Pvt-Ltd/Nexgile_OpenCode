"""packages/agent-spec/fixtures/v1/signed-contract in Python: files that go to a system and come from one.

One goes in a form with parts, others as their bytes alone, and the answer of one read is a file.
"""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path

from nexgile_adk import (
    Steps,
    Value,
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
    sent_in_header,
    source,
    start,
    testing,
    workflow,
)  # fmt: skip
from nexgile_adk.entries import Source
from nexgile_adk.expr import all_of, is_missing, length, none_of

FOLDER = Path("../../../../packages/agent-spec/fixtures/v1/signed-contract")
LEGAL_LEAD, LEGAL_DESK = role("legal-lead"), role("legal-desk")
PDF = ["application/pdf"]
SINCE = "2026-12-01"
KEY = sent_in_header("Idempotency-Key")

# --- What the archive can do ------------------------------------------------------------------------------------------------------------------

archive = connection("archive", "http", title="The archive of all documents", access="itself")
ID = data.text(min=1, max=40)
IN_FOLDER = data.text(min=1, max=200)


def place(what: str) -> Source:
    return source("service", "archive", place=what)


document = business_object(
    "document",
    description="A file in the archive, with everything that was filed about it.",
    key=["id"],
    fields={
        "id": data.text(title="Its number in the archive"),
        "folder": data.text(title="Folder"),
        "name": data.text(title="Name"),
        "sha256": data.text(title="The digest of its bytes"),
    },
    state="approved",
    source=place("GET /files/{id}"),
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)

get_document = read(
    "get-document",
    title="Fetch a document",
    description="The file itself, as the archive has it.",
    object=document,
    connection=archive,
    call=call.http("GET", "/files/{id}/content", answer=call.as_file(lambda c: f"Contract {c.input.id}.pdf")),
    input={"id": ID},
    output={
        "file": data.file(title="The document", types=PDF, max_bytes=25_000_000),
        "name": data.text(title="Its name"),
        "sha256": data.text(title="The digest of its bytes"),
    },
    state="approved",
    source=place("GET /files/{id}/content"),
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)

check_signature = read(
    "check-signature",
    title="Check the signature of a document",
    description="The archive looks into the file and says who has signed it. It keeps nothing.",
    object=document,
    connection=archive,
    call=call.http("POST", "/signatures/check", as_="file", body=lambda c: c.input.document),
    input={"document": data.file(title="The document", types=PDF)},
    output={"signed": data.boolean(title="Whether it is signed"), "signedBy": data.text(title="Who has signed it", optional=True)},
    state="approved",
    source=place("POST /signatures/check"),
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)

find_document = read(
    "find-document",
    title="Look whether a file is in the archive",
    description="By its folder and the digest of its bytes, so nobody mistakes another file with the same name for it.",
    object=document,
    connection=archive,
    call=call.http("GET", "/files", query=lambda c: {"folder": c.input.folder, "sha256": c.input.file.sha256}),
    input={"folder": IN_FOLDER, "file": data.file()},
    output={"files": data.list(data.object({"id": data.text(), "name": data.text()}))},
    state="approved",
    source=place("GET /files"),
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)

file_contract = action(
    "file-contract",
    title="File a signed contract",
    description="The archive takes a form with parts, as from a page.",
    object=document,
    connection=archive,
    call=call.http(
        "POST",
        "/files",
        as_="multipart",
        body=lambda c: {
            "folder": c.input.folder,
            "file": {"file": c.input.contract, "name": f"Contract {c.input.id} signed.pdf", "type": "application/pdf"},
            "about": {"json": {"contract": c.input.id, "signed_by": c.input.signedBy}},
        },
    ),
    input={
        "id": ID,
        "folder": IN_FOLDER,
        "contract": data.file(title="The signed contract", types=PDF),
        "signedBy": data.text(title="Who has signed it", max=200, optional=True),
    },
    output={"id": data.text(title="Its number in the archive"), "name": data.text(title="Its name there")},
    # the archive keeps what is filed for ten years
    effect="final",
    key=lambda c: [c.input.id],
    key_sent_as=KEY,
    check=check(find_document, lambda c: length(c.output.files) > 0, with_=lambda c: {"folder": c.input.folder, "file": c.input.contract}),
    limit=limit.count(200, per="day", for_="area"),
    approval=approval.needed(by=LEGAL_DESK, deadline="5d", stand_in=LEGAL_LEAD),
    state="approved",
    source=source("person", "role:legal-lead", quote="A contract is filed when somebody of the legal desk has seen it."),
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)

add_note = action(
    "add-note",
    title="Put a note beside a contract",
    description="The bytes of the note are all that is sent, and its name stands in the address. A note with the same name gets a new version.",
    object=document,
    connection=archive,
    call=call.http("PUT", "/folders/{folder}/{note.name}", query={"when_there": "version"}, as_="file", body=lambda c: c.input.note),
    input={"folder": IN_FOLDER, "note": data.file(title="The note")},
    output={"id": data.text(title="Its number in the archive")},
    effect="reversible",
    undo="remove-note",
    key=lambda c: [c.input.folder, c.input.note],
    key_sent_as=KEY,
    check=check(find_document, lambda c: length(c.output.files) > 0, with_=lambda c: {"folder": c.input.folder, "file": c.input.note}),
    limit=limit.count(500, per="day", for_="area"),
    approval=approval.never("A note can be taken away, and changes no contract."),
    state="approved",
    source=place("PUT /folders/{folder}/{name}"),
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)

remove_note = action(
    "remove-note",
    title="Take a note away",
    object=document,
    connection=archive,
    call=call.http("DELETE", "/files/{id}"),
    input={"id": ID, "folder": IN_FOLDER, "note": data.file(title="The note")},
    effect="reversible",
    undo=add_note,
    key=lambda c: [c.run.case_id, c.input.id],
    key_sent_as=KEY,
    check=check(find_document, lambda c: length(c.output.files) == 0, with_=lambda c: {"folder": c.input.folder, "file": c.input.note}),
    limit=limit.count(500, per="day", for_="area"),
    approval=approval.never("The archive is as it was before."),
    state="approved",
    source=place("DELETE /files/{id}"),
    owner=LEGAL_LEAD,
    valid_from=SINCE,
)

# --- The process ------------------------------------------------------------------------------------------------------------------------------

NOTE = """\
# Contract {{id}}

{{#signed_by}}Signed by {{signed_by}}. {{/signed_by}}The digest of the file is {{sha256}}.
"""


@workflow(
    "file-signed-contract",
    title="File a signed contract",
    description="The contract came back into the archive. It is filed when it is signed, and the note says what happened.",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.id,
    case_keep="365d",
    triggers=[start.manual("by-hand"), start.api("from-the-archive")],
    input={
        "id": data.text(title="Number of the document", min=1, max=40),
        "folder": data.text(title="Folder for signed contracts", min=1, max=200),
    },
    deadline="10d",
)
def file_signed_contract(w: Steps) -> Mapping[str, Value]:
    fetched = w.read("fetch", get_document, {"id": w.input.id}, title="Fetch the contract")
    contract = fetched.output.file
    signature = w.read("signature", check_signature, {"document": contract}, title="Check who has signed it")
    w.end(
        "not-signed", title="Nobody has signed it", when=none_of(signature.output.signed), message=f"{fetched.output.name} is not signed."
    )
    note = w.write_file(
        "write-note",
        f"Note {w.input.id}",
        title="Write the note",
        content=NOTE,
        as_="md",
        input={"id": w.input.id, "signed_by": signature.output.signedBy, "sha256": fetched.output.sha256},
    )
    folder = {"folder": w.input.folder}
    added = w.action("add-note", add_note, {**folder, "note": note.output.file}, title="Put the note into the folder", on_failure="stop")
    filed = w.action(
        "file",
        file_contract,
        {"id": w.input.id, **folder, "contract": contract, "signedBy": signature.output.signedBy},
        title="File the contract beside it",
        on_failure="stop",
    )
    w.end("filed", title="The contract is filed", message=f"{filed.output.name} is in the archive.")
    # a contract that is not filed has no note
    with w.on_failure():
        w.action(
            "remove-note",
            remove_note,
            {"id": added.output.id, **folder, "note": note.output.file},
            title="Take the note away again",
            when=all_of(none_of(is_missing(added.output.id)), none_of(is_missing(note.output.file))),
            on_failure="continue",
        )
    return {"contract": contract, "filed": filed.output.id, "note": note.output.file}


# --- The tests --------------------------------------------------------------------------------------------------------------------------------


def tray(words: str = "") -> dict[str, Value]:
    text = f"%PDF-1.7\nWe deliver for two years.\n{words}%%EOF\n"
    return {"archive": {"files": [{"folder": "Tray", "name": "Contract Nordwind.pdf", "type": "application/pdf", "text": text}]}}


INPUT: dict[str, Value] = {"id": "doc-1001", "folder": "Contracts 2027"}

signed = testing.package_test(
    "signed",
    file_signed_contract,
    title="A signed contract is filed, and a note stands beside it",
    start=tray("Signed by: Jo Miller\n"),
    input=INPUT,
    answers=[testing.answer("file", "yes", by=LEGAL_DESK)],
    expect=testing.expect(
        result="filed",
        output=["not is_missing(${output.contract}) and not is_missing(${output.note}) and not is_missing(${output.filed})"],
        actions=[
            testing.happened(file_contract, 1, with_={"id": "doc-1001", "signedBy": "Jo Miller"}),
            testing.happened(add_note, 1),
        ],
    ),
)
not_signed = testing.package_test(
    "not-signed",
    file_signed_contract,
    title="A contract that nobody has signed stays where it is",
    start=tray(),
    input=INPUT,
    expect=testing.expect(result="not-signed", actions=[testing.happened(file_contract, 0)]),
)
refused = testing.package_test(
    "refused",
    file_signed_contract,
    title="After a no of the legal desk nothing is filed, and the note is taken away",
    start=tray("Signed by: Jo Miller\n"),
    input=INPUT,
    answers=[testing.answer("file", "no", by=LEGAL_DESK, reason="The second page is missing.")],
    expect=testing.expect(
        state="failed",
        actions=[testing.happened(add_note, 1), testing.happened(remove_note, 1), testing.happened(file_contract, 0)],
    ),
)

package = agent_package(
    "signed-contract",
    version="1.0.0",
    title="File a signed contract",
    description="A contract that came back is fetched from the archive. Its signature is checked, and after a yes of the legal desk it is filed with a note about it.",
    owner=LEGAL_LEAD,
    parts=[file_signed_contract, signed, not_signed, refused, policy("archive", FOLDER / "policies/archive.cedar")],
)
