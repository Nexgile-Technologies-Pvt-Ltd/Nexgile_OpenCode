"""A workflow: how a case is worked on, step by step.

The function under ``@workflow`` runs once, when the package is built, and describes the steps. It does not run for a case. So a loop of Python
makes many steps, and a decision about the case is a step of its own: ``choose``.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from enum import Enum
from types import TracebackType
from typing import ClassVar, Literal, NamedTuple, TypeAlias

from nexgile_adk._yaml import Json
from nexgile_adk.agents import Agent, AnswerSources, Calculate, sources_of
from nexgile_adk.blocks import Block, Columns, columns_of
from nexgile_adk.computing import Asked, Browser, Workbench
from nexgile_adk.content import Kind
from nexgile_adk.data import Fields, Shape, maybe_shape, shape_of
from nexgile_adk.entries import Action, Read, Rule
from nexgile_adk.errors import WrongPackage
from nexgile_adk.expr import Expr, Reference, RunReference, StepReference
from nexgile_adk.form import FormField
from nexgile_adk.keeping import Kept, kept_by
from nexgile_adk.mail import Mail
from nexgile_adk.others import OtherWorkflow
from nexgile_adk.outside import Outside
from nexgile_adk.part import (
    NEVER_BY,
    Amount,
    AnswerClock,
    Condition,
    Duration,
    Entry,
    Given,
    Money,
    Part,
    Place,
    Role,
    Used,
    Value,
    checked_id,
    duration_text,
    expression_text,
    json_of,
    list_of_values,
    maybe_amount,
    maybe_duration,
    maybe_expression,
    money_fields,
    place_of_caller,
    title_from,
    value_with,
    written,
)  # fmt: skip
from nexgile_adk.planning import LookedAt, OneWorker
from nexgile_adk.protecting import Layout, LockingWay, SigningWay
from nexgile_adk.resources import Connection, Model, Template
from nexgile_adk.scoring import OneClass, Score, SetRight
from nexgile_adk.scripts import Script
from nexgile_adk.start import Trigger

__all__ = [
    "Choose",
    "Column",
    "Data",
    "DecidesAbout",
    "Each",
    "Parallel",
    "Repeat",
    "Retry",
    "Step",
    "Steps",
    "Workflow",
    "column",
    "decides_about",
    "retry",
    "workflow",
]

StepValue: TypeAlias = dict[str, Json]
StepPath: TypeAlias = tuple[str | int, ...]
Input: TypeAlias = Mapping[str, Value]
OnFailure: TypeAlias = Literal["stop", "continue"]
StepCondition: TypeAlias = Expr | bool | str


class _Only(Enum):
    """`None` is something that a value can be compared with: there is none yet. So what is left out has a sign of its own."""

    LEFT_OUT = "left out"


@dataclass(frozen=True, slots=True)
class Retry:
    value: Mapping[str, Json]


def retry(attempts: int, wait: Duration, *, errors: Literal["before_effect", "any_error"] | None = None) -> Retry:
    """Trying again: ``retry(3, "10s")``. ``attempts`` counts the first one too, and the time between them doubles.

    Without ``errors``, only when it is proven that nothing has happened.
    """
    return Retry(written(attempts=attempts, wait=duration_text(wait), errors=errors))


class Step(StepReference):
    """A step of a workflow. What it gives stands in ``output``: ``letter.output.amount``."""

    __slots__ = ("_steps", "_value")

    def __init__(self, steps: Steps, value: StepValue) -> None:
        super().__init__(str(value["id"]))
        self._steps = steps
        self._value = value

    def _set(self, name: str, value: Json) -> None:
        """A field that is known later. What happens after a failure stays the last one."""
        last = self._value.pop("on_failure", None)
        self._value[name] = value
        if last is not None:
            self._value["on_failure"] = last

    def on_failure(self, then: OnFailure) -> Inside:
        """Steps for the case that this one has failed for good, and what comes after them.

        ::

            booked = w.action("book", book_refund, {"invoiceId": w.input.invoiceId})
            with booked.on_failure(then="stop"):
                w.ask("ask-finance", to=role("finance-lead"), ...)
        """
        if "on_failure" in self._value:
            raise WrongPackage(f'The step "{self.id}" says already what happens when it fails.')
        steps: list[StepValue] = []
        self._value["on_failure"] = {"steps": steps, "then": then}
        return Inside(self._steps, steps, f'"{self.id}".on_failure(...)')


class Inside:
    """A list of steps. What is written under ``with`` stands in it."""

    __slots__ = ("_list", "_name", "_place", "_steps", "_used")

    def __init__(self, steps: Steps, list: list[StepValue], name: str) -> None:
        self._steps = steps
        self._list = list
        self._name = name
        self._place = place_of_caller()
        self._used = False
        steps._inside.append(self)

    def __enter__(self) -> None:
        if self._used:
            raise WrongPackage(f"{self._name} is written already. All its steps stand under one `with`.")
        self._used = True
        self._steps._open.append(self._list)

    def __exit__(self, error: type[BaseException] | None, value: BaseException | None, trace: TracebackType | None) -> None:
        self._steps._open.pop()


class Choose(Step):
    """A step that takes one of several ways. ``when`` makes a branch, and ``otherwise`` is for the rest."""

    __slots__ = ("_branches",)

    def __init__(self, steps: Steps, value: StepValue, branches: list[StepValue]) -> None:
        super().__init__(steps, value)
        self._branches = branches

    def when(self, id: str, condition: StepCondition, *, title: str | None = None) -> Inside:
        """The first branch whose condition is true is taken."""
        steps: list[StepValue] = []
        self._branches.append(
            {"id": checked_id(id, "a branch"), "title": title_from(id, title), "when": expression_text(condition, Given()), "steps": steps}
        )
        return Inside(self._steps, steps, f'"{self.id}".when("{id}", ...)')

    def otherwise(self, *, title: str | None = None) -> Inside:
        """What happens when no branch fits. Write ``pass`` under it when nothing has to be done."""
        if "otherwise" in self._value:
            raise WrongPackage(f'The step "{self.id}" has an `otherwise` already.')
        steps: list[StepValue] = []
        self._set("otherwise", {**written(title=title), "steps": steps})
        return Inside(self._steps, steps, f'"{self.id}".otherwise()')


class Parallel(Step):
    """A step that does several things side by side. ``branch`` makes one of them."""

    __slots__ = ("_branches",)

    def __init__(self, steps: Steps, value: StepValue, branches: list[StepValue]) -> None:
        super().__init__(steps, value)
        self._branches = branches

    def branch(self, id: str, *, title: str | None = None) -> Inside:
        """All branches are done, side by side."""
        steps: list[StepValue] = []
        self._branches.append({"id": checked_id(id, "a branch"), "title": title_from(id, title), "steps": steps})
        return Inside(self._steps, steps, f'"{self.id}".branch("{id}")')


class _Loop(Step):
    __slots__ = ("_inside",)

    def __init__(self, steps: Steps, value: StepValue, inside: list[StepValue]) -> None:
        super().__init__(steps, value)
        self._inside = Inside(steps, inside, f'"{self.id}"')

    def __exit__(self, error: type[BaseException] | None, value: BaseException | None, trace: TracebackType | None) -> None:
        self._inside.__exit__(error, value, trace)

    def gives(self, output: Input) -> None:
        """What a round gives: ``each.gives({"refundId": booked.output.refundId})``. Outside of the loop, only this can be used."""
        self._set("output", json_of(output))


class Each(_Loop):
    """The steps for each item of a list. ``item`` is the one of this round, and ``index`` its place, from 0."""

    __slots__ = ()

    def __enter__(self) -> Each:
        self._inside.__enter__()
        return self

    @property
    def item(self) -> Reference:
        return Reference("item")

    @property
    def index(self) -> Reference:
        return Reference("index")


class Repeat(_Loop):
    """Steps that are done again ``until`` something is true."""

    __slots__ = ()

    def __enter__(self) -> Repeat:
        self._inside.__enter__()
        return self

    def until(self, condition: StepCondition) -> None:
        """True: this was the last round. It can use the steps of the round, so it stands after them."""
        self._value["until"] = expression_text(condition, Given())


class Column(NamedTuple):
    """One column of a table in a file. `column` makes it."""

    value: StepValue


def column(
    heading: str | None = None,
    *,
    letter: str | None = None,
    type: Literal["text", "whole", "decimal", "date", "time", "boolean"] | None = None,
    optional: bool | None = None,
) -> Column:
    """A column of a table in a file, for `Data.rows`.

    It is found by its ``heading``, which is the name of the field when nothing is said, or by its ``letter``: ``column(letter="C")``. ``type``
    says what stands in its cells: a text when nothing is said. A ``time`` is a day with a time by the clock of the workflow. A cell of an
    ``optional`` column may be empty, and the field is missing then.
    """
    return Column(written(heading=heading, column=letter, type=type, optional=optional or None))


class Data(Step):
    """A step that reshapes data. ``result`` and ``each`` write one result down, for the results after it and for later steps."""

    __slots__ = ("_results",)

    def __init__(self, steps: Steps, value: StepValue, results: StepValue) -> None:
        super().__init__(steps, value)
        self._results = results

    @property
    def item(self) -> Reference:
        """In the fields of `each`: the item that is calculated."""
        return Reference("item")

    @property
    def index(self) -> Reference:
        """In the fields of `each`: its place, from 0."""
        return Reference("index")

    def _write(self, name: str, value: Json) -> Reference:
        if name in self._results:
            raise WrongPackage(f'The step "{self.id}" has two results that are called "{name}". Each one has a name of its own.')
        self._results[name] = value
        return Reference("steps", self.id, "output", name)

    def result(self, name: str, value: Expr | str, *, holds: Fields | Shape | None = None) -> Reference:
        """One result with its name. ``holds`` says what is in it when nobody can know that, such as the value of a text of JSON.

        ::

            remarks = together.result("remarks", parse_json(order.output.remarks), holds={"gift": data.boolean()})
        """
        text = expression_text(value, Given())
        return self._write(name, text if holds is None else {"value": text, "schema": shape_of(holds)})

    def each(self, name: str, items: Expr | str, fields: Mapping[str, Expr | str], *, only: bool | None = None) -> Reference:
        """A list with fields that are calculated for each item. The item keeps its other fields, or holds ``only`` the new ones.

        ::

            lines = together.each("lines", where(everything, "price"), {"total": together.item.quantity * together.item.price})
        """
        calculated: StepValue = {field: expression_text(value, Given()) for field, value in fields.items()}
        return self._write(name, {"each": expression_text(items, Given()), "fields": calculated, **written(only=only)})

    def rows(
        self,
        name: str,
        file: Expr | str,
        columns: Mapping[str, Column],
        *,
        sheet: str | int | None = None,
        header: int | None = None,
        language: str | None = None,
        where: Mapping[str, Expr | str] | None = None,
    ) -> Reference:
        """The rows of an Excel or CSV file as a list, with a field for each column.

        ``sheet`` is its name, or its number among those that Excel shows, and ``header`` the number of the row with the headings. With
        ``language``, numbers that stand in the file as a text are read as it writes them: ``"de"`` for 1.234,50. A cell that is not what its
        column says stops the step, with its place. ``where`` takes only the rows in which these columns have this value, or one of this list:
        the others are passed over while the file is read, so it can have a million rows.

        ::

            lines = order.rows("lines", w.input.file, {"part": column("Part number"), "pieces": column(type="whole")}, sheet="Order")
            prices = order.rows("prices", w.input.prices, {"part": column(), "price": column(type="decimal")}, where={"part": pick(lines, "part")})
        """
        described: StepValue = {field: one.value for field, one in columns.items()}
        wanted: Json = None if where is None else {field: expression_text(value, Given()) for field, value in where.items()}
        rows_of = expression_text(file, Given())
        return self._write(name, written(rows_of=rows_of, sheet=sheet, header=header, language=language, columns=described, where=wanted))


class Steps:
    """What the function of a workflow is given. Each method adds a step behind those that are there.

    A step begins when the one before it is finished, unless ``after`` names others: ``after=[letter, invoice]``, or ``after=[]`` for at once.
    With ``when`` a step is skipped unless the condition is true. ``on_failure`` says what happens when a step has failed for good:
    ``"stop"``, ``"continue"``, or steps of its own, with `Step.on_failure`. Without a ``title``, the words of the id are taken.
    """

    def __init__(self, kept: Sequence[Kept] = ()) -> None:
        self._kept = kept
        self._list: list[StepValue] = []
        self._open = [self._list]
        self._inside: list[Inside] = []
        self._places: dict[str, Place] = {}
        self._used = Used()
        self._after_failure: list[StepValue] | None = None

    @property
    def input(self) -> Reference:
        """What the case was started with: ``w.input.invoiceId``."""
        return Reference("input")

    @property
    def run(self) -> RunReference:
        """The run: ``w.run.case_id``."""
        return RunReference()

    def _add(
        self,
        id: str,
        kind: str,
        title: str | None,
        description: str | None,
        after: Sequence[StepReference | str] | None,
        when: StepCondition | None,
        **more: object,
    ) -> StepValue:
        place = place_of_caller()
        checked_id(id, "a step")
        if other := self._places.get(id):
            raise WrongPackage(
                f'There are two steps "{id}" in this workflow: {other} and {place}. Every step has its own id, also inside other steps.'
            )
        self._places[id] = place
        names = None if after is None else [step.id if isinstance(step, StepReference) else step for step in after]
        value = written(
            id=id,
            title=title_from(id, title),
            description=description,
            kind=kind,
            after=names,
            when=maybe_expression(when, Given()),
            **more,
        )
        self._open[-1].append(value)
        return value

    # --- Work ---------------------------------------------------------------------------------------------------------------------------

    def agent(
        self,
        id: str,
        agent: Agent | str,
        input: Input | None = None,
        *,
        sources: AnswerSources | bool | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        retry: Retry | None = None,
        timeout: Duration | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """An agent works: ``letter = w.agent("read-letter", reader, {"letter": w.input.letter})``.

        ``sources`` holds for this step in place of what the file of the agent says: ``every_sentence(least="1")``, or ``False``.
        """
        held = sources_of(sources)
        for part in () if held is None else held.uses:
            self._used.id(part)
        return self._work(
            id, "agent", agent, input, title, description, after, when, retry, timeout, on_failure, None if held is None else held.value
        )

    def read(
        self,
        id: str,
        read: Read | str,
        input: Input | None = None,
        *,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        retry: Retry | None = None,
        timeout: Duration | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Something is read: ``invoice = w.read("invoice", get_invoice, {"invoiceId": w.input.invoiceId})``."""
        return self._work(id, "read", read, input, title, description, after, when, retry, timeout, on_failure)

    def rule(
        self,
        id: str,
        rule: Rule | str,
        input: Input | None = None,
        *,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """A rule decides: ``verdict = w.rule("decide", may_refund, {"amount": letter.output.amount})``."""
        return self._work(id, "rule", rule, input, title, description, after, when, None, None, on_failure)

    def action(
        self,
        id: str,
        action: Action | str,
        input: Input | None = None,
        *,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        retry: Retry | None = None,
        timeout: Duration | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Something is changed: ``booked = w.action("book", book_refund, {"invoiceId": w.input.invoiceId}, on_failure="stop")``."""
        return self._work(id, "action", action, input, title, description, after, when, retry, timeout, on_failure)

    def _work(
        self,
        id: str,
        kind: str,
        part: Part | str,
        input: Input | None,
        title: str | None,
        description: str | None,
        after: Sequence[StepReference | str] | None,
        when: StepCondition | None,
        retry: Retry | None,
        timeout: Duration | None,
        on_failure: OnFailure | None,
        sources: Mapping[str, Json] | None = None,
        connections: Mapping[str, str] | None = None,
    ) -> Step:
        named = {kind: self._used.id(part)}
        rest = {
            "sources": sources,
            "connections": connections,
            "with_": input,
            "retry": None if retry is None else retry.value,
            "timeout": maybe_duration(timeout),
            "on_failure": on_failure,
        }
        return Step(self, self._add(id, kind, title, description, after, when, **named, **rest))

    def workflow(
        self,
        id: str,
        workflow: Workflow | OtherWorkflow | str,
        input: Input | None = None,
        *,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        connections: Mapping[str, str] | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Another workflow runs, as a part of this one. One of another package stands here as `other_workflow` gave it.

        ``connections`` says which of several connections of the area it works with, where the area has more than one under a
        name of the package: ``{"supplier": "south"}``. Left out: those of this run, and of another package the usual ones.
        """
        if isinstance(workflow, OtherWorkflow):
            rest = {"connections": connections, "with_": input, "on_failure": on_failure}
            return Step(self, self._add(id, "workflow", title, description, after, when, **workflow.value, **rest))
        return self._work(id, "workflow", workflow, input, title, description, after, when, None, None, on_failure, connections=connections)

    def data(
        self,
        id: str,
        results: Mapping[str, Expr | str] | None = None,
        *,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Data:
        """Reshapes what is there: puts lists together, groups them, writes days and numbers in another form.

        It reads and changes nothing outside. Each result has a name, and a result that another one needs is written with `Data.result` or
        `Data.each`::

            together = w.data("together")
            everything = together.result("all", merge(order.output.lines, prices.output, "part = number", "left"))
            lines = together.each("lines", where(everything, "price"), {"total": together.item.quantity * together.item.price})
            together.result("plants", group_sum(lines, "plant", "total"))
            w.data("supplier-list", {"table": to_csv(together.output.lines, "part, total", ";", "de")})
        """
        value = self._add(id, "data", title, description, after, when)
        written_down: StepValue = {}
        value["results"] = written_down
        value.update(written(on_failure=on_failure))
        step = Data(self, value, written_down)
        for name, result in (results or {}).items():
            step.result(name, result)
        return step

    def script(
        self,
        id: str,
        script: Script,
        input: Input | None = None,
        *,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        retry: Retry | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """A script of the package runs in a sealed box: ``late = w.script("late", days_late, {"due": order.output.due, "came": order.output.came})``.

        It has no network and no secret. ``retry`` asks for a box again when there was none: a mistake of the script comes again each time.
        """
        self._used.id(script)
        says = script.shapes
        return Step(
            self,
            self._add(
                id, "script", title, description, after, when, language=says["language"], script=script.id, input=says["input"], with_=input, output=says["output"],
                limits=says.get("limits"), retry=None if retry is None else retry.value, on_failure=on_failure,
            ),
        )  # fmt: skip

    def write_file(
        self,
        id: str,
        name: Expr | str,
        *,
        template: Template | str | None = None,
        content: str | None = None,
        blocks: Sequence[Block] | None = None,
        rows: Expr | str | None = None,
        columns: Columns | None = None,
        value: Value | None = None,
        shape: Fields | Shape | None = None,
        amounts: Literal["text", "number"] | None = None,
        layout: Literal["readable", "compact"] | None = None,
        input: Input | None = None,
        as_: Literal["docx", "xlsx", "pptx", "pdf", "md", "txt", "csv", "html", "json", "jsonl", "xml"] | None = None,
        scripts: Literal[True] | None = None,
        pictures_from: Sequence[str] | None = None,
        language: str | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        retry: Retry | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Writes a file of Word, Excel or PowerPoint, a page of HTML, JSON or XML, a PDF, or a text. A program fills in the values, and no model does.

        It is made in one of five ways: from a ``template`` of the package, from ``content`` in Markdown, from ``blocks`` such as headings, figures
        and pictures, from ``rows``, a list that becomes a table, or from a ``value`` in the ``shape`` that another program expects::

            letter = w.write_file("letter", f"Letter to {w.input.supplier}", template=claim_letter, input={"order": w.input.order}, as_="pdf")
            w.write_file("note", "Note", content="The order {{order}} is claimed.", input={"order": w.input.order})
            w.write_file("table", "Parts", rows=w.input.lines, columns={"part": "Part number", "pieces": None}, as_="csv", language="de")
            w.write_file("page", "Order", blocks=[blocks.heading("Order {{order}}"), blocks.table("lines", ["part"])], input={"order": w.input.order, "lines": w.input.lines})
            w.write_file("data", "Order", value={"id": w.input.order}, shape={"id": data.text()})

        ``input`` fills the places of a template, of a text or of blocks. ``columns`` are the fields of an entry in their order, each with what stands above
        it, and all fields when it is left out. ``language`` says how numbers and days are written: ``"de"`` for 1.234,50. ``retry`` tries again
        when a PDF could not be made.

        A file of JSON has the fields of its ``shape`` in their order, and a value that does not fit is not written. ``amounts="number"`` writes 1234.50
        in place of "1234.50", ``layout="compact"`` writes everything in one line, and ``as_="jsonl"`` one line for each entry of a list.

        What runs in a page of HTML or loads something from outside is taken out. ``scripts=True`` keeps the scripts that stand in the template, and
        ``pictures_from`` names servers whose pictures can stand in the page with their address.

        The step gives ``file``, ``name`` and ``version``, and ``madeFrom`` beside a PDF: the file that it was made of. A file that is written again
        under the same name in the same case is its next version.
        """
        given = {"template": template, "content": content, "blocks": blocks, "rows": rows, "value": value}
        ways = [way for way, one in given.items() if one is not None]
        if len(ways) != 1:
            found = "None is there." if not ways else f"Here are {' and '.join(f'`{way}`' for way in ways)}."
            raise WrongPackage(f'The step "{id}" writes a file in one way: `template`, `content`, `blocks`, `rows` or `value`. {found}')
        if value is not None and shape is None:
            raise WrongPackage(
                f'The step "{id}" writes a value for another program, so `shape` says what that one expects: value=w.input.order, shape={{"id": data.text()}}.'
            )
        wrong = next((one for one in blocks or () if not isinstance(one, Block)), None)
        if wrong is not None:
            raise WrongPackage(
                f'The blocks of the step "{id}" come from the module `blocks`: [blocks.heading("Order {{{{order}}}}")]. This is {wrong!r}.'
            )
        html = written(scripts=scripts, pictures_from=None if pictures_from is None else list(pictures_from))
        return Step(
            self,
            self._add(
                id, "write-file", title, description, after, when, name=expression_text(name, Given()), template=self._used.id(template), content=content,
                blocks=None if blocks is None else [one.value for one in blocks], rows=maybe_expression(rows, Given()),
                columns=None if columns is None else columns_of(columns, f'the step "{id}"'), value=None if value is None else json_of(value),
                shape=None if shape is None else shape_of(shape), amounts=amounts, layout=layout, with_=input, as_=as_, html=html or None, language=language, retry=None if retry is None else retry.value, on_failure=on_failure,
            ),
        )  # fmt: skip

    def code(
        self,
        id: str,
        connection: Connection | str,
        function: str,
        version: str,
        input: Input | None = None,
        *,
        output: Fields | Shape,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        retry: Retry | None = None,
        timeout: Duration | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """A function of your own that only reads or calculates, in a worker. One that changes something is an action."""
        return Step(
            self,
            self._add(
                id, "code", title, description, after, when, connection=self._used.id(connection), function=function, version=version,
                output=shape_of(output), with_=input, retry=None if retry is None else retry.value, timeout=maybe_duration(timeout),
                on_failure=on_failure,
            ),
        )  # fmt: skip

    def classify(
        self,
        id: str,
        of: Value,
        *,
        classes: Mapping[str, OneClass],
        model: Model | str,
        budget: Money,
        budget_tokens: int | None = None,
        question: str | None = None,
        votes: int | None = None,
        set_right: SetRight | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        retry: Retry | None = None,
        timeout: Duration | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Says which class something belongs to, and how sure that is.

        ::

            about = w.classify("about", w.input.letter, classes={"order": scoring.one_class("Order", "Wants to buy."), ...}, model=small, ...)
            w.end("not-sure", when=about.output.score < Decimal("0.8"))

        ``of`` is what is looked at: a text or data. A model is asked several times, ``votes``, each time with the classes in another order, and
        the mean is the score. The step gives ``class``, ``score`` from 0 to 1, ``scores`` with every class, and ``reason``; with ``set_right``
        also ``said``, the score before it was set right. ``class`` is a word of Python, so it is written ``about.output["class"]``.
        """
        if not isinstance(classes, Mapping) or not all(isinstance(one, OneClass) for one in classes.values()):
            raise WrongPackage(
                f'`classes` of the step "{id}" are the classes by their ids: {{"order": scoring.one_class("Order", "The customer wants to buy something."), ...}}.'
            )
        return Step(
            self,
            self._add(
                id, "classify", title, description, after, when, of=json_of(of), question=question,
                classes=[{"id": checked_id(name, "a class"), **one.value} for name, one in classes.items()], model=self._used.id(model), votes=votes,
                set_right=None if set_right is None else set_right.value, budget=written(money=money_fields(budget), tokens=budget_tokens),
                retry=None if retry is None else retry.value, timeout=maybe_duration(timeout), on_failure=on_failure,
            ),
        )  # fmt: skip

    def rank(
        self,
        id: str,
        items: Expr | str,
        *,
        by: str,
        max: int,
        model: Model | str,
        budget: Money,
        budget_tokens: int | None = None,
        at_once: int | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        retry: Retry | None = None,
        timeout: Duration | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Puts a list in the order of what counts, with a score and a reason for each entry.

        ::

            urgent = w.rank("urgent", claims.output, by="First the claims where somebody cannot work.", max=100, model=small, ...)

        The step gives ``best``, the first one, and ``entries``: each with its ``place``, the ``entry``, its ``score`` and ``reason``, and
        ``before``, its place in the list that came. The order in which the list came does not matter. A list longer than ``max`` is an error.
        """
        return Step(
            self,
            self._add(
                id, "rank", title, description, after, when, items=expression_text(items, Given()), by=by, max=max, model=self._used.id(model), at_once=at_once,
                budget=written(money=money_fields(budget), tokens=budget_tokens), retry=None if retry is None else retry.value, timeout=maybe_duration(timeout),
                on_failure=on_failure,
            ),
        )  # fmt: skip

    def improve(
        self,
        id: str,
        agent: Agent | str,
        input: Input | None = None,
        *,
        score: Score,
        good_from: Amount,
        at_once: int,
        max: int,
        budget: Money,
        budget_tokens: int | None = None,
        without_gain: int | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        timeout: Duration | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Lets an agent answer several times until one answer is good enough, and hands on the best one.

        ::

            reply = w.improve("reply", writer, {"letter": w.input.letter}, score=scoring.by_judges(good_letter), good_from="4.5", at_once=2, max=6, ...)
            w.end("needs-a-person", when=reply.output.score < Decimal("4.5"))

        ``at_once`` answers side by side are one round. The next round gets the best one so far and what was missing in it. It stops when an
        answer reaches ``good_from``, after ``max`` answers, after ``without_gain`` rounds without a better one, or before the ``budget`` for all of
        it would be passed. The step gives ``best``, its ``score``, ``most``, ``stopped`` and ``answers``. The agent must be one that only reads.
        """
        if not isinstance(score, Score):
            raise WrongPackage(
                f'`score` of the step "{id}" says who scores the answers: scoring.by_judges(good_letter), or scoring.by_rule(...).'
            )
        for part in score.uses:
            self._used.id(part)
        return Step(
            self,
            self._add(
                id, "improve", title, description, after, when, agent=self._used.id(agent), with_=input, score=score.value, good_from=maybe_amount(good_from),
                at_once=at_once, max=max, without_gain=without_gain, budget=written(money=money_fields(budget), tokens=budget_tokens),
                timeout=maybe_duration(timeout), on_failure=on_failure,
            ),
        )  # fmt: skip

    def plan(
        self,
        id: str,
        agent: Agent | str,
        input: Input | None = None,
        *,
        goal: str,
        at_once: int,
        max: int,
        budget: Money,
        budget_tokens: int | None = None,
        tools: Sequence[Read | Action | Rule | str] | None = None,
        rounds: int | None = None,
        worker: OneWorker | None = None,
        approval: LookedAt | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        timeout: Duration | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Lets an agent plan its own work: it writes a list of jobs, workers do them side by side, and it puts the results together.

        ::

            offer = w.plan("offer", offer_writer, {"request": w.input.request}, goal="One offer with a line for each part of the request.",
                tools=[get_part, get_stock], at_once=8, max=40, budget=money("2.00", "EUR"))
            w.end("needs-a-person", when=none_of(offer.output.complete))

        At most ``at_once`` of ``max`` workers work at the same time. They are copies of the agent, and use only the ``tools`` that stand here, all
        of the agent when you leave them out. After each round it looks at the results and may change what is not done yet, ``rounds`` plans at
        most. `planning.one_worker` says what one of them has at most, and with `planning.looked_at` a person looks at the first plan. The
        ``budget`` holds for all of it. The step gives ``result``, ``complete``, ``missing``, ``stopped``, ``rounds`` and ``jobs``.
        """
        if worker is not None and not isinstance(worker, OneWorker):
            raise WrongPackage(
                f'`worker` of the step "{id}" says what one of them has at most: planning.one_worker(model=small, max_model_calls=8).'
            )
        if approval is not None and not isinstance(approval, LookedAt):
            raise WrongPackage(
                f'`approval` of the step "{id}" says who looks at the plan: planning.looked_at(by=role("sales-lead"), deadline="4h").'
            )
        for part in () if worker is None else worker.uses:
            self._used.id(part)
        return Step(
            self,
            self._add(
                id, "plan", title, description, after, when, agent=self._used.id(agent), goal=goal, with_=input,
                tools=None if tools is None else [self._used.ref(tool) for tool in tools], at_once=at_once, max=max, rounds=rounds,
                worker=None if worker is None else worker.value, approval=None if approval is None else approval.value,
                budget=written(money=money_fields(budget), tokens=budget_tokens), timeout=maybe_duration(timeout), on_failure=on_failure,
            ),
        )  # fmt: skip

    def computer(
        self,
        id: str,
        agent: Agent | str,
        input: Input | None = None,
        *,
        goal: str,
        browser: Browser,
        budget: Money,
        timeout: Duration,
        budget_tokens: int | None = None,
        files: Literal[True] | None = None,
        commands: Calculate | None = None,
        ask: Asked | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Lets an agent work on a computer of its own, as a person does who has only a page and no interface for programs.

        ::

            prices = w.computer("prices", buyer, {"supplier": "Nordwind Parts"}, goal="Fetch the price of every article.",
                browser=computing.browser(portal, sites=["portal.example.com"], sign_in="vault"),
                files=True, ask=computing.asked(role("purchasing"), "4h"), budget=money("1.00", "EUR"), timeout="15m")

        It is a sealed box. Its browser opens the sites of `computing.browser` and nothing else. With ``files`` it has a folder, whose files belong
        to the case at the end, and with ``commands=calculate(seconds=30)`` it writes small programs for them. `computing.asked` says who sees the
        page and says yes before something is sent, bought, deleted or accepted. Without it, the agent only reads. The step gives ``result``, the
        answer of the agent, and ``files``.
        """
        if not isinstance(browser, Browser):
            raise WrongPackage(
                f'`browser` of the step "{id}" says where it may go: computing.browser(portal, sites=["portal.example.com"]).'
            )
        if commands is not None and not isinstance(commands, Calculate):
            raise WrongPackage(f'`commands` of the step "{id}" says how long a program of the agent may take: calculate(seconds=30).')
        if ask is not None and not isinstance(ask, Asked):
            raise WrongPackage(f'`ask` of the step "{id}" says who sees the page and says yes: computing.asked(role("purchasing"), "4h").')
        for part in browser.uses:
            self._used.id(part)
        return Step(
            self,
            self._add(
                id, "computer", title, description, after, when, agent=self._used.id(agent), goal=goal, with_=input, browser=browser.value,
                files=files, commands=None if commands is None else commands.value, ask=None if ask is None else ask.value,
                budget=written(money=money_fields(budget), tokens=budget_tokens), timeout=duration_text(timeout), on_failure=on_failure,
            ),
        )  # fmt: skip

    def workbench(
        self,
        id: str,
        agent: Agent | str,
        input: Input | None = None,
        *,
        goal: str,
        workbench: Workbench,
        budget: Money,
        timeout: Duration,
        budget_tokens: int | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Lets an agent work at a computer of its own with a shell: it runs commands, writes files, installs packages and hands out what is finished.

        ::

            repaired = w.workbench("repaired", clerk, {"delivery": w.input.delivery}, goal="Repair the files that do not fit with a script.",
                workbench=computing.workbench("python", keep="14d", network=computers, packages={"pypi": ["pandas"]}),
                budget=money("2.00", "EUR"), timeout="30m")

        It is a sealed box that reaches only what `computing.workbench` names and what the area allows. People watch each command, stop it and take
        the workbench over. The files of the input lie in ``/work/given``. The step gives ``result``, the answer of the agent, and ``files``, what it
        has handed out. With ``repositories`` it also gives ``repositories``: what became of each, with its branch, its pull request and its checks.
        """
        if not isinstance(workbench, Workbench):
            raise WrongPackage(f'`workbench` of the step "{id}" says what the computer is like: computing.workbench("python", keep="14d").')
        for part in workbench.uses:
            self._used.id(part)
        return Step(
            self,
            self._add(
                id, "workbench", title, description, after, when, agent=self._used.id(agent), goal=goal, with_=input, workbench=workbench.value,
                budget=written(money=money_fields(budget), tokens=budget_tokens), timeout=duration_text(timeout), on_failure=on_failure,
            ),
        )  # fmt: skip

    def remember(
        self,
        id: str,
        what: Kept,
        *,
        key: Expr | str | None = None,
        set: Value = None,
        only_if: Value | _Only = _Only.LEFT_OUT,
        add: Value = None,
        put: Value = None,
        look: Value = None,
        forget: Value = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Works with one value that the workflow keeps from one run for the next one, at one moment, however many runs do it at the same time.

        It does one of these: ``set`` a new value, ``add`` to a number, ``put`` an entry into a list, ``look`` at it as it is now, or
        ``forget`` it::

            before = w.remember("seen-before", seen, put=w.input.print)
            w.end("done-already", when=before.output.wasThere)
            now = w.remember("now", last_letter, look=True)
            w.remember("keep-last", last_letter, set=w.input.number, only_if=now.output.value)

        ``set`` and ``add`` give ``value`` and ``before``, ``look=True`` gives ``value``, ``forget=True`` gives ``before``. With an entry of a
        list, ``put``, ``look`` and ``forget`` say in ``wasThere`` whether it was in it. With ``only_if``, a value that another run has
        changed meanwhile is not written over: the step fails. ``only_if=None``: only when there is no value yet. ``key`` says which one,
        when each key has a value of its own, and the one of `kept` when it is left out.
        """
        if not isinstance(what, Kept):
            raise WrongPackage(
                f'The step "{id}" works with something that the workflow keeps. Describe it before the workflow: '
                'last_letter = kept("last-letter", holds=data.integer(), keep="400d").'
            )
        if not any(one is what for one in self._kept):
            raise WrongPackage(
                f'The step "{id}" works with "{what.name}", and its workflow does not keep it. Name it in the workflow: kept=[...].'
            )
        ways = [name for name, value in (("set", set), ("add", add), ("put", put), ("look", look), ("forget", forget)) if value is not None]
        if len(ways) != 1:
            found = "None is there." if not ways else f"Here are {' and '.join(f'`{name}`' for name in ways)}."
            raise WrongPackage(f'The step "{id}" does one thing with "{what.name}": `set`, `add`, `put`, `look` or `forget`. {found}')
        value = self._add(id, "remember", title, description, after, when, name=what.name, key=maybe_expression(key, Given()), set=set)
        if not isinstance(only_if, _Only):
            value["only_if"] = json_of(only_if)
        value.update(written(add=add, put=put, look=look, forget=forget, on_failure=on_failure))
        return Step(self, value)

    def keep_in_knowledge(
        self,
        id: str,
        base: Connection | str,
        *,
        key: Reference | str | Callable[[Entry], Reference | str],
        items: Expr | str | None = None,
        file: Expr | str | Callable[[Entry], Expr] | None = None,
        text: Reference | str | Callable[[Entry], Reference | str] | None = None,
        look: Literal[True] | None = None,
        take_out: Literal[True] | None = None,
        name: Reference | str | Callable[[Entry], Reference | str] | None = None,
        fields: Mapping[str, Value] | Callable[[Entry], Mapping[str, Value]] | None = None,
        readers: Sequence[Role] | None = None,
        hide: Sequence[Kind] | None = None,
        then: Literal["wait", "go_on"] | None = None,
        deadline: Duration | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Puts a document into a knowledge base of the company, so that the next run finds it. The next one with the same ``key`` replaces it.

        It does one of these: a ``file`` of the case or a ``text`` in Markdown comes into the base, ``look=True`` looks whether the document is
        there, and ``take_out=True`` takes it out::

            solved = w.keep_in_knowledge("solved", solutions, key=f"ticket-{w.input.ticket}", text=w.input.solution, hide=["name", "email"])
            w.keep_in_knowledge("old-ones", solutions, items=w.input.outdated, key=lambda c: f"ticket-{c.item}", take_out=True)

        ``base`` is a connection of the kind ``knowledge``. The page of the base names the packages that may bring documents. Reading, viruses,
        hidden orders and the rules for content are checked as by hand, and the owner of the base says yes when the base asks for it. ``hide``
        says what is hidden before it is kept; of a file, its text is then kept. ``readers`` are the roles that may find it, and everybody who may
        search in the base when it is left out. The run waits until the document can be found, ``deadline`` at most, or goes on at once with
        ``then="go_on"``.

        With ``items``, the step does it for each entry of a list, in one change of the base and for at most 200 documents. ``key``, ``name``,
        ``file``, ``text`` and ``fields`` are then functions of the entry: ``c.item`` and ``c.index``.

        The step gives ``key``, ``wasThere``, and when it waits ``version`` and ``address``, which leads a person to it. A look gives ``isThere``,
        ``title``, ``version``, ``address`` and ``changedAt``. With ``items``, ``documents`` holds the same for each entry.
        """
        given: dict[str, object] = {"file": file, "text": text, "look": look, "take_out": take_out}
        ways = [way for way, value in given.items() if value is not None]
        if len(ways) != 1:
            found = "None is there." if not ways else f"Here are {' and '.join(f'`{way}`' for way in ways)}."
            raise WrongPackage(f'The step "{id}" does one thing with the knowledge base: `file`, `text`, `look` or `take_out`. {found}')
        if items is None and any(callable(value) for value in (key, name, file, text, fields)):
            raise WrongPackage(f'The step "{id}" has a function for each entry of a list, and `items` names no list: items=w.input.topics.')
        entry = Entry()
        return Step(
            self,
            self._add(
                id, "keep-in-knowledge", title, description, after, when, connection=self._used.id(base), items=maybe_expression(items, Given()),
                key=value_with(key, entry), name=value_with(name, entry), file=maybe_expression(file, entry), text=value_with(text, entry),
                look=look, take_out=take_out, fields=value_with(fields, entry), readers=readers, hide=hide, then=then,
                deadline=maybe_duration(deadline), on_failure=on_failure,
            ),
        )  # fmt: skip

    def encrypt(
        self,
        id: str,
        value: Expr | str,
        *,
        way: LockingWay,
        key: str,
        fields: Sequence[str] | None = None,
        more_keys: Sequence[str] | None = None,
        sign_with: str | None = None,
        layout: Layout | None = None,
        bound_to: Reference | str | None = None,
        file_name: Reference | str | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Encrypts a value, some fields of it, or a file, with a key of the area::

            rows = w.encrypt("lock", sums.output.people, fields=["iban"], way="aes-256-gcm", key="salary-table", bound_to=f"salaries {w.input.month}")
            w.encrypt("for-bank", table.output.file, way="openpgp", key="bank-pgp", sign_with="salary-pgp", file_name="Bank.csv.pgp")

        ``value`` is a text, a number, an object, a list or a file. ``fields`` names those of the object, or of each item of the list, that are
        encrypted: ``["iban"]``, or ``["bank.code"]`` for one inside another. ``way`` is ``aes-256-gcm`` when both sides have the same key,
        ``rsa-oaep-256`` for a public key, or ``openpgp``, the usual form for files. ``key`` is the name of a secret of the area. With ``openpgp``,
        ``more_keys`` can open it too, and ``sign_with`` signs it. ``bound_to`` is what it belongs to: it opens only when the same is said again.
        ``layout`` is that of a partner, and ``file_name`` the name of the new file.

        The step gives ``value``, or of a file ``file`` and ``name``. ``key`` says with which key, so it can be opened after the key was renewed too.
        """
        return self._protect(
            id, "encrypt", value, way, key, title, description, after, when, on_failure, more_keys=more_keys, fields=fields, sign_with=sign_with,
            layout=layout, bound_to=bound_to, file_name=file_name,
        )  # fmt: skip

    def decrypt(
        self,
        id: str,
        value: Expr | str,
        *,
        way: LockingWay,
        key: str,
        fields: Sequence[str] | None = None,
        signed_by: str | None = None,
        layout: Layout | None = None,
        bound_to: Reference | str | None = None,
        output: Fields | Shape | None = None,
        agents_may_read: Literal[True] | Sequence[str] | None = None,
        file_name: Reference | str | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Opens a value, some fields of it, or a file::

            salaries = w.decrypt("open", w.input.salaries, way="openpgp", key="salary-pgp", signed_by="provider-pgp", agents_may_read=["Personnel number"])
            w.data("sums").rows("people", salaries.output.file, {"number": column("Personnel number"), "gross": column("Gross", type="decimal")})

        What was in it is hidden: not in the record, not in the log, and people see it only with the right for it. An agent reads what
        ``agents_may_read`` names, and a sign in place of everything else: ``True`` for all of it, or fields; of a file, the headings of its columns.
        ``signed_by`` is the key that has to have signed a message of ``openpgp``: without a right signature nothing is opened. ``output`` is the
        shape of what stands in the text, when it is JSON.

        The step gives ``value``, or of a file ``file`` and ``name``, with ``key`` and, for ``signed_by``, ``signedBy``.
        """
        return self._protect(
            id, "decrypt", value, way, key, title, description, after, when, on_failure, fields=fields, signed_by=signed_by, layout=layout,
            bound_to=bound_to, output=None if output is None else shape_of(output), agents_may_read=agents_may_read, file_name=file_name,
        )  # fmt: skip

    def sign(
        self,
        id: str,
        value: Expr | str,
        *,
        way: SigningWay,
        key: str,
        fields: Sequence[str] | None = None,
        more_keys: Sequence[str] | None = None,
        layout: Layout | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Signs a value, each item of a list, or a file: ``signed = w.sign("seal", answer.output, way="ed25519", key="our-signature")``.

        An object is signed as JSON with its fields in the order of the alphabet and without spaces. With ``fields``, only these are signed, and
        each item of a list gets its signature in its field ``signature``. The step gives ``signature``, or the list as ``value``, and ``key``.
        """
        return self._protect(
            id, "sign", value, way, key, title, description, after, when, on_failure, more_keys=more_keys, fields=fields, layout=layout
        )  # fmt: skip

    def check_signature(
        self,
        id: str,
        value: Expr | str,
        *,
        way: SigningWay,
        key: str,
        signature: Expr | str | None = None,
        fields: Sequence[str] | None = None,
        more_keys: Sequence[str] | None = None,
        layout: Layout | None = None,
        file_name: Reference | str | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Looks whether a signature is right. A wrong one is no failure: the step says it, and the workflow decides::

            right = w.check_signature("is-right", w.input.receipt, signature=w.input.signature, way="hmac-sha256", key="bank-signature")
            w.end("refused", when=none_of(right.output.valid), state="failed", message="The signature of the bank is not right.")

        ``signature`` is a text or a file. A message of ``openpgp`` can have it inside, and items have it in their field ``signature``. The step
        gives ``valid``, ``problem`` when it is not, and ``signedBy``; of a list also ``wrong``, the places of the items that are not right.
        """
        return self._protect(
            id, "check", value, way, key, title, description, after, when, on_failure, more_keys=more_keys, fields=fields,
            signature=maybe_expression(signature, Given()), layout=layout, file_name=file_name,
        )  # fmt: skip

    def _protect(
        self,
        id: str,
        do: Literal["encrypt", "decrypt", "sign", "check"],
        value: Expr | str,
        way: str,
        key: str,
        title: str | None,
        description: str | None,
        after: Sequence[StepReference | str] | None,
        when: StepCondition | None,
        on_failure: OnFailure | None,
        *,
        bound_to: Reference | str | None = None,
        file_name: Reference | str | None = None,
        **more: object,
    ) -> Step:
        # in the order of the format, as the kit for TypeScript writes them
        texts = {"bound_to": value_with(bound_to, Given()), "file_name": value_with(file_name, Given())}
        said = {"do": do, "way": way, "key": key, "value": expression_text(value, Given()), "on_failure": on_failure, **more, **texts}
        order = (
            "do", "way", "key", "more_keys", "value", "fields", "signature", "sign_with", "signed_by", "layout", "bound_to", "output",
            "agents_may_read", "file_name", "on_failure",
        )  # fmt: skip
        return Step(self, self._add(id, "protect", title, description, after, when, **{name: said.get(name) for name in order}))

    # --- People and time ----------------------------------------------------------------------------------------------------------------

    def ask(
        self,
        id: str,
        *,
        to: Role,
        question: str,
        form: Sequence[FormField],
        deadline: Duration,
        stand_in: Role | None = None,
        give_up: Duration | None = None,
        clock: AnswerClock | None = None,
        never_by: Sequence[Value] | None = None,
        mail: Mail | None = None,
        outside: Outside | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """A person answers a question. The answers are the output of the step.

        After the ``deadline`` the ``stand_in`` is asked too, and after ``give_up`` the step fails. ``clock`` says which part of the time
        counts for them: all of it, or only ``"working_days"`` or ``"working_hours"`` of the area. ``mail`` is the email in your own words,
        and ``outside`` are people outside the company who may answer. With ``enough`` there, the output has two fields more: ``reached`` says
        whether enough have said yes, and ``answers`` what each of them has said. ``never_by`` are those who must not answer, because it is
        about them, by their email address: ``never_by=[c.input.employee]``.
        """
        return Step(
            self,
            self._add(
                id, "ask", title, description, after, when, to=to, question=question, form=[field.value for field in form],
                deadline=duration_text(deadline, clock), stand_in=stand_in, give_up=maybe_duration(give_up, clock), clock=clock,
                never_by=None if never_by is None else list_of_values(never_by, NEVER_BY), mail=None if mail is None else mail.value, outside=None if outside is None else outside.value, on_failure=on_failure,
            ),
        )  # fmt: skip

    def wait(
        self,
        id: str,
        for_: Duration,
        *,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Nothing happens for this long: ``w.wait("rest", "2d")``."""
        return Step(self, self._add(id, "wait", title, description, after, when, for_=duration_text(for_), on_failure=on_failure))

    def wait_until(
        self,
        id: str,
        moment: Expr | str,
        *,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Nothing happens until this day or moment: ``w.wait_until("morning", plan.output.day)``."""
        return Step(
            self, self._add(id, "wait", title, description, after, when, until=expression_text(moment, Given()), on_failure=on_failure)
        )

    def wait_for_event(
        self,
        id: str,
        event: str,
        *,
        key: Expr | str,
        deadline: Duration,
        output: Fields | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Step:
        """Something has to happen outside: ``w.wait_for_event("paid", "invoice-paid", key=w.input.invoiceId, deadline="14d")``.

        ``key`` says which event belongs to this case, and ``output`` what the event brings. After the ``deadline`` the step fails.
        """
        return Step(
            self,
            self._add(
                id, "wait", title, description, after, when, event=event, key=expression_text(key, Given()), deadline=duration_text(deadline),
                output=maybe_shape(output), on_failure=on_failure,
            ),
        )  # fmt: skip

    # --- Ways ---------------------------------------------------------------------------------------------------------------------------

    def choose(
        self,
        id: str,
        *,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Choose:
        """One of several ways is taken.

        ::

            allowed = w.choose("allowed")
            with allowed.when("yes", verdict.output.allowed):
                w.action("book", book_refund, {"invoiceId": w.input.invoiceId})
            with allowed.otherwise():
                w.end("refused")
        """
        value = self._add(id, "choose", title, description, after, when)
        branches: list[StepValue] = []
        value["branches"] = branches
        value.update(written(on_failure=on_failure))
        return Choose(self, value, branches)

    def parallel(
        self,
        id: str,
        *,
        at_once: int | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Parallel:
        """Several things are done side by side, at most ``at_once`` at the same time.

        ::

            both = w.parallel("look-around")
            with both.branch("invoice"):
                w.read("get-invoice", get_invoice, {"invoiceId": w.input.invoiceId})
            with both.branch("customer"):
                w.read("get-customer", get_customer, {"customerId": w.input.customerId})
        """
        value = self._add(id, "parallel", title, description, after, when)
        branches: list[StepValue] = []
        value["branches"] = branches
        value.update(written(at_once=at_once, on_failure=on_failure))
        return Parallel(self, value, branches)

    def each(
        self,
        id: str,
        items: Expr | str,
        *,
        at_once: int,
        max: int,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Each:
        """The same steps for each item of a list. A list of more than ``max`` items is an error, never a part of the work.

        ::

            with w.each("pay-all", found.output.invoices, at_once=1, max=100) as each:
                paid = w.action("pay", pay_invoice, {"invoiceId": each.item.invoiceId})
                each.gives({"paymentId": paid.output.paymentId})
        """
        value = self._add(id, "each", title, description, after, when, items=expression_text(items, Given()), at_once=at_once, max=max)
        steps: list[StepValue] = []
        value["steps"] = steps
        value.update(written(on_failure=on_failure))
        return Each(self, value, steps)

    def repeat(
        self,
        id: str,
        *,
        max: int,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
        on_failure: OnFailure | None = None,
    ) -> Repeat:
        """The same steps again, at most ``max`` times.

        ::

            with w.repeat("ask-again", max=3) as again:
                answer = w.ask("ask", ...)
                again.until(answer.output.ready)
        """
        value = self._add(id, "repeat", title, description, after, when, until="", max=max)
        steps: list[StepValue] = []
        value["steps"] = steps
        value.update(written(on_failure=on_failure))
        return Repeat(self, value, steps)

    def end(
        self,
        result: str,
        *,
        message: str | None = None,
        state: Literal["done", "failed"] | None = None,
        id: str | None = None,
        title: str | None = None,
        description: str | None = None,
        after: Sequence[StepReference | str] | None = None,
        when: StepCondition | None = None,
    ) -> None:
        """The case ends here, with a result in one word: ``w.end("booked", message=f"You get {letter.output.amount} euros back.")``.

        The id of the step is the word of the result, unless two steps end the same way. A refusal by a rule is ``done``, not ``failed``.
        """
        self._add(result if id is None else id, "end", title, description, after, when, result=result, state=state, message=message)

    def on_failure(self) -> Inside:
        """What is done when the run fails or is overdue: ``with w.on_failure(): w.end("failed", state="failed")``."""
        if self._after_failure is not None:
            raise WrongPackage("This workflow says already what happens when it fails.")
        self._after_failure = []
        return Inside(self, self._after_failure, "on_failure()")

    def _finished(self) -> None:
        for inside in self._inside:
            if not inside._used:
                raise WrongPackage(f"{inside._name} at {inside._place} holds no steps. Write them under it: with ... :")
        for _, step in _walk(self._list, ("steps",)):
            if step.get("until") == "" and step["kind"] == "repeat":
                raise WrongPackage(
                    f'"{step["id"]}" at {self._places[str(step["id"])]} does not say when it ends. Write again.until(...) under `with ... as again:`.'
                )


def _walk(steps: list[StepValue], path: StepPath) -> list[tuple[StepPath, StepValue]]:
    """Every step with its path in the file, those inside others too."""
    found: list[tuple[StepPath, StepValue]] = []
    for index, step in enumerate(steps):
        found.append(((*path, index), step))
        found.extend(_walk_inside(step, (*path, index)))
    return found


def _walk_inside(value: Json, path: StepPath) -> list[tuple[StepPath, StepValue]]:
    if not isinstance(value, dict):
        return []
    found = _walk(value["steps"], (*path, "steps")) if isinstance(value.get("steps"), list) else []
    for index, branch in enumerate(value.get("branches", ())):
        found.extend(_walk_inside(branch, (*path, "branches", index)))
    for name in ("otherwise", "on_failure"):
        found.extend(_walk_inside(value.get(name), (*path, name)))
    return found


# --- The workflow -------------------------------------------------------------------------------------------------------------------------


class Workflow(Part):
    __slots__ = ()
    kind: ClassVar[str] = "workflow"
    before: ClassVar[str] = "workflows/"
    after: ClassVar[str] = ".yaml"


@dataclass(frozen=True, slots=True)
class DecidesAbout:
    value: Mapping[str, Json]


def decides_about(person: str, *, review_by: Role, how: str) -> DecidesAbout:
    """This workflow decides about a person: ``decides_about("the customer who wrote the letter", review_by=role("finance-head"), how="...")``.

    Then each run has a decision record, and the ``message`` of each ``end`` says to the person what was decided. ``how`` tells the person how to
    ask for a review, and until when.
    """
    return DecidesAbout({"person": person, "review": {"by": review_by, "how": how}})


def workflow(
    id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    time_zone: str,
    case_key: Condition[Given],
    case_keep: Duration | None = None,
    case_class: Condition[Given] | None = None,
    again_open: Literal["tell", "wait", "nothing"] | None = None,
    again_over: Literal["tell", "begin", "nothing"] | None = None,
    again_ignore: Sequence[str] | None = None,
    triggers: Sequence[Trigger] = (),
    input: Fields,
    kept: Sequence[Kept] = (),
    open_to: Sequence[str] | None = None,
    deadline: Duration,
    budget: Money | None = None,
    budget_tokens: int | None = None,
    safe_again: Literal["from_start", "from_failed_step"] | None = None,
    decides_about: DecidesAbout | None = None,
) -> Callable[[Callable[[Steps], Input | None]], Workflow]:
    """How a case is worked on, step by step.

    ::

        @workflow(
            "refund", time_zone="Europe/Berlin", case_key=lambda c: c.input.invoiceId, triggers=[start.manual("by-hand")],
            input={"invoiceId": data.text(), "letter": data.text()}, deadline="10d",
        )
        def refund(w: Steps) -> dict[str, Value]:
            letter = w.agent("read-letter", reader, {"letter": w.input.letter})
            booked = w.action("book", book_refund, {"invoiceId": w.input.invoiceId, "amount": letter.output.amount}, on_failure="stop")
            return {"refundId": booked.output.refundId}

    What the function returns is the output of the workflow. ``case_key`` says what makes two starts the same case, and for ``case_keep`` the
    same key gives the run that is there. ``case_class`` is the class of its information for the rules of the organisation: one that every case has,
    such as ``"protected"``, or the field that says it. ``again_open``, ``again_over`` and ``again_ignore`` say what becomes of something else that comes for the same case, such as a second
    letter about the same invoice: while its run is open, when it is over, and which fields are nothing new alone.
    ``kept`` is what one run keeps for the next one, see `Steps.remember`. ``open_to`` names the packages
    that may use this workflow as a step: without it, no other package can. After the ``deadline`` the case is overdue: the run ends, and ``w.on_failure()`` is done.
    ``budget`` is for all agents of one case together; without it, only the budget of each agent counts. ``safe_again`` says how a run that failed
    can be tried again although it has changed something outside: ``from_start``, because the systems take the same work twice without harm, or
    ``from_failed_step``, which goes on where it failed. Without it, that is only done while nothing was changed outside.
    """
    place = place_of_caller()
    if budget is None and budget_tokens is not None:
        raise WrongPackage('The tokens of a case stand beside its money: budget=money("2.00", "EUR"), budget_tokens=100_000.')

    def describe(function: Callable[[Steps], Input | None]) -> Workflow:
        w = Steps(kept)
        output = function(w)
        w._finished()
        again = written(open=again_open, over=again_over, ignore=None if again_ignore is None else list(again_ignore))
        value = {
            **written(
                id=checked_id(id, "a workflow"), title=title_from(id, title), description=description, time_zone=time_zone,
                case=written(key=expression_text(case_key, Given()), keep=maybe_duration(case_keep), again=again or None, **{"class": maybe_expression(case_class, Given())}),
                triggers=[trigger.value for trigger in triggers], input=shape_of(input), kept=kept_by(id, kept),
            ),
            "steps": w._list,
            **written(
                output=output, deadline=duration_text(deadline),
                budget=None if budget is None else written(money=money_fields(budget), tokens=budget_tokens), open_to=open_to,
                on_failure=None if w._after_failure is None else {"steps": w._after_failure}, safe_again=safe_again,
                decides_about=None if decides_about is None else decides_about.value,
            ),
        }  # fmt: skip
        walked = [*_walk(w._list, ("steps",)), *_walk(w._after_failure or [], ("on_failure", "steps"))]
        return Workflow(id, value, place, tuple(w._used.parts), {path: w._places[str(step["id"])] for path, step in walked})

    return describe
