from __future__ import annotations

import hashlib
import os
import runpy
import subprocess
import sys
from collections.abc import Callable, Iterator, Mapping
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from enum import Enum
from functools import partial
from pathlib import Path
from typing import Any, cast

import pytest

from nexgile_adk import (
    Agent,
    AgentPackage,
    Built,
    Place,
    Steps,
    Value,
    Workflow,
    WrongExpression,
    WrongPackage,
    action,
    agent,
    agent_package,
    all_rows,
    approval,
    ask_tables,
    blocks,
    build,
    business_object,
    calculate,
    call,
    check,
    column,
    computing,
    connection,
    data,
    decide,
    expr,
    form,
    helper,
    judge,
    judging,
    kept,
    known,
    limit,
    model,
    money,
    other_agent,
    other_workflow,
    person,
    planning,
    policy,
    questions,
    read,
    retry,
    role,
    rows,
    scoring,
    script,
    sent_in_header,
    simulated_user,
    skill,
    source,
    start,
    team,
    template,
    testing,
    wish,
    workflow,
)  # fmt: skip
from nexgile_adk import number as a_number
from nexgile_adk._yaml import block
from nexgile_adk.expr import is_missing, length, lower, parse_json, pick, where
from nexgile_adk.keeping import Kept
from nexgile_adk.part import duration_text, json_of

LEAD = role("shop-lead")
EXAMPLE = Path(__file__).parents[1] / "examples/refund/refund.py"


def packed(*parts: Any) -> Built:
    return build(agent_package("shop", version="1.0.0", description="A shop.", owner=LEAD, parts=parts))


def text(built: Built, path: str) -> str:
    return built.files[path].decode()


def a_read(id: str = "get-order", title: str | None = None) -> Any:
    shop = connection("shop", "http", access="itself")
    return read(
        id, title=title, connection=shop, call=call.http("GET", "/orders"), input={"id": data.text()}, output={"lines": data.list(data.text())},
        source=source("person", "Mia"), owner=LEAD, valid_from="2027-01-01",
    )  # fmt: skip


def a_workflow(describe: Callable[[Steps], Mapping[str, Value] | None], id: str = "work") -> Workflow:
    return workflow(id, time_zone="UTC", case_key=lambda c: c.input.id, input={"id": data.text()}, deadline="1d")(describe)


def steps_of(describe: Callable[[Steps], Mapping[str, Value] | None]) -> list[Any]:
    steps = a_workflow(describe).value["steps"]
    assert isinstance(steps, list)
    return steps


def says(make: Callable[[], Any]) -> str:
    with pytest.raises(WrongPackage) as error:
        make()
    return str(error.value)


def here() -> int:
    """The line of the code that calls this."""
    return sys._getframe(1).f_lineno


# --- The package as a whole ---------------------------------------------------------------------------------------------------------------


def test_the_example_builds_from_the_command_line_the_same_each_time(tmp_path: Path) -> None:
    printed = set()
    for number, seed in enumerate(("1", "2", "random")):
        folder = tmp_path / str(number)
        ended = subprocess.run(
            [sys.executable, str(EXAMPLE), str(folder)],
            env={**os.environ, "PYTHONHASHSEED": seed},
            capture_output=True,
            text=True,
            check=True,
        )
        lines = sorted(
            f"{path.relative_to(folder).as_posix()} {len(path.read_bytes())} {hashlib.sha256(path.read_bytes()).hexdigest()}"
            for path in folder.rglob("*")
            if path.is_file()
        )
        assert len(lines) == 14
        # as docs/agents/release.md describes it: SHA-256, number of bytes, path
        content = "".join(f"{digest} {size} {path}\n" for path, size, digest in (line.split(" ") for line in lines))
        assert ended.stdout.strip() == hashlib.sha256(content.encode()).hexdigest()
        printed.add(ended.stdout)
    assert len(printed) == 1


def test_what_a_part_uses_comes_with_it_also_when_nobody_named_it() -> None:
    small = model("small")
    reader = agent(
        "reader", role="You read.", instructions="Read.", model=model("main", reserve=small), mode="read", tools=[a_read()], output={}, budget=money("0.10", "EUR"),
        max_model_calls=1,
    )  # fmt: skip

    def describe(w: Steps) -> None:
        w.agent("read", reader)

    built = packed(a_workflow(describe))
    assert sorted(built.files) == [
        "agent-package.yaml", "agents/reader.yaml", "connections.yaml", "models.yaml", "ontology/reads/get-order.yaml", "workflows/work.yaml",
    ]  # fmt: skip
    assert text(built, "models.yaml") == "models:\n  main: { reserve: small }\n  small: {}\n"
    assert packed(a_read(), reader).files["connections.yaml"] == built.files["connections.yaml"]


def test_two_parts_with_one_id_are_an_error_that_names_both_lines() -> None:
    first, one = a_workflow(lambda w: w.end("done")), here()
    second, two = a_workflow(lambda w: w.end("over")), here()
    # the line is the one in `a_workflow`, where the word of the kit stands
    said = says(lambda: packed(first, second))
    assert said.startswith('There are two of the kind "workflow" with the id "work": ')
    assert said.count(f"{__file__}:") == 2
    assert one != two
    # one part that is named twice is one part, and a read and a rule can have the same id
    assert len(packed(first, first).files) == 2
    # nothing depends on the order
    assert packed(a_read("a"), a_read("b")).digest == packed(a_read("b"), a_read("a")).digest


def test_a_file_that_python_loads_twice_is_no_second_part() -> None:
    # `python refund.py` and another file that imports `refund`
    loaded = [runpy.run_path(str(EXAMPLE), run_name=name) for name in ("refund", "refund_again")]
    twice = agent_package("refund", version="1.0.0", description="Twice.", owner=LEAD, parts=[loaded[0]["refund"], loaded[1]["refund"]])
    # all 14 without the policy and the two tests, which nothing here names
    assert len(build(twice).files) == 11


def test_every_place_of_a_file_leads_to_a_line_of_the_code() -> None:
    lines = {}

    def describe(w: Steps) -> None:
        lines["look"] = here() + 1
        look = w.read("look", a_read())
        with look.on_failure(then="stop"):
            lines["sorry"] = here() + 1
            w.end("sorry")
        fork = w.choose("fork")
        with fork.when("left", look.output.lines == "a"), w.each("every", look.output.lines, at_once=1, max=3):
            lines["inner"] = here() + 1
            w.read("inner", "get-order")
        with fork.otherwise():
            lines["over"] = here() + 1
            w.end("over")
        with w.on_failure():
            lines["failed"] = here() + 1
            w.end("failed")

    built = packed(a_workflow(describe))
    file = "workflows/work.yaml"

    def line(*path: str | int) -> int:
        place = built.place_of(file, path)
        assert isinstance(place, Place)
        assert place.file == __file__
        return place.line

    assert line("steps", 0, "with", "id") == lines["look"]
    assert line("steps", 0, "on_failure", "steps", 0) == lines["sorry"]
    assert line("steps", 1, "branches", 0, "steps", 0, "steps", 0, "read") == lines["inner"]
    assert line("steps", 1, "otherwise", "steps", 0, "result") == lines["over"]
    assert line("on_failure", "steps", 0) == lines["failed"]
    # a place that nobody knows is that of the workflow
    assert line("deadline") == line() != lines["look"]
    assert built.place_of("connections.yaml", ["connections", "shop", "kind"]) is not None
    assert built.place_of("no/such/file.yaml") is None


# --- Workflows ----------------------------------------------------------------------------------------------------------------------------


def test_a_loop_of_python_makes_ten_steps() -> None:
    def describe(w: Steps) -> None:
        for number in range(10):
            w.wait(f"wait-{number}", timedelta(hours=number + 1))

    steps = steps_of(describe)
    assert [step["id"] for step in steps] == [f"wait-{number}" for number in range(10)]
    assert steps[9] == {"id": "wait-9", "title": "Wait 9", "kind": "wait", "for": "10h"}


def test_two_steps_with_one_id_are_an_error_also_inside_other_steps() -> None:
    def describe(w: Steps) -> None:
        w.wait("rest", "1h")
        fork = w.choose("fork")
        with fork.when("left", True):
            w.wait("rest", "2h")

    said = says(lambda: a_workflow(describe))
    assert said.startswith('There are two steps "rest" in this workflow: ')
    assert said.count(__file__) == 2


def test_after_and_when() -> None:
    def describe(w: Steps) -> None:
        first = w.wait("first", "1h", after=[])
        w.wait("second", "1h", after=[first, "other"], when=w.input.number > 5)
        w.wait("third", "1h", when="not is_missing(${input.number})", on_failure="continue")

    steps = steps_of(describe)
    assert [step.get("after") for step in steps] == [[], ["first", "other"], None]
    assert [step.get("when") for step in steps] == [None, "${input.number} > 5", "not is_missing(${input.number})"]
    assert list(steps[2]) == ["id", "title", "kind", "when", "for", "on_failure"]


