"""What a package needs around its agents: connections, models, policies, skills and documents."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import ClassVar, Literal

from nexgile_adk.part import Part, Used, checked_id, place_of_caller, text_or_file, written

__all__ = ["Connection", "Document", "Model", "Policy", "Skill", "connection", "document", "model", "policy", "skill"]


class Connection(Part):
    __slots__ = ()
    kind: ClassVar[str] = "connection"


def connection(
    id: str,
    kind: Literal["http", "mcp", "a2a", "sql", "sharepoint", "servicenow", "worker", "documents", "app", "knowledge"],
    *,
    access: Literal["person", "itself"],
    app: str | None = None,
    base: str | None = None,
    test_documents: Sequence[Document | str] | None = None,
    title: str | None = None,
    description: str | None = None,
) -> Connection:
    """A business system by its name: ``connection("ledgerly", "http", access="itself")``.

    ``access`` says with whose rights it is used: those of the ``person`` for whom the agent works, or those of an account of the agent
    ``itself``. The kind ``documents`` stands for those of this package. The kind ``app`` is a system of the catalogue of ready connections, and
    ``app`` says which one: ``connection("to-do", "app", app="todoist", access="itself")``. The kind ``knowledge`` is a knowledge base of the area, which many
    agents share: ``connection("rules", "knowledge", base="refund-rules", access="itself")``. ``test_documents`` are documents of this package
    that stand in for it when somebody tries a draft, and in tests. Where another system is, and with which account it is called, stands in the
    settings of the area.
    """
    used = Used()
    documents = None if test_documents is None else [used.id(one) for one in test_documents]
    value = written(kind=kind, app=app, base=base, test_documents=documents, title=title, description=description, access=access)
    return Connection(checked_id(id, "a connection"), value, place_of_caller(), tuple(used.parts))


class Model(Part):
    __slots__ = ()
    kind: ClassVar[str] = "model"


def model(id: str, *, description: str | None = None, tested_with: str | None = None, reserve: Model | str | None = None) -> Model:
    """A model by the role it has here: ``model("main", reserve=small)``.

    The settings of the area decide which one is used. ``tested_with`` is the exact name of the one with which the package was tested, and
    ``reserve`` is used when this one cannot be reached.
    """
    used = Used()
    value = written(description=description, tested_with=tested_with, reserve=used.id(reserve))
    return Model(checked_id(id, "a model"), value, place_of_caller(), tuple(used.parts))


class Policy(Part):
    __slots__ = ()
    kind: ClassVar[str] = "policy"
    before: ClassVar[str] = "policies/"
    after: ClassVar[str] = ".cedar"


def policy(id: str, text: str | Path) -> Policy:
    """Who may do what, in the language Cedar: the text itself, or ``Path("refund.cedar")`` for a file beside the code."""
    place = place_of_caller()
    return Policy(checked_id(id, "a policy"), {"text": text_or_file(text, place)}, place)


class Skill(Part):
    __slots__ = ()
    kind: ClassVar[str] = "skill"
    before: ClassVar[str] = "skills/"
    after: ClassVar[str] = "/SKILL.md"


def skill(name: str, description: str, body: str | Path) -> Skill:
    """Know-how that an agent reads when it needs it. The model decides by the ``description`` whether to read the ``body``.

    The ``body`` is Markdown: the text itself, or ``Path("letters.md")`` for a file beside the code.
    """
    place = place_of_caller()
    return Skill(checked_id(name, "a skill"), written(name=name, description=description, body=text_or_file(body, place)), place)


class Document(Part):
    __slots__ = ()
    kind: ClassVar[str] = "document"
    before: ClassVar[str] = "documents/"
    after: ClassVar[str] = ".md"


def document(
    id: str,
    title: str,
    body: str | Path,
    *,
    source: str | None = None,
    date: str | None = None,
    fields: Mapping[str, str | int | float | bool | Sequence[str | int | float | bool]] | None = None,
) -> Document:
    """A text that agents search: ``document("returns", "Returns of the shop", Path("returns.md"), source="returns.pdf")``.

    A read with ``search`` and a connection of the kind ``documents`` finds it. Nothing names a document, so it stands in the package itself.
    The ``body`` is Markdown, ``source`` says where it comes from, and ``date`` from which day the text is. ``fields`` is what is known about
    it beside its text, such as ``{"country": ["DE", "AT"]}``: for a read with ``where`` whose knowledge base it stands in for.
    """
    place = place_of_caller()
    value = written(id=id, title=title, source=source, date=date, fields=fields, body=text_or_file(body, place))
    return Document(checked_id(id, "a document"), value, place)
