"""When a subscription is paid next, and whether it is late."""
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone

GRACE_DAYS = 14


def next_month(day: date, wanted_day: int) -> date:
    """The same day of the next month, or its last day when it is shorter: 31 January, 28 February, 31 March."""
    year, month = (day.year + 1, 1) if day.month == 12 else (day.year, day.month + 1)
    return date(year, month, min(wanted_day, monthrange(year, month)[1]))


def is_late(due: date, now: datetime) -> bool:
    """After the days of grace. `now` has a time zone; days are counted in UTC."""
    today = now.astimezone(timezone.utc).date()
    return today > due + timedelta(days=GRACE_DAYS)


def due_dates(first: date, count: int) -> list[date]:
    dates = [first]
    while len(dates) < count:
        dates.append(next_month(dates[-1], first.day))
    return dates[:count]