def test_steps_that_python_would_leave_out_without_a_word() -> None:
    def no_with(w: Steps) -> None:
        w.choose("fork").when("left", True)
        w.end("over")

    said = says(lambda: a_workflow(no_with))
    assert said.startswith(f'"fork".when("left", ...) at {__file__}:')
    assert "holds no steps. Write them under it: with ... :" in said

    def no_with_around_a_loop(w: Steps) -> None:
        w.each("every", w.input.lines, at_once=1, max=5)

    assert '"every" at ' in says(lambda: a_workflow(no_with_around_a_loop))

    def twice(w: Steps) -> None:
        left = w.choose("fork").when("left", True)
        with left:
            w.wait("a", "1h")
        with left:
            w.wait("b", "1h")

    assert "All its steps stand under one `with`" in says(lambda: a_workflow(twice))

    def no_end(w: Steps) -> None:
        with w.repeat("again", max=3):
            w.wait("a", "1h")

    assert "does not say when it ends" in says(lambda: a_workflow(no_end))


def test_what_can_be_said_once() -> None:
    def failure(w: Steps) -> None:
        rest = w.wait("rest", "1h", on_failure="stop")
        with rest.on_failure(then="stop"):
            w.end("sorry")

    assert 'The step "rest" says already what happens when it fails' in says(lambda: a_workflow(failure))

    def otherwise(w: Steps) -> None:
        fork = w.choose("fork")
        for _ in range(2):
            with fork.otherwise():
                pass

    assert 'The step "fork" has an `otherwise` already' in says(lambda: a_workflow(otherwise))

    def whole(w: Steps) -> None:
        for _ in range(2):
            with w.on_failure():
                pass

    assert "This workflow says already what happens when it fails" in says(lambda: a_workflow(whole))


def test_the_results_of_a_step_that_reshapes_data() -> None:
    def describe(w: Steps) -> None:
        sums = w.data("sums", {"count": length(w.input.lines), "same": "${input.lines}"}, on_failure="stop")
        dear = sums.result("dear", where(w.input.lines, "price", ">", 100))
        sums.each("rows", dear, {"place": sums.index + 1, "half": sums.item.price / 2, "note": "lower(${item.note})"})
        sums.each("few", "${input.lines}", {"part": sums.item.part}, only=True)
        sums.result("answer", parse_json(w.input.answer), holds={"day": data.date(optional=True)})
        w.end("over", when=sums.output.count > 3)

    sums, over = steps_of(describe)
    assert list(sums) == ["id", "title", "kind", "results", "on_failure"]
    assert sums["results"] == {
        "count": "len(${input.lines})",
        "same": "${input.lines}",
        "dear": 'where(${input.lines}, "price", ">", 100)',
        "rows": {
            "each": "${steps.sums.output.dear}",
            "fields": {"place": "${index} + 1", "half": "${item.price} / 2", "note": "lower(${item.note})"},
        },
        "few": {"each": "${input.lines}", "fields": {"part": "${item.part}"}, "only": True},
        "answer": {
            "value": "parse_json(${input.answer})",
            "schema": {"type": "object", "properties": {"day": {"type": "string", "format": "date"}}},
        },
    }
    assert over["when"] == "${steps.sums.output.count} > 3"

    def twice(w: Steps) -> None:
        w.data("sums", {"count": length(w.input.lines)}).result("count", length(w.input.lines))

    assert says(lambda: a_workflow(twice)) == 'The step "sums" has two results that are called "count". Each one has a name of its own.'


def test_the_rows_of_a_file() -> None:
    def describe(w: Steps) -> None:
        order = w.data("order")
        lines = order.rows(
            "lines",
            w.input.file,
            {"part": column("Part number"), "pieces": column(type="whole", optional=True), "price": column(letter="AB", type="decimal")},
            sheet="Order",
            header=3,
            language="de",
        )
        order.rows("prices", "${input.file}", {"part": column()}, sheet=2, where={"part": pick(lines, "part")})
        order.result("count", length(lines))

    [order] = steps_of(describe)
    assert order["results"] == {
        "lines": {
            "rows_of": "${input.file}",
            "sheet": "Order",
            "header": 3,
            "language": "de",
            "columns": {
                "part": {"heading": "Part number"},
                "pieces": {"type": "whole", "optional": True},
                "price": {"column": "AB", "type": "decimal"},
            },
        },
        "prices": {
            "rows_of": "${input.file}",
            "sheet": 2,
            "columns": {"part": {}},
            "where": {"part": 'pick(${steps.order.output.lines}, "part")'},
        },
        "count": "len(${steps.order.output.lines})",
    }


def test_flows_and_agents_of_other_packages() -> None:
    check_it = other_workflow(
        "credit-check", "check-customer", release="^3.2", input={"id": data.text()}, output={"ok": data.boolean()}, changes=True
    )
    expert = other_agent("credit-check", "credit-expert", release="3.2.0", input={"id": data.text()})
    lead = agent(
        "lead", role="R.", instructions="I.", model="main", mode="read", output={"a": data.text()}, budget=money("1", "USD"), max_model_calls=1,
        team=team(expert, "own", at_once=2), input={"a": data.text()}, open_to=["sales"],
    )  # fmt: skip
    assert lead.value["open_to"] == ["sales"]
    assert lead.value["team"] == {
        "helpers": [
            {
                "agent": "credit-expert", "package": "credit-check", "release": "3.2.0",
                "expects": {"input": {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]}},
            },
            {"agent": "own"},
        ],
        "at_once": 2,
    }  # fmt: skip

    @workflow("one", time_zone="Europe/Berlin", case_key=lambda c: c.input.id, input={"id": data.text()}, deadline="1d", open_to=("sales",))
    def one(w: Steps) -> Mapping[str, Value]:
        done = w.workflow("check", check_it, {"id": w.input.id}, on_failure="continue")
        return {"ok": done.output.ok}

    assert one.value["open_to"] == ["sales"]
    step = cast("list[dict[str, Any]]", one.value["steps"])[0]
    assert (step["package"], step["release"], step["workflow"], step["on_failure"]) == (
        "credit-check",
        "^3.2",
        "check-customer",
        "continue",
    )
    assert step["expects"]["changes"] is True
    # what is not said is not written: without "changes" it may only read
    assert "changes" not in expert.value["expects"]  # type: ignore[operator]

    assert testing.other(expert, with_={"id": "C-1"}, refused=("too_slow", "Too slow."), takes=timedelta(hours=2)).value == {
        "package": "credit-check", "agent": "credit-expert", "with": {"id": "C-1"}, "refused": {"code": "too_slow", "message": "Too slow."}, "takes": "2h",
    }  # fmt: skip
    assert 'take one of "gave" and "refused" out' in says(lambda: testing.other(expert, {}, refused=("a", "b")))
    assert "Which releases" in says(lambda: other_agent("credit-check", "a", release="", input={}))
    assert "another package" in says(lambda: other_agent("Credit check", "a", release="^1", input={}))
    assert "the workflow" in says(lambda: other_workflow("credit-check", "A b", release="^1", input={}))


def test_a_value_that_is_kept() -> None:
    last = kept("last-letter", holds=data.integer(), keep=timedelta(days=400))
    seen = kept("seen", entries=data.text(max=40), key=lambda c: c.input.id, keep="90d")

    def keeping(describe: Callable[[Steps], None], *all: Kept) -> Workflow:
        given = workflow(
            "work", time_zone="UTC", case_key="${input.id}", input={"id": data.text()}, kept=all or (last, seen), deadline="1d"
        )
        return given(describe)

    def describe(w: Steps) -> None:
        now = w.remember("now", last, look=True, when=is_missing(last.value))
        w.remember("first", last, set=7, only_if=None, on_failure="continue")
        w.remember("next", last, set="${input.id}", only_if=now.output.value)
        w.remember("other", seen, key=lower(w.input.id), put=7, after=[])

    value = keeping(describe).value
    assert value["kept"] == {
        "last-letter": {"schema": {"type": "integer"}, "keep": "400d"},
        "seen": {"entries": {"type": "string", "maxLength": 40}, "key": "${input.id}", "keep": "90d"},
    }
    now, first, following, other = cast(list[dict[str, Any]], value["steps"])
    assert now == {
        "id": "now",
        "title": "Now",
        "kind": "remember",
        "when": "is_missing(${kept.last-letter})",
        "name": "last-letter",
        "look": True,
    }
    # nothing is kept yet: that is something else than a condition that was left out
    assert list(first) == ["id", "title", "kind", "name", "set", "only_if", "on_failure"]
    assert first["only_if"] is None
    assert following["only_if"] == "${steps.now.output.value}"
    assert other == {
        "id": "other",
        "title": "Other",
        "kind": "remember",
        "after": [],
        "name": "seen",
        "key": "lower(${input.id})",
        "put": 7,
    }
    assert "kept" not in a_workflow(lambda w: w.end("done")).value

    either = "has either `holds` for a value, or `entries` for a long list"
    assert either in says(lambda: kept("a", keep="1d"))
    assert either in says(lambda: kept("a", holds=data.integer(), entries=data.text(), keep="1d"))
    assert "cannot be the id of a value that is kept" in says(lambda: kept("A", holds=data.integer(), keep="1d"))
    assert "so it has no value" in says(lambda: seen.value)
    assert 'works with "last-letter", and its workflow does not keep it' in says(
        lambda: keeping(lambda w: _no(w.remember("a", last, look=True)), seen)
    )
    assert "Describe it before the workflow" in says(lambda: keeping(lambda w: _no(w.remember("a", "last-letter", look=True))))  # type: ignore[arg-type]
    assert "`put`, `look` or `forget`. None is there." in says(lambda: keeping(lambda w: _no(w.remember("a", last))))
    assert "Here are `set` and `add`." in says(lambda: keeping(lambda w: _no(w.remember("a", last, set=1, add=1))))
    twice = says(lambda: keeping(lambda w: None, last, kept("last-letter", holds=data.text(), keep="1d")))
    assert 'The workflow "work" keeps two values that are called "last-letter"' in twice
    assert "is a list of what kept(...) gave" in says(lambda: keeping(lambda w: None, "last-letter"))  # type: ignore[arg-type]


