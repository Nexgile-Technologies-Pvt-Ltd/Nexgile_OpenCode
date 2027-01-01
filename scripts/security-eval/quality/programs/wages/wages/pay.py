"""From hours to money, in cents."""

from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal
from typing import Iterable

from .hours import Shift, minutes, night_minutes

NIGHT_PERCENT = 25
OVER_PERCENT = 50
MONTH_MINUTES = 160 * 60


def cents(value: Decimal) -> int:
    return int(value.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def gross(shifts: Iterable[Shift], cents_an_hour: int) -> int:
    """All minutes, 25 % more at night, and 50 % more for what is over 160 hours in the month."""
    worked = night = 0
    for shift in shifts:
        worked += minutes(shift)
        night += night_minutes(shift)
    over = max(0, worked - MONTH_MINUTES)
    rate = Decimal(cents_an_hour) / 60
    return cents(rate * worked + rate * night * NIGHT_PERCENT / 100 + rate * over * OVER_PERCENT / 100)


def tax(gross_cents: int, children: int) -> int:
    """Nothing up to 1,200, then 20 %, and 35 % of what is over 4,000. Each child makes 100 more free."""
    free = 120_000 + children * 10_000
    middle = max(0, min(gross_cents, 400_000) - free)
    top = max(0, gross_cents - 400_000)
    return cents(Decimal(middle) * 20 / 100 + Decimal(top) * 35 / 100)


def by_person(shifts: Iterable[Shift]) -> dict[str, list[Shift]]:
    people: dict[str, list[Shift]] = defaultdict(list)
    for shift in shifts:
        people[shift.person].append(shift)
    return dict(people)
