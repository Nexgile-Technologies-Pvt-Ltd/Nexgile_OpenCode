"""The check of a package, by the command line ``nexgile-agents``. There is one check for all languages, and none in Python.

docs/agents/command-line.md says how to get it. When it is not in the PATH, the variable ``NEXGILE_AGENTS`` says where it is: the program, or the
file ``nexgile-agents.mjs``, which runs with Node.js.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from nexgile_adk.errors import WrongPackage
from nexgile_adk.part import Place

if TYPE_CHECKING:
    from nexgile_adk.package import Built

__all__ = ["Finding", "check_files"]


@dataclass(frozen=True, slots=True)
class Finding:
    """One thing that is wrong with a package, or that somebody should look at."""

    severity: Literal["error", "warning"]
    code: str
    """``wrong_value``, ``WRITE_WITHOUT_LIMIT``: the same for ever. docs/agents/checks.md explains each one."""
    message: str
    fix: str | None
    file: str
    """The file in the package."""
    path: str
    """The place in this file: ``steps[0].with.letter``."""
    place: Place | None
    """The line of the code that wrote it."""

    def __str__(self) -> str:
        """``refund.py:120: error wrong_value (workflows/refund.yaml steps[0].with): ...``, so that an editor makes a link of it."""
        at = f"{self.file} {self.path}".strip()
        fix = f"\n    {self.fix}" if self.fix else ""
        return f"{self.place or self.file}: {self.severity} {self.code} ({at}): {self.message}{fix}"


def _command() -> list[str]:
    named = os.environ.get("NEXGILE_AGENTS")
    program = shutil.which(named or "nexgile-agents") or (named if named and Path(named).is_file() else None)
    if program is None:
        raise WrongPackage(
            f"NEXGILE_AGENTS is {named}, and there is no such program."
            if named
            else 'The check needs the command "nexgile-agents". docs/agents/command-line.md says how to get it. NEXGILE_AGENTS can say where it is.'
        )
    # it runs in the folder of the package, not in this one
    program = str(Path(program).absolute())
    if not program.endswith((".mjs", ".js", ".ts")):
        return [program]
    runtime = shutil.which("bun" if program.endswith(".ts") else "node")
    if runtime is None:
        raise WrongPackage(f"{program} runs with Node.js 22 or later, which is not installed here.")
    return [runtime, program]


def check_files(built: Built) -> list[Finding]:
    command = _command()
    with tempfile.TemporaryDirectory(prefix="nexgile-") as folder:
        built.write(folder)
        # the folder of the package is the current one, so the paths in the answer are those of the package
        ended = subprocess.run(
            [*command, "check", "--json"], cwd=folder, capture_output=True, encoding="utf-8", stdin=subprocess.DEVNULL, check=False
        )
    try:
        findings = json.loads(ended.stdout)["findings"]
    except (ValueError, KeyError, TypeError):
        raise WrongPackage(
            f'"{" ".join(command)} check" ended with {ended.returncode} and no answer: {(ended.stderr or ended.stdout).strip()[:2000]}'
        ) from None
    return [
        Finding(
            one["severity"],
            one["code"],
            one["message"],
            one.get("fix"),
            one["file"],
            one["place"],
            built.place_of(one["file"], _path_of(one["place"])),
        )
        for one in findings
    ]


def _path_of(place: str) -> list[str | int]:
    """``steps[3].branches[0].when`` as its parts. A name that has a point in it is only a part of the way, and the way before it is known."""
    return [int(number) if number else name for name, number in re.findall(r"([^.\[\]]+)(?![^\[]*\])|\[(\d+)\]", place)]
