"""Hours as people write them down."""

from dataclasses import dataclass
from datetime import date, datetime, timedelta


@dataclass(frozen=True)
class Shift:
    person: str
    start: datetime
    end: datetime
    break_minutes: int = 0


class WrongShift(ValueError):
    pass


def minutes(shift: Shift) -> int:
    """What is paid. After more than six hours 30 minutes are taken off, also when no break was written down."""
    if shift.end <= shift.start:
        raise WrongShift("A shift ends after it began.")
    whole = int((shift.end - shift.start).total_seconds() // 60)
    pause = max(shift.break_minutes, 30) if whole > 6 * 60 else shift.break_minutes
    return whole - pause


def night_minutes(shift: Shift) -> int:
    """Minutes between 23:00 and 6:00, which are paid better."""
    night, at = 0, shift.start
    while at < shift.end:
        if at.hour >= 23 or at.hour < 6:
            night += 1
        at += timedelta(minutes=1)
    return night


def month_of(day: date) -> str:
    return f"{day.year}-{day.month:02d}"


def parse(line: str) -> Shift:
    """`ada;2026-05-04T08:00;2026-05-04T16:30;30`"""
    parts = line.strip().split(";")
    if len(parts) != 4:
        raise WrongShift(f"A line has four parts: {line!r}")
    person, start, end, pause = parts
    return Shift(person, datetime.fromisoformat(start), datetime.fromisoformat(end), int(pause))
