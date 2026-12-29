"""The package as a whole, and its files."""

from __future__ import annotations

import hashlib
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from os import PathLike
from pathlib import Path

from nexgile_adk import _yaml
from nexgile_adk._yaml import Json
from nexgile_adk.checking import Finding, check_files
from nexgile_adk.content import ContentRules
from nexgile_adk.errors import WrongPackage
from nexgile_adk.part import Owner, Part, Place, checked_id, place_of_caller, title_from, written
from nexgile_adk.resources import SKILL_TEXT, Connection, Document, Model, Policy, Skill, TableFile, Template, is_of_a_system
from nexgile_adk.scripts import Script

__all__ = ["AgentPackage", "Built", "agent_package", "build"]

FORMAT = "nexgile.agents/v1"
HEAD = "agent-package.yaml"
_KINDS = ("agents/", "workflows/", "ontology/objects/", "ontology/links/", "ontology/numbers/", "ontology/examples/", "ontology/reads/", "ontology/rules/", "ontology/actions/", "policies/", "skills/", "templates/", "documents/", "tables/", "facts/", "tests/", "judges/", "personas/", "wishes/", "scripts/")  # fmt: skip
# those that are no YAML
_FILES = {"skills/": "*/**/*", "templates/": "*.*", "policies/": "*.cedar", "documents/": "*.md", "tables/": "*.csv", "scripts/": "*.*"}


@dataclass(frozen=True, slots=True)
class AgentPackage:
    """The head of a package, and the parts that are named in it."""

    head: Mapping[str, Json]
    parts: tuple[Part, ...]
    place: Place


def agent_package(
    name: str,
    *,
    version: str,
    title: str | None = None,
    description: str,
    owner: Owner,
    parts: Iterable[Part],
    content_rules: ContentRules | None = None,
    keep_files: str | None = None,
) -> AgentPackage:
    """A package of agents.

    ::

        package = agent_package(
            "refund", version="1.0.0", title="Refund a customer", description="A customer asks for money back.",
            owner=role("finance-head"), parts=[refund, small_refund, refund_policy],
        )

    What a part uses comes with it: the agents and actions of a workflow, their reads, objects, connections and models. So ``parts`` needs only
    what nothing else names: the workflows, the policies and the tests. A part that is named by its id is not found this way.

    ``content_rules``: what the content checks do more for the runs of this package, see `nexgile_adk.content`.

    ``keep_files``: for how long after the end of a case its files are kept, in whole days: ``"30d"``. An area can keep them for less, and a
    package never for more than the area.
    """
    head = written(
        format=FORMAT,
        name=checked_id(name, "a package"),
        version=version,
        title=title_from(name, title),
        description=description,
        owner=owner,
        content_rules=content_rules and content_rules.value,
        keep_files=keep_files,
    )
    return AgentPackage(head, tuple(parts), place_of_caller())


@dataclass(frozen=True, slots=True)
class Built:
    """The files of a package, by their path, and where in the code each comes from."""

    files: Mapping[str, bytes] = field(repr=False)
    places: Mapping[tuple[str, tuple[str | int, ...]], Place] = field(repr=False)

    @property
    def digest(self) -> str:
        """One short text that stands for every byte of every file, the same that ``nexgile-agents build`` says.

        It is the SHA-256 of a list with the SHA-256, the length and the path of each file.
        """
        files = sorted(self.files.items(), key=lambda file: file[0].encode())
        lines = "".join(f"{hashlib.sha256(content).hexdigest()} {len(content)} {path}\n" for path, content in files)
        return hashlib.sha256(lines.encode()).hexdigest()

    def place_of(self, file: str, path: Iterable[str | int] = ()) -> Place | None:
        """The line of the code that wrote this place of a file: the closest one that is known.

        ``place_of("workflows/refund.yaml", ["steps", 2, "with", "amount"])`` is the line of the third step.
        """
        inner = tuple(path)
        while (place := self.places.get((file, inner))) is None and inner:
            inner = inner[:-1]
        return place

    def check(self) -> list[Finding]:
        """What is wrong with the package, by the command ``nexgile-agents check``, each time with the line of the code.

        ::

            for finding in build(package).check():
                print(finding)
        """
        return check_files(self)

    def write(self, folder: str | PathLike[str], *, replace: bool = False) -> None:
        """Writes the files into a folder, and leaves everything else in it as it is.

        When the folder holds a file of a package that is not in this one, it is an error, because somebody may have written it by hand. With
        ``replace=True`` those files are deleted: for a folder that only this method writes.
        """
        root = Path(folder)
        others = [path for path in _package_files(root) if path not in self.files]
        if others and not replace:
            shown = ", ".join(others[:5]) + (f" and {len(others) - 5} more" if len(others) > 5 else "")
            raise WrongPackage(
                f"{root} holds files of a package that are not in this one: {shown}. Take another folder, or write(folder, replace=True) to delete them."
            )
        for path in others:
            (root / path).unlink()
        for path, content in self.files.items():
            target = root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            # a file that did not change keeps its time, for programs that wait for a change
            if not target.is_file() or target.read_bytes() != content:
                target.write_bytes(content)


