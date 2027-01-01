"""A part of a thing: a match in place of a rule for its key, a row with a new number, several rows that are one, and rows without a partner."""

from __future__ import annotations

from nexgile_adk import things


def test_a_part_whose_partners_a_match_finds() -> None:
    found = things.part("debtor", "no", match="debtor-account", fields={"name": "label"})
    assert dict(found.value) == {"key": "no", "match": "debtor-account", "fields": {"name": "label"}}
    assert "match" not in things.part("account", "no").value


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
