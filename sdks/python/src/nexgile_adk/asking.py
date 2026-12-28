"""Questions in plain language: out of which tables they are answered, whose rows a role sees, and what a formula can say about rows.

What agents may do with a column stands beside the column: ``data.field(data.text(), agents_may=["show", "group"])``.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from nexgile_adk._yaml import Json
from nexgile_adk.expr import Column, Expr, Reference, about_rows
from nexgile_adk.part import Condition, Role, expression_text, written
from nexgile_adk.resources import Connection

__all__ = ["Formula", "Questions", "Row", "RowOfPerson", "Rows", "RowsOfRole", "all_rows", "questions", "rows"]


class Row:
    """One row of the table. A column is an attribute: ``c.row.region``, or ``c.row["in"]`` for a word of Python."""

    __slots__ = ()

    def __getattr__(self, name: str) -> Column:
        if name.startswith("_"):
            raise AttributeError(f'"{name}" is no column that can stand behind a point. Write ["{name}"].')
        return self[name]

    def __getitem__(self, name: str) -> Column:
        return Column(name)


class Rows:
    """In a condition about rows: the row."""

    __slots__ = ()

    @property
    def row(self) -> Row:
        """The row that is looked at: ``c.row.state``."""
        return Row()


class RowOfPerson(Rows):
    """In a condition about the rows of a role: the row, and who asks."""

    __slots__ = ()

    @property
    def person(self) -> Reference:
        """Whoever asks: ``c.person.email`` or ``c.person.id``."""
        return Reference("person")


class Formula(Rows):
    """In the formula of a number: the row, and what can be said about all rows that count.

    ``only`` takes only those rows for which it is true: ``c.count(c.row.shipped_day <= c.row.promised_day)``.
    """

    __slots__ = ()

    def sum(self, value: Expr, only: Expr | None = None) -> Expr:
        """All values added up. Of no row it is 0."""
        return about_rows("sum", value, only)

    def average(self, value: Expr, only: Expr | None = None) -> Expr:
        """The sum divided by the number of rows that have a value."""
        return about_rows("average", value, only)

    def min(self, value: Expr, only: Expr | None = None) -> Expr:
        """The smallest value."""
        return about_rows("min", value, only)

    def max(self, value: Expr, only: Expr | None = None) -> Expr:
        """The largest value."""
        return about_rows("max", value, only)

    def count(self, only: Expr | None = None) -> Expr:
        """How many rows there are, or for how many ``only`` is true."""
        return about_rows("count", only)

    def count_different(self, value: Expr, only: Expr | None = None) -> Expr:
        """How many different values a column has. An empty one does not count."""
        return about_rows("count_different", value, only)


@dataclass(frozen=True, slots=True)
class RowsOfRole:
    value: Mapping[str, Json]


def rows(who: Role, where: Condition[RowOfPerson]) -> RowsOfRole:
    """The rows that a role sees: ``rows(role("sales-de"), lambda c: c.row.region == "DE")``.

    Or the rows of whoever asks: ``rows(role("sales-person"), lambda c: c.row.sales_person == c.person.email)``.
    """
    return RowsOfRole(written(who=who, where=expression_text(where, RowOfPerson())))


def all_rows(who: Role) -> RowsOfRole:
    """This role sees every row: ``all_rows(role("finance-lead"))``."""
    return RowsOfRole(written(who=who, all=True))


@dataclass(frozen=True, slots=True)
class Questions:
    value: Mapping[str, Json]
    connection: Connection | None


def questions(
    connection: Connection | str, rows: Sequence[RowsOfRole], *, also: Sequence[str] | None = None, time_zone: str | None = None
) -> Questions:
    """Agents may answer questions out of the table of an object: ``questions(warehouse, [all_rows(role("finance-lead"))])``.

    A role that is not named in ``rows`` sees no row, and who has several of the roles sees the rows of all of them. ``also`` has other words
    that people use for these rows, and ``time_zone`` says by which clock a day begins for a column that holds a time: UTC without it.
    """
    used = connection if isinstance(connection, Connection) else None
    name = connection.id if isinstance(connection, Connection) else connection
    return Questions(written(connection=name, also=also, rows=[one.value for one in rows], time_zone=time_zone), used)
