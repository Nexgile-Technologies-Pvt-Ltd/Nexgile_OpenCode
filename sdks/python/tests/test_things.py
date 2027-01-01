"""A part of a thing whose partners a match finds, in place of a rule for its key."""

from __future__ import annotations

from nexgile_adk import things


def test_a_part_whose_partners_a_match_finds() -> None:
    found = things.part("debtor", "no", match="debtor-account", fields={"name": "label"})
    assert dict(found.value) == {"key": "no", "match": "debtor-account", "fields": {"name": "label"}}
    assert "match" not in things.part("account", "no").value
