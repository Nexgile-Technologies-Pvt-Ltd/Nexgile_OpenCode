"""What a workflow keeps from one run for the next one: a value, or a long list that only answers whether something is in it.

It stands beside the workflow, and the workflow names it in ``kept``. The step ``w.remember`` works with it::

    last_letter = kept("last-letter", holds=data.integer(), keep="400d", description="The number of the last letter that was done.")
    letters_of_customer = kept("letters-of-customer", holds=data.integer(), begin=0, key=lambda c: c.input.customer, keep="365d")
    seen = kept("seen", entries=data.text(max=200), keep="90d")
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from nexgile_adk._yaml import Json
from nexgile_adk.data import Fields, Shape, shape_of
from nexgile_adk.errors import WrongPackage
from nexgile_adk.expr import Reference
from nexgile_adk.part import Condition, Duration, Given, Place, Value, checked_id, duration_text, maybe_expression, place_of_caller, written

__all__ = ["Kept", "kept"]


@dataclass(frozen=True, slots=True, eq=False)
class Kept:
    """What a workflow keeps. ``value`` is what a run has found when it began, for a condition or a text."""

    name: str
    is_list: bool
    written: Mapping[str, Json]
    place: Place

    @property
    def value(self) -> Reference:
        """The value as the run has found it when it began: ``last_letter.value``. What the run changes itself, the step that changes it gives."""
        if self.is_list:
            raise WrongPackage(
                f'"{self.name}" is a long list that keeps only digests, so it has no value. Ask for one entry: w.remember("seen", ..., look=entry).'
            )
        return Reference("kept", self.name)


def kept(
    name: str,
    *,
    holds: Fields | Shape | None = None,
    entries: Shape | None = None,
    begin: Value = None,
    key: Condition[Given] | None = None,
    keep: Duration,
    description: str | None = None,
) -> Kept:
    """Something that a workflow keeps from one run for the next one: ``kept("last-letter", holds=data.integer(), keep="400d")``.

    ``holds`` says what a value is, and ``begin`` what it is before the first run. ``entries`` is for a long list, up to a million texts or
    whole numbers, that only answers whether something is in it. With a ``key`` each one has a value of its own:
    ``key=lambda c: c.input.customer``. So long after its last change it is still kept: ``keep``.
    """
    checked_id(name, "a value that is kept")
    if (holds is None) == (entries is None):
        raise WrongPackage(
            f'What is kept as "{name}" has either `holds` for a value, or `entries` for a long list that only answers whether something is in it.'
        )
    value = written(
        description=description, schema=None if holds is None else shape_of(holds), entries=None if entries is None else shape_of(entries), begin=begin,
        key=maybe_expression(key, Given()), keep=duration_text(keep),
    )  # fmt: skip
    return Kept(name, entries is not None, value, place_of_caller())


def kept_by(workflow: str, kept: Sequence[Kept]) -> dict[str, Json] | None:
    """What one workflow keeps, by its names, as it stands in its file."""
    if not kept:
        return None
    places: dict[str, Place] = {}
    for one in kept:
        if not isinstance(one, Kept):
            raise WrongPackage(f'`kept` of the workflow "{workflow}" is a list of what kept(...) gave: kept=[last_letter].')
        if other := places.get(one.name):
            raise WrongPackage(
                f'The workflow "{workflow}" keeps two values that are called "{one.name}": {other} and {one.place}. Each one has a name of its own.'
            )
        places[one.name] = one.place
    return {one.name: dict(one.written) for one in kept}
