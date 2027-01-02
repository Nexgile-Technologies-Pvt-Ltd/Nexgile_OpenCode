"""The shape of an input, an output or a business object::

    from nexgile_adk import data

    input={"invoiceId": data.text(max=40), "amount": data.decimal("EUR", minimum="0.01"), "note": data.text(optional=True)}

A field has to be there, unless it is ``optional``. A value cannot be null, unless it is ``nullable``. A field that is not named is refused
in an input and left out of an output. There is no ``float``: it loses digits, so an amount is ``data.decimal``.
"""

from __future__ import annotations

import builtins
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal, TypeAlias

from nexgile_adk._yaml import Json
from nexgile_adk.errors import WrongPackage
from nexgile_adk.part import Amount, maybe_amount
from nexgile_adk.part import written as _given

__all__ = [
    "ColumnRight", "Fields", "Group", "KeptIn", "Shape", "Tax", "bic", "boolean", "choice", "date", "decimal", "email", "field", "file", "gtin", "iban", "integer", "list", "moment", "object", "openapi",
    "routing_number", "sql", "text", "time", "uri", "vat_id",
]  # fmt: skip


@dataclass(frozen=True, slots=True)
class Shape:
    """The shape of one value. The functions of this module make it."""

    value: Mapping[str, Json]
    optional: bool = False


class Group(Shape):
    """The shape of a value with fields. ``data.object`` makes it."""

    __slots__ = ()


Fields: TypeAlias = Mapping[str, Shape] | Group
"""Fields by their name, or ``data.object`` when they have a title or a description of their own."""


def _shape(type: str, optional: bool, title: str | None, description: str | None, nullable: bool | None, **more: builtins.object) -> Shape:
    return Shape(_given(type=type, title=title, description=description, nullable=nullable, **more), optional)


def text(
    *,
    max: int | None = None,
    min: int | None = None,
    optional: bool = False,
    nullable: bool | None = None,
    title: str | None = None,
    description: str | None = None,
) -> Shape:
    """A text. ``max`` and ``min`` count its characters: ``data.text(max=40)``."""
    return _shape("string", optional, title, description, nullable, minLength=min, maxLength=max)


def choice(
    *values: str, optional: bool = False, nullable: bool | None = None, title: str | None = None, description: str | None = None
) -> Shape:
    """One of these texts: ``data.choice("open", "paid")``."""
    return _shape("string", optional, title, description, nullable, enum=values)


def decimal(
    currency: str | None = None,
    *,
    currency_field: str | None = None,
    minimum: Amount | None = None,
    maximum: Amount | None = None,
    sent_as_number: bool = False,
    optional: bool = False,
    nullable: bool | None = None,
    title: str | None = None,
    description: str | None = None,
) -> Shape:
    """An exact number, such as an amount of money: ``data.decimal("EUR", minimum="0.01")``.

    ``currency_field`` names the field beside this one that holds the currency, when it is not always the same. In a table
    of the company it can be a field of another one: ``order.currency``. With ``sent_as_number``, the business system wants and gives a JSON number; inside a run it stays exact.
    """
    return _shape(
        "string", optional, title, description, nullable, format="decimal",
        minimum=maybe_amount(minimum), maximum=maybe_amount(maximum),
        currency=currency, currency_field=currency_field, sent_as="number" if sent_as_number else None,
    )  # fmt: skip


def integer(
    *values: int,
    minimum: int | None = None,
    maximum: int | None = None,
    optional: bool = False,
    nullable: bool | None = None,
    title: str | None = None,
    description: str | None = None,
) -> Shape:
    """A whole number: ``data.integer(minimum=1)``, or one of a few: ``data.integer(1, 2, 3)``."""
    return _shape("integer", optional, title, description, nullable, enum=values or None, minimum=minimum, maximum=maximum)


def boolean(*, optional: bool = False, nullable: bool | None = None, title: str | None = None, description: str | None = None) -> Shape:
    """True or false."""
    return _shape("boolean", optional, title, description, nullable)


def date(*, optional: bool = False, nullable: bool | None = None, title: str | None = None, description: str | None = None) -> Shape:
    """A day, such as 2027-01-31."""
    return _shape("string", optional, title, description, nullable, format="date")


def moment(*, optional: bool = False, nullable: bool | None = None, title: str | None = None, description: str | None = None) -> Shape:
    """A day, a time and its time zone, such as 2027-01-31T14:30:00Z."""
    return _shape("string", optional, title, description, nullable, format="date-time")


def time(*, optional: bool = False, nullable: bool | None = None, title: str | None = None, description: str | None = None) -> Shape:
    """A time of day, such as 14:30."""
    return _shape("string", optional, title, description, nullable, format="time")


def email(
    *,
    max: int | None = None,
    optional: bool = False,
    nullable: bool | None = None,
    title: str | None = None,
    description: str | None = None,
) -> Shape:
    """An address for mail."""
    return _shape("string", optional, title, description, nullable, format="email", maxLength=max)


