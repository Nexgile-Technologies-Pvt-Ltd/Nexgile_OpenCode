"""A part of a thing: a match in place of a rule for its key, a row with a new number, several rows that are one, and rows without a partner."""

from __future__ import annotations

from nexgile_adk import business_object, call, data, read, role, source, things


def test_a_part_whose_partners_a_match_finds() -> None:
    found = things.part("debtor", "no", match="debtor-account", fields={"name": "label"})
    assert dict(found.value) == {"key": "no", "match": "debtor-account", "fields": {"name": "label"}}
    assert "match" not in things.part("account", "no").value


def test_a_match_brings_its_lists_and_the_part_that_names_it_brings_the_match() -> None:
    said, lead, since = source("person", "The lead"), role("lead"), "2027-01-01"
    lists = [
        business_object(id, title=id, key=["no"], fields={"no": data.field(data.text())}, source=said, owner=lead, valid_from=since)
        for id in ("debtor", "account")
    ]
    same = things.match(
        "debtor-account",
        title="Debtors and accounts",
        from_=things.side(lists[0], changed="changed_on"),
        to=things.side(lists[1]),
        compare=[things.compared("name", ["first", "last"], ["label"])],
        sure="0.95",
        source=said,
        owner=lead,
        valid_from=since,
    )
    assert same.value["from"] == {"object": "debtor", "changed": "changed_on"}
    assert same.value["to"] == {"object": "account"}
    assert same.value["compare"] == [{"as": "name", "from": ["first", "last"], "to": ["label"]}]
    assert same.value["sure"] == "0.95"
    assert "look" not in same.value
    assert same.path == "ontology/matches/debtor-account.yaml"
    assert list(same.uses) == lists
    part = things.part(lists[0], "no", match=same)
    assert dict(part.value) == {"key": "no", "match": "debtor-account"}
    customer = things.thing(
        "customer", in_={"crm": things.part(lists[1], "no"), "erp": part}, leading="crm", source=said, owner=lead, valid_from=since
    )
    assert same in customer.uses


def test_a_part_with_a_new_number_and_several_rows_for_one() -> None:
    found = things.part("letter", "claim_no", moved_to="new_no", first_by="written_at")
    assert dict(found.value) == {"key": "claim_no", "moved_to": "new_no", "first_by": "written_at"}
    assert not {"moved_to", "first_by", "missing"} & set(things.part("account", "no").value)


def test_a_part_says_what_an_answer_does_without_partners() -> None:
    assert dict(things.part("letter", "claim_no", missing=things.missing(beside=10)).value) == {
        "key": "claim_no",
        "missing": {"beside": 10},
    }
    assert dict(things.missing(beside=5, no_number=40).value) == {"beside": 5, "no_number": 40}
    assert dict(things.missing(no_number=0).value) == {"no_number": 0}


def test_a_word_says_when_the_business_year_begins() -> None:
    assert dict(things.business_year(10, called_after="end").value) == {"begins_in": 10, "called_after": "end"}
    year = things.word(
        "year",
        title="Fiscal year",
        description="The twelve months by which we count.",
        year=things.business_year(4),
        source=source("person", "The head of finance"),
        owner=role("finance-head"),
        valid_from="2027-01-01",
    )
    assert year.value["business_year"] == {"begins_in": 4}
    assert "stands_for" not in year.value


def test_a_word_says_on_which_days_the_company_works() -> None:
    assert dict(things.working_days(week=["mon", "sat"], holidays="de-be", days_off=["2026-12-24"]).value) == {
        "week": ["mon", "sat"],
        "holidays": "de-be",
        "days_off": ["2026-12-24"],
    }
    day = things.word(
        "day",
        title="Working day",
        description="A day on which we send goods out.",
        days=things.working_days(),
        source=source("person", "The head of sales"),
        owner=role("sales-head"),
        valid_from="2027-01-01",
    )
    assert day.value["working_days"] == {}
    assert "business_year" not in day.value


def test_a_search_for_the_documents_of_a_customer_brings_the_thing_with_it() -> None:
    crm, owner, since = source("database", "crm"), role("sales-head"), "2027-01-01"
    account = business_object(
        "account", table="accounts", key=["no"], fields={"no": data.text()}, source=crm, owner=owner, valid_from=since
    )
    customer = things.thing("customer", in_={"crm": things.part(account, "no")}, leading="crm", source=crm, owner=owner, valid_from=since)
    asked = call.search(lambda c: c.input.question, things=[customer], across=["crm"], about=lambda c: c.input.customer)
    assert dict(asked.value) == {"search": "${input.question}", "things": ["customer"], "across": ["crm"], "about": "${input.customer}"}
    find = read(
        "find", connection="contracts", call=asked, input={"question": data.text(), "customer": data.text()}, output={"text": data.text()},
        source=crm, owner=owner, valid_from=since,
    )  # fmt: skip
    assert find.uses == (customer,)
