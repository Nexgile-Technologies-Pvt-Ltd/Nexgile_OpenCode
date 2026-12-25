"""``python -m nexgile_adk check refund.py`` and ``python -m nexgile_adk write refund.py dist/refund``."""

from __future__ import annotations

import argparse
import importlib
import importlib.util
import inspect
import sys
import sysconfig
import traceback
from io import TextIOWrapper
from pathlib import Path
from types import FrameType, ModuleType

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
        if frame.f_globals.get("__package__") != __package__ and _is_code_of_package(frame):
            place = Place(frame.f_code.co_filename, line)
    return place


def what_was_given(error: Exception) -> str | None:
    """What a word of the kit could not use, in one sentence. None for a mistake in the other code of a package: Python says that itself.

    The types say it before anything runs. This is for code that nobody checked, where a variable holds None.
    """
    frames = [frame for frame, _ in traceback.walk_tb(error.__traceback__)]
    of_kit = [frame.f_globals.get("__package__") == __package__ for frame in frames]
    own = max((index for index, is_kit in enumerate(of_kit) if not is_kit and _is_code_of_package(frames[index])), default=None)
    if own is None or not any(of_kit[own + 1 : own + 2]):
        return None
    word = frames[own + 1]
    name, given = word.f_code.co_name, word.f_locals
    function = getattr(type(given["self"]), name, None) if "self" in given else word.f_globals.get(name)
    parameters = inspect.signature(function).parameters.values() if callable(function) else []
    missing = [f'"{one.name}"' for one in parameters if given.get(one.name) is None and not _may_be_none(str(one.annotation))]
    which = f"{' and '.join(missing)} {'is' if len(missing) == 1 else 'are'} None. " if missing else ""
    return f"{name}() cannot use what it was given. {which}Python says: {type(error).__name__}: {error}"


def _may_be_none(annotation: str) -> bool:
    return "None" in annotation or "Value" in annotation or annotation in ("object", str(inspect.Parameter.empty))


def _is_code_of_package(frame: FrameType) -> bool:
    """Not Python's own: the frames of an import between this command and the file, and what the kit uses, such as json or re."""
    file = frame.f_code.co_filename
    return not file.startswith("<frozen ") and not file.startswith(sysconfig.get_path("stdlib"))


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
    asked = parser.parse_args(arguments)
    try:
        built = build(package_in(asked.source))
        if asked.command == "write":
            built.write(asked.folder, replace=asked.replace)
            print(f"{asked.folder}: {len(built.files)} files, digest {built.digest}")
            return 0
        findings = built.check()
    except WrongPackage as error:
        place = place_of(error)
        print(f"{place}: error: {error}" if place else error, file=sys.stderr)
        return 1
    except Exception as error:
        given = what_was_given(error)
        if given is None:
            raise
        print(f"{place_of(error)}: error: {given}", file=sys.stderr)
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
