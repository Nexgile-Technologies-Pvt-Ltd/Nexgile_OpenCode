# nexgile-adk for Python

Describe an agent package in Python 3.11 or later: the agents, what they may read and change, the rules and the workflow. The kit describes and runs nothing. It writes the files of the package, byte for byte the same ones as [Studio](../../docs/agents/projects.md) and the TypeScript side, so there is one [format](../../docs/agents/package-format.md), one [check](../../docs/agents/checks.md) and one Runtime for all.

It needs nothing outside the standard library. It is being built ([#1419](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1419)): the worker for your own functions is not there yet, and the kit is not on PyPI.

## A small package

```python
# hello.py
from nexgile_adk import Steps, agent, agent_package, data, model, money, role, start, workflow

reader = agent(
    "letter-reader",
    role="You sort the letters of a shop.",
    instructions="Read the letter and say in one word what it is about.",
    model=model("main"),
    mode="read",
    input={"letter": data.text(max=20_000)},
    output={"topic": data.choice("refund", "delivery", "other")},
    budget=money("0.05", "EUR"),
    max_model_calls=2,
)


@workflow(
    "sort-letter",
    time_zone="Europe/Berlin",
    case_key=lambda c: c.input.letterId,
    triggers=[start.manual("by-hand")],
    input={"letterId": data.text(max=40), "letter": data.text(max=20_000)},
    deadline="1d",
)
def sort_letter(w: Steps):
    letter = w.agent("read", reader, {"letter": w.input.letter})
    refund = w.choose("is-refund")
    with refund.when("yes", letter.output.topic == "refund"):
        w.end("refund")
    with refund.otherwise():
        w.end("other", message=f"The letter is about {letter.output.topic}.")


package = agent_package(
    "sort-letters", version="0.1.0", description="Says what a letter is about.", owner=role("customer-service"), parts=[sort_letter]
)
```

```sh
python -m nexgile_adk check hello.py               # every mistake, with the line of the Python code
python -m nexgile_adk write hello.py dist/hello    # the files, for `nexgile-agents build`, `sign` and `install`
```

`check` asks the command line [`nexgile-agents`](../../docs/agents/command-line.md): there is no second check in Python. When the command is not in the `PATH`, the variable `NEXGILE_AGENTS` says where the file `nexgile-agents.mjs` is.

[examples/refund](examples/refund/refund.py) is a whole package: an agent, a rule as a table, an action with its limit and its approval, a workflow with a question to a person, and two tests.

## What to know

- **The function under `@workflow` runs once**, when the package is built. It does not run for a case. A loop of Python makes many steps; a decision about the case is a step, `w.choose`.
- **What stands under `with` stands inside a step**: a branch, a loop, or what happens after a failure (`with booked.on_failure(then="stop"):`).
- **Conditions are written with the operators of Python** and calculated by the Runtime: `lambda c: decimal(c.input.amount) > 500`. Python cannot hand on `and`, `or`, `not`, `if` and `in`; the kit refuses them with the word to write instead: `all_of`, `any_of`, `none_of`, `one_of`. All of them are in `nexgile_adk.expr`, and [the page about expressions](../../docs/agents/expressions.md) explains them.
- **Nothing is calculated in a text or in the input of a step.** There stand references: `{"amount": letter.output.amount}`, `f"You get {letter.output.amount} euros back."`
- **Money is a text or a `Decimal`**: `money("5000.00", "EUR")`. A `float` is refused, and so are a `set`, which has another order after each start, and a moment without a time zone.
- **A type check finds a missing field before anything runs**: an action without `limit`, a role that is only a text, a GET as an action. The kit is checked with `mypy --strict`.
- **What a part uses comes with it.** `parts` needs only what nothing else names: workflows, policies, tests, and an action that others name by its id.
- The words are those of the format. Where Python needs its word for itself, a `_` stands behind it: `for_`, `with_`, `from_`.

## Work on it

With [uv](https://docs.astral.sh/uv/), and `bun install` in the repository for the tests that ask the command line:

```sh
uv sync
uv run pytest        # the tests
uv run mypy          # the types, in strict mode
uv run ruff check . && uv run ruff format .
```

`bun test ./scripts/__tests__/python-kit.test.ts` runs all of it with Python 3.11, 3.12 and 3.13, as the checks on GitHub do. `bun test ./scripts/__tests__/python-kit-packages.test.ts` compares the files with those that TypeScript writes; it is one of `bun run test:guards`, so a new field of the format does not reach `main` without the Python side.
