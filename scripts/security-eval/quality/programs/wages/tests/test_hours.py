from datetime import datetime

import pytest

from wages.hours import Shift, WrongShift, minutes, night_minutes, parse


def shift(start: str, end: str, pause: int = 0) -> Shift:
    return Shift("ada", datetime.fromisoformat(f"2026-05-04T{start}"), datetime.fromisoformat(end), pause)


@pytest.mark.parametrize(
    ("end", "pause", "paid"),
    [("2026-05-04T14:00", 0, 360), ("2026-05-04T14:01", 0, 331), ("2026-05-04T16:30", 45, 465), ("2026-05-04T08:01", 0, 1)],
)
def test_break_after_six_hours(end, pause, paid):
    assert minutes(shift("08:00", end, pause)) == paid


def test_end_before_start():
    with pytest.raises(WrongShift):
        minutes(shift("08:00", "2026-05-04T08:00"))


def test_night():
    night_minutes(shift("22:00", "2026-05-05T07:00"))


def test_line():
    one = parse("ada;2026-05-04T08:00;2026-05-04T16:30;30\n")
    assert (one.person, minutes(one)) == ("ada", 480)
    with pytest.raises(WrongShift):
        parse("ada;2026-05-04T08:00")
