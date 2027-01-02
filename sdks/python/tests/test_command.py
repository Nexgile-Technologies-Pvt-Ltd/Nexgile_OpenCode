from __future__ import annotations

import json
import os
import re
import shutil
import stat
import subprocess
import sys
from pathlib import Path

import pytest

from nexgile_adk import WrongPackage
from nexgile_adk.__main__ import main, package_in
from nexgile_adk.checking import _path_of

ROOT = Path(__file__).parents[1]
EXAMPLE = ROOT / "examples/refund"
COMMAND_LINE = ROOT.parents[1] / "packages/adk/src/cli/main.ts"

with_command_line = pytest.mark.skipif(
    shutil.which("bun") is None or not (COMMAND_LINE.parents[4] / "node_modules").is_dir(),
    reason="needs Bun, and `bun install` in the repository",
)


@pytest.fixture
def folder(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A copy of the example in a folder that is not easy, and nothing that another test has loaded."""
    copy = tmp_path / "Prüfung für Köln"
    shutil.copytree(EXAMPLE, copy, ignore=shutil.ignore_patterns("__pycache__"))
    monkeypatch.chdir(copy)
    monkeypatch.setattr(sys, "path", [*sys.path])
    monkeypatch.setattr(sys, "modules", {name: module for name, module in sys.modules.items() if name != "refund"})
    monkeypatch.setenv("NEXGILE_AGENTS", str(COMMAND_LINE))
    return copy


def line_of(file: Path, words: str) -> int:
    lines = file.read_text("utf-8").split("\n")
    return next(number for number, line in enumerate(lines, 1) if words in line)


@with_command_line
def test_the_check_finds_nothing_in_the_example(folder: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["check", "refund.py"]) == 0
    assert capsys.readouterr().out == "14 files, 0 errors, 0 warnings.\n"
    # by its name as a module, and by the name of the variable
    assert main(["check", "refund:package"]) == 0


@with_command_line
def test_the_command_line_can_be_named_from_this_folder(folder: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    (folder / "main.ts").write_text(f"import {json.dumps(str(COMMAND_LINE))}\n", encoding="utf-8")
    monkeypatch.setenv("NEXGILE_AGENTS", "./main.ts")
    assert main(["check", "refund.py"]) == 0


@with_command_line
def test_each_finding_leads_to_the_line_of_the_code(folder: Path, capsys: pytest.CaptureFixture[str]) -> None:
    file = folder / "refund.py"
    code = file.read_text("utf-8")
    wrong = code.replace('"letter": w.input.letter}', '"letter": w.input.leter}').replace(
        'quote="Only paid invoices can be refunded."),', 'quote="Only paid invoices can be refunded."), valid_until="2026-12-31",'
    )
    assert wrong != code
    file.write_text(wrong, encoding="utf-8")
    assert main(["check", "refund.py"]) == 1
    said = capsys.readouterr().out
    step, rule = line_of(file, "letter = w.agent("), line_of(file, "refund_allowed = rule(")
    # a line that an editor takes for a link, and below it what to write
    assert (
        f'{file}:{step}: error unknown_field (workflows/refund.yaml steps[0].with.letter): ${{input}} has no field "leter". Did you mean "letter"?\n    At "steps[0].with.letter"'
        in said
    )
    assert (
        f"{file}:{rule}: error wrong_value (ontology/rules/refund-allowed.yaml valid.until): The last day (2026-12-31) is before the first day"
        in said
    )
    assert said.endswith("14 files, 2 errors, 0 warnings.\n")


@with_command_line
def test_what_the_kit_refuses_leads_to_the_line_too(folder: Path, capsys: pytest.CaptureFixture[str]) -> None:
    code = folder / "refund.py"
    given = code.read_text("utf-8")
    for before, after, at, message in [
        ('money("0.20", "EUR")', "money(0.20, 'EUR')", "money(0.20, 'EUR')", "A float loses digits"),
        ("verdict.output.allowed, title", "verdict.output.allowed and True, title", "verdict.output.allowed and True", "all_of"),
        # the function of one line is right, and the kit refuses what it gives
        ("key=lambda c: [c.input.invoiceId]", "key=lambda c: c.input.invoiceId", "book_refund = action(", "A key is a list"),
    ]:
        assert before in given
        code.write_text(given.replace(before, after), "utf-8")
        sys.modules.pop("refund", None)
        assert main(["check", "refund.py"]) == 1
        said = capsys.readouterr()
        assert said.out == ""
        assert said.err.startswith(f"{code}:{line_of(code, at)}: error: ")
        assert message in said.err
    # nobody's line is wrong here
    assert main(["check", "none.py"]) == 1
    assert capsys.readouterr().err == "There is no file none.py.\n"


def test_a_value_that_is_not_there_is_said_with_its_name_and_its_line(folder: Path, capsys: pytest.CaptureFixture[str]) -> None:
    code = folder / "refund.py"
    given = code.read_text("utf-8")
    for before, after, at, says in [
        (
            'call=call.http("GET", "/invoices/{invoiceId}")',
            "call=None",
            "get_invoice = read(",
            'read() cannot use what it was given. "call" is None. ',
        ),
        (
            "source=source(",
            "source=None and source(",
            "invoice = business_object(",
            'business_object() cannot use what it was given. "source" is None. ',
        ),
        ('timeout="5m"', "timeout=5", "letter_reader = agent(", '5 is no duration. Write a number with its unit, such as "48h"'),
        (
            'valid_from="2027-01-01"',
            "valid_from=None",
            "invoice = business_object(",
            'None is no day. Write a text such as "2027-01-31", or a date.',
        ),
        (
            'when={"status": "paid", "amount": decide.range_of(at_most="5000.00")}',
            "when=None",
            "decide.row(",
            'row() cannot use what it was given. "when" is None. ',
        ),
        ('form.text("note"', "form.text(7", "form.text(7", "7 is no id of a field. "),
        ('Path("refund.cedar")', "None", 'policy("refund"', "None is no text. Write the text itself, or the path of its file"),
    ]:
        assert before in given, before
        code.write_text(given.replace(before, after, 1), "utf-8")
        sys.modules.pop("refund", None)
        assert main(["check", "refund.py"]) == 1
        said = capsys.readouterr()
        assert said.err.startswith(f"{code}:{line_of(code, at)}: error: {says}"), said.err
        assert said.err.count("\n") == 1
        # what Python says stands behind it, for whoever knows it
        assert (
            "cannot use" not in says
            or "Python says: AttributeError: 'NoneType' object has no attribute" in said.err
            or "TypeError" in said.err
        )


def test_a_mistake_beside_the_words_of_the_kit_stays_as_python_says_it(folder: Path) -> None:
    code = folder / "refund.py"
    given = code.read_text("utf-8")
    for line, kind in [
        ("import json\njson.loads('{')", json.JSONDecodeError),
        ("(None).anything", AttributeError),
        ("{}['name']", KeyError),
    ]:
        code.write_text(f"{given}\n{line}\n", "utf-8")
        sys.modules.pop("refund", None)
        with pytest.raises(kind):
            main(["check", "refund.py"])


def test_a_warning_is_no_error(folder: Path, capsys: pytest.CaptureFixture[str]) -> None:
    file = folder / "refund.py"
    code = file.read_text("utf-8")
    amount = '"amount": data.decimal("EUR", minimum="0.01")},\n    output={"refundId"'
    assert amount in code
    file.write_text(code.replace(amount, amount.replace('"0.01")', '"0.01", optional=True)')), encoding="utf-8")
    assert main(["check", "refund.py"]) == 0
    said = capsys.readouterr().out
    assert (
        f"{file}:{line_of(file, 'book_refund = action(')}: warning may_be_missing (ontology/actions/book-refund.yaml limit.sum_of): "
        in said
    )
    assert re.search(r"14 files, 0 errors, [1-9] warnings\.$", said)


def test_write(folder: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["write", "refund.py", "gebaut"]) == 0
    first = capsys.readouterr().out
    assert first.startswith("gebaut: 14 files, digest ")
    (folder / "gebaut/tests/old.yaml").write_text("id: old\n")
    assert main(["write", "refund.py", "gebaut"]) == 1
    assert "tests/old.yaml" in capsys.readouterr().err
    assert main(["write", "refund.py", "gebaut", "--replace"]) == 0
    assert capsys.readouterr().out == first


def test_which_package_is_meant(folder: Path) -> None:
    def says(source: str) -> str:
        with pytest.raises(WrongPackage) as error:
            package_in(source)
        return str(error.value)

    assert says("none.py") == "There is no file none.py."
    (folder / "empty.py").write_text("package = 5\n")
    assert says("empty.py") == "empty.py describes no package. Give a variable the value of agent_package(...)."
    assert says("empty.py:package") == 'empty.py has no package "package".'
    (folder / "two.py").write_text(
        "from nexgile_adk import agent_package, role\n"
        "one, two = (agent_package(n, version='1.0.0', description='x', owner=role('a'), parts=[]) for n in ('one', 'two'))\n"
    )
    assert says("two.py") == "two.py describes several packages: one, two. Say which one: two.py:one"
    assert package_in("two.py:two").head["name"] == "two"
    # on Windows, a path has a colon too
    assert package_in(f"{folder / 'two.py'}:one").head["name"] == "one"


def test_a_missing_command_line(folder: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    monkeypatch.delenv("NEXGILE_AGENTS")
    monkeypatch.setenv("PATH", str(folder))
    assert main(["check", "refund.py"]) == 1
    assert 'needs the command "nexgile-agents"' in capsys.readouterr().err
    monkeypatch.setenv("NEXGILE_AGENTS", "/no/such/program")
    assert main(["check", "refund.py"]) == 1
    assert "there is no such program" in capsys.readouterr().err
    (folder / "nexgile-agents.mjs").write_text("")
    monkeypatch.setenv("NEXGILE_AGENTS", "nexgile-agents.mjs")
    assert main(["check", "refund.py"]) == 1
    assert "runs with Node.js 22 or later, which is not installed here" in capsys.readouterr().err


@pytest.mark.skipif(os.name == "nt", reason="a script of the shell")
def test_a_command_line_that_gives_no_answer(folder: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    program = folder / "nexgile-agents"
    program.write_text("#!/bin/sh\necho 'out of memory' >&2\nexit 3\n")
    program.chmod(program.stat().st_mode | stat.S_IXUSR)
    monkeypatch.setenv("NEXGILE_AGENTS", str(program))
    assert main(["check", "refund.py"]) == 1
    assert "ended with 3 and no answer: out of memory" in capsys.readouterr().err


def test_letters_that_the_output_does_not_have(folder: Path) -> None:
    ended = subprocess.run(
        [sys.executable, "-m", "nexgile_adk", "write", "refund.py", "指示"],
        env={**os.environ, "PYTHONIOENCODING": "cp1252", "PYTHONUTF8": "0"}, capture_output=True, encoding="cp1252", check=False,
    )  # fmt: skip
    assert ended.stderr == ""
    assert ended.stdout.startswith(r"\u6307\u793a: 14 files, digest ")
    assert (folder / "指示/agent-package.yaml").is_file()


def test_the_place_in_a_file() -> None:
    assert _path_of("steps[3].branches[0].steps[12].with.amount") == ["steps", 3, "branches", 0, "steps", 12, "with", "amount"]
    assert _path_of("") == []


@with_command_line
def test_the_package_of_the_readme(folder: Path, capsys: pytest.CaptureFixture[str]) -> None:
    code = (ROOT / "README.md").read_text("utf-8").split("```python\n")[1].split("```")[0]
    (folder / "hello.py").write_text(code, encoding="utf-8")
    assert main(["check", "hello.py"]) == 0, capsys.readouterr().out
    assert capsys.readouterr().out == "5 files, 0 errors, 0 warnings.\n"