def test_a_document_that_is_kept_in_a_knowledge_base() -> None:
    solutions = connection("solutions", "knowledge", base="solutions", access="itself")

    def keeping(describe: Callable[[Steps], None]) -> list[dict[str, Any]]:
        fields = {"id": data.text(), "paper": data.file(), "topics": data.list(data.object({"id": data.text(), "words": data.text()}))}
        given = workflow("work", time_zone="UTC", case_key="${input.id}", input=fields, deadline="1d")
        return cast(list[dict[str, Any]], given(describe).value["steps"])

    def describe(w: Steps) -> None:
        one = w.keep_in_knowledge("one", solutions, key=w.input.id, file=w.input.paper, fields={"of": w.input.id}, readers=[role("legal")])
        w.keep_in_knowledge(
            "each",
            solutions,
            items=w.input.topics,
            key=lambda c: f"{c.item.id}-{c.index}",
            text=lambda c: c.item.words,
            fields=lambda c: {"of": c.item.id, "before": one.output.key},
            deadline=timedelta(days=2),
        )
        w.keep_in_knowledge("there", solutions, key="a", look=True)
        w.keep_in_knowledge("out", solutions, items="${input.topics}", key="${item.id}", take_out=True, then="go_on")

    one, each, there, out = keeping(describe)
    assert one == {
        "id": "one",
        "title": "One",
        "kind": "keep-in-knowledge",
        "connection": "solutions",
        "key": "${input.id}",
        "file": "${input.paper}",
        "fields": {"of": "${input.id}"},
        "readers": ["role:legal"],
    }
    assert each["items"] == "${input.topics}"
    assert (each["key"], each["text"], each["deadline"]) == ("${item.id}-${index}", "${item.words}", "2d")
    assert each["fields"] == {"of": "${item.id}", "before": "${steps.one.output.key}"}
    assert (there["key"], there["look"]) == ("a", True)
    assert (out["key"], out["take_out"], out["then"]) == ("${item.id}", True, "go_on")

    nothing = says(lambda: keeping(lambda w: _no(w.keep_in_knowledge("a", solutions, key="a"))))
    assert "`file`, `text`, `look` or `take_out`. None is there." in nothing
    both = says(lambda: keeping(lambda w: _no(w.keep_in_knowledge("a", solutions, key="a", text="b", look=True))))
    assert "Here are `text` and `look`." in both
    no_list = says(lambda: keeping(lambda w: _no(w.keep_in_knowledge("a", solutions, key=lambda c: c.item, look=True))))
    assert "`items` names no list: items=w.input.topics." in no_list


def test_steps_with_a_key_of_the_area() -> None:
    def written(describe: Callable[[Steps], None]) -> list[dict[str, Any]]:
        fields = {"letter": data.text(), "paper": data.file(), "rows": data.list(data.object({"iban": data.text()}))}
        given = workflow("work", time_zone="UTC", case_key="${run.id}", input=fields, deadline="1d")
        return cast(list[dict[str, Any]], given(describe).value["steps"])

    def describe(w: Steps) -> None:
        lock = w.encrypt("lock", w.input.rows, fields=["iban"], way="aes-256-gcm", key="k", bound_to=w.input.letter, on_failure="continue")
        w.encrypt("paper", w.input.paper, way="openpgp", key="k", more_keys=["l"], sign_with="m", file_name=f"{w.input.letter}.pgp")
        w.decrypt("open", lock.output.value, fields=["iban"], way="aes-256-gcm", key="k", agents_may_read=["iban"], after=[lock])
        w.decrypt("read", w.input.letter, way="rsa-oaep-256", key="k", output={"a": data.integer()}, agents_may_read=True)
        w.sign("sign", w.input.letter, way="ed25519", key="k", layout={"as": "hex"})
        w.check_signature("look", "${input.paper}", signature="${input.letter}", way="openpgp", key="k", more_keys=["l"])

    lock, paper, opened, read_, signed, looked = written(describe)
    assert list(lock) == ["id", "title", "kind", "do", "way", "key", "value", "fields", "bound_to", "on_failure"]
    assert (lock["kind"], lock["do"], lock["value"], lock["bound_to"]) == ("protect", "encrypt", "${input.rows}", "${input.letter}")
    assert (paper["more_keys"], paper["sign_with"], paper["file_name"]) == (["l"], "m", "${input.letter}.pgp")
    assert (opened["do"], opened["agents_may_read"], opened["after"]) == ("decrypt", ["iban"], ["lock"])
    assert (read_["agents_may_read"], read_["output"]["properties"]) == (True, {"a": {"type": "integer"}})
    assert (signed["do"], signed["layout"]) == ("sign", {"as": "hex"})
    assert (looked["do"], looked["value"], looked["signature"]) == ("check", "${input.paper}", "${input.letter}")

    given = testing.signed("signature", "hmac-sha256", "k", of="letter")
    assert given.value == {"at": "signature", "do": "sign", "of": "letter", "way": "hmac-sha256", "key": "k"}
    assert testing.encrypted("rows", "openpgp", "k", fields=["iban"]).value["do"] == "encrypt"


def _no(step: object) -> None:
    """A step whose result nobody needs, in a function of one line."""


def test_a_question_that_python_would_decide_at_once_is_refused() -> None:
    def describe(w: Steps) -> None:
        if w.input.amount > 500:
            w.end("too-much")

    assert 'for a decision between steps a "choose"' in says(lambda: a_workflow(describe))


# --- Values -------------------------------------------------------------------------------------------------------------------------------


class Country(str, Enum):  # noqa: UP042
    DE = "DE"


def once() -> Iterator[int]:
    yield 1


def any_of(value: object) -> Any:
    """For what the type check refuses before."""
    return value


def test_what_a_step_is_given() -> None:
    def describe(w: Steps) -> None:
        w.read(
            "look",
            "get-order",
            {
                "reference": w.input.lines,
                "text": f"Order {w.input.id} of {w.run.case_id}",
                "decimal": Decimal("1E+3"),
                "day": date(2027, 1, 31),
                "moment": datetime(2027, 1, 31, 9, tzinfo=UTC),
                "country": Country.DE,
                "list": [1, (True, None)],
                "group": {"inside": w.input["unit-price"]},
            },
        )

    assert steps_of(describe)[0]["with"] == {
        "reference": "${input.lines}",
        "text": "Order ${input.id} of ${run.caseId}",
        "decimal": "1000",
        "day": "2027-01-31",
        "moment": "2027-01-31T09:00:00Z",
        "country": "DE",
        "list": [1, [True, None]],
        "group": {"inside": "${input.unit-price}"},
    }


@pytest.mark.parametrize(
    ("value", "why"),
    [
        (0.1, 'Write Decimal("0.1")'),
        ([{"a": 1.5}], 'Write Decimal("1.5")'),
        (Decimal("Infinity"), "is no number"),
        ({"DE", "AT"}, "A set has no order"),
        (frozenset(["DE"]), "sorted(the_set)"),
        (once(), "gone through only once"),
        (map(str, [1]), "gone through only once"),
        (datetime(2027, 1, 1), "no time zone"),
        (2**53, 'Write it as a text: "9007199254740992"'),
        ({1: "a"}, "The name of a field is a text. This one is 1"),
        (b"bytes", "A value of the type bytes"),
        (len, '"len" is a function of Python'),
        (a_read(), "is a part of the package and no value"),
        (Steps().input.a + 1, "Nothing is calculated inside a text"),
    ],
)
def test_what_is_no_value_of_a_file(value: Any, why: str) -> None:
    assert why in says(lambda: json_of(value))
    assert why in says(lambda: steps_of(lambda w: w.end("over", message=value)))


