"""How a read or an action reaches a business system::

    from nexgile_adk import call

    call=call.http("GET", "/invoices/{invoiceId}")

No address and no secret stands here: they are in the settings of the area. Which form fits is decided by the kind of the connection.

========================  ================================================================
kind of the connection    call
========================  ================================================================
``http``                  ``call.http``
``mcp``                   ``call.tool``, and for a read ``call.resource`` or ``call.prompt``
``a2a``                   ``call.skill``
``sql``                   ``call.table`` or ``call.query``, for a read, and :func:`nexgile_adk.ask_tables` for questions
``servicenow``            ``call.table``, ``call.files`` or ``call.fetch`` for a read, ``call.create``, ``call.update``, ``call.put`` or ``call.remove_file`` for an action
``sharepoint``            ``call.search``, ``call.files`` or ``call.fetch`` for a read, ``call.put``, ``call.make_folder`` or ``call.remove_file`` for an action
``sftp``                  ``call.files`` or ``call.fetch`` for a read, ``call.put``, ``call.make_folder`` or ``call.remove_file`` for an action
``documents``             ``call.search`` or ``call.facts``, for a read
``tables``                :func:`nexgile_adk.ask_tables`, for a read that answers questions
``knowledge``             ``call.search`` or ``call.ask_facts``, for a read
``web``                   ``call.search``, ``call.ask_web``, ``call.page`` or ``call.browse``, for a read
``git``                   ``call.git_read`` for a read, ``call.git`` for an action
``worker``                ``call.function``
``app``                   ``call.app``, with an action of the catalogue of ready connections
========================  ================================================================
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Literal, TypeAlias, overload

from nexgile_adk._yaml import Json
from nexgile_adk.part import (
    Answered,
    Condition,
    Duration,
    Part,
    Requested,
    Used,
    Value,
    maybe_duration,
    maybe_expression,
    share,
    value_with,
    written,
)

__all__ = [
    "ActionCall", "Age", "AnyAnswer", "AnyCall", "Comparison", "Fits", "ReadAnswer", "ReadCall", "Record", "Soap", "Where", "age", "app", "as_csv", "as_file", "as_json", "as_text", "as_xml",
    "ask_facts", "ask_web", "browse", "create", "facts", "fetch", "files", "fits", "function", "git", "git_read", "http", "make_folder", "page", "prompt", "put", "query", "record", "remove_file", "resource", "search", "skill", "soap", "table", "tool", "update", "where",
]  # fmt: skip


@dataclass(frozen=True, slots=True)
class ReadCall:
    """A call that changes nothing."""

    value: Mapping[str, Json]
    parts: tuple[Part, ...] = ()
    """The parts that the call names. They come into the package with the read that has it."""


@dataclass(frozen=True, slots=True)
class ActionCall:
    """A call that changes something."""

    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class AnyCall:
    """A call that can be a read or an action."""

    value: Mapping[str, Json]


Texts: TypeAlias = Mapping[str, Value]
Asked: TypeAlias = Callable[[Requested], Texts] | Texts


@dataclass(frozen=True, slots=True)
class Soap:
    """A message of SOAP, from :func:`soap`."""

    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class ReadAnswer:
    """How a system answers a read, from :func:`as_text` or :func:`as_csv`."""

    value: Mapping[str, Json]


@dataclass(frozen=True, slots=True)
class AnyAnswer:
    """How a system answers a read or an action, from :func:`as_json`, :func:`as_xml` or :func:`as_file`."""

    value: Mapping[str, Json]


Xml: TypeAlias = Callable[[Requested], str] | str
SentAs: TypeAlias = Literal["multipart", "file"]


def soap(version: Literal["1.1", "1.2"], body: Xml, *, action: str | None = None, header: Xml | None = None) -> Soap:
    """What is sent to a service that speaks SOAP: ``call.soap("1.1", lambda c: f"<No>{c.input.no}</No>", action="http://…/GetOrder")``.

    ``body`` stands inside of "Body" and ``header`` inside of "Header". The program writes the envelope. ``action`` is the name of the
    operation, as the description of the service (WSDL) says it.
    """
    return Soap(
        written(
            version=version,
            action=action,
            header=None if header is None else value_with(header, Requested()),
            body=value_with(body, Requested()),
        )
    )


def as_json() -> AnyAnswer:
    """The system answers in JSON, although it gets XML."""
    return AnyAnswer({"kind": "json"})


def as_xml(namespaces: Mapping[str, str] | None = None) -> AnyAnswer:
    """The system answers in XML. A read or an action that sends XML or SOAP needs no word about it.

    ``namespaces`` has short names for elements that have the same name in two namespaces: with ``{"bank": "http://bank.example/2024"}``, the
    "Id" of the bank is the field ``bank_Id``.
    """
    return AnyAnswer(written(kind="xml", namespaces=namespaces))


def as_file(name: Callable[[Requested], str] | str | None = None) -> AnyAnswer:
    """The answer is a file, such as a PDF. The output is ``data.file()``, or an object with it in the field ``file``.

    That object can have the fields ``name``, ``type``, ``size`` and ``sha256`` too. ``name`` is what the file is called when the system does
    not say it: ``call.as_file(lambda c: f"Contract {c.input.id}.pdf")``. Without it, it has the end of the address as its name.
    """
    return AnyAnswer(written(kind="file", name=None if name is None else value_with(name, Requested())))


def as_text(limit: int) -> ReadAnswer:
    """The system answers with a text, and the output of the read is ``data.text()``. ``limit`` is the most characters."""
    return ReadAnswer({"kind": "text", "limit": limit})


def as_csv(
    limit: int,
    *,
    separator: Literal[",", ";", "|", "tab"] | None = None,
    columns: Mapping[str, str] | Sequence[str] | None = None,
    decimal_sign: Literal[".", ","] | None = None,
) -> ReadAnswer:
    """The system answers with a table in a text (CSV), and the output of the read is a list of objects. ``limit`` is the most rows.

    ``columns`` has for each field the title of its column. When the first line is a row already, it has the fields in the order of the
    columns: ``["number", "town"]``.
    """
    return ReadAnswer(written(kind="csv", separator=separator, columns=columns, decimal_sign=decimal_sign, limit=limit))


@overload
def http(
    method: Literal["GET", "HEAD"],
    path: str,
    *,
    query: Asked | None = None,
    headers: Mapping[str, str] | None = None,
    answer: ReadAnswer | AnyAnswer | None = None,
    is_error: Condition[Answered] | None = None,
) -> ReadCall: ...
@overload
def http(
    method: Literal["POST"],
    path: str,
    *,
    query: Asked | None = None,
    headers: Mapping[str, str] | None = None,
    as_: SentAs | None = None,
    body: Value | Callable[[Requested], Value] = None,
    xml: Xml | None = None,
    soap: Soap | None = None,
    answer: ReadAnswer,
    is_error: Condition[Answered] | None = None,
) -> ReadCall: ...
@overload
def http(
    method: Literal["POST"],
    path: str,
    *,
    query: Asked | None = None,
    headers: Mapping[str, str] | None = None,
    as_: SentAs | None = None,
    body: Value | Callable[[Requested], Value] = None,
    xml: Xml | None = None,
    soap: Soap | None = None,
    answer: AnyAnswer | None = None,
    is_error: Condition[Answered] | None = None,
) -> AnyCall: ...
@overload
def http(
    method: Literal["PUT", "PATCH", "DELETE"],
    path: str,
    *,
    query: Asked | None = None,
    headers: Mapping[str, str] | None = None,
    as_: SentAs | None = None,
    body: Value | Callable[[Requested], Value] = None,
    xml: Xml | None = None,
    answer: AnyAnswer | None = None,
    is_error: Condition[Answered] | None = None,
) -> ActionCall: ...
def http(
    method: str,
    path: str,
    *,
    query: Asked | None = None,
    headers: Mapping[str, str] | None = None,
    as_: SentAs | None = None,
    body: Value | Callable[[Requested], Value] = None,
    xml: Xml | None = None,
    soap: Soap | None = None,
    answer: ReadAnswer | AnyAnswer | None = None,
    is_error: Condition[Answered] | None = None,
) -> ReadCall | AnyCall | ActionCall:
    """A request. A field of the input stands in the path in braces: ``"/invoices/{invoiceId}"``.

    Without ``body`` and ``query``, each input that is not in the path is sent by itself. A GET is a read, a PUT, PATCH or DELETE an action, and
    a POST can be both: as a read, it is a search that changes nothing.

    ``body`` is sent as JSON. ``xml`` is one element of XML, in which the values of the input stand where they belong:
    ``xml=lambda c: f"<Order><No>{c.input.no}</No></Order>"``. ``soap`` is a message of SOAP, from :func:`soap`. Only one of the three is
    possible. ``answer`` says how the system answers when it is not in JSON: :func:`as_xml`, :func:`as_file`, :func:`as_text` or :func:`as_csv`.

    ``as_`` sends a file. With ``"multipart"``, ``body`` is a form with a part for each field, and ``{"file": c.input.letter}`` in it is a
    file: ``body=lambda c: {"comment": c.input.comment, "file": {"file": c.input.letter}}``. With ``"file"``, the bytes of one file are all that
    is sent: ``body=lambda c: c.input.letter``. What is known about a file stands in its fields ``name``, ``type``, ``size`` and ``sha256``, and
    all of it as Base64 in ``base64``: ``body=lambda c: {"title": c.input.letter.name, "content": c.input.letter.base64}``. ``link`` is an
    address where the system fetches the file by itself for some minutes, when the area allows it.

    ``is_error`` is for a system that answers an error with a good code: ``lambda c: none_of(is_missing(c.output.error))``.
    """
    value = written(
        method=method, path=path, query=None if query is None else value_with(query, Requested()), headers=headers,
        as_=as_, body=value_with(body, Requested()), xml=None if xml is None else value_with(xml, Requested()), soap=None if soap is None else soap.value,
        answer=None if answer is None else answer.value, is_error=maybe_expression(is_error, Answered()),
    )  # fmt: skip
    if method in ("GET", "HEAD") or isinstance(answer, ReadAnswer):
        return ReadCall(value)
    return AnyCall(value) if method == "POST" else ActionCall(value)


def tool(name: str, digest: str) -> AnyCall:
    """A tool of an MCP server, with the digest of its name, its description and its schemas.

    When the server changes one of them, the tool is refused until somebody looked at it.
    """
    return AnyCall(written(tool=name, digest=digest))


def resource(address: str) -> ReadCall:
    """A text of an MCP server, by its address: ``call.resource("docs://handbook/{topic}")``. A field of the input stands in braces."""
    return ReadCall(written(resource=address))


def prompt(name: str, digest: str, *, values: Asked | None = None) -> ReadCall:
    """A prompt of an MCP server, with the digest of its description, its values and its text.

    ``values`` has for each value of the prompt a fixed text, which the server gets, or a field of the input, which it never sees:
    ``values=lambda c: {"tone": "friendly", "language": c.input.language}``. Without it, each field of the input is the value of the same name.
    An agent gets the prompt with ``agent(prompts=[...])``.
    """
    return ReadCall(written(prompt=name, digest=digest, values=None if values is None else value_with(values, Requested())))


def skill(
    name: str,
    digest: str,
    *,
    message: Callable[[Requested], str] | str | None = None,
    data: Callable[[Requested], Mapping[str, Value]] | Mapping[str, Value] | None = None,
    asks_back: Literal["agent", "person", "nobody"] | None = None,
) -> AnyCall:
    """A skill of an agent of another platform, with the digest of what its card says about it.

    ``message`` is what the other agent is told: ``message=lambda c: f"Where is shipment {c.input.shipment}?"``. ``data`` goes along with it, for
    an agent that takes data. One of the two has to be there. ``asks_back`` says who answers when the other agent asks something back. When
    nothing is written: for a read, the agent that has asked it, and for an action a person. No agent answers for an action.
    """
    return AnyCall(
        written(
            skill=name,
            digest=digest,
            message=None if message is None else value_with(message, Requested()),
            data=None if data is None else value_with(data, Requested()),
            asks_back=asks_back,
        )
    )


def function(name: str, version: str) -> AnyCall:
    """A function of your own, in a worker."""
    return AnyCall(written(function=name, version=version))


@overload
def app(action: str, version: str, values: Asked | None = None, *, limit: int) -> ReadCall: ...
@overload
def app(action: str, version: str, values: Asked | None = None) -> AnyCall: ...
def app(action: str, version: str, values: Asked | None = None, *, limit: int | None = None) -> ReadCall | AnyCall:
    """An action of a ready system: ``call.app("make-task", "1", lambda c: {"title": c.input.what})``.

    The catalogue says which actions a system has. A field of the input with the same name as a field of the action goes in by itself, and
    ``values`` holds what no field gives by its name. ``limit`` is for a read that answers a list: the most entries.
    """
    value = written(action=action, version=version, values=None if values is None else value_with(values, Requested()), limit=limit)
    return AnyCall(value) if limit is None else ReadCall(value)


Comparison: TypeAlias = Literal[
    "equals", "not_equals", "less", "at_most", "more", "at_least", "one_of", "begins_with", "is_empty", "is_not_empty"
]  # fmt: skip


@dataclass(frozen=True, slots=True)
class Where:
    """One condition for the rows of a table. ``call.where`` makes it."""

    value: Mapping[str, Json]


def where(column: str, is_: Comparison, value: Value | Callable[[Requested], Value] = None) -> Where:
    """Only the rows of which this is true: ``call.where("ORDER_NO", "equals", lambda c: c.input.orderId)``."""
    return Where(written(column=column, is_=is_, value=value_with(value, Requested())))


def table(
    name: str,
    columns: Mapping[str, str],
    *,
    limit: int,
    where: Sequence[Where] | None = None,
    person: Literal["row_rules"] | str | None = None,
    order: Sequence[tuple[str, Literal["up", "down"]]] | None = None,
    whole_table: Literal[True] | None = None,
    behind: Duration | None = None,
) -> ReadCall:
    """The rows of a table or a view: ``call.table("shop.orders", {"orderId": "ORDER_NO"}, limit=100)``.

    ``columns`` says for each field of the output from which column it comes. ``person`` is for a connection with the rights of the person:
    the column that holds the person, or ``"row_rules"`` when the database has rules about rows. ``order`` sorts, by ``("ORDER_NO", "down")``.
    ``whole_table`` lets the read go through a whole table: only DynamoDB asks for it, for a read without the key of the table or of an index.
    ``behind`` says how old the rows can be, when the database is a copy.
    """
    return ReadCall(
        written(
            table=name, columns=columns, where=None if where is None else [condition.value for condition in where],
            person=person if person is None or person == "row_rules" else {"column": person},
            order=None if order is None else [{"column": column, "direction": direction} for column, direction in order],
            limit=limit, whole_table=whole_table, behind=maybe_duration(behind),
        )
    )  # fmt: skip


def query(text: str, *, limit: int, person: Literal["row_rules", "in_query"] | None = None, behind: Duration | None = None) -> ReadCall:
    """A query that a person wrote and approved. A field of the input is a parameter: ``where invoice_no = :invoiceId``."""
    return ReadCall(written(query=text, person=person, limit=limit, behind=maybe_duration(behind)))


FixedValue: TypeAlias = str | int | float | bool


@dataclass(frozen=True, slots=True)
class Fits:
    """Which documents of a knowledge base are searched at all, from :func:`fits`."""

    value: Mapping[str, Json]


@overload
def fits(field: str, is_: Literal["is_empty", "is_not_empty"]) -> Fits: ...
@overload
def fits(field: str, is_: Comparison, value: FixedValue | Sequence[FixedValue], *, or_empty: bool = False) -> Fits: ...
@overload
def fits(field: str, is_: Comparison, *, case: str, or_empty: bool = False) -> Fits: ...
@overload
def fits(field: str, is_: Comparison, *, today: Literal[True], or_empty: bool = False) -> Fits: ...
def fits(
    field: str,
    is_: Comparison,
    value: FixedValue | Sequence[FixedValue] | None = None,
    *,
    case: str | None = None,
    today: bool = False,
    or_empty: bool = False,
) -> Fits:
    """Only the documents of which this is true: ``call.fits("country", "one_of", case="country", or_empty=True)``.

    ``field`` is something that is known about a document beside its text. It is compared with a fixed value, with a field of the case
    (``case="customer.country"``) or with the day on which it is searched (``today=True``). The case is the input of the step: no model can
    change it. With ``or_empty`` a document that does not have the field fits, too.
    """
    fixed = value if value is None or isinstance(value, str | int | float) else list(value)
    return Fits(written(field=field, is_=is_, value=fixed, case=case, today=today or None, or_empty=or_empty or None))


@dataclass(frozen=True, slots=True)
class Age:
    """How much newer documents of a knowledge base count more in one search, from :func:`age`."""

    value: Mapping[str, Json]


@overload
def age(counts: Literal["not_at_all"]) -> Age: ...
@overload
def age(counts: Literal["a_little", "much"], *, day: Literal["changed", "made"] | None = None, field: str | None = None) -> Age: ...
@overload
def age(
    *, half_after_days: int, never_below: float | None = None, day: Literal["changed", "made"] | None = None, field: str | None = None
) -> Age: ...
def age(
    counts: Literal["not_at_all", "a_little", "much"] | None = None,
    *,
    half_after_days: int | None = None,
    never_below: float | None = None,
    day: Literal["changed", "made"] | None = None,
    field: str | None = None,
) -> Age:
    """Newer documents count more: ``call.age("a_little")``, or ``call.age(half_after_days=90, field="valid from")``.

    With ``"a_little"``, of two parts that fit alike the one of the newer document comes first. With ``"much"``, a document counts half as much
    after two years, but never less than 0.3. ``half_after_days`` says another number of days, for what is old sooner. However old a document
    is, it counts at least ``never_below``, 0.3 when nothing is written. ``"not_at_all"`` holds also when the settings of the knowledge base say something else.

    ``day`` says whether the day counts on which the document was changed or made, and ``field`` names a field of the documents that holds a day.
    Without both, the settings of the knowledge base say it.
    """
    lowest = None if never_below is None else share(never_below, "never_below")
    return Age(written(counts=counts, half_after_days=half_after_days, never_below=lowest, day=day, field=field))


def search(
    text: str | Callable[[Requested], Value],
    *,
    limit: int | None = None,
    by: Literal["words", "meaning", "both"] | None = None,
    where: Sequence[Fits] | None = None,
    age: Age | None = None,
    holds_on: str | Callable[[Requested], Value] | None = None,
    finds: Literal["pages", "news", "pictures", "videos"] | None = None,
    since: str | Callable[[Requested], Value] | None = None,
    until: str | Callable[[Requested], Value] | None = None,
    country: str | Callable[[Requested], Value] | None = None,
    language: str | Callable[[Requested], Value] | None = None,
    things: Sequence[Part | str] | None = None,
    across: Sequence[Part | str] | None = None,
    about: str | Callable[[Requested], Value] | None = None,
) -> ReadCall:
    """Parts of documents: ``call.search(lambda c: c.input.question, by="both", limit=5)``.

    ``by`` says what of the question is compared with the documents of the package or of the knowledge base.
    ``"words"``, when nothing is written: the words. ``"meaning"``: what it says, also in other words and in another language. ``"both"``:
    what stands high in one of the two comes first.

    For a knowledge base of the area, ``where`` searches only in the documents for which all of these are true, each from :func:`fits`.
    ``age`` says how much newer documents count more, from :func:`age`. It, ``by`` and ``limit`` can be left out there: then the settings of the
    knowledge base say them.

    ``holds_on`` is the day on which a document has to hold, such as the day of the order: ``holds_on=lambda c: c.input.ordered_on``. Documents
    that say that they do not hold on it are left out, and for a decision counts what its owner has approved for that day. It is for the
    documents of the package, a knowledge base of the area and SharePoint. Without it, or when it is empty, every document is found.

    The others are only for the web. ``finds`` says what is looked for, ``"pages"`` when nothing is written; not every search finds the others.
    ``since`` is ``"day"``, ``"week"``, ``"month"``, ``"year"`` or a day such as ``"2027-01-31"``, and ``until`` the last day that counts beside a first
    one. ``country`` and ``language`` are two letters each, such as ``"DE"`` and ``"de"``.

    ``things`` are those of ``nexgile_adk.things`` that the documents of a knowledge base may be about, and ``across`` the connections that lead
    them. Each part that is found then says which ones it names, and only those that the person may see there. ``about`` searches only in the
    documents about one of them, by its key or its name: ``about=lambda c: c.input.customer``.
    """
    used = Used()
    only = None if where is None else [condition.value for condition in where]
    return ReadCall(
        written(
            search=value_with(text, Requested()),
            by=by,
            where=only,
            age=None if age is None else age.value,
            holds_on=None if holds_on is None else value_with(holds_on, Requested()),
            limit=limit,
            finds=finds,
            **_of_the_web(since, until, country, language),
            things=None if things is None else [used.id(one) for one in things],
            across=None if across is None else [used.id(one) for one in across],
            about=None if about is None else value_with(about, Requested()),
        ),
        tuple(used.parts),
    )


def _of_the_web(*said: str | Callable[[Requested], Value] | None) -> dict[str, Json]:
    names = ("since", "until", "country", "language")
    return {name: value_with(one, Requested()) for name, one in zip(names, said, strict=True) if one is not None}


def ask_web(
    question: str | Callable[[Requested], Value],
    *,
    since: str | Callable[[Requested], Value] | None = None,
    until: str | Callable[[Requested], Value] | None = None,
    country: str | Callable[[Requested], Value] | None = None,
    language: str | Callable[[Requested], Value] | None = None,
) -> ReadCall:
    """A question that a service on the internet answers itself: ``call.ask_web(lambda c: c.input.question, since="year")``.

    The answer names its sources on the sites that the area and the connection allow. It is a text of a stranger, and decides nothing.
    ``since``, ``until``, ``country`` and ``language`` are those of :func:`search`.
    """
    return ReadCall(written(ask_web=value_with(question, Requested()), **_of_the_web(since, until, country, language)))


def facts(
    thing: str | Callable[[Requested], Value], *, to: str | Callable[[Requested], Value] | None = None, steps: int, limit: int
) -> ReadCall:
    """What approved facts say about a thing: ``call.facts(lambda c: c.input.thing, steps=2, limit=50)``.

    With ``to`` the answer is the shortest way from one thing to the other. ``steps`` says how many links it goes: 1 gives only what is joined
    to it directly, and 4 is the most.
    """
    other = None if to is None else value_with(to, Requested())
    return ReadCall(written(facts=value_with(thing, Requested()), to=other, steps=steps, limit=limit))


def ask_facts(question: str | Callable[[Requested], Value], *, limit: int) -> ReadCall:
    """What the approved facts of a knowledge base answer: ``call.ask_facts(lambda c: c.input.question, limit=50)``.

    The question names a thing as the documents write it, and asks for others that belong to it over one or more links: "Which orders wait
    because of part P-20?". ``limit`` is the most answers, 200 at most, and each comes with the facts that lead to it.
    """
    return ReadCall(written(ask_facts=value_with(question, Requested()), limit=limit))


def page(address: str | Callable[[Requested], Value], *, about: str | Callable[[Requested], Value] | None = None, limit: int) -> ReadCall:
    """The text of one page of the web: ``call.page(lambda c: c.input.address, about=lambda c: c.input.question, limit=8)``.

    Its site has to be one that the area and the connection allow. With ``about`` only the parts that fit are given, and without it the page
    from its beginning.
    """
    wanted = None if about is None else value_with(about, Requested())
    return ReadCall(written(page=value_with(address, Requested()), about=wanted, limit=limit))


def browse(address: str | Callable[[Requested], Value], *, steps: str | Callable[[Requested], Value] | None = None) -> ReadCall:
    """A page of the web in a browser: ``call.browse(lambda c: c.input.address, steps=lambda c: c.input.steps)``.

    ``steps`` is a field of the input with what the browser does there, one after the other: a list of objects with ``do`` (``open``,
    ``click``, ``fill``, ``choose`` or ``enter``), ``on`` and ``with``. Each call begins with a new browser, so all steps stand in it.
    """
    done = None if steps is None else value_with(steps, Requested())
    return ReadCall(written(browse=value_with(address, Requested()), steps=done))


def create(table: str, values: Asked) -> ActionCall:
    """A new record: ``call.create("incident", lambda c: {"short_description": c.input.title})``."""
    return ActionCall(written(table=table, change="create", values=value_with(values, Requested())))


def update(table: str, record: str | Callable[[Requested], Value], values: Asked) -> ActionCall:
    """A change of a record that is there: ``call.update("incident", lambda c: c.input.id, {"state": 2})``."""
    return ActionCall(written(table=table, change="update", record=value_with(record, Requested()), values=value_with(values, Requested())))


@dataclass(frozen=True, slots=True)
class Record:
    """A record that has files, as in ServiceNow. Made by :func:`record`."""

    table: str
    id: str | Callable[[Requested], Value]


Place: TypeAlias = "str | Callable[[Requested], Value] | Record"


def record(table: str, id: str | Callable[[Requested], Value]) -> Record:
    """The record of ServiceNow that has the files: ``call.record("incident", lambda c: c.input.ticket_id)``."""
    return Record(table, id)


def _place(place: Place) -> Json:
    if isinstance(place, Record):
        return {"table": place.table, "record": value_with(place.id, Requested())}
    return value_with(place, Requested())


def files(place: Place, *, named: str | Callable[[Requested], Value] | None = None, limit: int) -> ReadCall:
    """What files are there, the newest first: ``call.files(expr("Claims/{c.input.year}"), named="*.pdf", limit=20)``.

    ``place`` is a folder below the one that the settings of the connection name, and ``"/"`` is that folder itself. For ServiceNow it is a
    :func:`record`. In ``named`` a ``*`` stands for any signs, and small and capital letters are the same. Where the output has a field
    ``file``, the files themselves come too.
    """
    only = None if named is None else value_with(named, Requested())
    return ReadCall(written(files_in=_place(place), named=only, limit=limit))


def fetch(file: str | Callable[[Requested], Value], *, of: Record | None = None) -> ReadCall:
    """One file: ``call.fetch(lambda c: c.input.id)``.

    It is named by its ``id``, as :func:`files` or an action gives it, or for a folder by its path: ``"Claims/2026/Contract.pdf"``.
    ServiceNow needs ``of`` as well, the :func:`record` that the file belongs to.
    """
    return ReadCall(written(fetch=value_with(file, Requested()), from_=None if of is None else _place(of)))


def put(
    file: Callable[[Requested], Value],
    into: Place,
    *,
    name: str | Callable[[Requested], Value] | None = None,
    when_there: Literal["refuse", "rename", "replace", "both"] | None = None,
) -> ActionCall:
    """Put a file there: ``call.put(lambda c: c.input.letter, "Claims/2026", when_there="rename")``.

    A folder that is not there yet is made. ``when_there`` says what happens when a file with this name is there already. ``"refuse"``, when
    nothing is written: nothing is sent, and the step says so. ``"rename"``: it is called ``Contract (2).pdf``. ``"replace"``: it takes the
    place of the other one. ``"both"``: the two stand side by side, as ServiceNow does it.
    """
    called = None if name is None else value_with(name, Requested())
    return ActionCall(written(put=value_with(file, Requested()), into=_place(into), name=called, when_there=when_there))


def make_folder(folder: str | Callable[[Requested], Value]) -> ActionCall:
    """A folder below the one that the settings of the connection name. When it is there already, that is fine too."""
    return ActionCall(written(make_folder=value_with(folder, Requested())))


def git_read(what: Literal["pull_requests", "branch", "comments", "checks", "issue"], *, limit: int | None = None) -> ReadCall:
    """Something of a Git repository: ``call.git_read("pull_requests", limit=20)``.

    The ``pull_requests`` that are open for a branch, one ``branch`` with its last commit, the ``comments`` of a pull request, the ``checks`` of a
    commit, or an ``issue``. ``limit`` is the most entries, for one that gives a list. What the call needs has fixed names in the input:
    ``repository``, ``branch``, ``commit``, ``pull_request``, ``issue``.
    """
    return ReadCall(written(git=what, limit=limit))


def git(what: Literal["push", "open_pull_request", "answer_review"], *, new_branch: bool = False) -> ActionCall:
    """Something that is done in a Git repository: ``call.git("open_pull_request")``.

    ``open_pull_request`` pushes the branch of the agent and opens a pull request for it. ``push`` sends more commits to one that is open, and with
    ``new_branch=True`` also a branch without one, for a server that has none. ``answer_review`` writes a comment there. Nothing merges, and
    nothing is pushed with force. On a workbench the Runtime fills in the branch, the commit and what has changed, and the agent writes only the
    title and the text.
    """
    return ActionCall(written(git=what, new_branch=True if new_branch else None))


def remove_file(file: str | Callable[[Requested], Value], *, of: Record | None = None) -> ActionCall:
    """Take a file away, named as in :func:`fetch`. When it is gone already, that is fine too."""
    return ActionCall(written(remove_file=value_with(file, Requested()), from_=None if of is None else _place(of)))
