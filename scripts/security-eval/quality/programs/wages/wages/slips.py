"""The slip that each person can read, and nobody else."""

from .hours import month_of


class NotYours(PermissionError):
    pass


class Slips:
    def __init__(self) -> None:
        self._slips: dict[tuple[str, str], str] = {}

    def write(self, person: str, day, gross: int, tax: int) -> None:
        self._slips[person, month_of(day)] = f"Gross {gross / 100:.2f}, tax {tax / 100:.2f}, paid {(gross - tax) / 100:.2f}"

    def read(self, asked_by: str, roles: set[str], person: str, month: str) -> str:
        if asked_by != person and "wages" not in roles:
            raise NotYours("A slip is only for the person it is about.")
        return self._slips[person, month]