def _package_files(root: Path) -> list[str]:
    """What of a package stands in a folder already, by the same paths."""
    found = [name for name in (HEAD, "connections.yaml", "models.yaml") if (root / name).is_file()]
    for before in _KINDS:
        pattern = _FILES.get(before, "*.yaml")
        for path in sorted((root / before).glob(pattern)):
            if path.is_file() and not is_of_a_system(path.relative_to(root).parts):
                found.append(path.relative_to(root).as_posix())
    return found


def _collected(package: AgentPackage) -> list[Part]:
    """Every part once, with all that it uses. Two different ones with one id are an error."""
    found: dict[tuple[str, str], Part] = {}
    # from a list and not by calling itself: a long chain of parts would be too deep
    waiting = list(reversed(package.parts))
    while waiting:
        part = waiting.pop()
        if not isinstance(part, Part):
            raise WrongPackage(
                f"{part!r} is no part of a package. The words of nexgile_adk give one, such as agent(...) and workflow(...)."
            )
        known = found.get((part.kind, part.id))
        if known is None:
            found[part.kind, part.id] = part
            waiting.extend(reversed(part.uses))
        # a file of Python that is loaded twice, as itself and as __main__, makes each of its parts twice
        elif known is not part and (known.place, known.value, known.files) != (part.place, part.value, part.files):
            raise WrongPackage(f'There are two of the kind "{part.kind}" with the id "{part.id}": {known.place} and {part.place}.')
    return list(found.values())


def _content(part: Part) -> str:
    match part:
        case Policy() | Script() | TableFile():
            return str(part.value["text"])
        case Skill() | Document():
            head = {name: value for name, value in part.value.items() if name != "body"}
            return f"---\n{_yaml.block(head)}\n---\n\n{part.value['body']}"
        case _:
            return f"{_yaml.block(part.value)}\n"


def build(package: AgentPackage) -> Built:
    """The files of a package: the same bytes each time, on every system, and the same that the kit for TypeScript gives.

    ::

        built = build(package)
        built.write("dist/refund")
        print(built.digest)

    It does not check what is in them: `Built.check` does.
    """
    files: dict[str, str | bytes] = {HEAD: f"{_yaml.block(package.head)}\n"}
    places: dict[tuple[str, tuple[str | int, ...]], Place] = {(HEAD, ()): package.place}
    named: dict[str, dict[str, Json]] = {"connections": {}, "models": {}}
    # by their ids, so that the order of the code does not matter
    for part in sorted(_collected(package), key=lambda part: part.id):
        if isinstance(part, Connection | Model):
            group = f"{part.kind}s"
            named[group][part.id] = part.value
            places[f"{group}.yaml", (group, part.id)] = part.place
            continue
        if isinstance(part, Template):
            files[part.path] = part.files[""]
            places[part.path, ()] = part.place
            continue
        for name, content in part.files.items():
            files[f"{part.before}{part.id}/{name}"] = content
            places[f"{part.before}{part.id}/{name}", ()] = part.place
        # a skill that came as a folder has its text among its files
        if SKILL_TEXT not in part.files:
            files[part.path] = _content(part)
        places[part.path, ()] = part.place
        places.update({(part.path, path): place for path, place in part.inside.items()})
    for group, values in named.items():
        if values:
            files[f"{group}.yaml"] = f"{_yaml.block({group: values})}\n"
    return Built({path: _bytes(path, text) for path, text in files.items()}, places)


def _bytes(path: str, text: str | bytes) -> bytes:
    if isinstance(text, bytes):
        return text
    try:
        return text.encode()
    except UnicodeEncodeError:
        raise WrongPackage(f"{path} would hold half of a character, which cannot be saved. Write the character again.") from None
