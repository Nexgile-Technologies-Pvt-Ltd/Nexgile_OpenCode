from datetime import datetime

from wages.hours import Shift
from wages.pay import by_person, gross, tax


def day(number: int, person: str = "ada") -> Shift:
    return Shift(person, datetime(2026, 5, number, 8), datetime(2026, 5, number, 13), 0)


def test_two_days():
    assert gross([day(4), day(5)], 2_400) == 24_000


def test_tax_begins_after_what_is_free():
    assert [tax(c, 0) for c in (0, 120_000, 120_005, 400_000, 500_000)] == [0, 0, 1, 56_000, 91_000]
    assert tax(150_000, 2) == 2_000


def test_by_person():
    shifts = by_person([day(4), day(4, "bo"), day(5)])
    assert {name: len(all_of) for name, all_of in shifts.items()} == {"ada": 2, "bo": 1}
