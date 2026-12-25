"""``python -m nexgile_adk check refund.py`` and ``python -m nexgile_adk write refund.py dist/refund``."""

from __future__ import annotations

import argparse
import importlib
import importlib.util
import sys
import traceback
from io import TextIOWrapper
from pathlib import Path
from types import ModuleType

from nexgile_adk.errors import WrongPackage
from nexgile_adk.package import AgentPackage, build
from nexgile_adk.part import Place

SOURCE = "a file of Python, or the name of a module; with :name when it holds several packages: refund.py:package"


def _module(name: str) -> ModuleType:
    if not name.endswith(".py"):
        sys.path.insert(0, str(Path.cwd()))
        return importlib.import_module(name)
    file = Path(name).resolve()
    spec = importlib.util.spec_from_file_location(file.stem, file)
    if spec is None or spec.loader is None or not file.is_file():
        raise WrongPackage(f"There is no file {name}.")
    # the files beside it can be imported, as when Python runs it
    sys.path.insert(0, str(file.parent))
    module = importlib.util.module_from_spec(spec)
    sys.modules[file.stem] = module
    spec.loader.exec_module(module)
    return module


def package_in(source: str) -> AgentPackage:
    """The package that a file or a module describes."""
    # C:\packages\refund.py has a colon that is none of ours
    name, colon, variable = source.rpartition(":")
    if not colon or not variable.isidentifier():
        name, variable = source, ""
    module = _module(name)
    if variable:
        found = getattr(module, variable, None)
        if not isinstance(found, AgentPackage):
            raise WrongPackage(f'{name} has no package "{variable}".')
        return found
    packages = {key: value for key, value in vars(module).items() if isinstance(value, AgentPackage)}
    different = {id(value) for value in packages.values()}
    if len(different) != 1:
        raise WrongPackage(
            f"{name} describes no package. Give a variable the value of agent_package(...)."
            if not packages
            else f"{name} describes several packages: {', '.join(packages)}. Say which one: {name}:{next(iter(packages))}"
        )
    return next(iter(packages.values()))


def place_of(error: BaseException) -> Place | None:
    """The line of the code that the kit refused, or None when no code of a package was at work."""
    place = None
    for frame, line in traceback.walk_tb(error.__traceback__):
        # Python's own frames between this command and the file, such as those of an import
        if frame.f_globals.get("__package__") != __package__ and not frame.f_code.co_filename.startswith("<frozen "):
            place = Place(frame.f_code.co_filename, line)
    return place


def main(arguments: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m nexgile_adk", description="Checks a package that is written in Python, and writes its files."
    )
    commands = parser.add_subparsers(dest="command", required=True, metavar="command")
    check = commands.add_parser("check", help="say what is wrong with a package, each time with the line of the code")
    check.add_argument("source", help=SOURCE)
    write = commands.add_parser("write", help='write the files of a package into a folder, for "nexgile-agents build" and "sign"')
    write.add_argument("source", help=SOURCE)
    write.add_argument("folder")
    write.add_argument("--replace", action="store_true", help="delete the files of a package in the folder that this package does not have")
    given = parser.parse_args(arguments)
    try:
        built = build(package_in(given.source))
        if given.command == "write":
            built.write(given.folder, replace=given.replace)
            print(f"{given.folder}: {len(built.files)} files, digest {built.digest}")
            return 0
        findings = built.check()
    except WrongPackage as error:
        place = place_of(error)
        print(f"{place}: error: {error}" if place else error, file=sys.stderr)
        return 1
    for finding in findings:
        print(finding)
    errors = sum(finding.severity == "error" for finding in findings)
    print(f"{len(built.files)} files, {errors} errors, {len(findings) - errors} warnings.")
    return 1 if errors else 0


if __name__ == "__main__":
    # a title in Arabic, in a file of Windows that takes only the letters of western Europe
    for stream in (sys.stdout, sys.stderr):
        if isinstance(stream, TextIOWrapper):
            stream.reconfigure(errors="backslashreplace")
    sys.exit(main())
