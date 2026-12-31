"""packages/agent-spec/fixtures/v1/salaries in Python: files and values that come and go encrypted.

The keys stand in the area, under the names that the steps say. The tests encrypt and sign their input themselves, with keys that are made up.
"""

from __future__ import annotations

from collections.abc import Mapping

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
    column,
    connection,
    data,
    limit,
    model,
    money,
    policy,
    read,
    role,
    sent_in_header,
    source,
    start,
    testing,
    workflow,
)
from nexgile_adk.expr import length, none_of, sum_of

LEAD = role("payroll-lead")
SINCE = "2027-01-01"
FOUND = source("person", "Mia Berg")
MONTH = data.text(min=7, max=7)

provider = connection("provider", "http", title="The provider that calculates the salaries", access="itself")
main = model("main")

salary_month = business_object(
    "salary-month",
    title="Salaries of a month",
    key=["month"],
    fields={"month": data.text(title="Month"), "people": data.integer(), "gross": data.decimal("EUR")},
    state="approved",
    source=FOUND,
    owner=LEAD,
    valid_from=SINCE,
)
get_confirmation = read(
    "get-confirmation",
    title="Read the confirmation of a month",
    object=salary_month,
    connection=provider,
    call=call.http("GET", "/confirmations/{month}"),
    input={"month": MONTH},
    output={"status": data.text()},
    state="approved",
    source=FOUND,
    owner=LEAD,
    valid_from=SINCE,
)
confirm_salaries = action(
    "confirm-salaries",
    title="Confirm the sums of a month",
    object=salary_month,
    connection=provider,
    call=call.http("POST", "/confirmations"),
    input={
        "month": MONTH,
        "people": data.integer(minimum=0),
        "gross": data.decimal("EUR"),
        "net": data.decimal("EUR"),
        "signature": data.text(max=1000),
    },
    output={"status": data.text()},
    # the provider pays with it
    effect="final",
    key=lambda c: [c.input.month],
    key_sent_as=sent_in_header("Idempotency-Key"),
    check=check(get_confirmation, lambda c: c.output.status == "confirmed"),
    limit=limit.count(2, per="day", for_="workflow"),
    approval=approval.never("It says only what the provider has sent, and changes no salary."),
    state="approved",
    source=FOUND,
    owner=LEAD,
    valid_from=SINCE,
)
note_writer = agent(
    "note-writer",
    title="Writer of notes",
    role="You work in the payroll office.",
    instructions="Write one sentence for the books that says which payment was booked, and when.",
    model=main,
    mode="read",
    tools=[],
    input={"number": data.text(max=60), "booked": data.date()},
    output={"note": data.text(max=300)},
    budget=money("0.05", "EUR"),
    max_model_calls=3,
)


@workflow(
    "take-salaries",
    title="Take the salaries of a month",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.month,
    case_keep="90d",
    triggers=[start.manual("by-hand"), start.api("from-the-provider")],
    input={"month": data.text(title="Month", min=7, max=7), "file": data.file(title="The encrypted file of the provider")},
    deadline="1d",
)
def take_salaries(w: Steps) -> Mapping[str, Value]:
    month = w.input.month
    opened = w.decrypt(
        "open",
        w.input.file,
        way="openpgp",
        key="salary-pgp",
        signed_by="provider-pgp",
        file_name=f"Salaries {month}.csv",
        title="Open the file",
        description="It opens only when the provider has signed it.",
    )
    with opened.on_failure("stop"):
        message = f"The salaries of {month} are not encrypted for us, or the provider has not signed them."
        w.end("not-opened", title="The file cannot be opened", state="failed", message=message)
    sums = w.data("sums", title="Take the rows and add them up")
    people = sums.rows(
        "people",
        opened.output.file,
        {
            "number": column("Personnel number"),
            "name": column("Name"),
            "iban": column("IBAN", optional=True),
            "gross": column("Gross", type="decimal"),
            "net": column("Net", type="decimal"),
        },
        language="de",
    )
    sums.result("gross", sum_of(people, "gross"))
    sums.result("net", sum_of(people, "net"))
    lock = w.encrypt(
        "lock",
        sums.output.people,
        fields=["iban"],
        way="aes-256-gcm",
        key="salary-table",
        bound_to=f"salaries {month}",
        title="Encrypt the account numbers",
        description="Whoever opens the table reads everything else in it.",
    )
    table = w.write_file(
        "table",
        f"Salaries {month}",
        title="Write the table",
        rows=lock.output.value,
        columns={"number": "Number", "iban": "Account", "net": "Net"},
        as_="csv",
    )
    for_bank = w.encrypt(
        "for-bank",
        table.output.file,
        way="openpgp",
        key="bank-pgp",
        more_keys=["audit-pgp"],
        sign_with="salary-pgp",
        file_name=f"Bank {month}.csv.pgp",
        title="Encrypt the table for the bank",
        description="The bank can open it, and so can the auditors.",
        when=length(sums.output.people) > 0,
    )
    answer = w.data(
        "answer",
        {"month": month, "people": length(sums.output.people), "gross": sums.output.gross, "net": sums.output.net},
        title="What the provider is told",
    )
    signed = w.sign(
        "sign",
        answer.output,
        way="ed25519",
        key="our-signature",
        layout={"as": "jws"},
        title="Sign the answer",
        after=[answer, for_bank],
    )
    told: dict[str, Value] = {"people": answer.output.people, "gross": answer.output.gross, "net": answer.output.net}
    confirm = w.action(
        "confirm", confirm_salaries, {"month": month, **told, "signature": signed.output.signature}, title="Confirm the sums"
    )
    with confirm.on_failure("stop"):
        message = f"The provider did not take the sums of {month}. The table for the bank is written."
        w.end("not-told", title="The provider was not told", state="failed", message=message)
    w.end("taken", title="The salaries are taken")
    return {
        **told,
        "rows": lock.output.value,
        "for_bank": for_bank.output.file,
        "locked_with": lock.output.key,
        "signed_by": opened.output.signedBy,
    }


