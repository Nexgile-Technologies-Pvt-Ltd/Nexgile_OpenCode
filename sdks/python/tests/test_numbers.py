"""A number over a thing: a field of another table has the name of this table in front."""

from __future__ import annotations

import pickle

import pytest

from nexgile_adk import business_object, connection, data, number, role, source, things
from nexgile_adk.errors import WrongPackage

OWNER = role("sales-head")
ERP = source("database", "erp")
SINCE = "2027-01-01"
line = business_object(
    "order-line",
    table="lines",
    key=["id"],
    fields={"id": data.text(), "pieces": data.integer(), "cost": data.decimal()},
    source=ERP,
    owner=OWNER,
    valid_from=SINCE,
)
sale = business_object(
    "sale", table="sales", key=["no"], fields={"no": data.text(), "sold_on": data.date()}, source=ERP, owner=OWNER, valid_from=SINCE
)
order = things.thing("order", in_={"erp": things.part(sale, "no")}, leading="erp", source=ERP, owner=OWNER, valid_from=SINCE)


def test_a_field_of_another_table() -> None:
    cost = number(
        "cost",
        thing=order,
        formula=lambda c: c.sum(c.row_of(line).pieces * c.row_of(line).cost),
        where=lambda c: c.row_of(order).no != "9",
        source=ERP,
        owner=OWNER,
        valid_from=SINCE,
    )
    assert cost.value["formula"] == "sum(order_line.pieces * order_line.cost)"
    assert cost.value["where"] == 'order.no != "9"'
    assert line in cost.uses and order in cost.uses


def test_what_is_no_table() -> None:
    with pytest.raises(WrongPackage, match="takes an object or a thing of the map"):
        number(
            "cost",
            thing=order,
            formula=lambda c: c.sum(c.row_of(connection("erp", "sql", access="itself")).cost),
            source=ERP,
            owner=OWNER,
            valid_from=SINCE,
        )


def test_a_column_of_another_table_can_be_kept() -> None:
    from nexgile_adk.asking import RowsAcross

    column = RowsAcross().row_of(line).pieces
    assert str(pickle.loads(pickle.dumps(column))) == str(column)
