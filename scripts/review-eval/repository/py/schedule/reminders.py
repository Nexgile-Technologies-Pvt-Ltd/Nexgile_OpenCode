"""Who gets a reminder today. Runs once an hour, and nobody gets two on one day."""
from datetime import date, datetime

from .schedule import is_late


def reminders(open_bills: dict[str, date], sent_today: set[str], now: datetime) -> list[str]:
    names = []
    for name, due in sorted(open_bills.items()):
        if name in sent_today or not is_late(due, now):
            continue
        sent_today.add(name)
        names.append(name)
    return names