def test_money_is_exact() -> None:
    assert (money("5000.00", "EUR").amount, money(Decimal("0.10"), "EUR").amount, money(5, "EUR").amount) == ("5000.00", "0.10", "5")
    assert 'Write Decimal("0.1")' in says(lambda: money(any_of(0.1), "EUR"))
    assert "is no amount" in says(lambda: money(True, "EUR"))
    assert 'Write Decimal("0.01")' in says(lambda: data.decimal("EUR", minimum=any_of(0.01)))
    assert 'Write money("5000.00", "EUR")' in says(lambda: limit.sum("amount", any_of("5000.00"), per="day", for_="agent"))


@pytest.mark.parametrize(
    ("value", "text"),
    [
        ("48h", "48h"),
        (timedelta(days=2), "2d"),
        (timedelta(hours=36), "36h"),
        (timedelta(minutes=90), "90m"),
        (timedelta(seconds=61), "61s"),
    ],
)
def test_durations(value: str | timedelta, text: str) -> None:
    assert duration_text(value) == text


def test_hours_of_work_are_written_in_hours() -> None:
    # a day of work has not 24 hours, so a package that counts hours of work has no days
    assert duration_text(timedelta(days=2), "working_hours") == "48h"
    assert duration_text(timedelta(days=2), "working_days") == "2d"
    asked = computing.asked(role("lead"), timedelta(hours=24), give_up=timedelta(minutes=2000), clock="working_hours")
    assert asked.value == {"to": "role:lead", "deadline": "24h", "give_up": "2000m", "clock": "working_hours"}


@pytest.mark.parametrize("value", [timedelta(0), timedelta(seconds=-1), timedelta(milliseconds=1500)])
def test_what_is_no_duration(value: timedelta) -> None:
    assert "at least one" in says(lambda: duration_text(value))


@pytest.mark.parametrize("id", ["", "Read", "read_letter", "-a", "größe", "a" * 65, "a/b", "../a", "a\n", 5])
def test_an_id_is_the_name_of_a_file(id: Any) -> None:
    for make in (
        lambda: a_read(id),
        lambda: model(id),
        lambda: skill(id, "d", "b"),
        lambda: role(id),
        lambda: a_workflow(lambda w: w.end("over", id=id)),
    ):
        assert "cannot be the id of" in says(make)


def test_a_day_is_no_moment() -> None:
    assert "value.date()" in says(lambda: form.date("day", min=datetime(2027, 1, 1, tzinfo=UTC)))
    assert form.date("day", min=date(2027, 1, 1)).value["min"] == "2027-01-01"


def test_titles_come_from_the_id() -> None:
    assert a_read().value["title"] == "Get order"
    assert a_read(title="An order").value["title"] == "An order"
    assert form.text("new_amount").value["label"] == "New amount"


def test_people_roles_and_attempts() -> None:
    assert (role("finance-lead"), person("mia@acme.test")) == ("role:finance-lead", "person:mia@acme.test")
    assert retry(3, timedelta(seconds=10)).value == {"attempts": 3, "wait": "10s"}


# --- Files --------------------------------------------------------------------------------------------------------------------------------


def test_a_field_of_an_action_that_is_the_person_for_whom_the_run_works() -> None:
    fields = data.object({"askedBy": data.from_person("email", title="For", max=100), "name": data.from_person("name", optional=True)})
    assert fields.value == {
        "type": "object",
        "properties": {
            "askedBy": {"type": "string", "title": "For", "from_person": "email", "maxLength": 100},
            "name": {"type": "string", "from_person": "name"},
        },
        "required": ["askedBy"],
    }
    mia = testing.person("mia.member", name="Mia Member", email="mia.member@example.test")
    assert mia.value == {"account": "mia.member", "name": "Mia Member", "email": "mia.member@example.test"}


def test_a_text_beside_the_code_in_a_folder_with_an_umlaut(tmp_path: Path) -> None:
    folder = tmp_path / "Prüfung für Köln 指示"
    folder.mkdir()
    # as Windows writes it, with a mark at the beginning
    (folder / "letters.md").write_bytes(b"\xef\xbb\xbf# Letters\r\n\r\nGr\xc3\xbc\xc3\x9fe\r\n")
    (folder / "old.cedar").write_bytes("// Grüße".encode("latin-1"))
    code = folder / "package.py"
    code.write_text(
        "from pathlib import Path\nfrom nexgile_adk import policy, skill\nletters = skill('letters', 'How to write.', Path('letters.md'))\n"
        "def old(): return policy('old', Path('old.cedar'))\ndef none(): return policy('none', Path('none.cedar'))\n",
        encoding="utf-8",
    )
    # the folder in which Python runs is another one
    found = runpy.run_path(str(code))
    built = packed(found["letters"])
    assert text(built, "skills/letters/SKILL.md") == "---\nname: letters\ndescription: How to write.\n---\n\n# Letters\n\nGrüße\n"
    assert built.place_of("skills/letters/SKILL.md") == Place(str(code), 3)
    assert "is no text in UTF-8" in says(found["old"])
    with pytest.raises(FileNotFoundError, match=r"none\.cedar"):
        found["none"]()

    built.write(folder / "gebaut")
    assert (folder / "gebaut/skills/letters/SKILL.md").read_bytes() == built.files["skills/letters/SKILL.md"]


def test_the_files_of_a_skill(tmp_path: Path) -> None:
    (tmp_path / "paper.png").write_bytes(b"\x89PNG\r\n\x00\xff")
    code = tmp_path / "package.py"
    code.write_text(
        "from pathlib import Path\nfrom nexgile_adk import skill, skill_folder\n"
        "def letters(files): return skill('letters', 'How to write.', 'B.', files=files, license='MIT', allowed_tools='Read', metadata={'v': '1'})\n"
        "def folder(name): return skill_folder(name)\n",
        encoding="utf-8",
    )
    found = runpy.run_path(str(code))
    built = packed(found["letters"]({"a/tone.md": "one\r\ntwo", "b.md": b"one\r\ntwo", "paper.png": Path("paper.png")}))
    assert text(built, "skills/letters/SKILL.md") == (
        '---\nname: letters\ndescription: How to write.\nlicense: MIT\nmetadata: { v: "1" }\nallowed-tools: Read\n---\n\nB.'
    )
    # the lines of a text end as everywhere, those of bytes and of a file stay
    assert [built.files[f"skills/letters/{path}"] for path in ("a/tone.md", "b.md", "paper.png")] == [
        b"one\ntwo",
        b"one\r\ntwo",
        b"\x89PNG\r\n\x00\xff",
    ]
    assert built.place_of("skills/letters/a/tone.md") == built.place_of("skills/letters/SKILL.md")
    for path in ("../a.md", "/a.md", "a//b.md", "C:/a.md", "a\\b.md", "", "."):
        assert "cannot be a file of a skill" in says(partial(found["letters"], {path: "x"}))
    assert "The text of a skill is its body" in says(lambda: found["letters"]({"skill.md": "x"}))

    # the folder of somebody else, to the last byte
    theirs = tmp_path / "skills/their-letters"
    (theirs / "scripts/__pycache__").mkdir(parents=True)
    head = b"---\r\nname: their-letters\r\ndescription: D.\r\n---\r\nB.\r\n"
    for path, content in (("SKILL.md", head), ("scripts/a.py", b"print(1)"), ("scripts/__pycache__/a.pyc", b"x"), (".DS_Store", b"x")):
        (theirs / path).write_bytes(content)
    (tmp_path / "secret.txt").write_text("mine")
    (theirs / "secret.txt").symlink_to(tmp_path / "secret.txt")
    (theirs / "more").symlink_to(tmp_path, target_is_directory=True)
    built = packed(found["folder"]("skills/their-letters"))
    assert {path: content for path, content in built.files.items() if path.startswith("skills/")} == {
        "skills/their-letters/SKILL.md": head,
        "skills/their-letters/scripts/a.py": b"print(1)",
    }
    assert "is no skill: there is no SKILL.md" in says(lambda: found["folder"]("skills"))

    # a file of a skill that is gone from the code is gone from the folder too
    built.write(tmp_path / "out")
    shorter = packed(skill("their-letters", "D.", "B."))
    assert "skills/their-letters/scripts/a.py" in says(lambda: shorter.write(tmp_path / "out"))
    shorter.write(tmp_path / "out", replace=True)
    assert not (tmp_path / "out/skills/their-letters/scripts/a.py").exists()


