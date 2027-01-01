"""A part of a thing: a match in place of a rule for its key, a row with a new number, and several rows that are one."""

from __future__ import annotations

from nexgile_adk import things


def test_a_part_whose_partners_a_match_finds() -> None:
    found = things.part("debtor", "no", match="debtor-account", fields={"name": "label"})
    assert dict(found.value) == {"key": "no", "match": "debtor-account", "fields": {"name": "label"}}
    assert "match" not in things.part("account", "no").value


def test_a_part_with_a_new_number_and_several_rows_for_one() -> None:
    found = things.part("letter", "claim_no", moved_to="new_no", first_by="written_at")
    assert dict(found.value) == {"key": "claim_no", "moved_to": "new_no", "first_by": "written_at"}
    assert not {"moved_to", "first_by"} & set(things.part("account", "no").value)