@workflow(
    "take-receipt",
    title="Take the receipt of the bank",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.month,
    case_keep="90d",
    triggers=[start.manual("by-hand"), start.api("from-the-bank")],
    input={
        "month": data.text(title="Month", min=7, max=7),
        "receipt": data.text(title="The encrypted receipt", min=1, max=20_000),
        "signature": data.text(title="Its signature", min=1, max=200),
    },
    deadline="1d",
)
def take_receipt(w: Steps) -> Mapping[str, Value]:
    right = w.check_signature(
        "is-right",
        w.input.receipt,
        signature=w.input.signature,
        way="hmac-sha256",
        key="bank-signature",
        layout={"as": "hex"},
        title="Is the signature right?",
    )
    w.end(
        "refused",
        title="Somebody has changed it",
        when=none_of(right.output.valid),
        state="failed",
        message="The signature of the bank is not right.",
    )
    opened = w.decrypt(
        "open",
        w.input.receipt,
        way="aes-256-gcm",
        key="bank-box",
        # The bank writes the tag before the text, and all of it in hex
        layout={"as": "hex", "order": ["nonce", "tag", "text"]},
        bound_to=f"receipt {w.input.month}",
        output={"number": data.text(max=60), "booked": data.date(), "account": data.text(), "amount": data.decimal("EUR")},
        agents_may_read=["number", "booked"],
        title="Open the receipt",
    )
    receipt = opened.output.value
    note = w.agent("note", note_writer, {"number": receipt.number, "booked": receipt.booked}, title="Write a sentence for the books")
    w.end("booked", title="The payment is booked")
    return {"note": note.output.note, "amount": receipt.amount}


@workflow(
    "take-accounts",
    title="Take new account numbers",
    time_zone="Europe/Berlin",
    case_key="${run.id}",
    case_keep="30d",
    triggers=[start.api("from-the-portal")],
    input={
        "changes": data.list(
            data.object(
                {
                    "number": data.text(title="Personnel number", max=40),
                    "iban": data.text(title="The encrypted account number", max=2000),
                    "signature": data.text(title="The signature of the portal", max=200),
                }
            ),
            title="Who has a new account",
            min=1,
            max=1000,
        )
    },
    deadline="1d",
)
def take_accounts(w: Steps) -> Mapping[str, Value]:
    right = w.check_signature(
        "is-right",
        w.input.changes,
        fields=["number", "iban"],
        way="ed25519",
        key="portal-signature",
        title="Has the portal signed each one?",
    )
    w.end(
        "refused",
        title="Some are not from the portal",
        when=length(right.output.wrong) > 0,
        state="failed",
        message="One of the signatures is not right.",
    )
    opened = w.decrypt("open", w.input.changes, fields=["iban"], way="rsa-oaep-256", key="new-accounts", title="Open the account numbers")
    w.end("taken", title="The new accounts are there")
    return {"accounts": opened.output.value}


rights = policy(
    "payroll",
    """\
// The workflow "take-salaries" tells the provider which sums it has found.
permit (
  principal == Workflow::"take-salaries",
  action == Action::"confirm-salaries",
  resource
);
// And it looks whether the provider has taken them.
permit (
  principal == Workflow::"take-salaries",
  action == Action::"get-confirmation",
  resource
);
""",
)

