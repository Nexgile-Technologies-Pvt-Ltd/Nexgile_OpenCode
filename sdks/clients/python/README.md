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

[The guide](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/program-libraries.md) says what the key is for, what the library does by itself when a line breaks, what can go wrong, and how to try it on your machine. The four programs of [the folder `examples`](examples) run there. [What each one needs](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/program-libraries.md#try-it-on-your-machine):

```sh
python examples/refund.py          # a letter goes in, and what was done about it comes out
python examples/more.py            # what went wrong, files, all runs, a call of the Runtime
python examples/helpdesk.py        # a conversation in the name of a person
python examples/remember.py        # what a CRM knows, for the next case
```

## With async

`AsyncRuntime` has the same words (`examples/refund_async.py`, `examples/remember_async.py`). Each call waits in a thread, so nothing else has to be installed, and a task that is canceled lets go at once.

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

A file that is larger than the area takes stays where it is: `finance.link_file("plans", "Hall 2/measurements.csv")` hands in a link to it, when the area knows that system under the name `plans`.

## What agents remember

An administrator makes an access key of the kind **Program for the memory** for this, which can do nothing else. The same `key` of the same `source` is the same entry, however often you send it.

```python
sent = finance.memory.put(owner={"customer": "cus-1001"}, kind="agreement", text="30 days to pay", key="crm-8817", source="CRM")
print(sent["is"])

# all that has changed since yesterday, also thousands
for one in finance.memory.put_all(CRM):
    print(one["key"], one["is"], one["message"] or "")

# what is remembered about a customer
for entry in finance.memory.entries({"customer": "cus-1001"}):
    print(entry["text"], "from", entry["source"])

# a correction
found = finance.memory.find("how many days to pay", {"customer": "cus-1001"})["entries"][0]
finance.memory.change(found, text="14 days to pay")
```

An entry that is not kept is no error: `is` says `refused`, and `why` and `message` say the reason.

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

## Checks for a model of your own

A program with a model of its own can have each text and each call of a tool looked at, before and after, with the rules of your company. An administrator writes the policy and makes the key: [how it works](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/checks-for-programs.md).

```python
guard = Runtime().area("finance").guard("shop")
asked = guard.prompt("My name is Kim Schneider, IBAN AT61 1904 3002 3457 3201. Where is my money?", talk="chat-7")

if asked["result"] in ("go_on", "changed"):
    print(guard.reply(my_model(asked["text"]), talk="chat-7")["text"])
else:
    print(asked["says"] or asked["ask"]["question"])
```

`changed` means: go on with what stands in the answer. While the Runtime is away this raises an error, so nothing goes on unchecked, unless you give `guard("shop", when_away=…)`. The whole talk with a call of a tool is `examples/guard.py`.

## Types

What the Runtime answers has its types in `nexgile_runtime.api`, for a program that is checked with mypy or pyright: `RunInfo`, `RunRow`, `Starts`, `FileInfo`, `MemoryEntry` and others. The start of the class says from which route it is.

Apache License 2.0.
