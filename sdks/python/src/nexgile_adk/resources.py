"""What a package needs around its agents: connections, models, policies, skills, documents and templates."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from typing import ClassVar, Literal

from nexgile_adk.errors import WrongPackage
from nexgile_adk.part import Part, Place, Used, checked_id, place_of_caller, text_or_file, written

__all__ = [
    "Connection", "Document", "Model", "Policy", "Skill", "TableFile", "Template", "connection", "document", "model", "policy", "skill", "skill_folder", "table_file", "template",
]  # fmt: skip


class Connection(Part):
    __slots__ = ()
    kind: ClassVar[str] = "connection"


def connection(
    id: str,
    kind: Literal[
        "http", "mcp", "a2a", "sql", "sharepoint", "servicenow", "worker", "documents", "app", "knowledge", "web", "sftp", "tables", "git"
    ],
    *,
    access: Literal["person", "itself"],
    app: str | None = None,
    base: str | None = None,
    bases: Sequence[str] | None = None,
    label: str | None = None,
    test_documents: Sequence[Document | str] | None = None,
    sites: Sequence[str] | None = None,
    title: str | None = None,
    description: str | None = None,
) -> Connection:
    """A business system by its name: ``connection("ledgerly", "http", access="itself")``.

    ``access`` says with whose rights it is used: those of the ``person`` for whom the agent works, or those of an account of the agent
    ``itself``. The kind ``documents`` stands for those of this package, and ``tables`` for the tables that came as files with it. The kind ``app`` is a system of the catalogue of ready connections, and
    ``app`` says which one: ``connection("to-do", "app", app="todoist", access="itself")``. The kind ``knowledge`` is a knowledge base of the area, which many
    agents share: ``connection("rules", "knowledge", base="refund-rules", access="itself")``. In place of ``base``,
    ``bases=["travel", "it-help"]`` names several that are searched as one, and ``label="service"`` all that carry this label. ``test_documents`` are
    documents of this package that stand in for it when somebody tries a draft, and in tests. The kind ``web`` are the sites that the area allows, and ``sites`` names fewer of
    them: ``connection("the-web", "web", sites=["customs.example.com"], access="itself")``. The kind ``git`` is a server of Git repositories. Where another system is, and with which account it is called, stands in the
    settings of the area.
    """
    used = Used()
    documents = None if test_documents is None else [used.id(one) for one in test_documents]
    value = written(
        kind=kind,
        app=app,
        base=base,
        bases=None if bases is None else list(bases),
        label=label,
        test_documents=documents,
        sites=None if sites is None else list(sites),
        title=title,
        description=description,
        access=access,
    )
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


def skill(
    name: str,
    description: str,
    body: str | Path,
    *,
    files: Mapping[str, str | bytes | Path] | None = None,
    license: str | None = None,
    compatibility: str | None = None,
    metadata: Mapping[str, str] | None = None,
    allowed_tools: str | None = None,
) -> Skill:
    """Know-how that an agent reads when it needs it. The model decides by the ``description`` whether to read the ``body``.

    The ``body`` is Markdown: the text itself, or ``Path("letters.md")`` for a file beside the code. ``files`` are those that belong to it, by
    their path in the folder of the skill, and the ``body`` names them::

        skill("claim-letters", "How we answer a claim.", "# Claims\n\nThe tone stands in references/tone.md.",
              files={"references/tone.md": "# Our tone\n", "assets/paper.png": Path("paper.png")})

    Such a file comes in to the last byte. The rest is for people: under which ``license`` it may be used, what it needs (``compatibility``),
    what its author keeps beside it (``metadata``), and what other programs may let a model use without a question (``allowed_tools``). It gives
    no right here.
    """
    place = place_of_caller()
    value = written(name=name, description=description, license=license, compatibility=compatibility, metadata=metadata)
    # a name with a hyphen, as the open form of skills has it
    value |= written(**{"allowed-tools": allowed_tools}, body=text_or_file(body, place))
    beside = {path: _bytes_of(path, content, place) for path, content in (files or {}).items()}
    return Skill(checked_id(name, "a skill"), value, place, files=beside)


def skill_folder(folder: str | Path) -> Skill:
    """The same from a folder beside the code, as others publish skills: ``skill_folder("skills/claim-letters")``.

    The skill has the name of its folder. Its ``SKILL.md`` and all its files come in to the last byte. What a system keeps there for itself and
    links stay out.
    """
    place = place_of_caller()
    root = Path(place.file).parent / folder
    if not (root / SKILL_TEXT).is_file():
        raise WrongPackage(f"{root} is no skill: there is no {SKILL_TEXT} in it.")
    found: dict[str, bytes] = {}
    for path in sorted(root.rglob("*")):
        inside = path.relative_to(root)
        if not is_of_a_system(inside.parts) and not _goes_through_link(root, inside) and path.is_file():
            found[inside.as_posix()] = path.read_bytes()
    return Skill(checked_id(root.resolve().name, "a skill"), {}, place, files=found)


SKILL_TEXT = "SKILL.md"
_OF_A_SYSTEM = {"__macosx", "__pycache__", "node_modules", "thumbs.db", "ehthumbs.db", "desktop.ini", "$recycle.bin"}


def is_of_a_system(names: Iterable[str]) -> bool:
    """Whether a system or a program has put this file there for itself: ``.DS_Store``, ``__pycache__/a.pyc``."""
    return any(name.startswith(".") or name.lower() in _OF_A_SYSTEM for name in names)


def _goes_through_link(root: Path, inside: Path) -> bool:
    return any((root / part).is_symlink() for part in (inside, *inside.parents))


def _bytes_of(path: str, content: str | bytes | Path, place: Place) -> bytes:
    # the check of the package says all else about a name. This one is about where a file would be written
    names = path.split("/") if isinstance(path, str) else []
    if not names or "\\" in path or ":" in path or any(name in ("", ".", "..") for name in names):
        raise WrongPackage(
            f'{path!r} cannot be a file of a skill. Write its path in the folder of the skill, such as "references/tone.md".'
        )
    if path.lower() == SKILL_TEXT.lower():
        raise WrongPackage(f"The text of a skill is its body, and no file {path}.")
    if isinstance(content, Path):
        return (Path(place.file).parent / content).read_bytes()
    return content if isinstance(content, bytes) else text_or_file(content, place).encode()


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
    class_: str | None = None,
    fields: Mapping[str, str | int | float | bool | Sequence[str | int | float | bool]] | None = None,
) -> Document:
    """A text that agents search: ``document("returns", "Returns of the shop", Path("returns.md"), source="returns.pdf")``.

    A read with ``search`` and a connection of the kind ``documents`` finds it. Nothing names a document, so it stands in the package itself.
    The ``body`` is Markdown, ``source`` says where it comes from, and ``date`` from which day the text is. ``fields`` is what is known about
    it beside its text, such as ``{"country": ["DE", "AT"]}``: for a read with ``where`` whose knowledge base it stands in for. ``class_`` is
    the class of its information, such as ``"protected"``, for the rules of the organisation. A marking in its text counts too: the higher one holds.
    """
    place = place_of_caller()
    value = written(id=id, title=title, source=source, date=date, **{"class": class_}, fields=fields, body=text_or_file(body, place))
    return Document(checked_id(id, "a document"), value, place)


class TableFile(Part):
    __slots__ = ()
    kind: ClassVar[str] = "table"
    before: ClassVar[str] = "tables/"
    after: ClassVar[str] = ".csv"


def table_file(id: str, rows: str | Path) -> TableFile:
    """The rows of a table that agents may ask, out of a file: ``table_file("targets-2026", Path("targets.csv"))``.

    The first line has the names of the columns, a comma stands between two values, a number has a point, and a day is written 2026-03-14. The
    ``rows`` are the text itself, or a file beside the code. A business object names it as its ``table``, and says in ``questions`` that its
    connection is one of the kind ``tables``. A table with more than 1 MB goes on in ``table_file("sales.2", ...)``, with the same first line,
    which stands in the package itself.
    """
    place = place_of_caller()
    name, point, part = id.partition(".") if isinstance(id, str) else (id, "", "")
    checked_id(name, "a table")
    if point and (part not in {str(number) for number in range(2, 100)}):
        raise WrongPackage(
            f'{id!r} cannot be a table. The files behind the first one have a number: "{name}.2", "{name}.3" and so on, up to 99.'
        )
    return TableFile(id, {"text": text_or_file(rows, place)}, place)


class Template(Part):
    __slots__ = ()
    kind: ClassVar[str] = "template"
    before: ClassVar[str] = "templates/"


# what the ending of its name can be
_ENDINGS = (".docx", ".xlsx", ".pptx", ".html", ".xml")


def template(name: str, file: bytes | Path) -> Template:
    """A file of Word, Excel, PowerPoint, HTML or XML with places such as ``{{order}}`` in it: ``template("claim.docx", Path("claim.docx"))``.

    A step ``w.write_file`` fills the places. The ``name`` has the ending of the file, and the ``file`` is one beside the code, or its bytes. It
    comes in to the last byte.
    """
    place = place_of_caller()
    ending = next((one for one in _ENDINGS if isinstance(name, str) and name.endswith(one)), None)
    if ending is None:
        raise WrongPackage(
            f'{name!r} cannot be a template. Its name ends with ".docx", ".xlsx", ".pptx", ".html" or ".xml", as its file does: "claim.docx".'
        )
    checked_id(name.removesuffix(ending), "a template")
    if not isinstance(file, bytes | Path):
        raise WrongPackage(f'The template "{name}" is a file: Path("{name}") for one beside the code, or its bytes. This is {file!r}.')
    content = file if isinstance(file, bytes) else (Path(place.file).parent / file).read_bytes()
    return Template(name, {}, place, files={"": content})
