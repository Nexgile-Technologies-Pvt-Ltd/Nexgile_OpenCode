# nexgile-runtime for Python

Start runs of a Nexgile Agent Runtime, wait for them and follow them. It needs Python 3.10 or later, and nothing else.

```sh
pip install nexgile-runtime
export NEXGILE_RUNTIME=https://agents.acme.example NEXGILE_ACCESS_KEY=nxr_…
```

<!-- in the repository -->
It is not on PyPI yet. Until then, take it from a checkout of this repository: `pip install ~/nexgile/sdks/clients/python`.
<!-- end -->

```python
from nexgile_runtime import Runtime

finance = Runtime().area("finance")
run = finance.start("refund", LETTER, key="letter-104")
for event in run.events():
    print(event.name)
print(run.result().output)
```

[The guide](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/program-libraries.md) says what the key is for, what the library does by itself when a line breaks, what can go wrong, and how to try it on your machine. The three programs of [the folder `examples`](examples) run there:

```sh
python examples/refund.py          # a letter goes in, and what was done about it comes out
python examples/more.py            # what went wrong, files, all runs, a call of the Runtime
python examples/helpdesk.py        # a conversation in the name of a person
```

## With async

`AsyncRuntime` has the same words (`examples/refund_async.py`). Each call waits in a thread, so nothing else has to be installed, and a task that is canceled lets go at once.

```python
from nexgile_runtime import AsyncRuntime

finance = AsyncRuntime().area("finance")
run = await finance.start("refund", LETTER, key="letter-104")
async for event in run.events():
    print(event.name)
print((await run.result()).output)
```

## What went wrong

```python
try:
    return finance.start("refund", letter, key=letter["letterId"]).result(limit=600).output
except Refused as no:
    print(no.reason, [(one["field"], one["message"]) for one in no.fields])
except RunFailed as run:
    print(run.run_id, run.state, run.code)
except TookTooLong:
    print("It goes on. Ask again later, with the same key.")
```

## Files

```python
photo = finance.send_file(folder / "photo.txt")
print(photo.id, photo.info["state"])
finance.fetch_file(photo, to=folder / "again.txt")
```

`photo` stands in the input of a start as it is: `finance.start("claim", {"photo": photo})`.

## The ends of all your runs

```python
for event in finance.follow(["run.done", "run.failed"], after=last, limit=1):
    print(event.run_id, event.name)
    last = event.id
```

Without `limit` it goes on until the program ends.

## A call of the Runtime

```python
def on_call(body: bytes, headers: dict[str, str], secret: str) -> int:
    try:
        said = check_webhook(body, headers, secret)
    except WrongSignature:
        return 401
    print(said["type"], said["data"]["run"])
    return 204
```

`secret` can be two, while one takes the place of the other.

## Types

What the Runtime answers has its types in `nexgile_runtime.api`, for a program that is checked with mypy or pyright: `RunInfo`, `RunRow`, `Starts`, `FileInfo` and others. The start of the class says from which route it is.

Apache License 2.0.
