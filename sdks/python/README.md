# nexgile-adk for Python

Describe an agent package in Python 3.11 or later: the agents, what they may read and change, the rules and the workflow. And run [your own functions](#your-own-functions) as steps of it. A package describes and runs nothing. The kit writes its files, byte for byte the same ones as [Studio](../../docs/agents/projects.md) and the TypeScript side, so there is one [format](../../docs/agents/package-format.md), one [check](../../docs/agents/checks.md) and one Runtime for all.

A program that only wants to start a run and use what comes out takes [the small library](../../docs/agents/program-libraries.md) instead.

The kit needs nothing outside the standard library. In the folder of your project:

```sh
python3 -m venv .venv && . .venv/bin/activate      # on Windows: py -m venv .venv, then .venv\Scripts\activate
pip install nexgile-adk
```

<!-- in the repository -->
It is not on PyPI yet. Until then, take it from a checkout of this repository: `pip install ~/nexgile/sdks/python`.
<!-- end -->

## A small package

```python
# hello.py
from nexgile_adk import Steps, agent, agent_package, data, model, money, role, start, testing, workflow

reader = agent(
    "reader",
    role="You work in the customer service of a shop.",
    instructions='Read the letter and choose the topic that fits best. Choose "other" when none of them fits.',
    model=model("main"),
    mode="read",
    input={"letter": data.text(max=20_000)},
    output={"topic": data.choice("refund", "delivery", "other")},
    budget=money("0.05", "EUR"),
    max_model_calls=3,
)


@workflow(
    "sort-letter",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.letterId,
    triggers=[start.manual("by-hand")],
    input={"letterId": data.text(max=40), "letter": data.text(max=20_000)},
    deadline="1h",
)
def sort_letter(w: Steps):
    said = w.agent("read", reader, {"letter": w.input.letter})
    return {"topic": said.output.topic}


broken_lamp = testing.package_test(
    "broken-lamp",
    sort_letter,
    input={"letterId": "L-1", "letter": "The lamp arrived broken. I want my money back."},
    expect=testing.expect(state="done", output=[lambda c: c.output.topic == "refund"]),
)

package = agent_package(
    "sort-letters",
    version="0.1.0",
    description="Says what a letter is about.",
    owner=role("customer-service"),
    parts=[sort_letter, broken_lamp],
)
```

```sh
python -m nexgile_adk check hello.py               # every mistake, with the line of the Python code
python -m nexgile_adk write hello.py dist/hello    # the files of the package

nexgile-agents dev dist/hello --run broken-lamp    # runs it on this machine, and again after each `write`, until Ctrl+C
nexgile-agents test dist/hello                     # 1 test: 1 passed, 0 failed, 0 could not run.
nexgile-agents build dist/hello                    # one archive. `sign` and `install` take the folder and the release in the same way
```

[`nexgile-agents`](../../docs/agents/command-line.md) is the command line of the kits. It comes with the kit for TypeScript (`npm install --global @nexgile/adk`), as one file that needs Node.js 22 or later. `check` asks it too, because there is no second check in Python. When the command is not in the `PATH`, and an alias is not, the variable `NEXGILE_AGENTS` says where the file `nexgile-agents.mjs` is. [`dev`](../../docs/agents/dev.md) and [`test`](../../docs/agents/tests.md) need a model and a database: the two pages say which.

[examples/refund](examples/refund/refund.py) is a whole package: an agent, a rule as a table, an action with its limit and its approval, a workflow with a question to a person, and two tests.

## Your own functions

A price formula or a call to an old library is a function of yours. An action worker runs it on your machine, and the Runtime says when. [examples/prices](examples/prices/worker.py) is a whole one, and [the page about workers](../../docs/agents/workers.md#in-python) explains it. A function can also [get files and make some](../../docs/agents/workers.md#files-in-python).

```python
@function("computeTax", "1.2", kind="read", input={"amount": data.decimal(), "country": data.text()}, output={"tax": data.decimal()})
def compute_tax(input: dict[str, Any], call: Call) -> dict[str, Any]:
    return {"tax": (input["amount"] * rate_of(input["country"])).quantize(Decimal("0.01"))}
```

## What to know

- **The function under `@workflow` runs once**, when the package is built. It does not run for a case. A loop of Python makes many steps; a decision about the case is a step, `w.choose`.
- **What stands under `with` stands inside a step**: a branch, a loop, or what happens after a failure (`with booked.on_failure(then="stop"):`).
- **Conditions are written with the operators of Python** and calculated by the Runtime: `lambda c: decimal(c.input.amount) > 500`. Python cannot hand on `and`, `or`, `not`, `if` and `in`; the kit refuses them with the word to write instead: `all_of`, `any_of`, `none_of`, `one_of`. All of them are in `nexgile_adk.expr`, and [the page about expressions](../../docs/agents/expressions.md) explains them.
- **Nothing is calculated in a text or in the input of a step.** There stand references: `{"amount": letter.output.amount}`, `f"You get {letter.output.amount} euros back."`
- **Money is a text or a `Decimal`**: `money("5000.00", "EUR")`. A `float` is refused, and so are a `set`, which has another order after each start, and a moment without a time zone.
- **A type check finds a missing field before anything runs**: an action without `limit`, a role that is only a text, a GET as an action. The kit is checked with `mypy --strict`. Without a type check, the command `check` says it when it meets such a mistake, with the line: `read() cannot use what it was given. "call" is None.`
- **What a part uses comes with it.** `parts` needs only what nothing else names: workflows, policies, tests, and an action that others name by its id.
- **A program writes the files**: `w.write_file("letter", "Letter", template=template("claim.docx", Path("claim.docx")), input={...})` fills [a template](../../docs/agents/written-files.md), and `rows` makes a table of a list. No model types an amount.
- **A model decides with a score**: `w.classify("about", w.input.letter, classes={"order": scoring.one_class("Order", "Wants to buy."), ...}, ...)` says which class it is and how sure that is, `w.rank` puts a list in order, and `w.improve(..., score=scoring.by_judges(good_letter))` lets an agent try until an answer [is good enough](../../docs/agents/scores.md).
- **An agent plans its own work**: `w.plan("offer", offer_writer, {...}, goal="One offer with a line for each part.", at_once=8, max=40, ...)` lets it write a list of jobs, and up to 8 workers [do them side by side](../../docs/agents/plans.md). `worker=planning.one_worker(model=small, max_model_calls=8)` says what one of them has at most, and with `approval=planning.looked_at(role("sales-lead"), "4h")` a person looks at the plan first. [tests/packages/parts_offer.py](tests/packages/parts_offer.py) is a whole package.
- **An agent works at a shell**: `w.workbench("repaired", clerk, goal="Repair the files.", workbench=computing.workbench("python", keep="14d"), ...)` gives it [a workbench](../../docs/agents/workbench.md), a sealed box with a folder and the packages that you name.
- **An agent works on a page that has no interface for programs**: `w.computer("prices", buyer, goal="Fetch the price of every article.", browser=computing.browser(portal, sites=["portal.example.com"]), ...)` gives it [a computer of its own](../../docs/agents/computer.md), a sealed box that opens the named sites and nothing else. `ask=computing.asked(role("purchasing"), "4h")` says who sees the page before something is sent. [tests/packages/supplier_portal.py](tests/packages/supplier_portal.py) is a whole package.
- **A judge says whether a letter is good**: `judge("complete", question=..., scale=judging.points(...))` asks a model, and `judging.language("de")` or `judging.length("words", max=120)` is a program. A test names both in `testing.expect(judges=[testing.judged(complete), testing.checked(judging.language("de"))])`. [The page about judges](../../docs/agents/judges.md) says when to take which.
- **A judge can be a program of your own**: `adds = judging.program("sums", Path("sums.py"))` and `judge("sums", code=judging.code(adds, values={"tolerance": "0.01"}), for_="every_test")`. The file has a function `judge(seen, tolerance)` that gives a mark, a reason and places. It runs in a sealed box and asks no model ([judges](../../docs/agents/judges.md#a-program-of-your-own)).
- **A table that people may ask about is an object with `questions(...)`**, and `number("turnover", object=order, formula=lambda c: c.sum(c.row.net_amount), ...)` is a number that means one thing for everybody. [The page about questions](../../docs/agents/questions.md) explains both, and [tests/packages/sales.py](tests/packages/sales.py) is a whole package with three tables.
- **Rules for the texts of the runs of this package** are `content_rules=content.rules(data=[content.data("name", places=["to_model"], then="hide")])` in `agent_package(...)`. They only add to those of the area: the stricter one wins.
- **For how long the files of a case are kept** is `keep_files="30d"` in `agent_package(...)`: whole days after its end. The area can have a shorter time, and never a longer one because of it.
- The words are those of the format. Where Python needs its word for itself, a `_` stands behind it: `for_`, `with_`, `from_`.

## Work on it

With [uv](https://docs.astral.sh/uv/), and `bun install` in the repository for the tests that ask the command line:

```sh
uv sync
uv run pytest        # the tests
uv run mypy          # the types, in strict mode
uv run ruff check . && uv run ruff format .
```

`bun test ./scripts/__tests__/python-kit.test.ts` runs all of it with Python 3.11, 3.12 and 3.13, as the checks on GitHub do. `bun test ./scripts/__tests__/python-worker.test.ts` looks at the worker from outside, with the same tests as the one in TypeScript. `bun test ./scripts/__tests__/python-kit-packages.test.ts` compares the files with those that TypeScript writes; it is one of `bun run test:guards`, so a new field of the format does not reach `main` without the Python side.

`_signs.py` is written by `bun scripts/python-kit-signs.ts`. It says which signs have no picture and which script a letter belongs to, as the TypeScript side sees it: each version of Python knows another version of Unicode, and the bytes of a package must not depend on that.
