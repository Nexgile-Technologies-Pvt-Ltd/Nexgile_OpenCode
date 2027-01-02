"""An agent: what it is told, what it may use and how much it may cost."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import ClassVar, Literal, TypeAlias

from nexgile_adk._yaml import Json
from nexgile_adk.computing import Workbench
from nexgile_adk.data import Fields, Shape, maybe_shape, shape_of
from nexgile_adk.entries import Action, BusinessObject, Read, Rule
from nexgile_adk.expr import Expr
from nexgile_adk.others import OtherAgent
from nexgile_adk.part import (
    Amount,
    Duration,
    Given,
    Money,
    Part,
    Requested,
    Role,
    Used,
    Value,
    checked_id,
    expression_text,
    maybe_amount,
    maybe_duration,
    money_fields,
    place_of_caller,
    title_from,
    value_with,
    written,
)
from nexgile_adk.resources import Model, Skill, Template
from nexgile_adk.visitors import Public

SheetKind = Literal["page", "chart", "table", "document", "diagram", "picture", "code"]
"""What an agent can put beside a chat."""

__all__ = [
    "Agent",
    "AnswerSources",
    "Calculate",
    "Chat",
    "DataFile",
    "FilledTemplate",
    "Helper",
    "History",
    "Memory",
    "Prompt",
    "SheetKind",
    "Team",
    "WriteFiles",
    "agent",
    "calculate",
    "chat",
    "data_file",
    "every_sentence",
    "fill_template",
    "helper",
    "history",
    "memory",
    "prompt",
    "team",
    "write_files",
]


class Agent(Part):
    __slots__ = ()
    kind: ClassVar[str] = "agent"
    before: ClassVar[str] = "agents/"
    after: ClassVar[str] = ".yaml"


@dataclass(frozen=True, slots=True)
class Helper:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def helper(agent: Agent | str, *, hands_over: Sequence[BusinessObject | str] | None = None) -> Helper:
    """An agent that another one can ask, and the objects that it may change in that time: ``helper(clerk, hands_over=[customer])``.

    While it works, nobody else in the case may change them.
    """
    used = Used()
    value = written(agent=used.id(agent), hands_over=None if hands_over is None else [used.id(one) for one in hands_over])
    return Helper(value, tuple(used.parts))


@dataclass(frozen=True, slots=True)
class Team:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def team(
    *helpers: Helper | Agent | OtherAgent | str, tools: Sequence[Read | Action | Rule | str] | None = None, at_once: int | None = None
) -> Team:
    """The agents that an agent can ask: ``team(payments, helper(clerk, hands_over=[customer]), tools=[find_payments, write_note])``.

    A helper may never do more than the agent that asks it, so each tool of a helper stands here or in the ``tools`` of the agent. ``at_once``
    helpers work side by side, those of its helpers too, 4 when nothing is written. A team has at most three levels. An agent of another package
    stands here as `other_agent` gave it: it works with its own tools, so none of them stands in ``tools``.
    """
    used = Used()
    all = [one if isinstance(one, Helper) else Helper(one.value, ()) if isinstance(one, OtherAgent) else helper(one) for one in helpers]
    value = written(
        helpers=[one.value for one in all], tools=None if tools is None else [used.ref(tool) for tool in tools], at_once=at_once
    )
    return Team(value, (*(part for one in all for part in one.uses), *used.parts))


@dataclass(frozen=True, slots=True)
class Proposals:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def proposals(kinds: Sequence[str], *, ask: bool | None = None, model: Model | str | None = None) -> Proposals:
    """What of a case is worth keeping: ``proposals(["How the customer wants to be reached", "Where their goods go"])``.

    After the answer of the agent, a model proposes at most three things of these ``kinds``, each with the sentence that says it, and a person says
    yes or no. With ``ask=False`` they are kept at once, and only what contradicts the memory asks a person. ``model`` looks through the case;
    without it, the model of the agent does.
    """
    used = Used()
    return Proposals(written(kinds=list(kinds), ask=ask, model=used.id(model)), tuple(used.parts))


@dataclass(frozen=True, slots=True)
class Memory:
    value: Mapping[str, Json]
    uses: tuple[Part, ...] = ()


def memory(what: str, *, keep: Duration, about: str | None = None, propose: Proposals | None = None) -> Memory:
    """What an agent keeps from one case for the next one: ``memory("How the customer wants letters.", about="customerId", keep="180d")``.

    ``about`` is the needed field of ``input`` that says whom or what the memory is about: each customer has a memory of their own, and the model
    cannot ask for that of another one. Without it, all cases of the area share one memory. With ``propose``, a model looks through each case for
    what is worth keeping: ``proposals(["How the customer wants to be reached"])``.
    """
    return Memory(
        written(about=about, what=what, keep=maybe_duration(keep), propose=propose and propose.value), propose.uses if propose else ()
    )


@dataclass(frozen=True, slots=True)
class AnswerSources:
    value: Mapping[str, Json]
    uses: tuple[Part, ...] = ()


def every_sentence(
    *,
    what_was_done: Literal[True] | None = None,
    every_question: Literal[True] | None = None,
    least: Amount | None = None,
    below: Literal["person", "say_so", "try_again"] | None = None,
    model: Model | str | None = None,
) -> AnswerSources:
    """Every sentence of an answer rests on what the agent has read: ``sources=every_sentence(least="0.8", below="person", model=small)``.

    A program compares numbers, days and names, and a model says whether a source says the same. ``least`` is the share of the sentences that need
    a source, "0.8" when nothing is written; "Kind regards" does not count. ``below`` says what becomes of an answer under it: a ``person``
    decides and can take sentences out, ``say_so`` lets it go on and says which they are, and with ``try_again`` the agent answers once more
    before a person decides. ``model`` compares the meaning; without it, the model of the agent does. With ``what_was_done=True``, what the
    answer says that was done has to be true as well, as in ``what_was_done``, and with ``every_question=True`` nothing that was asked may be
    left out, as in ``every_question``.
    """
    used = Used()
    value = written(
        every_sentence=True,
        what_was_done=what_was_done,
        every_question=every_question,
        least=maybe_amount(least),
        below=below,
        model=used.id(model),
    )
    return AnswerSources(value, tuple(used.parts))


def what_was_done(
    *,
    every_question: Literal[True] | None = None,
    below: Literal["person", "say_so", "try_again"] | None = None,
    model: Model | str | None = None,
) -> AnswerSources:
    """What an answer says that was done is true: ``sources=what_was_done(below="try_again", model=small)``. So is what the agent writes into an action, such as a mail.

    "I have refunded you EUR 200" and "A colleague will call you tomorrow" are held against what was really done: the actions of this answer, those
    before it in the case or the conversation, and the steps of the workflow behind it. No other sentence needs a source. ``below`` says what becomes of
    an answer with such a sentence that is not true, and ``model`` who finds it, as in ``every_sentence``. With ``every_question=True``, nothing that was
    asked may be left out either, as in ``every_question``.
    """
    used = Used()
    return AnswerSources(
        written(every_sentence=False, what_was_done=True, every_question=every_question, below=below, model=used.id(model)),
        tuple(used.parts),
    )


def every_question(*, below: Literal["person", "say_so", "try_again"] | None = None, model: Model | str | None = None) -> AnswerSources:
    """Everything that the letter or the message asks for is in the answer: ``sources=every_question(below="try_again", model=small)``.

    "Where is my parcel? And please send the invoice to my new address" asks for two things. An answer deals with one when it gives it, when it says that
    it is not possible, or when it says that somebody comes back to it. What the agent writes with an action to whoever asked, such as a mail, is looked at
    too. No sentence needs a source. ``below`` says what becomes of an answer that leaves something out, and ``model`` who finds it, as in
    ``every_sentence``.
    """
    used = Used()
    return AnswerSources(written(every_sentence=False, every_question=True, below=below, model=used.id(model)), tuple(used.parts))


#: The languages that a program can tell from the words or the letters of a text, by their short names.
WrittenLanguage: TypeAlias = Literal[
    "am", "ar", "bg", "bn", "ca", "cs", "cy", "da", "de", "el", "en", "es", "et", "fa", "fi", "fr", "ga", "gu", "he", "hi", "hr", "hu", "hy", "id", "is", "it", "ja", "ka",
    "km", "kn", "ko", "lo", "lt", "lv", "ml", "my", "nl", "no", "pa", "pl", "pt", "ro", "ru", "si", "sk", "sl", "sr", "sv", "ta", "te", "th", "tr", "uk", "ur", "vi", "zh"
]  # fmt: skip


@dataclass(frozen=True, slots=True)
class WrittenLanguages:
    value: Mapping[str, Json]


def only_in(*languages: WrittenLanguage, others: WrittenLanguage | None = None) -> WrittenLanguages:
    """In which languages an agent writes to people: ``languages=only_in("en", "de", others="en")``.

    Whoever writes in one of them gets the answer in it, and everybody else in ``others``. Without ``others``, the first one counts for them.
    Languages have their short names: ``"en"`` is English, ``"de"`` German.
    """
    return WrittenLanguages(written(only=list(languages), others=others))


ListForm: TypeAlias = Literal["json", "table", "itself"]
"""``json``: with the names of the fields at every entry. ``table``: a short form with the names once. ``itself``: the short form where it is shorter."""


@dataclass(frozen=True, slots=True)
class ShortLists:
    value: Mapping[str, Json]


def short_lists(
    everywhere: ListForm | None = None,
    *,
    input: ListForm | None = None,
    tools: ListForm | None = None,
    knowledge: ListForm | None = None,
    answer: ListForm | None = None,
) -> ShortLists:
    """How lists stand in what the model reads and writes: ``lists=short_lists("itself", tools="json", answer="table")``.

    ``itself`` takes the short form for lists of similar objects with more than ten entries, and only when it is shorter. ``input`` is what a step
    gives to the agent, ``tools`` what its tools and helpers answer, and ``knowledge`` the objects and rules of the package that it is told about.
    For its own ``answer``, ``table`` asks the model for the short form, ``itself`` lets it choose, and ``json`` takes nothing but JSON.
    """
    return ShortLists(written(as_=everywhere, input=input, tools=tools, knowledge=knowledge, answer=answer))


def sources_of(sources: AnswerSources | bool | None) -> AnswerSources | None:
    """``True`` is every sentence with what holds when nothing is written, and ``False`` in a step switches it off there."""
    return AnswerSources({"every_sentence": sources}) if isinstance(sources, bool) else sources


@dataclass(frozen=True, slots=True)
class Calculate:
    value: Mapping[str, Json]


def calculate(*, seconds: int, memory_mb: int | None = None) -> Calculate:
    """An agent writes small programs in Python, and a sealed box without a network runs them: ``calculate(seconds=60)``.

    The files of its input are in the box, and charts and tables that a program writes become files of the case. ``seconds`` is the longest time
    of one program. Without ``memory_mb`` it may have what the server of the boxes allows, 512 as a rule.
    """
    return Calculate(written(seconds=seconds, memory_mb=memory_mb))


@dataclass(frozen=True, slots=True)
class FilledTemplate:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def fill_template(
    template: Template | str,
    name: Callable[[Given], Expr | str] | Expr | str,
    values: Callable[[Given], Mapping[str, Value]] | Mapping[str, Value] | None = None,
    *,
    as_: Literal["docx", "xlsx", "pptx", "pdf", "html", "xml"] | None = None,
    scripts: Literal[True] | None = None,
    pictures_from: Sequence[str] | None = None,
) -> FilledTemplate:
    """A template that an agent fills: ``fill_template(claim_letter, "Letter", lambda c: {"order": c.input.order}, as_="pdf")``.

    ``name`` is what the file is called, without its ending. When the agent writes it once more in the same case, that is the next version of it.
    A program fills the places with the ``values``, out of the input of the agent and the run, and the agent cannot change them. A place such as
    ``{{free letter}}`` that has no value is what the agent writes. In a page of HTML, ``scripts=True`` keeps the scripts of the template, and
    ``pictures_from`` names servers whose pictures can stand in the page with their address.
    """
    used = Used()
    given = Given()
    value = written(template=used.id(template), name=expression_text(name(given) if callable(name) else name, given))
    if values is not None:
        value["with"] = value_with(values, given)
    if as_ is not None:
        value["as"] = as_
    html = written(scripts=scripts, pictures_from=None if pictures_from is None else list(pictures_from))
    if html:
        value["html"] = html
    return FilledTemplate(value, tuple(used.parts))


@dataclass(frozen=True, slots=True)
class DataFile:
    value: Mapping[str, Json]


def data_file(
    id: str,
    name: Callable[[Given], Expr | str] | Expr | str,
    shape: Fields | Shape,
    values: Callable[[Given], Mapping[str, Value]] | Mapping[str, Value] | None = None,
    *,
    description: str | None = None,
    as_: Literal["json", "jsonl"] | None = None,
    amounts: Literal["text", "number"] | None = None,
    layout: Literal["readable", "compact"] | None = None,
) -> DataFile:
    """A file of JSON that an agent writes for a program: ``data_file("turnover", "Turnover", {"total": data.decimal()})``.

    The agent gets the tool ``write-turnover``, whose input is the ``shape`` that the program expects. It hears each place that does not fit, and
    nothing is written until all of it does. ``values`` are fields that a program fills, out of the input of the agent and the run. ``as_="jsonl"``
    writes one line for each entry of a list, ``amounts="number"`` writes 1234.50 in place of "1234.50", and ``layout="compact"`` everything in one
    line.
    """
    given = Given()
    said = written(
        id=checked_id(id, "a file"), name=expression_text(name(given) if callable(name) else name, given), description=description
    )
    value = {**said, "shape": shape_of(shape)}
    if values is not None:
        value["with"] = value_with(values, given)
    return DataFile({**value, **written(as_=as_, amounts=amounts, layout=layout)})


@dataclass(frozen=True, slots=True)
class WriteFiles:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def write_files(
    *,
    kinds: Sequence[Literal["docx", "xlsx", "pptx", "pdf", "md", "txt", "csv", "html", "picture"]] | None = None,
    templates: Sequence[FilledTemplate] | None = None,
    data: Sequence[DataFile] | None = None,
    language: str | None = None,
) -> WriteFiles:
    """An agent writes files into the case: ``write_files(kinds=["docx", "xlsx"], templates=[fill_template(claim_letter, "Letter")])``.

    A program makes them. ``kinds`` are those that the agent writes in its own words: a text as ``docx``, ``pdf``, ``pptx``, ``html``, ``md`` or ``txt``, and a
    table as ``xlsx`` or ``csv``. With ``picture``, a model makes pictures for it, where the settings of the area name one for the role ``picture``.
    ``data`` are files of JSON for a program. ``language`` says how numbers and days are written: ``"de"`` for 1.234,50.
    """
    return WriteFiles(
        written(
            kinds=None if kinds is None else list(kinds),
            templates=None if templates is None else [one.value for one in templates],
            data=None if data is None else [one.value for one in data],
            language=language,
        ),
        tuple(part for one in templates or () for part in one.uses),
    )


@dataclass(frozen=True, slots=True)
class History:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def history(*, last: int | None = None, older: Literal["summary", "left_out"] | None = None, model: Model | str | None = None) -> History:
    """What an agent hears of what was said before in a conversation: ``history(last=8, older="summary", model="small")``.

    The model reads the ``last`` messages of the person, with their answers, word for word. The older ones become a summary, which the person can
    read and correct, or are left out. ``model`` writes the summary; without it, the model of the agent does.
    """
    used = Used()
    return History(written(last=last, older=older, model=used.id(model)), tuple(used.parts))


@dataclass(frozen=True, slots=True)
class Chat:
    value: Mapping[str, Json]
    uses: tuple[Part, ...] = ()


def chat(
    *,
    open_to: Sequence[Role],
    time_zone: str,
    keep: Duration,
    max_turns: int,
    budget: Money,
    budget_tokens: int | None = None,
    history: History | None = None,
    knows: Sequence[Literal["name", "email"]] | None = None,
    examples: Sequence[str] | None = None,
    sheets: Sequence[SheetKind] | None = None,
    public: Public | None = None,
) -> Chat:
    """People talk with an agent: ``chat(open_to=[role("employee")], time_zone="Europe/Berlin", keep="30d", max_turns=100, budget=money("2.00", "EUR"))``.

    Each message is one step of the agent, with the tools, the policies, the limits and the approvals that it has in a workflow too. Each person sees
    their own conversations and no others. A conversation is kept for ``keep`` after its last message, has at most ``max_turns`` messages of the
    person, and may cost ``budget`` from its first message to its last. ``history`` says what the agent hears of what was said before; without it,
    that is the last 8 messages word for word and a summary of the older ones. ``knows`` is what the model is told of the person who writes, ``["name", "email"]``;
    without it, it does not hear who writes. ``examples`` are at most three questions with which people can begin, such as
    ``"How do I send a chair back?"``: the page for employees offers them. ``sheets`` is what the agent may put beside the chat, with versions, such as
    ``["chart", "table", "document"]``: a program takes the numbers from what it has read. Without it, the agent answers in words.
    ``public`` is only for an agent for people without an account (``visitors.public``): then ``open_to`` is ``[role("visitor")]``.
    """
    return Chat(
        written(
            open_to=open_to, time_zone=time_zone, keep=maybe_duration(keep), max_turns=max_turns,
            budget=written(money=money_fields(budget), tokens=budget_tokens), history=history and history.value, knows=knows, examples=examples, sheets=sheets, public=public and public.value,
        ),
        (*(history.uses if history else ()), *(public.uses if public else ())),
    )  # fmt: skip


@dataclass(frozen=True, slots=True)
class Prompt:
    value: Mapping[str, Json]
    uses: tuple[Part, ...]


def prompt(read: Read | str, values: Callable[[Requested], Mapping[str, Value]] | Mapping[str, Value] | None = None) -> Prompt:
    """A prompt of an MCP server for the instructions of an agent: ``prompt(house_style, lambda c: {"language": c.input.language})``.

    ``read`` is a read with ``call.prompt``. The agent gets the values as data beside its instructions, and the server never sees them.
    """
    used = Used()
    value: dict[str, Json] = {"read": used.id(read)}
    if values is not None:
        value["with"] = value_with(values, Requested())
    return Prompt(value, tuple(used.parts))


def agent(
    id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    role: str,
    instructions: str,
    prompts: Sequence[Prompt | Read | str] | None = None,
    model: Model | str,
    model_labels: Sequence[str] | str | None = None,
    temperature: Amount | None = None,
    top_p: Amount | None = None,
    mode: Literal["read", "act"],
    tools: Sequence[Read | Action | Rule | str] = (),
    knows: Sequence[BusinessObject | Rule | str] | None = None,
    skills: Sequence[Skill | str] | None = None,
    always_read: Sequence[Skill | str] | None = None,
    memory: Memory | None = None,
    calculate: Calculate | None = None,
    workbench: Workbench | None = None,
    write_files: WriteFiles | None = None,
    input: Fields | None = None,
    output: Fields,
    languages: WrittenLanguages | Sequence[WrittenLanguage] | None = None,
    lists: ShortLists | ListForm | None = None,
    sources: AnswerSources | bool | None = None,
    chat: Chat | None = None,
    team: Team | None = None,
    open_to: Sequence[str] | None = None,
    budget: Money,
    budget_tokens: int | None = None,
    sign_of_life: str | None = None,
    max_model_calls: int,
    max_answer_tokens: int | None = None,
    max_tool_calls: int | None = None,
    timeout: Duration | None = None,
) -> Agent:
    """One agent.

    ::

        reader = agent(
            "letter-reader", role="You prepare refunds, and you never decide about them.", instructions="Read the letter of the customer. ...",
            model=main, mode="read", tools=[get_invoice],
            input={"letter": data.text(max=20_000)}, output={"amount": data.decimal("EUR")},
            budget=money("0.20", "EUR"), max_model_calls=8,
        )

    With the ``mode`` ``read`` it can only look, with ``act`` it may also use the actions in its ``tools``. It is told about the objects and
    rules that it ``knows``. An answer of another shape than ``output`` is refused. ``budget``, ``max_model_calls`` and ``timeout`` are for one
    step; the step ends before the call that would pass the budget, which is also for its helpers. ``team`` says whom it can ask,
    ``memory`` what it remembers from one case for the next one, ``calculate`` that it may calculate with code,
    ``workbench=computing.workbench("python", keep="14d")`` that it has a computer with a shell in every step of the kind ``agent`` that it does,
    ``write_files`` which files it writes into the case, and ``chat`` who may talk with it. ``open_to`` names the packages whose agents may ask
    this one as a helper: without it, no other package can. ``sign_of_life`` is a question that changes
    nothing, such as "Which refunds do you take care of?": the agent is asked it from time to time, without a tool, to see that it answers.
    Each model of the agent and of its helpers has the ``model_labels``, such as "eu": one without them never answers for it. ``temperature`` ("0" to
    "2") and ``top_p`` ("0" to "1") say how different the answers may be, as far as the area lets an agent go; choose one of the two.
    With ``sources``, every sentence of the answer rests on what the agent has read: ``every_sentence(least="0.8", below="person")``.
    With ``languages``, it writes to people in these and in no other: ``["en", "de"]``, or ``only_in("en", "de", others="en")``. Without it, everybody is
    answered in the language in which they write.
    With ``lists``, long lists stand in what the model reads with the names of their fields once: ``"itself"``, or ``short_lists(tools="itself")``.
    ``skills`` are read by the model when it needs them. The whole text of those in ``always_read`` stands in the instructions at every call, in this
    order, before everything else that the agent is told.
    ``prompts`` are prompts of MCP servers that belong to the instructions: a read with ``call.prompt``, or ``prompt(read, values)``.
    """
    used = Used()
    held = sources_of(sources)
    asked = None if prompts is None else [one if isinstance(one, Prompt) else prompt(one) for one in prompts]
    value = written(
        id=checked_id(id, "an agent"), title=title_from(id, title), description=description, role=role, instructions=instructions, model=used.id(model),
        model_labels=None if model_labels is None else [model_labels] if isinstance(model_labels, str) else list(model_labels),
        temperature=maybe_amount(temperature), top_p=maybe_amount(top_p),
        mode=mode, tools=[used.ref(tool) for tool in tools], prompts=None if asked is None else [one.value for one in asked],
        knows=None if knows is None else [used.ref(entry) for entry in knows],
        skills=None if skills is None else [used.id(one) for one in skills],
        always_read=None if always_read is None else [used.id(one) for one in always_read], memory=None if memory is None else memory.value,
        calculate=None if calculate is None else calculate.value, workbench=None if workbench is None else workbench.value,
        write_files=None if write_files is None else write_files.value,
        input=maybe_shape(input), output=shape_of(output),
        languages=None if languages is None else (languages if isinstance(languages, WrittenLanguages) else only_in(*languages)).value,
        lists=None if lists is None else (short_lists(lists) if isinstance(lists, str) else lists).value, sources=None if held is None else held.value, chat=None if chat is None else chat.value,
        team=None if team is None else team.value, open_to=open_to, budget=written(money=money_fields(budget), tokens=budget_tokens),
        sign_of_life=None if sign_of_life is None else written(question=sign_of_life), max_model_calls=max_model_calls, max_answer_tokens=max_answer_tokens,
        max_tool_calls=max_tool_calls, timeout=maybe_duration(timeout),
    )  # fmt: skip
    return Agent(
        id,
        value,
        place_of_caller(),
        (
            *used.parts,
            *(part for one in asked or () for part in one.uses),
            *(() if team is None else team.uses),
            *(() if workbench is None else workbench.uses),
            *(() if write_files is None else write_files.uses),
            *(() if chat is None else chat.uses),
            *(() if memory is None else memory.uses),
            *(() if held is None else held.uses),
        ),
    )