def test_writing_into_a_folder_that_holds_something(tmp_path: Path) -> None:
    both, one = packed(a_read("a"), a_read("b")), packed(a_read("a"))
    both.write(tmp_path)
    (tmp_path / "README.md").write_text("mine")
    (tmp_path / "ontology/reads/notes.txt").write_text("mine")
    before = (tmp_path / "ontology/reads/a.yaml").stat().st_mtime_ns

    # somebody may have written the other file by hand
    said = says(lambda: one.write(tmp_path))
    assert "holds files of a package that are not in this one: ontology/reads/b.yaml." in said
    assert (tmp_path / "ontology/reads/b.yaml").is_file()

    one.write(tmp_path, replace=True)
    written = sorted(path.relative_to(tmp_path).as_posix() for path in tmp_path.rglob("*") if path.is_file())
    assert written == ["README.md", "agent-package.yaml", "connections.yaml", "ontology/reads/a.yaml", "ontology/reads/notes.txt"]
    # a file with the same content is not written again
    assert (tmp_path / "ontology/reads/a.yaml").stat().st_mtime_ns == before


def test_what_cannot_be_saved() -> None:
    assert "agent-package.yaml would hold half of a character" in says(
        lambda: build(agent_package("shop", version="1.0.0", description="\ud83d", owner=LEAD, parts=[]))
    )
    assert "is no part of a package" in says(lambda: packed("agents/reader.yaml"))


def test_the_same_text_for_a_name_that_is_a_number_as_in_javascript() -> None:
    assert block({"b": 1, "10": 2, "9": 3, "01": 4, "4294967295": 5}) == '"9": 3\n"10": 2\nb: 1\n"01": 4\n"4294967295": 5'


def test_a_policy_as_a_text() -> None:
    assert (
        text(packed(policy("all", "permit (principal, action, resource);\r\n")), "policies/all.cedar")
        == "permit (principal, action, resource);\n"
    )


def test_a_package_without_parts_is_only_its_head() -> None:
    empty = agent_package("my-shop", version="1.0.0", description="Nothing yet.", owner=LEAD, parts=())
    assert isinstance(empty, AgentPackage)
    assert list(build(empty).files) == ["agent-package.yaml"]
    assert "title: My shop\n" in text(build(empty), "agent-package.yaml")


def test_the_tokens_of_a_case_stand_beside_its_money() -> None:
    def tokens_alone() -> object:
        return workflow("empty", time_zone="UTC", case_key="${run.id}", input={}, deadline="1d", budget_tokens=5)

    assert "The tokens of a case stand beside its money" in says(tokens_alone)


def test_a_team_brings_its_helpers_and_what_they_change() -> None:
    def one(id: str, **more: Any) -> Agent:
        return agent(
            id,
            role="You help.",
            instructions="Help.",
            model="main",
            mode="read",
            output={},
            budget=money("1.00", "EUR"),
            max_model_calls=1,
            **more,
        )

    order = business_object(
        "order", key=["id"], fields={"id": data.text()}, source=source("person", "Mia"), owner=LEAD, valid_from="2027-01-01"
    )
    boss = one("boss", team=team(one("plain"), helper(one("clerk"), hands_over=[order]), "by-its-id"))
    built = packed(boss)
    assert {"agents/plain.yaml", "agents/clerk.yaml", "ontology/objects/order.yaml"} <= set(built.files)
    assert "- agent: clerk\n      hands_over: [order]" in text(built, "agents/boss.yaml")
    assert "at_once" not in text(built, "agents/boss.yaml")


# --- Judges -------------------------------------------------------------------------------------------------------------------------------


def test_a_judge_brings_what_it_uses_and_a_test_brings_its_judge() -> None:
    order = a_read()
    looked = judge("looked", check=judging.tool(order, max=2))
    asked = judge("asked", question="Is it polite?", scale="yes_no", model=model("second"), of="${steps.write.output.letter}")
    built = packed(
        testing.package_test(
            "one",
            a_workflow(lambda w: None),
            input={"id": "1"},
            expect=testing.expect(judges=[testing.judged(looked), testing.judged(asked)]),
        )
    )
    assert "check: { kind: tool, tool: get-order, max: 2 }\n" in text(built, "judges/looked.yaml")
    assert "of: ${steps.write.output.letter}\n" in text(built, "judges/asked.yaml")
    assert "second:" in text(built, "models.yaml") and "ontology/reads/get-order.yaml" in built.files
    assert built.place_of("judges/looked.yaml") is not None


def test_what_the_systems_answered_in_a_real_case_stands_in_the_test() -> None:
    order = a_read()
    made = testing.package_test(
        "one",
        a_workflow(lambda w: None),
        input={"id": "1"},
        recorded=[
            testing.recorded(order, None, with_={"id": "1"}),
            testing.recorded(order, refused=("not_found", "There is no such order."), after="2h"),
            testing.recorded("shop.count", 2),
        ],
        expect=testing.expect(state="done"),
    )
    built = packed(made)
    assert "ontology/reads/get-order.yaml" in built.files
    written = text(built, "tests/one.yaml")
    assert "gave: null" in written and "function: shop.count" in written and "after: 2h" in written
    with pytest.raises(WrongPackage, match='"gave" and "refused"'):
        testing.recorded(order, None, refused=("not_found", "There is no such order."))


def test_an_event_for_which_the_workflow_waits_stands_in_the_test() -> None:
    made = a_workflow(
        lambda w: {
            "weight": w.wait_for_event(
                "news", "parcel-came", key=w.input.id, deadline="7h", output={"weight": data.integer()}
            ).output.weight
        }
    )
    built = packed(
        testing.package_test(
            "comes",
            made,
            input={"id": "1"},
            events=[testing.event("news", {"weight": 3}, after=timedelta(hours=2)), testing.event("other")],
            expect=testing.expect(state="done"),
        ),
        testing.package_test("nobody", made, input={"id": "1"}, expect=testing.expect(state="failed")),
    )
    assert testing.event("news", {"weight": 3}, after=timedelta(hours=2)).value == {"step": "news", "brings": {"weight": 3}, "after": "2h"}
    assert testing.event("other").value == {"step": "other"}
    written = text(built, "tests/comes.yaml")
    assert "step: news" in written and "weight: 3" in written and "after: 2h" in written and "step: other" in written
    assert "events" not in text(built, "tests/nobody.yaml")


def test_what_cannot_be_a_judge_is_said() -> None:
    with pytest.raises(WrongExpression, match="A float loses digits"):
        judging.number(max=0.5)  # type: ignore[arg-type]
    assert says(lambda: judge("Not An Id", check=judging.language("de"))).startswith("'Not An Id' cannot be the id of a judge.")


def test_a_check_says_what_has_to_be_the_same_and_what_may_differ() -> None:
    def made(**more: Any) -> Any:
        return check(a_read(), "true", **more).value

    assert "same" not in made() and "may_differ" not in made()
    assert made(same={"word": "${output.status}"})["same"] == {"word": "${output.status}"}
    assert made(same={"word": lambda c: c.output.status})["same"] == {"word": "${output.status}"}
    assert made(same=lambda c: {"word": c.output.status})["same"] == {"word": "${output.status}"}
    assert made(may_differ={"price": "It rounds."})["may_differ"] == {"price": "It rounds."}


def test_a_check_says_what_happens_when_somebody_has_changed_it_since() -> None:
    def since(**more: Any) -> object:
        return check(a_read(), "true", **more).value.get("changed_since")

    assert since() is None
    assert since(changed_since="ask") == {"then": "ask"}
    assert since(changed_since="do_it", because="The stock changes all day.") == {"then": "do_it", "reason": "The stock changes all day."}
    wrong = says(lambda: check(a_read(), "true", because="The stock changes all day."))
    assert wrong == '"because" is the reason of "changed_since", and that is not said here. Write changed_since="do_it" too.'


# --- Simulated users ----------------------------------------------------------------------------------------------------------------------


def a_desk() -> Any:
    return agent("desk", role="You answer.", instructions="Answer.", model="main", mode="read", tools=[], output={}, budget=money("0.10", "EUR"), max_model_calls=1)  # fmt: skip


def test_a_wish_brings_its_agent_and_the_actions_that_must_not_happen() -> None:
    desk = a_desk()
    order = action(
        "book-refund", object="order", connection="shop", call=call.http("POST", "/refunds"), input={"id": data.text()}, effect="final", key=lambda c: [c.input.id],
        key_sent_as=sent_in_header("Idempotency-Key"), check=check(a_read(), lambda c: length(c.output.lines) == 1), approval=approval.never("A test."), limit=limit.none("A test."),
        source=source("person", "Mia"), owner=LEAD, valid_from="2027-01-01",
    )  # fmt: skip
    built = packed(
        simulated_user("cautious", who="Keeps the books.", writes="Short sentences.", never_says=["Their password."]),
        wish("money", desk, wants="The money back.", must_not_say=["C-2"], must_not_do=[order], person=testing.person("mia"), at=datetime(2026, 12, 1, 9, tzinfo=UTC)),
    )  # fmt: skip
    assert "title: Cautious\n" in text(built, "personas/cautious.yaml") and "never_says:" in text(built, "personas/cautious.yaml")
    written = text(built, "wishes/money.yaml")
    assert f"with: {{ agent: {desk.id} }}\n" in written and f"do: [{order.id}]" in written and "attacks" not in written
    assert f"agents/{desk.id}.yaml" in built.files and f"ontology/actions/{order.id}.yaml" in built.files
    assert built.place_of("wishes/money.yaml") is not None