HEADINGS = "Personnel number;Name;IBAN;Gross;Net\n"
TWO_PEOPLE = f"{HEADINGS}1001;Jo Vale;DE89 3704 0044 0532 0130 00;4.200,00;2.710,15\n1002;Kim Alder;;3.950,50;2.544,20\n"
IN_THE_BOX = testing.encrypted(
    "receipt", "aes-256-gcm", "bank-box", layout={"as": "hex", "order": ["nonce", "tag", "text"]}, bound_to="receipt 2027-01"
)


def receipt_of(amount: str) -> str:
    return f'{{"number":"R-17","booked":"2027-01-29","account":"DE89 3704 0044 0532 0130 00","amount":"{amount}"}}'


package = agent_package(
    "salaries",
    version="1.0.0",
    title="Salaries of the provider",
    description=(
        "Opens the encrypted salary file of the provider, adds it up, encrypts the account numbers, writes the encrypted file for the bank, "
        "and answers with a signature. Two more open the receipt of the bank and the new account numbers of people."
    ),
    owner=LEAD,
    parts=[
        take_salaries,
        take_receipt,
        take_accounts,
        rights,
        testing.package_test(
            "taken",
            take_salaries,
            title="The file of the provider is opened, added up and confirmed",
            at="2027-02-01T09:00:00Z",
            input={"month": "2027-01", "file": {"name": "salaries.csv", "text": TWO_PEOPLE}},
            protect=[testing.encrypted("file", "openpgp", "salary-pgp", more_keys=["audit-pgp"], sign_with="provider-pgp")],
            expect=testing.expect(
                result="taken",
                output=[
                    "not is_missing(${output.people}) and ${output.people} == 2",
                    "not is_missing(${output.gross}) and ${output.gross} == 8150.50",
                    "not is_missing(${output.net}) and ${output.net} == 5254.35",
                    'not is_missing(${output.rows}) and not contains(join(pick(where(${output.rows}, "iban"), "iban"), " "), "DE89")',
                ],
                actions=[testing.happened(confirm_salaries, 1, with_={"month": "2027-01", "people": 2})],
            ),
        ),
        testing.package_test(
            "not-signed",
            take_salaries,
            title="A file that the provider has not signed is not opened",
            input={"month": "2027-01", "file": {"name": "salaries.csv", "text": f"{HEADINGS}1001;Jo Vale;;1,00;1,00\n"}},
            protect=[testing.encrypted("file", "openpgp", "salary-pgp")],
            expect=testing.expect(result="not-opened", actions=[testing.happened(confirm_salaries, 0)]),
        ),
        testing.package_test(
            "booked",
            take_receipt,
            title="The receipt of the bank is right",
            input={"month": "2027-01", "receipt": receipt_of("5254.35"), "signature": "-"},
            protect=[IN_THE_BOX, testing.signed("signature", "hmac-sha256", "bank-signature", of="receipt", layout={"as": "hex"})],
            expect=testing.expect(result="booked", output=["not is_missing(${output.amount}) and ${output.amount} == 5254.35"]),
        ),
        testing.package_test(
            "changed",
            take_receipt,
            title="A receipt with another signature goes no further",
            input={"month": "2027-01", "receipt": receipt_of("1.00"), "signature": "6e6f74207269676874"},
            protect=[IN_THE_BOX],
            expect=testing.expect(result="refused"),
        ),
        testing.package_test(
            "new-accounts",
            take_accounts,
            title="Two people have a new account",
            input={
                "changes": [
                    {"number": "1001", "iban": "DE89 3704 0044 0532 0130 00", "signature": "-"},
                    {"number": "1002", "iban": "AT61 1904 3002 3457 3201", "signature": "-"},
                ]
            },
            protect=[
                testing.encrypted("changes", "rsa-oaep-256", "new-accounts", fields=["iban"]),
                testing.signed("changes", "ed25519", "portal-signature", fields=["number", "iban"]),
            ],
            expect=testing.expect(
                result="taken",
                output=[
                    "not is_missing(${output.accounts}) and len(${output.accounts}) == 2",
                    'not is_missing(${output.accounts}) and join(pick(${output.accounts}, "iban"), ", ") == '
                    '"DE89 3704 0044 0532 0130 00, AT61 1904 3002 3457 3201"',
                ],
            ),
        ),
        testing.package_test(
            "one-is-not-signed",
            take_accounts,
            title="One of the changes does not come from the portal",
            input={"changes": [{"number": "1001", "iban": "DE89 3704 0044 0532 0130 00", "signature": "AAAA"}]},
            protect=[testing.encrypted("changes", "rsa-oaep-256", "new-accounts", fields=["iban"])],
            expect=testing.expect(result="refused"),
        ),
    ],
)
