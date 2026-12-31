"""The pieces of a document that a step writes without a template: headings, texts, figures, tables and pictures.

They become a page of HTML, or a document of Word, slides and the like::

    w.write_file(
        "report",
        f"Turnover {w.input.month}",
        blocks=[
            blocks.heading("Turnover of {{month}}"),
            blocks.figures({"Articles that are open": "{{count}}"}),
            blocks.table("days", {"day": "Day", "sales": "Sales"}),
            blocks.picture("chart", "Turnover of {{month}}, day by day"),
        ],
        input={"month": w.input.month, "count": count, "days": w.input.days, "chart": w.input.chart},
    )

Their words have the same places as a template.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

from nexgile_adk._yaml import Json
from nexgile_adk.errors import WrongPackage
from nexgile_adk.part import written

__all__ = ["Block", "Columns", "columns_of", "figures", "heading", "picture", "table", "text"]

Columns = Mapping[str, str | None] | Sequence[str]
"""The fields of an entry in their order: ``{"part": "Part number", "pieces": None}`` with what stands above each, or ``["part", "pieces"]``."""


@dataclass(frozen=True, slots=True)
class Block:
    value: Mapping[str, Json]


def columns_of(columns: Columns, where: str) -> list[Json]:
    if isinstance(columns, str) or not isinstance(columns, Mapping | Sequence):
        raise WrongPackage(
            f'`columns` of {where} are the fields in their order: {{"part": "Part number"}}, or ["part", "pieces"]. This is {columns!r}.'
        )
    headed = columns if isinstance(columns, Mapping) else dict.fromkeys(columns)
    return [written(field=field, heading=heading) for field, heading in headed.items()]


def heading(words: str, *, level: Literal[1, 2, 3, 4] | None = None) -> Block:
    """A heading: ``blocks.heading("Order {{order}}")``. The first block is the title of the document, and every other heading stands at level 2."""
    return Block(written(heading=words, level=level))


def text(markdown: str) -> Block:
    """Paragraphs, lists and links, in Markdown."""
    return Block({"text": markdown})


def figures(figures: Mapping[str, str]) -> Block:
    """A few figures beside each other, each by what it is called: ``blocks.figures({"Price": "{{price}} EUR"})``."""
    if not isinstance(figures, Mapping):
        raise WrongPackage(f'The figures of a block stand by their names: {{"Price": "{{{{price}}}} EUR"}}. This is {figures!r}.')
    return Block({"figures": [{"label": label, "value": value} for label, value in figures.items()]})


def table(name: str, columns: Columns) -> Block:
    """A table with a row for each entry of the list with this ``name`` in ``input``: ``blocks.table("lines", {"part": "Part number"})``."""
    return Block({"table": name, "columns": columns_of(columns, f'the table "{name}"')})


def picture(name: str, alt: str) -> Block:
    """The picture with this ``name`` in ``input``, which is a file of the case. ``alt`` is what it shows, for whoever cannot see it."""
    return Block({"picture": name, "alt": alt})