def uri(
    *,
    max: int | None = None,
    optional: bool = False,
    nullable: bool | None = None,
    title: str | None = None,
    description: str | None = None,
) -> Shape:
    """An address on the web."""
    return _shape("string", optional, title, description, nullable, format="uri", maxLength=max)


def iban(*, optional: bool = False, nullable: bool | None = None, title: str | None = None, description: str | None = None) -> Shape:
    """The number of a bank account with its two check digits.

    One wrong digit is found before an agent's answer is taken, before an action runs, and while somebody types it. Spaces and small letters do
    not matter. That it is the account of the right one, nobody can see in it.
    """
    return _shape("string", optional, title, description, nullable, format="iban")


def bic(*, optional: bool = False, nullable: bool | None = None, title: str | None = None, description: str | None = None) -> Shape:
    """The code of a bank (BIC, also called SWIFT code). It has no check digit, so only its form is looked at."""
    return _shape("string", optional, title, description, nullable, format="bic")


def routing_number(
    *, optional: bool = False, nullable: bool | None = None, title: str | None = None, description: str | None = None
) -> Shape:
    """The routing number of a bank in the USA, with its check digit."""
    return _shape("string", optional, title, description, nullable, format="routing-number")


def vat_id(*, optional: bool = False, nullable: bool | None = None, title: str | None = None, description: str | None = None) -> Shape:
    """A VAT number of the European Union, Great Britain, Switzerland or Norway, each checked by the rule of its country."""
    return _shape("string", optional, title, description, nullable, format="vat-id")


def gtin(*, optional: bool = False, nullable: bool | None = None, title: str | None = None, description: str | None = None) -> Shape:
    """The number under a bar code (GTIN, EAN or UPC), with its check digit."""
    return _shape("string", optional, title, description, nullable, format="gtin")


def sql(
    database: Literal["postgres", "sqlserver", "mysql", "mariadb", "oracle"],
    *,
    max: int | None = None,
    optional: bool = False,
    nullable: bool | None = None,
    title: str | None = None,
    description: str | None = None,
) -> Shape:
    """SQL for one kind of database: ``data.sql("postgres", max=4000)``.

    An agent whose answer the database could not read hears what is wrong with it, and answers again. Nothing runs the SQL, and whether its
    tables exist nobody looks up.
    """
    return _shape("string", optional, title, description, nullable, format="sql", database=database, maxLength=max)


def openapi(
    *,
    max: int | None = None,
    optional: bool = False,
    nullable: bool | None = None,
    title: str | None = None,
    description: str | None = None,
) -> Shape:
    """An OpenAPI document (3.0, 3.1 or 3.2) as YAML or JSON. An agent whose document is wrong hears where, and answers again."""
    return _shape("string", optional, title, description, nullable, format="openapi", maxLength=max)


def file(
    *,
    types: Sequence[str] | None = None,
    max_bytes: int | None = None,
    reading: Literal["text", "everything", "itself"] | None = None,
    optional: bool = False,
    nullable: bool | None = None,
    title: str | None = None,
    description: str | None = None,
) -> Shape:
    """A file of the case: one with which a run begins, or one that a person gave as an answer.

    ``types`` are media types such as ``application/pdf`` and ``image/*``, and ``max_bytes`` is the size of the largest one.
    ``reading`` says how much is read on pages that are pictures: their words (``text``), also handwriting, tables, formulas, charts, stamps
    and signatures (``everything``), or those only where the words are not sure (``itself``). Without it, the area says so.
    """
    return _shape("string", optional, title, description, nullable, format="file", max_bytes=max_bytes, types=types, reading=reading)


def from_person(
    of: Literal["email", "name", "id"],
    *,
    max: int | None = None,
    optional: bool = False,
    title: str | None = None,
    description: str | None = None,
) -> Shape:
    """Only in the input of an action: the person for whom the run works, such as ``data.from_person("email", title="For")``.

    The Runtime writes the field from its own list of people. The model does not see it, no step gives it, and nothing that anybody writes can
    change it. A run that works for nobody cannot do the action, unless the field is ``optional``.
    """
    return _shape("string", optional, title, description, None, from_person=of, maxLength=max)


def list(
    of: Shape,
    *,
    min: int | None = None,
    max: int | None = None,
    optional: bool = False,
    nullable: bool | None = None,
    title: str | None = None,
    description: str | None = None,
) -> Shape:
    """A list of values of one shape: ``data.list(data.text(), max=10)``. ``max`` and ``min`` count its items."""
    return _shape("array", optional, title, description, nullable, items=_value_of(of), minItems=min, maxItems=max)


def object(
    of: Mapping[str, Shape],
    *,
    optional: bool = False,
    nullable: bool | None = None,
    title: str | None = None,
    description: str | None = None,
) -> Group:
    """Fields inside a field: ``data.object({"street": data.text(), "city": data.text()})``."""
    required = [name for name, shape in of.items() if not _checked(shape).optional]
    group = _shape(
        "object",
        optional,
        title,
        description,
        nullable,
        properties={name: dict(shape.value) for name, shape in of.items()},
        required=required or None,
    )
    return Group(group.value, group.optional)


