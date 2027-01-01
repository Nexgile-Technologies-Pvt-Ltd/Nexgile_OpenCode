"""The text of a file of the package: exactly the one that the TypeScript side writes for the same value.

It follows packages/agent-spec/src/files (`fresh.ts` and `scalar.ts`), sign by sign, because the digest of a package is made from its bytes.
A test compares both. The names of a group stay in the order in which they are given: the words of the kit give them in the order of the
schema.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from typing import TypeAlias

from nexgile_adk._strange import has_strange, without_strange

Json: TypeAlias = "bool | int | float | str | Sequence[Json] | Mapping[str, Json] | None"

_WIDTH = 100
# without re.ASCII, Python takes "yeſ" for "yes" and a digit of another script for a digit
_OTHER_WORDS = re.compile(r"(?:null|~|true|false|yes|no|on|off|y|n)", re.IGNORECASE | re.ASCII)
_NUMBER = re.compile(r"(?:0o[0-7]+|0x[\da-f]+|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|[-+]?\.(?:inf|nan))", re.IGNORECASE | re.ASCII)
_NOT_FIRST = re.compile(r"""[-?:,\[\]{}#&*!|>'"%@`=<]""")
_INDEX = re.compile(r"(?:0|[1-9][0-9]{0,9})")


def _is_plain(text: str, in_flow: bool) -> bool:
    if text == "" or text != text.strip() or "\n" in text or "\t" in text or has_strange(text):
        return False
    if _NOT_FIRST.match(text) or re.search(r":(?:\s|\Z)|\s#", text) or text.startswith("..."):
        return False
    if in_flow and re.search(r"[,\[\]{}]", text):
        return False
    return not _OTHER_WORDS.fullmatch(text) and not _NUMBER.fullmatch(text)


def _in_quotes(text: str) -> str:
    return f'"{without_strange(text, _escaped, _in_json)}"'


def _in_json(text: str) -> str:
    return json.dumps(text, ensure_ascii=False)[1:-1]


def _escaped(sign: str) -> str:
    code = ord(sign)
    # half of a character stays as it is, and then package.py says that it cannot be saved
    return _in_json(sign) if code < 0x20 or 0xD800 <= code <= 0xDFFF else f"\\u{code:04x}" if code <= 0xFFFF else f"\\U{code:08x}"


def _on_one_line(value: Json, in_flow: bool) -> str:
    if value is None or isinstance(value, bool):
        return json.dumps(value)
    if isinstance(value, str):
        return value if _is_plain(value, in_flow) else _in_quotes(value)
    return str(value)


def _fits_in_lines(value: Json) -> bool:
    return isinstance(value, str) and "\n" in value and value.strip() != "" and not has_strange(value)


def _in_lines(text: str, column: int) -> str:
    """The text below ``|``, with every line as it is."""
    lines = text.removesuffix("\n").split("\n")
    first = next((line for line in lines if line), "")
    # a text that begins with a space needs to say where its lines begin
    says = "2" if first[:1].isspace() else ""
    end = "+" if text.endswith("\n\n") else "" if text.endswith("\n") else "-"
    return "\n".join([f"|{says}{end}", *(" " * (column + 2) + line if line else "" for line in lines)])


def _is_simple(value: Json) -> bool:
    return value is None or isinstance(value, str | int | float)


def _fields(value: Mapping[str, Json]) -> list[tuple[str, Json]]:
    """The fields in their order. JavaScript puts names that are whole numbers first, so both languages do."""
    numbers = [name for name in value if _INDEX.fullmatch(name) and int(name) < 2**32 - 1]
    names = [*sorted(numbers, key=int), *(name for name in value if name not in numbers)] if numbers else value
    return [(name, value[name]) for name in names]


def _in_flow(value: Json) -> str:
    if isinstance(value, Mapping):
        inner = ", ".join(f"{_on_one_line(name, True)}: {_in_flow(item)}" for name, item in _fields(value))
        return f"{{ {inner} }}" if inner else "{}"
    if _is_simple(value):
        return _on_one_line(value, True)
    assert isinstance(value, Sequence)
    return f"[{', '.join(_in_flow(item) for item in value)}]"


def _width(text: str) -> int:
    """As JavaScript counts: an emoji is two."""
    return len(text) + sum(sign > "\uffff" for sign in text)


def _on_name_line(value: Json, column: int) -> str | None:
    """Behind the name on the same line: a single value, an empty group, or a short one of single values."""
    if _fits_in_lines(value):
        return None
    if _is_simple(value):
        return _on_one_line(value, False)
    assert isinstance(value, Mapping | Sequence)
    inner: list[Json] = list(value.values()) if isinstance(value, Mapping) else list(value)
    if any(not _is_simple(item) or (isinstance(item, str) and "\n" in item) for item in inner):
        return None
    # between brackets a reference needs quotes, and on lines of their own references are easier to read
    if isinstance(value, Mapping) and any(
        isinstance(item, str) and _on_one_line(item, True) != _on_one_line(item, False) for item in inner
    ):
        return None
    text = _in_flow(value)
    return text if not inner or _width(text) + column <= _WIDTH else None


def _field(name: str, value: Json, column: int) -> str:
    start = f"{_on_one_line(name, False)}:"
    line = _on_name_line(value, column + _width(start) + 1)
    if line is not None:
        return f"{start} {line}"
    if isinstance(value, str):
        return f"{start} {_in_lines(value, column)}"
    return f"{start}\n{' ' * (column + 2)}{block(value, column + 2)}"


def _item(value: Json, column: int) -> str:
    if isinstance(value, str) and _fits_in_lines(value):
        return f"- {_in_lines(value, column)}"
    if _is_simple(value) or not value:
        return f"- {_on_one_line(value, False) if _is_simple(value) else _in_flow(value)}"
    line = _on_name_line(value, column + 2)
    # a step and a row have many fields, a source or a condition few: those stand on one line
    if line is not None and (not isinstance(value, Mapping) or len(value) <= 3):
        return f"- {line}"
    return f"- {block(value, column + 2)}"


def block(value: Json, column: int = 0) -> str:
    """A group or a list, with each field or item on a line of its own. The first line has no spaces before it."""
    assert isinstance(value, Mapping | Sequence)
    lines = (
        [_field(name, item, column) for name, item in _fields(value)]
        if isinstance(value, Mapping)
        else [_item(item, column) for item in value]
    )
    return f"\n{' ' * column}".join(lines)