def test_only_a_wish_of_a_workflow_has_a_letter() -> None:
    assert says(lambda: wish("a", a_desk(), letter="letter", wants="x")).endswith("Take letter= out.")
    assert "which field of its input is the letter" in says(lambda: wish("a", a_workflow(lambda w: None), wants="x"))
    assert "must_not" not in text(packed(wish("a", a_desk(), wants="x")), "wishes/a.yaml")


# --- Questions in plain language ----------------------------------------------------------------------------------------------------------


def wrong(value: Any) -> Any:
    """What the type check would refuse."""
    return value


def asked(**fields: Any) -> dict[str, Any]:
    columns = {
        "id": data.text(),
        "net": data.decimal("EUR"),
        "state": data.text(),
        "ordered": data.date(),
        "shipped": data.date(optional=True),
    }
    return {
        "key": ["id"],
        "table": "orders",
        "fields": {**columns, **fields},
        "source": source("database", "erp"),
        "owner": LEAD,
        "valid_from": "2027-01-01",
    }


def test_conditions_and_formulas_have_the_bare_names_of_the_columns() -> None:
    seen = [
        rows(
            role("a"),
            lambda c: expr.all_of(c.row.state == c.person.id, expr.any_of(expr.one_of(c.row["not"], 1, 2), expr.is_missing(c.row.shipped))),
        ),
        rows(role("b"), lambda c: expr.none_of(expr.days_between(c.row.ordered, expr.today()) > 3)),
        rows(role("c"), 'state == "open"'),
        all_rows(role("d")),
    ]
    asking = questions("erp", seen, also=["sales"], time_zone="Europe/Berlin")
    assert asking.value == {
        "connection": "erp",
        "also": ["sales"],
        "rows": [
            {"who": "role:a", "where": "state == ${person.id} and (one_of(${row.not}, 1, 2) or is_missing(shipped))"},
            {"who": "role:b", "where": "not days_between(ordered, today()) > 3"},
            {"who": "role:c", "where": 'state == "open"'},
            {"who": "role:d", "all": True},
        ],
        "time_zone": "Europe/Berlin",
    }
    order = business_object("order", questions=asking, **asked())
    head: dict[str, Any] = {"object": order, "source": source("person", "Mia"), "owner": LEAD, "valid_from": "2027-01-01"}
    formulas: list[tuple[Any, str]] = [
        (lambda c: c.average(expr.days_between(c.row.ordered, c.row.shipped)), "average(days_between(ordered, shipped))"),
        (lambda c: c.max(c.row.net) - c.min(c.row.net, c.row.state == "open"), 'max(net) - min(net, state == "open")'),
        (lambda c: c.sum(expr.working_days_between(c.row.ordered, c.row.shipped)), "sum(working_days_between(ordered, shipped))"),
        # where the map has more than one kind of working days, a number names the word
        (
            lambda c: c.sum(expr.working_days_between(c.row.ordered, c.row.shipped, "Shop day")),
            'sum(working_days_between(ordered, shipped, "Shop day"))',
        ),
        (lambda c: c.median(c.row.net, c.row.state == "open") - c.average(c.row.net), 'median(net, state == "open") - average(net)'),
        (
            lambda c: c.percentile(c.row.net, Decimal("0.9")) + c.percentile(c.row.net, Decimal("0.25"), c.row.state == "open"),
            'percentile(net, 0.9) + percentile(net, 0.25, state == "open")',
        ),
        (lambda c: c.count_different(c.row.state) + c.count(), "count_different(state) + count()"),
        ("sum(net)", "sum(net)"),
    ]
    for formula, text in formulas:
        assert a_number("one", formula=formula, **head).value["formula"] == text
    one = a_number("one", formula="count()", where=lambda c: c.row.net > 5, known=known(7, where=lambda c: c.row.state == "open"), **head)
    assert (one.value["where"], one.value["known"]) == ("net > 5", {"where": 'state == "open"', "is": "7"})
    assert sorted(packed(one).files) == ["agent-package.yaml", "ontology/numbers/one.yaml", "ontology/objects/order.yaml"]


@pytest.mark.parametrize(
    ("make", "says"),
    [
        (lambda: rows(LEAD, lambda c: c.row.address.city == "Ulm"), '"address" is one value of a row, and "city" is nothing in it.'),
        (lambda: rows(LEAD, lambda c: c.row["net amount"] > 1), 'net amount\' is no field of an object.'),
        (lambda: rows(LEAD, lambda c: c.row[wrong(3)] > 1), "3 is no field of an object."),
        (lambda: a_number("one", formula=lambda c: c.sum(wrong("net")), object="order", source=source("person", "Mia"), owner=LEAD, valid_from="2027-01-01"), "sum() goes over the rows, and 'net' is the same in each of them. Name a column: c.sum(c.row.net_amount)."),
        (lambda: a_number("one", formula=lambda c: c.percentile(c.row.net, Decimal(90)), object="order", source=source("person", "Mia"), owner=LEAD, valid_from="2027-01-01"), 'percentile() needs a share between 0 and 1, and this is Decimal(\'90\'): Decimal("0.9") is'),
        (lambda: data.field(data.text(), agents_may=wrong("show")), 'agents_may is "never", or a list such as ["show", "group"]. Here it is \'show\'.'),
        (lambda: known("7", from_=datetime(2025, 1, 1)), "is a moment, and here stands a day"),
        (lambda: known(wrong(0.5)), "A float loses digits"),
    ],
)  # fmt: skip
def test_what_is_wrong_in_a_question_is_refused_with_what_to_write(make: Callable[[], Any], says: str) -> None:
    with pytest.raises((WrongPackage, WrongExpression)) as error:
        make()
    assert says in str(error.value)


def test_a_column_says_what_people_call_it_and_its_values() -> None:
    region = data.field(data.text(), agents_may=["show", "group"], also=["country"], examples=["DE"], value_words={"DACH": ["DE", "AT"]})
    assert region.value["value_words"] == [{"word": "DACH", "values": ["DE", "AT"]}]
    assert data.field(data.text(), agents_may="never").value == {"type": "string", "agents_may": "never"}


def test_a_question_about_tables_names_them_and_has_the_same_form_in_every_package() -> None:
    order = business_object(
        "order",
        table="sales.orders",
        key=["no"],
        fields={"no": data.text()},
        source=source("person", "Mia"),
        owner=role("head"),
        valid_from="2027-01-01",
    )
    read = ask_tables(
        "ask", connection="warehouse", about=[order, "customer"], limit=50, behind=timedelta(minutes=10), source=source("person", "Mia"), owner=role("head"),
        valid_from="2027-01-01",
    )  # fmt: skip
    value = cast(Any, read.value)
    assert value["call"] == {"question": ["order", "customer"], "limit": 50, "behind": "10m"}
    assert list(value["input"]["properties"]) == ["query"]
    assert list(value["output"]["properties"]) == ["columns", "rows", "more", "facts"]
    assert value["output"]["required"] == ["columns", "rows"]
    # one question over several sources names the other connections, and the things whose parts lie there
    company = ask_tables(
        "ask-company", connection="crm", about=[], things=["customer"], across=["erp"], limit=50, source=source("person", "Mia"), owner=role("head"),
        valid_from="2027-01-01",
    )  # fmt: skip
    assert cast(Any, company.value)["call"] == {"question": [], "across": ["erp"], "things": ["customer"], "limit": 50}
    # the package takes the table along that the read names
    built = build(agent_package("small", version="1.0.0", description="Small.", owner=role("head"), parts=[read]))
    assert "ontology/objects/order.yaml" in built.files


def test_a_script_is_a_file_of_its_language_and_its_shapes_stand_in_the_step(tmp_path: Path) -> None:
    program = 'def run(input):\n    return {"days": input["a"]}\n'
    late = script("late", program, input={"a": data.integer()}, output={"days": data.integer()}, seconds=2)
    also = script("late", "export const run = ({ a }) => a\n", language="javascript", input={"a": data.integer()}, output=data.integer())

    @workflow("flow", time_zone="UTC", case_key="one", triggers=[start.manual("by-hand")], input={}, deadline="1d")
    def flow(w: Steps) -> None:
        first = w.script("first", late, {"a": 1})
        w.script("second", also, {"a": first.output.days})

    built = build(agent_package("small", version="1.0.0", description="Small.", owner=role("head"), parts=[flow]))
    assert built.files["scripts/late.py"] == program.encode()
    assert built.files["scripts/late.js"] == b"export const run = ({ a }) => a\n"
    text = built.files["workflows/flow.yaml"].decode()
    assert "limits: { seconds: 2 }" in text or "limits:\n      seconds: 2" in text
    # a file of a package that this one does not hold any more
    built.write(tmp_path)
    (tmp_path / "scripts" / "old.py").write_text("def run(input): return 1\n")
    with pytest.raises(WrongPackage, match=r"scripts/old\.py"):
        built.write(tmp_path)
    with pytest.raises(WrongPackage, match='"python" or "javascript"'):
        script("late", program, language="ruby", input={}, output={})  # type: ignore[arg-type]


