"""Scripts: a few lines of Python or JavaScript that a step runs in a sealed box."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import ClassVar, Literal

from nexgile_adk._yaml import Json
from nexgile_adk.data import Fields, Shape, shape_of
from nexgile_adk.errors import WrongPackage
from nexgile_adk.part import Part, Place, checked_id, place_of_caller, text_or_file, written

__all__ = ["Script", "script"]


@dataclass(frozen=True, slots=True, repr=False)
class Script(Part):
    """A script by its name. Its file holds the program alone, and each step that runs it says what goes in and what comes out."""

    # what such a step says
    shapes: Mapping[str, Json] = field(default_factory=dict)

    kind: ClassVar[str] = "script in Python"
    before: ClassVar[str] = "scripts/"
    after: ClassVar[str] = ".py"
    language: ClassVar[Literal["python", "javascript"]] = "python"


class _JavaScript(Script):
    __slots__ = ()
    kind: ClassVar[str] = "script in JavaScript"
    after: ClassVar[str] = ".js"
    language: ClassVar[Literal["python", "javascript"]] = "javascript"


def script_of(id: str, text: str | Path, language: str, place: Place, what: str, shapes: Mapping[str, Json]) -> Script:
    kinds = {"python": Script, "javascript": _JavaScript}
    if language not in kinds:
        raise WrongPackage(f'{what[:1].upper()}{what[1:]} "{id}" is written in "python" or "javascript", and not in {language!r}.')
    return kinds[language](checked_id(id, what), {"text": text_or_file(text, place)}, place, shapes=shapes)


def script(
    id: str,
    text: str | Path,
    *,
    language: Literal["python", "javascript"] = "python",
    input: Fields | Shape,
    output: Fields | Shape,
    seconds: int | None = None,
    memory_mb: int | None = None,
) -> Script:
    """A few lines of Python or JavaScript, which a step runs in a sealed box: without a network and without a secret.

    ::

        days_late = script(
            "days-late", Path("days_late.py"), seconds=2, memory_mb=128,
            input={"due": data.date(), "came": data.date()}, output={"days": data.integer()},
        )

    The ``text`` is the program itself, or ``Path("days_late.py")`` for a file beside the code. It has a function ``run`` that gets the input and
    gives the result. Nothing of it runs when the package is built. Without ``seconds`` and ``memory_mb`` the box ends it after 10 seconds or at
    256 MB. What needs a network or packages of your own is a function of a worker.
    """
    place = place_of_caller()
    limits = written(seconds=seconds, memory_mb=memory_mb)
    shapes = written(language=language, script=id, input=shape_of(input), output=shape_of(output), limits=limits or None)
    return script_of(id, text, language, place, "a script", shapes)
