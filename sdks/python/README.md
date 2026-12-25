# nexgile-adk for Python

The kit for Python 3.11 and later: describe an agent package in code. It is being built ([#1419](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1419)); today it has the [expressions](../../docs/agents/expressions.md).

```python
from nexgile_adk.expr import Reference, all_of, decimal, one_of

input = Reference("input")
print(all_of(decimal(input.amount) > 500, one_of(input.country, "DE", "AT")))
# decimal(${input.amount}) > 500 and one_of(${input.country}, "DE", "AT")
```

It needs nothing outside the standard library.

## Work on it

With [uv](https://docs.astral.sh/uv/):

```sh
uv sync
uv run pytest        # the tests
uv run mypy          # the types, in strict mode
uv run ruff check . && uv run ruff format .
```

`bun test ./scripts/__tests__/python-kit.test.ts` runs all of it with Python 3.11, 3.12 and 3.13, as the checks on GitHub do.