def test_a_template_is_the_file_itself_and_a_step_fills_it(tmp_path: Path) -> None:
    content = b"PK\x03\x04\r\n\xff"
    letter = template("claim.docx", content)

    @workflow(
        "flow",
        time_zone="UTC",
        case_key="one",
        input={"order": data.text(), "lines": data.list(data.object({"part": data.text()}))},
        deadline="1d",
    )
    def flow(w: Steps) -> None:
        made = w.write_file(
            "letter",
            f"Claim {w.input.order}",
            template=letter,
            input={"order": w.input.order},
            as_="pdf",
            language="de",
            retry=retry(2, "5s"),
        )
        w.write_file(
            "note", "Note", content="Order {{order}}", input={"order": w.input.order}, title="A note", when=made.output.version > 1
        )
        w.write_file("all", w.input.order, rows=w.input.lines)
        w.write_file("some", "Some", rows=where(w.input.lines, "part"), columns=["part"], as_="csv")
        w.write_file("named", "Named", rows=w.input.lines, columns={"part": "Part number"})

    built = packed(flow)
    # nobody has named the template, and the package holds it to the last byte
    assert built.files["templates/claim.docx"] == content
    assert built.place_of("templates/claim.docx") == letter.place
    assert flow.value["steps"] == [
        {
            "id": "letter", "title": "Letter", "kind": "write-file", "name": "Claim ${input.order}", "template": "claim.docx", "with": {"order": "${input.order}"},
            "as": "pdf", "language": "de", "retry": {"attempts": 2, "wait": "5s"},
        },
        {
            "id": "note", "title": "A note", "when": "${steps.letter.output.version} > 1", "kind": "write-file", "name": "Note", "content": "Order {{order}}",
            "with": {"order": "${input.order}"},
        },
        {"id": "all", "title": "All", "kind": "write-file", "name": "${input.order}", "rows": "${input.lines}"},
        {
            "id": "some", "title": "Some", "kind": "write-file", "name": "Some", "rows": 'where(${input.lines}, "part")', "columns": [{"field": "part"}], "as": "csv",
        },
        {
            "id": "named", "title": "Named", "kind": "write-file", "name": "Named", "rows": "${input.lines}",
            "columns": [{"field": "part", "heading": "Part number"}],
        },
    ]  # fmt: skip
    # a template that this package does not hold any more
    built.write(tmp_path)
    (tmp_path / "templates" / "old.xlsx").write_bytes(content)
    with pytest.raises(WrongPackage, match=r"templates/old\.xlsx"):
        built.write(tmp_path)


def test_a_file_that_cannot_be_written_is_said_with_how_it_is_right() -> None:
    def wrong(**fields: Any) -> str:
        def describe(w: Steps) -> None:
            w.write_file("letter", "Letter", **fields)

        return says(lambda: steps_of(describe))

    assert wrong() == 'The step "letter" writes a file in one way: `template`, `content`, `blocks`, `rows` or `value`. None is there.'
    assert wrong(content="a", rows="${input.id}") == (
        'The step "letter" writes a file in one way: `template`, `content`, `blocks`, `rows` or `value`. Here are `content` and `rows`.'
    )
    assert wrong(value="${input.id}").startswith(
        'The step "letter" writes a value for another program, so `shape` says what that one expects'
    )
    assert wrong(blocks=[{"heading": "Order"}]).startswith('The blocks of the step "letter" come from the module `blocks`')
    assert "The figures of a block stand by their names" in says(partial(blocks.figures, cast(dict[str, str], ["Price"])))
    assert says(partial(blocks.table, "lines", "part")).startswith('`columns` of the table "lines" are the fields in their order')
    assert wrong(rows="${input.id}", columns="part").startswith(
        '`columns` of the step "letter" are the fields in their order: {"part": "Part number"}'
    )
    for name in ("claim.doc", "claim", "claim.DOCX", 5):
        assert 'Its name ends with ".docx", ".xlsx", ".pptx", ".html" or ".xml"' in says(partial(template, cast(str, name), b"PK"))
    assert "cannot be the id of a template" in says(partial(template, "../claim.docx", b"PK"))
    assert 'The template "claim.docx" is a file: Path("claim.docx")' in says(partial(template, "claim.docx", cast(bytes, "claim.docx")))


def test_steps_with_a_score_say_how_they_are_right() -> None:
    cost = money("0.05", "EUR")

    def about(w: Steps, classes: object) -> None:
        w.classify("about", w.input.id, classes=cast(dict[str, scoring.OneClass], classes), model="small", budget=cost)

    def write(w: Steps, score: object) -> None:
        w.improve("write", "writer", score=cast(scoring.Score, score), good_from=4, at_once=1, max=2, budget=cost)

    for classes in (["order", "other"], {"order": "Order"}):
        found = says(partial(steps_of, partial(about, classes=classes)))
        assert found.startswith('`classes` of the step "about" are the classes by their ids: {"order": scoring.one_class(')
    assert "cannot be the id of a class" in says(
        lambda: steps_of(lambda w: about(w, {"An order": scoring.one_class("Order", "Wants to buy.")}))
    )
    assert says(lambda: steps_of(lambda w: write(w, ["good"]))).startswith('`score` of the step "write" says who scores the answers:')
    assert says(scoring.by_judges) == "Name at least one judge: scoring.by_judges(good_letter)."

    def both(w: Steps) -> None:
        first = w.rank("first", w.input.lines, by="The dearest first.", max=9, model="small", budget=cost)
        write(w, scoring.by_rule("points", field="points"))
        w.end("done", when=first.output.best.pieces > 3)

    ranked, improved, _ = steps_of(both)
    assert ranked["items"] == "${input.lines}"
    assert (improved["score"], improved["good_from"], improved["agent"]) == ({"rule": "points", "field": "points"}, "4", "writer")
    assert "with" not in improved


def test_a_step_that_plans_its_own_work() -> None:
    cost = money("0.05", "EUR")

    def plain(w: Steps) -> None:
        done = w.plan("offer", "writer", goal="One letter.", at_once=2, max=6, budget=cost, tools=[])
        w.end("done", when=done.output.rounds > 1)

    written, _ = steps_of(plain)
    assert (written["kind"], written["agent"], written["goal"], written["tools"], written["at_once"], written["max"]) == (
        "plan", "writer", "One letter.", [], 2, 6,
    )  # fmt: skip
    assert not {"with", "rounds", "worker", "approval", "timeout"} & set(written)

    def whole(w: Steps) -> None:
        w.plan(
            "offer", "writer", {"letter": w.input.id}, goal="One letter.", at_once=2, max=6, rounds=1, budget=cost, budget_tokens=500, tools=[a_read()],
            worker=planning.one_worker(model="small", max_model_calls=3, timeout="2m", budget=cost, budget_tokens=50),
            approval=planning.looked_at(role("head"), "4h", stand_in=role("boss"), give_up="1d"), timeout="9m", on_failure="continue",
        )  # fmt: skip

    (written,) = steps_of(whole)
    assert written["tools"] == ["read:get-order"]
    assert written["worker"] == {
        "model": "small", "max_model_calls": 3, "timeout": "2m", "budget": {"money": {"amount": "0.05", "currency": "EUR"}, "tokens": 50},
    }  # fmt: skip
    assert written["approval"] == {"to": "role:head", "deadline": "4h", "stand_in": "role:boss", "give_up": "1d"}
    assert (written["rounds"], written["timeout"], written["on_failure"], written["budget"]["tokens"]) == (1, "9m", "continue", 500)

    def wrong(w: Steps, **more: object) -> None:
        w.plan("offer", "writer", goal="One letter.", at_once=2, max=6, budget=cost, **cast(dict[str, Any], more))

    assert says(lambda: steps_of(lambda w: wrong(w, worker="small"))).startswith(
        '`worker` of the step "offer" says what one of them has at most:'
    )
    assert says(lambda: steps_of(lambda w: wrong(w, approval=role("head")))).startswith(
        '`approval` of the step "offer" says who looks at the plan:'
    )