ColumnRight: TypeAlias = Literal["show", "group", "add_up", "join"]
Tax: TypeAlias = Literal["included", "excluded", "alone"]
KeptIn: TypeAlias = Literal[
    "minor_units",
    "millionths",
    "ten_thousandths",
    "thousandths",
    "hundredths",
    "hundreds",
    "thousands",
    "ten_thousands",
    "hundred_thousands",
    "millions",
    "ten_millions",
    "hundred_millions",
    "billions",
]
"""What agents may do with a column in an answer: show its values, group by it, add its amounts up, join two tables by it."""


def field(
    shape: Shape,
    *,
    column: str | None = None,
    personal: bool | None = None,
    ignore_changes: bool | None = None,
    also: Sequence[str] | None = None,
    agents_may: Literal["never"] | Sequence[ColumnRight] | None = None,
    examples: Sequence[str] | Sequence[int] | None = None,
    value_words: Mapping[str, Sequence[str] | Sequence[int]] | None = None,
    written: Literal["yyyymmdd", "yyyy-mm-dd"] | None = None,
    tax: Tax | None = None,
    kept_in: KeptIn | None = None,
    rate: tuple[str, str] | None = None,
    unit: str | None = None,
    unit_field: str | None = None,
) -> Shape:
    """A field of a business object, with what its source says about it: ``data.field(data.text(), column="KUNNR", personal=True)``.

    ``personal``: it says something about a person. ``ignore_changes``: it changes all the time and decides nothing.
    ``written``: for a day that the source does not keep as one, how it stands there: ``"yyyymmdd"`` for 20261104, as a text or as a whole number,
    ``"yyyy-mm-dd"`` for a text such as 2026-11-04. What is no day there is empty.
    ``tax``: for an amount, whether the tax is in it: ``"included"`` for what somebody pays, ``"excluded"`` for the price without it, ``"alone"`` for
    the tax itself. Both kinds are then never added up or compared as if they were the same.
    ``kept_in``: in what the source keeps a number that it does not keep in full: ``"hundredths"`` for whole cents, so that 4711 is 47.11,
    ``"thousands"`` for 12 that means 12,000, ``"minor_units"`` for the smallest coin of the currency of each row. Every question then has it in full.
    ``rate``: for the exchange rate that stands in each row, from which currency into which one: ``("currency", "EUR")`` says that one unit of the
    currency in the field ``currency`` is worth so many euros, so an amount times it is one in euros. Is it the other way round,
    ``("EUR", "currency")``, an amount is divided by it. Invoices in several currencies can then be added up.
    ``unit``: in what a number is counted, when it is the same in every row: ``"kg"``. ``unit_field``: the field with the unit of each row, when they
    have several. Two units are then never added up or compared: a sum takes one of them, or has one line for each.

    For questions in plain language: ``agents_may`` says what agents may do with it, such as ``["show", "group"]``. ``"never"``, and nothing at
    all, keeps it out of every question. ``also`` has other words that people use for it, ``examples`` a few values that it can have, and
    ``value_words`` words for its values: ``{"DACH": ["DE", "AT", "CH"]}``.
    """
    words = None if value_words is None else [{"word": word, "values": values} for word, values in value_words.items()]
    if isinstance(agents_may, str) and agents_may != "never":
        raise WrongPackage(f'agents_may is "never", or a list such as ["show", "group"]. Here it is {agents_may!r}.')
    return Shape(
        {
            **shape.value,
            **_given(
                column=column,
                personal=personal,
                ignore_changes=ignore_changes,
                also=also,
                agents_may=agents_may,
                examples=examples,
                value_words=words,
                written=written,
                tax=tax,
                kept_in=kept_in,
                rate=None if rate is None else _given(from_=rate[0], to=rate[1]),
                unit=unit,
                unit_field=unit_field,
            ),
        },
        shape.optional,
    )


def _checked(shape: Shape) -> Shape:
    if not isinstance(shape, Shape):
        raise WrongPackage(f"{shape!r} is no shape. Write data.text(), data.decimal(), data.list(...) or another one of nexgile_adk.data.")
    return shape


def _value_of(shape: Shape) -> dict[str, Json]:
    return dict(_checked(shape).value)


def shape_of(value: Fields | Shape) -> dict[str, Json]:
    """The shape as it stands in a file. Fields make an object."""
    return _value_of(value if isinstance(value, Shape) else object(value))


def maybe_shape(value: Fields | None) -> dict[str, Json] | None:
    return None if value is None else shape_of(value)


def object_fields(value: Mapping[str, Shape]) -> dict[str, Json]:
    """The fields of a business object, by their name."""
    return {name: _value_of(shape) for name, shape in value.items()}
