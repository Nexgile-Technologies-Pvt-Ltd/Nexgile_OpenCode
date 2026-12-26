"""Which signs of a text nobody sees and nobody has a reason to write there, as packages/agent-spec/src/signs/index.ts says it.

A joiner in a word of Persian or in the picture of a family belongs to the text. The same sign in an English word does not.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator

from nexgile_adk._signs import FROM_RIGHT, HAN, JOINED, MARK, MONGOLIAN, OF_A_WORD, PICTURE, UNSEEN, WITHOUT_SPACES, Signs

_TAGS = [
    [0xE0067, 0xE0062, *rest, 0xE007F] for rest in ([0xE0065, 0xE006E, 0xE0067], [0xE0073, 0xE0063, 0xE0074], [0xE0077, 0xE006C, 0xE0073])
]
_FLAGS = tuple("\U0001f3f4" + "".join(map(chr, tags)) for tags in _TAGS)
"""England, Scotland and Wales, the only flags that are written with tags."""
_TONES = Signs([(0x1F3FB, 0x1F3FF)])
_FORMS = Signs([(0xFE00, 0xFE02), (0xE0100, 0xE01EF)])
_DIRECTION = "\u200e\u200f\u061c"
_ENDS_OF_LINE = "\n\r\u2028\u2029"


def _after(text: str, at: int, signs: Signs) -> bool:
    """Whether a sign of the set stands before this place, with nothing but marks in between."""
    while at > 0:
        at -= 1
        if text[at] in signs:
            return True
        if text[at] not in MARK:
            return False
    return False


def _before(text: str, at: int, signs: Signs) -> bool:
    return at + 1 < len(text) and text[at + 1] in signs


def _end_of_picture(text: str, at: int) -> int:
    """Where one picture ends that begins here: with its tone of skin, and as a coloured one or a plain one. The same place without one."""
    if not (at < len(text) and text[at] in PICTURE):
        return at
    at += 1
    at += at < len(text) and text[at] in _TONES
    return at + (at < len(text) and text[at] in "\ufe0e\ufe0f")


def _end_of_what_belongs(text: str, at: int) -> int:
    """Where that ends to which signs without a picture belong, and that begins here. The same place when nothing begins."""
    for flag in _FLAGS:
        if text.startswith(flag, at):
            return at + len(flag)
    end = _end_of_picture(text, at)
    if end > at:
        while text.startswith("\u200d", end) and (after := _end_of_picture(text, end + 1)) > end + 1:
            end = after
        return end
    if text[at] in "0123456789#*" and text.startswith("\ufe0f\u20e3", at + 1):
        return at + 3
    if text[at] in "\u200c\u200d" and _after(text, at, JOINED) and _before(text, at, JOINED):
        return at + 1
    if text[at] in "\u180b\u180c\u180d\u180f" and at > 0 and text[at - 1] in MONGOLIAN:
        return at + 1
    return at


def _is_direction_in_place(text: str, at: int) -> bool:
    """A mark of direction, in a line that has a letter which is written from right to left, and not within a word of another alphabet."""
    if at > 0 and text[at - 1] in OF_A_WORD and _before(text, at, OF_A_WORD):
        return False
    start = max(text.rfind(end, 0, at) for end in _ENDS_OF_LINE) + 1
    ends = [end for sign in _ENDS_OF_LINE if (end := text.find(sign, at)) != -1]
    return any(sign in FROM_RIGHT for sign in text[start : min(ends, default=len(text))])


def _is_in_place(text: str, at: int) -> bool:
    sign = text[at]
    if sign == "\u200b":
        return _after(text, at, WITHOUT_SPACES) and _before(text, at, WITHOUT_SPACES)
    if sign in _DIRECTION:
        return _is_direction_in_place(text, at)
    return sign in _FORMS and at > 0 and text[at - 1] in HAN


def _strange(text: str) -> Iterator[int]:
    # most texts have none, and few different signs
    if not any(sign in UNSEEN and sign not in "\n\t" for sign in set(text)):
        return
    at = 0
    while at < len(text):
        end = _end_of_what_belongs(text, at)
        if end > at:
            at = end
            continue
        if text[at] in UNSEEN and text[at] not in "\n\t" and not _is_in_place(text, at):
            yield at
        at += 1


def has_strange(text: str) -> bool:
    return next(_strange(text), None) is not None


def without_strange(text: str, write: Callable[[str], str], keep: Callable[[str], str]) -> str:
    """The text with what ``write`` gives for each of them, and ``keep`` for what stands between."""
    parts: list[str] = []
    start = 0
    for at in _strange(text):
        parts += [keep(text[start:at]), write(text[at])]
        start = at + 1
    return "".join([*parts, keep(text[start:])])