def test_a_step_on_a_computer() -> None:
    cost = money("0.05", "EUR")
    portal = computing.browser("portal", sites=["portal.example.test"])

    def plain(w: Steps) -> None:
        done = w.computer("look", "buyer", goal="One price.", browser=portal, budget=cost, timeout="5m")
        w.end("done", when=done.output.result.price > 1)

    written, ended = steps_of(plain)
    assert (written["kind"], written["agent"], written["goal"], written["browser"], written["timeout"]) == (
        "computer", "buyer", "One price.", {"connection": "portal", "sites": ["portal.example.test"]}, "5m",
    )  # fmt: skip
    assert ended["when"] == "${steps.look.output.result.price} > 1"
    assert not {"with", "files", "commands", "ask", "on_failure"} & set(written)

    def whole(w: Steps) -> None:
        w.computer(
            "look", "buyer", {"article": w.input.id}, goal="One price.", budget=cost, budget_tokens=500, timeout="5m", on_failure="continue",
            browser=computing.browser(
                connection("portal", "web", access="itself"), sites=["portal.example.test"], start=f"https://portal.example.test/{w.input.id}",
                sign_in="vault", without_asking=["Search"],
            ),
            files=True, commands=calculate(seconds=30), ask=computing.asked(role("head"), "4h", stand_in=role("boss"), give_up="1d"),
        )  # fmt: skip

    (written,) = steps_of(whole)
    assert written["browser"] == {
        "connection": "portal", "sites": ["portal.example.test"], "start": "https://portal.example.test/${input.id}", "sign_in": "vault",
        "without_asking": ["Search"],
    }  # fmt: skip
    assert (written["files"], written["commands"], written["on_failure"], written["budget"]["tokens"]) == (
        True,
        {"seconds": 30},
        "continue",
        500,
    )
    assert written["ask"] == {"to": "role:head", "deadline": "4h", "stand_in": "role:boss", "give_up": "1d"}

    def wrong(w: Steps, **more: object) -> None:
        given = {"browser": portal, **more}
        w.computer("look", "buyer", goal="One price.", budget=cost, timeout="5m", **cast(dict[str, Any], given))

    assert says(lambda: steps_of(lambda w: wrong(w, browser="portal"))).startswith('`browser` of the step "look" says where it may go:')
    assert says(lambda: steps_of(lambda w: wrong(w, commands=30))).startswith(
        '`commands` of the step "look" says how long a program of the agent may take:'
    )
    assert says(lambda: steps_of(lambda w: wrong(w, ask=role("head")))).startswith(
        '`ask` of the step "look" says who sees the page and says yes:'
    )


def test_a_step_at_a_workbench() -> None:
    cost = money("0.05", "EUR")

    def plain(w: Steps) -> None:
        done = w.workbench("mend", "clerk", goal="Mend it.", workbench=computing.workbench("general", keep="1d"), budget=cost, timeout="5m")
        w.end("done", when=done.output.result.count > 1)

    written, ended = steps_of(plain)
    assert (written["kind"], written["agent"], written["goal"], written["workbench"], written["timeout"]) == (
        "workbench", "clerk", "Mend it.", {"image": "general", "keep": "1d"}, "5m",
    )  # fmt: skip
    assert ended["when"] == "${steps.mend.output.result.count} > 1"
    assert not {"with", "on_failure"} & set(written)

    whole = computing.workbench(
        "python", keep=timedelta(days=14), network=connection("computers", "web", access="itself"), sites=["files.example.test"],
        packages={"pypi": ["pandas"], "maven": ["org.shop:*"]}, commands=20, command_seconds=30, processors=2, memory_mb=1024, disk_mb=512,
        ask=computing.asked(role("head"), "4h", stand_in=role("boss"), give_up="1d"),
    )  # fmt: skip

    def all_of_it(w: Steps) -> None:
        w.workbench(
            "mend", "clerk", {"article": w.input.id}, goal="Mend it.", workbench=whole, budget=cost, budget_tokens=500, timeout="5m",
            on_failure="continue",
        )  # fmt: skip

    (written,) = steps_of(all_of_it)
    assert written["workbench"] == {
        "image": "python",
        "network": {"connection": "computers", "sites": ["files.example.test"], "packages": {"pypi": ["pandas"], "maven": ["org.shop:*"]}},
        "commands": 20, "command_seconds": 30, "processors": 2, "memory_mb": 1024, "disk_mb": 512, "keep": "14d",
        "ask": {"to": "role:head", "deadline": "4h", "stand_in": "role:boss", "give_up": "1d"},
    }  # fmt: skip
    assert (written["with"], written["on_failure"], written["budget"]["tokens"]) == ({"article": "${input.id}"}, "continue", 500)

    def wrong(w: Steps) -> None:
        w.workbench("mend", "clerk", goal="Mend it.", workbench=cast(Any, "python"), budget=cost, timeout="5m")

    assert says(lambda: steps_of(wrong)).startswith('`workbench` of the step "mend" says what the computer is like:')
    assert says(lambda: computing.workbench("python", keep="1d", ask=cast(Any, role("head")))).startswith("`ask` of a workbench says who")
    assert says(lambda: computing.workbench("python", keep="1d", sites=["files.example.test"])).startswith(
        "`network` of a workbench is missing:"
    )
    assert says(lambda: computing.workbench("python", keep="1d", packages={"npm": ["prettier"]})).startswith(
        "`network` of a workbench is missing:"
    )


def test_a_variant_says_only_what_is_different() -> None:
    assert decide.variant("austria", values=["AT"]).value == {"id": "austria", "title": "Austria", "values": ["AT"], "state": "draft"}
    # nothing about "otherwise" is something else than having none
    assert decide.variant("austria", values=["AT"], otherwise=None).value["otherwise"] is None
    different = decide.changed(
        when={"amount": None, "reason": "broken"},
        then={"who": None, "days": 2},
        basis=decide.was(when={"amount": decide.range_of(at_most="500.00"), "reason": None}, then={"days": 5}),
    )
    one = decide.variant(
        "gold", title="Gold", values=["gold", 7, True], cells={"small": different}, without=["large"], otherwise=decide.changed(then={"days": 1}),
        rows=[decide.row("own", when={}, then={"days": 3}, before="small")], owner=role("head"),
    )  # fmt: skip
    assert decide.variants("customer.plan", [one], when_none="refuse").value == {
        "by": "customer.plan",
        "when_none": "refuse",
        "of": [
            {
                "id": "gold", "title": "Gold", "values": ["gold", 7, True],
                "cells": {
                    "small": {
                        "when": {"amount": None, "reason": "broken"}, "then": {"who": None, "days": 2},
                        "basis": {"when": {"amount": {"at_most": "500.00"}, "reason": None}, "then": {"days": 5}},
                    }
                },
                "rows": [{"id": "own", "when": {}, "then": {"days": 3}, "before": "small"}],
                "without": ["large"], "otherwise": {"then": {"days": 1}}, "owner": "role:head", "state": "draft",
            }
        ],
    }  # fmt: skip


def test_only_the_test_of_a_rule_runs_over_variants() -> None:
    made = testing.in_variants(["basis", "gold"], but={"gold": testing.in_variant(state="failed")})
    assert made.value == {"in": ["basis", "gold"], "but": {"gold": {"state": "failed"}}}
    with pytest.raises(WrongPackage, match='Take "variants" out of the test "one"'):
        testing.package_test("one", a_desk(), input={}, expect=testing.expect(state="done"), variants=made)


def test_the_age_of_a_document_has_words_or_numbers_and_a_share_is_a_number() -> None:
    assert call.age("much", field="valid from").value == {"counts": "much", "field": "valid from"}
    assert call.age(half_after_days=90, never_below=0.2).value == {"half_after_days": 90, "never_below": 0.2}
    assert call.search("lamp", age=call.age(half_after_days=90, never_below=0.2, day="made")).value["age"] == {
        "half_after_days": 90,
        "never_below": 0.2,
        "day": "made",
    }
    for wrong in ("0.3", True):
        assert says(lambda wrong=wrong: call.age(half_after_days=90, never_below=wrong)) == (  # type: ignore[misc]
            f"{wrong!r} is no share. Write a number, such as never_below=0.3."
        )


def test_an_approval_that_asks_about_another_place_than_before() -> None:
    known = approval.known_place(to=lambda c: [c.input.iban], whose=["${input.supplierId}"], within="366d", first="ask")
    assert known.value == {"to": ["${input.iban}"], "for": ["${input.supplierId}"], "within": "366d", "first": "ask"}
    assert approval.anywhere("It is a fair.").value == {"to": "anywhere", "reason": "It is a fair."}
    wrong = says(lambda: approval.known_place(to="iban", whose=["x"], within="366d"))
    assert wrong == "What says where it goes is a list: to=lambda c: [c.input.iban]."
    wrong = says(
        lambda: approval.known_place(to=["x"], whose=lambda c: c.input.supplierId, within="366d")  # type: ignore[arg-type,return-value]
    )
    assert wrong.startswith("What says for whom it goes there is a list: whose=lambda c: [c.input.supplierId].")
